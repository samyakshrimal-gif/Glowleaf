# Glowleaf · AI Creator Outreach & Negotiation Agent

Glowleaf's brand manager uploads one Excel roster. The app validates it, emails every creator individually, reads their replies with **Gemini Flash**, negotiates fees under **deterministic business rules**, escalates anything outside the brief, and sends **one** summary when every invitation is accounted for:

```
INV-001 | CONFIRMED | 12000
INV-002 | DECLINED | -
INV-003 | NO_RESPONSE | -
INV-004 | ESCALATED | -
```

**Live app:** https://glowleaf-creator-agent.vercel.app — open it, go to **New campaign**, upload the template (or `public/samples/Glowleaf_Demo_5_Creators.xlsx`), start in **Demo** mode and play the creators with **Simulate a creator reply**.

| Component | Status |
|---|---|
| Vercel deployment (region bom1) | Deployed, verified end to end (upload → negotiation → escalation → no-response → summary) |
| Supabase Postgres (`gl_` tables, RLS) | Deployed, migration applied, functions smoke-tested |
| Gemini Flash (+ Flash-Lite fallback) | Configured; rules-only reader takes over if both are unavailable |
| Scheduler | Daily Vercel cron + on-demand when a running campaign is opened; 5-minute GitHub Action once repo secrets are set |
| Live email (Gmail via Google sign-in) | Code deployed; activates once `GOOGLE_*` keys are set and Gmail is connected on **New campaign** |

- **Stack:** Next.js 16 (App Router, TypeScript) · Tailwind CSS 4 · Supabase Postgres · Google Gemini Flash · Resend · ExcelJS · Zod · Vitest · Vercel
- **No login wall.** Demo mode is open to evaluators; starting a *live* campaign can be gated with `ADMIN_TOKEN`.

## How it works

| Step | What happens | Where |
|---|---|---|
| 1. Upload | The whole workbook is validated before anything is stored or sent (sheets, columns, IDs, emails, fees, dates, references). Every problem is reported with sheet / row / field. | `lib/workbook/*` |
| 2. Outreach | One email per invitation at `standard_fee`, subject `[INV-001] Glowleaf Creator Collaboration — <campaign>`, with `Message-ID` threading. | `lib/services/workflow.ts` |
| 3. Read reply | Gemini returns validated JSON (intent, fees, exclusivity, ad usage, opt-out, confidence). Keyword guard-rails are merged in; fees must appear in the creator's own words; quoted history is stripped. If Gemini is down or malformed, a conservative rules-only reader is used. | `lib/ai/*` |
| 4. Decide | A pure state machine applies the brief. AI cannot exceed `max_fee`, cannot confirm a deal, and cannot override an escalation. | `lib/engine/negotiate.ts` |
| 5. Time | Reminder and no-response deadlines live in the database; an idempotent tick processes whatever is due. | `runDueWork` |
| 6. Summary | When every invitation is terminal, exactly one `Creator outreach summary` email per manager. | `checkCompletion` |

### Negotiation rules (from the brief)

| Creator reply | Outcome |
|---|---|
| Accepts the offer | `CONFIRMED` at that fee + confirmation email |
| Asks more, ≤ max | Agree in principle, ask to confirm that exact amount; `CONFIRMED` only on an explicit yes |
| Asks more than max | **One** counteroffer at exactly `max_fee`; yes → `CONFIRMED` at max; more / no → polite `DECLINED` |
| Declines | `DECLINED` + acknowledgement; no further contact |
| Unclear | **One** clarification; still unclear → `DECLINED` |
| No reply | **One** reminder (60 min); no reply by 120 min → `NO_RESPONSE` |
| Exclusivity / paid-ad usage / other new terms (alone or combined with a fee) | Neither agreed nor refused → `ESCALATED` + separate `ESCALATION [INV-004]` email to the manager |
| "Don't email me" | `DECLINED`, permanent suppression list, never emailed again (also skipped in future campaigns) |

Internal states: `VALIDATED → OUTREACH_SENT → REMINDER_SENT / AWAITING_FEE_CONFIRMATION / MAX_OFFER_SENT / CLARIFICATION_SENT →` one of the four final statuses.

### Reliability safeguards

- Atomic upload (Postgres function creates campaign + invitations in one transaction).
- Every state change is one atomic Postgres function call with **optimistic locking** (`version`), so concurrent or out-of-order replies are serialised.
- Every outgoing email has a unique **idempotency key**; reminder, clarification, max counteroffer, escalation and summary can each exist only once. Resend receives the same key.
- Outbox pattern: emails are queued in the same transaction as the state change, then delivered; temporary failures retry with exponential backoff (max 5); permanent failures are marked failed and shown in the UI — never reported as sent.
- Inbound emails are deduplicated by provider message ID; webhook signatures are verified (Svix for Resend, HMAC-SHA256 for the generic format).
- Database `CHECK` constraints reject any offer or agreed fee above `max_fee` and any agreed fee on a non-confirmed invitation.
- Demo campaigns accept only simulated replies; live campaigns accept only real ones.
- Opted-out addresses are re-checked at send time, so a queued email to a creator who just opted out is suppressed.

## Run locally

```bash
npm install
cp .env.example .env.local   # optional: without Supabase the app uses an in-memory store
npm run dev                  # http://localhost:3000
```

With no environment variables at all the app runs in demo mode with an in-memory store and the rules-only reader — useful for a quick look. Add `GEMINI_API_KEY` to use Gemini, and Supabase keys for persistence.

### Quick demo (UI)

1. **New campaign** → upload `public/Glowleaf_Input_Template.xlsx` or `public/samples/Glowleaf_Demo_5_Creators.xlsx` → **Validate** → **Start campaign**.
2. On the campaign page, use **Simulate a creator reply** (preset buttons for every rule) and **Fast-forward 60 min** for the reminder / no-response path.
3. When everything is resolved the summary appears on the page and in **Outgoing emails** (labelled *Simulated (not sent)*).
4. `public/samples/Glowleaf_Invalid_Example.xlsx` shows rejection with row-level errors and zero emails.

### Quick demo (API)

```bash
BASE=http://localhost:3000
CID=$(curl -s -F file=@Glowleaf_Input_Template.xlsx -F mode=demo $BASE/api/campaigns/upload | jq -r .data.campaign.id)
curl -s -X POST $BASE/api/campaigns/$CID/start -H 'content-type: application/json' -d '{}'
curl -s -X POST $BASE/api/test/simulate-reply -H 'content-type: application/json' \
  -d "{\"campaignId\":\"$CID\",\"inviteId\":\"INV-001\",\"text\":\"My usual rate is ₹12,000. Can you do that?\"}"
curl -s -X POST $BASE/api/test/simulate-reply -H 'content-type: application/json' \
  -d "{\"campaignId\":\"$CID\",\"inviteId\":\"INV-001\",\"text\":\"Yes, I confirm ₹12,000.\"}"
curl -s $BASE/api/campaigns/$CID/summary | jq -r .data.text     # INV-001 | CONFIRMED | 12000
```

Full contract: [docs/API.md](docs/API.md).

## Tests

```bash
npm test          # 77 unit + integration tests (Vitest)
npm run typecheck
npm run lint
npm run build
```

The suite covers all 16 workbook-validation cases, all 17 negotiation cases, the no-response timeline, summary formatting/ordering/once-only, provider failure + retry, permanent failure, duplicate webhooks, invalid signatures, unmatched emails, AI unavailable, malformed / hallucinated AI output, and concurrent replies. Every workflow test asserts both the resulting state **and** exactly which emails were (or were not) sent.

## Deploy

1. **Supabase** — open the project's SQL editor and run `supabase/migrations/20261201000000_glowleaf_init.sql` (tables are prefixed `gl_`, RLS on, server-only access).
2. **Vercel** — import the GitHub repo, set the environment variables from `.env.example` (at minimum `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`, `GEMINI_API_KEY`, `CRON_SECRET`, `APP_BASE_URL`), deploy. `vercel.json` adds a daily safety-net cron.
3. **Scheduler** — in GitHub → Settings → Secrets → Actions add `APP_BASE_URL` and `CRON_SECRET`. `.github/workflows/scheduler.yml` then calls `/api/jobs/tick` every 5 minutes (GitHub may delay scheduled runs by a few minutes). Opening a running campaign in the dashboard also runs due work.
4. **Live email via Gmail (recommended)** — in Google Cloud: create a project, enable the **Gmail API**, configure the OAuth consent screen (External, *Testing*, add your Gmail as a test user), add scopes `gmail.send` and `gmail.readonly`, and create a **Web application** OAuth client with redirect URI `https://<app>/api/auth/google/callback`. Set `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` and `GOOGLE_ALLOWED_EMAIL` in Vercel, redeploy, then click **Connect Gmail** on *New campaign*. Live campaigns then send from that Gmail (threaded, `[INV-…]` subjects) and replies from invited creators are read from the inbox every scheduler tick. Only messages from creators in live campaigns are fetched and stored. Only the browser that signed in as `GOOGLE_ALLOWED_EMAIL` can upload or start live campaigns. Free Gmail allows roughly 500 sends a day.
5. **Live email via Resend (alternative)** — used only when Google sign-in isn't configured: verify a sending domain in Resend, set `RESEND_API_KEY` and `EMAIL_FROM`. For replies, enable Resend inbound on a receiving domain, set `EMAIL_REPLY_TO` to that address, add a webhook for `email.received` → `https://<app>/api/webhooks/email/inbound`, and put its signing secret in `INBOUND_EMAIL_WEBHOOK_SECRET`.

## Decisions & assumptions

- **AI provider:** Gemini Flash (free tier) instead of OpenAI; model via `GEMINI_MODEL`. Swapping providers only touches `lib/ai/gemini.ts`.
- **Opt-out → `DECLINED`** in the summary (the four allowed statuses have no opt-out value) and the address is suppressed permanently.
- **Escalation:** the creator is not emailed (the brief says neither agree nor refuse); the manager decides and replies directly.
- **Silence after a reply** (e.g. we proposed ₹12,000 and heard nothing) → `NO_RESPONSE` at the 120-minute window. The single reminder is for creators who never replied.
- **Other new commercial terms** (travel, advance payment, ownership…) are escalated like exclusivity — the safest reading of "things the brief doesn't cover".
- **Negotiation round cap** (`MAX_NEGOTIATION_ROUNDS`, default 6) escalates endless within-max haggling instead of emailing forever.
- **Several manager emails in one workbook:** each manager gets one summary with their invitations, in workbook order.
- **Dates:** `YYYY-MM-DD`, Excel dates, `DD/MM/YYYY` (day first, Indian convention), or `15 December 2026`. A posting deadline in the past is a warning, not an error.
- **Duplicate uploads:** blocked (409) for live campaigns while the first is active; allowed for demo so the template can be replayed.
- **Rate limiting** is best-effort per serverless instance.
