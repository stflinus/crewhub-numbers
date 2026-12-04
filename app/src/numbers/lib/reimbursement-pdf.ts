import * as PDFLib from 'pdf-lib';
import { expenseLinesTotal, normalizeExpenseAmount, type ExpensePayer } from './parse-expenses';

const {
  PDFCheckBox,
  PDFDocument,
  PDFDropdown,
  PDFName,
  PDFTextField,
  StandardFonts,
  rgb,
} = PDFLib;
type PDFFont = PDFLib.PDFFont;
type PDFPage = PDFLib.PDFPage;
type PDFForm = PDFLib.PDFForm;
type PDFField = PDFLib.PDFField;
type PdfTextField = PDFLib.PDFTextField;
type PdfDropdown = PDFLib.PDFDropdown;

/** Rows on the photographed form. Extra stored lines flow onto another page. */
export const REIMBURSEMENT_ROW_COUNT = 15;

export const FIELD_CONTRACTOR = 'contractor_name';
export const FIELD_REPORT_DATE = 'report_date';
export const FIELD_LOCATION = 'location';
export const FIELD_SIGNATURE = 'signature';
export const FIELD_SIGNED_ON = 'signed_on';
export const FIELD_TOTAL = 'total';

export type ReimbursementRowPart = 'date' | 'item' | 'item_other' | 'details' | 'amount' | 'receipt';

/** Expense-item choices on the reimbursement form. Other is not a separate category. */
export const EXPENSE_ITEM_PRESETS = ['Airport parking', 'Uber', 'Office equipment'] as const;
export const EXPENSE_ITEM_OTHER = 'Other';
export const EXPENSE_ITEM_CHOICES = [...EXPENSE_ITEM_PRESETS, EXPENSE_ITEM_OTHER] as const;

export function expenseItemChoice(item: string): { choice: string; other: string } {
  const text = item.trim();
  if (!text) return { choice: '', other: '' };
  if ((EXPENSE_ITEM_PRESETS as readonly string[]).includes(text)) return { choice: text, other: '' };
  return { choice: EXPENSE_ITEM_OTHER, other: text };
}

export function reimbursementRowField(index: number, part: ReimbursementRowPart): string {
  return `row_${index}_${part}`;
}

export interface ReimbursementPdfRow {
  spentOn: string;
  item: string;
  details: string;
  amount: string;
  payer: ExpensePayer;
  receiptAttached: boolean;
}

export interface ReimbursementPdfModel {
  contractorName: string;
  reportDate: string;
  location: string;
  signature: string;
  signedOn: string;
  rows: ReimbursementPdfRow[];
  /** Submitted archive: every widget is read-only. */
  lockAll: boolean;
  /** No-expenses week: line widgets are read-only and empty. */
  lockRows: boolean;
}

export interface ReimbursementPdfSnapshot {
  contractorName: string;
  reportDate: string;
  location: string;
  signature: string;
  signedOn: string;
  total: string;
  rows: ReimbursementPdfRow[];
}

const PAGE_WIDTH = 612;
const PAGE_HEIGHT = 792;
const MARGIN = 28;
const CONTENT_WIDTH = PAGE_WIDTH - MARGIN * 2;
const BLACK = rgb(0.08, 0.1, 0.14);
const INK = rgb(0.1, 0.12, 0.16);
const LINE = rgb(0.25, 0.28, 0.32);
const PAPER = rgb(1, 1, 1);
const LOCKED = rgb(0.94, 0.95, 0.96);

const COLUMNS: { title: string; width: number }[] = [
  { title: 'DATE', width: 72 },
  { title: 'EXPENSE ITEM', width: 130 },
  { title: 'DESCRIPTION', width: 210 },
  { title: 'AMOUNT', width: 72 },
  { title: 'RECEIPT ATTACHED?', width: 72 },
];

function clip(value: string, max: number): string {
  return value.trim().slice(0, max);
}

function emptyRow(): ReimbursementPdfRow {
  return { spentOn: '', item: '', details: '', amount: '', payer: 'personal', receiptAttached: false };
}

function paddedRows(rows: readonly ReimbursementPdfRow[]): ReimbursementPdfRow[] {
  const count = Math.max(REIMBURSEMENT_ROW_COUNT, rows.length);
  return Array.from({ length: count }, (_, index) => rows[index] ?? emptyRow());
}

function enteredTotal(rows: readonly ReimbursementPdfRow[]): string {
  const amounts = rows.flatMap((row) => {
    const amount = normalizeExpenseAmount(row.amount.trim().replace(/[$,]/g, ''));
    return amount ? [amount] : [];
  });
  return amounts.length > 0 ? expenseLinesTotal(amounts) : '';
}

function textField(form: PDFForm, name: string, maxLength: number): PdfTextField {
  const field = form.createTextField(name);
  field.setMaxLength(maxLength);
  return field;
}

function finishText(field: PdfTextField, value: string, maxLength: number, readOnly: boolean) {
  const text = clip(value, maxLength);
  if (text) field.setText(text);
  field.setFontSize(9);
  if (readOnly) field.enableReadOnly();
}

function placeText(
  field: PdfTextField,
  page: PDFPage,
  value: string,
  maxLength: number,
  readOnly: boolean,
  x: number,
  y: number,
  width: number,
  height: number,
) {
  field.addToPage(page, {
    x,
    y,
    width,
    height,
    borderWidth: 0,
    backgroundColor: readOnly ? LOCKED : PAPER,
  });
  finishText(field, value, maxLength, readOnly);
}

function widgetBottom(field: PDFField): number {
  const widget = field.acroField.getWidgets()[0];
  return widget.getRectangle().y;
}

/**
 * Builds a letter-size expense reimbursement PDF whose widgets are real AcroForm
 * fields. Receipt boxes, the signature, and the total are read-only.
 * The total stays blank until an amount is entered. Receipt boxes follow stored files.
 * The signature is plain typed text; pdf-lib's standard fonts have no cursive face.
 */
export async function buildReimbursementPdf(model: ReimbursementPdfModel): Promise<Uint8Array> {
  const pdf = await PDFDocument.create();
  pdf.setTitle('Expense reimbursement form');
  pdf.setSubject('CrewHub expense reimbursement');
  const font = await pdf.embedFont(StandardFonts.Helvetica);
  const bold = await pdf.embedFont(StandardFonts.HelveticaBold);
  const form = pdf.getForm();
  const rows = paddedRows(model.rows);
  const total = enteredTotal(rows);
  const lockRows = model.lockAll || model.lockRows;
  const pages = paginate(rows.length);

  pages.forEach((pageRows, pageIndex) => {
    const page = pdf.addPage([PAGE_WIDTH, PAGE_HEIGHT]);
    let cursor = PAGE_HEIGHT - 22;
    if (pageIndex === 0) cursor = drawHeading(page, bold, font, form, model, cursor);
    cursor = drawTable(page, bold, font, form, rows, pageRows.start, pageRows.count, cursor, lockRows);
    if (pageIndex === pages.length - 1) {
      drawFooter(page, bold, font, form, model, cursor, total);
    }
  });

  form.updateFieldAppearances(font);
  const bytes = await pdf.save();
  return bytes;
}

function paginate(rowCount: number): { start: number; count: number }[] {
  const firstPage = rowCount <= 24 ? rowCount : 18;
  const pages = [{ start: 0, count: firstPage }];
  let start = firstPage;
  while (start < rowCount) {
    const count = Math.min(24, rowCount - start);
    pages.push({ start, count });
    start += count;
  }
  return pages;
}

function drawHeading(
  page: PDFPage,
  bold: PDFFont,
  font: PDFFont,
  form: PDFForm,
  model: ReimbursementPdfModel,
  top: number,
): number {
  const titleHeight = 28;
  page.drawRectangle({
    x: MARGIN,
    y: top - titleHeight,
    width: CONTENT_WIDTH,
    height: titleHeight,
    color: BLACK,
  });
  const title = 'EXPENSE REIMBURSEMENT FORM';
  const titleSize = 13;
  const titleWidth = bold.widthOfTextAtSize(title, titleSize);
  page.drawText(title, {
    x: MARGIN + (CONTENT_WIDTH - titleWidth) / 2,
    y: top - 19,
    size: titleSize,
    font: bold,
    color: rgb(1, 1, 1),
  });
  let cursor = top - titleHeight - 14;
  cursor = drawHeaderField(page, bold, form, 'CONTRACTOR NAME', FIELD_CONTRACTOR, model.contractorName, 120, true, cursor);
  cursor = drawHeaderField(page, bold, form, 'DATE', FIELD_REPORT_DATE, model.reportDate, 10, true, cursor);
  cursor = drawHeaderField(page, bold, form, 'LOCATION', FIELD_LOCATION, model.location, 120, model.lockAll, cursor);
  void font;
  return cursor - 6;
}

function drawHeaderField(
  page: PDFPage,
  bold: PDFFont,
  form: PDFForm,
  label: string,
  name: string,
  value: string,
  maxLength: number,
  readOnly: boolean,
  top: number,
): number {
  const height = 16;
  page.drawText(label, { x: MARGIN, y: top - 12, size: 8, font: bold, color: INK });
  const field = textField(form, name, maxLength);
  placeText(field, page, value, maxLength, readOnly, MARGIN + 132, top - height, CONTENT_WIDTH - 132, height);
  return top - 22;
}

function drawTable(
  page: PDFPage,
  bold: PDFFont,
  font: PDFFont,
  form: PDFForm,
  rows: readonly ReimbursementPdfRow[],
  start: number,
  count: number,
  top: number,
  lockRows: boolean,
): number {
  const headerHeight = count > 18 ? 20 : 24;
  const rowHeight = count > 18 ? 16 : count > REIMBURSEMENT_ROW_COUNT ? 17 : 20;
  const tableTop = top;
  const tableHeight = headerHeight + count * rowHeight;
  const tableBottom = tableTop - tableHeight;
  page.drawRectangle({
    x: MARGIN,
    y: tableBottom,
    width: CONTENT_WIDTH,
    height: tableHeight,
    borderWidth: 1,
    borderColor: LINE,
    color: PAPER,
  });
  let x = MARGIN;
  for (const column of COLUMNS) {
    page.drawRectangle({
      x,
      y: tableTop - headerHeight,
      width: column.width,
      height: headerHeight,
      color: rgb(0.93, 0.94, 0.95),
      borderWidth: 0.6,
      borderColor: LINE,
    });
    const lines = column.title.split(' ');
    if (column.title === 'RECEIPT ATTACHED?') {
      page.drawText('RECEIPT', { x: x + 6, y: tableTop - 11, size: 6.5, font: bold, color: INK });
      page.drawText('ATTACHED?', { x: x + 6, y: tableTop - 20, size: 6.5, font: bold, color: INK });
    } else {
      page.drawText(lines.join(' '), {
        x: x + 4,
        y: tableTop - headerHeight + 8,
        size: 7,
        font: bold,
        color: INK,
      });
    }
    x += column.width;
  }

  for (let offset = 0; offset < count; offset += 1) {
    const index = start + offset;
    const row = rows[index] ?? emptyRow();
    const rowTop = tableTop - headerHeight - offset * rowHeight;
    const rowBottom = rowTop - rowHeight;
    let cellX = MARGIN;
    COLUMNS.forEach((column, columnIndex) => {
      page.drawRectangle({
        x: cellX,
        y: rowBottom,
        width: column.width,
        height: rowHeight,
        borderWidth: 0.4,
        borderColor: LINE,
      });
      const inset = 1.5;
      const fieldY = rowBottom + inset;
      const fieldH = rowHeight - inset * 2;
      if (columnIndex === 0) placeRowText(form, page, reimbursementRowField(index, 'date'), row.spentOn, 10, lockRows, cellX + inset, fieldY, column.width - inset * 2, fieldH);
      if (columnIndex === 1) placeItem(form, page, index, row.item, lockRows, cellX + inset, fieldY, column.width - inset * 2, fieldH);
      if (columnIndex === 2) placeRowText(form, page, reimbursementRowField(index, 'details'), row.details, 500, lockRows, cellX + inset, fieldY, column.width - inset * 2, fieldH);
      if (columnIndex === 3) placeRowText(form, page, reimbursementRowField(index, 'amount'), row.amount, 12, lockRows, cellX + inset, fieldY, column.width - inset * 2, fieldH);
      if (columnIndex === 4) placeReceipt(form, page, index, row.receiptAttached, cellX, rowBottom, column.width, rowHeight);
      cellX += column.width;
    });
  }
  void font;
  return tableBottom - 8;
}

function placeItem(
  form: PDFForm,
  page: PDFPage,
  index: number,
  item: string,
  readOnly: boolean,
  x: number,
  y: number,
  width: number,
  height: number,
) {
  if (readOnly) {
    placeRowText(form, page, reimbursementRowField(index, 'item'), item, 80, true, x, y, width, height);
    return;
  }
  const chosen = expenseItemChoice(item);
  const dropdown: PdfDropdown = form.createDropdown(reimbursementRowField(index, 'item'));
  dropdown.setOptions(['', ...EXPENSE_ITEM_CHOICES]);
  dropdown.addToPage(page, {
    x,
    y,
    width,
    height,
    borderWidth: 0,
    backgroundColor: PAPER,
  });
  if (chosen.choice) dropdown.select(chosen.choice);
  const other = textField(form, reimbursementRowField(index, 'item_other'), 80);
  placeText(other, page, chosen.other, 80, false, x, y, width, height);
}

function placeRowText(
  form: PDFForm,
  page: PDFPage,
  name: string,
  value: string,
  maxLength: number,
  readOnly: boolean,
  x: number,
  y: number,
  width: number,
  height: number,
) {
  const field = textField(form, name, maxLength);
  placeText(field, page, value, maxLength, readOnly, x, y, width, height);
}

function placeReceipt(
  form: PDFForm,
  page: PDFPage,
  index: number,
  attached: boolean,
  cellX: number,
  rowBottom: number,
  cellWidth: number,
  rowHeight: number,
) {
  const size = Math.min(12, rowHeight - 4);
  const field = form.createCheckBox(reimbursementRowField(index, 'receipt'));
  field.addToPage(page, {
    x: cellX + (cellWidth - size) / 2,
    y: rowBottom + (rowHeight - size) / 2,
    width: size,
    height: size,
    borderWidth: 0.8,
    borderColor: LINE,
    backgroundColor: LOCKED,
  });
  if (attached) field.check();
  else field.uncheck();
  field.enableReadOnly();
}

function drawFooter(
  page: PDFPage,
  bold: PDFFont,
  font: PDFFont,
  form: PDFForm,
  model: ReimbursementPdfModel,
  top: number,
  total: string,
) {
  let cursor = top - 4;
  page.drawText('TOTAL', { x: MARGIN, y: cursor - 12, size: 9, font: bold, color: INK });
  page.drawText('$', { x: MARGIN + 390, y: cursor - 12, size: 11, font: bold, color: INK });
  placeText(textField(form, FIELD_TOTAL, 14), page, total, 14, true, MARGIN + 404, cursor - 16, 120, 16);
  cursor -= 28;
  page.drawText('CONTRACTOR SIGNATURE', { x: MARGIN, y: cursor - 12, size: 8, font: bold, color: INK });
  placeText(
    textField(form, FIELD_SIGNATURE, 120),
    page,
    model.signature,
    120,
    true,
    MARGIN + 150,
    cursor - 16,
    CONTENT_WIDTH - 150,
    16,
  );
  cursor -= 24;
  page.drawText('DATE', { x: MARGIN, y: cursor - 12, size: 8, font: bold, color: INK });
  placeText(
    textField(form, FIELD_SIGNED_ON, 10),
    page,
    model.signedOn,
    10,
    true,
    MARGIN + 150,
    cursor - 16,
    140,
    16,
  );
  cursor -= 28;
  page.drawText('Attach supporting receipts when applicable.', {
    x: MARGIN,
    y: cursor,
    size: 8,
    font,
    color: INK,
  });
}

export async function readReimbursementPdf(bytes: Uint8Array): Promise<ReimbursementPdfSnapshot> {
  const pdf = await PDFDocument.load(bytes);
  const form = pdf.getForm();
  const rows: ReimbursementPdfRow[] = [];
  for (let index = 0; index < 60; index += 1) {
    const dateName = reimbursementRowField(index, 'date');
    if (!form.getFields().some((field) => field.getName() === dateName)) break;
    const choice = widgetText(form, reimbursementRowField(index, 'item'));
    const other = widgetText(form, reimbursementRowField(index, 'item_other'));
    rows.push({
      spentOn: form.getTextField(dateName).getText() ?? '',
      item: choice === EXPENSE_ITEM_OTHER ? other : choice,
      details: form.getTextField(reimbursementRowField(index, 'details')).getText() ?? '',
      amount: form.getTextField(reimbursementRowField(index, 'amount')).getText() ?? '',
      payer: 'personal',
      receiptAttached: form.getCheckBox(reimbursementRowField(index, 'receipt')).isChecked(),
    });
  }
  return {
    contractorName: form.getTextField(FIELD_CONTRACTOR).getText() ?? '',
    reportDate: form.getTextField(FIELD_REPORT_DATE).getText() ?? '',
    location: form.getTextField(FIELD_LOCATION).getText() ?? '',
    signature: form.getTextField(FIELD_SIGNATURE).getText() ?? '',
    signedOn: form.getTextField(FIELD_SIGNED_ON).getText() ?? '',
    total: form.getTextField(FIELD_TOTAL).getText() ?? '',
    rows,
  };
}

function widgetText(form: PDFForm, name: string): string {
  if (!form.getFields().some((field) => field.getName() === name)) return '';
  const field = form.getField(name);
  if (field instanceof PDFDropdown) return field.getSelected()[0] ?? '';
  if (field instanceof PDFTextField) return field.getText() ?? '';
  return '';
}

export async function reimbursementAcroFormSummary(bytes: Uint8Array): Promise<{
  text: number;
  checkboxes: number;
  dropdowns: number;
  readOnlyReceipt: boolean;
  readOnlyTotal: boolean;
  readOnlyContractor: boolean;
  readOnlySignature: boolean;
  editableItem: boolean;
  lowestWidget: number;
  pageCount: number;
}> {
  const pdf = await PDFDocument.load(bytes);
  const form = pdf.getForm();
  const fields = form.getFields();
  const catalog = pdf.catalog;
  if (!catalog.has(PDFName.of('AcroForm'))) throw new Error('PDF is missing an AcroForm dictionary');
  let lowest = Number.POSITIVE_INFINITY;
  for (const field of fields) lowest = Math.min(lowest, widgetBottom(field));
  const itemField = form.getField(reimbursementRowField(0, 'item'));
  return {
    text: fields.filter((field) => field instanceof PDFTextField).length,
    checkboxes: fields.filter((field) => field instanceof PDFCheckBox).length,
    dropdowns: fields.filter((field) => field instanceof PDFDropdown).length,
    readOnlyReceipt: form.getCheckBox(reimbursementRowField(0, 'receipt')).isReadOnly(),
    readOnlyTotal: form.getTextField(FIELD_TOTAL).isReadOnly(),
    readOnlyContractor: form.getTextField(FIELD_CONTRACTOR).isReadOnly(),
    readOnlySignature: form.getTextField(FIELD_SIGNATURE).isReadOnly(),
    editableItem: itemField instanceof PDFDropdown ? !itemField.isReadOnly() : itemField instanceof PDFTextField ? !itemField.isReadOnly() : false,
    lowestWidget: lowest,
    pageCount: pdf.getPageCount(),
  };
}
