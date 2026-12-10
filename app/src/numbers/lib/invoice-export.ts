import { formatCents } from './parse-profit-loss.ts';
import {
  INVOICE_UNAVAILABLE,
  type CommissionInvoice,
  type IssuedInvoiceRecord,
} from './invoice-report.ts';
import { csvEscape, downloadTextFile, toCsv } from './financial-export.ts';

function money(cents: number | null): string {
  if (cents === null) return INVOICE_UNAVAILABLE;
  const negative = cents < 0;
  const absolute = Math.abs(cents);
  const formatted = Number(formatCents(absolute)).toLocaleString('en-US', {
    style: 'currency',
    currency: 'USD',
  });
  return negative ? `-${formatted}` : formatted;
}

export function invoiceListCsv(invoices: readonly CommissionInvoice[]): string {
  return toCsv(
    [
      'Kind',
      'Payee',
      'Scope',
      'Rate status',
      'Payment gate',
      'Subtotal',
      'Payable subtotal',
      'Week start',
      'Week end',
      'Invoice key',
      'Can approve payment',
    ],
    invoices.map((invoice) => [
      invoice.kind,
      invoice.payee,
      invoice.scopeLabel,
      invoice.rateStatus,
      invoice.paymentGate,
      money(invoice.subtotalCents),
      money(invoice.payableSubtotalCents),
      invoice.weekStart ?? '',
      invoice.weekEnd ?? '',
      invoice.invoiceKey,
      invoice.rateStatus === 'confirmed' && invoice.paymentGate === 'eligible_for_approval' ? 'yes' : 'no',
    ]),
  );
}

export function invoiceDetailCsv(invoice: CommissionInvoice): string {
  return toCsv(
    [
      'Earning key',
      'Line kind',
      'Label',
      'Detail',
      'Basis',
      'Deduction',
      'Amount',
      'Rate status',
      'Payable',
      'Already paid',
    ],
    invoice.lines.map((line) => [
      line.earningKey,
      line.kind,
      line.label,
      line.detail,
      money(line.basisCents),
      money(line.deductionCents),
      money(line.amountCents),
      line.rateStatus,
      line.payable ? 'yes' : 'no',
      line.alreadyPaid ? 'yes' : 'no',
    ]),
  );
}

export function invoiceHistoryCsv(history: readonly IssuedInvoiceRecord[]): string {
  return toCsv(
    [
      'Invoice id',
      'Issued at',
      'Kind',
      'Payee',
      'Scope',
      'Rate status',
      'Payment gate',
      'Claims payable',
      'Subtotal',
      'Payable subtotal',
      'Claimed keys',
    ],
    history.map((row) => [
      row.invoiceId,
      row.issuedAt,
      row.invoice.kind,
      row.invoice.payee,
      row.invoice.scopeLabel,
      row.invoice.rateStatus,
      row.invoice.paymentGate,
      row.claimsPayable ? 'yes' : 'no',
      money(row.invoice.subtotalCents),
      money(row.invoice.payableSubtotalCents),
      row.claimedKeys.join('; '),
    ]),
  );
}

export function invoicePrintHtml(invoice: CommissionInvoice): string {
  const rows = invoice.lines.map((line, index) => `
    <tr style="background:${index % 2 === 0 ? '#fff' : '#f9fafb'}">
      <td>${escapeHtml(line.label)}</td>
      <td>${escapeHtml(line.detail)}</td>
      <td style="text-align:right">${escapeHtml(money(line.basisCents))}</td>
      <td style="text-align:right">${escapeHtml(money(line.deductionCents))}</td>
      <td style="text-align:right;font-weight:600">${escapeHtml(money(line.amountCents))}</td>
      <td>${escapeHtml(line.rateStatus)}</td>
    </tr>`).join('');

  const notes = invoice.notes.map((note) => `<li>${escapeHtml(note)}</li>`).join('');
  const conflicts = invoice.conflicts.map((item) => `<li><strong>${escapeHtml(item.id)}</strong> — ${escapeHtml(item.summary)}</li>`).join('');
  const gateNote = invoice.paymentGate === 'blocked_provisional'
    ? '<p style="color:#b45309;font-weight:600">Provisional rates — cannot generate approved payments and do not claim payable earnings.</p>'
    : invoice.paymentGate === 'eligible_for_approval'
      ? '<p>Eligible for approval is not approved pay. Payable invoice claims stay off until first/final approval integration is verified; existing CrewHub admin first-approval then final-approver workflow still records pay. This printout does not claim earnings or record a payment.</p>'
      : '<p>Not eligible for approved payment from this invoice. Preview archive does not claim payable earnings.</p>';

  return `<!DOCTYPE html><html><head><meta charset="utf-8"/><title>${escapeHtml(invoice.title)} – ${escapeHtml(invoice.payee)} – PREVIEW ONLY</title>
  <style>
    body{font-family:Georgia,serif;font-size:13px;color:#111;padding:28px;max-width:960px;margin:0 auto}
    h1{font-size:22px;margin:0 0 4px}
    .preview{display:inline-block;background:#fef3c7;color:#92400e;font-weight:700;letter-spacing:.04em;padding:4px 10px;margin:0 0 12px;border:1px solid #f59e0b}
    .meta{color:#444;margin-bottom:16px}
    table{width:100%;border-collapse:collapse;margin-top:12px}
    th,td{border:1px solid #ccc;padding:8px;text-align:left;vertical-align:top}
    th{background:#f3f4f6;font-size:11px;text-transform:uppercase}
    .total{font-size:16px;font-weight:700;margin-top:16px}
    @media print{button{display:none}}
  </style></head><body>
  <button onclick="window.print()">Print / Save PDF</button>
  <div class="preview">PREVIEW ONLY — no payable claims</div>
  <h1>${escapeHtml(invoice.title)}</h1>
  <div class="meta">
    <div><strong>Payee:</strong> ${escapeHtml(invoice.payee)}</div>
    <div><strong>Scope:</strong> ${escapeHtml(invoice.scopeLabel)}</div>
    <div><strong>Generated:</strong> ${escapeHtml(invoice.generatedAt)}</div>
    <div><strong>Rate status:</strong> ${escapeHtml(invoice.rateStatus)} · <strong>Payment gate:</strong> ${escapeHtml(invoice.paymentGate)}</div>
  </div>
  ${gateNote}
  <table>
    <thead><tr><th>Line</th><th>Detail</th><th>Basis</th><th>Deduction</th><th>Amount</th><th>Rate</th></tr></thead>
    <tbody>${rows}</tbody>
  </table>
  <p class="total">Display subtotal: ${escapeHtml(money(invoice.subtotalCents))}</p>
  <p class="total">Payable subtotal (excludes already-paid reimbursements): ${escapeHtml(money(invoice.payableSubtotalCents))}</p>
  ${notes ? `<h2>Notes</h2><ul>${notes}</ul>` : ''}
  ${conflicts ? `<h2>Conflicts</h2><ul>${conflicts}</ul>` : ''}
  </body></html>`;
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

export function openInvoicePrintWindow(invoice: CommissionInvoice): void {
  const popup = window.open('', '_blank', 'noopener,noreferrer,width=960,height=720');
  if (!popup) return;
  popup.document.open();
  popup.document.write(invoicePrintHtml(invoice));
  popup.document.close();
}

export { csvEscape, downloadTextFile };
