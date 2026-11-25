# Tests

**Access rules** (needs a local PostgreSQL 16):
1. Create an empty database, run `rls-stubs.sql` (stand-ins for Supabase's auth/storage schemas),
   then both files in `../supabase/migrations/`, then `rls-tests.sql`.
2. The last lines print every check and the pass/fail totals.

**Browser walkthrough** (`e2e/`): `mock-supabase.js` is a small local stand-in for the Supabase API
that runs every request through the real database access rules. `walkthrough.py` (Playwright) signs in
as each role and clicks through the app. Seed data: `stubs.sql`, then the migrations, then `seed.sql`.
These are for testing only — never deploy the mock.
