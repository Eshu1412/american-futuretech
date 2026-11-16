/**
 * Database-interruption test for CMS saves.
 *
 *   node scripts/verify-cms-db-failure.js
 *
 * Runs its own MongoDB on port 27919 with a throwaway data directory, so it
 * never touches the development database. Then:
 *   1. saves a value successfully
 *   2. stops MongoDB underneath the running API
 *   3. attempts another save — it must fail loudly, not report success
 *   4. restarts MongoDB
 *   5. verifies the previously saved value and version are intact
 */

const path = require('path');
const fs = require('fs');
const { spawn } = require('child_process');

module.paths.push(path.join(__dirname, '..', 'server', 'node_modules'));
const mongoose = require('mongoose');

const MONGO_PORT = 27919;
const API_PORT = 5409;
const BASE = `http://localhost:${API_PORT}`;
const DB_NAME = `aft_dbfailure_${Date.now()}`;
const MONGO_URI = `mongodb://127.0.0.1:${MONGO_PORT}/${DB_NAME}`;
const MONGO_BIN = 'C:\\Users\\Hp\\Downloads\\vineetptoject\\mongodb-win32-x86_64-windows-7.0.24\\bin\\mongod.exe';
const DATA_DIR = path.join(__dirname, '..', '.tmp-db-failure');
const ADMIN_PASSWORD = 'Vertex-Cohort-2026!z';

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

const startMongo = () => {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  const child = spawn(MONGO_BIN, [
    '--dbpath', DATA_DIR,
    '--port', String(MONGO_PORT),
    '--bind_ip', '127.0.0.1',
    '--wiredTigerCacheSizeGB', '0.25',
  ], { stdio: ['ignore', 'pipe', 'pipe'] });
  child.stdout.on('data', () => {});
  child.stderr.on('data', () => {});
  return child;
};

const waitForMongo = async () => {
  for (let i = 0; i < 40; i += 1) {
    try {
      await mongoose.connect(MONGO_URI, { serverSelectionTimeoutMS: 1500 });
      await mongoose.disconnect();
      return true;
    } catch (error) { /* not up yet */ }
    await sleep(1000);
  }
  return false;
};

const startApi = () => {
  const child = spawn(process.execPath, [path.join(__dirname, '..', 'server', 'server.js')], {
    env: {
      ...process.env,
      PORT: String(API_PORT),
      MONGODB_URI: MONGO_URI,
      NODE_ENV: 'development',
      SEED_ON_BOOT: 'true',
      SEED_ADMIN_PASSWORD: ADMIN_PASSWORD,
      JWT_SECRET: 'cms_dbfailure_test_secret_that_is_long_enough_0001',
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  child.stdout.on('data', () => {});
  child.stderr.on('data', () => {});
  return child;
};

const waitForApi = async () => {
  for (let i = 0; i < 40; i += 1) {
    try {
      const res = await fetch(`${BASE}/api/health`);
      if (res.ok) return true;
    } catch (error) { /* not up yet */ }
    await sleep(1500);
  }
  return false;
};

(async () => {
  let mongo = startMongo();
  let api = null;
  try {
    const mongoUp = await waitForMongo();
    check('Throwaway MongoDB started on its own port', mongoUp);
    if (!mongoUp) throw new Error('mongo never started');

    api = startApi();
    const apiUp = await waitForApi();
    check('API started against the throwaway database', apiUp);
    if (!apiUp) throw new Error('api never started');

    let token = '';
    for (let i = 0; i < 20 && !token; i += 1) {
      const res = await request('POST', '/auth/login', { body: { email: 'admin@americanfuturetech.com', password: ADMIN_PASSWORD } });
      if (res.status === 200 && res.json?.token) token = res.json.token;
      else await sleep(1500);
    }
    check('Admin login works', Boolean(token));
    if (!token) throw new Error('could not authenticate');

    /*
     * Wait for the boot seeder to finish before saving.
     *
     * On a brand-new database the seeder creates the settings document in the
     * background; saving into that window produced a second document and the
     * read then returned the seeded one, which looked like "the save was lost".
     * Production already has its document, so this is a test-fixture concern, not
     * a product one — but the test must not race its own fixture.
     */
    let stable = null;
    for (let i = 0; i < 12; i += 1) {
      await sleep(1500);
      const probe = (await request('GET', '/settings')).json?.settings;
      if (probe && stable && probe.updatedAt === stable.updatedAt && Number.isFinite(Number(probe.contentVersion))) break;
      stable = probe || stable;
    }

    const base = (await request('GET', '/settings')).json?.settings || {};
    const baseVersion = Number(base.contentVersion) || 0;
    const keep = `Pre Outage ${Date.now()}`;
    const first = await request('PUT', '/settings', {
      token,
      body: { courses: { ...(base.courses || {}), headline: keep }, expectedVersion: baseVersion },
    });
    check('Baseline save before the outage succeeds', first.status === 200,
      `status ${first.status} version ${first.json?.contentVersion} ${first.json?.message || ''}`);
    const immediately = (await request('GET', '/settings')).json?.settings || {};
    check('Baseline value is readable right after the save',
      immediately?.courses?.headline === keep,
      `got "${immediately?.courses?.headline}" version ${immediately?.contentVersion}`);

    // ── Outage ────────────────────────────────────────────────────────────
    mongo.kill();
    await sleep(3000);

    let offlineStatus = 0;
    let offlineRejected = false;
    try {
      const offline = await request('PUT', '/settings', {
        token,
        body: { courses: { ...(base.courses || {}), headline: 'SHOULD NOT SAVE' }, expectedVersion: baseVersion + 1 },
      });
      offlineStatus = offline.status;
      offlineRejected = offline.status >= 500 || offline.json?.success === false;
    } catch (error) {
      offlineRejected = true; // fetch error is also a loud failure
      offlineStatus = -1;
    }
    check('A save during the outage fails loudly (never reports success)',
      offlineRejected, `status ${offlineStatus}`);

    // ── Recovery ─────────────────────────────────────────────────────────
    mongo = startMongo();
    const backUp = await waitForMongo();
    check('MongoDB restarted on the same data directory', backUp);

    let readBack = null;
    for (let i = 0; i < 10; i += 1) {
      try {
        const res = await request('GET', '/settings');
        if (res.status === 200 && res.json?.settings) { readBack = res.json.settings; break; }
      } catch (error) { /* API may reconnect shortly */ }
      await sleep(1500);
    }
    check('API serves settings again after the database returns', Boolean(readBack));
    check('The value saved before the outage is intact',
      readBack?.courses?.headline === keep, `got "${readBack?.courses?.headline}"`);
    check('The failed save did not change the stored content',
      readBack?.courses?.headline !== 'SHOULD NOT SAVE');
    check('Content version did not jump because of the failed save',
      Number(readBack?.contentVersion) === baseVersion + 1,
      `${baseVersion} → ${readBack?.contentVersion}`);
  } catch (error) {
    check('Suite ran to completion', false, error.message);
  } finally {
    if (api) api.kill();
    if (mongo) mongo.kill();
    await sleep(1200);
    try { fs.rmSync(DATA_DIR, { recursive: true, force: true }); } catch (error) { /* locked */ }
  }

  const failed = results.filter((r) => !r.passed);
  console.log(`\n${results.length - failed.length}/${results.length} checks passed`);
  process.exit(failed.length ? 1 : 0);
})();
