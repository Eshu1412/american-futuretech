/**
 * One place that guarantees a cached public reply can never outlive the write
 * that changed it.
 *
 * `publicCache` is invalidated by the controllers that remember to call it. That
 * "remember to" is the weak link: the LMS portal's own publish/unpublish toggle
 * (`PATCH /api/admin/lms/portal/courses/:id/visibility`) saved a course without
 * invalidating the catalogue cache, so the public site could keep showing a
 * course the admin had just hidden (or hide one just published) until the 30 s
 * window expired.
 *
 * Attaching the invalidation to the MODEL closes the category, not just that one
 * bug: every present and future save path (admin panel, LMS, scripts, seeds) is
 * covered without touching each controller.
 *
 * Invalidation is cheap — the next read pays one MongoDB query — so clearing on
 * every write is the right trade for content that must never look stale.
 */

const publicCache = require('./publicCache');

const HOOKS = [
  'save',
  'insertMany',
  'findOneAndUpdate',
  'findOneAndDelete',
  'updateOne',
  'updateMany',
  'deleteOne',
  'deleteMany',
];

/**
 * Call from a model file once its schema is defined but before it is compiled.
 * Only attach it to models whose data is part of a cached public response.
 */
const invalidatePublicOnChange = (schema, label = 'model') => {
  HOOKS.forEach((hook) => {
    schema.post(hook, () => {
      try {
        publicCache.invalidate();
      } catch (error) {
        /* an invalidation failure must never fail the write itself */
        console.warn(`[Cache] could not invalidate public cache after ${label}.${hook}:`, error.message);
      }
    });
  });
};

module.exports = { invalidatePublicOnChange };
