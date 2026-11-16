/**
 * Content version helpers.
 *
 * The version is owned by the database: `/api/settings` returns `contentVersion`
 * and every successful CMS write increments it. The browser only ever compares
 * numbers it was given — it never invents a timestamp — so "is my page stale?"
 * has one answer for every tab, device and browser.
 */

/** The server's content version from a settings / override payload, or null. */
export const contentVersionOf = (value) => {
  const version = Number(value?.contentVersion);
  return Number.isFinite(version) && version >= 0 ? version : null;
};

/** A full-document save was refused because the content moved on underneath it. */
export const isStaleContentError = (error) => (
  error?.response?.status === 409 && error?.response?.data?.code === 'STALE_CONTENT'
);

/** What to tell the admin when their form was based on an outdated version. */
export const staleContentMessage = (error) => (
  error?.response?.data?.message
  || 'The website content changed after this form was opened. Reload the page, then save again.'
);
