import {
  FIELD_CONTRACTOR,
  FIELD_LOCATION,
  FIELD_REPORT_DATE,
  FIELD_SIGNATURE,
  FIELD_SIGNED_ON,
  FIELD_TOTAL,
} from './reimbursement-pdf';

/** Pinned to the pdfjs-dist version installed with the Expo app. Apache-2.0. */
export const PDFJS_VERSION = '4.10.38';
const PDFJS_BASE = `https://cdn.jsdelivr.net/npm/pdfjs-dist@${PDFJS_VERSION}/legacy/build/`;

export interface ViewerCommand {
  type: 'load' | 'read';
  pdfBase64?: string;
  requestId?: string;
  weekStart?: string;
  weekEnd?: string;
}

export interface ReimbursementViewerOptions {
  /** Same-origin module. When set, the document has no inline script. */
  scriptUrl?: string;
  pdfJsUrl?: string;
  workerUrl?: string;
}

function viewerAssetUrl(value: string): string {
  if (!value.startsWith('/') && !value.startsWith('https://')) {
    throw new Error('Reimbursement viewer asset URL must be a site path or https URL.');
  }
  if (/["'<>\s\\]/.test(value)) throw new Error('Reimbursement viewer asset URL is not usable in the form.');
  return value;
}

/**
 * HTML document that edits the reimbursement PDF's own AcroForm widgets.
 * PDF.js draws each widget from the PDF; this is not a separate data-entry form.
 * The website passes scriptUrl so the module is a same-origin file. The native
 * editor omits it and keeps the module in the document, because that WebView is
 * not covered by the website Content-Security-Policy.
 */
export function reimbursementViewerHtml(options: ReimbursementViewerOptions = {}): string {
  const pdfJs = options.pdfJsUrl ? viewerAssetUrl(options.pdfJsUrl) : `${PDFJS_BASE}pdf.min.mjs`;
  const worker = options.workerUrl ? viewerAssetUrl(options.workerUrl) : `${PDFJS_BASE}pdf.worker.min.mjs`;
  const config = JSON.stringify({
    pdfJs,
    worker,
    contractor: FIELD_CONTRACTOR,
    reportDate: FIELD_REPORT_DATE,
    location: FIELD_LOCATION,
    signature: FIELD_SIGNATURE,
    signedOn: FIELD_SIGNED_ON,
    total: FIELD_TOTAL,
  }).replace(/</g, '\\u003c');
  const script = options.scriptUrl
    ? `<script type="module" src="${viewerAssetUrl(options.scriptUrl)}"></script>`
    : `<script type="module">\n${reimbursementViewerScript()}\n</script>`;
  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1, maximum-scale=4" />
  <title>Expense reimbursement form</title>
  <style>
    html, body { margin: 0; background: #e6e8eb; color: #1d2430; }
    #toolbar { position: sticky; top: 0; z-index: 3; display: flex; gap: 8px; padding: 8px; background: #f7f8fa; border-bottom: 1px solid #d8dde3; }
    #toolbar button { font: 600 14px sans-serif; padding: 6px 10px; border: 1px solid #c5cdd6; background: white; border-radius: 6px; }
    #status { display: none; margin: 8px; padding: 8px 10px; background: #fff4f2; color: #9f1d1d; border-radius: 6px; font: 14px sans-serif; }
    #viewer { padding-bottom: 16px; }
    .page { position: relative; margin: 8px auto; background: white; box-shadow: 0 1px 4px rgba(0,0,0,.18); }
    .annotationLayer { --annotation-unfocused-field-background: url("data:image/svg+xml;charset=UTF-8,<svg width='1px' height='1px' xmlns='http://www.w3.org/2000/svg'><rect width='100%' height='100%' style='fill:rgba(0, 54, 255, 0.13);'/></svg>"); --input-focus-border-color: Highlight; --input-unfocused-border-color: transparent; --input-disabled-border-color: transparent; --input-hover-border-color: black; position: absolute; top: 0; left: 0; pointer-events: none; transform-origin: 0 0; }
    .annotationLayer section { position: absolute; text-align: initial; pointer-events: auto; box-sizing: border-box; transform-origin: 0 0; }
    .annotationLayer .textWidgetAnnotation :is(input, textarea), .annotationLayer .choiceWidgetAnnotation select, .annotationLayer .buttonWidgetAnnotation:is(.checkBox, .radioButton) input { background-image: var(--annotation-unfocused-field-background); border: 2px solid var(--input-unfocused-border-color); box-sizing: border-box; font: 16px sans-serif; height: 100%; margin: 0; padding: 0 2px; width: 100%; color: #1d2430; }
    .annotationLayer .textWidgetAnnotation [disabled]:is(input, textarea), .annotationLayer .choiceWidgetAnnotation select[disabled], .annotationLayer .buttonWidgetAnnotation:is(.checkBox, .radioButton) input[disabled] { background: none; border-color: transparent; cursor: not-allowed; color: #1d2430; }
    .annotationLayer .buttonWidgetAnnotation:is(.checkBox, .radioButton) input { -webkit-appearance: none; appearance: none; }
    .annotationLayer .buttonWidgetAnnotation.checkBox input:checked::before, .annotationLayer .buttonWidgetAnnotation.checkBox input:checked::after { background-color: CanvasText; content: ""; display: block; position: absolute; height: 80%; left: 45%; width: 1px; }
    .annotationLayer .buttonWidgetAnnotation.checkBox input:checked::before { transform: rotate(45deg); }
    .annotationLayer .buttonWidgetAnnotation.checkBox input:checked::after { transform: rotate(-45deg); }
    #date-popup { position: fixed; z-index: 20; width: 252px; padding: 8px; background: white; color: #1d2430; border: 1px solid #c5cdd6; border-radius: 8px; box-shadow: 0 8px 24px rgba(0,0,0,.18); }
    #date-popup-bar { display: flex; align-items: center; justify-content: space-between; gap: 6px; margin-bottom: 6px; }
    #date-popup-bar strong { font: 600 14px sans-serif; }
    #date-weekdays, #date-grid { display: grid; grid-template-columns: repeat(7, 1fr); gap: 2px; }
    #date-weekdays span { text-align: center; font: 600 11px sans-serif; color: #5c6b7a; }
    #date-grid button { font: 600 13px sans-serif; padding: 6px 0; border: 0; background: white; border-radius: 4px; color: #1d2430; }
    #date-grid button:disabled { color: #c5cdd6; }
    #date-grid button[aria-current="date"] { background: #1d4f91; color: white; }
  </style>
</head>
<body>
  <div id="toolbar">
    <button type="button" id="zoom-out">Smaller</button>
    <button type="button" id="zoom-fit">Fit width</button>
    <button type="button" id="zoom-in">Larger</button>
  </div>
  <div id="status" role="alert"></div>
  <div id="viewer"></div>
  <div id="date-popup" hidden>
    <div id="date-popup-bar">
      <button type="button" id="date-prev">Previous</button>
      <strong id="date-month"></strong>
      <button type="button" id="date-next">Next</button>
    </div>
    <div id="date-weekdays"></div>
    <div id="date-grid"></div>
  </div>
  <script type="application/json" id="reimbursement-viewer-config">${config}</script>
  ${script}
</body>
</html>`;
}

/** Viewer module. It reads #reimbursement-viewer-config and does not embed a script tag. */
export function reimbursementViewerScript(): string {
  return `
    const config = JSON.parse(document.getElementById('reimbursement-viewer-config').textContent);
    const viewer = document.getElementById('viewer');
    const status = document.getElementById('status');
    let pdfjs = null;
    let pdfDoc = null;
    let scale = 1;
    let painting = false;
    let queuedPdf = null;
    let refreshing = false;
    let weekStart = '';
    let weekEnd = '';

    function send(message) {
      if (window.ReactNativeWebView) window.ReactNativeWebView.postMessage(JSON.stringify(message));
      else window.parent.postMessage(message, '*');
    }
    function fail(message) {
      status.style.display = 'block';
      status.textContent = message;
      send({ type: 'error', message: message });
    }
    function labelFor(name) {
      const row = /^row_(\\d+)_(date|item|item_other|details|amount|receipt)$/.exec(name);
      if (row) {
        const number = Number(row[1]) + 1;
        const part = { date: 'Date', item: 'Expense item', item_other: 'Expense item', details: 'Description', amount: 'Amount', receipt: 'Receipt attached' }[row[2]];
        return part + ' ' + number;
      }
      const headers = {};
      headers[config.contractor] = 'Contractor name';
      headers[config.reportDate] = 'Report date';
      headers[config.location] = 'Location';
      headers[config.signature] = 'Contractor signature';
      headers[config.signedOn] = 'Signature date';
      headers[config.total] = 'Total';
      return headers[name] || name;
    }
    function readFields() {
      const fields = {};
      const elements = document.querySelectorAll('input[name], textarea[name], select[name]');
      for (const element of elements) {
        fields[element.name] = element.type === 'checkbox' ? element.checked : element.value;
      }
      return fields;
    }
    function cents(value) {
      const match = /^(\\d+)(?:\\.(\\d{1,2}))?$/.exec(String(value || '').trim().replace(/[$,]/g, ''));
      if (!match) return null;
      return Number(match[1]) * 100 + Number((match[2] || '').padEnd(2, '0'));
    }
    function money(centsValue) {
      return Math.floor(centsValue / 100) + '.' + String(centsValue % 100).padStart(2, '0');
    }
    function usd(centsValue) {
      const dollars = Math.floor(centsValue / 100);
      const grouped = String(dollars).replace(/\\B(?=(\\d{3})+(?!\\d))/g, ',');
      return '$' + grouped + '.' + String(centsValue % 100).padStart(2, '0');
    }
    function setText(name, value) {
      const element = document.querySelector('[name="' + name + '"]');
      if (!element || element.type === 'checkbox') return;
      element.value = value;
      element.dispatchEvent(new Event('input', { bubbles: true }));
    }
    function itemValue(index) {
      const element = document.querySelector('[name="row_' + index + '_item"]');
      if (!element) return null;
      if (element.value === 'Other') {
        const other = document.querySelector('[name="row_' + index + '_item_other"]');
        const typed = other && other.value ? String(other.value).trim() : '';
        return typed || 'Other';
      }
      return element.value;
    }
    function syncOther(index) {
      const select = document.querySelector('[name="row_' + index + '_item"]');
      const other = document.querySelector('[name="row_' + index + '_item_other"]');
      if (!other) return;
      const section = other.closest('section');
      if (!section) return;
      const show = Boolean(select && select.value === 'Other' && !select.disabled);
      section.hidden = !show;
      if (!show || !select) return;
      const selectSection = select.closest('section');
      if (!selectSection) return;
      const top = parseFloat(selectSection.style.top || '0');
      const height = selectSection.offsetHeight || 16;
      section.style.zIndex = '5';
      section.style.top = (top + height + 2) + 'px';
      section.style.left = selectSection.style.left;
      section.style.width = selectSection.style.width;
      section.style.height = Math.max(height, 18) + 'px';
      other.style.background = 'white';
    }
    function rowOccupied(index) {
      const parts = ['date', 'item', 'item_other', 'details', 'amount'];
      return parts.some((part) => {
        const element = document.querySelector('[name="row_' + index + '_' + part + '"]');
        return Boolean(element && String(element.value || '').trim());
      });
    }
    function publishItems() {
      const items = [];
      const occupied = [];
      for (let index = 0; index < 60; index += 1) {
        const value = itemValue(index);
        if (value === null) continue;
        items.push(value);
        occupied.push(rowOccupied(index));
      }
      send({ type: 'items', items: items, occupied: occupied });
    }
    let dateTarget = null;
    let dateMonth = '';
    const monthNames = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
    function chicagoToday() {
      return new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Chicago', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
    }
    function shiftMonth(key, delta) {
      const parts = key.split('-');
      const date = new Date(Date.UTC(Number(parts[0]), Number(parts[1]) - 1 + delta, 1));
      return date.getUTCFullYear() + '-' + String(date.getUTCMonth() + 1).padStart(2, '0');
    }
    function monthOverlapsWeek(key) {
      if (!weekStart || !weekEnd) return false;
      const parts = key.split('-');
      const last = new Date(Date.UTC(Number(parts[0]), Number(parts[1]), 0)).getUTCDate();
      const end = key + '-' + String(last).padStart(2, '0');
      return end >= weekStart && (key + '-01') <= weekEnd;
    }
    function openingMonth(currentValue) {
      if (currentValue >= weekStart && currentValue <= weekEnd) return currentValue.slice(0, 7);
      const today = chicagoToday();
      if (today >= weekStart && today <= weekEnd) return today.slice(0, 7);
      return weekStart.slice(0, 7);
    }
    function closeDatePopup() {
      dateTarget = null;
      document.getElementById('date-popup').hidden = true;
    }
    function renderDatePopup() {
      const popup = document.getElementById('date-popup');
      const parts = dateMonth.split('-');
      const year = Number(parts[0]);
      const month = Number(parts[1]);
      document.getElementById('date-month').textContent = monthNames[month - 1] + ' ' + year;
      document.getElementById('date-prev').disabled = !monthOverlapsWeek(shiftMonth(dateMonth, -1));
      document.getElementById('date-next').disabled = !monthOverlapsWeek(shiftMonth(dateMonth, 1));
      const weekdays = document.getElementById('date-weekdays');
      if (!weekdays.childElementCount) {
        for (const label of ['S', 'M', 'T', 'W', 'T', 'F', 'S']) {
          const cell = document.createElement('span');
          cell.textContent = label;
          weekdays.append(cell);
        }
      }
      const grid = document.getElementById('date-grid');
      grid.replaceChildren();
      const first = new Date(Date.UTC(year, month - 1, 1)).getUTCDay();
      const last = new Date(Date.UTC(year, month, 0)).getUTCDate();
      for (let blank = 0; blank < first; blank += 1) grid.append(document.createElement('span'));
      for (let day = 1; day <= last; day += 1) {
        const iso = year + '-' + String(month).padStart(2, '0') + '-' + String(day).padStart(2, '0');
        const button = document.createElement('button');
        button.type = 'button';
        button.textContent = String(day);
        const allowed = iso >= weekStart && iso <= weekEnd;
        button.disabled = !allowed;
        if (allowed) button.setAttribute('aria-label', iso);
        if (dateTarget && dateTarget.value === iso) button.setAttribute('aria-current', 'date');
        button.addEventListener('click', () => {
          if (!dateTarget || !allowed) return;
          dateTarget.value = iso;
          dateTarget.dispatchEvent(new Event('input', { bubbles: true }));
          dateTarget.dispatchEvent(new Event('change', { bubbles: true }));
          closeDatePopup();
        });
        grid.append(button);
      }
      popup.hidden = false;
    }
    function openDatePopup(element) {
      if (!weekStart || !weekEnd || element.disabled) return;
      dateTarget = element;
      dateMonth = openingMonth(element.value || '');
      renderDatePopup();
      const popup = document.getElementById('date-popup');
      const rect = element.getBoundingClientRect();
      const width = popup.offsetWidth || 252;
      const height = popup.offsetHeight || 280;
      let left = rect.left;
      let top = rect.bottom + 4;
      if (top + height > window.innerHeight) top = Math.max(4, rect.top - height - 4);
      if (left + width > window.innerWidth - 8) left = Math.max(4, window.innerWidth - width - 8);
      popup.style.left = left + 'px';
      popup.style.top = top + 'px';
    }
    function bindAmount(element) {
      element.removeAttribute('maxlength');
      if (element.maxLength > 0 && element.maxLength < 24) element.maxLength = 24;
      const showUsd = () => {
        const parsed = cents(element.value);
        if (parsed === null || parsed <= 0) return;
        element.value = usd(parsed);
      };
      showUsd();
      if (element.disabled || element.readOnly) return;
      element.addEventListener('focus', () => {
        const parsed = cents(element.value);
        if (parsed === null || parsed <= 0) return;
        element.value = money(parsed);
      });
      element.addEventListener('blur', () => {
        const parsed = cents(element.value);
        if (parsed === null || parsed <= 0) return;
        element.value = usd(parsed);
        element.dispatchEvent(new Event('input', { bubbles: true }));
      });
    }
    function refreshTotals() {
      let total = 0;
      let counted = false;
      for (let index = 0; index < 60; index += 1) {
        const amount = document.querySelector('[name="row_' + index + '_amount"]');
        if (!amount) continue;
        const parsed = cents(amount.value);
        if (parsed === null || parsed <= 0) continue;
        total += parsed;
        counted = true;
      }
      refreshing = true;
      try {
        const totalField = document.querySelector('[name="' + config.total + '"]');
        if (totalField) {
          totalField.removeAttribute('maxlength');
          if (totalField.maxLength > 0 && totalField.maxLength < 24) totalField.maxLength = 24;
        }
        setText(config.total, counted ? usd(total) : '');
      } finally {
        refreshing = false;
      }
      publishItems();
      for (let index = 0; index < 60; index += 1) syncOther(index);
    }
    function fitScale(baseWidth) {
      const width = document.documentElement.clientWidth || window.innerWidth;
      return Math.max(0.9, (width - 16) / baseWidth);
    }
    async function paint() {
      if (!pdfDoc) return;
      closeDatePopup();
      viewer.replaceChildren();
      for (let pageNumber = 1; pageNumber <= pdfDoc.numPages; pageNumber += 1) {
          const page = await pdfDoc.getPage(pageNumber);
          const base = page.getViewport({ scale: 1 });
          const viewport = page.getViewport({ scale });
          const wrap = document.createElement('div');
          wrap.className = 'page';
          wrap.style.width = viewport.width + 'px';
          wrap.style.height = viewport.height + 'px';
          const canvas = document.createElement('canvas');
          const ratio = window.devicePixelRatio || 1;
          canvas.width = Math.floor(viewport.width * ratio);
          canvas.height = Math.floor(viewport.height * ratio);
          canvas.style.width = viewport.width + 'px';
          canvas.style.height = viewport.height + 'px';
          wrap.append(canvas);
          const layer = document.createElement('div');
          layer.className = 'annotationLayer';
          layer.style.setProperty('--scale-factor', String(viewport.scale));
          wrap.append(layer);
          viewer.append(wrap);
          const context = canvas.getContext('2d');
          await page.render({ canvasContext: context, viewport, intent: 'print', transform: ratio === 1 ? null : [ratio, 0, 0, ratio, 0, 0] }).promise;
          const annotations = await page.getAnnotations({ intent: 'display' });
          const annotationLayer = new pdfjs.AnnotationLayer({
            div: layer,
            accessibilityManager: null,
            annotationCanvasMap: new Map(),
            annotationEditorUIManager: null,
            page,
            viewport,
            structTreeLayer: null,
          });
          await annotationLayer.render({
            viewport,
            div: layer,
            annotations,
            page,
            linkService: {
              externalLinkEnabled: false,
              isInPresentationMode: false,
              eventBus: { dispatch() {}, on() {}, off() {} },
              pagesCount: pdfDoc.numPages,
              page: pageNumber,
              rotation: 0,
              addLinkAttributes() {},
              getAnchorUrl() { return '#'; },
            },
            annotationStorage: pdfDoc.annotationStorage,
            renderForms: true,
          });
          if (pageNumber === 1) baseWidth = base.width;
        }
        for (const element of document.querySelectorAll('input[name], textarea[name], select[name]')) {
          element.setAttribute('aria-label', labelFor(element.name));
          if (element.name.endsWith('_receipt')) {
            element.disabled = true;
            element.title = 'Follows the stored receipt. It cannot be changed here.';
          }
          if (/^row_\\d+_date$/.test(element.name) && !element.disabled && !element.readOnly) {
            element.type = 'date';
            element.removeAttribute('maxlength');
            if (weekStart) element.min = weekStart;
            if (weekEnd) element.max = weekEnd;
            element.readOnly = true;
            element.title = 'Choose a date in this reporting week.';
            element.addEventListener('pointerdown', (event) => {
              event.preventDefault();
              event.stopPropagation();
              openDatePopup(element);
            });
            element.addEventListener('keydown', (event) => {
              if (event.key !== 'Enter' && event.key !== ' ' && event.key !== 'ArrowDown') return;
              event.preventDefault();
              openDatePopup(element);
            });
          }
          if (/^row_\\d+_amount$/.test(element.name)) bindAmount(element);
        }
        refreshTotals();
    }
    let baseWidth = 612;
    function pdfBytes(base64) {
      const binary = atob(base64);
      const bytes = new Uint8Array(binary.length);
      for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index);
      return bytes;
    }
    async function render() {
      if (!pdfDoc || painting) return;
      painting = true;
      try {
        await paint();
      } catch (error) {
        fail(error && error.message ? error.message : 'The reimbursement form could not be opened.');
      } finally {
        painting = false;
        if (queuedPdf) void loadPdf(queuedPdf);
      }
    }
    async function loadPdf(base64) {
      queuedPdf = base64;
      if (painting) return;
      painting = true;
      try {
        while (queuedPdf) {
          const current = queuedPdf;
          queuedPdf = null;
          const doc = await pdfjs.getDocument({ data: pdfBytes(current) }).promise;
          if (queuedPdf) {
            await doc.destroy();
            continue;
          }
          if (pdfDoc && pdfDoc !== doc) await pdfDoc.destroy();
          pdfDoc = doc;
          const first = await pdfDoc.getPage(1);
          scale = fitScale(first.getViewport({ scale: 1 }).width);
          await paint();
          if (!queuedPdf) send({ type: 'loaded' });
        }
      } catch (error) {
        fail(error && error.message ? error.message : 'The reimbursement form could not be opened.');
      } finally {
        painting = false;
        if (queuedPdf) void loadPdf(queuedPdf);
      }
    }
    function onHostMessage(message) {
      const data = typeof message === 'string' ? JSON.parse(message) : message;
      if (!data || !data.type) return;
      if (data.type === 'load' && data.pdfBase64) {
        weekStart = data.weekStart || '';
        weekEnd = data.weekEnd || '';
        void loadPdf(data.pdfBase64).catch((error) => fail(error && error.message ? error.message : 'The reimbursement form could not be opened.'));
      }
      if (data.type === 'read') send({ type: 'values', requestId: data.requestId, fields: readFields() });
    }
    window.onHostMessage = onHostMessage;
    window.addEventListener('message', (event) => {
      if (event.source !== window.parent) return;
      onHostMessage(event.data);
    });
    viewer.addEventListener('input', () => { if (!refreshing) refreshTotals(); });
    viewer.addEventListener('change', () => { if (!refreshing) refreshTotals(); });
    document.getElementById('date-prev').addEventListener('click', () => {
      if (!monthOverlapsWeek(shiftMonth(dateMonth, -1))) return;
      dateMonth = shiftMonth(dateMonth, -1);
      renderDatePopup();
    });
    document.getElementById('date-next').addEventListener('click', () => {
      if (!monthOverlapsWeek(shiftMonth(dateMonth, 1))) return;
      dateMonth = shiftMonth(dateMonth, 1);
      renderDatePopup();
    });
    document.addEventListener('pointerdown', (event) => {
      const popup = document.getElementById('date-popup');
      if (popup.hidden || popup.contains(event.target)) return;
      closeDatePopup();
    });
    document.addEventListener('keydown', (event) => {
      if (event.key === 'Escape') closeDatePopup();
    });
    document.getElementById('zoom-in').addEventListener('click', () => { scale = Math.min(2.4, scale * 1.2); void render(); });
    document.getElementById('zoom-out').addEventListener('click', () => { scale = Math.max(0.7, scale / 1.2); void render(); });
    document.getElementById('zoom-fit').addEventListener('click', () => { scale = fitScale(baseWidth); void render(); });
    try {
      pdfjs = await import(config.pdfJs);
      pdfjs.GlobalWorkerOptions.workerSrc = config.worker;
      send({ type: 'ready' });
    } catch (error) {
      fail('The PDF editor could not be loaded. Check the connection and try again.');
    }
`;
}
