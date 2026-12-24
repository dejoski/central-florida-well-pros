# Central Florida Well Pros
Dedicated well lead-gen site (Astro, GitHub Pages). Brand and leads are completely separate from Osceola Sod / the father-in-law's business — leads are Dejan's to sell to well companies.

## Lead counting / funnel
- The configured Worker is the accepted-lead authority. The browser shows received status and emits `well_lead_accepted` only when HTTP 201 contains a real receipt ID and positive count; retries of the same receipt are deduplicated in the browser. Only the event name is exposed to dataLayer. Failed/uncertain requests are not conversions.
- The existing localStorage `cfwp_leads` and `cfwp_lead_count` are local backup attempts, including failures; never report them as accepted leads. Separate `cfwp_accepted_receipts_v1` and `cfwp_accepted_lead_count_v1` are local receipt-only diagnostics, not all-site totals or sales.
- First-party tracking (`public/track.js`): pageview events to dataLayer + localStorage `cfwp_events`, beacon-ready.
- Owner funnel: use the Worker’s accepted receipt records and aggregate count, rather than the browser’s attempt counter. Run the offline receipt tests using `node --test tests/lead-receipt.test.mjs`; do not submit test leads to production.
- Server endpoint (deployed): `worker/` is a Cloudflare Worker + KV (`WELL_LEADS`) with POST /leads, GET /leads/count, owner-only GET /leads, GET /health. POST checks the origin, a hidden `website` honeypot and a per-IP rate limit, and can alert you through a webhook or email (secrets listed in `worker/DEPLOY.md`). The form's endpoint is set in ONE place: `LEAD_ENDPOINT` in `src/config.ts`. Deploy and smoke-test steps: `worker/DEPLOY.md`.
## Build/deploy
npm install && npm run build — Pages served from gh-pages branch.
