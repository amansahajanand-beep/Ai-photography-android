import { Router, json } from 'express';
import rateLimit from 'express-rate-limit';
import { adminAuth } from '../middlewares/adminAuth.js';
import { putCarouselOrder, patchCarouselPosition } from '../controllers/carousel.controller.js';

const router = Router();

// Only wrong keys count, so a brute-force attempt gets throttled while normal admin use is unaffected.
router.use(
  rateLimit({
    windowMs: 15 * 60 * 1000,
    limit: 20,
    standardHeaders: true,
    legacyHeaders: false,
    skipSuccessfulRequests: true,
    message: { error: { code: 'RATE_LIMITED', message: 'Too many requests. Please try again later.' } },
  })
);
router.use(adminAuth);
router.use(json({ limit: '16kb' }));

router.put('/top-carousel/order', putCarouselOrder);
router.patch('/top-carousel/:id/position', patchCarouselPosition);

// Malformed JSON etc. -> 400 instead of a generic 500.
// eslint-disable-next-line no-unused-vars
router.use((err, req, res, next) => {
  if (err.type === 'entity.parse.failed' || err.status === 413) {
    return res.status(err.status || 400).json({ error: { code: 'INVALID_REQUEST', message: 'Invalid request body' } });
  }
  next(err);
});

export default router;
