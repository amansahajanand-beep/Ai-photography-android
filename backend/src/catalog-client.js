import express from "express";
import { catalog } from "./catalog-client.js";   // path relative to this file

const app = express();

const api = catalog(process.env.CATALOG_BASE_URL, process.env.CATALOG_API_KEY);

app.get("/categories", async (req, res) => {
  try {
    res.json(await api.categories("android"));
  } catch (e) {
    res.status(502).json({ error: e.message });
  }
});

// ...your other routes