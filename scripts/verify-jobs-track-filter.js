/**
 * Course Track filter contract test for the Live Jobs board.
 *
 *   node scripts/verify-jobs-track-filter.js
 *
 * The client's report: applying the "Course Track" filter on the Live Jobs page
 * showed 5 Data Science postings while the board held many more, because the
 * filter matched the literal course title and the copied `recommendedCourseTitle`
 * on older rows had drifted ("Data Science with AI Integration Program" vs
 * "Data Science & Artificial Intelligence Program").
 *
 * This suite builds the same shape in a throwaway database and proves the filter
 * now returns the whole track — by course id and by title — without pulling in a
 * sibling track. Production data is untouched.
 */

const path = require('path');
const { spawn } = require('child_process');

module.paths.push(path.join(__dirname, '..', 'server', 'node_modules'));
const mongoose = require('mongoose');

const PORT = 5204;
const BASE = `http://127.0.0.1:${PORT}`;
const DB_NAME = `aft_tracktest_${Date.now()}`;
const MONGO_URI = `mongodb://127.0.0.1:27018/${DB_NAME}`;

const results = [];
const check = (name, passed, detail = '') => {
  results.push({ name, passed, detail });
  console.log(`${passed ? '  ✅' : '  ❌'} ${name}${detail ? ` — ${detail}` : ''}`);
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const getJobs = async (query) => {
  const res = await fetch(`${BASE}/api/jobs?limit=50&${query}`);
  const json = await res.json().catch(() => ({}));
  return { status: res.status, total: json?.pagination?.total ?? 0, jobs: json?.jobs || [] };
};

(async () => {
  const server = spawn(process.execPath, [path.join(__dirname, '..', 'server', 'server.js')], {
    env: {
      ...process.env,
      PORT: String(PORT),
      MONGODB_URI: MONGO_URI,
      NODE_ENV: 'development',
      SEED_ON_BOOT: 'true',
      SEED_ADMIN_PASSWORD: 'Vertex-Track-Check-2026!z',
      JWT_SECRET: 'track_filter_test_secret_that_is_long_enough_0001',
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

    await mongoose.connect(MONGO_URI, { serverSelectionTimeoutMS: 5000 });
    const db = mongoose.connection.db;

    const ds = await db.collection('courses').insertOne({
      title: 'Data Science & Artificial Intelligence Program',
      slug: 'qa-data-science',
      price: 2999,
      isActive: true,
      createdAt: new Date(),
      updatedAt: new Date(),
    });
    const cyber = await db.collection('courses').insertOne({
      title: 'Cyber Security & Artificial Intelligence Program',
      slug: 'qa-cyber-security',
      price: 2999,
      isActive: true,
      createdAt: new Date(),
      updatedAt: new Date(),
    });

    const job = (title, courseId, courseTitle) => ({
      title,
      company: 'QA Track Partner',
      location: 'Remote',
      employmentType: 'Full-time',
      experienceLevel: 'Mid',
      description: `Track filter fixture — ${title}. Delete me.`,
      recommendedCourse: courseId,
      recommendedCourseTitle: courseTitle,
      isPublished: true,
      isActive: true,
      createdAt: new Date(),
      updatedAt: new Date(),
    });

    await db.collection('jobs').insertMany([
      job('ML Engineer II', ds.insertedId, 'Data Science & Artificial Intelligence Program'),
      job('Data Scientist II', ds.insertedId, 'Data Science with AI Integration Program'),
      job('Senior Data Scientist', ds.insertedId, 'Data Science with AI Integration Program'),
      job('Cyber Security Engineer', cyber.insertedId, 'Cyber Security & Artificial Intelligence Program'),
      job('Unrelated Backend Engineer', null, 'Other Program'),
    ]);

    const byId = await getJobs(`course=${ds.insertedId}`);
    check('Filtering by course id returns every posting of that track', byId.total === 3, `got ${byId.total}`);

    const byTitle = await getJobs(`course=${encodeURIComponent('Data Science & Artificial Intelligence Program')}`);
    check('Filtering by course title returns every posting of that track', byTitle.total === 3, `got ${byTitle.total}`);

    const drifted = byTitle.jobs.filter((j) => /with AI Integration/i.test(j.recommendedCourseTitle || '')).length;
    check('Drifted track labels are included', drifted === 2, `got ${drifted}`);

    const cyberOnly = await getJobs(`course=${encodeURIComponent('Cyber Security & Artificial Intelligence Program')}`);
    check('A sibling track is not swallowed', cyberOnly.total === 1, `got ${cyberOnly.total}`);

    const noFilter = await getJobs('');
    check('The unfiltered board still shows every posting', noFilter.total === 5, `got ${noFilter.total}`);
  } catch (error) {
    check('Suite ran to completion', false, error.message);
  } finally {
    try {
      await mongoose.connection.dropDatabase();
      await mongoose.disconnect();
    } catch (error) { /* cleanup note */ }
    server.kill();
    await sleep(500);
  }

  const failed = results.filter((r) => !r.passed);
  console.log(`\n${results.length - failed.length}/${results.length} checks passed`);
  process.exit(failed.length ? 1 : 0);
})();
