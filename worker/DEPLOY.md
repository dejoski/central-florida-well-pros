# Lead Worker: deploy and verify

Status: deployed on Cloudflare as `central-florida-well-pros-leads` (KV `WELL_LEADS`,
secret `OWNER_TOKEN`). The site posts to it through `LEAD_ENDPOINT` in `src/config.ts`.
These steps ship a revision of `worker/index.js`.

## 1. Optional secrets (set only the ones you want)

```bash
cd worker
# Alert to a webhook (Slack, Discord, ntfy URL)
npx -y wrangler@latest secret put NOTIFY_WEBHOOK_URL
# Alert by email through Resend
npx -y wrangler@latest secret put RESEND_API_KEY
npx -y wrangler@latest secret put NOTIFY_EMAIL_TO
npx -y wrangler@latest secret put NOTIFY_EMAIL_FROM
# Turnstile (also needs the widget and a `turnstileToken` field on the form)
npx -y wrangler@latest secret put TURNSTILE_SECRET
```

## 2. Deploy

```bash
npx -y wrangler@latest deploy
```

## 3. Smoke test (replace URL)

```bash
W=https://central-florida-well-pros-leads.dejanstajic12.workers.dev
curl $W/health
# good lead (should be 201 and fire an alert if configured)
curl -i -X POST $W/leads -H "Origin: https://dejoski.github.io" -H "Content-Type: application/json" \
  -d '{"name":"Test Person","phone":"407-555-0123","city":"Poinciana","service":"Well repair","source":"smoke-test"}'
# wrong origin (should be 403)
curl -i -X POST $W/leads -H "Origin: https://example.com" -H "Content-Type: application/json" -d '{}'
# honeypot (should be 201 and NOT stored)
curl -i -X POST $W/leads -H "Origin: https://dejoski.github.io" -H "Content-Type: application/json" \
  -d '{"name":"Bot","phone":"407-555-0123","city":"x","service":"x","website":"spam.com"}'
# owner read
curl -H "Authorization: Bearer <OWNER_TOKEN>" $W/leads
```

The smoke-test lead stays in KV. Delete it from the dashboard afterward.

## Notes
- Rate limit: 5 leads per IP per 10 minutes (stored as `rl:<ip>` keys that expire).
- `meta:lead_count` is no longer written. The count comes from the key list.
- Payload shape is unchanged. `website` is the new hidden honeypot field.
- Weekly summary: a cron trigger in `wrangler.toml` runs it Mondays at 13:00 UTC and sends the last 7 days of leads (count, top services and cities, urgent ones) through the same alert channels. Deploying the Worker registers the trigger. It sends nothing if no alert channel is set.
