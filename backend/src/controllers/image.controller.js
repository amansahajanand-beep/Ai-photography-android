import * as svc from '../services.js';
import { asyncHandler } from '../middlewares/asyncHandler.js';
import { parseListQuery, assertImageId } from '../validators/image.validator.js';
import { sendJson } from './helpers.js';

export const getImages = asyncHandler(async (req, res) => {
  const query = parseListQuery(req.query);
  sendJson(res, await svc.imagesJson(query));
});

export const getImageById = asyncHandler(async (req, res) => {
  sendJson(res, await svc.imageJson(assertImageId(req.params.id)), 300);
});