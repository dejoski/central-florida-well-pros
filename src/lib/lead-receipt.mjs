// Receipt-only client metric; the live Worker (db916a31…) returns
// HTTP 201 {ok:true,id,count} after storing the lead. Never read chart/contact data.
const ID = /^(?:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}|\d{13}-[a-z0-9]{1,8})$/i;
const RECEIPTS = 'cfwp_accepted_receipts_v1';
const COUNT = 'cfwp_accepted_lead_count_v1';

export async function readLeadReceipt(response) {
  if (!response || !response.ok || response.status !== 201) return null;
  const body = await response.json().catch(() => null);
  if (body?.ok !== true || typeof body.id !== 'string' || !ID.test(body.id) ||
      !Number.isSafeInteger(body.count) || body.count < 1) return null;
  return body.id;
}

// Scope is this browser, not total business leads. The ID never enters dataLayer.
export function createReceiptRecorder(storage) {
  const seen = new Set();
  try {
    const previous = JSON.parse(storage?.getItem(RECEIPTS) || '[]');
    if (Array.isArray(previous)) for (const id of previous) if (typeof id === 'string' && ID.test(id)) seen.add(id);
  } catch (_) {}
  return function record(id) {
    if (typeof id !== 'string' || !ID.test(id) || seen.has(id)) return false;
    seen.add(id);
    try {
      storage?.setItem(RECEIPTS, JSON.stringify([...seen]));
      storage?.setItem(COUNT, String(seen.size));
    } catch (_) {}
    return true;
  };
}
