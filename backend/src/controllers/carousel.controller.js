import * as svc from '../services.js';
import { asyncHandler } from '../middlewares/asyncHandler.js';
import { assertCarouselId, parseOrderBody, parsePositionBody } from '../validators/carousel.validator.js';

// Admin only (the public data is served by the normal /api/categories and /api/images routes). Never cached.
const noStore = (res, body) => {
  res.set('Cache-Control', 'no-store');
  res.type('application/json').send(body);
};

export const putCarouselOrder = asyncHandler(async (req, res) => {
  noStore(res, await svc.setCarouselOrder(parseOrderBody(req.body)));
});

export const patchCarouselPosition = asyncHandler(async (req, res) => {
  noStore(res, await svc.moveCarouselItem(assertCarouselId(req.params.id), parsePositionBody(req.body)));
});
