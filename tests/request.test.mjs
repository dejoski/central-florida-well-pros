import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { defaultsFor, confirmed, mount } from "../src/lib/request.mjs";
import { handleRequest } from "../worker/index.js";

const uuid = "d3c9c320-52f6-4590-b126-cefeebabce19";
const receipt = (id = uuid, count) => Response.json({ ok: true, id, count }, { status: 201 });

test("every layout route has a reachable local form and only unambiguous preselection", () => {
  const root = new URL("../src/pages/", import.meta.url);
  const pages = readdirSync(root, { recursive: true }).filter(p => p.endsWith(".astro"));
  assert.ok(pages.length >= 13);
  for (const p of pages) assert.match(readFileSync(new URL(p.replaceAll("\\", "/"), root), "utf8"), /<LeadForm\s*\/>/);
  assert.deepEqual(defaultsFor("/central-florida-well-pros/kissimmee-well-pump-replacement/"), { city: "Kissimmee", service: "Well pump replacement" });
  assert.equal(defaultsFor("/st-cloud-well-repair/").city, "St. Cloud");
  assert.equal(defaultsFor("/davenport-haines-city-well-repair/").city, "");
  assert.equal(defaultsFor("/poinciana-well-drilling/").service, "Well drilling / new well");
  assert.deepEqual(defaultsFor("/get-a-quote/"), { city: "", service: "" });
});

test("accept stored v3 and current receipts only", async () => {
  assert.ok(await confirmed(receipt()));
  assert.ok(await confirmed(receipt("1766000000000-a1b2", 3)));
  for (const r of [receipt("ok"), receipt("1766000000000-abc"), receipt("1766000000000-abc", 0),
    receipt("wrong", 4), Response.json({ ok:true, id:uuid }), new Response("invalid", { status:201 })]) {
    assert.equal(await confirmed(r), false);
  }
  assert.equal(await confirmed(receipt(), "bait"), false);
});

function fixture(endpoint = "https://worker.test/leads") {
  const fields = { disabled: true }, status = { dataset: {}, focus() {} }, button = { textContent:"Submit" };
  const data = { name:"Test Person", city:"Kissimmee", phone:"407-555-0105", service:"Well repair", message:"Personal note" };
  const storage = new Map(), timers = new Set(), requests = [];
  const browser = {
    location:{ pathname:"/well-repair/" }, dataLayer: [],
    localStorage: { getItem: key => storage.get(key), setItem: (k,v) => storage.set(k,v) },
    FormData: class extends URLSearchParams { constructor(){ super(data); } },
    setTimeout: cb => { timers.add(cb); return cb; }, clearTimeout: t => timers.delete(t),
    fetch: (url, init) => { requests.push(init); return browser.reply(init); },
    reply: () => receipt(),
  };
  const form = {
    dataset: { endpoint }, querySelector: key => ({fieldset:fields,"#lead-msg":status,button})[key],
    addEventListener: (_,fn) => { form.submit = () => fn({preventDefault(){}}); },
    reset() { form.didReset = true; },
  };
  mount(form, browser);
  return { form, browser, fields, storage, status, requests, timers, data };
}

test("real Worker with mock KV stores one request, while the browser retains only counts", async () => {
  const f = fixture(), records = new Map();
  f.browser.reply = init => handleRequest(new Request(f.form.dataset.endpoint, {
    ...init, headers:{ ...init.headers, Origin:"https://dejoski.github.io" },
  }), { WELL_LEADS: { get:k=>records.get(k), put:(k,v)=>records.set(k,v) } });
  await Promise.all([f.form.submit(), f.form.submit()]);
  assert.equal(f.requests.length, 1);
  assert.equal([...records.keys()].filter(k=>k.startsWith("lead:")).length, 1);
  assert.equal(f.status.dataset.state, "success");
  assert.ok(f.form.didReset);
  assert.equal(f.storage.get("cfwp_stored_lead_count"), "1");
  assert.equal(f.browser.dataLayer.length, 1);
  assert.doesNotMatch(JSON.stringify([...f.storage, f.browser.dataLayer]), /Test Person|Kissimmee|407-555|Personal note/);
  assert.equal(f.timers.size, 0);
});

test("unconfirmed attempts preserve input, allow retry and do not count as stored", async () => {
  const f = fixture();
  for (const reply of [() => receipt("ok"), () => new Response(null,{status:429}), () => { throw Error("offline"); }]) {
    f.browser.reply = reply;
    await f.form.submit();
    assert.equal(f.fields.disabled, false);
    assert.equal(f.status.dataset.state, "error");
    assert.ok(!f.form.didReset);
  }
  assert.equal(f.storage.get("cfwp_lead_count"), "3");
  assert.equal(f.storage.has("cfwp_stored_lead_count"), false);
  assert.equal(f.browser.dataLayer.length, 0);
  f.browser.localStorage = null;
  f.browser.reply = () => receipt();
  await f.form.submit();
  assert.equal(f.status.dataset.state, "success");
  assert.equal(f.browser.dataLayer.length, 1);
});

test("invalid and unconfigured requests are blocked, hanging requests time out", async () => {
  assert.equal(fixture("").fields.disabled, true);
  const f = fixture();
  f.data.phone = "-------------";
  await f.form.submit();
  assert.equal(f.requests.length,0);
  f.data.phone = "4075550123";
  f.browser.reply = ({signal}) => new Promise((_,reject) => signal.addEventListener("abort", reject));
  const pending = f.form.submit();
  for (const fire of f.timers) fire();
  await pending;
  assert.equal(f.fields.disabled, false);
  assert.equal(f.status.dataset.state, "error");
  assert.equal(f.requests.length, 1);
});
