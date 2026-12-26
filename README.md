# Central Florida Well Pros

Static Astro referral site on GitHub Pages. The lead Worker is independent from other sites.

## Request handling

- Configure the Worker POST URL in `src/config.ts`. An empty URL disables submissions. JavaScript is required for the JSON request.
- The form confirms only a 201 response with a real stored receipt. It keeps unconfirmed input on the page and never retries automatically.
- `cfwp_lead_count` counts validated attempts on the device. `cfwp_stored_lead_count` counts confirmed submissions. Neither is a global sales metric. New requests do not write names, phones, cities, messages or receipt IDs to local storage. This change leaves existing legacy backups untouched.
- The in-memory data layer receives pageviews without referrers and a `lead_submit` event after confirmation. For authoritative totals, use Worker storage. See [Worker setup](worker/DEPLOY.md).

## Local checks

Run `npm test` for mocked form and Worker tests without posting a lead, then `npm ci` and `npm run build` for the static site. Publishing from main and deploying the Worker are separate steps.
