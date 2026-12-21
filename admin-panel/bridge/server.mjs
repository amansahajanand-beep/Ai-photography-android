// Global Admin bridge: a tiny HTTP service that talks to the backend's MongoDB (Atlas or self-hosted).
// It only touches two collections ("usages" and "generationhistories") and the only write is an atomic token change.
// Nothing is created, migrated or deleted. The existing backend is not modified and keeps running as it is.
// The request handling lives in app.mjs (testable without a database); this file wires it to MongoDB and a port.
import http from "node:http";
import { readFileSync, existsSync } from "node:fs";
import { MongoClient } from "mongodb";
import { createHandler } from "./app.mjs";

// Minimal .env loader (no extra dependency).
if (existsSync(new URL("./.env", import.meta.url))) {
  for (const line of readFileSync(new URL("./.env", import.meta.url), "utf8").split(/\r?\n/)) {
    const m = line.match(/^([A-Z0-9_]+)=(.*)$/);
    if (m && process.env[m[1]] === undefined) process.env[m[1]] = m[2].trim().replace(/^['"]|['"]$/g, "");
  }
}

const { MONGODB_URI, MONGODB_DB, BRIDGE_KEY, HOST = "127.0.0.1", PORT = "4100" } = process.env;
if (!MONGODB_URI) throw new Error("MONGODB_URI is not set");
if (!BRIDGE_KEY || BRIDGE_KEY.length < 24) throw new Error("BRIDGE_KEY must be set and at least 24 characters long");

const client = new MongoClient(MONGODB_URI, { maxPoolSize: 5, serverSelectionTimeoutMS: 5000 });
const connecting = client.connect();
connecting.catch((e) => console.error("MongoDB connection failed:", e.message));
const getDb = async () => (await connecting, client.db(MONGODB_DB || undefined));

http
  .createServer(createHandler({ getDb, bridgeKey: BRIDGE_KEY }))
  .listen(Number(PORT), HOST, () => console.log(`Admin bridge listening on http://${HOST}:${PORT}`));
