import assert from 'node:assert/strict';
import fs from 'node:fs';

import type { BookingRow } from '../lib/bookings.ts';
import {
  bookingIdentityKey,
  draftFromManagedBooking,
  emptyConvertDraft,
  emptyManualBookingDraft,
  mergeBookingRows,
  parseManagedBookingRows,
  validateConvertToDealDraft,
  validateManualBookingDraft,
  type ManagedBookingRow,
} from '../lib/booking-management.ts';

function sheetRow(overrides: Partial<BookingRow> & Pick<BookingRow, 'rowId' | 'bookingId'>): BookingRow {
  return {
    rep: 'Ada',
    manifest: 'Fairfax',
    spreadsheetId: 'sheet-a',
    sheetId: 1,
    eventName: 'Fairfax, Virginia — November 2026',
    state: 'VA',
    city: 'Fairfax',
    venue: 'Hotel',
    eventStart: '2026-11-15',
    eventEnd: '2026-11-16',
    session: 'AM',
    sessionDate: '2026-11-15',
    sourceRow: 10,
    firstName: 'Pat',
    lastName: 'Lee',
    email: '',
    mainPhone: '',
    cell: '555-0100',
    location: '',
    appointmentTime: '10:00',
    resortName: '',
    callerName: '',
    team: 'Team A',
    bookingDate: '2026-11-01',
    confCxl: 'CONF',
    showCode: '',
    salesman: '',
    amount: '',
    popNqReason: '',
    notes: '',
    syncedAt: '2026-11-10T12:00:00Z',
    ...overrides,
  };
}

const sheet = sheetRow({ rowId: 'mm-1', bookingId: 'B-1' });
const managed: ManagedBookingRow = {
  ...sheetRow({
    rowId: 'tour-1',
    bookingId: 'B-1',
    firstName: 'Pat',
    lastName: 'Edited',
    confCxl: 'CONF',
    amount: '6400.00',
  }),
  tourId: 'tour-1',
  dealId: 'deal-1',
  dealStatus: 'canceled',
  manualRecord: true,
  showId: 'show-1',
};

assert.equal(bookingIdentityKey(sheet), bookingIdentityKey(managed));
const merged = mergeBookingRows([sheet], [managed]);
assert.equal(merged.length, 1);
assert.equal(merged[0]?.lastName, 'Edited');
assert.equal(merged[0]?.dealStatus, 'canceled');
assert.equal(merged[0]?.manualRecord, true);
assert.equal(merged[0]?.city, 'Fairfax');

const manualOnly = mergeBookingRows([], [{
  ...managed,
  bookingId: 'MANUAL-1',
  rowId: 'tour-2',
  tourId: 'tour-2',
  dealId: null,
  dealStatus: null,
}]);
assert.equal(manualOnly.length, 1);
assert.equal(manualOnly[0]?.bookingId, 'MANUAL-1');

const draft = emptyManualBookingDraft();
assert.equal(validateManualBookingDraft(draft), 'Choose a seminar.');
draft.spreadsheetId = 'sheet-a';
draft.sheetId = '1';
assert.equal(validateManualBookingDraft(draft), 'Enter a client name.');
draft.firstName = 'Pat';
assert.equal(validateManualBookingDraft(draft), null);
draft.showCode = 'YES';
assert.ok(validateManualBookingDraft(draft));
draft.representativeIds = ['E1'];
assert.equal(validateManualBookingDraft(draft), null);

const fromRow = draftFromManagedBooking(managed);
assert.equal(fromRow.tourId, 'tour-1');
assert.equal(fromRow.lastName, 'Edited');

const convert = emptyConvertDraft();
assert.ok(validateConvertToDealDraft(convert));
convert.salePrice = '6400.00';
convert.representativeIds = ['E1'];
assert.equal(validateConvertToDealDraft(convert), null);
convert.representativeIds = ['E1', 'E1'];
assert.ok(validateConvertToDealDraft(convert));

const parsed = parseManagedBookingRows([{
  tourId: 'tour-9',
  rowId: 'tour-9',
  bookingId: 'X-1',
  spreadsheetId: 'sheet-a',
  sheetId: 2,
  eventName: 'Show',
  sourceRow: 3,
  firstName: 'A',
  lastName: 'B',
  manualRecord: true,
  dealId: null,
  dealStatus: null,
  showId: 'show-9',
}]);
assert.ok(parsed);
assert.equal(parsed![0]?.tourId, 'tour-9');
assert.equal(parsed![0]?.sheetId, 2);

const migration = fs.readFileSync(new URL('../../../../supabase/migrations/20261210220000_manual_booking_tours.sql', import.meta.url), 'utf8');
assert.equal(migration.includes('manual_record'), true);
assert.equal(migration.includes('save_manual_booking'), true);
assert.equal(migration.includes('convert_tour_to_written_deal'), true);
assert.equal(migration.includes('list_managed_bookings'), true);
assert.equal(migration.includes('claim_manifest_booking'), true);
assert.equal(migration.includes('not coalesce(v_manual, false)'), true);
assert.equal(migration.includes("'canceled'::public.deal_status"), true);

const attendedMigration = fs.readFileSync(new URL('../../../../supabase/migrations/20261210230000_attended_tours_without_contract.sql', import.meta.url), 'utf8');
assert.equal(attendedMigration.includes('Attended tours require one to four sales representatives'), true);
assert.equal(attendedMigration.includes('A booking with this ID already exists'), true);
assert.equal(attendedMigration.includes('v_tour_id is null or tour.id is distinct from v_tour_id'), true);
assert.equal(attendedMigration.includes('Attended tours require converting to a written deal'), false);
assert.equal(attendedMigration.includes('tours_booking_id_unique'), true);

const webBookings = fs.readFileSync(new URL('../../../../web/src/pages/Bookings.tsx', import.meta.url), 'utf8');
assert.equal(webBookings.includes('saveManualBooking'), true);
assert.equal(webBookings.includes('convertTourToWrittenDeal'), true);
assert.equal(webBookings.includes('Open in Deals'), true);
assert.equal(webBookings.includes('Create as Canceled'), true);
assert.equal(webBookings.includes('without a written contract'), true);
assert.equal(webBookings.includes('does not create a written contract'), true);

const appBookings = fs.readFileSync(new URL('../components/booking-list.tsx', import.meta.url), 'utf8');
assert.equal(appBookings.includes('mergeBookingRows'), true);
assert.equal(appBookings.includes('convertTourToWrittenDeal'), true);
assert.equal(appBookings.includes('Create as Canceled'), true);
assert.equal(appBookings.includes('does not create a written contract'), true);

console.log('booking management tests passed');
