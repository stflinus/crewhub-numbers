# Moving data from TeamSync to CrewHub (last step)

Do this **after** CrewHub is fully set up and tested (SETUP.md), on a planned switch-over day.

## What moves, and what doesn't

| Data | Move it? | How |
|---|---|---|
| People (name, email, role, team, status) | Yes | CSV import (below) |
| Teams (name, lead, color) | Yes | Create in the app — only a handful |
| Upcoming trips (with hotel, venue, status) | Yes | CSV import (below), or enter in the app |
| Past trips | Optional | CSV import if you want the history |
| Calendar events (upcoming) | Yes | CSV import, or enter in the app |
| Time off (approved and pending, future dates) | Yes | CSV import |
| Paystubs / Deals Paid (recent) | Yes | Download from TeamSync, bulk upload in CrewHub — files are matched to people by name |
| Activity log, error log, notifications | No | Start fresh; keep a TeamSync export if records are needed |
| Passwords | No | Can't be moved (and shouldn't be). Everyone gets a setup email and picks a new one |

## Where the data comes from

- **Without access to TeamSync's Firebase project** (the current situation): everything above
  is visible to an administrator in TeamSync's own screens — People, Teams, Travel, Calendar,
  Time Off and Pay. It can be copied out page by page into the CSV templates, and pay PDFs
  downloaded with each document's **Download** button. The copying can be done from your
  signed-in browser on switch-over day, read-only.
- **With Firebase access** (once the change is public): a full export of the Firestore database
  and the Storage bucket can be mapped straight into CrewHub with a script — faster and complete.

## Switch-over day

1. Pick a cut-off time and tell people not to make changes in TeamSync after it.
2. Copy the data out of TeamSync. The CSV staging templates are not in this project.
3. Import (below). Create teams first, then people, then trips, events and time off.
4. Bulk-upload pay documents on the **Pay** page (*Upload paystubs* — select all PDFs at once,
   check the person each file was matched to, upload).
5. On **People**, send setup emails (each person's *Manage → Send setup email*).
6. Spot-check: a few people, the next two weeks of trips, the calendar, pending time off.
7. Announce the new address. Keep TeamSync read-only for a couple of weeks, then retire it.

## CSV import

The staging scripts named below are not in this project. `supabase/import/` is absent, so these steps cannot be run from this tree. This document does not migrate hosted Numbers rows. Numbers links stay in `supabase/mapping/link-existing-records.sql`, and that file does not copy deal history.

1. **Teams first:** create each team in the app (**Teams → Create team**). Team names in the
   CSVs must match exactly.
2. In Supabase: **SQL Editor** → run `supabase/import/1-create-staging-tables.sql`.
3. **Table Editor** → open each `import_...` table → **Insert → Import data from CSV** → choose
   the matching filled-in CSV from `supabase/import/templates/`.
4. **SQL Editor** → run `supabase/import/2-move-into-crewhub.sql`. It reports how many rows
   moved and lists anything it couldn't match (for example a misspelled team name).
5. Fix any problems in the CSV, re-import that table, run step 4 again (it skips duplicates).
6. When done, run `supabase/import/3-drop-staging-tables.sql`.

Role values in the CSV: `admin`, `travel_manager`, `team_lead`, `rep`, `call_center`.
Dates: `YYYY-MM-DD`. Times: `YYYY-MM-DD HH:MM` (Central time).
