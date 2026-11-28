import assert from 'node:assert/strict';
import fs from 'node:fs';

import { dealStatusLabel, interpretDeals } from '../lib/parse-deals.ts';

const repRow = {
  deal_id: '11111111-1111-4111-8111-111111111111',
  booking_id: 'B-YES',
  show_name: 'Fixture Show',
  show_code: 'YES',
  client_given_name: 'Jamie',
  client_family_name: 'Guest',
  client_email: 'jamie.guest@example.com',
  client_cell: '555-0100',
  sale_price: '1200.00',
  confirmed_status: 'pending',
  appointment_conf_cxl: 'CXL',
  call_center_team: 'Phone West',
  road_teams: 'North Road',
  assignee_ids: 'FIX-ADA',
  assignee_names: null,
};

const ready = interpretDeals([repRow], 'ids');
assert.equal(ready.status, 'ready');
if (ready.status === 'ready') {
  assert.equal(ready.rows[0]?.clientEmail, 'jamie.guest@example.com');
  assert.equal(ready.rows[0]?.assigneeNames, null);
  assert.equal(ready.rows[0]?.appointmentConfCxl, 'CXL');
  assert.equal(ready.rows[0]?.confirmedStatus, 'pending');
  assert.equal(dealStatusLabel(ready.rows[0].confirmedStatus), 'Pending');
}

assert.equal(interpretDeals([{ ...repRow, assignee_names: 'FIX-ADA Ada Lane' }], 'ids').status, 'invalid');
assert.equal(interpretDeals([repRow], 'names').status, 'invalid');
assert.equal(
  interpretDeals([{ ...repRow, assignee_names: 'FIX-ADA Ada Lane' }], 'names').status,
  'ready',
);
assert.equal(interpretDeals([{ ...repRow, confirmed_status: 'paid_in_full' }], 'ids').status, 'ready');
assert.equal(interpretDeals([{ ...repRow, confirmed_status: 'collected' }], 'ids').status, 'invalid');
assert.equal(interpretDeals([{ ...repRow, sale_price: '0.00' }], 'ids').status, 'invalid');
assert.equal(interpretDeals([{ ...repRow, sale_price: '$1,200.00' }], 'ids').status, 'invalid');
assert.equal(interpretDeals([repRow, repRow], 'ids').status, 'invalid');
assert.equal(interpretDeals({ deals: [] }, 'ids').status, 'invalid');

const dealList = fs.readFileSync(new URL('../components/deal-list.tsx', import.meta.url), 'utf8');
assert.equal(dealList.includes('Pressable'), false);
assert.equal(dealList.includes('TextInput'), false);
assert.equal(dealList.includes('apply_tour_import'), false);
assert.equal(dealList.includes('Payment and cancellation changes are not available'), true);
assert.equal(dealList.includes('Appointment CONF/CXL'), true);
assert.equal(dealList.includes('Call center'), true);
assert.equal(dealList.includes('Road team'), true);

for (const screen of ['my-deals.tsx', 'team-deals.tsx', 'all-deals.tsx']) {
  const source = fs.readFileSync(new URL(`../app/(app)/${screen}`, import.meta.url), 'utf8');
  assert.equal(source.includes('RoleScreen'), true);
  assert.equal(source.includes('DealList'), true);
  assert.equal(source.includes('GuardedUnavailable'), false);
}

const manifestFunction = fs.readFileSync(
  new URL('../supabase/functions/manifest-preview/index.ts', import.meta.url),
  'utf8',
);
assert.equal(manifestFunction.includes('apply_tour_import'), false);
assert.equal(manifestFunction.includes('from(\'tours\')'), false);
assert.equal(manifestFunction.includes('from(\'deals\')'), false);

console.log('deal_display_checks_passed');
