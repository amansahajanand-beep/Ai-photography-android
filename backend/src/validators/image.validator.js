import { z } from 'zod';
import { HttpError } from '../errors.js';

export const slug = /^[A-Za-z0-9_-]{1,64}$/;

const listQuerySchema = z.object({
  category: z.string().regex(slug).optional(),
  page: z.coerce.number().int().min(1).optional(),
  limit: z.coerce.number().int().min(1).max(50).default(20),
  cursor: z.string().regex(/^[A-Za-z0-9_-]{1,40}$/).optional(),
});

export const parseListQuery = (query) => {
  const parsed = listQuerySchema.safeParse(query);
  if (!parsed.success) {
    const msg = parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ');
    throw new HttpError(400, 'VALIDATION_ERROR', msg);
  }
  return parsed.data;
};

export const assertImageId = (id) => {
  if (!slug.test(id)) throw new HttpError(400, 'INVALID_ID', 'Invalid image id');
  return id;
};

export const assertCategoryId = (id) => {
  if (!slug.test(id)) throw new HttpError(404, 'CATEGORY_NOT_FOUND', 'Category not found');
  return id;
};