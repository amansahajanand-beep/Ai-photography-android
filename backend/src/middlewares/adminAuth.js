import crypto from 'node:crypto';
import config from '../config.js';
import { HttpError } from '../errors.js';

const digest = (s) => crypto.createHash('sha256').update(String(s)).digest();

// /admin routes need the ADMIN_API_KEY from .env in the x-admin-key header. No key configured = routes disabled.
export function adminAuth(req, res, next) {
  if (!config.adminApiKey) return next(new HttpError(503, 'ADMIN_DISABLED', 'Admin API is disabled'));
  const given = req.get('x-admin-key') || '';
  if (!crypto.timingSafeEqual(digest(given), digest(config.adminApiKey))) {
    return next(new HttpError(401, 'UNAUTHORIZED', 'Invalid admin key'));
  }
  next();
}
