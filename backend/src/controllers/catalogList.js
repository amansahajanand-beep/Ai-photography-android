import * as cursor from '../utils/cursor.js';

// Paginated lists from the admin catalog.
// The admin API pages by `page` only; its `nextCursor` is the number of items already served (base64url).
// An app scrolling with `cursor` therefore gets the matching page, and the cursor-mode fields this backend
// returns (currentPage, hasPrevPage, nextPage, prevPage = null) are kept.

/** Query params to send to the admin for a validated list query. */
export function catalogListQuery({ page, limit, cursor: cur }) {
  if (!cur) return { page: page || 1, limit };
  const served = cursor.decode(cur); // 400 INVALID_CURSOR on garbage, as before
  return { page: Math.floor(served / limit) + 1, limit };
}

/** The admin's list answer, adjusted to cursor mode when the app paged with a cursor. */
export function catalogListBody(r, { cursor: cur }) {
  if (!cur || r.status !== 200 || !r.body?.pagination) return r;
  const body = structuredClone(r.body); // the cached copy stays untouched
  Object.assign(body.pagination, { currentPage: null, hasPrevPage: null, nextPage: null, prevPage: null });
  return { status: r.status, body };
}
