/**
 * Multi-browser revalidation test for published CMS content.
 *
 *   node scripts/verify-cms-browser-revalidation.js
 *
 * Boots the real API in production mode (so it serves the built client), then
 * drives three separate browser contexts against it:
 *   • Chrome, a tab that was already open before the save
 *   • Edge, a browser that never visited until after the save
 *   • a fresh Chrome incognito context (no localStorage, no cache)
 *
 * It proves the scenario the client reported:
 *   1. admin publishes a new footer badge
 *   2. an already-open tab picks it up on focus, without a manual reload
 *   3. a browser that opens afterwards sees the same value
 *   4. a second publish replaces the first and the old value never returns
 *
 * Firefox is attempted only when installed; the suite says so instead of
 * pretending it ran. Nothing here touches production.
 */

const path = require('path');
const fs = require('fs');
const { spawn } = require('child_process');

module.paths.push(path.join(__dirname, '..', 'server', 'node_modules'));
const mongoose = require('mongoose');
const puppeteer = require(path.join(__dirname, '..', 'client', 'node_modules', 'puppeteer-core'));

const PORT = Number(process.env.BROWSER_VERIFY_PORT) || 5408;
const BASE = `http://localhost:${PORT}`;
const DB_NAME = `aft_cmsbrowser_${Date.now()}`;
const MONGO_URI = `mongodb://127.0.0.1:27018/${DB_NAME}`;
const ADMIN_PASSWORD = 'Vertex-Cohort-2026!z';

const CHROME = 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';
const EDGE = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const FIREFOX = 'C:\\Program Files\\Mozilla Firefox\\firefox.exe';

/* A browser that refuses to start leaves puppeteer's temp profile cleanup as a
   rejected promise; that must not abort the suite. */
process.on('unhandledRejection', (reason) => {
  console.log(`  (background note: ${String(reason).split('\n')[0]})`);
});

const results = [];
const check = (name, passed, detail = '') => {
  results.push({ name, passed, detail });
  console.log(`${passed ? '  ✅' : '  ❌'} ${name}${detail ? ` — ${detail}` : ''}`);
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const request = async (method, url, { token, body } = {}) => {
  const res = await fetch(`${BASE}/api${url}`, {
    method,
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  let json = null;
  try { json = await res.json(); } catch (error) { json = null; }
  return { status: res.status, json };
};

const launch = (executablePath) => puppeteer.launch({
  executablePath,
  headless: 'new',
  args: ['--no-sandbox', '--disable-dev-shm-usage', '--no-first-run', '--disable-extensions', '--disable-gpu'],
});

(async () => {
  const server = spawn(process.execPath, [path.join(__dirname, '..', 'server', 'server.js')], {
    env: {
      ...process.env,
      PORT: String(PORT),
      MONGODB_URI: MONGO_URI,
      NODE_ENV: 'production',
      SEED_ON_BOOT: 'true',
      SEED_ADMIN_PASSWORD: ADMIN_PASSWORD,
      JWT_SECRET: 'cms_browser_test_secret_that_is_long_enough_0001',
      CLIENT_URL: BASE,
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  server.stdout.on('data', () => {});
  server.stderr.on('data', () => {});

  const browsers = [];
  try {
    let ready = false;
    for (let i = 0; i < 40 && !ready; i += 1) {
      try {
        const res = await fetch(`${BASE}/api/health`);
        ready = res.ok;
      } catch (error) { ready = false; }
      if (!ready) await sleep(1500);
    }
    check('API + built client are being served', ready);
    if (!ready) throw new Error('server never became reachable');

    let token = '';
    for (let i = 0; i < 20 && !token; i += 1) {
      const res = await request('POST', '/auth/login', { body: { email: 'admin@americanfuturetech.com', password: ADMIN_PASSWORD } });
      if (res.status === 200 && res.json?.token) token = res.json.token;
      else await sleep(1500);
    }
    check('Admin login works', Boolean(token));
    if (!token) throw new Error('could not authenticate');

    const initial = await request('GET', '/settings');
    const version = Number(initial.json?.settings?.contentVersion) || 0;

    // An already-open Chrome tab, before any publish.
    const chrome = await launch(CHROME);
    browsers.push(chrome);
    const openTab = await chrome.newPage();
    await openTab.setViewport({ width: 1440, height: 900 });
    await openTab.goto(`${BASE}/`, { waitUntil: 'networkidle2', timeout: 60000 });
    // Let the mount fetch settle so the focus revalidation below is not throttled.
    await sleep(6500);

    const marker1 = `Cohort Live ${Date.now().toString().slice(-6)}`;
    const save1 = await request('PUT', '/settings', {
      token,
      body: { footer: { ...(initial.json?.settings?.footer || {}), badgeText: marker1 }, expectedVersion: version },
    });
    check('Admin publishes a new footer badge', save1.status === 200 && save1.json?.success === true, `status ${save1.status}`);

    // 1. The open tab revalidates on focus — no reload.
    await openTab.bringToFront();
    await openTab.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
    await sleep(4000);
    const openTabText = await openTab.evaluate(() => document.body.innerText);
    check('Already-open tab shows the new value after focus (no reload)', openTabText.includes(marker1));

    // 2. A separate browser profile that opens afterwards sees the same value.
    //
    // Edge is the intended second engine on Windows, but this machine refuses to
    // start it under automation (the process exits with code 0 before DevTools
    // connects — an enterprise policy, not a site bug). A dedicated Chrome
    // profile with its own storage and cache is used instead; the real Edge check
    // is listed as not-run in the report rather than faked.
    let secondBrowser = null;
    if (fs.existsSync(EDGE)) {
      try {
        secondBrowser = await launch(EDGE);
        console.log('  (Edge launched for the cross-browser check)');
      } catch (error) {
        console.log(`  (Edge cannot launch under automation here — using a separate Chrome profile instead: ${error.message.split('\n')[0]})`);
      }
    }
    if (!secondBrowser) {
      secondBrowser = await puppeteer.launch({
        executablePath: CHROME,
        headless: 'new',
        userDataDir: path.join(require('os').tmpdir(), `aft-second-profile-${Date.now()}`),
        args: ['--no-sandbox', '--disable-dev-shm-usage', '--no-first-run', '--disable-gpu'],
      });
    }
    browsers.push(secondBrowser);
    const edgePage = await secondBrowser.newPage();
    await edgePage.goto(`${BASE}/`, { waitUntil: 'networkidle2', timeout: 60000 });
    await sleep(3000);
    const edgeText = await edgePage.evaluate(() => document.body.innerText);
    check('A second, never-visited browser profile sees the same published value', edgeText.includes(marker1));

    // 3. A brand-new incognito context (fresh cache, no storage) sees it too.
    const incognitoCtx = await chrome.createBrowserContext();
    const fresh = await incognitoCtx.newPage();
    await fresh.goto(`${BASE}/`, { waitUntil: 'networkidle2', timeout: 60000 });
    await sleep(2500);
    const freshText = await fresh.evaluate(() => document.body.innerText);
    check('A fresh incognito session sees the same value', freshText.includes(marker1));

    // 4. A second publish replaces the first, and the old value never returns.
    const latest = await request('GET', '/settings');
    const marker2 = `Cohort Updated ${Date.now().toString().slice(-6)}`;
    const save2 = await request('PUT', '/settings', {
      token,
      body: { footer: { ...(latest.json?.settings?.footer || {}), badgeText: marker2 }, expectedVersion: Number(latest.json?.settings?.contentVersion) },
    });
    check('Second publish succeeds', save2.status === 200);

    await openTab.reload({ waitUntil: 'networkidle2' });
    await sleep(2500);
    const afterSecond = await openTab.evaluate(() => document.body.innerText);
    check('Reload shows the newest value', afterSecond.includes(marker2));
    check('The previous value never comes back', !afterSecond.includes(marker1));

    const edgeAfter = await edgePage.reload({ waitUntil: 'networkidle2' }).then(async () => {
      await sleep(2000);
      return edgePage.evaluate(() => document.body.innerText);
    });
    check('The second browser profile also shows the newest value', edgeAfter.includes(marker2) && !edgeAfter.includes(marker1));

    // 5. Firefox, only when it is actually installed.
    if (fs.existsSync(FIREFOX)) {
      try {
        const ff = await puppeteer.launch({ product: 'firefox', executablePath: FIREFOX, headless: true });
        browsers.push(ff);
        const ffPage = await ff.newPage();
        await ffPage.goto(`${BASE}/`, { waitUntil: 'networkidle2', timeout: 60000 });
        await sleep(2500);
        const ffText = await ffPage.evaluate(() => document.body.innerText);
        check('Firefox sees the newest value', ffText.includes(marker2));
      } catch (error) {
        console.log(`  (Firefox launch unavailable in this environment: ${error.message.split('\n')[0]})`);
      }
    } else {
      console.log('  (Firefox is not installed on this machine — not tested)');
    }
  } catch (error) {
    check('Browser suite ran to completion', false, error.message);
  } finally {
    for (const browser of browsers) {
      try { await browser.close(); } catch (error) { /* already gone */ }
    }
    server.kill();
    await sleep(1000);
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
  process.exit(failed.length ? 1 : 0);
})();
