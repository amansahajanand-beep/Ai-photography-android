import { HttpError } from '../errors.js';

// Opaque cursor wrapping the last returned `seq`.
export const encode = (seq) => Buffer.from(String(seq)).toString('base64url');

export function decode(cursor) {
  const s = Buffer.from(cursor, 'base64url').toString();
  if (!/^\d{1,15}$/.test(s)) throw new HttpError(400, 'INVALID_CURSOR', 'Invalid cursor');
  return Number(s);
}

