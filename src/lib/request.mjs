export function defaultsFor(pathname) {
  const slug = pathname.split("/").filter(Boolean).pop() || "";
  const city = ["Poinciana", "Kissimmee", "St. Cloud", "Orlando"].find(
    name => slug.startsWith(name.toLowerCase().replace(". ", "-") + "-well-")
  ) || "";
  const service = slug.endsWith("well-pump-replacement") ? "Well pump replacement"
    : slug.endsWith("well-drilling") ? "Well drilling / new well"
    : slug.endsWith("well-repair") ? "Well repair" : "";
  return { city, service };
}

// Both deployed v3 and the checked-in Worker acknowledge durable writes with 201.
// The checked-in honeypot returns "ok" instead of a real ID.
export async function confirmed(response, website) {
  if (response.status !== 201 || String(website || "").trim()) return false;
  const ack = await response.json().catch(() => null);
  if (ack?.ok !== true || typeof ack.id !== "string") return false;
  return /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(ack.id)
    || (/^\d{13}-[a-z0-9]{1,8}$/.test(ack.id) && Number.isSafeInteger(ack.count) && ack.count >= 1);
}

function count(browser, key) {
  // Legacy counters remain readable. Do not append further contact details to
  // the shared github.io origin or infer stored leads from old attempt records.
  try {
    const value = Number(browser.localStorage.getItem(key));
    browser.localStorage.setItem(key, String(Number.isSafeInteger(value) && value >= 0 ? value + 1 : 1));
  } catch { /* Storage is optional. */ }
}

export function mount(form, browser = window) {
  const endpoint = form.dataset.endpoint;
  const fields = form.querySelector("fieldset");
  const status = form.querySelector("#lead-msg");
  const button = form.querySelector("button");
  function show(state, message) {
    status.dataset.state = state;
    status.textContent = message;
    if (state !== "pending") status.focus();
  }
  if (!endpoint) {
    show("error", "The request form is unavailable. Please contact a local contractor directly.");
    return;
  }
  form.addEventListener("submit", async event => {
    event.preventDefault();
    if (fields.disabled) return;
    const d = Object.fromEntries(new browser.FormData(form));
    if (d.name.trim().length < 2 || !d.city.trim() || !d.service ||
        !/^\+?[\d() .-]{10,24}$/.test(d.phone.trim()) ||
        !/^1?\d{10}$/.test(d.phone.replace(/\D/g, ""))) {
      show("error", "Please enter your full name, phone with area code, city and service.");
      return;
    }
    const payload = { ...d, ts: new Date().toISOString(), page: browser.location.pathname,
      source: "central-florida-well-pros", endpoint_ok: false };
    const label = button.textContent;
    fields.disabled = true;
    button.textContent = "Sending…";
    show("pending", "Sending your request…");
    const controller = new AbortController();
    const timer = browser.setTimeout(() => controller.abort(), 15000);
    count(browser, "cfwp_lead_count");
    let stored = false, code;
    try {
      const response = await browser.fetch(endpoint, {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload), signal: controller.signal,
      });
      code = response.status;
      stored = await confirmed(response, d.website);
    } catch { /* No automatic retries. The server may already have received it. */ }
    finally {
      browser.clearTimeout(timer);
      button.textContent = label;
      fields.disabled = false;
    }
    if (!stored) {
      show("error", code === 429
        ? "Too many requests. Wait a few minutes before trying again."
        : "We couldn't confirm delivery. Your details are still in the form. Check your connection before retrying.");
      return;
    }
    count(browser, "cfwp_stored_lead_count");
    try {
      (browser.dataLayer ||= []).push({ type: "form_submit", event: "lead_submit", service: d.service, endpoint_ok: true });
    } catch { /* Analytics must never prevent confirmation. */ }
    form.reset();
    show("success", "We received your request. A contractor may call you to discuss availability and pricing.");
  });
  status.textContent = "";
  fields.disabled = false;
}
