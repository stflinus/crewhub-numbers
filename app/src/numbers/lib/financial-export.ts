import {
  FINANCIAL_RULE_CONFLICTS,
  FINANCIAL_UNAVAILABLE,
  formatMarginBps,
  formatMoneyCents,
  type ProjectDealReport,
  type ProjectFinancialSummary,
  type RepProfitabilityRow,
  type SeminarFinancialRow,
} from './financial-report.ts';

/** Escape CSV cells and neutralize spreadsheet formula injection (=, +, -, @, tab, CR). */
export function csvEscape(value: unknown): string {
  let text = value === null || value === undefined ? '' : String(value);
  if (/^[=+\-@\t\r]/.test(text)) {
    text = `'${text}`;
  }
  return `"${text.replace(/"/g, '""')}"`;
}

export function toCsv(headers: readonly string[], rows: readonly (readonly unknown[])[]): string {
  return [headers.map(csvEscape).join(','), ...rows.map((row) => row.map(csvEscape).join(','))].join('\n');
}

export function projectFinancialCsv(summary: ProjectFinancialSummary): string {
  const headers = [
    'Scope',
    'Name',
    'Paid bookings',
    'We Got Paid (PIF contracts)',
    'Collected (office-entered)',
    'Show expenses',
    'Shared allocation',
    'Confirmed expenses',
    'Confirmed net (PIF)',
    'Collected net',
    'Margin on collected',
  ];
  const derivedRows =
    summary.derivedFees.status === 'ready'
      ? summary.derivedFees.lines.map((fee) => [
        'Provisional derived',
        fee.label,
        '',
        '',
        '',
        '',
        '',
        formatMoneyCents(fee.cents),
        '',
        '',
        '',
      ])
      : [['Provisional derived', FINANCIAL_UNAVAILABLE, '', '', '', '', '', '', '', '', '']];
  const rows: unknown[][] = [
    [
      'Project',
      summary.projectName,
      summary.paidBookingCount,
      formatMoneyCents(summary.weGotPaidCents),
      formatMoneyCents(summary.collectedCents),
      formatMoneyCents(summary.showExpenseCents),
      formatMoneyCents(summary.sharedProjectCents),
      formatMoneyCents(summary.confirmedExpenseCents),
      formatMoneyCents(summary.confirmedNetCents),
      formatMoneyCents(summary.collectedNetCents),
      formatMarginBps(summary.marginBps),
    ],
    ...summary.seminars.map((seminar) => seminarFinancialCsvRow(seminar)),
    ...derivedRows,
    ['Conflicts flagged', FINANCIAL_RULE_CONFLICTS.map((item) => item.id).join('; '), '', '', '', '', '', '', '', '', ''],
  ];
  return toCsv(headers, rows);
}

function seminarFinancialCsvRow(seminar: SeminarFinancialRow): unknown[] {
  return [
    'Seminar',
    seminar.showName,
    seminar.paidBookingCount,
    formatMoneyCents(seminar.weGotPaidCents),
    formatMoneyCents(seminar.collectedCents),
    formatMoneyCents(seminar.showExpenseCents),
    formatMoneyCents(seminar.sharedAllocationCents),
    formatMoneyCents(seminar.confirmedExpenseCents),
    formatMoneyCents(seminar.confirmedNetCents),
    formatMoneyCents(seminar.collectedNetCents),
    '',
  ];
}

export function seminarFinancialCsv(rows: readonly SeminarFinancialRow[]): string {
  return toCsv(
    [
      'Scope',
      'Name',
      'Paid bookings',
      'We Got Paid (PIF contracts)',
      'Collected (office-entered)',
      'Show expenses',
      'Shared allocation',
      'Confirmed expenses',
      'Confirmed net (PIF)',
      'Collected net',
      'Margin on collected',
    ],
    rows.map(seminarFinancialCsvRow),
  );
}

export function projectDealsCsv(report: ProjectDealReport): string {
  const headers = [
    'Bucket',
    'Show',
    'Booking ID',
    'Status',
    'Written sale price',
    'Collected (office-entered)',
    'Assignees',
  ];
  const rows = [
    ...report.paid.map((deal) => [
      'Paid in Full',
      deal.showName,
      deal.bookingId,
      deal.status,
      deal.salePrice,
      formatMoneyCents(deal.collectedCents),
      deal.assignees,
    ]),
    ...report.unpaidWritten.map((deal) => [
      'Unpaid written',
      deal.showName,
      deal.bookingId,
      deal.status,
      deal.salePrice,
      formatMoneyCents(deal.collectedCents),
      deal.assignees,
    ]),
  ];
  return toCsv(headers, rows);
}

export function projectNoContractCsv(
  rows: readonly {
    bookingId: string;
    showName: string;
    showStart: string | null;
    showCode: string;
    salesman: string;
    presenterDirector: string;
    callCenterTeam: string;
    reason: string;
  }[],
): string {
  return toCsv(
    ['Show', 'Date', 'Booking ID', 'Type', 'Salesman', 'Presenter/Director', 'Call-center team', 'Reason'],
    rows.map((row) => [
      row.showName,
      row.showStart ?? '',
      row.bookingId,
      row.showCode,
      row.salesman,
      row.presenterDirector,
      row.callCenterTeam,
      row.reason,
    ]),
  );
}

export function tourHistoryCsv(
  rows: readonly {
    bookingId: string;
    showName: string;
    showStart: string | null;
    showCode: string;
    salesman: string;
    presenterDirector: string;
    callCenterTeam: string;
    saleCents: number | null;
    officeStatus: string | null;
    collectedCents: number | null;
    reason: string;
  }[],
): string {
  return toCsv(
    [
      'Show',
      'Date',
      'Booking ID',
      'Type',
      'Salesman',
      'Presenter/Director',
      'Call-center team',
      'Written sale',
      'Office status',
      'Collected',
      'Reason',
    ],
    rows.map((row) => [
      row.showName,
      row.showStart ?? '',
      row.bookingId,
      row.showCode,
      row.salesman,
      row.presenterDirector,
      row.callCenterTeam,
      formatMoneyCents(row.saleCents),
      row.officeStatus ?? '',
      formatMoneyCents(row.collectedCents),
      row.reason,
    ]),
  );
}

export function callCenterFinancialCsv(
  teams: readonly {
    team: string;
    attendedCount: number;
    writtenCount: number;
    paidCount: number;
    unpaidWrittenCount: number;
    noContractCount: number;
    writtenSaleCents: number;
    paidSaleCents: number;
    unpaidSaleCents: number;
    collectedCents: number | null;
    closeRateBps: number | null;
    unpaidWrittenPctBps: number | null;
  }[],
): string {
  return toCsv(
    [
      'Call-center team',
      'Attended',
      'Written',
      'Paid in Full',
      'Unpaid written',
      'No contract',
      'Written volume',
      'Paid volume',
      'Unpaid volume',
      'Collected',
      'Close rate',
      'Unpaid written %',
    ],
    teams.map((team) => [
      team.team,
      team.attendedCount,
      team.writtenCount,
      team.paidCount,
      team.unpaidWrittenCount,
      team.noContractCount,
      formatMoneyCents(team.writtenSaleCents),
      formatMoneyCents(team.paidSaleCents),
      formatMoneyCents(team.unpaidSaleCents),
      formatMoneyCents(team.collectedCents),
      team.closeRateBps === null ? FINANCIAL_UNAVAILABLE : `${(team.closeRateBps / 100).toFixed(2)}%`,
      team.unpaidWrittenPctBps === null ? FINANCIAL_UNAVAILABLE : `${(team.unpaidWrittenPctBps / 100).toFixed(2)}%`,
    ]),
  );
}

export function repProfitabilityCsv(rows: readonly RepProfitabilityRow[]): string {
  return toCsv(
    [
      'Rep',
      'Collected (office-entered)',
      'Allocated show expenses',
      'Allocated shared',
      'Provisional derived share',
      'Confirmed cost',
      'Confirmed net',
      'Margin',
      'Score',
    ],
    rows.map((row) => [
      row.repName,
      formatMoneyCents(row.collectedCents),
      formatMoneyCents(row.allocatedShowExpenseCents),
      formatMoneyCents(row.allocatedSharedCents),
      formatMoneyCents(row.derivedFeeCents),
      formatMoneyCents(row.confirmedCostCents),
      formatMoneyCents(row.confirmedNetCents),
      formatMarginBps(row.marginBps),
      row.score === null ? FINANCIAL_UNAVAILABLE : row.score,
    ]),
  );
}

export function downloadTextFile(filename: string, contents: string, mime = 'text/csv;charset=utf-8'): void {
  if (typeof document === 'undefined') {
    throw new Error('downloadTextFile requires a browser document');
  }
  const anchor = document.createElement('a');
  anchor.href = URL.createObjectURL(new Blob([contents], { type: mime }));
  anchor.download = filename;
  anchor.click();
  URL.revokeObjectURL(anchor.href);
}
