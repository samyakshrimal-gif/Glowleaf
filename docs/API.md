# API reference

All endpoints return JSON:

```json
{ "ok": true, "data": { ... } }
{ "ok": false, "error": { "code": "INVALID_WORKBOOK", "message": "…", "details": { ... } } }
```

Status codes: `200` OK · `201` created · `400` malformed request · `401` bad signature/token · `404` unknown resource · `409` invalid state transition or duplicate · `413` too large · `422` invalid workbook · `429` rate limited · `500` unexpected · `503` integration not configured / database schema missing. Stack traces and secrets are never returned.

Authentication: none for the UI and demo endpoints (no login wall, per the brief). Live campaign start may require `x-admin-token` (when `ADMIN_TOKEN` is set). The scheduler requires `Authorization: Bearer $CRON_SECRET`. The inbound webhook requires a valid signature.

---

## POST `/api/campaigns/upload`

`multipart/form-data`: `file` (.xlsx, ≤ 5 MB), `mode` = `demo` (default) | `live`.

Validates the whole workbook. **Never sends email.** On success stores a `VALIDATED` campaign.

`201`:
```json
{ "ok": true, "data": {
  "validation": { "ok": true, "errors": [], "warnings": [], "creatorCount": 1, "invitationCount": 1 },
  "campaign": { "id": "uuid", "name": "Glow Serum Launch", "mode": "demo", "status": "VALIDATED", ... }
}}
```

`422` (nothing stored, nothing sent):
```json
{ "ok": false, "error": { "code": "INVALID_WORKBOOK", "message": "The workbook has 2 problem(s). Nothing was sent to creators.",
  "details": { "ok": false, "creatorCount": 0, "invitationCount": 0, "warnings": [],
    "errors": [
      { "code": "UNKNOWN_CREATOR", "sheet": "Invitations", "row": 3, "field": "creator_id", "message": "Invitations row 3: creator_id \"C009\" is not on the Creators sheet." },
      { "code": "MISSING_MANAGER_EMAIL", "sheet": "Invitations", "row": 4, "field": "manager_email", "message": "…" }
    ] } } }
```

Validation error codes: `UNREADABLE_FILE`, `MISSING_SHEET`, `MISSING_COLUMN`, `EMPTY_SHEET`, `MISSING_VALUE`, `MISSING_EMAIL`, `MISSING_MANAGER_EMAIL`, `INVALID_EMAIL`, `MISSING_INVITE_ID`, `INVALID_INVITE_ID`, `DUPLICATE_INVITE_ID`, `DUPLICATE_CREATOR_ID`, `UNKNOWN_CREATOR`, `DUPLICATE_INVITATION`, `INVALID_FEE`, `MAX_BELOW_STANDARD`, `INVALID_DATE`.
Other errors: `400 INVALID_FILE_TYPE | MISSING_FILE | INVALID_MODE`, `409 DUPLICATE_UPLOAD` (live, `details.existingCampaignId`), `409 EMAIL_NOT_CONFIGURED` (live without Resend), `413 FILE_TOO_LARGE`.

## POST `/api/campaigns/{campaignId}/start`

Optional JSON body (demo campaigns only): `{ "reminderDelayMinutes": 1, "finalWindowMinutes": 2 }`.

Sends one outreach email per invitation (creators on the suppression list are marked `DECLINED` without contact). `200` → `{ campaign, invitations: [{ id, invite_id, state, offered_fee }] }`. `409 ALREADY_STARTED` on a second call, `404` unknown campaign, `401 ADMIN_TOKEN_REQUIRED` (live, when configured).

## GET `/api/campaigns/{campaignId}`

Runs due scheduled work for the campaign, then returns `{ campaign, invitations[], emails[], stats }`.
`stats`: `invitations, creators, confirmed, declined, noResponse, escalated, inProgress, completed, progress (0–100), confirmedValue, emailsSent, emailsFailed`.

## GET `/api/campaigns/{campaignId}/summary`

```json
{ "ok": true, "data": {
  "status": "COMPLETED", "complete": true, "subject": "Creator outreach summary",
  "lines": ["INV-001 | CONFIRMED | 12000", "INV-002 | DECLINED | -"],
  "text": "INV-001 | CONFIRMED | 12000\nINV-002 | DECLINED | -",
  "outcomes": [{ "invite_id": "INV-001", "status": "CONFIRMED", "current_state": "CONFIRMED", "agreed_fee": 12000 }],
  "summaryEmails": [{ "to": "manager@example.com", "subject": "Creator outreach summary", "status": "simulated", "transport": "simulated" }]
}}
```
`lines` / `text` are empty until every invitation is final. Order = workbook order. Fees only for `CONFIRMED`.

## GET `/api/campaigns/{campaignId}/invitations/{invitationId | inviteId}`

`{ invitation, emails[], inbound[] (with AI classification + decision), events[] (state history), escalation }`.

## POST `/api/webhooks/email/inbound`

Two accepted formats, both signed with `INBOUND_EMAIL_WEBHOOK_SECRET`:

1. **Resend inbound** (`email.received`, Svix headers `svix-id`, `svix-timestamp`, `svix-signature`). The body is fetched from Resend's Receiving API.
2. **Generic JSON** with header `x-glowleaf-signature: sha256=<hex HMAC-SHA256 of the raw body>`:
   ```json
   { "from": "Riya <riya.kapoor@example.com>", "subject": "Re: [INV-001] …", "text": "Yes, happy to!",
     "messageId": "<abc@mail>", "inReplyTo": "<our-message-id>", "references": ["<…>"] }
   ```

Matching order: `In-Reply-To`/`References` → invite ID in subject/body **and** sender address → sender's single open invitation.
Response `200` with `data.status` = `processed | duplicate | unmatched | ignored | failed` (duplicates and unmatched emails return 200 so providers stop retrying). `401 INVALID_SIGNATURE`, `400 INVALID_PAYLOAD`, `503 WEBHOOK_NOT_CONFIGURED`.

## POST `/api/test/simulate-reply` (demo mode only)

`{ "campaignId": "uuid", "inviteId": "INV-001", "text": "…", "messageId": "<optional — reuse to test duplicates>" }`

Same pipeline as the webhook. Returns `{ status, classification, decision: { action, from, to, explanation }, invitation, simulated: true }`. `409 NOT_DEMO` for live campaigns. Returns `404` when `DEMO_MODE=false`.

## POST `/api/test/fast-forward` (demo mode only)

`{ "campaignId": "uuid", "minutes": 60 }` — moves the campaign's reminder/response deadlines earlier, then runs due work. Returns counts `{ outreach, reminders, noResponse, sent, failed, suppressed }`.

## GET | POST `/api/jobs/tick`

Header `Authorization: Bearer $CRON_SECRET`. Processes due outreach, reminders, no-response decisions and email retries for all running campaigns, and sends completed summaries. Idempotent.

## GET `/api/health`

Configured integrations (booleans only) and database reachability.
