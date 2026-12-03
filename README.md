# CrewHub

**Combined project:** the phone app includes Numbers on the same login as scheduling. See [DEMO.md](DEMO.md) for the local checks. Hosted Numbers rows have not been migrated.

Team scheduling, staffing, travel, pay documents, time off and the employee help desk — a replacement for TeamSync
and the old Employee Help Desk site. Runs as a website and as an iPhone/Android app.

**Setting it up:** see [SETUP.md](SETUP.md), then [app/APP-SETUP.md](app/APP-SETUP.md) for the phone app. **Moving the old data over:** see [DATA-TRANSFER.md](DATA-TRANSFER.md).

## What it does

| Page | Who sees it | What it does |
|---|---|---|
| Dashboard | Everyone | Staffing per team for any day (time off and temporary helpers included), time-off conflicts with trips, trips with missing items, upcoming travel |
| Calendar | Everyone | Month view of trips, events (outlined) and approved time off; filter by team; admins/travel managers add events with reminders |
| Travel | Admin, Travel Manager, Team Lead, Rep | Trips list (upcoming / needs info / flights / past). Trip page: status tiles, venue & hotel, who's going, flights, documents |
| Pay | Everyone | Your own paystubs. Team leads see their team's Deals Paid sheets. Admins bulk-upload paystubs (files auto-matched to people by name) |
| Time Off | Everyone | Request, edit or cancel your own; admins approve/deny; private reasons; trip overlaps flagged |
| People | Admin | Add people, roles, teams, staff status; send setup emails; disable or delete accounts |
| Teams | Admin | Create teams, leads, colors, target staffing, members; temporary assignments |
| Activity | Admin | Every change, who made it and when (recorded by the database); filter and export CSV |
| Errors | Admin | Problems people hit, with browser and page details; resolve; copy diagnostic log |
| Help Desk | Everyone | Send IT, pay, complaint, HR and facilities tickets; follow replies. Admins work the queue: status, priority, assign, internal notes. Replaces the old Employee Help Desk site |
| Notifications | Everyone | In-app notifications; optional push notifications to phones/desktops |

Roles: CEO / Administrator, Travel Manager, Team Lead, Rep, Call Center, Support, and Final approver. A team lead can use rep screens. Final approval is a separate role. Support and travel manager first approval is provisional and does not finalize pay.

## How it's built

- `web/` — the website (React + TypeScript, built with Vite). Builds to plain files that can be hosted anywhere.
- `app/` — the phone app (Expo / React Native) for iPhone and Android, on the same database. See app/APP-SETUP.md.
- `supabase/migrations/` — the active database chain, in filename order. Historical Numbers migrations stay under `app/src/numbers/supabase/migrations/` and are not applied here.
- `supabase/functions/` — server functions: `manage-account` (invites, disable, delete; requires `APP_URL` and does not allow every website) and
  `scheduled` (event reminders, push notifications, clean-up; the scheduler authenticates with `CRON_SECRET` because it has no user token).
- `supabase/mapping/` — explicit links between existing people and existing Numbers employee codes. It does not copy hosted rows.
- `tests/` — database permission checks and the local browser checks.

## Security design (fixes for the issues found in TeamSync)

- **Access rules live in the database.** Every table has row-level security; a Rep's browser is never
  sent anyone else's paystub, other teams' trips, or private time-off reasons, no matter what the
  app's screens do. Inactive or disabled people instantly see nothing.
- **No shareable file links.** Pay and trip documents are fetched through the access rules on each
  request and opened from a temporary in-browser copy. There's no permanent URL to forward.
- **Pop-up-safe document opening.** The new tab opens on the tap itself, so phone browsers don't block it.
- **Real page addresses** (`/travel/…`, `/pay`, …) — refresh, Back and bookmarks work.
- **Security headers** (CSP, frame blocking, nosniff, referrer policy, HSTS) set in `_headers` and `.htaccess`.
- **Audit trail written by the database**, so it can't be skipped or fail silently in the browser.
- Admin-only actions (invites, disabling logins) run in a server function that checks the caller is an admin.

## Tested

Phase 4 checks are recorded in [DEMO.md](DEMO.md). The SQL files in `tests/` cover row-level security, help desk, the shared foundation, and Numbers on that foundation. `tests/e2e/walkthrough.py` is an older browser script and was not re-run in this phase.
