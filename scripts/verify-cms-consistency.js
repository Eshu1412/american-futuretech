/**
 * CMS persistence, concurrency and cache-consistency regression suite.
 *
 *   node scripts/verify-cms-consistency.js
 *
 * Boots the real API against a throwaway database and drives the real endpoints,
 * so every guarantee the CMS fix claims is asserted here instead of in front of
 * the client:
 *   • a save persists in MongoDB and survives an application restart
 *   • a partial save never wipes unrelated sections
 *   • a form based on an outdated version is refused (409) instead of
 *     overwriting newer content
 *   • concurrent saves cannot both win
 *   • the content version increments on every publish (including inline edits)
 *   • the public read reflects a save immediately (no stale cache)
 *   • the write endpoints stay authenticated
 *
 * The database is dropped at the end; nothing here touches production.
 */

const path = require('path');
const { spawn } = require('child_process');

module.paths.push(path.join(__dirname, '..', 'server', 'node_modules'));
const mongoose = require('mongoose');

const PORT = Number(process.env.VERIFY_PORT) || 5407;
const BASE = `http://127.0.0.1:${PORT}`;
const SEED_ADMIN_PASSWORD = 'Vertex-Cohort-2026!z';
const DB_NAME = `aft_cmsconsistency_${Date.now()}`;
const MONGO_URI = `mongodb://127.0.0.1:27018/${DB_NAME}`;

const results = [];
const check = (name, passed, detail = '') => {
  results.push({ name, passed, detail });
  console.log(`${passed ? '  ✅' : '  ❌'} ${name}${detail ? ` — ${detail}` : ''}`);
};

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const request = async (method, url, { token, body, headers } = {}) => {
  const res = await fetch(`${BASE}${url}`, {
    method,
    headers: {
      'Content-Type': 'application/json',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...(headers || {}),
    },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  let json = null;
  try { json = await res.json(); } catch (error) { json = null; }
  return { status: res.status, json, headers: res.headers };
};

const startServer = () => {
  const child = spawn(process.execPath, [path.join(__dirname, '..', 'server', 'server.js')], {
    env: {
      ...process.env,
      PORT: String(PORT),
      MONGODB_URI: MONGO_URI,
      NODE_ENV: 'development',
      SEED_ON_BOOT: 'true',
      SEED_ADMIN_PASSWORD,
      JWT_SECRET: 'cms_consistency_test_secret_that_is_long_enough_0001',
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  child.stdout.on('data', () => {});
  child.stderr.on('data', () => {});
  return child;
};

const waitForApi = async () => {
  for (let attempt = 0; attempt < 40; attempt += 1) {
    try {
      const res = await request('GET', '/api/health');
      if (res.status === 200) return true;
    } catch (error) { /* not up yet */ }
    await sleep(1500);
  }
  return false;
};

const login = async () => {
  for (let attempt = 0; attempt < 20; attempt += 1) {
    const res = await request('POST', '/api/auth/login', {
      body: { email: 'admin@americanfuturetech.com', password: SEED_ADMIN_PASSWORD },
    });
    if (res.status === 200 && res.json?.token) return res.json.token;
    await sleep(1500);
  }
  return '';
};

const stopServer = async (child) => {
  child.kill();
  await sleep(1200);
};

(async () => {
  console.log(`\nBooting API on port ${PORT} against ${DB_NAME}\n`);
  let server = startServer();

  try {
    const healthy = await waitForApi();
    check('API is reachable on a throwaway database', healthy);
    if (!healthy) throw new Error('server never became reachable');

    const token = await login();
    check('Admin login works on the seeded database', Boolean(token));
    if (!token) throw new Error('could not authenticate');

    // ── Baseline ────────────────────────────────────────────────────────────
    const baseline = await request('GET', '/api/settings');
    const base = baseline.json?.settings || {};
    const startVersion = Number(base.contentVersion);
    check('Baseline settings load', baseline.status === 200 && Boolean(baseline.json?.settings));
    check('Settings expose a numeric server-owned contentVersion',
      Number.isFinite(startVersion),
      `contentVersion=${JSON.stringify(base.contentVersion)}`);

    /*
     * Production documents were created before `contentVersion` existed, so the
     * field is genuinely absent on disk even though mongoose hydrates it as 0.
     * Reproduce that here: a legacy document must still be able to save once.
     */
    await mongoose.connect(MONGO_URI, { serverSelectionTimeoutMS: 5000 });
    await mongoose.connection.collection('sitesettings').updateOne({}, { $unset: { contentVersion: '' } });
    await mongoose.disconnect();
    const legacy = await request('PUT', '/api/settings', {
      token,
      body: { courses: { headline: 'Legacy Document Save' }, expectedVersion: 0 },
    });
    check('A document created before the version field existed can still save',
      legacy.status === 200, `status ${legacy.status}`);
    const afterLegacy = (await request('GET', '/api/settings')).json?.settings || {};
    check('Legacy save started the version counter', Number(afterLegacy.contentVersion) === 1,
      `contentVersion=${afterLegacy.contentVersion}`);

    const legacyBase = afterLegacy;
    const untouchedSnapshot = {
      footer: JSON.stringify(legacyBase.footer || {}),
      headerMenu: JSON.stringify(legacyBase.headerMenu || {}),
      siteImages: JSON.stringify(legacyBase.siteImages || {}),
    };
    const baseVersion = Number(legacyBase.contentVersion);

    // ── 1. Partial save persists and does not touch other sections ─────────
    const headline = `Consistency Heading ${Date.now()}`;
    const firstSave = await request('PUT', '/api/settings', {
      token,
      body: { courses: { ...(legacyBase.courses || {}), headline }, expectedVersion: baseVersion },
    });
    check('Versioned save is accepted', firstSave.status === 200 && firstSave.json?.success === true,
      `status ${firstSave.status}`);
    check('Save response carries the incremented version',
      firstSave.json?.contentVersion === baseVersion + 1,
      `got ${firstSave.json?.contentVersion}, expected ${baseVersion + 1}`);

    const afterFirst = (await request('GET', '/api/settings')).json?.settings || {};
    check('Saved heading is readable from the database', afterFirst?.courses?.headline === headline,
      `got "${afterFirst?.courses?.headline}"`);
    check('Unrelated footer section unchanged',
      JSON.stringify(afterFirst.footer || {}) === untouchedSnapshot.footer);
    check('Unrelated header menu unchanged',
      JSON.stringify(afterFirst.headerMenu || {}) === untouchedSnapshot.headerMenu);
    check('Unrelated site images unchanged',
      JSON.stringify(afterFirst.siteImages || {}) === untouchedSnapshot.siteImages);

    // ── 2. A stale form cannot overwrite newer content ─────────────────────
    const stale = await request('PUT', '/api/settings', {
      token,
      body: { courses: { ...(base.courses || {}), headline: 'STALE OVERWRITE' }, expectedVersion: baseVersion },
    });
    check('Stale submission is refused with 409', stale.status === 409 && stale.json?.code === 'STALE_CONTENT',
      `status ${stale.status}`);
    const afterStale = (await request('GET', '/api/settings')).json?.settings || {};
    check('Refused save did not change the database', afterStale?.courses?.headline === headline,
      `got "${afterStale?.courses?.headline}"`);

    // ── 3. Concurrent saves: exactly one wins ──────────────────────────────
    const raceVersion = Number(afterStale.contentVersion);
    const [raceA, raceB] = await Promise.all([
      request('PUT', '/api/settings', {
        token,
        body: { courses: { ...(base.courses || {}), headline: 'RACE A' }, expectedVersion: raceVersion },
      }),
      request('PUT', '/api/settings', {
        token,
        body: { courses: { ...(base.courses || {}), headline: 'RACE B' }, expectedVersion: raceVersion },
      }),
    ]);
    const statuses = [raceA.status, raceB.status].sort();
    check('Concurrent saves resolve to one winner and one conflict',
      statuses[0] === 200 && statuses[1] === 409,
      `statuses ${statuses.join(', ')}`);
    const raceWinner = raceA.status === 200 ? 'RACE A' : 'RACE B';
    const afterRace = (await request('GET', '/api/settings')).json?.settings || {};
    check('Database holds exactly the winning value', afterRace?.courses?.headline === raceWinner,
      `expected "${raceWinner}", got "${afterRace?.courses?.headline}"`);

    // ── 3b. Three admins on three DIFFERENT sections, at the same moment ──
    const concurrentBase = (await request('GET', '/api/settings')).json?.settings || {};
    const [hdr, ftr, imgs] = await Promise.all([
      request('PUT', '/api/settings', {
        token,
        body: { headerMenu: [{ label: 'PARALLEL', path: '/', placement: 'main', order: 1, active: true }] },
      }),
      request('PUT', '/api/settings', {
        token,
        body: { footer: { ...(concurrentBase.footer || {}), badgeText: 'Parallel Footer' } },
      }),
      request('PUT', '/api/settings', {
        token,
        body: { siteImages: { ...(concurrentBase.siteImages || {}), heading: 'Parallel Images' } },
      }),
    ]);
    check('Three disjoint section saves all succeed',
      [hdr.status, ftr.status, imgs.status].every((s) => s === 200),
      `statuses ${[hdr.status, ftr.status, imgs.status].join(', ')}`);
    const afterParallel = (await request('GET', '/api/settings')).json?.settings || {};
    check('All three disjoint writes are present in the database',
      afterParallel?.headerMenu?.[0]?.label === 'PARALLEL'
      && afterParallel?.footer?.badgeText === 'Parallel Footer'
      && afterParallel?.siteImages?.heading === 'Parallel Images');

    // ── 3c. Two stale tabs of the SAME screen both lose, data stays ───────
    const tabBase = Number(afterParallel.contentVersion);
    const winner = await request('PUT', '/api/settings', {
      token,
      body: { courses: { ...(concurrentBase.courses || {}), headline: 'TAB WINNER' }, expectedVersion: tabBase },
    });
    const staleA = await request('PUT', '/api/settings', {
      token,
      body: { courses: { ...(concurrentBase.courses || {}), headline: 'TAB A' }, expectedVersion: tabBase },
    });
    const staleB = await request('PUT', '/api/settings', {
      token,
      body: { courses: { ...(concurrentBase.courses || {}), headline: 'TAB B' }, expectedVersion: tabBase },
    });
    check('First tab wins, the other two stale tabs are refused',
      winner.status === 200 && staleA.status === 409 && staleB.status === 409,
      `statuses ${[winner.status, staleA.status, staleB.status].join(', ')}`);
    check('A 409 reply carries no settings body to auto-apply',
      staleA.json?.settings === undefined);
    const afterTabs = (await request('GET', '/api/settings')).json?.settings || {};
    check('Stale tabs cannot change the stored content', afterTabs?.courses?.headline === 'TAB WINNER',
      `got "${afterTabs?.courses?.headline}"`);

    // ── 3d. Server-owned fields cannot be forged from the browser ────────
    const forgeBase = Number(afterTabs.contentVersion);
    const forgedVersion = await request('PUT', '/api/settings', {
      token,
      body: {
        courses: { ...(concurrentBase.courses || {}), headline: 'FORGE TEST' },
        contentVersion: 999999,
        lastChangedSections: ['everything'],
        expectedVersion: forgeBase,
      },
    });
    const afterForge = (await request('GET', '/api/settings')).json?.settings || {};
    check('Client cannot set the server-owned content version',
      afterForge?.contentVersion === forgeBase + 1,
      `got ${afterForge?.contentVersion}, expected ${forgeBase + 1}`);
    check('Client cannot set lastChangedSections',
      JSON.stringify(afterForge?.lastChangedSections) !== JSON.stringify(['everything']),
      JSON.stringify(afterForge?.lastChangedSections));
    check('Versioned save still succeeds with forged fields present', forgedVersion.status === 200);

    // ── 4. Section-scoped saves (header / footer / images) stay safe ───────
    const footerSave = await request('PUT', '/api/settings', {
      token,
      body: { footer: { ...(afterRace.footer || {}), badgeText: 'Consistency Footer' } },
    });
    const afterFooter = (await request('GET', '/api/settings')).json?.settings || {};
    check('Footer save succeeds', footerSave.status === 200);
    // Later sections of this suite publish again, so compare against whatever is
    // current now instead of the earlier race winner.
    const expectedHeadline = afterForge?.courses?.headline;
    check('Footer save keeps the newer heading', afterFooter?.courses?.headline === expectedHeadline,
      `expected "${expectedHeadline}", got "${afterFooter?.courses?.headline}"`);
    check('Footer value is stored', afterFooter?.footer?.badgeText === 'Consistency Footer',
      `got "${afterFooter?.footer?.badgeText}"`);

    // ── 5. Inline editor publish moves the version, keeps CMS sections ─────
    const beforeOverride = Number(afterFooter.contentVersion);
    const overrideKey = 'main0>section0>h10#t0';
    const overrideSave = await request('PUT', '/api/settings/site-editor', {
      token,
      body: { route: '/regression-check', text: { [overrideKey]: { value: '   Padded    edit  ', original: 'Original' } } },
    });
    check('Inline publish succeeds', overrideSave.status === 200 && overrideSave.json?.success === true);
    check('Inline publish increments the content version',
      Number(overrideSave.json?.contentVersion) > beforeOverride,
      `${beforeOverride} → ${overrideSave.json?.contentVersion}`);
    check('Inline publish normalises padded whitespace',
      overrideSave.json?.text?.[overrideKey]?.value === 'Padded edit',
      JSON.stringify(overrideSave.json?.text?.[overrideKey]?.value));

    const publicSettingsAfterOverride = (await request('GET', '/api/settings')).json?.settings || {};
    check('Inline publish does not touch CMS sections',
      publicSettingsAfterOverride?.courses?.headline === expectedHeadline
      && publicSettingsAfterOverride?.footer?.badgeText === 'Consistency Footer',
      `headline "${publicSettingsAfterOverride?.courses?.headline}"`);

    const overrideRead = await request('GET', '/api/settings/site-editor?route=/regression-check');
    check('Overrides read carries the version',
      Number.isFinite(Number(overrideRead.json?.contentVersion)));
    check('Overrides read is uncacheable',
      /no-store/.test(overrideRead.headers.get('cache-control') || '')
      && /no-store/.test(overrideRead.headers.get('cdn-cache-control') || ''),
      `cache-control: ${overrideRead.headers.get('cache-control')}`);

    // ── 6. Cache invalidation: the public read reflects a save at once ─────
    const warm = await request('GET', '/api/settings');
    const warmVersion = Number(warm.json?.settings?.contentVersion);
    const freshHeadline = `Cache Bust ${Date.now()}`;
    await request('PUT', '/api/settings', {
      token,
      body: { courses: { ...(warm.json?.settings?.courses || {}), headline: freshHeadline }, expectedVersion: warmVersion },
    });
    const immediate = await request('GET', '/api/settings');
    check('Public read shows the save immediately (no stale cache)',
      immediate.json?.settings?.courses?.headline === freshHeadline,
      `got "${immediate.json?.settings?.courses?.headline}"`);
    check('Public settings read is not edge-cacheable',
      /no-store/.test(immediate.headers.get('cdn-cache-control') || ''),
      `cdn-cache-control: ${immediate.headers.get('cdn-cache-control')}`);
    check('Content version is exposed as a response header',
      Number(immediate.headers.get('x-content-version')) === Number(immediate.json?.settings?.contentVersion),
      `x-content-version: ${immediate.headers.get('x-content-version')}`);

    // ── 7. Authorization ───────────────────────────────────────────────────
    const anonymous = await request('PUT', '/api/settings', { body: { courses: { headline: 'ANON' } } });
    check('Anonymous settings write is rejected', anonymous.status === 401, `status ${anonymous.status}`);
    const forged = await request('PUT', '/api/settings', {
      token: 'not.a.real.token',
      body: { courses: { headline: 'FORGED' } },
    });
    check('Forged token is rejected', forged.status === 401, `status ${forged.status}`);

    // ── 8. Restart persistence ─────────────────────────────────────────────
    const beforeRestart = (await request('GET', '/api/settings')).json?.settings || {};
    await stopServer(server);
    server = startServer();
    const restarted = await waitForApi();
    check('API restarted on the same database', restarted);
    if (!restarted) throw new Error('server did not come back');

    const afterRestart = (await request('GET', '/api/settings')).json?.settings || {};
    check('Latest heading survives an application restart',
      afterRestart?.courses?.headline === beforeRestart.courses?.headline,
      `got "${afterRestart?.courses?.headline}"`);
    check('Footer survives an application restart',
      afterRestart?.footer?.badgeText === 'Consistency Footer');
    check('Content version survives an application restart',
      Number(afterRestart?.contentVersion) >= Number(beforeRestart?.contentVersion),
      `${beforeRestart?.contentVersion} → ${afterRestart?.contentVersion}`);

    const overrideAfterRestart = await request('GET', '/api/settings/site-editor?route=/regression-check');
    check('Inline edit survives an application restart',
      overrideAfterRestart.json?.text?.[overrideKey]?.value === 'Padded edit');
  } catch (error) {
    check('Suite ran to completion', false, error.message);
  } finally {
    await stopServer(server);
    try {
      await mongoose.connect(MONGO_URI, { serverSelectionTimeoutMS: 5000 });
      await mongoose.connection.dropDatabase();
      await mongoose.disconnect();
    } catch (error) {
      console.log(`  (cleanup note: ${error.message})`);
    }
  }

  const failed = results.filter((r) => !r.passed);
  console.log(`\n${results.length - failed.length}/${results.length} checks passed`);
  if (failed.length) {
    console.log('FAILED:');
    failed.forEach((f) => console.log(`  · ${f.name}${f.detail ? ` — ${f.detail}` : ''}`));
  }
  process.exit(failed.length ? 1 : 0);
})();
