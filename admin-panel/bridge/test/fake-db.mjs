// A tiny in-memory stand-in for the MongoDB driver, just enough for the bridge's queries.
// Tests never connect to a real database.
const matches = (doc, filter) =>
  Object.entries(filter).every(([k, cond]) => {
    if (k === "$or") return cond.some((f) => matches(doc, f));
    const v = doc[k];
    if (cond && typeof cond === "object" && !(cond instanceof Date)) {
      if ("$regex" in cond) return new RegExp(cond.$regex, cond.$options).test(String(v ?? ""));
      if ("$gte" in cond) return typeof v === "number" && v >= cond.$gte;
      throw new Error(`fake-db: unsupported operator in ${JSON.stringify(cond)}`);
    }
    return v === cond;
  });

class Cursor {
  constructor(rows) { this.rows = rows; }
  sort(spec) {
    const [[key, dir]] = Object.entries(spec);
    this.rows = [...this.rows].sort((a, b) => (a[key] > b[key] ? 1 : a[key] < b[key] ? -1 : 0) * dir);
    return this;
  }
  skip(n) { this.rows = this.rows.slice(n); return this; }
  limit(n) { this.rows = this.rows.slice(0, n); return this; }
  async toArray() { return this.rows.map((r) => ({ ...r })); }
}

export class FakeCollection {
  constructor(docs = []) { this.docs = docs.map((d) => ({ ...d })); this.writes = 0; }
  find(filter = {}) { return new Cursor(this.docs.filter((d) => matches(d, filter))); }
  async countDocuments(filter = {}) { return this.docs.filter((d) => matches(d, filter)).length; }
  async findOne(filter) { const d = this.docs.find((x) => matches(x, filter)); return d ? { ...d } : null; }
  async findOneAndUpdate(filter, update) {
    const d = this.docs.find((x) => matches(x, filter));
    if (!d) return null;
    for (const [k, by] of Object.entries(update.$inc ?? {})) d[k] = (d[k] ?? 0) + by;
    this.writes++;
    return { ...d };
  }
  aggregate(pipeline) {
    const group = pipeline.find((s) => s.$group)?.$group;
    const match = pipeline.find((s) => s.$match)?.$match;
    let rows = this.docs;
    if (match?.createdAt?.$gte) rows = rows.filter((d) => d.createdAt >= match.createdAt.$gte);
    let out;
    if (group._id === null) out = [{ _id: null, devices: rows.length, tokens: rows.reduce((s, d) => s + (d.tokens ?? 0), 0) }];
    else {
      const byDay = new Map();
      for (const d of rows) { const day = d.createdAt.toISOString().slice(0, 10); byDay.set(day, (byDay.get(day) ?? 0) + 1); }
      out = [...byDay].sort().map(([day, count]) => ({ _id: day, count }));
    }
    return { toArray: async () => out };
  }
}

export const fakeDb = (collections) => ({ collection: (name) => collections[name] ?? (() => { throw new Error(`fake-db: collection "${name}" must not be used`); })() });
