import assert from 'node:assert/strict';
import { generateKeyPairSync } from 'node:crypto';

import { interpretManifestPreview } from '../supabase/functions/_shared/interpret-manifest-preview.ts';
import {
  dispatchManifestRequest,
  readDevelopmentMasterPreviewAction,
  readManifestPaySave,
  runManifestPreview,
  runManifestReportSync,
  runManifestWrittenDealImport,
  type PreviewLogStage,
} from '../supabase/functions/_shared/manifest-preview-request.ts';
import { MANIFEST_SPREADSHEET_ID } from '../supabase/functions/_shared/manifest-source.ts';
import { classifySalesmanToken, planDevelopmentMasterImport, type StoredDeal } from '../supabase/functions/_shared/development-master-import-plan.ts';
import { directorReportingCheck, summarizeDevelopmentMaster } from '../supabase/functions/_shared/development-master-report.ts';
import { buildCallCenterReport, callCenterShowRate } from '../lib/show-report.ts';
import {
  DEVELOPMENT_MASTER_SHEET_ID,
  DEVELOPMENT_MASTER_SPREADSHEET_ID,
  DEVELOPMENT_MASTER_TAB,
  developmentMasterValuesUrl,
  locationFilterLabel,
  locationSheetId,
  parseDevelopmentMasterSheet,
  parseShowDate,
  stateDisplayName,
} from '../supabase/functions/_shared/development-master-sheet.ts';

assert.equal(locationFilterLabel('Dallas', 'Texas', 12, 2026), 'Dallas, Texas — December 2026');
assert.equal(locationFilterLabel(' Dallas ', 'Texas', 12, 2026), 'Dallas, Texas — December 2026');
assert.equal(locationFilterLabel('Dallas, TX', 'Texas', 12, 2026), 'Dallas, Texas — December 2026');
assert.equal(locationFilterLabel('Dallas, Texas', 'Texas', 12, 2026), 'Dallas, Texas — December 2026');
assert.equal(locationFilterLabel('', 'Texas', 12, 2026), null);

const liveLocationFilters: readonly (readonly [string, string, number, string])[] = [
  ['Dallas, TX', 'TX', 12, 'Dallas, Texas — December 2026'],
  ['Fort Myers, FL', 'FL', 12, 'Fort Myers, Florida — December 2026'],
  ['Houston, TX', 'TX', 12, 'Houston, Texas — December 2026'],
  ['Lafayette, IN', 'IN', 12, 'Lafayette, Indiana — December 2026'],
  ['Sioux Falls, SD', 'SD', 12, 'Sioux Falls, South Dakota — December 2026'],
  ['Joplin, MO', 'MO', 11, 'Joplin, Missouri — November 2026'],
  ['Evansville, IN', 'IN', 11, 'Evansville, Indiana — November 2026'],
  ['Huntington, NY', 'NY', 11, 'Huntington, New York — November 2026'],
  ['Jacksonville, FL', 'FL', 11, 'Jacksonville, Florida — November 2026'],
  ['San Francisco, CA', 'CA', 11, 'San Francisco, California — November 2026'],
  ['Seattle, WA', 'WA', 11, 'Seattle, Washington — November 2026'],
  ['Tallahassee, FL', 'FL', 11, 'Tallahassee, Florida — November 2026'],
  ['Albuquerque, NM', 'NM', 11, 'Albuquerque, New Mexico — November 2026'],
  ['Chattanooga, TN', 'TN', 11, 'Chattanooga, Tennessee — November 2026'],
  ['Fairfax, VA', 'VA', 11, 'Fairfax, Virginia — November 2026'],
  ['Tampa, FL', 'FL', 11, 'Tampa, Florida — November 2026'],
  ['Texarkana, TX', 'TX', 11, 'Texarkana, Texas — November 2026'],
  ['San Antonio, TX', 'TX', 11, 'San Antonio, Texas — November 2026'],
  ['Buffalo, NY', 'NY', 11, 'Buffalo, New York — November 2026'],
  ['Louisville, KY', 'KY', 11, 'Louisville, Kentucky — November 2026'],
  ['Reno, NV', 'NV', 11, 'Reno, Nevada — November 2026'],
  ['Roswell, NM', 'NM', 11, 'Roswell, New Mexico — November 2026'],
  ['Kenosha, WI', 'WI', 10, 'Kenosha, Wisconsin — October 2026'],
  ['Nashville, TN', 'TN', 10, 'Nashville, Tennessee — October 2026'],
  ['Ocala, FL', 'FL', 10, 'Ocala, Florida — October 2026'],
  ['Oklahoma City, OK', 'OK', 10, 'Oklahoma City, Oklahoma — October 2026'],
  ['Springfield, IL', 'IL', 10, 'Springfield, Illinois — October 2026'],
];
assert.equal(liveLocationFilters.length, 27);
for (const [city, state, month, label] of liveLocationFilters) {
  assert.equal(locationFilterLabel(city, stateDisplayName(state).name, month, 2026), label);
}
assert.deepEqual(parseShowDate('12/4/2026'), { iso: '2026-12-04', month: 12, year: 2026 });
assert.deepEqual(parseShowDate('Thursday, December 4, 2026 3:00 PM'), { iso: '2026-12-04', month: 12, year: 2026 });
assert.equal(parseShowDate('December 2026'), null);
assert.equal(parseShowDate('02/31/2026'), null);
assert.deepEqual(stateDisplayName('TX'), { name: 'Texas', recognized: true });
assert.deepEqual(stateDisplayName('texas'), { name: 'Texas', recognized: true });
assert.deepEqual(stateDisplayName('North Tex'), { name: 'North Tex', recognized: false });
assert.equal(locationSheetId('Dallas, Texas — December 2026') >= 3_000_000_000, true);
assert.notEqual(locationSheetId('Dallas, Texas — December 2026'), DEVELOPMENT_MASTER_SHEET_ID);

function masterRow(cells: Record<number, unknown>): unknown[] {
  const values = Array.from({ length: 28 }, () => '');
  for (const [index, value] of Object.entries(cells)) {
    values[Number(index)] = value as string;
  }
  return values;
}

const header = masterRow({
  0: 'Client ID',
  1: 'Booking ID',
  2: 'Director',
  4: 'State',
  5: 'City',
  7: 'Show date',
  11: 'Client first name',
  12: 'Client last name',
  18: 'Resort ownership',
  19: 'Call center representative',
  20: 'Call center team',
  22: 'CONF/CXL',
  23: 'Tour status',
  24: 'Salesman',
  25: 'Written sales amount',
  26: 'POP/NQ reason',
});

const dallas = masterRow({
  0: 'C-1',
  1: 'B-1',
  2: 'Dana',
  4: 'TX',
  5: 'Dallas, TX',
  7: '12/4/2026',
  11: 'Ann',
  12: 'Lee',
  18: 'Vista',
  19: 'Pat',
  20: 'North',
  22: 'CONF',
  23: 'Yes',
  24: 'Shane',
  25: '$6,400.00',
  26: 'Distance',
  27: 'past the map',
});
const dallasLater = masterRow({
  0: 'C-2',
  1: 'B-2',
  2: 'Dana',
  4: 'Texas',
  5: 'dallas',
  7: '2026-12-18',
  23: 'POP',
  24: 'Shane / Roger',
  25: '500',
});
const austin = masterRow({
  0: 'C-3',
  1: 'B-3',
  2: 'Shane / Dana',
  4: 'Texas',
  5: 'Austin',
  7: 'December 2, 2026',
  23: 'NQ',
  25: '',
});
const duplicateA = masterRow({ 0: 'DUP', 1: 'B-DUP-1', 2: 'Dana', 4: 'TX', 5: 'Dallas', 7: '12/4/2026', 23: 'YES', 25: '10' });
const duplicateB = masterRow({ 0: 'DUP', 1: 'B-DUP-2', 2: 'Dana', 4: 'TX', 5: 'Houston', 7: '12/9/2026', 23: 'YES', 25: '10' });
const missingCity = masterRow({ 0: 'C-4', 1: 'B-4', 4: 'TX', 7: '12/4/2026', 23: 'Yes' });
const badDate = masterRow({ 0: 'C-5', 1: 'B-5', 4: 'TX', 5: 'Dallas', 7: 'December 2026', 23: 'Yes' });
const blankId = masterRow({ 1: 'B-BLANK-A', 4: 'TX', 5: 'Dallas', 7: '12/4/2026' });
const blankBooking = masterRow({
  0: 'C-BLANK-B',
  1: '',
  2: 'Dana',
  4: 'TX',
  5: 'Dallas',
  7: '12/6/2026',
  23: 'YES',
  25: '4299',
});
const otherStatus = masterRow({ 0: 'C-6', 1: 'B-6', 2: 'Dana', 4: 'TX', 5: 'Dallas', 7: '12/5/2026', 23: 'Maybe', 25: '$10.00' });

const parsed = parseDevelopmentMasterSheet([
  [],
  header,
  dallas,
  dallasLater,
  austin,
  duplicateA,
  duplicateB,
  missingCity,
  badDate,
  blankId,
  blankBooking,
  otherStatus,
]);

assert.equal(parsed.headerRows, 1);
assert.equal(parsed.blankRows, 1);
assert.equal(parsed.headerMismatches.length, 0);
assert.deepEqual(parsed.unmappedColumns, []);
assert.equal(parsed.unmappedColumns.includes('W'), false);
assert.equal(parsed.duplicateClientIds, 1);
assert.equal(parsed.missingFields.map((field) => field.field).join(','), 'main phone,event end');
assert.equal(parsed.shows.length, 2);

const dallasShow = parsed.shows.find((show) => show.tab === 'Dallas, Texas — December 2026');
const austinShow = parsed.shows.find((show) => show.tab === 'Austin, Texas — December 2026');
assert.ok(dallasShow);
assert.ok(austinShow);
assert.equal(dallasShow.googleSheetId, DEVELOPMENT_MASTER_SHEET_ID);
assert.notEqual(dallasShow.sheetId, DEVELOPMENT_MASTER_SHEET_ID);
assert.notEqual(dallasShow.sheetId, austinShow.sheetId);
assert.equal(dallasShow.showStart, '2026-12-04');
assert.equal(dallasShow.showEnd, '2026-12-18');
assert.equal(dallasShow.directorName, 'Dana');
assert.equal(dallasShow.headerNote.includes('Presenter'), false);
assert.equal(dallasShow.headerNote, '');
assert.equal(dallasShow.entries[0]?.director, 'Dana');
assert.equal(austinShow.directorName, null);
assert.equal(austinShow.headerNote.includes('not one name'), false);
assert.equal(austinShow.headerNote.includes('blank'), false);
assert.equal(austinShow.entries[0]?.director, 'Shane / Dana');
assert.deepEqual(
  dallasShow.entries.map((entry) => entry.bookingId),
  ['B-1', 'B-2', '', 'B-6'],
);
const observedRows = liveLocationFilters.map(([city, state, month], index) =>
  masterRow({
    0: `L-${index}`,
    1: `LB-${index}`,
    4: state,
    5: city,
    7: month === 12 ? '12/2/2026' : month === 11 ? '11/18/2026' : '10/28/2026',
    23: 'YES',
    25: '$100.00',
  }),
);
const observed = parseDevelopmentMasterSheet(observedRows);
assert.deepEqual(
  observed.shows.map((show) => show.tab).sort(),
  liveLocationFilters.map((item) => item[3]).sort(),
);
assert.equal(observed.shows.length, 27);
assert.equal(observed.shows.every((show) => show.entries.length === 1), true);
assert.equal(observed.duplicateClientIds, 0);
const first = dallasShow.entries[0];
assert.ok(first && first.kind === 'record');
if (first && first.kind === 'record') {
  assert.equal(first.showCode, 'YES');
  assert.equal(first.firstName, 'Ann');
  assert.equal(first.lastName, 'Lee');
  assert.equal(first.location, 'Dallas, Texas');
  assert.equal(first.resortName, 'Vista');
  assert.equal(first.callerName, 'Pat');
  assert.equal(first.team, 'North');
  assert.equal(first.salesman, 'Shane');
  assert.equal(first.salePrice, '$6,400.00');
  assert.equal(first.popNqReason, 'Distance');
  assert.equal(first.confCxl, 'CONF');
  assert.equal(first.email, '');
  assert.equal(first.cell, '');
  assert.equal(first.time, '');
  assert.equal(first.bookingDate, '');
  assert.equal(first.notes, 'past the map');
  assert.equal(first.sectionLabel, null);
  assert.equal(first.columnE, 'C-1');
  assert.equal(JSON.stringify(first).includes('do-not-import'), false);
assert.equal(dallasShow.contexts[0]?.bookingStatus, 'CONF');
assert.equal(dallasShow.contexts.length, dallasShow.entries.length);
assert.equal(
  dallasShow.entries.some((entry) => entry.kind === 'record' && entry.bookingId === '' && entry.salePrice === '4299'),
  true,
);

const measured = summarizeDevelopmentMaster(parsed, '2026-12-09');
assert.equal(measured.bookings, 5);
assert.equal(measured.confirmed, 1);
assert.equal(measured.canceled, 0);
assert.equal(measured.actualTours, 4);
assert.equal(measured.inconsistentAttended, 3);
assert.equal(measured.showRateAboveConfirmed, true);
assert.equal(measured.byLocation.reduce((sum, slice) => sum + slice.bookings, 0), measured.bookings);
assert.equal(measured.byCallCenter.reduce((sum, slice) => sum + slice.bookings, 0), measured.bookings);
assert.equal(measured.byRepresentative.reduce((sum, slice) => sum + slice.bookings, 0), measured.bookings);
assert.equal(measured.byDirector.reduce((sum, slice) => sum + slice.bookings, 0), measured.bookings);
assert.equal(measured.byPeriod.reduce((sum, slice) => sum + slice.bookings, 0), measured.bookings);
assert.equal(measured.reconciliationNotes.some((note) => note.includes('do not match')), false);
assert.equal(measured.unavailable.some((item) => item.name === 'Confirmed paid sales'), true);
assert.equal(measured.formulaNote.includes('Space 44'), true);

const statusRows = [
  masterRow({ 0: 'S-1', 1: 'SB-1', 2: 'Dana', 4: 'TX', 5: 'Dallas, TX', 7: '12/4/2026', 19: 'Pat', 20: 'North', 22: 'CONF', 23: 'YES', 24: 'Shane', 25: '100.00' }),
  masterRow({ 0: 'S-2', 1: 'SB-2', 2: 'Dana', 4: 'TX', 5: 'Dallas, TX', 7: '12/4/2026', 19: 'Pat', 20: 'North', 22: 'CXL', 23: 'YES', 24: 'Shane', 25: '50.00' }),
  masterRow({ 0: 'S-3', 1: 'SB-3', 2: 'Dana', 4: 'TX', 5: 'Dallas, TX', 7: '12/4/2026', 19: 'Jo', 20: 'South', 22: 'Canceled', 23: '', 24: '', 25: '' }),
  masterRow({ 0: 'S-4', 1: 'SB-4', 2: 'Rae', 4: 'TX', 5: 'Dallas, TX', 7: '12/4/2026', 19: '', 20: '', 22: 'Hold', 23: 'POP', 24: 'Shane / Roger', 25: '40' }),
];
const statusParsed = parseDevelopmentMasterSheet(statusRows);
const status = summarizeDevelopmentMaster(statusParsed, '2026-12-09');
assert.equal(status.bookings, 4);
assert.equal(status.confirmed, 1);
assert.equal(status.canceled, 2);
assert.equal(status.unrecognizedStatus, 1);
assert.equal(status.actualTours, 3);
assert.equal(status.attendedAndCanceled, 1);
assert.equal(status.inconsistentAttended, 2);
assert.equal(status.writtenDeals, 3);
assert.equal(status.writtenCents, 19000);
assert.equal(status.showRate, callCenterShowRate({ confirmed: 1, shown: 3, yes: 0, pop: 0, nq: 0, purchases: 0 }));
assert.equal(status.byRepresentative.find((slice) => slice.label === 'Pat')?.bookings, 2);
assert.equal(status.byRepresentative.find((slice) => slice.label === 'Unassigned')?.bookings, 1);
assert.equal(status.byCallCenter.find((slice) => slice.label === 'North')?.confirmed, 1);
assert.equal(status.byDirector.find((slice) => slice.label === 'Rae')?.actualTours, 1);
assert.deepEqual(status.mixedDirectorLocations, ['Dallas, Texas — December 2026']);
assert.equal(status.reconciliationNotes.some((note) => note.includes('more than one director')), false);
const directors = directorReportingCheck(statusParsed);
assert.equal(directors.totalsMatch, true);
assert.equal(directors.mixed.length, 1);
assert.equal(directors.mixed[0]?.showLevelDirector, null);
assert.equal(directors.mixed[0]?.directors.reduce((sum, row) => sum + row.bookings, 0), 4);
assert.equal(directors.mixed[0]?.directors.find((row) => row.name === 'Rae')?.writtenDeals, 1);
assert.equal(directors.mixed[0]?.directors.find((row) => row.name === 'Dana')?.writtenDeals, 2);
const boWillRows = [
  masterRow({ 0: 'BW-1', 1: 'BW-B1', 2: 'Bo', 4: 'TX', 5: 'Dallas, TX', 7: '12/4/2026', 19: 'Pat', 20: 'North', 22: 'CONF', 23: 'YES', 24: 'Shane', 25: '100.00' }),
  masterRow({ 0: 'BW-2', 1: 'BW-B2', 2: 'Will', 4: 'TX', 5: 'Dallas, TX', 7: '12/4/2026', 19: 'Pat', 20: 'North', 22: 'CONF', 23: 'YES', 24: 'Roger', 25: '50.00' }),
  masterRow({ 0: 'BW-3', 1: 'BW-B3', 2: 'Bo', 4: 'TX', 5: 'Dallas, TX', 7: '12/5/2026', 19: 'Jo', 20: 'South', 22: 'CONF', 23: 'POP', 24: 'Shane', 25: '40.00' }),
];
const boWillParsed = parseDevelopmentMasterSheet(boWillRows);
const boWillShow = boWillParsed.shows[0];
assert.ok(boWillShow);
assert.equal(boWillShow.directorName, null);
assert.equal(boWillShow.headerNote, '');
assert.deepEqual(
  boWillShow.entries.map((entry) => entry.director),
  ['Bo', 'Will', 'Bo'],
);
const boWill = summarizeDevelopmentMaster(boWillParsed, '2026-12-09');
assert.equal(boWill.byDirector.find((slice) => slice.label === 'Bo')?.writtenDeals, 2);
assert.equal(boWill.byDirector.find((slice) => slice.label === 'Bo')?.writtenCents, 14000);
assert.equal(boWill.byDirector.find((slice) => slice.label === 'Will')?.writtenDeals, 1);
assert.equal(boWill.byDirector.find((slice) => slice.label === 'Will')?.writtenCents, 5000);
assert.equal(
  (boWill.byDirector.find((slice) => slice.label === 'Bo')?.writtenCents ?? 0) +
    (boWill.byDirector.find((slice) => slice.label === 'Will')?.writtenCents ?? 0),
  boWill.writtenCents,
);
const boWillRecords = boWillParsed.shows.flatMap((show) =>
  show.entries.map((entry, index) => ({
    ...entry,
    director: entry.director ?? show.contexts[index]?.director ?? '',
    spreadsheetId: '1DR0FulcnjbR05-yxhLGG_JHV1Ry328J8Aqzlwnk-BVI',
    sheetId: show.sheetId,
    showName: show.tab,
    showStart: show.showStart,
    showEnd: show.showEnd,
  })),
);
const boWillHeaders = [
  {
    spreadsheetId: '1DR0FulcnjbR05-yxhLGG_JHV1Ry328J8Aqzlwnk-BVI',
    sheetId: boWillShow.sheetId,
    presenterName: null,
    directorName: null,
    headerNote: null,
    headerInspected: true,
  },
];
const boFiltered = buildCallCenterReport({
  records: boWillRecords,
  showSelection: 'combined',
  asOf: '2026-12-09',
  director: 'Bo',
  headers: boWillHeaders,
});
assert.equal(boFiltered.selected.shown, 2);
assert.equal(boFiltered.selected.purchases, 2);
const willFiltered = buildCallCenterReport({
  records: boWillRecords,
  showSelection: 'combined',
  asOf: '2026-12-09',
  director: 'Will',
  headers: boWillHeaders,
});
assert.equal(willFiltered.selected.shown, 1);
assert.equal(willFiltered.selected.purchases, 1);
const boPresenterFiltered = buildCallCenterReport({
  records: boWillRecords,
  showSelection: 'combined',
  asOf: '2026-12-09',
  presenter: 'Bo',
  headers: boWillHeaders,
});
assert.equal(boPresenterFiltered.selected.shown, 2);
assert.equal(boPresenterFiltered.selected.purchases, 2);
assert.equal(status.salesman.find((rep) => rep.name === 'Shane')?.writtenDeals, '5/2');
const representativeReport = buildCallCenterReport({
  records: statusParsed.shows.flatMap((show) =>
    show.entries.map((entry) => ({
      ...entry,
      spreadsheetId: '1DR0FulcnjbR05-yxhLGG_JHV1Ry328J8Aqzlwnk-BVI',
      sheetId: show.sheetId,
      showName: show.tab,
      showStart: show.showStart,
      showEnd: show.showEnd,
    })),
  ),
  showSelection: 'combined',
  asOf: '2026-12-09',
  representative: 'Pat',
});
assert.equal(representativeReport.selected.confirmed, 1);
assert.equal(representativeReport.selected.shown, 2);
assert.equal(representativeReport.representativeNames.includes('Jo'), true);
}
assert.equal(dallasShow.entries[1]?.kind === 'record' && dallasShow.entries[1].showCode, 'POP');
assert.equal(dallasShow.entries[2]?.kind === 'record' && dallasShow.entries[2].showCode, 'YES');
assert.equal(dallasShow.entries[3]?.kind === 'record' && dallasShow.entries[3].showCode, 'Maybe');
assert.equal(parsed.shows.some((show) => show.entries.some((entry) => entry.kind === 'record' && entry.columnE === 'DUP')), false);
assert.equal(parsed.exceptions.some((item) => item.reason.includes('Client ID is duplicated')), true);
assert.equal(parsed.exceptions.some((item) => item.bookingId === 'B-4' && item.reason.includes('city')), true);
assert.equal(parsed.exceptions.some((item) => item.bookingId === 'B-5' && item.reason.includes('not a single calendar date')), true);
assert.equal(parsed.exceptions.some((item) => item.reason.includes('Client ID is blank')), true);
assert.equal(JSON.stringify(parsed).includes('Ann'), true);
assert.equal(JSON.stringify(parsed.exceptions).includes('Ann'), false);

const labeled = parseDevelopmentMasterSheet([
  masterRow({ 0: 'Row ID', 1: 'Booking ID', 2: 'Rep', 4: 'State', 5: 'City', 7: 'Event Start', 22: 'Conf/Cxl', 23: 'Show' }),
  masterRow({ 0: 'R-1', 1: 'RB-1', 2: 'Dana', 4: 'TX', 5: 'Dallas', 7: '12/4/2026', 9: 'Wednesday 3PM', 21: '11/1/2026', 22: 'CONF', 23: 'YES' }),
]);
assert.equal(labeled.headerRows, 1);
assert.equal(labeled.shows[0]?.entries.length, 1);
assert.equal(labeled.headerMismatches.some((line) => line.includes('Column C')), false);
assert.equal(labeled.shows[0]?.entries[0]?.director, 'Dana');
assert.equal(labeled.shows[0]?.entries[0]?.kind === 'record' && labeled.shows[0].entries[0].sectionLabel, 'Wednesday 3PM');
assert.equal(labeled.shows[0]?.entries[0]?.kind === 'record' && labeled.shows[0].entries[0].bookingDate, '11/1/2026');

const mismatched = parseDevelopmentMasterSheet([
  masterRow({ 0: 'Client ID', 7: 'Event day', 4: 'State', 5: 'City' }),
  masterRow({ 0: 'C-9', 1: 'B-9', 4: 'OK', 5: 'Tulsa', 7: '1/2/2026', 23: 'nq' }),
]);
assert.equal(mismatched.headerMismatches.some((line) => line.includes('Column H')), true);
assert.equal(mismatched.shows[0]?.tab, 'Tulsa, Oklahoma — January 2026');
assert.equal(mismatched.shows[0]?.entries[0]?.kind === 'record' && mismatched.shows[0].entries[0].showCode, 'NQ');

const valuesUrl = developmentMasterValuesUrl('A1:AA20');
assert.equal(valuesUrl.includes(DEVELOPMENT_MASTER_SPREADSHEET_ID), true);
assert.equal(valuesUrl.includes(encodeURIComponent(`'${DEVELOPMENT_MASTER_TAB}'!A1:AA20`)), true);
assert.equal(valuesUrl.includes('FORMATTED_VALUE'), true);
assert.equal(valuesUrl.includes('batchUpdate'), false);
assert.equal(valuesUrl.includes(MANIFEST_SPREADSHEET_ID), false);

assert.equal(readDevelopmentMasterPreviewAction({ action: 'preview-development-master' }), true);
assert.equal(readDevelopmentMasterPreviewAction({ action: 'preview-development-master', sheetId: 1 }), false);
assert.equal(readManifestPaySave({ spreadsheetId: DEVELOPMENT_MASTER_SPREADSHEET_ID }).ok, false);
assert.equal(
  readManifestPaySave({
    spreadsheetId: DEVELOPMENT_MASTER_SPREADSHEET_ID,
    sheetId: 3_000_000_003,
    showName: 'Dallas, Texas — December 2026',
    bookingId: '',
    paidOffCount: 0,
    mortgagedCount: 1,
    creditCardPreauthorization: false,
    checkOvernightedBeforeFriday: false,
    rescissionCleared: false,
  }).ok,
  true,
);

const { privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
const pem = privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();
const serviceAccountJson = JSON.stringify({ client_email: 'preview@example.com', private_key: pem });

type Call = { method: string; url: string; body: string };
function googleHarness(metadata: unknown, values: unknown) {
  const calls: Call[] = [];
  const logs: string[] = [];
  const fetchImpl: typeof fetch = async (input, init) => {
    const url = String(input);
    const method = init?.method ?? 'GET';
    const body = typeof init?.body === 'string' ? init.body : '';
    calls.push({ method, url, body });
    if (url.endsWith('/rest/v1/rpc/current_employee')) {
      return Response.json([{ roles: ['admin'] }]);
    }
    if (url.includes('oauth2.googleapis.com')) {
      assert.equal(body.includes('BEGIN PRIVATE KEY'), false);
      assert.equal(body.includes(DEVELOPMENT_MASTER_SPREADSHEET_ID), false);
      return Response.json({ access_token: 'ya29.test' });
    }
    if (url.includes('/values/')) {
      assert.equal(method, 'GET');
      assert.equal(url.includes(DEVELOPMENT_MASTER_SPREADSHEET_ID), true);
      assert.equal(decodeURIComponent(url).includes(`'${DEVELOPMENT_MASTER_TAB}'!`), true);
      return Response.json(values);
    }
    assert.equal(method, 'GET');
    assert.equal(url.includes(DEVELOPMENT_MASTER_SPREADSHEET_ID), true);
    assert.equal(url.includes(MANIFEST_SPREADSHEET_ID), false);
    return Response.json(metadata);
  };
  return {
    calls,
    logs,
    run(bodyText = '{"action":"preview-development-master"}') {
      return dispatchManifestRequest({
        method: 'POST',
        authorization: 'Bearer user-token',
        bodyText,
        supabaseUrl: 'https://example.supabase.co',
        supabaseAnonKey: 'anon-key',
        serviceRoleKey: 'service-key',
        serviceAccountJson,
        fetchImpl,
        nowMs: 1_700_000_000_000,
        manifestSource: 'master',
        log(stage: PreviewLogStage, summary?: string) {
          logs.push(summary ? `${stage} ${summary}` : stage);
        },
      });
    },
  };
}

const metadata = {
  sheets: [
    { properties: { sheetId: 1, title: 'Settings', sheetType: 'GRID', gridProperties: { rowCount: 5, columnCount: 2 } } },
    {
      properties: {
        sheetId: DEVELOPMENT_MASTER_SHEET_ID,
        title: DEVELOPMENT_MASTER_TAB,
        sheetType: 'GRID',
        gridProperties: { rowCount: 20, columnCount: 30 },
      },
    },
  ],
};
const preview = googleHarness(metadata, { values: [header, dallas, duplicateA, duplicateB] });
const previewResult = await preview.run();
assert.equal(previewResult.status, 200);
if (!('readOnly' in previewResult.body) || previewResult.body.readOnly !== true) {
  assert.fail('expected a read-only development preview');
}
assert.equal(previewResult.body.spreadsheetId, DEVELOPMENT_MASTER_SPREADSHEET_ID);
assert.equal(previewResult.body.sheetId, DEVELOPMENT_MASTER_SHEET_ID);
assert.equal(previewResult.body.shows.length, 1);
assert.equal(previewResult.body.shows[0]?.tab, 'Dallas, Texas — December 2026');
assert.equal(previewResult.body.shows[0]?.presenterName, previewResult.body.shows[0]?.directorName);
assert.equal(previewResult.body.shows[0]?.teamLeadCell, null);
assert.equal(previewResult.body.duplicateClientIds, 1);
assert.equal(previewResult.body.writtenDealCount, 1);
assert.equal(previewResult.body.writtenSaleCents, 640000);
assert.equal(previewResult.body.missingFields.some((field) => field.field === 'CONF/CXL'), false);
assert.equal(previewResult.body.performance.bookings, 1);
assert.equal(previewResult.body.performance.confirmed, 1);
assert.equal(previewResult.body.performance.actualTours, 1);
assert.equal(previewResult.body.performance.writtenDeals, previewResult.body.writtenDealCount);
assert.equal(previewResult.body.performance.writtenCents, previewResult.body.writtenSaleCents);
assert.equal(previewResult.body.performance.showRate, '100.00%');
assert.equal(previewResult.body.performance.inconsistentAttended, 0);
assert.equal(preview.calls.some((call) => call.method !== 'GET' && call.method !== 'POST'), false);
assert.equal(preview.calls.some((call) => call.url.includes('batchUpdate') || call.url.includes(':batchUpdate')), false);
assert.deepEqual(
  preview.calls.filter((call) => call.url.includes('/rest/v1/')).map((call) => call.url),
  ['https://example.supabase.co/rest/v1/rpc/current_employee'],
);
assert.equal(preview.logs.join(' ').includes('Ann'), false);
assert.equal(preview.logs.join(' ').includes('BEGIN PRIVATE KEY'), false);
assert.equal(interpretManifestPreview(previewResult.body).status, 'invalid');

const wrongTab = googleHarness(
  {
    sheets: [
      {
        properties: {
          sheetId: DEVELOPMENT_MASTER_SHEET_ID,
          title: 'Sheet1',
          sheetType: 'GRID',
          gridProperties: { rowCount: 10, columnCount: 27 },
        },
      },
    ],
  },
  { values: [dallas] },
);
const wrongTabResult = await wrongTab.run();
assert.equal(wrongTabResult.status, 502);
assert.equal(wrongTab.calls.some((call) => call.url.includes('/values/')), false);

const refusedFetch: typeof fetch = async () =>
  new Response(JSON.stringify({ error: 'unreachable' }), { status: 503 });
const importResult = await runManifestWrittenDealImport({
  method: 'POST',
  authorization: 'Bearer user-token',
  supabaseUrl: 'https://example.supabase.co',
  supabaseAnonKey: 'anon-key',
  serviceRoleKey: 'service-key',
  serviceAccountJson,
  fetchImpl: refusedFetch,
  manifestSource: 'development-master',
  log() {},
});
// Development-master import/sync is writable; a dead network is not the old read-only 409.
assert.notEqual(importResult.status, 409);
assert.equal('error' in importResult.body, true);
const syncResult = await runManifestReportSync(
  {
    method: 'POST',
    authorization: null,
    supabaseUrl: 'https://example.supabase.co',
    supabaseAnonKey: 'anon-key',
    serviceRoleKey: 'service-key',
    serviceAccountJson,
    fetchImpl: refusedFetch,
    manifestSource: 'development-master',
    scheduler: true,
    log() {},
  },
  'schedule',
);
assert.notEqual(syncResult.status, 409);
assert.equal('error' in syncResult.body, true);

const switchedCalls: string[] = [];
const switched = await runManifestPreview({
  method: 'POST',
  authorization: 'Bearer user-token',
  supabaseUrl: 'https://example.supabase.co',
  supabaseAnonKey: 'anon-key',
  serviceRoleKey: 'service-key',
  serviceAccountJson,
  manifestSource: 'development-master',
  fetchImpl: async (input) => {
    const url = String(input);
    switchedCalls.push(url);
    if (url.endsWith('/rest/v1/rpc/current_employee')) {
      return Response.json([{ roles: ['admin'] }]);
    }
    if (url.includes('/rest/v1/master_manifest')) {
      return Response.json([
        {
          row_id: 'C-1',
          booking_id: 'B-1',
          rep: 'Dana',
          manifest: 'Master',
          spreadsheet_id: DEVELOPMENT_MASTER_SPREADSHEET_ID,
          sheet_id: locationSheetId('Dallas, Texas — December 2026'),
          event_name: 'Dallas, Texas — December 2026',
          event_start: '2026-12-04',
          event_end: '2026-12-04',
          session: '',
          source_row: 2,
          first_name: 'Ann',
          last_name: 'Lee',
          email: '',
          main_phone: '',
          cell: '',
          location: 'Dallas, Texas',
          appointment_time: '',
          resort_name: '',
          caller_name: '',
          team: '',
          booking_date: '',
          conf_cxl: 'CONF',
          show_code: 'YES',
          salesman: 'Shane',
          amount: '$6,400.00',
          pop_nq_reason: '',
          notes: '',
          synced_at: '2026-12-09T12:00:00.000+00:00',
        },
      ]);
    }
    return new Response('unexpected', { status: 500 });
  },
  log() {},
});
assert.equal(switched.status, 200);
assert.equal(switchedCalls.some((url) => url.includes('/rest/v1/master_manifest')), true);
assert.equal(switchedCalls.some((url) => url.includes(MANIFEST_SPREADSHEET_ID)), false);
assert.equal(switchedCalls.some((url) => url.includes('googleapis.com')), false);
if ('readOnly' in switched.body) {
  assert.fail('pay/admin preview from master_manifest is writable path data, not the diagnostic Google preview');
}
assert.equal(switched.body.spreadsheetId, DEVELOPMENT_MASTER_SPREADSHEET_ID);

const storedDeal = (patch: Partial<StoredDeal>): StoredDeal => ({
  spreadsheetId: 'sheet-book',
  sheetId: 10,
  bookingId: 'B-1',
  cents: 10000,
  showCode: 'YES',
  salesman: 'Shane',
  status: 'canceled',
  paid: false,
  hasCorrection: false,
  hasPayInput: false,
  showName: 'Stored show',
  ...patch,
});
const candidate = {
  sourceRow: 2,
  spreadsheetId: 'sheet-book',
  sheetId: 10,
  bookingId: 'B-1',
  cents: 10000,
  showCode: 'YES',
  salesman: 'Shane',
  weekEnd: '2026-11-20',
  callerBlank: false,
};
const dryRun = planDevelopmentMasterImport({
  candidates: [
    candidate,
    { ...candidate, bookingId: 'B-2', cents: 5000, weekEnd: '2026-11-20' },
    { ...candidate, bookingId: 'B-locked-new', cents: 3000, weekEnd: '2026-11-20' },
    { ...candidate, bookingId: 'B-3', cents: 4000, salesman: 'Taylor W Kolsen', weekEnd: '2026-12-04', callerBlank: true },
    { ...candidate, bookingId: 'B-4', cents: 2500, salesman: 'Roger', weekEnd: '2026-12-04' },
    { ...candidate, bookingId: '', weekEnd: '2026-12-04' },
    { ...candidate, bookingId: 'B-5', cents: 8000, weekEnd: '2026-12-04' },
    { ...candidate, bookingId: 'B-5', sourceRow: 9, cents: 8000, weekEnd: '2026-12-04' },
  ],
  stored: [
    storedDeal({}),
    storedDeal({ bookingId: 'B-2', cents: 4500 }),
    storedDeal({ bookingId: 'B-4', cents: 2000, salesman: 'Shane' }),
    storedDeal({ bookingId: 'B-9', status: 'paid_in_full', paid: true, hasPayInput: true }),
  ],
  lockedSheetIds: new Set<number>(),
  lockedWeekEnds: new Set(['2026-11-20']),
  mappingCounts: new Map([['Shane', 2]]),
  multipleDirectorLocations: ['Joplin, Missouri — November 2026'],
  expectedDeals: 8,
  expectedCents: 10000 + 5000 + 3000 + 4000 + 2500 + 10000 + 8000 + 8000,
});
assert.equal(dryRun.unchanged, 0);
assert.equal(dryRun.updated, 1);
assert.equal(dryRun.skippedLocked, 2);
assert.equal(dryRun.inserted, 1);
assert.equal(dryRun.insertedOnLockedWeek, 0);
assert.equal(dryRun.blockedLockedAdditions, 1);
assert.equal(dryRun.sameSourceMatches, 3);
assert.equal(dryRun.skippedUnidentified, 1);
assert.equal(dryRun.skippedDuplicate, 2);
assert.equal(dryRun.keptStoredDeals, 1);
assert.equal(dryRun.paidPreserved, 1);
assert.equal(dryRun.payInputsPreserved, 1);
assert.equal(dryRun.missingCallCenterRepresentatives, 1);
assert.equal(dryRun.unresolvedAssignments > 0, true);
assert.equal(dryRun.ambiguousNames.some((flag) => flag.name === 'Taylor W Kolsen'), true);
assert.deepEqual(dryRun.multipleDirectorLocations, ['Joplin, Missouri — November 2026']);
assert.equal(dryRun.reportTotalsMatch, true);
assert.equal(dryRun.statusPreserved.find((row) => row.status === 'canceled')?.deals, 3);
assert.equal(dryRun.absentFromManifest, 1);
assert.equal(dryRun.historicalInserts, 0);
assert.equal(dryRun.blockedLockedAdditions, 1);
const historical = planDevelopmentMasterImport({
  candidates: [
    candidate,
    { ...candidate, bookingId: 'B-locked-new', cents: 3000, weekEnd: '2026-11-20' },
    { ...candidate, bookingId: 'B-open', cents: 4000, weekEnd: '2026-12-04' },
  ],
  stored: [storedDeal({ cents: 10000 }), storedDeal({ bookingId: 'B-9', showName: 'MO 7/1-7/2', cents: 5000 })],
  lockedSheetIds: new Set<number>(),
  lockedWeekEnds: new Set(['2026-11-20']),
  mappingCounts: new Map(),
  oneTimeHistoricalImport: true,
  multipleDirectorLocations: [],
  expectedDeals: 3,
  expectedCents: 17000,
});
assert.equal(historical.historicalInserts, 1);
assert.equal(historical.historicalInsertCents, 3000);
assert.equal(historical.inserted, 1);
assert.equal(historical.insertCents, 4000);
assert.equal(historical.updated, 0);
assert.equal(historical.blockedLockedAdditions, 0);
assert.equal(historical.expectedDealsAfterImport, 4);
assert.equal(historical.expectedCentsAfterImport, 22000);
assert.equal(historical.preservedStoredCents, 15000);

const crossRun = planDevelopmentMasterImport({
  candidates: [
    { ...candidate, spreadsheetId: 'other-book', sheetId: 99, bookingId: 'B-1', weekEnd: '2026-11-20' },
    { ...candidate, spreadsheetId: 'other-book', sheetId: 99, bookingId: 'B-new', cents: 3000, weekEnd: '2026-11-20' },
    { ...candidate, spreadsheetId: 'other-book', sheetId: 99, bookingId: 'B-open', cents: 4000, salesman: 'Ada Lovelace', weekEnd: '2026-12-04' },
    { ...candidate, spreadsheetId: 'other-book', sheetId: 99, bookingId: 'B-part', cents: 1000, salesman: 'Ada', weekEnd: '2026-12-04' },
  ],
  stored: [storedDeal({}), storedDeal({ bookingId: 'B-old', showName: 'MO 7/1-7/2', cents: 100 })],
  lockedSheetIds: new Set<number>(),
  lockedWeekEnds: new Set(['2026-11-20']),
  mappingCounts: new Map(),
  employees: [
    { code: 'A1', givenName: 'Ada', familyName: 'Lovelace', displayName: 'Ada Lovelace' },
    { code: 'A2', givenName: 'Ada', familyName: 'King', displayName: 'Ada King' },
  ],
  manifestBookingIds: ['B-1', 'B-new', 'B-open', 'B-part', 'B-old'],
  multipleDirectorLocations: [],
  expectedDeals: 4,
  expectedCents: 10000 + 3000 + 4000 + 1000,
});
assert.equal(crossRun.crossSpreadsheetMatches, 1);
assert.equal(crossRun.crossSheetMatches, 1);
assert.equal(crossRun.skippedLocked, 1);
assert.equal(crossRun.blockedLockedAdditions, 1);
assert.equal(crossRun.inserted, 2);
assert.equal(crossRun.absentFromManifest, 0);
assert.equal(crossRun.onManifestNotWritten, 1);
assert.equal(crossRun.exactAssignments.find((row) => row.name === 'Ada Lovelace')?.employeeCode, 'A1');
assert.equal(crossRun.confirmationRequired.some((row) => row.name === 'Ada' && row.reason.includes('part of an employee record')), true);
assert.equal(classifySalesmanToken('K', [{ code: 'A1', givenName: 'Kay', familyName: 'Lee', displayName: 'Kay Lee' }]).outcome, 'unresolved');
assert.equal(classifySalesmanToken('Collin', []).outcome, 'unresolved');
const fairfaxSheet = parseDevelopmentMasterSheet([
  header,
  masterRow({ 0: 'F-1', 1: 'FB-1', 4: 'VA', 5: 'Fairfax, VA', 7: '11/11/2026', 22: 'CONF', 23: 'YES', 24: 'C/W/K', 25: '300' }),
  masterRow({ 0: 'F-2', 1: 'FB-2', 4: 'VA', 5: 'Fairfax, VA', 7: '11/12/2026', 22: 'CONF', 23: 'YES', 24: 'Taylor / Taylor W', 25: '900' }),
  masterRow({ 0: 'F-3', 1: 'FB-3', 4: 'VA', 5: 'Fairfax, VA', 7: '11/20/2026', 22: 'CONF', 23: 'YES', 24: 'C/W/K', 25: '300' }),
]);
const fairfaxSummary = summarizeDevelopmentMaster(fairfaxSheet, '2026-12-09');
assert.equal(fairfaxSummary.writtenCents, 150000);
assert.equal(fairfaxSummary.roadShowCents, 150000);
assert.equal(fairfaxSummary.unallocatedWrittenCents, 30000);
assert.equal(fairfaxSummary.salesman.some((rep) => rep.name === 'Collin'), true);
assert.equal(fairfaxSummary.salesman.some((rep) => rep.name === 'Taylor'), true);
assert.equal(fairfaxSummary.salesman.some((rep) => rep.name === 'Taylor W'), true);
assert.equal(fairfaxSummary.salesman.some((rep) => rep.name === 'C'), false);
assert.equal(classifySalesmanToken('Taylor W', []).outcome, 'unresolved');
assert.equal(classifySalesmanToken('Taylor', [{ code: 'T1', givenName: 'Taylor', familyName: 'West', displayName: 'Taylor West' }]).outcome, 'confirmation');
assert.equal(classifySalesmanToken("C'", []).outcome, 'unresolved');
assert.deepEqual(planDevelopmentMasterImport({
  candidates: [{ ...candidate, bookingId: 'Y-1', salesman: 'c/w/k', weekEnd: '2026-12-04', cents: 3000 }],
  stored: [],
  lockedSheetIds: new Set<number>(),
  lockedWeekEnds: new Set<string>(),
  mappingCounts: new Map(),
  employees: [],
  multipleDirectorLocations: [],
  expectedDeals: 1,
  expectedCents: 3000,
}).unresolvedNames.map((row) => row.name).sort(), ['C', 'K', 'W']);
const spelling = planDevelopmentMasterImport({
  candidates: [
    { ...candidate, bookingId: 'N-1', salesman: 'Kyle', weekEnd: '2026-12-04' },
    { ...candidate, bookingId: 'N-2', salesman: 'kyle', weekEnd: '2026-12-04' },
  ],
  stored: [],
  lockedSheetIds: new Set<number>(),
  lockedWeekEnds: new Set(),
  mappingCounts: new Map(),
  employees: [],
  multipleDirectorLocations: [],
  expectedDeals: 2,
  expectedCents: 20000,
});
assert.equal(spelling.confirmationRequired.some((row) => row.name.toLocaleLowerCase('en-US').includes('kyle')), false);
assert.equal(spelling.unresolvedNames.find((row) => row.name === 'Kyle')?.deals, 2);

console.log('development_master_checks_passed');
