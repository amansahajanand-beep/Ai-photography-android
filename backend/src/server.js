import config from './config.js';
import { connectDb, mongoose } from './db.js';
import * as cache from './cache.js';
import Category from './models/Category.js';
import app from './app.js';
import { createRequire } from 'node:module';

const hairDb = createRequire(import.meta.url)('./hair/config/db.js');

async function main() {
  await connectDb();
  console.log(`MongoDB "${mongoose.connection.name}": ${await Category.estimatedDocumentCount()} categories`);
  await hairDb.connectDB();
  cache.init();
  const server = app.listen(config.port, () => console.log(`API listening on :${config.port}`));
  server.keepAliveTimeout = 65000; // above typical LB idle timeout
  server.headersTimeout = 66000;

  const shutdown = async (sig) => {
    console.log(`${sig} received, shutting down`);
    server.close(async () => {
      await cache.close();
      await mongoose.disconnect();
      await hairDb.disconnectDB().catch(() => {});
      process.exit(0);
    });
    setTimeout(() => process.exit(1), 10000).unref();
  };
  process.on('SIGTERM', () => shutdown('SIGTERM'));
  process.on('SIGINT', () => shutdown('SIGINT'));
}

main().catch((e) => {
  console.error('Startup failed:', e);
  process.exit(1);
});
