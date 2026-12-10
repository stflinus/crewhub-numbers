import assert from 'node:assert/strict';
import fs from 'node:fs';

import {
  allows,
  allowsFirstApproval,
  canAccess,
  dealAssigneeView,
  directoryView,
  firstApprovalIsProvisional,
  noteAuthorView,
  visibleNavigation,
} from '../lib/access.ts';
import { isMissingFoundationRpc } from '../../lib/permissions.ts';
import type { EmployeeRole } from '../lib/parse-current-employee.ts';
import {
  clearedDealFilters,
  dealFilterChoices,
  filtersAreClear,
  matchingDeals,
} from '../lib/filter-deals.ts';
import { interpretDealNotes, interpretNoteDeals } from '../lib/parse-deal-notes.ts';
import { dealStatusLabel, interpretDealStatus, interpretDeals, type DealRow } from '../lib/parse-deals.ts';
import { interpretCommissionReview, interpretPotentialCommission } from '../lib/parse-commission.ts';
import { potentialWeekGroups } from '../lib/potential-weeks.ts';
import { buildPayRecords, namePotentialTotals, writtenManifestDeals } from '../lib/pay-record-preview.ts';
import { interpretManifestPotential } from '../lib/parse-manifest-potential.ts';
import {
  correctionApprovalLabel,
  equalSaleShares,
  formatSalePriceCents,
  formatUsdCents,
  salePriceInputCents,
  splitPercentLabel,
  validateDealCorrectionDraft,
  type DealCorrectionDraft,
} from '../lib/deal-corrections.ts';
import { addRep, draftFromDeal, reasonChoices, removeRep, replaceRep } from '../lib/deal-correction-form.ts';
import { applyOfficeCorrectionsToSnapshot, type SavedReportSnapshot } from '../lib/report-snapshot.ts';

const fixtureShowId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const otherShowId = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const flShowId = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
const txShowId = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd';
const phoneShowId = 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee';

const repRow = {
  deal_id: '11111111-1111-4111-8111-111111111111',
  booking_id: 'B-YES',
  show_id: fixtureShowId,
  show_name: 'Fixture Show',
  show_code: 'YES',
  client_given_name: 'Jamie',
  client_family_name: 'Guest',
  client_email: 'jamie.guest@example.com',
  client_cell: '555-0100',
  sale_price: '1200.00',
  confirmed_status: 'canceled',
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
  assert.equal(ready.rows[0]?.confirmedStatus, 'canceled');
  assert.equal(ready.rows[0]?.showId, fixtureShowId);
  assert.equal(dealStatusLabel(ready.rows[0].confirmedStatus), 'Canceled');
}
assert.equal(interpretDeals([{ ...repRow, show_id: null }], 'ids').status, 'invalid');
assert.equal(interpretDeals([{ ...repRow, show_id: 'not-a-uuid' }], 'ids').status, 'invalid');
assert.equal(interpretDeals([{ ...repRow, show_id: '' }], 'ids').status, 'invalid');

// Realistic my_deals RPC row shape (snake_case, basic columns, stable show_id).
const myDealsRpcRow = {
  deal_id: '11111111-1111-4111-8111-111111111111',
  booking_id: 'B-OWN',
  show_id: fixtureShowId,
  show_name: 'Fixture Show',
  show_code: 'YES',
  client_given_name: 'Jamie',
  client_family_name: 'Guest',
  client_email: 'jamie.guest@example.com',
  client_cell: '555-0100',
  sale_price: '1200.00',
  confirmed_status: 'canceled',
  appointment_conf_cxl: 'CXL',
  call_center_team: 'Phone West',
  road_teams: 'North Road',
  assignee_ids: 'FIX-ADA',
  assignee_names: null,
};
const myDealsPayload = interpretDeals([myDealsRpcRow], 'ids');
assert.equal(myDealsPayload.status, 'ready');
if (myDealsPayload.status === 'ready') {
  assert.equal(myDealsPayload.rows[0]?.showId, fixtureShowId);
  assert.equal(myDealsPayload.rows[0]?.bookingId, 'B-OWN');
  assert.equal(myDealsPayload.rows[0]?.location, null);
  assert.equal(myDealsPayload.rows[0]?.roadTeamList, null);
}
assert.equal(
  interpretDeals([{ ...myDealsRpcRow, show_id: undefined }], 'ids').status,
  'invalid',
);

assert.equal(interpretDeals([{ ...repRow, assignee_names: 'FIX-ADA Ada Lane' }], 'ids').status, 'invalid');
assert.equal(interpretDeals([repRow], 'names').status, 'invalid');
assert.equal(
  interpretDeals([{ ...repRow, assignee_names: 'FIX-ADA Ada Lane' }], 'names').status,
  'ready',
);
assert.equal(interpretDeals([{ ...repRow, confirmed_status: 'paid_in_full' }], 'ids').status, 'ready');
assert.equal(interpretDeals([{ ...repRow, booking_id: '' }], 'ids').status, 'ready');
assert.equal(interpretDeals([{ ...repRow, booking_id: null }], 'ids').status, 'invalid');
assert.equal(
  interpretDealStatus(
    [{ deal_id: repRow.deal_id, confirmed_status: 'paid_in_full' }],
    repRow.deal_id,
    'paid_in_full',
  ),
  'paid_in_full',
);
assert.equal(
  interpretDealStatus(
    [{ deal_id: repRow.deal_id, confirmed_status: 'canceled', approver: 'FIX-ADMIN' }],
    repRow.deal_id,
    'canceled',
  ),
  null,
);
assert.equal(
  interpretDealStatus(
    [{ deal_id: repRow.deal_id, confirmed_status: 'canceled', client_email: 'jamie.guest@example.com' }],
    repRow.deal_id,
    'canceled',
  ),
  null,
);
assert.equal(
  interpretDealStatus([{ deal_id: repRow.deal_id, confirmed_status: 'collected' }], repRow.deal_id, 'canceled'),
  null,
);
assert.equal(interpretDeals([{ ...repRow, confirmed_status: 'collected' }], 'ids').status, 'invalid');
assert.equal(interpretDeals([{ ...repRow, sale_price: '0.00' }], 'ids').status, 'invalid');
assert.equal(interpretDeals([{ ...repRow, sale_price: '$1,200.00' }], 'ids').status, 'invalid');
assert.equal(interpretDeals([repRow, repRow], 'ids').status, 'invalid');
assert.equal(interpretDeals({ deals: [] }, 'ids').status, 'invalid');

const fullRow = {
  ...repRow,
  location_text: 'Lobby',
  appointment_time: 'Wednesday 3PM',
  resort_name: 'Lake Resort',
  caller_name: 'Pat Caller',
  booking_date: '2026-11-01',
  source_notes: 'Ask for Jamie',
  road_team_list: [],
  assignee_list: [{ employee_id: 'FIX-ADA' }],
  pop_nq_reason: '',
  manifest_show_code: 'YES',
  manifest_pop_nq_reason: '',
  manifest_sale_price: '1200.00',
  correction_status: null,
  correction_change_reason: null,
};
const supportDeals = interpretDeals([fullRow], 'ids', 'full');
assert.equal(supportDeals.status, 'ready');
if (supportDeals.status === 'ready') {
  assert.equal(supportDeals.rows[0]?.clientEmail, 'jamie.guest@example.com');
  assert.equal(supportDeals.rows[0]?.clientCell, '555-0100');
  assert.equal(supportDeals.rows[0]?.location, 'Lobby');
  assert.equal(supportDeals.rows[0]?.callerName, 'Pat Caller');
  assert.equal(supportDeals.rows[0]?.sourceNotes, 'Ask for Jamie');
  assert.equal(supportDeals.rows[0]?.assigneeNames, null);
  assert.deepEqual(supportDeals.rows[0]?.roadTeamList, []);
  assert.equal(supportDeals.rows[0]?.roadTeams, 'North Road');
}
assert.equal(interpretDeals([fullRow], 'names', 'full').status, 'invalid');
assert.equal(
  interpretDeals(
    [
      {
        ...fullRow,
        assignee_names: 'FIX-ADA Ada Lane',
        assignee_list: [{ employee_id: 'FIX-ADA', source_name: 'Ada Lane' }],
      },
    ],
    'names',
    'full',
  ).status,
  'ready',
);
assert.equal(interpretDeals([fullRow], 'ids').status, 'invalid');
assert.equal(interpretDeals([repRow], 'ids', 'full').status, 'invalid');
assert.equal(interpretDeals([{ ...fullRow, resort_name: 4 }], 'ids', 'full').status, 'invalid');
assert.equal(interpretDeals([{ ...repRow, road_team_list: [] }], 'ids').status, 'invalid');
assert.equal(
  interpretDeals([{ ...fullRow, road_team_list: [{ team_id: 'not-an-id', team_name: 'North Road' }] }], 'ids', 'full')
    .status,
  'invalid',
);
const northTeam = {
  team_id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
  team_name: 'North Road',
};
const southTeam = {
  team_id: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
  team_name: 'South Road',
};
const namedTeams = interpretDeals([{ ...fullRow, road_team_list: [northTeam, southTeam] }], 'ids', 'full');
assert.equal(namedTeams.status, 'ready');
if (namedTeams.status === 'ready') {
  assert.deepEqual(namedTeams.rows[0]?.roadTeamList, [
    { teamId: northTeam.team_id, teamName: 'North Road' },
    { teamId: southTeam.team_id, teamName: 'South Road' },
  ]);
}
assert.equal(
  interpretDeals(
    [{ ...fullRow, road_team_list: [{ ...northTeam, given_name: 'Ada Lane' }] }],
    'ids',
    'full',
  ).status,
  'invalid',
);
assert.equal(
  interpretDeals([{ ...fullRow, road_team_list: [northTeam, northTeam] }], 'ids', 'full').status,
  'invalid',
);

function returnedDeal(
  dealId: string,
  showId: string,
  showName: string,
  bookingId: string,
  assigneeIds: string,
  assigneeNames: string | null,
  assigneeList: { employee_id: string; source_name?: string }[],
) {
  return {
    deal_id: dealId,
    booking_id: bookingId,
    show_id: showId,
    show_name: showName,
    show_code: 'YES',
    client_given_name: '',
    client_family_name: '',
    client_email: '',
    client_cell: '',
    sale_price: '6400.00',
    confirmed_status: 'canceled',
    appointment_conf_cxl: '',
    call_center_team: '',
    road_teams: '',
    assignee_ids: assigneeIds,
    assignee_names: assigneeNames,
    location_text: '',
    appointment_time: '',
    resort_name: '',
    caller_name: '',
    booking_date: '',
    source_notes: '',
    road_team_list: [],
    assignee_list: assigneeList,
    pop_nq_reason: '',
    manifest_show_code: 'YES',
    manifest_pop_nq_reason: '',
    manifest_sale_price: '6400.00',
    correction_status: null,
    correction_change_reason: null,
  };
}

const shaneRoger = [
  { employee_id: '', source_name: 'Shane' },
  { employee_id: '', source_name: 'Roger' },
];
const returnedDeals = [
  ...Array.from({ length: 14 }, (_, index) =>
    returnedDeal(
      `11111111-1111-4111-8111-${String(index + 1).padStart(12, '0')}`,
      flShowId,
      'FL 11/18-11/19',
      `FL-${index + 1}`,
      '',
      'Shane, Roger',
      shaneRoger,
    ),
  ),
  ...Array.from({ length: 3 }, (_, index) =>
    returnedDeal(
      `22222222-2222-4222-8222-${String(index + 1).padStart(12, '0')}`,
      txShowId,
      'TX 11/11-11/12',
      `TX-${index + 1}`,
      '',
      'Taylor',
      [{ employee_id: '', source_name: 'Taylor' }],
    ),
  ),
  returnedDeal(
    '33333333-3333-4333-8333-333333333331',
    phoneShowId,
    'Phone Test Show',
    'PHONE-VISIBLE',
    'TEST-REP',
    'TEST-REP Phone Test',
    [{ employee_id: 'TEST-REP', source_name: 'Phone Test Rep' }],
  ),
  returnedDeal(
    '33333333-3333-4333-8333-333333333332',
    phoneShowId,
    'Phone Test Show',
    'PHONE-HIDDEN',
    'PHONE-HIDDEN',
    'PHONE-HIDDEN Hidden Sample',
    [{ employee_id: 'PHONE-HIDDEN', source_name: 'Phone Hidden Sample' }],
  ),
];
const adminReturned = interpretDeals(returnedDeals, 'names', 'full');
assert.equal(adminReturned.status, 'ready');
if (adminReturned.status === 'ready') {
  assert.equal(adminReturned.rows.length, 19);
  assert.equal(adminReturned.rows.filter((row) => row.showName === 'FL 11/18-11/19').length, 14);
  assert.equal(adminReturned.rows.filter((row) => row.showName === 'TX 11/11-11/12').length, 3);
  assert.equal(adminReturned.rows.filter((row) => row.showName === 'Phone Test Show').length, 2);
  assert.equal(adminReturned.rows[0]?.assigneeIds, '');
  assert.equal(adminReturned.rows[0]?.assigneeNames, 'Shane, Roger');
  assert.deepEqual(adminReturned.rows[0]?.assignees, [
    { employeeId: '', sourceName: 'Shane' },
    { employeeId: '', sourceName: 'Roger' },
  ]);
  assert.deepEqual(adminReturned.rows[0]?.roadTeamList, []);
  assert.equal(adminReturned.rows[0]?.roadTeams, '');
  const adminChoices = dealFilterChoices(adminReturned.rows);
  assert.equal(adminChoices.shows.includes('FL 11/18-11/19'), true);
  assert.equal(adminChoices.shows.includes('TX 11/11-11/12'), true);
  assert.deepEqual(
    adminChoices.reps.map((rep) => rep.value),
    ['Phone Hidden Sample', 'Phone Test Rep', 'Roger', 'Shane', 'Taylor'],
  );
  assert.equal(
    matchingDeals(adminReturned.rows, { ...clearedDealFilters, rep: { kind: 'value', value: 'Shane' } }).length,
    14,
  );
  assert.equal(
    matchingDeals(adminReturned.rows, { ...clearedDealFilters, rep: { kind: 'value', value: 'Roger' } }).length,
    14,
  );
  assert.deepEqual(
    matchingDeals(adminReturned.rows, {
      show: { kind: 'value', value: 'TX 11/11-11/12' },
      roadTeamId: { kind: 'all' },
      rep: { kind: 'value', value: 'Shane' },
    }),
    [],
  );
}
const supportPayload = returnedDeals.map((row) => ({
  ...row,
  assignee_names: null,
  assignee_list: row.assignee_list
    .filter((rep) => rep.employee_id !== '')
    .map((rep) => ({ employee_id: rep.employee_id })),
}));
const supportReturned = interpretDeals(supportPayload, 'ids', 'full');
assert.equal(supportReturned.status, 'ready');
if (supportReturned.status === 'ready') {
  assert.equal(supportReturned.rows[0]?.assigneeIds, '');
  assert.equal(supportReturned.rows[0]?.assigneeNames, null);
  assert.deepEqual(supportReturned.rows[0]?.assignees, []);
  assert.deepEqual(supportReturned.rows[0]?.roadTeamList, []);
  const supportChoices = dealFilterChoices(supportReturned.rows);
  assert.equal(supportChoices.shows.includes('FL 11/18-11/19'), true);
  assert.equal(supportChoices.shows.includes('TX 11/11-11/12'), true);
  assert.deepEqual(
    supportChoices.reps.map((rep) => rep.value),
    ['PHONE-HIDDEN', 'TEST-REP'],
  );
  assert.equal(JSON.stringify(supportChoices).includes('Shane'), false);
  assert.equal(JSON.stringify(supportChoices).includes('Roger'), false);
  assert.equal(JSON.stringify(supportChoices).includes('sourceName'), false);
}
assert.equal(interpretDeals(returnedDeals, 'ids', 'full').status, 'invalid');
assert.equal(
  interpretDeals([{ ...returnedDeals[0], assignee_names: null }], 'names', 'full').status,
  'invalid',
);
assert.equal(
  interpretDeals([{ ...returnedDeals[0], assignee_names: '' }], 'names', 'full').status,
  'invalid',
);
assert.equal(
  interpretDeals(
    [{ ...returnedDeals[0], assignee_names: '', assignee_ids: '', assignee_list: [] }],
    'names',
    'full',
  ).status,
  'ready',
);
assert.equal(
  interpretDeals(returnedDeals.map((row) => ({ ...row, assignee_names: null })), 'ids').status,
  'invalid',
);
assert.equal(interpretDeals([{ ...repRow, assignee_ids: '' }], 'ids').status, 'invalid');
assert.equal(interpretDeals([{ ...returnedDeals[0], assignee_ids: null }], 'names', 'full').status, 'invalid');

function sampleDeal(dealId: string, overrides: Partial<DealRow>): DealRow {
  return {
    dealId,
    bookingId: dealId,
    showId: fixtureShowId,
    showName: 'Fixture Show',
    showCode: 'YES',
    clientGivenName: 'Jamie',
    clientFamilyName: 'Guest',
    clientEmail: 'jamie.guest@example.com',
    clientCell: '555-0100',
    salePrice: '1200.00',
    confirmedStatus: 'canceled',
    appointmentConfCxl: '',
    callCenterTeam: 'Phone West',
    roadTeams: 'North Road, South Road',
    roadTeamList: [],
    assignees: [],
    assigneeIds: 'FIX-ADA',
    assigneeNames: 'FIX-ADA Ada Lane',
    location: 'Lobby',
    appointmentTime: '',
    resortName: '',
    callerName: '',
    bookingDate: '',
    sourceNotes: '',
    popNqReason: '',
    manifestShowCode: 'YES',
    manifestPopNqReason: '',
    manifestSalePrice: '1200.00',
    correctionStatus: null,
    correctionChangeReason: null,
    ...overrides,
  };
}

const northId = northTeam.team_id;
const southId = southTeam.team_id;
const filterRows = [
  sampleDeal('11111111-1111-4111-8111-111111111111', {
    showId: fixtureShowId,
    showName: 'Fixture Show',
    callCenterTeam: 'Phone West',
    roadTeamList: [{ teamId: northId, teamName: 'North Road' }],
  }),
  sampleDeal('22222222-2222-4222-8222-222222222222', {
    showId: otherShowId,
    showName: 'Other Show',
    callCenterTeam: '',
    roadTeams: 'North Road, South Road',
    roadTeamList: [
      { teamId: northId, teamName: 'North Road' },
      { teamId: southId, teamName: 'South Road' },
    ],
  }),
  sampleDeal('33333333-3333-4333-8333-333333333333', {
    showId: fixtureShowId,
    showName: 'Fixture Show',
    callCenterTeam: 'Phone East',
    roadTeams: '',
    roadTeamList: [],
  }),
];
assert.deepEqual(
  matchingDeals(filterRows, clearedDealFilters).map((deal) => deal.dealId),
  filterRows.map((deal) => deal.dealId),
);
assert.equal(filtersAreClear(clearedDealFilters), true);
assert.deepEqual(
  matchingDeals(filterRows, { ...clearedDealFilters, show: { kind: 'value', value: 'Other Show' } }).map(
    (deal) => deal.dealId,
  ),
  ['22222222-2222-4222-8222-222222222222'],
);
assert.deepEqual(
  matchingDeals(filterRows, {
    ...clearedDealFilters,
    roadTeamId: { kind: 'value', value: northId },
  }).map((deal) => deal.dealId),
  ['11111111-1111-4111-8111-111111111111', '22222222-2222-4222-8222-222222222222'],
);
assert.deepEqual(
  matchingDeals(filterRows, {
    ...clearedDealFilters,
    roadTeamId: { kind: 'value', value: southId },
  }).map((deal) => deal.dealId),
  ['22222222-2222-4222-8222-222222222222'],
);
assert.deepEqual(
  matchingDeals(filterRows, { ...clearedDealFilters, roadTeamId: { kind: 'blank' } }).map(
    (deal) => deal.dealId,
  ),
  ['33333333-3333-4333-8333-333333333333'],
);
assert.deepEqual(
  matchingDeals(filterRows, {
    ...clearedDealFilters,
    show: { kind: 'value', value: 'Fixture Show' },
    roadTeamId: { kind: 'value', value: northId },
  }).map((deal) => deal.dealId),
  ['11111111-1111-4111-8111-111111111111'],
);
assert.deepEqual(
  matchingDeals(filterRows, {
    ...clearedDealFilters,
    show: { kind: 'value', value: 'Other Show' },
    roadTeamId: { kind: 'blank' },
  }),
  [],
);
const choices = dealFilterChoices(filterRows);
assert.deepEqual(choices.shows, ['Fixture Show', 'Other Show']);
assert.deepEqual(choices.roadTeams, [
  { teamId: northId, teamName: 'North Road' },
  { teamId: southId, teamName: 'South Road' },
]);
assert.equal(choices.blankRoadTeam, true);
assert.equal(JSON.stringify(choices).includes('Phone West'), false);
assert.equal(JSON.stringify(choices).includes('Ada Lane'), false);
const labeledOnly = sampleDeal('44444444-4444-4444-8444-444444444444', {
  showId: flShowId,
  showName: 'FL 11/18-11/19',
  assigneeNames: 'Shane, Roger',
  assignees: [],
});
assert.deepEqual(dealFilterChoices([labeledOnly]).reps, []);
const sharedRows = [
  sampleDeal('55555555-5555-4555-8555-555555555551', {
    showId: flShowId,
    showName: 'FL 11/18-11/19',
    roadTeamList: [{ teamId: northId, teamName: 'North Road' }],
    assignees: [
      { employeeId: '', sourceName: 'Shane' },
      { employeeId: '', sourceName: 'Roger' },
    ],
  }),
  sampleDeal('55555555-5555-4555-8555-555555555552', {
    showId: txShowId,
    showName: 'TX 11/11-11/12',
    assignees: [{ employeeId: '', sourceName: 'Taylor' }],
  }),
];
assert.deepEqual(
  matchingDeals(sharedRows, {
    show: { kind: 'value', value: 'FL 11/18-11/19' },
    roadTeamId: { kind: 'value', value: northId },
    rep: { kind: 'value', value: 'Roger' },
  }).map((deal) => deal.dealId),
  ['55555555-5555-4555-8555-555555555551'],
);
assert.deepEqual(
  matchingDeals(sharedRows, {
    show: { kind: 'value', value: 'FL 11/18-11/19' },
    roadTeamId: { kind: 'all' },
    rep: { kind: 'value', value: 'Taylor' },
  }),
  [],
);
const cleanedRows = [
  sampleDeal('66666666-6666-4666-8666-666666666661', {
    assignees: [
      { employeeId: '', sourceName: ' shane ' },
      { employeeId: '', sourceName: 'SHANE' },
    ],
  }),
  sampleDeal('66666666-6666-4666-8666-666666666662', {
    assignees: [{ employeeId: '', sourceName: 'Taylor W' }],
  }),
  sampleDeal('66666666-6666-4666-8666-666666666663', {
    assignees: [{ employeeId: '', sourceName: 'says he was lied to' }],
  }),
  sampleDeal('66666666-6666-4666-8666-666666666664', {
    assignees: [{ employeeId: '', sourceName: 'Taylor' }],
  }),
];
const cleanedChoices = dealFilterChoices(cleanedRows);
assert.deepEqual(
  cleanedChoices.reps.map((rep) => rep.label),
  ['Shane', 'Taylor', 'Taylor W'],
);
assert.equal(
  matchingDeals(cleanedRows, { ...clearedDealFilters, rep: { kind: 'value', value: 'Shane' } }).length,
  1,
);
assert.equal(
  matchingDeals(cleanedRows, { ...clearedDealFilters, rep: { kind: 'value', value: 'Taylor' } }).length,
  1,
);
assert.equal(
  matchingDeals(cleanedRows, { ...clearedDealFilters, rep: { kind: 'value', value: 'Taylor W' } }).length,
  1,
);
assert.equal(JSON.stringify(cleanedChoices).includes('lied'), false);
assert.equal(JSON.stringify(choices).includes('jamie.guest@example.com'), false);

const noteRow = {
  note_id: '22222222-2222-4222-8222-222222222222',
  deal_id: '11111111-1111-4111-8111-111111111111',
  note_text: 'Brought the file',
  created_at: '2026-11-28T18:00:00.000Z',
  author_employee_id: 'FIX-ADA',
  author_name: null,
};
assert.equal(interpretDealNotes([noteRow], 'ids').status, 'ready');
assert.equal(interpretDealNotes([{ ...noteRow, author_name: 'FIX-ADA Ada Lane' }], 'ids').status, 'invalid');
assert.equal(interpretDealNotes([noteRow], 'names').status, 'invalid');
assert.equal(
  interpretDealNotes([{ ...noteRow, author_name: 'FIX-ADA Ada Lane' }], 'names').status,
  'ready',
);
assert.equal(interpretDealNotes([{ ...noteRow, client_email: 'jamie.guest@example.com' }], 'ids').status, 'invalid');
assert.equal(interpretDealNotes([{ ...noteRow, created_at: 'yesterday' }], 'ids').status, 'invalid');
assert.equal(
  interpretNoteDeals([
    {
      deal_id: '11111111-1111-4111-8111-111111111111',
      booking_id: 'B-YES',
      show_name: 'Fixture Show',
      confirmed_status: 'canceled',
    },
  ]).status,
  'ready',
);
assert.equal(
  interpretNoteDeals([
    {
      deal_id: '11111111-1111-4111-8111-111111111111',
      booking_id: 'B-YES',
      show_name: 'Fixture Show',
      confirmed_status: 'canceled',
      client_email: 'jamie.guest@example.com',
    },
  ]).status,
  'invalid',
);

assert.equal(canAccess(['support'], 'all-deals'), true);
assert.equal(canAccess(['support'], 'deal-notes'), false);
assert.equal(canAccess(['admin'], 'deal-notes'), false);
assert.equal(canAccess(['rep'], 'deal-notes'), false);
assert.equal(canAccess(['team_lead'], 'deal-notes'), false);
assert.equal(canAccess(['final_approver'], 'deal-notes'), false);
assert.equal(canAccess(['support', 'admin'], 'deal-notes'), false);
assert.equal(canAccess(['admin'], 'all-deals'), true);
assert.equal(canAccess(['support', 'admin'], 'all-deals'), true);
assert.equal(canAccess(['support', 'rep'], 'all-deals'), true);
assert.equal(canAccess(['admin', 'final_approver'], 'all-deals'), true);
assert.equal(canAccess(['final_approver', 'rep'], 'all-deals'), false);
assert.equal(canAccess(['rep'], 'all-deals'), false);
assert.equal(canAccess(['team_lead'], 'all-deals'), false);
assert.equal(canAccess(['final_approver'], 'all-deals'), false);
assert.equal(canAccess(['support'], 'employees'), false);
assert.equal(canAccess(['support'], 'reports'), true);
assert.equal(canAccess(['rep'], 'employees'), true);
assert.equal(canAccess(['final_approver'], 'all-deals'), false);
assert.equal(canAccess(['final_approver'], 'reports'), false);
assert.equal(canAccess(['final_approver'], 'employees'), false);
assert.equal(canAccess(['admin'], 'reports'), true);
assert.equal(canAccess(['admin'], 'profit-loss'), true);
assert.equal(canAccess(['rep'], 'profit-loss'), false);
assert.equal(canAccess(['team_lead'], 'profit-loss'), false);
assert.equal(canAccess(['support'], 'profit-loss'), false);
assert.equal(canAccess(['final_approver'], 'profit-loss'), false);

function menuTitles(roles: EmployeeRole[]): string[] {
  return visibleNavigation(roles).map((item) => item.title);
}

assert.deepEqual(menuTitles(['rep']), ['My deals', 'Reports', 'Pay', 'Expenses', 'Employees']);
assert.deepEqual(menuTitles(['team_lead']), ['My deals', 'Team deals', 'Reports', 'Pay', 'Expenses', 'Employees']);
assert.deepEqual(menuTitles(['support']), ['All deals', 'Bookings', 'Reports', 'Pay', 'Expenses']);
assert.deepEqual(menuTitles(['admin']), [
  'All deals',
  'Bookings',
  'Reports',
  'P&L',
  'Pay',
  'Expenses',
  'Employees',
]);
assert.deepEqual(menuTitles(['final_approver']), ['Pay', 'Expenses']);
assert.deepEqual(menuTitles(['admin', 'final_approver']), [
  'All deals',
  'Bookings',
  'Reports',
  'P&L',
  'Pay',
  'Expenses',
  'Employees',
]);
assert.equal(menuTitles(['rep']).includes('P&L'), false);
assert.equal(menuTitles(['team_lead']).includes('P&L'), false);
assert.equal(menuTitles(['support']).includes('P&L'), false);
assert.equal(menuTitles(['final_approver']).includes('P&L'), false);
for (const roles of [
  ['rep'],
  ['team_lead'],
  ['support'],
  ['admin'],
  ['final_approver'],
  ['admin', 'final_approver'],
] as const) {
  const titles = menuTitles([...roles]);
  assert.equal(titles.includes('All teams'), false);
  assert.equal(titles.includes('Manifest preview'), false);
  assert.equal(titles.includes('Pay records'), false);
  assert.equal(titles.includes('All expenses'), false);
  assert.equal(titles.includes('First approval'), false);
  assert.equal(titles.includes('Final approval'), false);
  assert.equal(titles.filter((title) => title === 'Pay').length, 1);
  assert.equal(titles.filter((title) => title === 'Expenses').length, 1);
}
assert.equal(dealAssigneeView(['support'], 'all-deals'), 'ids');
assert.equal(dealAssigneeView(['admin'], 'all-deals'), 'names');
assert.equal(dealAssigneeView(['support', 'admin'], 'all-deals'), 'names');
assert.equal(dealAssigneeView(['admin', 'rep'], 'my-deals'), 'ids');
assert.equal(noteAuthorView(['admin']), 'names');
assert.equal(noteAuthorView(['support']), 'ids');
assert.equal(noteAuthorView(['admin', 'rep']), 'names');
assert.equal(directoryView(['rep']), 'ids');
assert.equal(directoryView(['team_lead']), 'ids');
assert.equal(directoryView(['admin']), 'names');
assert.equal(directoryView(['support']), null);
assert.equal(directoryView(['final_approver']), null);
assert.equal(allows(['team_lead'], 'deals.own'), true);
assert.equal(allows(['team_lead'], 'directory.legal_names'), false);
assert.equal(allows(['team_lead'], 'commission.final_approve'), false);
assert.equal(allows(['admin'], 'commission.first_approve'), true);
assert.equal(allows(['admin'], 'commission.final_approve'), false);
assert.equal(allows(['admin', 'rep'], 'commission.final_approve'), false);
assert.equal(allowsFirstApproval(['support']), true);
assert.equal(firstApprovalIsProvisional(['support']), true);
assert.equal(allowsFirstApproval(['travel_manager']), true);
assert.equal(firstApprovalIsProvisional(['travel_manager']), true);
assert.equal(firstApprovalIsProvisional(['admin']), false);
assert.equal(allows(['support'], 'people.manage'), false);
assert.equal(allows(['final_approver'], 'commission.final_approve'), true);
assert.equal(allows(['final_approver'], 'commission.first_approve'), false);
assert.equal(allows(['rep', 'final_approver'], 'deals.own'), true);
assert.equal(allows(['rep', 'final_approver'], 'deals.all'), false);
assert.equal(canAccess(['team_lead'], 'my-deals'), true);
assert.equal(canAccess(['team_lead'], 'employees'), true);
assert.equal(canAccess(['support'], 'my-deals'), false);
assert.equal(isMissingFoundationRpc({ code: 'PGRST202', message: 'Could not find the function in the schema cache' }), true);
assert.equal(isMissingFoundationRpc({ code: '42883', message: 'undefined_function' }), true);
assert.equal(isMissingFoundationRpc({ code: '42501', message: 'permission denied for function my_profile' }), false);
assert.equal(isMissingFoundationRpc({ message: 'Failed to fetch' }), false);
assert.equal(isMissingFoundationRpc({ code: '42501', message: 'Could not find the function in the schema cache' }), false);

const dealList = fs.readFileSync(new URL('../components/deal-list.tsx', import.meta.url), 'utf8');
assert.equal(dealList.includes('Import written deals'), true);
assert.equal(dealList.includes('import-written-deals'), false);
assert.equal(dealList.includes('TextInput'), true);
assert.equal(dealList.includes('Booking, client, or rep'), true);
assert.equal(dealList.includes('Office status'), true);
assert.equal(dealList.includes('apply_tour_import'), false);
assert.equal(dealList.includes('DealNotes'), true);
assert.equal(dealList.includes('DealStatusControl'), true);
assert.equal(dealList.includes("source === 'all-deals'"), true);
assert.equal(dealList.includes('does not need approval'), false);
assert.equal(dealList.includes('Only support and admin can change a deal'), false);
assert.equal(dealList.includes('Payment and cancellation changes are not available'), false);
assert.equal(dealList.includes('Location'), true);
assert.equal(dealList.includes('Appointment time'), true);
assert.equal(dealList.includes('Resort'), true);
assert.equal(dealList.includes('Caller'), true);
assert.equal(dealList.includes('Booking date'), true);
assert.equal(dealList.includes('Source notes'), true);
assert.equal(dealList.includes('dealAssigneeView'), true);
assert.equal(dealList.includes('Appointment CONF/CXL'), true);
assert.equal(dealList.includes('Call center'), false);
assert.equal(dealList.includes('Road team'), true);
assert.equal(dealList.includes('DealFiltersBar'), true);
assert.equal(dealList.includes('No deals match these filters.'), true);
assert.equal(dealList.includes("display: 'none'"), true);
assert.equal(dealList.includes('matchingDeals'), true);

for (const screen of ['my-deals.tsx', 'team-deals.tsx', 'all-deals.tsx']) {
  const source = fs.readFileSync(new URL(`../app/(app)/${screen}`, import.meta.url), 'utf8');
  assert.equal(source.includes('RoleScreen'), true);
  assert.equal(source.includes('DealList'), true);
  assert.equal(source.includes('DealFiltersBar'), false);
  assert.equal(source.includes('GuardedUnavailable'), false);
}

const manifestFunction = fs.readFileSync(
  new URL('../supabase/functions/manifest-preview/index.ts', import.meta.url),
  'utf8',
);
assert.equal(manifestFunction.includes('apply_tour_import'), false);
assert.equal(manifestFunction.includes('from(\'tours\')'), false);
assert.equal(manifestFunction.includes('from(\'deals\')'), false);

const noteUi = fs.readFileSync(new URL('../components/deal-notes.tsx', import.meta.url), 'utf8');
const noteLoad = fs.readFileSync(new URL('../lib/load-deal-notes.ts', import.meta.url), 'utf8');
const noteBoard = fs.readFileSync(new URL('../components/deal-note-board.tsx', import.meta.url), 'utf8');
assert.equal(noteUi.includes('collapsable={false}'), true);
assert.equal(noteUi.includes('height: 88'), true);
assert.equal(noteUi.includes('Add note'), true);
assert.equal(dealList.includes('removeClippedSubviews={false}'), true);
assert.equal(dealList.includes('flex: 1'), true);
assert.equal(noteUi.includes('Delete'), false);
assert.equal(noteUi.includes('Edit'), false);
assert.equal(noteLoad.includes("rpc('add_deal_note'"), true);
assert.equal(noteLoad.includes('author_employee_id'), false);
assert.equal(noteLoad.includes('created_at:'), false);
assert.equal(noteBoard.includes('client_email'), false);
assert.equal(noteBoard.includes('Client contact details are not shown'), true);
assert.equal(noteBoard.includes('Email'), false);
assert.equal(noteBoard.includes('Cell'), false);

const directory = fs.readFileSync(new URL('../components/employee-directory.tsx', import.meta.url), 'utf8');
assert.equal(directory.includes('Search employees'), true);
const manifestScreen = fs.readFileSync(
  new URL('../app/(app)/manifest-preview.tsx', import.meta.url),
  'utf8',
);
assert.equal(manifestScreen.includes('href="/numbers"'), true);
assert.equal(manifestScreen.includes('components/manifest-preview'), false);
assert.equal(manifestScreen.includes('DealNotes'), false);
assert.equal(manifestScreen.includes('DealStatusControl'), false);

const statusUi = fs.readFileSync(new URL('../components/deal-status.tsx', import.meta.url), 'utf8');
const statusLoad = fs.readFileSync(new URL('../lib/set-deal-status.ts', import.meta.url), 'utf8');
const access = fs.readFileSync(new URL('../lib/access.ts', import.meta.url), 'utf8');
assert.equal(statusUi.includes('Set status'), true);
assert.equal(statusUi.includes('dealStatusLabel'), true);
assert.equal(statusUi.includes("'pending'"), false);
assert.equal(statusUi.includes("'canceled'"), true);
assert.equal(statusUi.includes("'paid_in_full'"), true);
const statusMigration = fs.readFileSync(new URL('../../../../supabase/migrations/20261208200000_remove_pending_deal_status.sql', import.meta.url), 'utf8');
assert.equal(statusMigration.includes("set default 'canceled'"), true);
assert.equal(statusMigration.includes("next_status not in ('paid_in_full', 'canceled')"), true);
assert.equal(statusMigration.includes("'pending'"), true);
assert.equal(statusUi.includes('approver'), false);
assert.equal(statusUi.includes('employee_id'), false);
assert.equal(statusLoad.includes("rpc('set_deal_status'"), true);
assert.equal(statusLoad.includes('target_deal'), true);
assert.equal(statusLoad.includes('next_status'), true);
assert.equal(statusLoad.includes('approver'), false);
assert.equal(statusLoad.includes('employee_id'), false);
assert.equal(statusLoad.includes('created_at'), false);
assert.equal(access.includes('Viewing all teams is not available yet.'), false);
assert.equal(access.includes('Changes that require approval'), false);
assert.equal(access.includes('First approval of pay and reimbursements is not available yet.'), false);
assert.equal(access.includes('Commission first approval is not on this screen yet.'), true);
assert.equal(access.includes('Final approval of pay and reimbursements is not available yet.'), false);
assert.equal(access.includes('Commission final approval is not on this screen yet.'), true);

const filtersUi = fs.readFileSync(new URL('../components/deal-filters.tsx', import.meta.url), 'utf8');
const filterLogic = fs.readFileSync(new URL('../lib/filter-deals.ts', import.meta.url), 'utf8');
const loadDealsSource = fs.readFileSync(new URL('../lib/load-deals.ts', import.meta.url), 'utf8');
const roadTeamMigration = fs.readFileSync(
  new URL('../supabase/migrations/20261129170000_all_deals_road_team_list.sql', import.meta.url),
  'utf8',
);
assert.equal(filtersUi.includes('Clear filters'), true);
assert.equal(filtersUi.includes('No road team'), true);
assert.equal(filtersUi.includes('Call-center team'), false);
assert.equal(filtersUi.includes('No call-center team'), false);
assert.equal(filtersUi.includes('Show'), true);
assert.equal(filtersUi.includes('Rep'), true);
assert.equal(filtersUi.includes('Capitalization variants are one rep.'), false);
assert.equal(filterLogic.includes('isRepName'), true);
assert.equal(filterLogic.includes('repNameKey'), true);
assert.equal(filterLogic.includes('repDisplayName'), true);
assert.equal(filtersUi.includes('assignee'), false);
assert.equal(filtersUi.includes('client_email'), false);
assert.equal(filtersUi.includes('given_name'), false);
assert.equal(filterLogic.includes('split('), false);
assert.equal(filterLogic.includes('teamId'), true);
assert.equal(filterLogic.includes('callCenterTeam'), false);
assert.equal(loadDealsSource.includes('rpc(dealReads[source])'), true);
assert.equal(loadDealsSource.includes('road_team'), false);
assert.equal(roadTeamMigration.includes('CASCADE'), false);
assert.equal(roadTeamMigration.includes('drop function public.all_deals();'), true);
assert.equal(roadTeamMigration.includes('security definer'), true);
assert.equal(roadTeamMigration.includes("set search_path = ''"), true);
assert.equal(roadTeamMigration.includes('grant execute on function public.all_deals() to authenticated'), true);
assert.equal(roadTeamMigration.includes('road_team_list'), true);
assert.equal(roadTeamMigration.includes('as road_teams'), true);

const myDealsMigration = fs.readFileSync(
  new URL(
    '../../../../supabase/migrations/20261210200000_my_deals_show_id_and_snapshot_release.sql',
    import.meta.url,
  ),
  'utf8',
);
assert.equal(myDealsMigration.includes('drop function if exists public.my_deals()'), true);
assert.equal(myDealsMigration.includes('show_id uuid'), true);
assert.equal(myDealsMigration.includes('tour.show_id'), true);
assert.equal(myDealsMigration.includes("deal_list('rep'::public.app_role, 'mine')"), true);
assert.equal(myDealsMigration.includes('grant execute on function public.my_deals() to authenticated'), true);
assert.equal(myDealsMigration.includes('security definer'), true);
assert.equal(myDealsMigration.includes("set search_path to ''"), true);
assert.equal(loadDealsSource.includes("'my-deals': 'my_deals'"), true);

const potentialRow = {
  deal_id: '11111111-1111-4111-8111-111111111111',
  booking_id: 'B-YES',
  show_name: 'Fixture Show',
  sale_price: '6400.00',
  potential_label: 'Potential',
  own_share_cents: 80000,
  unavailable_reason: null,
  explanation: '',
  approval_eligibility: 'not_eligible',
  approved: false,
  week_start: '2026-11-14',
  week_end: '2026-11-20',
};
const potential = interpretPotentialCommission([potentialRow]);
assert.equal(potential.status, 'ready');
if (potential.status === 'ready') {
  assert.equal(potential.rows[0]?.ownShareCents, 80000);
  assert.equal(potential.rows[0]?.potentialLabel, 'Potential');
  assert.equal(potential.rows[0]?.approved, false);
}
assert.equal(interpretPotentialCommission([{ ...potentialRow, share_cents: [80000, 20000] }]).status, 'invalid');
assert.equal(interpretPotentialCommission([{ ...potentialRow, approved: true }]).status, 'invalid');
assert.equal(interpretPotentialCommission([{ ...potentialRow, client_email: 'hidden@example.com' }]).status, 'invalid');
assert.equal(
  interpretPotentialCommission([{ ...potentialRow, approval_eligibility: 'eligible', own_share_cents: null, explanation: 'Deed details are not entered.', unavailable_reason: 'missing_deeds' }]).status,
  'ready',
);

const reviewRow = {
  deal_id: '11111111-1111-4111-8111-111111111111',
  booking_id: 'B-FOUR',
  show_name: 'Fixture Show',
  show_code: 'YES',
  sale_price: '6400.04',
  confirmed_status: 'canceled',
  deed_list: 'loan',
  credit_card_preauthorization: false,
  check_overnighted_before_friday: false,
  rescission_cleared: false,
  availability: 'available',
  unavailable_reason: null,
  explanation: '',
  pac_cents: 140000,
  net_cents: 500004,
  rate_basis_points: 1600,
  commission_cents: 80001,
  assignee_ids: 'FIX-R1, FIX-R2, FIX-R3, FIX-R4',
  share_cents: [20001, 20000, 20000, 20000],
  approval_eligibility: 'not_eligible',
  approved: false,
  paid_off_count: 0,
  mortgaged_count: 1,
  week_start: null,
  week_end: null,
};
const review = interpretCommissionReview([reviewRow]);
assert.equal(review.status, 'ready');
if (review.status === 'ready') {
  assert.deepEqual(review.rows[0]?.shareCents, [20001, 20000, 20000, 20000]);
  assert.equal(review.rows[0]?.approved, false);
}
assert.equal(interpretCommissionReview([{ ...reviewRow, approved: true }]).status, 'invalid');
assert.equal(interpretCommissionReview([{ ...reviewRow, client_email: 'hidden@example.com' }]).status, 'invalid');
assert.equal(interpretPotentialCommission([{ ...potentialRow, week_end: null }]).status, 'invalid');
assert.equal(interpretCommissionReview([{ ...reviewRow, paid_off_count: -1 }]).status, 'invalid');

const availablePotential = {
  ...potentialRow,
  own_share_cents: 80000,
  unavailable_reason: null,
  explanation: '',
};
const unavailablePotential = {
  ...potentialRow,
  deal_id: '22222222-2222-4222-8222-222222222222',
  booking_id: 'WEEK-GAP',
  own_share_cents: null,
  unavailable_reason: 'missing_deeds',
  explanation: 'Deed details are not entered.',
};
const unassignedPotential = {
  ...potentialRow,
  deal_id: '33333333-3333-4333-8333-333333333333',
  booking_id: 'B-YES',
  week_start: null,
  week_end: null,
  own_share_cents: 45001,
};
const texasPotential = {
  ...potentialRow,
  deal_id: '44444444-4444-4444-8444-444444444444',
  booking_id: 'WEEK-TX',
  week_start: '2026-11-07',
  week_end: '2026-11-13',
  own_share_cents: 80000,
};
const grouped = interpretPotentialCommission([
  unassignedPotential,
  unavailablePotential,
  texasPotential,
  availablePotential,
]);
assert.equal(grouped.status, 'ready');
if (grouped.status !== 'ready') {
  throw new Error('Potential week rows were rejected');
}
const weeks = potentialWeekGroups(grouped.rows);
assert.equal(weeks.length, 3);
assert.equal(weeks[0]?.label, 'Nov 7, 2026 – Nov 13, 2026');
assert.equal(weeks[0]?.potentialTotalCents, 80000);
assert.equal(weeks[0]?.approved, false);
assert.equal(weeks[1]?.potentialTotalCents, 80000);
assert.equal(weeks[1]?.excluded.length, 1);
assert.equal(weeks[1]?.excluded[0]?.bookingId, 'WEEK-GAP');
assert.equal(weeks[1]?.excluded[0]?.explanation, 'Deed details are not entered.');
assert.equal(weeks[2]?.label, 'Week not assigned');
assert.equal(weeks[2]?.potentialTotalCents, null);
assert.equal(weeks[2]?.excluded[0]?.reason, 'unassigned');
assert.equal(weeks[2]?.excluded[0]?.bookingId, 'B-YES');
const unavailableParsed = interpretPotentialCommission([unavailablePotential]);
assert.equal(unavailableParsed.status, 'ready');
if (unavailableParsed.status !== 'ready') {
  throw new Error('Unavailable week row was rejected');
}
const unavailableWeek = potentialWeekGroups(unavailableParsed.rows);
assert.equal(unavailableWeek[0]?.potentialTotalCents, null);
assert.equal(unavailableWeek[0]?.excluded[0]?.reason, 'unavailable');

const payScreen = fs.readFileSync(new URL('../app/(app)/pay.tsx', import.meta.url), 'utf8');
const expensesScreen = fs.readFileSync(new URL('../app/(app)/expenses.tsx', import.meta.url), 'utf8');
const payRecordsScreen = fs.readFileSync(new URL('../app/(app)/pay-records.tsx', import.meta.url), 'utf8');
const approvalsScreen = fs.readFileSync(new URL('../app/(app)/approvals.tsx', import.meta.url), 'utf8');
const finalApprovalScreen = fs.readFileSync(new URL('../app/(app)/final-approval.tsx', import.meta.url), 'utf8');
const allExpensesScreen = fs.readFileSync(new URL('../app/(app)/all-expenses.tsx', import.meta.url), 'utf8');
const teamsScreen = fs.readFileSync(new URL('../app/(app)/teams.tsx', import.meta.url), 'utf8');
assert.equal(payScreen.includes('PotentialCommissionList'), false);
assert.equal(payScreen.includes('my_potential_commission'), false);
assert.equal(payScreen.includes('CommissionReviewList'), true);
assert.equal(payScreen.includes("includes('admin')"), true);
assert.equal(payScreen.includes("includes('final_approver')"), true);
assert.equal(payScreen.includes('approvedPayPlaceholder'), true);
assert.equal(access.includes('No approved statement is available yet.'), true);
assert.equal(payScreen.includes('Approved pay: yes'), false);
assert.equal(payScreen.includes('GuardedUnavailable'), false);
const expenseHome = fs.readFileSync(new URL('../components/expense-home.tsx', import.meta.url), 'utf8');
assert.equal(expensesScreen.includes('ExpenseHome'), true);
assert.equal(expensesScreen.includes('expenseSubmissionPlaceholder'), false);
assert.equal(expensesScreen.includes('Pressable'), false);
assert.equal(expenseHome.includes("allows(roles, 'expense.first_approve')"), true);
assert.equal(expenseHome.includes("allows(roles, 'expense.final_approve')"), true);
assert.equal(expenseHome.includes('Contractor name'), true);
assert.equal(expenseHome.includes('Receipt attached'), true);
assert.equal(expenseHome.includes('No expenses this week'), true);
assert.equal(expenseHome.includes('cannot include a receipt'), true);
assert.equal(expenseHome.includes('First approval'), true);
assert.equal(expenseHome.includes('Final approval'), true);
assert.equal(access.includes('Submitting expenses is not available yet.'), true);
assert.equal(access.includes('No submission or approval result is available yet.'), true);
assert.equal(access.includes('other employees’ admin-approved expenses'), true);
assert.equal(access.includes('This does not grant admin access.'), true);
assert.equal(payRecordsScreen.includes('href="/numbers/pay"'), true);
assert.equal(approvalsScreen.includes('href="/numbers/pay"'), true);
assert.equal(finalApprovalScreen.includes('href="/numbers/pay"'), true);
assert.equal(allExpensesScreen.includes('href="/numbers/expenses"'), true);
assert.equal(teamsScreen.includes('href="/numbers"'), true);
assert.equal(teamsScreen.includes('GuardedUnavailable'), false);
for (const source of [payRecordsScreen, approvalsScreen, finalApprovalScreen, allExpensesScreen, teamsScreen]) {
  assert.equal(source.includes('CommissionReviewList'), false);
  assert.equal(source.includes('PotentialCommissionList'), false);
  assert.equal(source.includes('approved'), false);
}
const potentialScreen = fs.readFileSync(new URL('../components/potential-commission.tsx', import.meta.url), 'utf8');
const reviewScreen = fs.readFileSync(new URL('../components/commission-review.tsx', import.meta.url), 'utf8');
assert.equal(potentialScreen.includes('ownShareCents'), true);
assert.equal(potentialScreen.includes('shareCents'), false);
assert.equal(potentialScreen.includes('Week not assigned'), false);
assert.equal(potentialScreen.includes('Approved pay: no'), true);
assert.equal(potentialScreen.includes('Excluded from this total'), true);
assert.equal(reviewScreen.includes('Paid-off deeds'), true);
assert.equal(reviewScreen.includes('Mortgaged deeds'), true);
assert.equal(reviewScreen.includes('Confirm no'), true);
assert.equal(reviewScreen.includes('Add loan deed'), false);
assert.equal(reviewScreen.includes('Week not assigned'), true);
assert.equal(reviewScreen.includes('Potential shares'), true);
assert.equal(reviewScreen.includes('A salesman name is not an account'), true);
assert.equal(reviewScreen.includes('a report sale is not pay eligibility'), true);
assert.equal(reviewScreen.includes('preview.preview.shows'), true);

const manifestDeals = writtenManifestDeals([
  {
    tab: 'FL 11/18-11/19',
    sheetId: 388144267,
    entries: [
      {
        kind: 'record',
        bookingId: 'FL-100',
        showCode: 'YES',
        salesman: 'Shane / Roger',
        salePrice: '$6,400.00',
      },
      {
        kind: 'record',
        bookingId: 'FL-BLANK',
        showCode: 'YES',
        salesman: 'Taylor',
        salePrice: '',
      },
      {
        kind: 'record',
        bookingId: 'FL-CONF',
        showCode: 'CONF',
        salesman: 'Riley',
        salePrice: '$1,200.00',
      },
      { kind: 'session', bookingId: 'FL-100', showCode: 'YES', salesman: 'Shane', salePrice: '$1.00' },
    ],
  },
  {
    tab: 'TX 11/11-11/12',
    sheetId: 545821852,
    entries: [
      {
        kind: 'record',
        bookingId: 'TX-200',
        showCode: ' POP ',
        salesman: 'Taylor',
        salePrice: '900',
      },
    ],
  },
  {
    tab: 'Phone Test Show',
    sheetId: 900001,
    entries: [
      {
        kind: 'record',
        bookingId: 'PHONE-VISIBLE',
        showCode: 'YES',
        salesman: 'Phone Test Rep',
        salePrice: '$1,200.00',
      },
    ],
  },
]);
assert.deepEqual(
  manifestDeals.map((deal) => [deal.showName, deal.bookingId, deal.salesman, deal.category, deal.saleCents]),
  [
    ['FL 11/18-11/19', 'FL-100', 'Shane / Roger', 'YES', 640000],
    ['TX 11/11-11/12', 'TX-200', 'Taylor', 'POP', 90000],
  ],
);
const quotePayload = interpretManifestPotential([
  {
    manifest_id: '99999999-9999-4999-8999-999999999999',
    spreadsheet_id: '1dUCBZ-B7Jl2XLBqFkPz5JjPdteKahqmRzXepjA6rTBk',
    sheet_id: 388144267,
    booking_id: 'FL-100',
    show_name: 'FL 11/18-11/19',
    show_code: 'YES',
    sale_price: '6400.00',
    salesman_text: 'Shane / Roger',
    participant_names: ['Shane', 'Roger'],
    share_cents: [40000, 40000],
    linked_employee_ids: ['', ''],
    paid_off_count: 0,
    mortgaged_count: 1,
    credit_card_preauthorization: false,
    check_overnighted_before_friday: false,
    rescission_cleared: false,
    availability: 'available',
    unavailable_reason: null,
    explanation: '',
    pac_cents: 140000,
    net_cents: 500000,
    rate_basis_points: 1600,
    commission_cents: 80000,
    week_start: '2026-11-14',
    week_end: '2026-11-20',
    approval_eligibility: 'not_eligible',
    approved: false,
  },
]);
assert.equal(quotePayload.status, 'ready');
if (quotePayload.status !== 'ready') {
  throw new Error('Manifest quote was rejected');
}
assert.equal(
  interpretManifestPotential([
    {
      manifest_id: '99999999-9999-4999-8999-999999999999',
      spreadsheet_id: '1dUCBZ-B7Jl2XLBqFkPz5JjPdteKahqmRzXepjA6rTBk',
      sheet_id: 388144267,
      booking_id: 'FL-100',
      show_name: 'FL 11/18-11/19',
      show_code: 'YES',
      sale_price: '6400.00',
      salesman_text: 'Shane / Roger',
      participant_names: ['Shane', 'Roger'],
      share_cents: [40000, 40000],
      linked_employee_ids: ['', ''],
      paid_off_count: 0,
      mortgaged_count: 1,
      credit_card_preauthorization: false,
      check_overnighted_before_friday: false,
      rescission_cleared: false,
      availability: 'available',
      unavailable_reason: null,
      explanation: '',
      pac_cents: 140000,
      net_cents: 500000,
      rate_basis_points: 1600,
      commission_cents: 80000,
      week_start: '2026-11-14',
      week_end: '2026-11-20',
      approval_eligibility: 'not_eligible',
      approved: false,
      employee_id: 'Shane',
    },
  ]).status,
  'invalid',
);
const savedRecords = buildPayRecords(manifestDeals, quotePayload.rows, true);
const florida = savedRecords.find((record) => record.deal.bookingId === 'FL-100');
assert.equal(florida?.canEnterPay, true);
assert.equal(florida?.quote?.shareCents?.[0], 40000);
assert.equal(florida?.quote?.shareCents?.[1], 40000);
assert.equal(florida?.quote?.approved, false);
const totals = namePotentialTotals(savedRecords);
assert.equal(totals.find((total) => total.name === 'Shane')?.potentialCents, 40000);
assert.equal(totals.find((total) => total.name === 'Roger')?.potentialCents, 40000);
assert.equal(totals.every((total) => total.label === 'Nov 14, 2026 – Nov 20, 2026'), true);
const lateTotals = namePotentialTotals(savedRecords, [{
  sheetId: 388144267,
  bookingId: 'FL-100',
  status: 'paid_in_full',
  paidAt: '2026-11-20T23:00:01.000Z',
}]);
assert.equal(lateTotals.find((total) => total.name === 'Shane')?.potentialCents, null);
assert.equal(lateTotals.find((total) => total.name === 'Shane')?.excluded.some((item) => item.explanation.includes('not assigned to a later period')), true);
const onTimeTotals = namePotentialTotals(savedRecords, [{
  sheetId: 388144267,
  bookingId: 'FL-100',
  status: 'paid_in_full',
  paidAt: '2026-11-20T23:00:00.000Z',
}]);
assert.equal(onTimeTotals.find((total) => total.name === 'Shane')?.potentialCents, 40000);
const lateWeeks = potentialWeekGroups(grouped.rows, new Map([
  ['11111111-1111-4111-8111-111111111111', { status: 'paid_in_full', paidAt: '2026-11-20T23:00:01.000Z' }],
]));
assert.equal(lateWeeks[1]?.potentialTotalCents, null);
assert.equal(lateWeeks[1]?.rows.length, weeks[1]?.rows.length);
assert.equal(lateWeeks[0]?.potentialTotalCents, null);

const webDeals = fs.readFileSync(new URL('../../../../web/src/pages/Deals.tsx', import.meta.url), 'utf8');
const webDealLoad = fs.readFileSync(new URL('../../../../web/src/lib/load-deals.ts', import.meta.url), 'utf8');
const webApp = fs.readFileSync(new URL('../../../../web/src/App.tsx', import.meta.url), 'utf8');
assert.equal(webDealLoad.includes("rpc('all_deals')"), true);
assert.equal(webDealLoad.includes("rpc('set_deal_status'"), true);
assert.equal(webDealLoad.includes("rpc('add_deal_note'"), true);
assert.equal(webDealLoad.includes("rpc('deal_notes'"), true);
assert.equal(webDeals.includes('repDisplayName'), true);
assert.equal(webDeals.includes('isRepName'), true);
assert.equal(webApp.includes("path=\"deals\""), true);
assert.equal(webApp.includes("<Only roles={['admin', 'support', 'team_lead']}><Deals /></Only>"), true);
assert.equal(webDeals.includes("allows(roles, 'directory.legal_names') ? 'names' : 'ids'"), true);
assert.equal(webDealLoad.includes('interpretDeals(data, view, \'full\')'), true);
assert.equal(webDeals.includes('projectShowIds.has(deal.showId)'), true);
assert.equal(webDeals.includes('projectShowIds.has(deal.showName)'), false);
assert.equal(dealList.includes('Import written deals'), true);
assert.equal(webDeals.includes('setSelectedId(deal.dealId)'), true);
assert.equal(webDeals.includes("deal.bookingId === '' ? 'No booking ID' : deal.bookingId"), true);
assert.equal(webDeals.includes('<Modal'), true);
assert.equal(webDeals.includes("title={deal.bookingId === '' ? 'No booking ID' : deal.bookingId}"), true);
assert.equal(webDeals.includes('aria-label="Office status"'), true);
assert.equal(webDeals.includes('aria-label="Deal note"'), true);
assert.equal(webDeals.includes('updateDealStatus(deal.dealId, next)'), true);
assert.equal(webDeals.includes('createDealNote(deal.dealId, text)'), true);
assert.equal(webDeals.includes('loadDealNotes(deal.dealId, dealView)'), true);
assert.equal(webDeals.includes('<Card\n      title={deal.bookingId}'), false);
assert.equal(webDeals.includes('<Card title={deal.bookingId}'), false);
const webUi = fs.readFileSync(new URL('../../../../web/src/components/ui.tsx', import.meta.url), 'utf8');
assert.equal(webUi.includes('modal-backdrop'), true);
assert.equal(webUi.includes('role="dialog"'), true);
assert.equal(webUi.includes('aria-modal="true"'), true);

// Office corrections: equal splits.
for (const [sale, count] of [[10000, 1], [10000, 2], [10000, 3], [10000, 4], [10001, 3], [10003, 4], [1, 4], [99999, 2]] as const) {
  const shares = equalSaleShares(sale, count);
  assert.equal(shares.length, count);
  assert.equal(shares.reduce((sum, share) => sum + share, 0), sale);
  assert.equal(Math.max(...shares) - Math.min(...shares) <= 1, true);
  assert.deepEqual([...shares].sort((left, right) => right - left), shares);
}
assert.deepEqual(equalSaleShares(10000, 3), [3334, 3333, 3333]);
assert.deepEqual(equalSaleShares(10003, 4), [2501, 2501, 2501, 2500]);
assert.throws(() => equalSaleShares(10000, 0));
assert.throws(() => equalSaleShares(10000, 5));
assert.throws(() => equalSaleShares(0, 2));
assert.throws(() => equalSaleShares(100.5, 2));
assert.equal(splitPercentLabel(1), '100%');
assert.equal(splitPercentLabel(3), '33⅓%');
assert.equal(salePriceInputCents('$1,200.5'), 120050);
assert.equal(salePriceInputCents('0'), null);
assert.equal(salePriceInputCents('1.234'), null);
assert.equal(formatSalePriceCents(120050), '1200.50');
assert.equal(formatUsdCents(120050), '$1,200.50');

// Office corrections: draft validation.
const goodDraft: DealCorrectionDraft = {
  bookingId: 'C61118ST21',
  showCode: 'POP',
  popNqReason: 'Seen before',
  salePrice: '1200.00',
  representativeIds: ['FIX-ADA', 'FIX-BOB'],
  changeReason: 'Manifest had the wrong rep.',
};
assert.equal(validateDealCorrectionDraft(goodDraft), null);
assert.equal(validateDealCorrectionDraft({ ...goodDraft, bookingId: '' }), null);
assert.equal(validateDealCorrectionDraft({ ...goodDraft, bookingId: '  fixed-id  ' }), null);
assert.notEqual(validateDealCorrectionDraft({ ...goodDraft, bookingId: 'x'.repeat(201) }), null);
assert.notEqual(validateDealCorrectionDraft({ ...goodDraft, showCode: 'MAYBE' as 'YES' }), null);
assert.notEqual(validateDealCorrectionDraft({ ...goodDraft, salePrice: '0.00' }), null);
assert.notEqual(validateDealCorrectionDraft({ ...goodDraft, salePrice: 'abc' }), null);
assert.notEqual(validateDealCorrectionDraft({ ...goodDraft, representativeIds: [] }), null);
assert.notEqual(validateDealCorrectionDraft({ ...goodDraft, representativeIds: ['A', 'A'] }), null);
assert.notEqual(validateDealCorrectionDraft({ ...goodDraft, representativeIds: ['A', 'B', 'C', 'D', 'E'] }), null);
assert.notEqual(validateDealCorrectionDraft({ ...goodDraft, changeReason: '   ' }), null);
assert.notEqual(validateDealCorrectionDraft({ ...goodDraft, popNqReason: 'x'.repeat(501) }), null);
assert.equal(correctionApprovalLabel(null), 'No office correction');
assert.equal(correctionApprovalLabel('final_approved'), 'Final approved');

// Office corrections: draft helpers.
assert.deepEqual(reasonChoices(['A', 'B'], 'B'), ['', 'A', 'B']);
assert.deepEqual(reasonChoices(['A', 'B'], 'Legacy'), ['', 'A', 'B', 'Legacy']);
assert.deepEqual(reasonChoices([], ''), ['']);
assert.deepEqual(addRep(['A', 'B', 'C', 'D'], 'E'), ['A', 'B', 'C', 'D']);
assert.deepEqual(addRep(['A'], 'A'), ['A']);
assert.deepEqual(removeRep(['A', 'B'], 'A'), ['B']);
assert.deepEqual(replaceRep(['A', 'B'], 'A', 'C'), ['C', 'B']);
assert.deepEqual(replaceRep(['A', 'B'], 'A', 'B'), ['A', 'B']);
const correctionDeal = interpretDeals([{ ...repRow }], 'ids');
if (correctionDeal.status === 'ready') {
  const first = correctionDeal.rows[0];
  assert.notEqual(first, undefined);
  if (first) {
    const draftValues = draftFromDeal(first);
    assert.equal(draftValues.changeReason, '');
    assert.equal(draftValues.showCode, 'YES');
    assert.equal(draftValues.bookingId, first.bookingId);
  }
}

// Office corrections: report overlay.
const overlayBase = {
  kind: 'record', sourceRow: 5, sectionLabel: null, bookingId: 'B-1', firstName: '', lastName: '', email: '',
  columnE: '', cell: '', location: '', time: '', resortName: '', callerName: '', team: '', bookingDate: '',
  confCxl: '', showCode: 'YES', salesman: 'Old Rep', salePrice: '100.00', popNqReason: '', notes: '',
} as const;
const overlaySnapshot = {
  syncedAt: '2026-12-01T00:00:00.000Z', incomplete: false, access: 'current', releaseThrough: null, lastFailure: null,
  snapshots: [], missingShows: [],
  shows: [
    { spreadsheetId: 'sheet-aaaaaaaa', sheetId: 1, entries: [overlayBase, { ...overlayBase, bookingId: 'B-2' }] },
    { spreadsheetId: 'sheet-aaaaaaaa', sheetId: 2, entries: [overlayBase] },
  ],
} as unknown as SavedReportSnapshot;
const overlaid = applyOfficeCorrectionsToSnapshot(overlaySnapshot, [{
  spreadsheetId: 'sheet-aaaaaaaa', sheetId: 1, bookingId: 'FIXED-1', matchBookingId: 'B-1', showCode: 'NQ', popNqReason: 'No show',
  salePrice: '250.00', salesmanText: 'New Rep',
}]);
assert.equal(overlaid.shows[0]?.entries[0]?.showCode, 'NQ');
assert.equal(overlaid.shows[0]?.entries[0]?.bookingId, 'FIXED-1');
assert.equal(overlaid.shows[0]?.entries[0]?.salePrice, '250.00');
assert.equal(overlaid.shows[0]?.entries[0]?.salesman, 'New Rep');
assert.equal(overlaid.shows[0]?.entries[0]?.popNqReason, 'No show');
assert.equal(overlaid.shows[0]?.entries[1]?.showCode, 'YES');
assert.equal(overlaid.shows[1]?.entries[0]?.showCode, 'YES');
assert.equal(overlaySnapshot.shows[0]?.entries[0]?.showCode, 'YES');
assert.equal(applyOfficeCorrectionsToSnapshot(overlaySnapshot, []), overlaySnapshot);
const blankIdOverlay = applyOfficeCorrectionsToSnapshot(overlaySnapshot, [{
  spreadsheetId: 'sheet-aaaaaaaa', sheetId: 1, bookingId: '', matchBookingId: 'B-1', showCode: 'YES', popNqReason: '',
  salePrice: '100.00', salesmanText: 'Old Rep',
}]);
assert.equal(blankIdOverlay.shows[0]?.entries[0]?.bookingId, '');
assert.equal(blankIdOverlay.shows[0]?.entries[0]?.salePrice, '100.00');

// Office corrections: UI wiring.
const webCorrectionLoad = fs.readFileSync(new URL('../../../../web/src/lib/load-deal-corrections.ts', import.meta.url), 'utf8');
const appCorrectionLoad = fs.readFileSync(new URL('../lib/load-deal-corrections.ts', import.meta.url), 'utf8');
const correctionEditor = fs.readFileSync(new URL('../components/deal-correction-editor.tsx', import.meta.url), 'utf8');
const webReports = fs.readFileSync(new URL('../../../../web/src/pages/Reports.tsx', import.meta.url), 'utf8');
const nativeReport = fs.readFileSync(new URL('../components/show-report.tsx', import.meta.url), 'utf8');
assert.equal(webCorrectionLoad.includes("rpc('save_deal_office_correction'"), true);
assert.equal(webCorrectionLoad.includes('next_booking_id'), true);
assert.equal(webCorrectionLoad.includes('match_booking_id'), true);
assert.equal(appCorrectionLoad.includes("rpc('save_deal_office_correction'"), true);
assert.equal(appCorrectionLoad.includes('next_booking_id'), true);
assert.equal(appCorrectionLoad.includes('match_booking_id'), true);
const bookingIdMigration = fs.readFileSync(new URL('../../../../supabase/migrations/20261209140000_deal_booking_id_correction.sql', import.meta.url), 'utf8');
assert.equal(bookingIdMigration.includes('tours_booking_id_unique'), true);
assert.equal(bookingIdMigration.includes('find_tour_for_manifest_booking'), true);
assert.equal(bookingIdMigration.includes('new.booking_id := old.booking_id'), true);
assert.equal(bookingIdMigration.includes('other.booking_id = v_booking'), true);
assert.equal(bookingIdMigration.includes('correction.manifest_booking_id = p_booking'), true);
assert.equal(appCorrectionLoad.includes("rpc('active_deal_office_corrections')"), true);
assert.equal(webDeals.includes('saveDealOfficeCorrection(deal.dealId, draft)'), true);
assert.equal(webDeals.includes('aria-label="Booking ID"'), true);
assert.equal(webDeals.includes('aria-label="Tour classification"'), true);
assert.equal(webDeals.includes('TOUR_SHOW_CODES.map'), true);
assert.equal(webDeals.includes('equalSaleShares'), true);
assert.equal(webDeals.includes('splitPercentLabel'), true);
assert.equal(webDeals.includes('loadDealTourReasonOptions'), true);
assert.equal(webDeals.includes('filterDirectoryRows'), true);
assert.equal(webDeals.includes('aria-label="Change reason"'), true);
assert.equal(webDeals.includes('correctionApprovalLabel(deal.correctionStatus)'), true);
assert.equal(webDeals.includes("hasRole(me, 'final_approver')"), true);
assert.equal(webDeals.includes('firstApproveDealCorrection'), true);
assert.equal(webDeals.includes('finalApproveDealCorrection'), true);
assert.equal(webDeals.includes('teamLeadApproveDealCorrection'), true);
assert.equal(webDeals.includes('requestDealCorrectionChanges'), true);
assert.equal(webDeals.includes('loadTeamDeals'), true);
assert.equal(webDeals.includes('Approve as team lead'), true);
assert.equal(webDeals.includes("deal.correctionStatus === 'team_lead_approved' && isFinalApprover"), true);
assert.equal(webDeals.includes('aria-label="Office status"'), true);
assert.equal(dealList.includes('DealCorrectionEditor'), true);
assert.equal(dealList.includes("source === 'all-deals'\n                  ? { view: peopleView"), true);
assert.equal(dealList.includes('TeamLeadCorrectionActions'), true);
assert.equal(dealList.includes("source === 'team-deals' ? { onChanged: refreshDeals }"), true);
assert.equal(correctionEditor.includes('saveDealOfficeCorrection(deal.dealId, draft)'), true);
assert.equal(correctionEditor.includes('accessibilityLabel="Booking ID"'), true);
assert.equal(correctionEditor.includes('equalSaleShares'), true);
assert.equal(correctionEditor.includes("deal.correctionStatus === 'team_lead_approved' && isFinalApprover"), true);
assert.equal(dealList.includes('No booking ID'), true);
const teamLeadActions = fs.readFileSync(new URL('../components/team-lead-correction-actions.tsx', import.meta.url), 'utf8');
assert.equal(teamLeadActions.includes('teamLeadApproveDealCorrection'), true);
assert.equal(teamLeadActions.includes('requestDealCorrectionChanges'), true);
assert.equal(teamLeadActions.includes("deal.correctionStatus !== 'first_approved'"), true);
assert.equal(webCorrectionLoad.includes("'team_lead_approve_deal_correction'"), true);
assert.equal(appCorrectionLoad.includes("'team_lead_approve_deal_correction'"), true);
assert.equal(webCorrectionLoad.includes("rpc('request_deal_correction_changes'"), true);
assert.equal(appCorrectionLoad.includes("rpc('request_deal_correction_changes'"), true);
assert.equal(correctionApprovalLabel('first_approved'), 'First approved. Waiting for team lead review.');
assert.equal(correctionApprovalLabel('team_lead_approved'), 'Team lead approved. Waiting for Mike’s final approval.');
const teamLeadMigration = fs.readFileSync(
  new URL('../../../../supabase/migrations/20261209190000_deal_correction_team_lead_approval.sql', import.meta.url),
  'utf8',
);
assert.equal(teamLeadMigration.includes('notify_deal_correction_team_leads'), true);
assert.equal(teamLeadMigration.includes('auto_team_lead_approve_deal_corrections'), true);
assert.equal(teamLeadMigration.includes("interval '24 hours'"), true);
assert.equal(teamLeadMigration.includes('auto_team_lead_approved'), true);
assert.equal(teamLeadMigration.includes("approval_status is distinct from 'team_lead_approved'"), true);
assert.equal(teamLeadMigration.includes('crewhub-deal-correction-team-lead-auto'), true);
assert.equal(teamLeadMigration.includes("'/team-deals'"), true);
assert.equal(webReports.includes('applyOfficeCorrectionsToSnapshot'), true);
assert.equal(webReports.includes('loadActiveDealOfficeCorrections'), true);
assert.equal(nativeReport.includes('applyOfficeCorrectionsToSnapshot'), true);
assert.equal(nativeReport.includes('loadActiveDealOfficeCorrections'), true);

console.log('deal_display_checks_passed');
