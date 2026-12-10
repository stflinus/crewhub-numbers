/**
 * Report measures for a parsed development Master tab.
 * Counts use the recorded call-center and road-rep rules. No office status is assumed.
 */
import { reportingWeekContaining } from '@crewhub/lib/expense-week.ts';
import {
  UNASSIGNED_CALL_CENTER_TEAM,
  averageWrittenSale,
  buildCallCenterReport,
  buildShowReport,
  callCenterRepresentativeName,
  callCenterShare,
  callCenterShowRate,
  callCenterTeamName,
  formatCents,
  formatPercent,
  formatRational,
  formatRationalCents,
  isConfirmedAppointment,
  salePriceCents,
  showInYearToDate,
  unavailableReportMetrics,
  type ShowTaggedRecord,
} from '@crewhub/lib/show-report.ts';
import {
  DEVELOPMENT_MASTER_SPREADSHEET_ID,
  type DevelopmentMasterParse,
  type DevelopmentMasterShow,
} from './development-master-sheet.ts';

export type MasterPerformanceSlice = {
  label: string;
  bookings: number;
  confirmed: number;
  canceled: number;
  blankStatus: number;
  unrecognizedStatus: number;
  actualTours: number;
  yes: number;
  pop: number;
  nq: number;
  writtenDeals: number;
  writtenCents: number;
  purchases: number;
  showRate: string | null;
  closingPercentage: string | null;
  purchasePercentage: string | null;
  inconsistent: number;
};

export type MasterSalesmanSlice = {
  name: string;
  tours: string;
  writtenDeals: string;
  writtenSales: string;
  closePercentage: string;
  yesClosePercentage: string;
  popClosePercentage: string;
  nqClosePercentage: string;
  popPercentage: string;
  nqPercentage: string;
};

export type DevelopmentMasterPerformance = {
  asOf: string;
  bookings: number;
  confirmed: number;
  canceled: number;
  blankStatus: number;
  unrecognizedStatus: number;
  actualTours: number;
  yes: number;
  pop: number;
  nq: number;
  writtenDeals: number;
  writtenCents: number;
  writtenSales: string;
  purchases: number;
  showRate: string | null;
  closingPercentage: string | null;
  purchasePercentage: string | null;
  yesPercentage: string | null;
  popPercentage: string | null;
  nqPercentage: string | null;
  averageWrittenSale: string | null;
  inconsistentAttended: number;
  attendedAndCanceled: number;
  showRateAboveConfirmed: boolean;
  bookingStatusValues: { value: string; count: number }[];
  attendanceValues: { value: string; count: number }[];
  inconsistentExamples: { sourceRow: number; location: string; reason: string }[];
  byCallCenter: MasterPerformanceSlice[];
  byRepresentative: MasterPerformanceSlice[];
  byDirector: MasterPerformanceSlice[];
  byLocation: MasterPerformanceSlice[];
  byPeriod: MasterPerformanceSlice[];
  salesman: MasterSalesmanSlice[];
  roadShowTours: number;
  roadShowDeals: number;
  roadShowCents: number;
  roadClosePercentage: string | null;
  unallocatedWrittenCents: number;
  blankSalesmanTours: number;
  mixedDirectorLocations: string[];
  yearToDate: { bookings: number; confirmed: number; actualTours: number; purchases: number; showRate: string | null };
  reconciliationNotes: string[];
  unavailable: { name: string; needs: string }[];
  formulaNote: string;
};

type Bucket = Omit<
  MasterPerformanceSlice,
  'label' | 'showRate' | 'closingPercentage' | 'purchasePercentage'
>;

function emptyBucket(): Bucket {
  return {
    bookings: 0,
    confirmed: 0,
    canceled: 0,
    blankStatus: 0,
    unrecognizedStatus: 0,
    actualTours: 0,
    yes: 0,
    pop: 0,
    nq: 0,
    writtenDeals: 0,
    writtenCents: 0,
    purchases: 0,
    inconsistent: 0,
  };
}

function salesmanTokenCount(source: string): number {
  const trimmed = source.trim();
  return trimmed === '' ? 0 : trimmed.split(/[/\\&]/).length;
}

export function isCanceledBooking(value: string): boolean {
  const status = value.trim().toUpperCase();
  return status.startsWith('CXL') || status.startsWith('CANC');
}

function shortValue(value: string): string {
  const trimmed = value.trim();
  return trimmed.length > 24 ? 'Value longer than 24 characters' : trimmed === '' ? '(blank)' : trimmed;
}

function addCount(counts: Map<string, number>, value: string): void {
  const key = shortValue(value);
  counts.set(key, (counts.get(key) ?? 0) + 1);
}

function listed(counts: Map<string, number>): { value: string; count: number }[] {
  return [...counts.entries()]
    .map(([value, count]) => ({ value, count }))
    .sort((left, right) => right.count - left.count || left.value.localeCompare(right.value));
}

function finish(label: string, bucket: Bucket): MasterPerformanceSlice {
  const rate = callCenterShowRate({
    confirmed: bucket.confirmed,
    shown: bucket.actualTours,
    yes: bucket.yes,
    pop: bucket.pop,
    nq: bucket.nq,
    purchases: bucket.purchases,
  });
  return {
    label,
    ...bucket,
    showRate: rate,
    closingPercentage: bucket.actualTours === 0 ? null : formatPercent({ n: bucket.writtenDeals, d: 1 }, { n: bucket.actualTours, d: 1 }),
    purchasePercentage: callCenterShare(bucket.purchases, bucket.actualTours),
  };
}

function sortSlices(slices: MasterPerformanceSlice[]): MasterPerformanceSlice[] {
  const unassigned = slices.filter((slice) => slice.label === UNASSIGNED_CALL_CENTER_TEAM);
  const named = slices
    .filter((slice) => slice.label !== UNASSIGNED_CALL_CENTER_TEAM)
    .sort((left, right) => left.label.localeCompare(right.label));
  return [...named, ...unassigned];
}

function addSlice(groups: Map<string, Bucket>, label: string, apply: (bucket: Bucket) => void): void {
  const bucket = groups.get(label) ?? emptyBucket();
  apply(bucket);
  groups.set(label, bucket);
}

function taggedRecords(shows: readonly DevelopmentMasterShow[]): ShowTaggedRecord[] {
  return shows.flatMap((show) =>
    show.entries.map((entry, index) => ({
      ...entry,
      // Column C director/podium for this tour. Context fills any older entry that omitted it.
      director: entry.director ?? show.contexts[index]?.director ?? '',
      spreadsheetId: DEVELOPMENT_MASTER_SPREADSHEET_ID,
      sheetId: show.sheetId,
      showName: show.tab,
      showStart: show.showStart,
      showEnd: show.showEnd,
      eventDate: show.contexts[index]?.showDate ?? null,
    })),
  );
}

export function summarizeDevelopmentMaster(parsed: DevelopmentMasterParse, asOf: string): DevelopmentMasterPerformance {
  const total = emptyBucket();
  const yearToDate = emptyBucket();
  const teams = new Map<string, Bucket>();
  const representatives = new Map<string, Bucket>();
  const directors = new Map<string, Bucket>();
  const locations = new Map<string, Bucket>();
  const periods = new Map<string, Bucket>();
  const bookingStatusValues = new Map<string, number>();
  const attendanceValues = new Map<string, number>();
  const inconsistentExamples: DevelopmentMasterPerformance['inconsistentExamples'] = [];
  const mixedDirectorLocations: string[] = [];
  let attendedAndCanceled = 0;
  let blankSalesmanTours = 0;
  const notes: string[] = [];

  for (const show of parsed.shows) {
    if (show.entries.length !== show.contexts.length) {
      notes.push(`${show.tab} could not be reconciled because its row context does not match its bookings.`);
      continue;
    }
    const directorValues = new Set(show.contexts.map((context) => context.director));
    if (directorValues.size > 1) {
      mixedDirectorLocations.push(show.tab);
    }
    show.entries.forEach((entry, index) => {
      const context = show.contexts[index];
      if (!context || entry.kind !== 'record') {
        return;
      }
      const confirmed = isConfirmedAppointment(entry.confCxl);
      const canceled = isCanceledBooking(entry.confCxl);
      const blankStatus = entry.confCxl.trim() === '';
      const unrecognized = !confirmed && !canceled && !blankStatus;
      const attended = entry.showCode === 'YES' || entry.showCode === 'POP' || entry.showCode === 'NQ';
      const cents = salePriceCents(entry.salePrice);
      const purchase = attended && cents !== null;
      const written = purchase && salesmanTokenCount(entry.salesman) <= 4;
      const inconsistent = attended && !confirmed;
      if (attended && entry.salesman.trim() === '') {
        blankSalesmanTours += 1;
      }
      if (attended && canceled) {
        attendedAndCanceled += 1;
      }
      addCount(bookingStatusValues, entry.confCxl);
      addCount(attendanceValues, context.attendance);
      let period = 'Week not assigned';
      try {
        const week = reportingWeekContaining(context.showDate);
        period = `${week.weekStart} — ${week.weekEnd}`;
      } catch {
        period = 'Week not assigned';
      }
      const apply = (bucket: Bucket) => {
        bucket.bookings += 1;
        if (confirmed) bucket.confirmed += 1;
        if (canceled) bucket.canceled += 1;
        if (blankStatus) bucket.blankStatus += 1;
        if (unrecognized) bucket.unrecognizedStatus += 1;
        if (!attended) return;
        bucket.actualTours += 1;
        if (entry.showCode === 'YES') bucket.yes += 1;
        if (entry.showCode === 'POP') bucket.pop += 1;
        if (entry.showCode === 'NQ') bucket.nq += 1;
        if (purchase && cents !== null) {
          bucket.purchases += 1;
        }
        if (written && cents !== null) {
          bucket.writtenDeals += 1;
          bucket.writtenCents += cents;
        }
        if (inconsistent) bucket.inconsistent += 1;
      };
      apply(total);
      if (showInYearToDate(show.showStart, asOf)) {
        apply(yearToDate);
      }
      addSlice(teams, callCenterTeamName(entry.team), apply);
      addSlice(representatives, callCenterRepresentativeName(entry.callerName), apply);
      addSlice(directors, context.director === '' ? UNASSIGNED_CALL_CENTER_TEAM : context.director, apply);
      addSlice(locations, show.tab, apply);
      addSlice(periods, period, apply);
      if (inconsistent && inconsistentExamples.length < 20) {
        inconsistentExamples.push({
          sourceRow: entry.sourceRow,
          location: show.tab,
          reason: canceled
            ? 'Actual attendance is YES, POP, or NQ and column W is a canceled booking.'
            : 'Actual attendance is YES, POP, or NQ and column W is not CONF.',
        });
      }
    });
  }

  const records = taggedRecords(parsed.shows);
  const headers = parsed.shows.map((show) => ({
    spreadsheetId: DEVELOPMENT_MASTER_SPREADSHEET_ID,
    sheetId: show.sheetId,
    // Provisional: show-level presenter/director when unanimous; filters use per-tour column C.
    presenterName: show.directorName,
    directorName: show.directorName,
    headerNote: show.headerNote,
    headerInspected: true,
  }));
  const callCenter = buildCallCenterReport({ records, showSelection: 'combined', asOf, team: null, headers });
  const year = buildCallCenterReport({ records, showSelection: 'ytd', asOf, team: null, headers });
  const road = buildShowReport({
    records,
    mappings: [],
    rep: null,
    teamId: null,
    teamLeads: Object.fromEntries(parsed.shows.map((show) => [`${DEVELOPMENT_MASTER_SPREADSHEET_ID}:${show.sheetId}`, ''])),
    showSelection: 'combined',
    asOf,
    outsideColumnRows: [],
    coverage: null,
    headers,
    officeStatus: 'unavailable',
  });
  if (callCenter.selected.confirmed !== total.confirmed || callCenter.selected.shown !== total.actualTours || callCenter.selected.purchases !== total.purchases) {
    notes.push('Call-center totals do not match the Master booking totals.');
  }
  if (road.reconciliation.tours !== total.actualTours) {
    notes.push('Road-rep attended tours do not match actual tours.');
  }
  if (road.reconciliation.deals !== total.purchases) {
    notes.push('Road-rep written deals include rows the call-center purchase count does not, or the reverse.');
  }
  if (total.writtenDeals !== total.purchases) {
    notes.push('Some attended rows have a sale amount and more than four salesman names. They stay in the road-rep show total and are excluded from imported written deals.');
  }
  for (const [label, count] of [
    ['call center', teams],
    ['representative', representatives],
    ['director', directors],
    ['location', locations],
    ['reporting period', periods],
  ] as const) {
    const bookings = [...count.values()].reduce((sum, bucket) => sum + bucket.bookings, 0);
    const cents = [...count.values()].reduce((sum, bucket) => sum + bucket.writtenCents, 0);
    if (bookings !== total.bookings || cents !== total.writtenCents) {
      notes.push(`${label} slices do not add back to the Master totals.`);
    }
  }
  if (year.selected.confirmed !== yearToDate.confirmed || year.selected.shown !== yearToDate.actualTours || year.selected.purchases !== yearToDate.purchases) {
    notes.push('Year-to-date call-center totals do not match the Master rows inside that period.');
  }
  if (yearToDate.bookings !== total.bookings) {
    notes.push(`Year-to-date through ${asOf} does not include every placed booking. A location is included from its earliest show date.`);
  }
  if (road.teams.length > 0) {
    notes.push('A road team was derived from the call-center team. That is not allowed.');
  }

  const shareOrUnavailable = (part: number, whole: number): string | null => (whole === 0 ? null : formatPercent({ n: part, d: 1 }, { n: whole, d: 1 }));
  const average = averageWrittenSale({
    tours: { n: total.actualTours, d: 1 },
    yesTours: { n: total.yes, d: 1 },
    popTours: { n: total.pop, d: 1 },
    nqTours: { n: total.nq, d: 1 },
    deals: { n: total.writtenDeals, d: 1 },
    yesDeals: { n: 0, d: 1 },
    popDeals: { n: 0, d: 1 },
    nqDeals: { n: 0, d: 1 },
    sales: { n: total.writtenCents, d: 1 },
    paidDeals: { n: 0, d: 1 },
    paidSales: { n: 0, d: 1 },
    lateDeals: { n: 0, d: 1 },
    lateSales: { n: 0, d: 1 },
    untimedPaidDeals: { n: 0, d: 1 },
    untimedPaidSales: { n: 0, d: 1 },
    canceledDeals: { n: 0, d: 1 },
    canceledSales: { n: 0, d: 1 },
  });

  return {
    asOf,
    bookings: total.bookings,
    confirmed: total.confirmed,
    canceled: total.canceled,
    blankStatus: total.blankStatus,
    unrecognizedStatus: total.unrecognizedStatus,
    actualTours: total.actualTours,
    yes: total.yes,
    pop: total.pop,
    nq: total.nq,
    writtenDeals: total.writtenDeals,
    writtenCents: total.writtenCents,
    writtenSales: formatCents(total.writtenCents),
    purchases: total.purchases,
    showRate: callCenterShowRate({
      confirmed: total.confirmed,
      shown: total.actualTours,
      yes: total.yes,
      pop: total.pop,
      nq: total.nq,
      purchases: total.purchases,
    }),
    closingPercentage: shareOrUnavailable(total.writtenDeals, total.actualTours),
    purchasePercentage: callCenterShare(total.purchases, total.actualTours),
    yesPercentage: callCenterShare(total.yes, total.actualTours),
    popPercentage: callCenterShare(total.pop, total.actualTours),
    nqPercentage: callCenterShare(total.nq, total.actualTours),
    averageWrittenSale: average === null ? null : formatRationalCents(average),
    inconsistentAttended: total.inconsistent,
    attendedAndCanceled,
    showRateAboveConfirmed: total.confirmed > 0 && total.actualTours > total.confirmed,
    bookingStatusValues: listed(bookingStatusValues),
    attendanceValues: listed(attendanceValues),
    inconsistentExamples,
    byCallCenter: sortSlices([...teams.entries()].map(([label, bucket]) => finish(label, bucket))),
    byRepresentative: sortSlices([...representatives.entries()].map(([label, bucket]) => finish(label, bucket))),
    byDirector: sortSlices([...directors.entries()].map(([label, bucket]) => finish(label, bucket))),
    byLocation: sortSlices([...locations.entries()].map(([label, bucket]) => finish(label, bucket))),
    byPeriod: [...periods.entries()]
      .map(([label, bucket]) => finish(label, bucket))
      .sort((left, right) => left.label.localeCompare(right.label)),
    salesman: road.reps.map((rep) => ({
      name: rep.name,
      tours: formatRational(rep.tours),
      writtenDeals: formatRational(rep.deals),
      writtenSales: formatRationalCents(rep.sales),
      closePercentage: rep.tours.n === 0 ? 'Unavailable. No attended tours.' : formatPercent(rep.deals, rep.tours),
      yesClosePercentage: rep.yesTours.n === 0 ? 'Unavailable. No YES tours.' : formatPercent(rep.yesDeals, rep.yesTours),
      popClosePercentage: rep.popTours.n === 0 ? 'Unavailable. No POP tours.' : formatPercent(rep.popDeals, rep.popTours),
      nqClosePercentage: rep.nqTours.n === 0 ? 'Unavailable. No NQ tours.' : formatPercent(rep.nqDeals, rep.nqTours),
      popPercentage: rep.tours.n === 0 ? 'Unavailable. No attended tours.' : formatPercent(rep.popTours, rep.tours),
      nqPercentage: rep.tours.n === 0 ? 'Unavailable. No attended tours.' : formatPercent(rep.nqTours, rep.tours),
    })),
    roadShowTours: road.reconciliation.tours,
    roadShowDeals: road.reconciliation.deals,
    roadShowCents: road.reconciliation.salesCents,
    roadClosePercentage: road.reconciliation.tours === 0 ? null : formatPercent({ n: road.reconciliation.deals, d: 1 }, { n: road.reconciliation.tours, d: 1 }),
    unallocatedWrittenCents: road.reconciliation.unallocatedSalesCents,
    blankSalesmanTours,
    mixedDirectorLocations,
    yearToDate: {
      bookings: yearToDate.bookings,
      confirmed: yearToDate.confirmed,
      actualTours: yearToDate.actualTours,
      purchases: yearToDate.purchases,
      showRate: callCenterShowRate({
        confirmed: yearToDate.confirmed,
        shown: yearToDate.actualTours,
        yes: yearToDate.yes,
        pop: yearToDate.pop,
        nq: yearToDate.nq,
        purchases: yearToDate.purchases,
      }),
    },
    reconciliationNotes: notes,
    unavailable: [
      ...unavailableReportMetrics,
      {
        name: 'Confirmed paid sales',
        needs: 'Office Paid in Full status. The Master tab does not contain it, and none was assumed.',
      },
      {
        name: 'Office cancellation percentage',
        needs: 'Canceled office deals. Column W is the booking status and stays separate from office deal status.',
      },
    ],
    formulaNote:
      'No separate Space 44 formula is recorded in this repository. Confirmed bookings are column W equal to CONF. Cancellations are column W beginning with CXL or CANC. Actual tours are column X of YES, POP, or NQ. Show rate is actual tours divided by confirmed bookings. Closing percentage is written deals divided by actual tours. A shown row whose column W is not CONF is flagged and still counted as a tour.',
  };
}

export function directorReportingCheck(parsed: DevelopmentMasterParse): {
  totalsMatch: boolean;
  mixed: {
    location: string;
    showLevelDirector: string | null;
    bookings: number;
    directors: { name: string; bookings: number; writtenDeals: number; writtenCents: number }[];
  }[];
} {
  let bookings = 0;
  let directorBookings = 0;
  const mixed: {
    location: string;
    showLevelDirector: string | null;
    bookings: number;
    directors: { name: string; bookings: number; writtenDeals: number; writtenCents: number }[];
  }[] = [];
  for (const show of parsed.shows) {
    const byDirector = new Map<string, { name: string; bookings: number; writtenDeals: number; writtenCents: number }>();
    show.entries.forEach((entry, index) => {
      const context = show.contexts[index];
      if (!context || entry.kind !== 'record') return;
      bookings += 1;
      const name = context.director === '' ? UNASSIGNED_CALL_CENTER_TEAM : context.director;
      const row = byDirector.get(name) ?? { name, bookings: 0, writtenDeals: 0, writtenCents: 0 };
      row.bookings += 1;
      directorBookings += 1;
      const cents = salePriceCents(entry.salePrice);
      const attended = entry.showCode === 'YES' || entry.showCode === 'POP' || entry.showCode === 'NQ';
      if (attended && cents !== null && salesmanTokenCount(entry.salesman) <= 4) {
        row.writtenDeals += 1;
        row.writtenCents += cents;
      }
      byDirector.set(name, row);
    });
    if (byDirector.size > 1) {
      mixed.push({
        location: show.tab,
        showLevelDirector: show.directorName,
        bookings: [...byDirector.values()].reduce((sum, row) => sum + row.bookings, 0),
        directors: [...byDirector.values()].sort((left, right) => right.bookings - left.bookings || left.name.localeCompare(right.name)),
      });
    }
  }
  return { totalsMatch: bookings === directorBookings, mixed };
}
