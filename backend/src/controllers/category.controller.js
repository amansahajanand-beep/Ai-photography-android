import * as svc from '../services.js';
import { asyncHandler } from '../middlewares/asyncHandler.js';
import { assertCategoryId } from '../validators/image.validator.js';
import { sendJson } from './helpers.js';

export const getCategories = asyncHandler(async (req, res) => {
  sendJson(res, await svc.categoriesJson());
});

export const getCategoryById = asyncHandler(async (req, res) => {
  sendJson(res, await svc.categoryJson(assertCategoryId(req.params.id)));
});