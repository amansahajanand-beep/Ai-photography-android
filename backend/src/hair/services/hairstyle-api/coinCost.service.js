// Price (coins) of one generation. The admin panel is the source of truth (GET {ADMIN_PANEL_URL}/api/v1/coin-costs);
// if it is not configured or unreachable, the TOKEN_COST_* environment variable (default 1) is used.
const TTL_MS = 60_000;
let cache = { at: 0, data: null };

const envCost = (envName) => {
    const n = parseInt(process.env[envName], 10);
    return Number.isInteger(n) && n >= 0 ? n : 1;
};

async function loadRemote() {
    const base = (process.env.ADMIN_PANEL_URL || "").replace(/\/+$/, "");
    const key = process.env.ADMIN_PANEL_API_KEY || process.env.CATALOG_API_KEY;
    if (!base || !key) return null;
    if (cache.data && Date.now() - cache.at < TTL_MS) return cache.data;
    try {
        const res = await fetch(`${base}/api/v1/coin-costs`, { headers: { "x-api-key": key }, signal: AbortSignal.timeout(3000) });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        cache = { at: Date.now(), data: (await res.json()).data || {} };
    } catch (e) {
        console.error("coin-costs fetch failed, using last known / env value:", e.message);
        cache.at = Date.now() - TTL_MS + 10_000; // retry in 10 s
    }
    return cache.data;
}

/** TOKEN_COST_AI_PHOTOGRAPHY -> admin feature key "ai_photography". */
exports.costOf = async (envName) => {
    const featureKey = envName.replace(/^TOKEN_COST_/, "").toLowerCase();
    const remote = await loadRemote();
    const v = remote?.[featureKey];
    return Number.isInteger(v) && v >= 0 ? v : envCost(envName);
};
