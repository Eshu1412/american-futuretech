import React, { createContext, useContext, useState, useEffect, useRef } from 'react';
import axios from 'axios';
import { applySiteTheme } from '../lib/siteTheme';

const SiteSettingsContext = createContext(null);

/**
 * The last known settings are cached locally and used for the FIRST paint.
 *
 * Without this the app rendered the coded defaults, then swapped to the CMS
 * values as soon as /api/settings answered — which showed up as "refresh karne
 * par pehle purani screen, phir nayi screen". Now the first paint already uses
 * the saved content and the network response only corrects it in the background.
 *
 * The cache is BOUNDED, and that bound is the whole point of the timestamp.
 *
 * The admin reported that on his own laptop the site showed every update while
 * his visitors kept seeing the old content. One of the ways that happens is
 * right here: the cached copy is painted first, and if the API call then fails
 * — a dropped request, or the hosting CDN's intermittent "checking your
 * browser" interstitial answering HTML instead of JSON — the stale copy simply
 * STAYED on screen, forever, for that visitor. A returning visitor could keep
 * seeing month-old wording with no way to clear it.
 *
 * So the warm start is now a short-lived one: inside the window it still removes
 * the flash of default content, and outside it the browser waits for the API
 * instead of trusting a copy that may be arbitrarily old.
 */
const CACHE_KEY = 'aft_site_settings_v1';
const CACHE_TTL_MS = 30 * 60 * 1000;

/**
 * The snapshot the server embedded in the HTML we are already running in.
 *
 * This is the only source that can be on screen at the FIRST paint — it is read
 * before React renders — and it is also the freshest one, because the HTML
 * response is `no-store` and the serving instance built the snapshot from its
 * own settings cache. That is what stops a reload from showing the previous
 * wording and then swapping: whatever the API would answer is already in the
 * page.
 *
 * It arrives as a `type="application/json"` data block rather than an inline
 * script: helmet's `script-src 'self'` refuses inline JS, so a
 * `window.__AFT_SETTINGS__=…` script never runs and the app would fall back to
 * the coded defaults the snapshot exists to replace.
 */
const readInjectedSettings = () => {
  if (typeof document === 'undefined' || typeof document.getElementById !== 'function') return null;
  const tag = document.getElementById('aft-settings-bootstrap');
  if (!tag) return null;
  try {
    const parsed = JSON.parse(tag.textContent || '');
    const settings = parsed?.settings;
    return settings && typeof settings === 'object' ? settings : null;
  } catch (error) {
    /* a truncated or rewritten block is simply ignored */
    return null;
  }
};

const readCachedSettings = () => {
  if (typeof window === 'undefined') return null;
  try {
    const raw = window.localStorage.getItem(CACHE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object') return null;

    // Only the timestamped shape written below is trusted. A plain copy left by
    // an earlier build has no timestamp, so it reads as expired — the safe
    // direction: the page waits for the API instead of trusting it.
    const at = Number(parsed.at) || 0;
    if (!at || Date.now() - at > CACHE_TTL_MS) return null;

    const settings = parsed.settings;
    return settings && typeof settings === 'object' ? settings : null;
  } catch (err) {
    return null;
  }
};

const writeCachedSettings = (value) => {
  if (typeof window === 'undefined' || !value) return;
  try {
    window.localStorage.setItem(CACHE_KEY, JSON.stringify({ at: Date.now(), settings: value }));
  } catch (err) {
    /* storage full or blocked — the site still works, just without the warm start */
  }
};

/** The API answered with JSON settings, not an HTML error/interstitial page. */
const isSettingsReply = (data) => Boolean(data && typeof data === 'object' && data.success && data.settings);

/**
 * First-paint state: the server's snapshot wins, the browser cache fills the
 * gaps it does not cover (the snapshot is only served by the production app),
 * and nothing is left to the coded defaults when either one exists.
 */
const readInitialSettings = () => {
  const injected = readInjectedSettings();
  const cached = readCachedSettings();
  if (injected && cached) return { ...cached, ...injected };
  return injected || cached;
};

export function SiteSettingsProvider({ children }) {
  const [settings, setSettings] = useState(readInitialSettings);
  const [loading, setLoading] = useState(() => !readInitialSettings());
  /* Version of the settings currently on screen, so an out-of-order reply
     cannot roll the page back to older content. */
  const appliedVersion = useRef(Date.parse(readInitialSettings()?.updatedAt || 0) || 0);
  const appliedContentVersion = useRef(Number(readInitialSettings()?.contentVersion) || 0);
  const lastFetchAt = useRef(0);

  /*
   * Paint the CMS "Appearance" tab onto the page.
   *
   * The first call runs during the first render — with the snapshot or cache
   * values — so the saved fonts and colours are already on screen at first
   * paint, before /api/settings answers. Later saves repaint in the same hook.
   * applySiteTheme is idempotent (it only sets CSS variables), so StrictMode's
   * double render and a settings refetch are both harmless.
   */
  const appliedTheme = React.useRef(null);
  useEffect(() => {
    const theme = settings?.theme;
    const key = JSON.stringify(theme || null);
    if (key !== appliedTheme.current) {
      appliedTheme.current = key;
      applySiteTheme(theme);
    }
  }, [settings]);

  /*
   * The settings document is the site's content, so a failed fetch must not be
   * accepted as "nothing to change". Two things guard that:
   *   • a couple of quick retries, because the failure we actually see in
   *     production is intermittent (the host's bot-protection page answering an
   *     HTML document for one request in a burst)
   *   • the reply must look like settings; an HTML body is treated as a failure
   *     rather than parsed into the state
   */
  const fetchSettings = async () => {
    lastFetchAt.current = Date.now();
    const attempts = 3;
    for (let attempt = 1; attempt <= attempts; attempt += 1) {
      try {
        const res = await axios.get('/api/settings', { params: { t: Date.now() } });
        if (isSettingsReply(res.data)) {
          /*
           * Never let an OLDER reply overwrite newer content.
           *
           * Two requests can land out of order (a background revalidation
           * started before a save, answered after it), and an edge cache may
           * answer with the previous document. Applying that reply made an
           * admin's change appear and then vanish again. The document carries
           * `updatedAt`, so a reply that is older than what is already on screen
           * is ignored instead of painted.
           */
          const version = Date.parse(res.data.settings?.updatedAt || 0) || 0;
          if (version && version < appliedVersion.current) {
            break;
          }
          appliedVersion.current = Math.max(appliedVersion.current, version);

          /*
           * The numeric version is the server's own counter and the same one the
           * CMS save uses for its concurrency check, so it is the primary guard:
           * two saves can share a millisecond, a counter can never tie. A reply
           * older than what is on screen is dropped, not painted.
           */
          const counter = Number(res.data.settings?.contentVersion);
          if (Number.isFinite(counter)) {
            if (counter < appliedContentVersion.current) break;
            appliedContentVersion.current = counter;
          }
          setSettings(res.data.settings);
          writeCachedSettings(res.data.settings);
          break;
        }
        console.warn('Site settings reply was not JSON settings — retrying.');
      } catch (err) {
        if (attempt === attempts) console.error('Failed to load site settings:', err);
      }
      if (attempt < attempts) await new Promise((r) => setTimeout(r, 400 * attempt));
    }
    setLoading(false);
  };

  useEffect(() => {
    fetchSettings();
  }, []);

  /*
   * Coming back to the tab is the moment a stale page is most visible: an admin
   * saves in one tab, returns to the public site in another, and expects the new
   * wording. Revalidate on focus (throttled), instead of waiting for a reload.
   */
  useEffect(() => {
    /* Focus fires on every click into the page, so it is throttled. Returning to
       the tab is different: the user was looking elsewhere and expects the site as
       it is now, so that always revalidates (a conditional GET, usually a 304). */
    const onFocus = () => {
      if (Date.now() - lastFetchAt.current < 5000) return;
      fetchSettings();
    };
    const onVisible = () => {
      if (document.visibilityState === 'visible') fetchSettings();
    };
    window.addEventListener('focus', onFocus);
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      window.removeEventListener('focus', onFocus);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, []);

  return (
    <SiteSettingsContext.Provider value={{ settings, loading, refreshSettings: fetchSettings }}>
      {children}
    </SiteSettingsContext.Provider>
  );
}

export function useSiteSettings() {
  const context = useContext(SiteSettingsContext);
  if (!context) {
    // Return safe fallback if used outside provider
    return {
      settings: null,
      loading: false,
      refreshSettings: () => {},
    };
  }
  return context;
}
