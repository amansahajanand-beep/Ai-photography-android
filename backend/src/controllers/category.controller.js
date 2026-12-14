import * as svc from '../services.js';
import { asyncHandler } from '../middlewares/asyncHandler.js';
import { assertCategoryId, parseListQuery } from '../validators/image.validator.js';
import { sendJson } from './helpers.js';
import { fromCatalog, relay } from '../catalogSource.js';
import { catalogListQuery, catalogListBody } from './catalogList.js';

// Each handler answers from the admin catalog when it is configured and reachable, otherwise from MongoDB as before.

export const getCategories = asyncHandler(async (req, res) => {
  const r = await fromCatalog(req, '/categories');
  if (r) return relay(res, r);
  sendJson(res, await svc.categoriesJson());
});

export const getCategoryById = asyncHandler(async (req, res) => {
  const id = assertCategoryId(req.params.id);
  const r = await fromCatalog(req, `/categories/${encodeURIComponent(id)}`);
  if (r) return relay(res, r);
  sendJson(res, await svc.categoryJson(id));
});

// GET /api/categories/:id/items -> the content of one category (same body as /api/images?category=:id)
export const getCategoryItems = asyncHandler(async (req, res) => {
  const id = assertCategoryId(req.params.id);
  const query = parseListQuery({ ...req.query, category: id });
  const r = await fromCatalog(req, `/categories/${encodeURIComponent(id)}/items`, catalogListQuery(query));
  if (r) return relay(res, catalogListBody(r, query));
  sendJson(res, await svc.imagesJson(query));
});
