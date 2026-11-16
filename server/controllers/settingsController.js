const crypto = require('crypto');
const SiteSettings = require('../models/SiteSettings');
const AuditLog = require('../models/AuditLog');
const { encryptSecret, decryptSecret, maskSecret } = require('../utils/secretVault');
const {
  planWebhookRepair,
  applyWebhookRepair,
  probeWebhookUrl,
} = require('../utils/stripeWebhookRepair');
const { sendError } = require('../utils/apiError');
const publicCache = require('../utils/publicCache');
const { CANONICAL_SITE_ORIGIN, isRetiredOrigin } = require('../config/site');
const {
  getPaymentStatus,
  setRuntimeSecrets,
  setRuntimeCurrency,
  getStripe,
  alignModeWithSecret,
  REQUIRED_WEBHOOK_EVENTS,
  WEBHOOK_PATH,
  INSTALLMENT_METHODS,
} = require('../config/payments');

// How long a public settings reply may be reused before the database is asked
// again. Short enough that a save is visible almost immediately even if an
// invalidation is ever missed, long enough that a burst of visitors costs one
// query instead of one each.
const PUBLIC_SETTINGS_TTL_MS = 30 * 1000;

/**
 * Public response caching.
 *
 * `/api/settings` is fetched by every page of the public site and is the single
 * largest reply the site downloads (148 kB live). The document is small in
 * production, but each request also runs the schema-default back-fill queries
 * above and round-trips to Atlas — 1.3–1.9 s measured live, on every visit.
 * The reply is now cached in-process for a short window and dropped by every
 * write path below, so the admin's change still appears immediately while
 * repeat visitors skip the query entirely.
 *
 * The ETag is sent with it: the browser revalidates and gets a bodiless 304
 * instead of re-downloading the whole document.
 */
const sendCachedJson = (res, { payload, req }) => {
  const body = JSON.stringify(payload);
  const etag = `W/"${crypto.createHash('sha1').update(body).digest('base64url')}"`;

  res.set('Cache-Control', 'no-cache');
  // A CDN in front of the API keeps its own copy regardless of the browser
  // header; without this an edge could serve yesterday's settings after a save.
  res.set('CDN-Cache-Control', 'no-store');
  res.set('Surrogate-Control', 'no-store');
  /*
   * The content version travels as a header too, not only inside the body: a
   * proxy that re-serialises or truncates the JSON cannot hide it, and support
   * can answer "which version is this device seeing?" with a single HEAD/GET
   * without reading a 150 kB document.
   */
  const contentVersion = Number(payload?.settings?.contentVersion);
  if (Number.isFinite(contentVersion)) res.set('X-Content-Version', String(contentVersion));
  res.set('ETag', etag);

  if (req?.headers?.['if-none-match']?.split(',').map((v) => v.trim()).includes(etag)) {
    return res.status(304).end();
  }

  res.set('Content-Type', 'application/json; charset=utf-8');
  return res.send(body);
};

// @desc    Get site settings
// @route   GET /api/settings
// @access  Public (richer reply for an authenticated admin)
const getSiteSettings = async (req, res) => {
  try {
    const wantsEditorMaps = Boolean(req.user);
    const cacheKey = wantsEditorMaps
      ? `${publicCache.CACHE_KEYS.publicSettings}:admin`
      : publicCache.CACHE_KEYS.publicSettings;

    const { body } = await publicCache.read(cacheKey, PUBLIC_SETTINGS_TTL_MS, () =>
      buildPublicSettingsPayload(wantsEditorMaps));

    return sendCachedJson(res, { payload: body, req });
  } catch (error) {
    return sendError(res, error);
  }
};

/**
 * The settings document as the public site should receive it.
 *
 * Anonymous callers never get `textOverrides` / `imageOverrides`: those maps
 * are read exclusively by the inline editor (and the admin CMS), and shipping
 * them to visitors was 94 kB of the 148 kB document — the reply was 148 kB of
 * each page's weight on every page, 94 kB of it.
 *
 * The inline editor never loads them from here anyway: it reads one route at a
 * time from `GET /api/settings/site-editor?route=…`, so nothing loses data.
 */
/**
 * The settings snapshot the serving process embeds in the HTML it hands out.
 *
 * Why: the client shipped the coded defaults first and swapped in the saved
 * content once `/api/settings` answered, so a reload showed the OLD wording for
 * a moment and then the new one ("phle old vala text aata hai phir new vala").
 * A browser cache of the previous reply made it worse, and no client-side cache
 * can fix it: the HTML is the first thing the browser has, so the current text
 * has to BE in the HTML.
 *
 * Same payload the anonymous API serves — gateway secrets are stripped and the
 * inline editor's override maps are never included, because this JSON is
 * readable by anyone who views source.
 */
const getBootstrapSettings = async () => {
  const { body } = await publicCache.read(
    `${publicCache.CACHE_KEYS.publicSettings}:bootstrap`,
    PUBLIC_SETTINGS_TTL_MS,
    () => buildPublicSettingsPayload(false),
  );
  return body?.settings || null;
};

/**
 * The published inline-editor overrides for ONE route, for the first paint.
 *
 * The public applier could only warm-start from its own browser cache, so text
 * the client edited in the inline editor ("Edit this page") went back to the
 * coded wording until /api/settings/site-editor answered — the same
 * old-then-new swap the embedded settings snapshot removes, for the half of the
 * page that the inline editor owns.
 *
 * Returned for EVERY route, including the ones with nothing saved: an empty
 * answer is itself information, because it stops a stale browser copy of a
 * deleted edit from being painted first.
 */
const getBootstrapOverrides = async (route) => {
  const normalized = normalizeRoute(route);
  if (!normalized) return null;
  const { body } = await publicCache.read(
    `${publicCache.CACHE_KEYS.publicSettings}:overrides:${normalized}`,
    PUBLIC_SETTINGS_TTL_MS,
    async () => {
      const settings = await SiteSettings.findOne().lean();
      return {
        text: (settings?.textOverrides?.[normalized]) || {},
        images: (settings?.imageOverrides?.[normalized]) || {},
      };
    },
  );
  return { route: normalized, ...(body || { text: {}, images: {} }) };
};

const buildPublicSettingsPayload = async (includeEditorMaps) => {
  let settings = await SiteSettings.findOne();
  if (!settings) {
    settings = await SiteSettings.create({});
  } else {
    let modified = false;
    const schemaDefaults = new SiteSettings().toObject();
    const keysToCheck = ['hero', 'personalizedLearning', 'capstone', 'roadmap', 'aboutCMS', 'globalCtas', 'trustedCompanies', 'sisterCompany', 'pedagogy', 'careerSupport', 'headerMenu', 'careerOpportunities'];

    // Populate the leadership roster for existing databases that predate the team CMS
    if (!settings.leadership || settings.leadership.length === 0) {
      settings.leadership = schemaDefaults.leadership;
      modified = true;
    }

    for (const key of keysToCheck) {
      if (!settings[key] || (typeof settings[key] === 'object' && Object.keys(settings[key].toObject ? settings[key].toObject() : settings[key]).length === 0)) {
        settings[key] = schemaDefaults[key];
        modified = true;
      }
    }

    // Check specifically if capstone.tools or roadmap.steps or trustedCompanies.companies are empty
    if (!settings.capstone?.tools || settings.capstone.tools.length === 0) {
      if (!settings.capstone) settings.capstone = {};
      settings.capstone.tools = schemaDefaults.capstone.tools;
      modified = true;
    }
    if (!settings.roadmap?.steps || settings.roadmap.steps.length === 0) {
      if (!settings.roadmap) settings.roadmap = {};
      settings.roadmap.steps = schemaDefaults.roadmap.steps;
      modified = true;
    }
    if (!settings.trustedCompanies?.companies || settings.trustedCompanies.companies.length === 0) {
      if (!settings.trustedCompanies) settings.trustedCompanies = {};
      settings.trustedCompanies.companies = schemaDefaults.trustedCompanies.companies;
      modified = true;
    }

    if (modified) {
      await settings.save();
    }
  }

  // Gateway secrets are write-only: the browser never receives them.
  const plain = stripGatewaySecrets(settings);
  if (!includeEditorMaps) {
    delete plain.textOverrides;
    delete plain.imageOverrides;
  }
  return { success: true, settings: plain };
};

// Document fields mongoose manages — never written back from a request body.
/* Fields the server owns. A request body may never write them: the version is
   incremented by the write path itself, and letting a client post its own value
   would let a stale form "win" the concurrency check it is supposed to lose. */
const SYSTEM_PATHS = ['_id', '__v', 'createdAt', 'updatedAt', 'contentVersion', 'lastChangedSections', 'expectedVersion'];

const sanitizeSettingsPayload = (body) => {
  const clean = {};
  for (const [key, value] of Object.entries(body || {})) {
    if (!SYSTEM_PATHS.includes(key)) clean[key] = value;
  }
  return clean;
};

/**
 * Find payload paths the schema does not declare.
 *
 * Mongoose runs with `strict: true`, so unknown paths are dropped while the
 * request still returns 200 OK — the exact reason an admin could "successfully
 * save" capstone projects that never appeared on the site. We now report these
 * paths back to the caller instead of pretending the save worked.
 */
/**
 * Flatten every storable path of the settings schema, including paths that live
 * inside embedded sub-documents and arrays of sub-documents.
 *
 * Why: mongoose registers a sub-document (`sisterCompany`, `pedagogy`, `footer`,
 * `careerSupport`) as ONE path — `schema.paths['footer.columns']` does not exist
 * even though the value saves perfectly — and an array of sub-documents only
 * exposes its fields under `path.caster.schema`. Reading `schema.paths` alone
 * therefore reported the whole Team & Alliances tab as "NOT saved" and painted
 * a red banner over data that had in fact been written. Walking the tree is what
 * separates a nested branch from a genuinely unknown field.
 *
 * @returns {Map<string,'Mixed'|'Map'|string>} dotted path → mongoose instance
 */
const buildStorablePathIndex = (sch, prefix = '', out = new Map()) => {
  for (const key of Object.keys(sch.paths)) {
    const node = sch.paths[key];
    const full = prefix ? `${prefix}.${key}` : key;
    const instance = node?.instance || node?.caster?.instance || '';
    out.set(full, instance);

    // Embedded sub-document (single or array) → its fields are storable too.
    const childSchema = node?.schema || node?.caster?.schema;
    if (childSchema && childSchema.paths) {
      buildStorablePathIndex(childSchema, full, out);
    }
  }
  return out;
};

const STORABLE_PATHS = buildStorablePathIndex(SiteSettings.schema);

/** Is this path — or a branch below it — declared by the schema? */
const isStorablePath = (path) => {
  if (STORABLE_PATHS.has(path)) return true;
  const prefix = `${path}.`;
  for (const known of STORABLE_PATHS.keys()) {
    if (known.startsWith(prefix)) return true;
  }
  return false;
};

/** Free-form Mixed/Map sections (the site editor overrides) accept any key. */
const isFreeFormPath = (path) => {
  const instance = STORABLE_PATHS.get(path);
  return instance === 'Mixed' || instance === 'Map';
};

const findUnstorablePaths = (body) => {
  const unknown = [];
  if (!body || typeof body !== 'object') return unknown;

  /** Deepest declared path for a payload key, so arrays of sub-docs can be checked. */
  const leafPrefix = (path) => {
    let best = '';
    const prefix = `${path}.`;
    for (const known of STORABLE_PATHS.keys()) {
      if (known.startsWith(prefix) && known.length > best.length) best = known;
    }
    return best;
  };

  for (const [key, value] of Object.entries(body)) {
    if (SYSTEM_PATHS.includes(key)) continue;
    if (!isStorablePath(key)) {
      unknown.push(key);
      continue;
    }
    if (!value || typeof value !== 'object' || Array.isArray(value)) continue;
    // /api/settings is where the inline site editor stores `textOverrides` and
    // `imageOverrides`, whose route names (`/about`, `/privacy`) are data, not
    // schema keys. Skip those maps entirely.
    if (isFreeFormPath(key)) continue;

    for (const [subKey, subValue] of Object.entries(value)) {
      if (SYSTEM_PATHS.includes(subKey)) continue;
      const subPathName = `${key}.${subKey}`;
      if (!isStorablePath(subPathName)) {
        unknown.push(subPathName);
        continue;
      }
      if (isFreeFormPath(subPathName)) continue;

      // Arrays of sub-documents: verify the keys inside each entry too.
      if (!Array.isArray(subValue)) continue;
      const declared = STORABLE_PATHS.get(subPathName);
      const childPrefix = leafPrefix(subPathName);
      const declaredFields = declared === 'Array' && childPrefix
        ? [...STORABLE_PATHS.keys()]
            .filter((p) => p.startsWith(`${subPathName}.`))
            .map((p) => p.slice(subPathName.length + 1).split('.')[0])
        : [];
      if (!declaredFields.length) continue;

      for (const item of subValue.slice(0, 25)) {
        if (!item || typeof item !== 'object') continue;
        for (const innerKey of Object.keys(item)) {
          if (SYSTEM_PATHS.includes(innerKey)) continue;
          if (!declaredFields.includes(innerKey)) unknown.push(`${subPathName}[].${innerKey}`);
        }
      }
    }
  }

  return unknown;
};

// @desc    Update site settings
// @route   PUT /api/settings
// @access  Private (SuperAdmin, Admin)
/**
 * The content version a save was made from.
 *
 * Accepted from the body (`expectedVersion`) or the `x-content-version` header,
 * because screens that save through a shared axios instance cannot always touch
 * the payload. `null` means the caller did not state one — an older build, or a
 * script — and the save is allowed for now so nothing breaks; the mismatch check
 * only ever refuses a save that explicitly claims an outdated version.
 */
const readExpectedVersion = (req) => {
  const fromBody = req.body?.expectedVersion;
  if (fromBody !== undefined && fromBody !== null && fromBody !== '') {
    const value = Number(fromBody);
    if (Number.isFinite(value) && value >= 0) return Math.floor(value);
  }
  const header = req.get ? req.get('x-content-version') : undefined;
  if (header !== undefined) {
    const value = Number(header);
    if (Number.isFinite(value) && value >= 0) return Math.floor(value);
  }
  return null;
};

/** Top-level sections whose value actually differs after a save. */
const changedSections = (before, after, keys) => keys.filter((key) => {
  try {
    return JSON.stringify(before?.[key]) !== JSON.stringify(after?.[key]);
  } catch (error) {
    return true;
  }
});

/** Bump the server-owned content version and remember what changed. */
const stampContentVersion = (settings, sections) => {
  settings.contentVersion = (Number(settings.contentVersion) || 0) + 1;
  const unique = [...new Set((sections || []).filter(Boolean))].slice(0, 25);
  settings.lastChangedSections = unique;
  return settings.contentVersion;
};

const updateSiteSettings = async (req, res) => {
  try {
    const ignoredPaths = findUnstorablePaths(req.body);
    if (ignoredPaths.length) {
      console.warn(
        `[Settings] ⚠️  Payload contained fields this schema cannot store and they were IGNORED: ${ignoredPaths.join(', ')}`,
      );
    }

    const payload = sanitizeSettingsPayload(req.body);

    // The gateway block is excluded from the general settings save on purpose:
    // the browser only ever holds masked hints, so writing this key back would
    // wipe the encrypted Stripe secrets. It is saved through the dedicated
    // PUT /api/settings/payment-gateway endpoint instead.
    if (payload.paymentGateway) delete payload.paymentGateway;

    /*
     * The inline site editor's overrides are NOT part of this document save.
     *
     * Every admin screen (Content CMS, Header, Footer, Site Images, Props) saves
     * the WHOLE settings object it loaded on mount. If that object still carries
     * the overrides from before a page was edited, `settings.set(payload)` writes
     * the old map back and the inline editor's published text silently reverts —
     * the admin sees the change, then it disappears on the next refresh.
     *
     * They have their own endpoints (`PUT /api/settings/site-editor`) and are
     * only ever written there, so a bulk save can no longer clobber them.
     */
    delete payload.textOverrides;
    delete payload.imageOverrides;

    let settings = await SiteSettings.findOne().lean();

    /*
     * Optimistic concurrency, enforced by the DATABASE — not by a read-then-write.
     *
     * Every CMS screen posts the whole settings document it loaded on mount, so
     * two screens (or two admins, or the same admin in two tabs) can hold
     * different snapshots, and the later save silently restores the sections the
     * other one had already changed: "maine update kiya, phir purana ho gaya".
     *
     * A save states the version it was made from, and the write only happens if
     * that version is still current — as part of the same atomic MongoDB update.
     * Checking first and writing afterwards looked correct but both requests read
     * the same version, both passed, and both wrote (the concurrency test caught
     * exactly that). Now the loser matches no document and gets a 409 instead of
     * overwriting the winner.
     */
    const expectedVersion = readExpectedVersion(req);
    const currentVersion = Number(settings?.contentVersion) || 0;
    if (expectedVersion !== null && expectedVersion !== currentVersion) {
      return res.status(409).json({
        success: false,
        code: 'STALE_CONTENT',
        message:
          'The website content changed after this form was opened, so this save was not applied. '
          + 'Reload the page to get the latest content, then make your change again.',
        currentVersion,
        currentUpdatedAt: settings?.updatedAt || null,
        lastChangedSections: settings?.lastChangedSections || [],
      });
    }

    if (!settings) {
      settings = await SiteSettings.create({
        ...payload,
        contentVersion: 1,
        lastChangedSections: Object.keys(payload).slice(0, 25),
      });
    } else {
      const filter = { _id: settings._id };
      if (expectedVersion !== null) {
        // A document created before the counter existed has no field at all, and
        // "version 0" must still be able to save once.
        if (expectedVersion === 0) {
          filter.$or = [{ contentVersion: 0 }, { contentVersion: { $exists: false } }];
        } else {
          filter.contentVersion = expectedVersion;
        }
      }

      const sections = changedSections(settings, payload, Object.keys(payload));
      const updated = await SiteSettings.findOneAndUpdate(
        filter,
        {
          $set: { ...payload, lastChangedSections: sections.slice(0, 25) },
          $inc: { contentVersion: 1 },
        },
        { new: true, runValidators: false },
      );

      if (!updated) {
        const now = await SiteSettings.findOne().lean();
        return res.status(409).json({
          success: false,
          code: 'STALE_CONTENT',
          message:
            'The website content changed while this save was being written, so it was not applied. '
            + 'Reload the page to get the latest content, then make your change again.',
          currentVersion: Number(now?.contentVersion) || 0,
          currentUpdatedAt: now?.updatedAt || null,
          lastChangedSections: now?.lastChangedSections || [],
        });
      }

      settings = updated;
    }

    // The public reply is cached: drop it so the next visitor (and the admin's
    // own browser, on reload) sees this save instead of the previous document.
    publicCache.invalidate();

    await AuditLog.create({
      actor: req.user?._id,
      actorName: req.user?.name || 'SuperAdmin',
      actorRole: req.user?.role || 'SUPERADMIN',
      action: 'SITE_SETTINGS_UPDATED',
      entity: 'SiteSettings',
      details: 'Global site configuration, CMS sections, and banners updated',
    });

    return res.status(200).json({
      success: true,
      settings,
      contentVersion: settings.contentVersion,
      changedSections: settings.lastChangedSections,
      ignoredPaths,
      warning: ignoredPaths.length
        ? `These fields are not part of the settings schema and were NOT saved: ${ignoredPaths.join(', ')}`
        : null,
    });
  } catch (error) {
    return sendError(res, error);
  }
};


// @desc    Get audit logs
// @route   GET /api/settings/audit-logs
// @access  Private (SuperAdmin, Admin)
const getAuditLogs = async (req, res) => {
  try {
    const logs = await AuditLog.find().sort({ createdAt: -1 }).limit(100);
    return res.status(200).json({ success: true, count: logs.length, logs });
  } catch (error) {
    return sendError(res, error);
  }
};

// ─────────────────────────────────────────────────────────────────────────────
// Inline site editor — per-route text & image overrides
// ─────────────────────────────────────────────────────────────────────────────

// Ceilings for the inline editor. They exist to stop abuse, not to refuse real
// work: this site edits dozens of pages by hand, and a page whose wording is
// largely CMS-driven holds many single-sentence overrides. Hitting a ceiling
// made Publish fail with a 400 ("the admin's edit does not save"), so the limits
// are set well above anything a hand-edited site realistically produces.
const EDITOR_LIMITS = {
  routeLength: 120,
  keyLength: 140,
  textLength: 2000,
  imageUrlLength: 1000,
  entriesPerRoute: 1500,
  routes: 400,
};

const normalizeRoute = (route) => {
  const raw = String(route || '/').split('?')[0].split('#')[0];
  const clean = raw.replace(/\/+$/, '') || '/';
  if (clean.length > EDITOR_LIMITS.routeLength) return null;
  if (!/^\/[A-Za-z0-9\-_/:.@~]*$/.test(clean)) return null;
  return clean;
};

const isSafeImageUrl = (value) => {
  const url = String(value || '').trim();
  if (!url || url.length > EDITOR_LIMITS.imageUrlLength) return false;
  return /^(https?:\/\/|\/)[^\s"'<>]+$/i.test(url);
};

const OVERRIDE_KEY_PATTERN = /^[A-Za-z0-9_\-:#>.]+$/;

/**
 * Normalise one override entry.
 *
 * Returns `{ entry }` when it can be stored, or `{ reason }` when it cannot. The
 * reason travels back to the editor so the admin is told WHICH entry failed and
 * WHY — previously a too-long key or value was dropped with nothing but an
 * anonymous "N were rejected" count to go on.
 */
const normalizeEntry = (key, entry, kind) => {
  const keyStr = String(key ?? '');
  if (!keyStr) return { reason: 'the element key is empty' };
  if (keyStr.length > EDITOR_LIMITS.keyLength) {
    return { reason: `its key is ${keyStr.length} characters long, over the ${EDITOR_LIMITS.keyLength}-character limit` };
  }
  if (!OVERRIDE_KEY_PATTERN.test(keyStr)) {
    return { reason: 'its key contains characters the editor cannot store' };
  }

  const value = typeof entry === 'string' ? entry : entry?.value;
  if (typeof value !== 'string') return { reason: 'no value was captured for it' };

  let trimmed = value.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '');

  /*
   * Collapse whitespace in TEXT values only. A sentence copied from a document
   * arrives with runs of spaces or newlines; HTML paints those as one space, but
   * the value is stored verbatim and written into the page's text node, so the
   * indentation showed up as a gap ("          1-on-1" was live). Image URLs are
   * left exactly as given — they are addresses, not prose.
   */
  if (kind !== 'image') {
    trimmed = trimmed.replace(/[\s\u00a0]+/g, ' ').trim();
  }

  if (kind === 'image') {
    if (!isSafeImageUrl(trimmed)) {
      return { reason: `the image URL must start with https:// (or /) and stay under ${EDITOR_LIMITS.imageUrlLength} characters` };
    }
  } else if (trimmed.length > EDITOR_LIMITS.textLength) {
    return { reason: `the text is ${trimmed.length} characters long, over the ${EDITOR_LIMITS.textLength}-character limit` };
  }

  const original = typeof entry?.original === 'string' ? entry.original.slice(0, EDITOR_LIMITS.textLength) : '';

  return {
    entry: {
      key: keyStr,
      value: trimmed,
      original,
      updatedAt: new Date(),
    },
  };
};

// @desc    Read the overrides for one public route
// @route   GET /api/settings/site-editor?route=/courses
// @access  Public
const getSiteEditorOverrides = async (req, res) => {
  try {
    const route = normalizeRoute(req.query.route);
    if (!route) {
      return res.status(400).json({ success: false, message: 'A valid route (e.g. /courses) is required.' });
    }

    const settings = await SiteSettings.findOne().lean();
    // Never let a browser or an edge answer this from an older copy: the whole
    // point of the request is "what is saved right now".
    res.set('Cache-Control', 'no-store, must-revalidate');
    res.set('CDN-Cache-Control', 'no-store');
    res.set('Surrogate-Control', 'no-store');
    return res.status(200).json({
      success: true,
      route,
      version: settings?.updatedAt || null,
      contentVersion: Number(settings?.contentVersion) || 0,
      text: settings?.textOverrides?.[route] || {},
      images: settings?.imageOverrides?.[route] || {},
    });
  } catch (error) {
    return sendError(res, error);
  }
};

// @desc    Save (merge) text/image edits for one public route
// @route   PUT /api/settings/site-editor
// @access  Private (SuperAdmin / SETTINGS_EDIT / HOMEPAGE_EDIT)
const saveSiteEditorOverrides = async (req, res) => {
  try {
    const { route: rawRoute, text = {}, images = {}, removeText = [], removeImages = [] } = req.body || {};

    const route = normalizeRoute(rawRoute);
    if (!route) {
      return res.status(400).json({ success: false, message: 'A valid route (e.g. /courses) is required.' });
    }

    let settings = await SiteSettings.findOne();
    if (!settings) settings = new SiteSettings();

    const textMap = { ...(settings.textOverrides ? Object.fromEntries(Object.entries(settings.textOverrides)) : {}) };
    const imageMap = { ...(settings.imageOverrides ? Object.fromEntries(Object.entries(settings.imageOverrides)) : {}) };

    const routeText = { ...(textMap[route] || {}) };
    const routeImages = { ...(imageMap[route] || {}) };

    const rejected = [];      // legacy: ["text.<key>", ...] — kept for older clients
    const rejections = [];    // { kind, key, reason } — what the editor now reports
    let accepted = 0;

    for (const [key, entry] of Object.entries(text)) {
      const { entry: normalized, reason } = normalizeEntry(key, entry, 'text');
      if (!normalized) {
        rejected.push(`text.${key}`);
        rejections.push({ kind: 'text', key: String(key), reason });
        continue;
      }
      routeText[normalized.key] = { original: normalized.original, value: normalized.value, updatedAt: normalized.updatedAt };
      accepted += 1;
    }

    for (const [key, entry] of Object.entries(images)) {
      const { entry: normalized, reason } = normalizeEntry(key, entry, 'image');
      if (!normalized) {
        rejected.push(`image.${key}`);
        rejections.push({ kind: 'image', key: String(key), reason });
        continue;
      }
      routeImages[normalized.key] = { original: normalized.original, value: normalized.value, updatedAt: normalized.updatedAt };
      accepted += 1;
    }

    removeText.forEach((key) => { delete routeText[key]; });
    removeImages.forEach((key) => { delete routeImages[key]; });

    if (Object.keys(routeText).length > EDITOR_LIMITS.entriesPerRoute) {
      return res.status(400).json({
        success: false,
        message: `Too many text overrides for one page (limit ${EDITOR_LIMITS.entriesPerRoute}).`,
      });
    }

    if (Object.keys(routeText).length === 0) delete textMap[route]; else textMap[route] = routeText;
    if (Object.keys(routeImages).length === 0) delete imageMap[route]; else imageMap[route] = routeImages;

    if (Object.keys(textMap).length > EDITOR_LIMITS.routes || Object.keys(imageMap).length > EDITOR_LIMITS.routes) {
      return res.status(400).json({
        success: false,
        message: `Too many edited pages (limit ${EDITOR_LIMITS.routes}).`,
      });
    }

    settings.textOverrides = textMap;
    settings.imageOverrides = imageMap;
    settings.markModified('textOverrides');
    settings.markModified('imageOverrides');
    // A publish is a content change like any other: it moves the version, so open
    // tabs and other devices revalidate, and a bulk save made from an older
    // snapshot is refused instead of undoing it.
    stampContentVersion(settings, [`overrides:${route}`]);
    await settings.save();
    publicCache.invalidate();

    await AuditLog.create({
      actor: req.user?._id,
      actorName: req.user?.name || 'Administrator',
      actorRole: req.user?.role || 'SUPERADMIN',
      action: 'SITE_TEXT_EDITED',
      entity: 'SiteSettings',
      details: `Inline editor saved ${accepted} change(s) on ${route}` + (rejected.length ? ` — rejected: ${rejected.join(', ')}` : ''),
    }).catch(() => {});

    return res.status(200).json({
      success: true,
      route,
      version: settings.updatedAt || null,
      contentVersion: settings.contentVersion,
      text: routeText,
      images: routeImages,
      saved: accepted,
      rejected,
      rejections,
    });
  } catch (error) {
    return sendError(res, error);
  }
};

// @desc    Reset every override on one page (restore the coded defaults)
// @route   DELETE /api/settings/site-editor?route=/courses
// @access  Private (SuperAdmin / SETTINGS_EDIT / HOMEPAGE_EDIT)
const resetSiteEditorRoute = async (req, res) => {
  try {
    const route = normalizeRoute(req.query.route || req.body?.route);
    if (!route) {
      return res.status(400).json({ success: false, message: 'A valid route (e.g. /courses) is required.' });
    }

    const settings = await SiteSettings.findOne();
    if (!settings) return res.status(200).json({ success: true, route, text: {}, images: {} });

    const textMap = { ...(settings.textOverrides || {}) };
    const imageMap = { ...(settings.imageOverrides || {}) };
    const removedText = Object.keys(textMap[route] || {}).length;
    const removedImages = Object.keys(imageMap[route] || {}).length;

    delete textMap[route];
    delete imageMap[route];

    settings.textOverrides = textMap;
    settings.imageOverrides = imageMap;
    settings.markModified('textOverrides');
    settings.markModified('imageOverrides');
    stampContentVersion(settings, [`overrides:${route}`]);
    await settings.save();
    publicCache.invalidate();

    await AuditLog.create({
      actor: req.user?._id,
      actorName: req.user?.name || 'Administrator',
      actorRole: req.user?.role || 'SUPERADMIN',
      action: 'SITE_TEXT_RESET',
      entity: 'SiteSettings',
      details: `Inline editor reset ${route} (${removedText} text, ${removedImages} image override(s) removed)`,
    }).catch(() => {});

    return res.status(200).json({ success: true, route, text: {}, images: {}, removedText, removedImages });
  } catch (error) {
    return sendError(res, error);
  }
};

// @desc    Every page that has text/image edits, in one list (admin overview)
// @route   GET /api/settings/site-editor/summary
// @access  Private (SuperAdmin / SETTINGS_VIEW / SETTINGS_EDIT)
const getSiteEditorSummary = async (req, res) => {
  try {
    const settings = await SiteSettings.findOne().lean();
    const textMap = settings?.textOverrides || {};
    const imageMap = settings?.imageOverrides || {};

    const routes = Array.from(new Set([...Object.keys(textMap), ...Object.keys(imageMap)]));
    const pages = routes.map((route) => {
      const text = textMap[route] || {};
      const images = imageMap[route] || {};
      const entries = Object.values(text).map((e) => e?.updatedAt).filter(Boolean);
      return {
        route,
        textCount: Object.keys(text).length,
        imageCount: Object.keys(images).length,
        total: Object.keys(text).length + Object.keys(images).length,
        updatedAt: entries.length ? new Date(Math.max(...entries.map((d) => new Date(d).getTime()))) : null,
        samples: Object.values(text).slice(0, 3).map((e) => ({ original: e?.original || '', value: e?.value || '' })),
      };
    }).sort((a, b) => b.total - a.total);

    return res.status(200).json({
      success: true,
      pages,
      totals: {
        pages: pages.length,
        text: pages.reduce((sum, p) => sum + p.textCount, 0),
        images: pages.reduce((sum, p) => sum + p.imageCount, 0),
      },
    });
  } catch (error) {
    return sendError(res, error);
  }
};

/**
 * The API origin as the outside world reaches it. The admin panel always talks
 * to the API host, so its own request is the most reliable source once Render's
 * proxy headers are taken into account (`trust proxy` is not relied upon here).
 */
const publicApiOrigin = (req) => {
  // An explicit override always wins (proxy setups that rewrite the host).
  const override = String(process.env.PUBLIC_API_URL || '').trim();
  if (override) return override.replace(/\/+$/, '');

  /*
   * The site's own canonical origin, when the deployment declares one.
   *
   * This is the important one for Stripe: the panel used to derive the webhook
   * URL from whatever `Host` the admin happened to load the page on. The client
   * still has leftover Hostinger sites (testapi.…, api.…), so opening the panel
   * on one of those would have CREATED a webhook at
   * `https://testapi.…/api/payments/webhook` — which then fails every delivery,
   * and is exactly the state their Stripe dashboard was in: two endpoints, both
   * erroring, and none at the domain that actually serves the site. CLIENT_URL is
   * the domain the deployment itself advertises, so the endpoint Stripe is given
   * is the one that will answer.
   */
  /*
   * The deployment's declared site origin, unless that value points at a host we
   * retired. This used to be CLIENT_URL directly — and the live CLIENT_URL was
   * found set to `https://test.americanfuturetechllc.com`, a Hostinger leftover
   * that serves no app. Every call to Stripe therefore named a dead webhook URL,
   * while the domain customers buy on had no endpoint at all. A retired host is
   * now skipped rather than trusted.
   */
  const explicitSite = String(process.env.PUBLIC_SITE_ORIGIN || '').trim().replace(/\/+$/, '');
  if (explicitSite) return explicitSite;

  const clientUrl = String(process.env.CLIENT_URL || '').trim().replace(/\/+$/, '');
  if (clientUrl && /^https?:\/\//i.test(clientUrl) && !isRetiredOrigin(clientUrl)) return clientUrl;

  const host = String(req?.headers?.['x-forwarded-host'] || req?.get?.('host') || '')
    .split(',')[0]
    .trim();
  if (!host) return '';

  const forwardedProto = String(req?.headers?.['x-forwarded-proto'] || '').split(',')[0].trim();
  // `trust proxy` is intentionally not enabled, so req.protocol is "http" behind
  // a TLS-terminating proxy. Anything that is not a local host is therefore
  // https, unless the proxy explicitly told us otherwise — the URL handed to
  // Stripe must not be http or the webhook will never arrive.
  const isLocal = /^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/.test(host);
  const proto = forwardedProto || (isLocal ? req?.protocol || 'http' : 'https');
  const candidate = `${proto}://${host}`.replace(/\/+$/, '');

  // Same rule for the request itself: if the panel was opened on a retired
  // subdomain, derive nothing from it. The canonical domain is the only URL
  // Stripe can actually reach.
  if (!isLocal && isRetiredOrigin(candidate)) return CANONICAL_SITE_ORIGIN;
  return candidate;
};

/**
 * Which environment is this secret key actually in?
 *
 * Stripe's Account object carries no `livemode` field of its own (the raw API
 * response proves it), so `accounts.retrieve()` left `account.livemode`
 * undefined and a genuine live key was reported as "test" right next to its own
 * sk_live_… hint — the panel then stamped TEST on a live gateway. The key
 * prefix is authoritative: sk_live_/rk_live_ can only ever be live and
 * sk_test_/rk_test_ can only ever be test, and it is the same signal the
 * gateway uses to pick its runtime mode, so the report can never disagree with
 * what checkout will actually do. `account.livemode` is kept as a fallback for
 * keys without a standard prefix.
 */
const keyEnvironment = ({ secretKey, account } = {}) => {
  const key = String(secretKey || '').trim();
  const live = /^(sk|rk)_live_/.test(key) || account?.livemode === true;
  return live ? 'live' : 'test';
};

/**
 * The single source of truth for "can this gateway take money right now?" —
 * shared by the admin panel, so the steps it lists and the API's own status can
 * never disagree.
 */
const buildGatewaySetup = ({ gateway = {}, payments, req }) => {
  const secretKeyConfigured =
    Boolean(gateway.secretKeyEncrypted) || Boolean(process.env.STRIPE_SECRET_KEY);
  const webhookSecretConfigured =
    Boolean(gateway.webhookSecretEncrypted) || Boolean(process.env.STRIPE_WEBHOOK_SECRET);
  const enabled = gateway.enabled !== false;
  const live = (gateway.mode === 'live') || payments?.mode === 'live';

  const steps = [
    {
      id: 'account',
      title: 'Stripe keys',
      done: secretKeyConfigured,
      hint: secretKeyConfigured
        ? 'Secret key saved. Publishable key is optional but recommended.'
        : 'Stripe → Developers → API keys → copy the publishable (pk_…) and secret (sk_…) key here.',
    },
    {
      id: 'webhook',
      title: 'Webhook endpoint',
      done: webhookSecretConfigured,
      hint: webhookSecretConfigured
        ? 'Signing secret saved. Stripe can now confirm enrollments automatically.'
        : `Stripe → Developers → Webhooks → Add endpoint → paste the URL and pick the ${REQUIRED_WEBHOOK_EVENTS.length} events below, then paste the signing secret (whsec_…) here.`,
    },
    {
      id: 'enabled',
      title: 'Switch card payments on',
      done: enabled && secretKeyConfigured && webhookSecretConfigured,
      hint: !enabled
        ? 'Online payments are switched OFF right now — checkout shows the manual admissions form instead.'
        : secretKeyConfigured && webhookSecretConfigured
          ? 'Checkout is live on the public site.'
          : 'Finish the two steps above first.',
    },
  ];

  return {
    origin: publicApiOrigin(req),
    webhook: {
      path: WEBHOOK_PATH,
      url: `${publicApiOrigin(req)}${WEBHOOK_PATH}`,
      events: REQUIRED_WEBHOOK_EVENTS,
      configured: webhookSecretConfigured,
    },
    // Read-only mirror of the instalment offer checkout builds per order. Printed
    // so the client can see that Klarna/Afterpay are live without opening a real
    // checkout — nothing here needs to be switched on in our panel, because the
    // methods are enabled on the Stripe account itself.
    installments: {
      currency: gateway.currency || payments?.currency || 'USD',
      active: enabled && secretKeyConfigured && webhookSecretConfigured,
      methods: INSTALLMENT_METHODS.map(({ id, label, blurb, maxAmount }) => ({
        id,
        label,
        blurb,
        maxAmount,
      })),
    },
    steps,
    ready: Boolean(payments?.ready),
    live,
    modeLabel: live ? 'LIVE — real cards are charged' : 'TEST — Stripe test cards only',
  };
};

/** Remove anything the browser must never receive. */
const stripGatewaySecrets = (settings) => {
  const plain = settings?.toObject ? settings.toObject() : settings;
  if (!plain) return plain;
  if (plain.paymentGateway) {
    delete plain.paymentGateway.secretKeyEncrypted;
    delete plain.paymentGateway.webhookSecretEncrypted;
  }
  return plain;
};

/**
 * Current gateway status for the admin screen. Never returns a secret — only
 * whether one exists, where it came from, and a masked hint.
 */
const getPaymentGatewayStatus = async (req, res) => {
  try {
    const settings = (await SiteSettings.findOne().lean()) || {};
    const gateway = settings.paymentGateway || {};
    const payments = getPaymentStatus();
    return res.status(200).json({
      success: true,
      setup: buildGatewaySetup({ gateway, payments, req }),
      gateway: {
        enabled: gateway.enabled !== false,
        provider: gateway.provider || 'stripe',
        mode: gateway.mode === 'live' ? 'live' : 'test',
        publishableKey: gateway.publishableKey || '',
        currency: gateway.currency || 'USD',
        checkoutNote: gateway.checkoutNote || '',
        disabledMessage: gateway.disabledMessage || '',
        secretKeyConfigured: Boolean(gateway.secretKeyEncrypted) || Boolean(process.env.STRIPE_SECRET_KEY),
        secretKeyHint: gateway.secretKeyHint || (process.env.STRIPE_SECRET_KEY ? 'set via environment' : ''),
        webhookSecretConfigured: Boolean(gateway.webhookSecretEncrypted) || Boolean(process.env.STRIPE_WEBHOOK_SECRET),
        webhookSecretHint: gateway.webhookSecretHint || (process.env.STRIPE_WEBHOOK_SECRET ? 'set via environment' : ''),
        lastUpdatedBy: gateway.lastUpdatedBy || '',
        lastUpdatedAt: gateway.lastUpdatedAt || null,
      },
      payments,
    });
  } catch (error) {
    return sendError(res, error);
  }
};

/**
 * Save gateway configuration. Secrets arrive here, are encrypted immediately and
 * are never echoed back — the response only carries masked hints.
 */
const updatePaymentGateway = async (req, res) => {
  try {
    const body = req.body || {};
    let settings = await SiteSettings.findOne();
    if (!settings) settings = new SiteSettings();
    settings.paymentGateway = settings.paymentGateway || {};

    const gateway = settings.paymentGateway;

    // Parse the on/off switch strictly. Loose truthiness here meant a
    // form-encoded or string "false" (or 0) switched card payments back ON
    // after the client had deliberately turned them off.
    if (body.enabled !== undefined) {
      const raw = body.enabled;
      const falsy = raw === false || raw === 0
        || ['false', '0', 'no', 'off', ''].includes(String(raw).trim().toLowerCase());
      gateway.enabled = !falsy;
    }
    if (body.mode !== undefined) gateway.mode = body.mode === 'live' ? 'live' : 'test';
    if (body.publishableKey !== undefined) gateway.publishableKey = String(body.publishableKey || '').trim();
    if (body.currency !== undefined) gateway.currency = String(body.currency || 'USD').toUpperCase();
    if (body.checkoutNote !== undefined) gateway.checkoutNote = String(body.checkoutNote || '').trim();
    if (body.disabledMessage !== undefined) gateway.disabledMessage = String(body.disabledMessage || '').trim();

    let secretKeyToApply;
    let webhookSecretToApply;

    if (body.secretKey) {
      const value = String(body.secretKey).trim();
      if (!value.startsWith('sk_')) {
        return res.status(400).json({
          success: false,
          message: 'That does not look like a Stripe secret key (it must start with "sk_").',
        });
      }
      gateway.secretKeyEncrypted = encryptSecret(value);
      gateway.secretKeyHint = maskSecret(value);
      secretKeyToApply = value;
    }

    if (body.webhookSecret) {
      const value = String(body.webhookSecret).trim();
      if (!value.startsWith('whsec_')) {
        return res.status(400).json({
          success: false,
          message: 'That does not look like a Stripe webhook secret (it must start with "whsec_").',
        });
      }
      gateway.webhookSecretEncrypted = encryptSecret(value);
      gateway.webhookSecretHint = maskSecret(value);
      webhookSecretToApply = value;
    }

    if (body.clearSecrets === true) {
      gateway.secretKeyEncrypted = '';
      gateway.secretKeyHint = '';
      gateway.webhookSecretEncrypted = '';
      gateway.webhookSecretHint = '';
      secretKeyToApply = '';
      webhookSecretToApply = '';
    }

    // Live keys must never be mixed with test ones — a live key in test mode (or
    // the reverse) is the classic way to charge a real card by accident. Rather
    // than rejecting the save (which leaves a non-technical admin stuck with no
    // idea what to change), the environment label follows the key that was
    // pasted, and the panel is told that it happened.
    const effectiveSecret = secretKeyToApply !== undefined
      ? secretKeyToApply
      : decryptSecret(gateway.secretKeyEncrypted) || process.env.STRIPE_SECRET_KEY || '';
    const aligned = alignModeWithSecret({ mode: gateway.mode, secretKey: effectiveSecret });
    if (aligned.changed) gateway.mode = aligned.mode;

    gateway.lastUpdatedBy = req.user?.email || req.user?.name || 'admin';
    gateway.lastUpdatedAt = new Date();

    await settings.save();
    // The public settings reply embeds the gateway's public hints, so the cached
    // copy is now stale.
    publicCache.invalidate();

    // Apply immediately — no restart needed for the keys to take effect.
    setRuntimeSecrets({ secretKey: secretKeyToApply, webhookSecret: webhookSecretToApply });
    setRuntimeCurrency(gateway.currency);

    await AuditLog.create({
      actor: req.user?._id,
      actorName: req.user?.name || 'Admin',
      actorRole: req.user?.role || 'ADMIN',
      action: 'PAYMENT_GATEWAY_UPDATED',
      entity: 'SiteSettings',
      entityId: String(settings._id),
      details: `Gateway ${gateway.enabled ? 'enabled' : 'disabled'} in ${gateway.mode} mode${secretKeyToApply ? ' (secret key updated)' : ''}${webhookSecretToApply ? ' (webhook secret updated)' : ''}`,
    }).catch(() => {});

    // Read the status AFTER the runtime secrets were applied, so the panel sees
    // the effect of this save immediately (no redeploy needed).
    const payments = getPaymentStatus();

    return res.status(200).json({
      success: true,
      message: aligned.notice
        ? `Payment gateway settings saved. ${aligned.notice}`
        : 'Payment gateway settings saved. Secrets are stored encrypted and never displayed again.',
      notice: aligned.notice,
      setup: buildGatewaySetup({ gateway, payments, req }),
      gateway: {
        enabled: gateway.enabled !== false,
        mode: gateway.mode,
        publishableKey: gateway.publishableKey,
        currency: gateway.currency,
        secretKeyConfigured: Boolean(gateway.secretKeyEncrypted) || Boolean(process.env.STRIPE_SECRET_KEY),
        secretKeyHint: gateway.secretKeyHint || (process.env.STRIPE_SECRET_KEY ? 'set via environment' : ''),
        webhookSecretConfigured: Boolean(gateway.webhookSecretEncrypted) || Boolean(process.env.STRIPE_WEBHOOK_SECRET),
        webhookSecretHint: gateway.webhookSecretHint || (process.env.STRIPE_WEBHOOK_SECRET ? 'set via environment' : ''),
        lastUpdatedBy: gateway.lastUpdatedBy || '',
        lastUpdatedAt: gateway.lastUpdatedAt || null,
      },
      payments,
    });
  } catch (error) {
    return sendError(res, error);
  }
};

/**
 * "Test connection" — the button that turns a confusing setup into a verified
 * one. It calls Stripe with the key the admin just pasted (or the saved one) and
 * reports back in plain language:
 *
 *   · is the secret key valid, and is it a test or a live key?
 *   · which Stripe account does it belong to, and in which currency?
 *   · is the webhook endpoint registered at OUR url, with ALL required events?
 *
 * No secret is ever echoed — the response only carries booleans, an account id
 * and masked hints. Nothing is written to the database here.
 */
const testPaymentGatewayConnection = async (req, res) => {
  try {
    const body = req.body || {};
    const settings = (await SiteSettings.findOne().lean()) || {};
    const gateway = settings.paymentGateway || {};
    const expectedUrl = `${publicApiOrigin(req)}${WEBHOOK_PATH}`;

    // A key pasted into the panel can be tested before it is saved.
    const pastedKey = String(body.secretKey || '').trim();
    if (pastedKey && !pastedKey.startsWith('sk_')) {
      return res.status(400).json({
        success: false,
        ok: false,
        code: 'INVALID_SECRET_KEY',
        message: 'That does not look like a Stripe secret key — it must start with "sk_".',
      });
    }
    const pastedWebhookSecret = String(body.webhookSecret || '').trim();
    if (pastedWebhookSecret && !pastedWebhookSecret.startsWith('whsec_')) {
      return res.status(400).json({
        success: false,
        ok: false,
        code: 'INVALID_WEBHOOK_SECRET',
        message: 'That does not look like a Stripe signing secret — it must start with "whsec_".',
      });
    }

    const keyToTest = pastedKey
      || decryptSecret(gateway.secretKeyEncrypted)
      || String(process.env.STRIPE_SECRET_KEY || '').trim();
    const webhookSecretPresent = Boolean(pastedWebhookSecret)
      || Boolean(gateway.webhookSecretEncrypted)
      || Boolean(process.env.STRIPE_WEBHOOK_SECRET);

    if (!keyToTest) {
      return res.status(400).json({
        success: false,
        ok: false,
        code: 'NO_KEY',
        message: 'Paste your Stripe secret key (sk_test_… or sk_live_…) first, then run the test.',
        webhook: { expectedUrl, requiredEvents: REQUIRED_WEBHOOK_EVENTS, configured: webhookSecretPresent },
      });
    }

    // The key may have been pasted without saving it yet, so build a throwaway
    // client instead of mutating the live singleton.
    let stripe;
    try {
      const Stripe = require('stripe');
      stripe = pastedKey
        ? new Stripe(pastedKey, { maxNetworkRetries: 1, timeout: 15000 })
        : getStripe();
    } catch (sdkError) {
      stripe = null;
    }
    if (!stripe) {
      const runtimeStripe = getStripe();
      if (!runtimeStripe) {
        return res.status(400).json({
          success: false,
          ok: false,
          code: 'STRIPE_UNAVAILABLE',
          message: 'Stripe could not be initialised with that key. Check the key and try again.',
        });
      }
      stripe = runtimeStripe;
    }

    let account = null;
    let accountError = null;
    try {
      account = await stripe.accounts.retrieve();
    } catch (primaryError) {
      // Restricted keys can lack the account permission but still charge cards.
      try {
        const balance = await stripe.balance.retrieve();
        account = { id: '', livemode: balance?.livemode, country: '', default_currency: '' };
      } catch (fallbackError) {
        accountError = primaryError;
      }
    }

    if (!account) {
      const reason = accountError?.message || 'Stripe rejected the request.';
      // Reported even on rejection: the panel shows it next to the hint so the
      // admin can see at a glance which environment the bad key belonged to.
      const rejectedMode = keyEnvironment({ secretKey: keyToTest });
      return res.status(200).json({
        success: true,
        ok: false,
        code: 'KEY_REJECTED',
        message: `Stripe rejected that key: ${reason}`,
        key: {
          source: pastedKey ? 'pasted' : (gateway.secretKeyEncrypted ? 'admin-panel' : 'environment'),
          hint: maskSecret(keyToTest),
          live: rejectedMode === 'live',
          mode: rejectedMode,
        },
        webhook: { expectedUrl, requiredEvents: REQUIRED_WEBHOOK_EVENTS, configured: webhookSecretPresent },
      });
    }

    // ── Webhook endpoint check ───────────────────────────────────────────────
    let endpoints = [];
    let endpointError = null;
    try {
      const list = await stripe.webhookEndpoints.list({ limit: 20 });
      endpoints = (list?.data || []).map((endpoint) => ({
        id: endpoint.id,
        url: endpoint.url,
        status: endpoint.status,
        enabledEvents: endpoint.enabled_events || [],
      }));
    } catch (error) {
      endpointError = error.message;
    }

    const matching = endpoints.find((endpoint) => endpoint.url === expectedUrl) || null;
    const enabled = matching?.enabledEvents || [];
    const wildcard = enabled.includes('*');
    const missingEvents = wildcard
      ? []
      : REQUIRED_WEBHOOK_EVENTS.filter((name) => !enabled.includes(name));

    const problems = [];
    if (!webhookSecretPresent) {
      problems.push('No webhook signing secret saved yet, so paid orders cannot be confirmed automatically.');
    }
    if (!matching && !endpointError) {
      problems.push(`No Stripe webhook points at ${expectedUrl}. Add it in Stripe → Developers → Webhooks.`);
    }
    if (matching && matching.status !== 'enabled') {
      problems.push(`The Stripe webhook at ${expectedUrl} is ${matching.status}. Re-enable it in Stripe.`);
    }
    if (matching && missingEvents.length) {
      problems.push(`The webhook is missing ${missingEvents.length} event(s): ${missingEvents.join(', ')}.`);
    }

    const keyMode = keyEnvironment({ secretKey: keyToTest, account });
    return res.status(200).json({
      success: true,
      ok: problems.length === 0,
      message: problems.length === 0
        ? 'Stripe accepted the key and the webhook is registered with every required event.'
        : problems[0],
      key: {
        source: pastedKey ? 'pasted' : (gateway.secretKeyEncrypted ? 'admin-panel' : 'environment'),
        hint: maskSecret(keyToTest),
        live: keyMode === 'live',
        mode: keyMode,
      },
      account: {
        id: account.id || '',
        country: account.country || '',
        currency: (account.default_currency || '').toUpperCase(),
        livemode: keyMode === 'live',
      },
      webhook: {
        expectedUrl,
        requiredEvents: REQUIRED_WEBHOOK_EVENTS,
        configured: webhookSecretPresent,
        registered: Boolean(matching),
        status: matching?.status || null,
        enabledEvents: enabled,
        missingEvents,
        listError: endpointError,
        otherEndpoints: endpoints.filter((endpoint) => endpoint.url !== expectedUrl).map((endpoint) => endpoint.url),
      },
      problems,
    });
  } catch (error) {
    return sendError(res, error);
  }
};

/**
 * "Fix the webhook" — the one button that repairs the endpoint Stripe is
 * supposed to be delivering to.
 *
 * The endpoint itself lives in the Stripe dashboard, so before this existed the
 * panel could only report the problem ("no webhook points at our URL") and leave
 * the client to fix it by hand. When the site moved to its own domain the live
 * endpoint stayed pointed at a subdomain that no longer serves the app, whose
 * TLS handshake does not even complete — nine days of failed deliveries and no
 * way to fix it from here.
 *
 * This route does the whole repair through Stripe's API: create the endpoint at
 * OUR url with every settlement event, add events a matching endpoint is
 * missing, re-enable one Stripe disabled, and disable the stale endpoints from
 * older domains so their failure notices stop. The signing secret Stripe
 * returns ONCE at creation is stored encrypted here — that is the step a
 * dashboard visit cannot avoid and the one most likely to be skipped.
 *
 * It writes to the Stripe account, so it is admin + WRITE only and rate-limited
 * like the connection test. No secret ever leaves in the reply: the panel learns
 * only whether one was stored.
 */
const repairPaymentGatewayWebhook = async (req, res) => {
  try {
    const body = req.body || {};
    const settings = await SiteSettings.findOne();
    const gateway = settings?.paymentGateway || {};
    const expectedUrl = `${publicApiOrigin(req)}${WEBHOOK_PATH}`;

    const pastedKey = String(body.secretKey || '').trim();
    if (pastedKey && !pastedKey.startsWith('sk_')) {
      return res.status(400).json({
        success: false,
        ok: false,
        code: 'INVALID_SECRET_KEY',
        message: 'That does not look like a Stripe secret key — it must start with "sk_".',
      });
    }

    // Same resolution order as "Test connection": a key that has not been saved
    // yet can still be used, then the saved one, then the environment.
    const keyToUse = pastedKey
      || decryptSecret(gateway.secretKeyEncrypted)
      || String(process.env.STRIPE_SECRET_KEY || '').trim();
    if (!keyToUse) {
      return res.status(400).json({
        success: false,
        ok: false,
        code: 'NO_KEY',
        message: 'Save or paste your Stripe secret key first, then repair the webhook.',
        webhook: { expectedUrl, requiredEvents: REQUIRED_WEBHOOK_EVENTS },
      });
    }

    let stripe = null;
    try {
      const Stripe = require('stripe');
      stripe = pastedKey
        ? new Stripe(pastedKey, { maxNetworkRetries: 1, timeout: 15000 })
        : getStripe();
    } catch (sdkError) {
      stripe = null;
    }
    if (!stripe) {
      return res.status(400).json({
        success: false,
        ok: false,
        code: 'STRIPE_UNAVAILABLE',
        message: 'Stripe could not be initialised with that key. Check the key and try again.',
      });
    }

    // What Stripe has right now. A failure here is reported, not thrown: the
    // admin needs to read why.
    let endpoints = [];
    try {
      const list = await stripe.webhookEndpoints.list({ limit: 100 });
      endpoints = (list?.data || []).map((endpoint) => ({
        id: endpoint.id,
        url: endpoint.url,
        status: endpoint.status,
        enabled_events: endpoint.enabled_events || [],
      }));
    } catch (error) {
      return res.status(200).json({
        success: true,
        ok: false,
        code: 'STRIPE_LIST_FAILED',
        message: `Stripe refused the request: ${error.message}`,
        webhook: { expectedUrl, requiredEvents: REQUIRED_WEBHOOK_EVENTS },
      });
    }

    const plan = planWebhookRepair({
      endpoints,
      expectedUrl,
      requiredEvents: REQUIRED_WEBHOOK_EVENTS,
      // The stale endpoints are leftovers from domains we no longer serve, so
      // silencing them is the default — the checkbox exists to keep them alive.
      disableOthers: body.disableOthers !== false,
    });
    const report = await applyWebhookRepair({ stripe, plan });

    let secretStored = false;
    if (report.secret && report.secret.startsWith('whsec_')) {
      const doc = settings || new SiteSettings();
      doc.paymentGateway = doc.paymentGateway || {};
      doc.paymentGateway.webhookSecretEncrypted = encryptSecret(report.secret);
      doc.paymentGateway.webhookSecretHint = maskSecret(report.secret);
      doc.paymentGateway.lastUpdatedBy = req.user?.email || req.user?.name || 'admin';
      doc.paymentGateway.lastUpdatedAt = new Date();
      await doc.save();
      // The public settings reply embeds the gateway hints, and the runtime
      // accessor must verify deliveries with the NEW secret immediately — no
      // restart, or the first events after a repair would be rejected.
      publicCache.invalidate();
      setRuntimeSecrets({ webhookSecret: report.secret });
      secretStored = true;
    }

    // Reachability of our own URL, so "Stripe will deliver here" is a claim the
    // panel has actually checked rather than assumed.
    const probe = await probeWebhookUrl(expectedUrl);
    const payments = getPaymentStatus();

    const problems = [];
    if (!secretStored && !payments.webhookConfigured) {
      problems.push('No webhook signing secret is stored, so paid orders still cannot be confirmed automatically.');
    }
    if (!probe.reachable) problems.push(probe.message);

    await AuditLog.create({
      actor: req.user?._id,
      actorName: req.user?.name || 'Admin',
      actorRole: req.user?.role || 'ADMIN',
      action: 'PAYMENT_WEBHOOK_REPAIRED',
      entity: 'SiteSettings',
      entityId: String(settings?._id || ''),
      details: `Stripe webhook ${report.action} at ${expectedUrl}${report.disabledOthers.length ? `; disabled ${report.disabledOthers.join(', ')}` : ''}${secretStored ? ' (signing secret stored)' : ''}`,
    }).catch(() => {});

    // Built from the saved document, not the pre-repair copy, so the checklist
    // reflects what was just stored.
    const saved = (await SiteSettings.findOne()) || {};

    return res.status(200).json({
      success: true,
      ok: problems.length === 0,
      message: problems.length
        ? problems[0]
        : `Stripe webhook ready${report.action === 'created' ? ' — endpoint created at our URL' : report.action === 'repaired' ? ' — existing endpoint repaired' : ' — nothing needed changing'}.`,
      webhook: {
        expectedUrl,
        requiredEvents: REQUIRED_WEBHOOK_EVENTS,
        endpointId: report.endpointId,
        secretStored,
      },
      repair: {
        action: report.action,
        addedEvents: report.addedEvents,
        reEnabled: report.reEnabled,
        disabledOthers: report.disabledOthers,
        notes: report.notes,
      },
      probe,
      problems,
      payments,
      setup: buildGatewaySetup({ gateway: saved.paymentGateway || {}, payments, req }),
    });
  } catch (error) {
    return sendError(res, error);
  }
};

/**
 * Boot-time loader: decrypt the admin-stored gateway secrets into memory so the
 * sync gateway accessors keep working, and apply the admin's currency.
 */
const loadPaymentGatewaySecrets = async () => {
  try {
    const settings = await SiteSettings.findOne().lean();
    const gateway = settings?.paymentGateway;
    if (!gateway) return getPaymentStatus();
    setRuntimeSecrets({
      secretKey: gateway.secretKeyEncrypted ? decryptSecret(gateway.secretKeyEncrypted) : '',
      webhookSecret: gateway.webhookSecretEncrypted ? decryptSecret(gateway.webhookSecretEncrypted) : '',
    });
    setRuntimeCurrency(gateway.currency);
    return getPaymentStatus();
  } catch (error) {
    console.warn(`[Payments] Could not load gateway secrets: ${error.message}`);
    return getPaymentStatus();
  }
};

module.exports = {
  getSiteSettings,
  getBootstrapSettings,
  getBootstrapOverrides,
  updateSiteSettings,
  stripGatewaySecrets,
  getPaymentGatewayStatus,
  updatePaymentGateway,
  testPaymentGatewayConnection,
  repairPaymentGatewayWebhook,
  loadPaymentGatewaySecrets,
  getAuditLogs,
  getSiteEditorOverrides,
  getSiteEditorSummary,
  saveSiteEditorOverrides,
  resetSiteEditorRoute,
  // Exposed for the CMS schema/field contract test.
  __test__: { findUnstorablePaths, sanitizeSettingsPayload, publicApiOrigin, buildGatewaySetup, keyEnvironment },
  // The inline editor's ceilings are exported so the regression test asserts
  // against the SHIPPED numbers: it previously hard-coded the old 90-char key
  // limit, so raising the ceilings made a healthy server look broken.
  EDITOR_LIMITS,
};
