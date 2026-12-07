// Local test harness for the lead Worker — no wrangler/miniflare needed.
// Mocks KV with a Map and calls handleRequest directly.
// Run (when execution in this repo is approved):  node worker/test-harness.mjs
import { handleRequest } from "./index.js";

class MockKV {
  constructor() { this.map = new Map(); }
  async get(k) { return this.map.has(k) ? this.map.get(k) : null; }
  async put(k, v) { this.map.set(k, String(v)); }
  async list({ prefix = "", limit = 1000 } = {}) {
    const keys = [...this.map.keys()].filter((k) => k.startsWith(prefix)).slice(0, limit).map((name) => ({ name }));
    return { keys, list_complete: true };
  }
}

const env = { WELL_LEADS: new MockKV(), OWNER_TOKEN: "test-owner-token", ALLOWED_ORIGIN: "https://dejoski.github.io" };
const base = "https://worker.test";
let failures = 0;
async function check(label, req, expectStatus, assert) {
  const res = await handleRequest(req, env);
  const body = await res.json().catch(() => ({}));
  const ok = res.status === expectStatus && (!assert || assert(body, res));
  console.log(`${ok ? "PASS" : "FAIL"} ${label} -> ${res.status} ${JSON.stringify(body).slice(0, 220)}`);
  if (!ok) failures++;
}
const post = (obj) => new Request(`${base}/leads`, { method: "POST", headers: { "Content-Type": "application/json", Origin: "https://dejoski.github.io" }, body: JSON.stringify(obj) });

await check("GET /health", new Request(`${base}/health`), 200, (b) => b.ok === true && b.service === "central-florida-well-pros");
await check("POST /leads valid", post({ name: "Test Person", phone: "407-555-0123", city: "Poinciana", service: "Well pump replacement", urgency: "This week", message: "Low pressure", page: "/", source: "central-florida-well-pros" }), 201, (b) => b.ok === true && !!b.id);
await check("POST /leads invalid (missing phone/city/service)", post({ name: "X" }), 400, (b) => b.ok === false && Array.isArray(b.errors) && b.errors.length >= 3);
await check("GET /leads/count", new Request(`${base}/leads/count`), 200, (b) => b.count === 1);
await check("GET /leads no auth", new Request(`${base}/leads`), 401, (b) => b.ok === false);
await check("GET /leads owner auth", new Request(`${base}/leads`, { headers: { Authorization: "Bearer test-owner-token" } }), 200, (b) => b.ok === true && b.leads.length === 1 && b.leads[0].city === "Poinciana");
await check("OPTIONS preflight CORS", new Request(`${base}/leads`, { method: "OPTIONS", headers: { Origin: "https://dejoski.github.io" } }), 204, (_b, res) => res.headers.get("Access-Control-Allow-Origin") === "https://dejoski.github.io");

// --- hardening checks ---
const ORIGIN = "https://dejoski.github.io";
const good = { name: "Test Person", phone: "407-555-0123", city: "Poinciana", service: "Well repair" };
const postFrom = (obj, ip, origin = ORIGIN) => new Request(`${base}/leads`, { method: "POST", headers: { "Content-Type": "application/json", Origin: origin, "CF-Connecting-IP": ip }, body: JSON.stringify(obj) });
const storedLeads = () => [...env.WELL_LEADS.map.keys()].filter((k) => k.startsWith("lead:")).length;

await check("POST /leads from a disallowed origin", postFrom(good, "9.9.9.1", "https://example.com"), 403, (b) => b.ok === false);
const before = storedLeads();
await check("POST /leads honeypot filled (fake success, not stored)", postFrom({ ...good, website: "spam.example" }, "9.9.9.2"), 201, (b) => b.ok === true && storedLeads() === before);

const sent = [];
const realFetch = globalThis.fetch;
globalThis.fetch = async (url, init) => { sent.push({ url: String(url), body: init && init.body }); return new Response("ok"); };
env.NOTIFY_WEBHOOK_URL = "https://hooks.test/notify";
await check("POST /leads fires the webhook alert", postFrom(good, "9.9.9.3"), 201, (b) => b.ok === true && sent.length === 1 && sent[0].url === "https://hooks.test/notify" && String(sent[0].body).includes("Poinciana"));
delete env.NOTIFY_WEBHOOK_URL;
globalThis.fetch = realFetch;

sent.length = 0;
globalThis.fetch = async (url, init) => { sent.push({ url: String(url), init }); return new Response("ok"); };
env.NOTIFY_WEBHOOK_URL = "https://ntfy.sh/test-topic";
await check("ntfy alert is plain text", postFrom(good, "9.9.9.5"), 201, () => sent.length === 1 && typeof sent[0].init.body === "string" && sent[0].init.body.startsWith("New well lead") && sent[0].init.headers.Title === "New well lead");
delete env.NOTIFY_WEBHOOK_URL;
globalThis.fetch = realFetch;

let last;
for (let i = 0; i < 6; i++) last = await handleRequest(postFrom(good, "9.9.9.4"), env);
console.log(`${last.status === 429 ? "PASS" : "FAIL"} rate limit after 5 leads from one IP -> ${last.status}`);
if (last.status !== 429) failures++;

// --- weekly summary ---
{
  const { weeklySummary } = await import("./index.js");
  const now = Date.now();
  const day = 24 * 60 * 60 * 1000;
  const kv = new MockKV();
  const mk = (age, city, service, urgency) => {
    const ts = now - age;
    kv.map.set(`lead:${ts}:${age}`, JSON.stringify({ ts, city, service, urgency }));
  };
  mk(1 * day, "Poinciana", "Well repair", "Today — no water");
  mk(2 * day, "Poinciana", "Well repair", "This week");
  mk(3 * day, "Kissimmee", "No water", "Planning / quote");
  mk(10 * day, "St. Cloud", "Well drilling / new well", "Planning / quote");
  const out = [];
  const realFetch2 = globalThis.fetch;
  globalThis.fetch = async (url, init) => { out.push(init); return new Response("ok"); };
  await weeklySummary({ WELL_LEADS: kv, NOTIFY_WEBHOOK_URL: "https://ntfy.sh/t" }, now);
  globalThis.fetch = realFetch2;
  const body = out[0] && out[0].body;
  const okSummary = out.length === 1 && /last 7 days: 3/.test(body) && /All time: 4/.test(body) && /Poinciana \(2\)/.test(body) && /Urgent.*: 1/.test(body);
  console.log(`${okSummary ? "PASS" : "FAIL"} weekly summary counts only the last 7 days`);
  if (!okSummary) { failures++; console.log(body); }
}

console.log(failures === 0 ? "ALL TESTS PASSED" : `${failures} TEST(S) FAILED`);
process.exit(failures === 0 ? 0 : 1);
