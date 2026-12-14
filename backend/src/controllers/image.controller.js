import * as svc from '../services.js';
import { asyncHandler } from '../middlewares/asyncHandler.js';
import { parseListQuery, assertImageId } from '../validators/image.validator.js';
import { sendJson } from './helpers.js';
import { fromCatalog, relay } from '../catalogSource.js';
import { catalogListQuery, catalogListBody } from './catalogList.js';

// Each handler answers from the admin catalog when it is configured and reachable, otherwise from MongoDB as before.

export const getImages = asyncHandler(async (req, res) => {
  const query = parseListQuery(req.query);
  const r = await fromCatalog(req, '/images', { category: query.category, ...catalogListQuery(query) });
  if (r) return relay(res, catalogListBody(r, query));
  sendJson(res, await svc.imagesJson(query));
});

export const getImageById = asyncHandler(async (req, res) => {
  const id = assertImageId(req.params.id);
  const r = await fromCatalog(req, `/images/${encodeURIComponent(id)}`);
  if (r) return relay(res, r, 300);
  sendJson(res, await svc.imageJson(id), 300);
});
