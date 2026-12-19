# ⚡ Cloudflare Worker: TIS Schedule Auto Sync, Webhook & Live ICS Feed

This Cloudflare Worker monitors the school Google Sheet every **1 minute** (hash-cached to stay inside free KV write limits) and via `POST /api/webhook/sync`, pushing period creates, updates, and deletions to your **11.1-TN | TIS** and **11.1-XH | TIS** Google Calendars.

---

## 🔒 Keeping Secrets in Environment / Secrets (Never Committed)
All Calendar IDs, webhook URLs, webhook secrets, and service account keys are read from environment variables / Cloudflare Secrets:
- Local CLI sync reads `.env` (gitignored; see `.env.example`).
- Cloudflare Worker reads Worker Secrets via `npx wrangler secret put <NAME>`.
- Google Apps Script reads Project Settings → Script Properties.

---

## 🪝 24/7 Webhook + Cron Setup

### Option A: Cloudflare Worker Cron → Google Apps Script Webhook (No Service Account JSON needed)
1. Open [script.google.com](https://script.google.com) signed in as the calendar owner (`bao.h0146824@gmail.com`).
2. Create a new project and paste [`scripts/google-apps-script/CalendarWebhookSync.gs`](../scripts/google-apps-script/CalendarWebhookSync.gs).
3. In **Project Settings → Script Properties**, add:
   - `TIS_SHEET_ID` = `1H5U71l1QHVPwCBg9c3KPaADG_jjaaRmxfsCNIXpBQJ4`
   - `GCAL_CALENDAR_ID_11_1` = your `11.1-TN | TIS` Calendar ID
   - `GCAL_CALENDAR_ID_11_2` = your `11.1-XH | TIS` Calendar ID
   - `GCAL_WEBHOOK_SECRET` = a random shared secret string
4. Click **Run → `installOneMinuteTrigger`** once in the Apps Script toolbar to automatically install the **1-minute hash-cached trigger** (exits in ~200ms with 0 Calendar calls when unchanged).
   - *(Optional Webhook Mode: Deploy → New deployment → Web app (`Execute as: Me`, `Who has access: Anyone`) and copy the `/exec` URL into `GCAL_WEBHOOK_URL` in `.env` and Cloudflare Secrets.)*

### Option B: Direct Google Calendar API Sync from Cloudflare Worker / GitHub Actions
Set these secrets on the Worker (`cd cloudflare-worker`):
```bash
npx wrangler secret put GCAL_CALENDAR_ID_11_1
npx wrangler secret put GCAL_CALENDAR_ID_11_2
npx wrangler secret put GCAL_WEBHOOK_URL
npx wrangler secret put GCAL_WEBHOOK_SECRET
npx wrangler secret put GOOGLE_SERVICE_ACCOUNT_JSON
```

---

## 📡 API Endpoints
- `POST /api/webhook/sync` — Authenticated webhook trigger (`X-Webhook-Secret` / `Authorization: Bearer <secret>` or `?secret=...`). Immediately checks Google Sheet and pushes updates.
- `GET /api/sync` — Check for sheet hash change (`?force=1` forces sync when secret matches).
- `GET /api/status` — View last sync timestamp, sheet tab, and SHA-256 hash.
- `GET /api/calendar/11.1-tn.ics` & `GET /api/calendar/11.2-xh.ics` — Live dynamic `.ics` feeds.
