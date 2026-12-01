import express from 'express';
import path from 'node:path';
import { createRequire } from 'node:module';
import helmet from 'helmet';
import compression from 'compression';
import cors from 'cors';
import mongoose from 'mongoose';
import config from './config.js';
import apiRoutes from './routes/index.js';
import adminRoutes from './routes/admin.js';
import { notFound, errorHandler } from './middlewares/error.middleware.js';

// Hair section (Hairstyle, Fun, Beard, videos, generation, free limit), merged from hair-backend.
// CommonJS sub-app with its own CORS / rate limits; every hair-backend route is served under /hair.
const require = createRequire(import.meta.url);
const hairApp = require('./hair/app.js');

const app = express();
app.disable('x-powered-by');
app.set('trust proxy', 1);

app.use('/hair', hairApp);

// AI Photography / Cartoon / Top Carousel preview images (backend/public/templates/<file>.jpg).
// Used when CDN_BASE_URL is empty; upload the same folder to the CDN as /templates in production.
app.use(
  '/templates',
  express.static(path.resolve(import.meta.dirname, '../public/templates'), { maxAge: '7d' })
);
// Preview images grouped by category (backend/public/Images/<Category>/<Template name>.jpg), used by the seed.
app.use(
  '/Images',
  express.static(path.resolve(import.meta.dirname, '../public/Images'), { maxAge: '7d' })
);
// Top Carousel videos (backend/public/Videos/Top Carousel/<file>.mp4); express.static answers Range requests, so players can seek.
app.use(
  '/Videos',
  express.static(path.resolve(import.meta.dirname, '../public/Videos'), { maxAge: '7d' })
);
app.use(helmet());
app.use(cors({ origin: config.corsOrigin === '*' ? '*' : config.corsOrigin.split(','), methods: ['GET'] }));
app.use(compression({ threshold: 1024 }));

app.get('/health', (req, res) => {
  const ok = mongoose.connection.readyState === 1;
  res.status(ok ? 200 : 503).json({ status: ok ? 'ok' : 'unavailable' });
});

app.use('/api', apiRoutes);
// Admin (x-admin-key): Top Carousel ordering. Outside /api on purpose, it is not called by the app.
app.use('/admin', adminRoutes);

app.use(notFound);
app.use(errorHandler);

export default app;
