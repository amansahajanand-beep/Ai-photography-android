import { z } from 'zod';
import { HttpError } from '../errors.js';
import { slug } from './image.validator.js';

const orderBody = z.object({
  order: z.array(z.string().regex(slug)).min(1).max(200),
});

const positionBody = z.object({
  position: z.number().int().min(1).max(10000),
});

const parse = (schema, body) => {
  const parsed = schema.safeParse(body);
  if (!parsed.success) {
    const msg = parsed.error.issues.map((i) => `${i.path.join('.') || 'body'}: ${i.message}`).join('; ');
    throw new HttpError(400, 'VALIDATION_ERROR', msg);
  }
  return parsed.data;
};

export const parseOrderBody = (body) => {
  const { order } = parse(orderBody, body);
  if (new Set(order).size !== order.length) throw new HttpError(400, 'VALIDATION_ERROR', 'order: duplicate ids');
  return order;
};

export const parsePositionBody = (body) => parse(positionBody, body).position;

export const assertCarouselId = (id) => {
  if (!slug.test(id)) throw new HttpError(400, 'INVALID_ID', 'Invalid carousel id');
  return id;
};
