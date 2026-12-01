import mongoose from 'mongoose';
import config from './config.js';

mongoose.set('strictQuery', true);
mongoose.set('autoIndex', config.env !== 'production'); // build indexes explicitly via seed in prod

export async function connectDb(uri = config.mongoUri) {
  await mongoose.connect(uri, {
    maxPoolSize: config.mongoMaxPool,
    minPoolSize: config.mongoMinPool,
    serverSelectionTimeoutMS: 5000,
    socketTimeoutMS: 20000,
    maxIdleTimeMS: 60000,
  });
  return mongoose.connection;
}

export { mongoose };
