/**
 * Candidate address capture — API level check.
 *
 *   node scripts/verify-lead-address.js
 *
 * Boots the API against a throwaway database and proves:
 *   • the public admission form's payload (with address) is stored and readable
 *   • older lead sources that send no address still work
 *   • the stored address is exactly what was submitted
 */
const path = require('path');
const { spawn } = require('child_process');

module.paths.push(path.join(__dirname, '..', 'server', 'node_modules'));
const mongoose = require('mongoose');

const PORT = Number(process.env.VERIFY_PORT) || 5411;
const BASE = `http://127.0.0.1:${PORT}`;
const DB_NAME = `aft_leadaddr_${Date.now()}`;
const MONGO_URI = `mongodb://127.0.0.1:27018/${DB_NAME}`;
const ADMIN_PASSWORD = 'Vertex-Cohort-2026!z';

const results = [];
const check = (name, passed, detail = '') => {
  results.push({ name, passed, detail });
  console.log(`${passed ? '  ✅' : '  ❌'} ${name}${detail ? ` — ${detail}` : ''}`);
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const request = async (method, url, { token, body } = {}) => {
  const res = await fetch(`${BASE}${url}`, {
    method,
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  let json = null;
  try { json = await res.json(); } catch (error) { json = null; }
  return { status: res.status, json };
};

const ADDRESS = {
  addressLine1: '123 Main Street, Apt 4B',
  city: 'Branchburg',
  state: 'NJ',
  postalCode: '08876',
  country: 'United States',
};

(async () => {
  const server = spawn(process.execPath, [path.join(__dirname, '..', 'server', 'server.js')], {
    env: {
      ...process.env,
      PORT: String(PORT),
      MONGODB_URI: MONGO_URI,
      NODE_ENV: 'development',
      SEED_ON_BOOT: 'true',
      SEED_ADMIN_PASSWORD: ADMIN_PASSWORD,
      JWT_SECRET: 'lead_address_test_secret_that_is_long_enough_0001',
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  server.stdout.on('data', () => {});
  server.stderr.on('data', () => {});

  try {
    let up = false;
    for (let i = 0; i < 40 && !up; i += 1) {
      try { up = (await fetch(`${BASE}/api/health`)).ok; } catch (error) { up = false; }
      if (!up) await sleep(1500);
    }
    check('API is reachable on a throwaway database', up);
    if (!up) throw new Error('server never became reachable');

    let token = '';
    for (let i = 0; i < 20 && !token; i += 1) {
      const res = await request('POST', '/api/auth/login', { body: { email: 'admin@americanfuturetech.com', password: ADMIN_PASSWORD } });
      if (res.status === 200 && res.json?.token) token = res.json.token;
      else await sleep(1500);
    }
    check('Admin login works', Boolean(token));

    const email = `address-check-${Date.now()}@example.com`;
    const submit = await request('POST', '/api/leads/apply', {
      body: {
        fullName: 'Address Check Candidate',
        email,
        phone: '+1 555 010 0100',
        ...ADDRESS,
        preferredBatch: 'Weekend Live (2 Hours)',
        marketingSource: 'Address Regression',
      },
    });
    check('Admission form submission with address is accepted',
      submit.status === 200 || submit.status === 201, `status ${submit.status}`);

    const leads = await request('GET', `/api/leads?search=${encodeURIComponent(email)}`, { token });
    const list = leads.json?.leads || [];
    const lead = list.find((l) => l.email === email) || list[0] || {};
    check('Lead is stored', Boolean(lead.email), `count ${list.length}`);
    check('Street address persists', lead.addressLine1 === ADDRESS.addressLine1, `got "${lead.addressLine1}"`);
    check('City persists', lead.city === ADDRESS.city, `got "${lead.city}"`);
    check('State persists', lead.state === ADDRESS.state, `got "${lead.state}"`);
    check('ZIP persists', lead.postalCode === ADDRESS.postalCode, `got "${lead.postalCode}"`);

    const legacyEmail = `legacy-lead-${Date.now()}@example.com`;
    const legacy = await request('POST', '/api/leads/apply', {
      body: { fullName: 'Contact Form Lead', email: legacyEmail, phone: '+1 555 010 0111' },
    });
    check('A lead source that sends no address still succeeds',
      legacy.status === 200 || legacy.status === 201, `status ${legacy.status}`);
  } catch (error) {
    check('Suite ran to completion', false, error.message);
  } finally {
    server.kill();
    await sleep(800);
    try {
      await mongoose.connect(MONGO_URI, { serverSelectionTimeoutMS: 5000 });
      await mongoose.connection.dropDatabase();
      await mongoose.disconnect();
    } catch (error) { /* cleanup note */ }
  }

  const failed = results.filter((r) => !r.passed);
  console.log(`\n${results.length - failed.length}/${results.length} checks passed`);
  process.exit(failed.length ? 1 : 0);
})();
