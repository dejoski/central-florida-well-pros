// central-florida-well-pros-leads (proposed revision)
//
// Bindings:
//   WELL_LEADS            KV namespace (existing)
//   OWNER_TOKEN           secret (existing), bearer token for GET /leads
// Optional:
//   ALLOWED_ORIGIN, CUSTOM_DOMAIN_ORIGIN   extra allowed origins (existing)
//   TURNSTILE_SECRET      secret; when set, POST /leads requires a Turnstile token
//   NOTIFY_WEBHOOK_URL    secret; Slack/Discord/ntfy style webhook for new-lead alerts
//   RESEND_API_KEY, NOTIFY_EMAIL_TO, NOTIFY_EMAIL_FROM   email alert through Resend

const SERVICE = "central-florida-well-pros";
const MAX_FIELD = 2000;
const RATE_LIMIT = 5; // leads per IP per window
const RATE_WINDOW_SECONDS = 600;

function allowedOrigins(env) {
  return [
    "https://dejoski.github.io",
    env.ALLOWED_ORIGIN,
    env.CUSTOM_DOMAIN_ORIGIN,
    "https://www.centralfloridawellpros.com",
    "https://centralfloridawellpros.com",
  ].filter(Boolean);
}

function corsHeaders(request, env) {
  const origin = request.headers.get("Origin") || "";
  const allow = allowedOrigins(env).includes(origin) ? origin : "https://dejoski.github.io";
  return {
    "Access-Control-Allow-Origin": allow,
    "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type, Authorization",
    "Access-Control-Max-Age": "86400",
    Vary: "Origin",
  };
}

function json(request, env, status, body) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json", ...corsHeaders(request, env) },
  });
}

function clean(value) {
  return typeof value === "string" ? value.trim().slice(0, MAX_FIELD) : "";
}

function validateLead(d) {
  const errors = [];
  const lead = {
    name: clean(d.name),
    phone: clean(d.phone),
    city: clean(d.city),
    service: clean(d.service),
    urgency: clean(d.urgency),
    message: clean(d.message),
    page: clean(d.page),
    source: clean(d.source) || SERVICE,
  };
  if (lead.name.length < 2) errors.push("name is required");
  if (!/^[0-9()+.\-\s]{7,}$/.test(lead.phone) || (lead.phone.match(/\d/g) || []).length < 7)
    errors.push("a valid phone is required");
  if (!lead.city) errors.push("city is required");
  if (!lead.service) errors.push("service is required");
  return { lead, errors };
}

// Constant-time string compare for the owner token.
function safeEqual(a, b) {
  const enc = new TextEncoder();
  const x = enc.encode(a);
  const y = enc.encode(b);
  let diff = x.length ^ y.length;
  const len = Math.max(x.length, y.length);
  for (let i = 0; i < len; i++) diff |= (x[i] || 0) ^ (y[i] || 0);
  return diff === 0;
}

// Counts lead keys by paging through the key list. No counter key, so no race.
async function countLeads(env) {
  let n = 0;
  let cursor;
  do {
    const page = await env.WELL_LEADS.list({ prefix: "lead:", cursor });
    n += page.keys.length;
    cursor = page.list_complete ? undefined : page.cursor;
  } while (cursor);
  return n;
}

// Returns the newest `limit` lead keys. Keys are lead:<13-digit ms timestamp>:<id>,
// so list order is chronological.
async function newestKeys(env, limit) {
  const all = [];
  let cursor;
  do {
    const page = await env.WELL_LEADS.list({ prefix: "lead:", cursor });
    for (const k of page.keys) all.push(k.name);
    cursor = page.list_complete ? undefined : page.cursor;
  } while (cursor);
  return all.slice(-limit).reverse();
}

// Per-IP rate limit. KV is not atomic, so this is a soft limit, which is fine for spam.
async function rateLimited(request, env) {
  const ip = request.headers.get("CF-Connecting-IP") || "unknown";
  const key = `rl:${ip}`;
  const used = parseInt((await env.WELL_LEADS.get(key)) || "0", 10) || 0;
  if (used >= RATE_LIMIT) return true;
  await env.WELL_LEADS.put(key, String(used + 1), { expirationTtl: RATE_WINDOW_SECONDS });
  return false;
}

async function verifyTurnstile(request, env, token) {
  if (!env.TURNSTILE_SECRET) return true; // not configured: skip
  if (!token) return false;
  const form = new FormData();
  form.append("secret", env.TURNSTILE_SECRET);
  form.append("response", token);
  const ip = request.headers.get("CF-Connecting-IP");
  if (ip) form.append("remoteip", ip);
  try {
    const res = await fetch("https://challenges.cloudflare.com/turnstile/v0/siteverify", {
      method: "POST",
      body: form,
    });
    const out = await res.json();
    return out.success === true;
  } catch {
    return false;
  }
}

function leadText(lead) {
  return [
    "New well lead",
    `Name: ${lead.name}`,
    `Phone: ${lead.phone}`,
    `City: ${lead.city}`,
    `Service: ${lead.service}`,
    lead.urgency ? `Urgency: ${lead.urgency}` : null,
    lead.message ? `Message: ${lead.message.slice(0, 500)}` : null,
    lead.page ? `Page: ${lead.page}` : null,
  ]
    .filter(Boolean)
    .join("\n");
}

// Sends one message to every configured channel. Best effort: a failed alert
// never fails the lead.
async function sendAlert(env, { text, title, subject, priority }) {
  const jobs = [];
  if (env.NOTIFY_WEBHOOK_URL) {
    // ntfy wants a plain-text body; Slack uses "text" and Discord "content".
    const isNtfy = /ntfy/i.test(env.NOTIFY_WEBHOOK_URL);
    jobs.push(
      fetch(
        env.NOTIFY_WEBHOOK_URL,
        isNtfy
          ? { method: "POST", headers: { Title: title, Priority: priority }, body: text }
          : {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ text, content: text }),
            },
      ),
    );
  }
  if (env.RESEND_API_KEY && env.NOTIFY_EMAIL_TO && env.NOTIFY_EMAIL_FROM) {
    jobs.push(
      fetch("https://api.resend.com/emails", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${env.RESEND_API_KEY}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          from: env.NOTIFY_EMAIL_FROM,
          to: [env.NOTIFY_EMAIL_TO],
          subject,
          text,
        }),
      }),
    );
  }
  await Promise.allSettled(jobs);
}

async function notify(env, lead) {
  await sendAlert(env, {
    text: leadText(lead),
    title: "New well lead",
    subject: `New lead: ${lead.service} in ${lead.city}`,
    priority: "high",
  });
}

function topCounts(values, n = 3) {
  const tally = new Map();
  for (const v of values) if (v) tally.set(v, (tally.get(v) || 0) + 1);
  return [...tally.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, n)
    .map(([k, c]) => `${k} (${c})`)
    .join(", ");
}

// Weekly summary of the last 7 days. Runs from the cron trigger in wrangler.toml.
export async function weeklySummary(env, now = Date.now()) {
  if (!env.WELL_LEADS) return;
  const cutoff = now - 7 * 24 * 60 * 60 * 1000;
  const all = [];
  let cursor;
  do {
    const page = await env.WELL_LEADS.list({ prefix: "lead:", cursor });
    for (const k of page.keys) all.push(k.name);
    cursor = page.list_complete ? undefined : page.cursor;
  } while (cursor);

  // Key format is lead:<ms timestamp>:<id>, so the age is in the key.
  const recent = all.filter((name) => Number(name.split(":")[1]) >= cutoff);
  const rows = await Promise.all(recent.map((k) => env.WELL_LEADS.get(k)));
  const leads = [];
  for (const raw of rows) {
    try {
      if (raw) leads.push(JSON.parse(raw));
    } catch {
      // skip a corrupt record
    }
  }

  const lines = [`Well leads, last 7 days: ${leads.length}`, `All time: ${all.length}`];
  if (leads.length) {
    lines.push(`Top services: ${topCounts(leads.map((l) => l.service))}`);
    lines.push(`Top cities: ${topCounts(leads.map((l) => l.city))}`);
    const urgent = leads.filter((l) => /today|no water/i.test(l.urgency || "")).length;
    if (urgent) lines.push(`Urgent (today or no water): ${urgent}`);
  } else {
    lines.push("No new leads this week.");
  }
  await sendAlert(env, {
    text: lines.join("\n"),
    title: "Well leads: weekly summary",
    subject: `Well leads: ${leads.length} this week`,
    priority: "default",
  });
}

export async function handleRequest(request, env, ctx) {
  const url = new URL(request.url);
  const path = url.pathname.replace(/\/+$/, "") || "/";

  if (request.method === "OPTIONS") {
    return new Response(null, { status: 204, headers: corsHeaders(request, env) });
  }

  if (request.method === "GET" && path === "/health") {
    return json(request, env, 200, { ok: true, service: SERVICE });
  }

  if (request.method === "GET" && path === "/leads/count") {
    if (!env.WELL_LEADS) return json(request, env, 503, { ok: false, error: "storage not configured" });
    return json(request, env, 200, { ok: true, count: await countLeads(env) });
  }

  if (request.method === "POST" && path === "/leads") {
    if (!env.WELL_LEADS) return json(request, env, 503, { ok: false, error: "storage not configured" });

    const origin = request.headers.get("Origin") || "";
    if (!allowedOrigins(env).includes(origin)) {
      return json(request, env, 403, { ok: false, error: "origin not allowed" });
    }

    let data;
    try {
      data = await request.json();
    } catch {
      return json(request, env, 400, { ok: false, errors: ["invalid JSON body"] });
    }
    data = data || {};

    // Honeypot: the form has a hidden "website" field. Bots fill it, people don't.
    // Return a normal-looking success so bots do not retry.
    if (clean(data.website)) {
      return json(request, env, 201, { ok: true, id: "ok" });
    }

    if (await rateLimited(request, env)) {
      return json(request, env, 429, { ok: false, error: "too many requests, try again later" });
    }

    if (!(await verifyTurnstile(request, env, clean(data.turnstileToken)))) {
      return json(request, env, 400, { ok: false, errors: ["verification failed"] });
    }

    const { lead, errors } = validateLead(data);
    if (errors.length) return json(request, env, 400, { ok: false, errors });

    const ts = Date.now();
    const id = crypto.randomUUID();
    const record = { id, ...lead, ts, receivedAt: new Date(ts).toISOString() };
    await env.WELL_LEADS.put(`lead:${ts}:${id}`, JSON.stringify(record));

    if (ctx && ctx.waitUntil) ctx.waitUntil(notify(env, lead));
    else await notify(env, lead);

    return json(request, env, 201, { ok: true, id });
  }

  if (request.method === "GET" && path === "/leads") {
    if (!env.OWNER_TOKEN) return json(request, env, 503, { ok: false, error: "owner auth not configured" });
    if (!safeEqual(request.headers.get("Authorization") || "", `Bearer ${env.OWNER_TOKEN}`)) {
      return json(request, env, 401, { ok: false, error: "unauthorized" });
    }
    if (!env.WELL_LEADS) return json(request, env, 503, { ok: false, error: "storage not configured" });

    const limit = Math.min(Math.max(parseInt(url.searchParams.get("limit"), 10) || 50, 1), 200);
    const keys = await newestKeys(env, limit);
    const rows = await Promise.all(keys.map((k) => env.WELL_LEADS.get(k)));
    const leads = [];
    for (const raw of rows) {
      if (!raw) continue;
      try {
        leads.push(JSON.parse(raw));
      } catch {
        // skip a corrupt record
      }
    }
    return json(request, env, 200, { ok: true, count: await countLeads(env), leads });
  }

  return json(request, env, 404, { ok: false, error: "not found" });
}

export default {
  fetch: (request, env, ctx) => handleRequest(request, env, ctx),
  scheduled: (event, env, ctx) => ctx.waitUntil(weeklySummary(env)),
};
