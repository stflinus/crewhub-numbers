/**
 * Master Manifest Sync
 *
 * Reads every event tab (e.g. "MO 12/9-12/10") in each rep's manifest,
 * pulls out each booking with its event and session details, and rebuilds
 * the "Master" tab. Optionally pushes the bookings to Supabase for CrewHub.
 *
 * Manifest layout this reads:
 *   Row 1-3   year (e.g. 2026), event date text, venue room
 *   Per session block:
 *     row  city | rep            e.g. "Evansville, IN" ... "Tabatha"
 *     row  session               e.g. "Friday 3PM" (Booking ID label in col A)
 *     row  column headers        First Name, Last Name, Email, Cell, Location ...
 *     rows bookings              Booking ID in col A
 */

const TAB = {
  MASTER: 'Master',
  SOURCES: 'Sources',
  LOG: 'Sync Log',
  SETTINGS: 'Settings',
};

const MASTER_COLS = [
  'Row ID', 'Booking ID', 'Rep', 'Event', 'State', 'City', 'Venue',
  'Event Start', 'Event End', 'Session', 'Session Date',
  'First Name', 'Last Name', 'Email', 'Main Phone', 'Cell', 'Location', 'Time',
  'Resort Name', 'Caller Name', 'Team', 'Booking Date',
  'Conf/Cxl', 'Show', 'Salesman', 'Amount', 'POP/NQ Reason', 'Notes',
  'Manifest', 'Tab', 'Spreadsheet ID', 'Sheet ID', 'Sheet Row', 'Last Synced',
];

// Manifest header text -> master column
const HEADER_MAP = {
  'first name': 'First Name',
  'last name': 'Last Name',
  'email': 'Email',
  'main phone': 'Main Phone',
  'phone': 'Main Phone',
  'cell': 'Cell',
  'location': 'Location',
  'time': 'Time',
  'resort name': 'Resort Name',
  'resort': 'Resort Name',
  'caller name': 'Caller Name',
  'caller': 'Caller Name',
  'team': 'Team',
  'booking date': 'Booking Date',
  'conf/cxl': 'Conf/Cxl',
  'show': 'Show',
  'salesman': 'Salesman',
  'amount': 'Amount',
  'pop/nq reason': 'POP/NQ Reason',
  'notes': 'Notes',
  'booking id': 'Booking ID',
};

// Some event tabs leave these headers blank. A blank header right after
// the key column is treated as the value column.
const BLANK_HEADER_AFTER = {
  'Location': 'Time',
  'Team': 'Booking Date',
  'Salesman': 'Amount',
};

const SOURCES_HEADERS = ['Active', 'Manifest Name', 'Sheet URL', 'Last Synced', 'Tabs Read', 'Bookings', 'Status'];
const LOG_HEADERS = ['Run Time', 'Duration (s)', 'Manifests OK', 'Manifests Failed', 'Total Bookings', 'Supabase', 'Details'];

const DEFAULT_SETTINGS = [
  ['Setting', 'Value', 'Notes'],
  ['Days back to sync', 45, 'Events that ended more than this many days ago are skipped. Future events are always included.'],
  ['Sync all history', 'FALSE', 'TRUE pulls every event tab regardless of date (slower).'],
  ['Skip tabs named', 'Master, Master Copy, Sheet*', 'Comma list. * matches anything.'],
  ['Sync interval (minutes)', 10, '1, 5, 10, 15 or 30. Run "Install auto-sync" after changing.'],
  ['Active hours', '7-22', 'Auto-sync only runs between these hours (24h clock). "0-24" = all day.'],
  ['Full refresh every (hours)', 6, 'Re-reads every manifest this often even if unchanged, so the date window rolls forward.'],
  ['Push to Supabase', 'FALSE', 'TRUE to send bookings to Supabase after each sync.'],
  ['Supabase URL', '', 'e.g. https://xxxx.supabase.co'],
  ['Supabase table', 'master_manifest', 'Table name from the SQL setup file.'],
  ['Log rows to keep', 500, 'Older Sync Log rows are trimmed.'],
];

const WEEKDAYS = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'];

/* ------------------------------------------------------------------ */
/* Menu                                                                */
/* ------------------------------------------------------------------ */

function onOpen() {
  SpreadsheetApp.getUi()
    .createMenu('Master Manifest')
    .addItem('Sync now', 'syncNow')
    .addSeparator()
    .addItem('Check manifests (test access)', 'checkSources')
    .addSeparator()
    .addItem('Install auto-sync', 'installTrigger')
    .addItem('Remove auto-sync', 'removeTrigger')
    .addItem('Set Supabase key', 'setSupabaseKey')
    .addItem('Backfill history to Supabase', 'backfillHistory')
    .addSeparator()
    .addItem('First-time setup', 'setup')
    .addToUi();
}

/* ------------------------------------------------------------------ */
/* Setup                                                               */
/* ------------------------------------------------------------------ */

function setup() {
  const ss = SpreadsheetApp.getActive();

  const master = getOrCreate_(ss, TAB.MASTER);
  master.getRange(1, 1, 1, MASTER_COLS.length).setValues([MASTER_COLS]);
  styleHeader_(master);

  const sources = getOrCreate_(ss, TAB.SOURCES);
  if (sources.getLastRow() === 0) {
    sources.getRange(1, 1, 1, SOURCES_HEADERS.length).setValues([SOURCES_HEADERS]);
    sources.getRange('A2:A50').insertCheckboxes();
  }
  styleHeader_(sources);

  const log = getOrCreate_(ss, TAB.LOG);
  if (log.getLastRow() === 0) log.getRange(1, 1, 1, LOG_HEADERS.length).setValues([LOG_HEADERS]);
  styleHeader_(log);

  const settings = getOrCreate_(ss, TAB.SETTINGS);
  if (settings.getLastRow() === 0) {
    settings.getRange(1, 1, DEFAULT_SETTINGS.length, 3).setValues(DEFAULT_SETTINGS);
  } else {
    // Add any settings introduced since the sheet was first set up.
    const have = settings.getRange(1, 1, settings.getLastRow(), 1).getValues().map(v => norm_(v[0]));
    const missing = DEFAULT_SETTINGS.filter(r => have.indexOf(norm_(r[0])) === -1);
    if (missing.length) settings.getRange(settings.getLastRow() + 1, 1, missing.length, 3).setValues(missing);
  }
  settings.autoResizeColumns(1, 3);
  styleHeader_(settings);

  const blank = ss.getSheetByName('Sheet1');
  if (blank && ss.getSheets().length > 1 && blank.getLastRow() === 0) ss.deleteSheet(blank);

  protectMaster_(master);
  ss.setActiveSheet(sources);
}

/* ------------------------------------------------------------------ */
/* Sync                                                                */
/* ------------------------------------------------------------------ */

function syncNow() {
  const r = runSync_();
  try {
    SpreadsheetApp.getActive().toast(
      r.skipped ? 'A sync is already running.' :
        `${r.total} bookings from ${r.ok} manifest(s). ${r.failed} failed.`,
      'Master Manifest', 8);
  } catch (e) { /* no UI from a trigger */ }
}

function scheduledSync() {
  const s = readSettings_(SpreadsheetApp.getActive());
  const hour = Number(Utilities.formatDate(new Date(), Session.getScriptTimeZone(), 'H'));
  if (hour < s.startHour || hour >= s.endHour) return;   // outside active hours
  runSync_(false);
}

/** Menu "Sync now" re-reads every manifest. */
function runSync_(force) {
  if (force === undefined) force = true;
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(10000)) return { skipped: true };

  const started = new Date();
  const ss = SpreadsheetApp.getActive();
  const settings = readSettings_(ss);
  const sourcesSheet = ss.getSheetByName(TAB.SOURCES);
  const master = ss.getSheetByName(TAB.MASTER);
  const details = [];
  let ok = 0, failed = 0, unchanged = 0, supa = 'Off';

  try {
    const sources = readSources_(sourcesSheet).filter(s => s.active);
    const mIdx = MASTER_COLS.indexOf('Manifest');
    const previous = {};
    readMasterRows_(master).forEach(r => {
      if (!r[0]) return;
      (previous[r[mIdx]] = previous[r[mIdx]] || []).push(r);
    });

    const out = [];
    const seen = {};
    const pulled = {};   // manifests read fresh this run; only their rows are sent to Supabase
    const refreshMs = settings.fullRefreshHours * 3600000;

    sources.forEach(src => {
      // Skip manifests nobody has edited since the last good read.
      if (!force && src.lastOk && src.lastSynced instanceof Date &&
          started - src.lastSynced < refreshMs) {
        const updated = lastUpdated_(src.url);
        if (updated && updated < src.lastSynced) {
          (previous[src.name] || []).forEach(r => { if (!seen[r[0]]) { seen[r[0]] = true; out.push(r); } });
          unchanged++;
          ok++;
          return;
        }
      }

      try {
        const res = pullManifest_(src, settings, started);
        res.rows.forEach(r => {
          let id = r[0];
          if (seen[id]) {
            // Same Booking ID twice: keep both, make the second unique.
            id = id + '#' + r[mIdx] + ':' + r[MASTER_COLS.indexOf('Tab')] + ':' + r[MASTER_COLS.indexOf('Sheet Row')];
            r[0] = id;
            details.push('Duplicate Booking ID ' + r[1] + ' (' + src.name + ', ' + r[MASTER_COLS.indexOf('Tab')] + ')');
          }
          seen[id] = true;
          out.push(r);
        });
        writeSourceStatus_(sourcesSheet, src.row, started, res.tabs, res.rows.length, 'OK');
        pulled[src.name] = true;
        ok++;
      } catch (err) {
        failed++;
        const msg = String(err && err.message ? err.message : err);
        writeSourceStatus_(sourcesSheet, src.row, null, '', '', 'ERROR: ' + msg);
        details.push(src.name + ': ' + msg);
        // Keep this manifest's last good rows so a temporary problem does not wipe them.
        (previous[src.name] || []).forEach(r => { if (!seen[r[0]]) { seen[r[0]] = true; out.push(r); } });
      }
    });

    if (unchanged === sources.length) {
      return { ok, failed, total: out.length, unchanged: true };   // nothing edited: no writes
    }

    writeMaster_(master, out);

    if (settings.pushToSupabase) {
      try {
        pushToSupabase_(settings, out.filter(r => pulled[r[mIdx]]), started);
        supa = 'OK';
      } catch (err) {
        supa = 'ERROR';
        details.push('Supabase: ' + (err.message || err));
      }
    }

    if (unchanged) details.unshift(unchanged + ' unchanged');
    appendLog_(ss, started, ok, failed, out.length, supa, details.slice(0, 20).join(' | '), settings.logKeep);
    return { ok, failed, total: out.length };
  } finally {
    lock.releaseLock();
  }
}

/* ------------------------------------------------------------------ */
/* Manifest parsing                                                    */
/* ------------------------------------------------------------------ */

function pullManifest_(src, settings, syncTime) {
  if (!src.url) throw new Error('No Sheet URL.');
  const book = SpreadsheetApp.openByUrl(src.url);
  const cutoff = new Date(syncTime.getTime() - settings.daysBack * 86400000);
  const rows = [];
  let tabs = 0;

  const sheets = book.getSheets();
  const events = datedTabs_(sheets.map(s => s.getName()), syncTime);

  sheets.forEach((sheet, i) => {
    const name = sheet.getName();
    if (isSkipped_(name, settings.skipTabs)) return;

    const event = events[i];
    if (!settings.allHistory) {
      if (!event.end) return;                    // undated tab: only in full-history mode
      if (event.end < cutoff) return;
    }

    const values = sheet.getDataRange().getDisplayValues().map(r => r.slice(0, 26));
    if (values.length < 3) return;
    event.venue = findVenue_(values);

    tabs++;
    parseTab_(values, event).forEach(b => {
      const rec = {};
      MASTER_COLS.forEach(c => { rec[c] = ''; });
      Object.assign(rec, b);
      rec['Rep'] = b['Rep'] || src.name;
      rec['Manifest'] = src.name;
      rec['Tab'] = name;
      rec['Spreadsheet ID'] = book.getId();
      rec['Sheet ID'] = sheet.getSheetId();
      rec['Event'] = name.trim();
      rec['State'] = event.state;
      rec['Venue'] = event.venue;
      rec['Event Start'] = event.start || '';
      rec['Event End'] = event.end || '';
      rec['Session Date'] = sessionDate_(b['Session'], event) || '';
      rec['Last Synced'] = syncTime;
      rec['Row ID'] = b['Booking ID']
        ? String(b['Booking ID']).trim()
        : `${slug_(src.name)}:${slug_(name)}:${b['Sheet Row']}`;
      rows.push(MASTER_COLS.map(c => rec[c]));
    });
  });

  return { rows, tabs };
}

/** Finds each session block in a tab and returns its bookings. */
function parseTab_(values, event) {
  const out = [];
  let cols = null;          // colIndex -> master column
  let firstCol = -1;        // column holding First Name
  let idCol = -1;
  let session = '';
  let city = '';
  let rep = '';

  for (let r = 0; r < values.length; r++) {
    const row = values[r];
    const lower = row.map(v => norm_(v));

    const fnIdx = lower.indexOf('first name');
    if (fnIdx >= 0 && lower.indexOf('last name') >= 0) {
      // Header row of a new session block.
      cols = mapHeader_(row);
      firstCol = fnIdx;
      idCol = lower.indexOf('booking id');
      if (idCol < 0 && fnIdx > 0) idCol = 0;     // IDs sit in column A, labelled one row up

      const above1 = r >= 1 ? values[r - 1] : [];
      const above2 = r >= 2 ? values[r - 2] : [];
      session = cleanSession_(above1[fnIdx]) || session;
      if (above2[fnIdx] && !looksLikeSession_(above2[fnIdx])) city = String(above2[fnIdx]).trim();
      rep = findRep_(above2, fnIdx) || rep;
      continue;
    }
    if (!cols) continue;

    const first = String(row[firstCol] || '').trim();
    const last = String(row[firstCol + 1] || '').trim();
    const id = idCol >= 0 ? String(row[idCol] || '').trim() : '';
    const validId = /^[A-Z]\d/i.test(id) && id.length >= 5;
    if (!first && !last && !validId) continue;
    if (!first && !last && !hasDataBeyondName_(row, cols, firstCol)) continue;   // empty slot
    if (!validId && looksLikeSession_(first)) continue;       // next block's session label
    if (!validId && !last && !hasDataBeyondName_(row, cols, firstCol)) continue;  // stray label

    const b = { 'Session': session, 'City': city, 'Rep': rep, 'Sheet Row': r + 1 };
    Object.keys(cols).forEach(ci => { b[cols[ci]] = String(row[ci] || '').trim(); });
    b['Booking ID'] = validId ? id : '';
    out.push(b);
  }
  return out;
}

function mapHeader_(row) {
  const cols = {};
  let prev = '';
  row.forEach((h, i) => {
    const key = norm_(h);
    let master = HEADER_MAP[key] || '';
    if (!key && BLANK_HEADER_AFTER[prev]) master = BLANK_HEADER_AFTER[prev];
    if (master && Object.values(cols).indexOf(master) === -1) cols[i] = master;
    prev = master || (key ? '__other' : '');
  });
  return cols;
}

function hasDataBeyondName_(row, cols, firstCol) {
  return Object.keys(cols).some(ci => Number(ci) > firstCol + 1 && String(row[ci] || '').trim());
}

function looksLikeSession_(v) {
  const s = norm_(v);
  return WEEKDAYS.some(d => s.indexOf(d) === 0) && /\d/.test(s);
}

function cleanSession_(v) {
  return looksLikeSession_(v) ? String(v).trim() : '';
}

function findRep_(row, fnIdx) {
  for (let i = fnIdx + 1; i < Math.min(row.length, fnIdx + 8); i++) {
    const v = String(row[i] || '').trim();
    if (v && /^[A-Za-z .'-]+$/.test(v) && v.length < 30) return v;
  }
  return '';
}

/**
 * Event dates for every tab, from tab names like "MO 12/9-12/10".
 * Tabs are kept newest-first, so the year is worked out from tab order:
 * the first dated tab is placed nearest today, and each time the dates
 * jump forward while walking back through the tabs, the year drops by one.
 */
function datedTabs_(names, today) {
  let year = null;
  let prev = null;
  return names.map(name => {
    const ev = { state: '', start: null, end: null, venue: '' };
    const m = String(name).trim().match(/^([A-Za-z]{2})\b\s*(?:(\d{1,2})\/(\d{1,2})(?:\s*-\s*(\d{1,2})\/(\d{1,2}))?)?/);
    if (!m) return ev;
    ev.state = m[1].toUpperCase();
    if (!m[2]) return ev;

    const sm = Number(m[2]), sd = Number(m[3]);
    if (year === null) {
      year = today.getFullYear();
      if (new Date(year, sm - 1, sd) > new Date(today.getTime() + 120 * 86400000)) year--;
    } else if (new Date(year, sm - 1, sd) > new Date(prev.getTime() + 45 * 86400000)) {
      year--;
    }
    ev.start = new Date(year, sm - 1, sd);
    if (m[4]) {
      const em = Number(m[4]), ed = Number(m[5]);
      ev.end = new Date(em < sm ? year + 1 : year, em - 1, ed);
    } else {
      ev.end = ev.start;
    }
    prev = ev.start;
    return ev;
  });
}

function findVenue_(values) {
  for (let r = 0; r < Math.min(8, values.length); r++) {
    for (let c = 0; c < Math.min(6, values[r].length); c++) {
      const v = String(values[r][c]).trim();
      if (/\broom\b/i.test(v) && v.length < 60) return v;
    }
  }
  return '';
}

/** "Saturday 10AM" + event dates -> the matching calendar date. */
function sessionDate_(session, ev) {
  if (!session || !ev.start) return null;
  const s = norm_(session);
  const day = WEEKDAYS.findIndex(d => s.indexOf(d) === 0);
  if (day < 0) return null;
  for (let d = new Date(ev.start); d <= ev.end; d = new Date(d.getTime() + 86400000)) {
    if (d.getDay() === day) return d;
  }
  return null;
}

function isSkipped_(name, patterns) {
  const n = norm_(name);
  return patterns.some(p => {
    const re = new RegExp('^' + p.split('*').map(x => x.replace(/[.+?^${}()|[\]\\]/g, '\\$&')).join('.*') + '$');
    return re.test(n);
  });
}

/* ------------------------------------------------------------------ */
/* Master tab                                                          */
/* ------------------------------------------------------------------ */

/** Reads the Master tab by header name, so older layouts still line up with MASTER_COLS. */
function readMasterRows_(master) {
  const last = master.getLastRow();
  const width = master.getLastColumn();
  if (last < 2 || width < 1) return [];
  const header = master.getRange(1, 1, 1, width).getValues()[0].map(h => String(h).trim());
  const idx = MASTER_COLS.map(c => header.indexOf(c));
  return master.getRange(2, 1, last - 1, width).getValues().map(v => idx.map(i => (i >= 0 ? v[i] : '')));
}

function writeMaster_(master, rows) {
  const width = MASTER_COLS.length;
  master.getRange(1, 1, 1, width).setValues([MASTER_COLS]);

  const sIdx = MASTER_COLS.indexOf('Session Date');
  const eIdx = MASTER_COLS.indexOf('Event Start');
  const rIdx = MASTER_COLS.indexOf('Rep');
  rows.sort((a, b) =>
    (time_(b[eIdx]) - time_(a[eIdx])) ||
    String(a[rIdx]).localeCompare(String(b[rIdx])) ||
    (time_(a[sIdx]) - time_(b[sIdx])) ||
    (Number(a[MASTER_COLS.indexOf('Sheet Row')]) - Number(b[MASTER_COLS.indexOf('Sheet Row')])));

  const last = master.getLastRow();
  if (last > 1) master.getRange(2, 1, last - 1, Math.max(width, master.getLastColumn())).clearContent();
  if (rows.length) {
    if (master.getMaxRows() < rows.length + 1) {
      master.insertRowsAfter(master.getMaxRows(), rows.length + 1 - master.getMaxRows());
    }
    // Keep text as typed (no auto-converting "$1,000" or "2:45 PM"), except the real date and number columns.
    const typed = ['Event Start', 'Event End', 'Session Date', 'Last Synced', 'Sheet Row', 'Sheet ID'];
    MASTER_COLS.forEach((c, i) => {
      if (typed.indexOf(c) === -1) master.getRange(2, i + 1, rows.length, 1).setNumberFormat('@');
    });
    master.getRange(2, 1, rows.length, width).setValues(rows);
    ['Event Start', 'Event End', 'Session Date'].forEach(c => {
      master.getRange(2, MASTER_COLS.indexOf(c) + 1, rows.length, 1).setNumberFormat('m/d/yyyy');
    });
    master.getRange(2, MASTER_COLS.indexOf('Last Synced') + 1, rows.length, 1).setNumberFormat('m/d/yyyy h:mm am/pm');
    ['Sheet Row', 'Sheet ID'].forEach(c => {
      master.getRange(2, MASTER_COLS.indexOf(c) + 1, rows.length, 1).setNumberFormat('0');
    });
  }
  master.setFrozenRows(1);
}

function protectMaster_(master) {
  if (master.getProtections(SpreadsheetApp.ProtectionType.SHEET).length) return;
  master.protect().setDescription('Filled by sync. Edit the rep manifests instead.').setWarningOnly(true);
}

/* ------------------------------------------------------------------ */
/* Sources / Settings                                                  */
/* ------------------------------------------------------------------ */

function readSources_(sheet) {
  const last = sheet.getLastRow();
  if (last < 2) return [];
  return sheet.getRange(2, 1, last - 1, 7).getValues().map((v, i) => ({
    row: i + 2,
    active: v[0] === true || String(v[0]).toUpperCase() === 'TRUE',
    name: String(v[1]).trim(),
    url: String(v[2]).trim(),
    lastSynced: v[3],
    lastOk: String(v[6]).indexOf('OK') === 0,
  })).filter(s => s.name || s.url).map(s => Object.assign(s, { name: s.name || 'Manifest ' + (s.row - 1) }));
}

/** When the manifest file was last edited (null if it cannot be checked). */
function lastUpdated_(url) {
  const m = String(url).match(/\/d\/([a-zA-Z0-9_-]+)/);
  if (!m) return null;
  try { return DriveApp.getFileById(m[1]).getLastUpdated(); } catch (e) { return null; }
}

function writeSourceStatus_(sheet, row, time, tabs, count, status) {
  if (time) sheet.getRange(row, 4).setValue(time).setNumberFormat('m/d/yyyy h:mm am/pm');
  sheet.getRange(row, 5, 1, 3).setValues([[tabs, count, status]]);
}

function readSettings_(ss) {
  const sheet = ss.getSheetByName(TAB.SETTINGS);
  const s = {};
  if (sheet && sheet.getLastRow() > 1) {
    sheet.getRange(2, 1, sheet.getLastRow() - 1, 2).getValues().forEach(v => { s[norm_(v[0])] = v[1]; });
  }
  const bool = v => v === true || String(v).toUpperCase() === 'TRUE';
  const days = parseInt(s['days back to sync'], 10);
  return {
    daysBack: isNaN(days) ? 45 : days,
    allHistory: bool(s['sync all history']),
    skipTabs: String(s['skip tabs named'] || 'Master, Master Copy, Sheet*').split(',').map(norm_).filter(Boolean),
    interval: parseInt(s['sync interval (minutes)'], 10) || 10,
    fullRefreshHours: parseFloat(s['full refresh every (hours)']) || 6,
    startHour: hours_(s['active hours'])[0],
    endHour: hours_(s['active hours'])[1],
    pushToSupabase: bool(s['push to supabase']),
    supabaseUrl: String(s['supabase url'] || '').replace(/\/+$/, ''),
    supabaseTable: String(s['supabase table'] || 'master_manifest').trim(),
    logKeep: parseInt(s['log rows to keep'], 10) || 500,
  };
}

function checkSources() {
  const ss = SpreadsheetApp.getActive();
  const sheet = ss.getSheetByName(TAB.SOURCES);
  const settings = readSettings_(ss);
  const lines = readSources_(sheet).map(src => {
    try {
      const book = SpreadsheetApp.openByUrl(src.url);
      const tabs = book.getSheets().map(s => s.getName()).filter(n => !isSkipped_(n, settings.skipTabs));
      sheet.getRange(src.row, 7).setValue('Access OK');
      return `OK  ${src.name}: ${tabs.length} event tabs`;
    } catch (err) {
      sheet.getRange(src.row, 7).setValue('ERROR: ' + (err.message || err));
      return `ERROR  ${src.name}: ${err.message || err}`;
    }
  });
  SpreadsheetApp.getUi().alert(lines.length ? lines.join('\n') : 'No manifests listed yet.');
}

/* ------------------------------------------------------------------ */
/* Triggers                                                            */
/* ------------------------------------------------------------------ */

function installTrigger() {
  removeTrigger(true);
  const mins = readSettings_(SpreadsheetApp.getActive()).interval;
  const every = [1, 5, 10, 15, 30].indexOf(mins) >= 0 ? mins : 5;
  ScriptApp.newTrigger('scheduledSync').timeBased().everyMinutes(every).create();
  try { SpreadsheetApp.getActive().toast(`Auto-sync on: every ${every} minute(s).`, 'Master Manifest', 6); } catch (e) {}
}

function removeTrigger(silent) {
  ScriptApp.getProjectTriggers()
    .filter(t => t.getHandlerFunction() === 'scheduledSync')
    .forEach(t => ScriptApp.deleteTrigger(t));
  if (silent !== true) {
    try { SpreadsheetApp.getActive().toast('Auto-sync off.', 'Master Manifest', 6); } catch (e) {}
  }
}

/* ------------------------------------------------------------------ */
/* Supabase                                                            */
/* ------------------------------------------------------------------ */

function setSupabaseKey() {
  const ui = SpreadsheetApp.getUi();
  const res = ui.prompt('Supabase service_role key', 'Stored in Script Properties, never in the sheet.', ui.ButtonSet.OK_CANCEL);
  if (res.getSelectedButton() !== ui.Button.OK) return;
  PropertiesService.getScriptProperties().setProperty('SUPABASE_KEY', res.getResponseText().trim());
  ui.alert('Key saved.');
}

/**
 * Sends rows to the master_manifest table, then removes rows of the same shows that were
 * not in this push (deleted or moved bookings). Shows not in the push keep their rows as history.
 */
function pushToSupabase_(settings, rows, syncTime) {
  const key = PropertiesService.getScriptProperties().getProperty('SUPABASE_KEY');
  if (!settings.supabaseUrl || !key) throw new Error('Supabase URL or key not set.');
  if (!rows.length) return;

  const base = settings.supabaseUrl + '/rest/v1/';
  const auth = { apikey: key, Authorization: 'Bearer ' + key };
  const stamp = syncTime.toISOString();
  const col = c => MASTER_COLS.indexOf(c);
  const t = v => supaText_(v);

  const records = [];
  const shows = {};
  rows.forEach(r => {
    const spreadsheetId = t(r[col('Spreadsheet ID')]);
    const sheetId = Number(r[col('Sheet ID')]);
    const sourceRow = Number(r[col('Sheet Row')]);
    if (!spreadsheetId || !(sheetId >= 0) || !(sourceRow >= 1)) return;   // rows from before ids were recorded
    shows[spreadsheetId + ':' + sheetId] = { spreadsheetId: spreadsheetId, sheetId: sheetId };
    records.push({
      row_id: t(r[0]),
      booking_id: t(r[col('Booking ID')]),
      rep: t(r[col('Rep')]),
      manifest: t(r[col('Manifest')]),
      spreadsheet_id: spreadsheetId,
      sheet_id: sheetId,
      event_name: t(r[col('Event')]),
      state: t(r[col('State')]),
      city: t(r[col('City')]),
      venue: t(r[col('Venue')]),
      event_start: dateOnly_(r[col('Event Start')]),
      event_end: dateOnly_(r[col('Event End')]),
      session: t(r[col('Session')]),
      session_date: dateOnly_(r[col('Session Date')]),
      source_row: sourceRow,
      first_name: t(r[col('First Name')]),
      last_name: t(r[col('Last Name')]),
      email: t(r[col('Email')]),
      main_phone: t(r[col('Main Phone')]),
      cell: t(r[col('Cell')]),
      location: t(r[col('Location')]),
      appointment_time: t(r[col('Time')]),
      resort_name: t(r[col('Resort Name')]),
      caller_name: t(r[col('Caller Name')]),
      team: t(r[col('Team')]),
      booking_date: t(r[col('Booking Date')]),
      conf_cxl: t(r[col('Conf/Cxl')]),
      show_code: t(r[col('Show')]),
      salesman: t(r[col('Salesman')]),
      amount: t(r[col('Amount')]),
      pop_nq_reason: t(r[col('POP/NQ Reason')]),
      notes: t(r[col('Notes')]),
      synced_at: stamp,
    });
  });

  for (let i = 0; i < records.length; i += 500) {
    const resp = UrlFetchApp.fetch(base + encodeURIComponent(settings.supabaseTable) + '?on_conflict=row_id', {
      method: 'post',
      contentType: 'application/json',
      headers: Object.assign({ Prefer: 'resolution=merge-duplicates,return=minimal' }, auth),
      payload: JSON.stringify(records.slice(i, i + 500)),
      muteHttpExceptions: true,
    });
    if (resp.getResponseCode() >= 300) throw new Error('Upsert ' + resp.getResponseCode() + ': ' + resp.getContentText().slice(0, 200));
  }

  const resp = UrlFetchApp.fetch(base + 'rpc/prune_master_manifest', {
    method: 'post',
    contentType: 'application/json',
    headers: auth,
    payload: JSON.stringify({ p_synced_at: stamp, p_shows: Object.keys(shows).map(k => shows[k]) }),
    muteHttpExceptions: true,
  });
  if (resp.getResponseCode() >= 300) throw new Error('Cleanup ' + resp.getResponseCode() + ': ' + resp.getContentText().slice(0, 200));
}

/** Text for Supabase. Dates the sheet turned into date values are written back the way they look. */
function supaText_(v) {
  if (v === null || v === undefined) return '';
  if (v instanceof Date) {
    if (isNaN(v.getTime())) return '';
    const tz = Session.getScriptTimeZone();
    return v.getFullYear() < 1901
      ? Utilities.formatDate(v, tz, 'h:mm a')
      : Utilities.formatDate(v, tz, 'M/d/yyyy');
  }
  return String(v).trim();
}

/**
 * One-time (or occasional) history load: reads every event tab of every manifest, ignoring the
 * date window, and sends it to Supabase. The Master tab is not changed. Runs one manifest at a
 * time and stops before Google's time limit; run it again until it says it is finished.
 */
function backfillHistory() {
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(10000)) {
    SpreadsheetApp.getActive().toast('A sync is running. Try again in a minute.', 'Master Manifest', 6);
    return;
  }
  const started = new Date();
  const props = PropertiesService.getScriptProperties();
  const ss = SpreadsheetApp.getActive();
  const settings = readSettings_(ss);
  const history = Object.assign({}, settings, { allHistory: true });
  const sources = readSources_(ss.getSheetByName(TAB.SOURCES)).filter(s => s.active);
  const done = [];
  try {
    let next = Number(props.getProperty('BACKFILL_NEXT') || 0);
    while (next < sources.length) {
      if (new Date() - started > 4 * 60 * 1000) break;   // leave room before the 6-minute limit
      const src = sources[next];
      const res = pullManifest_(src, history, new Date());
      const seen = {};
      res.rows.forEach(r => {
        if (seen[r[0]]) r[0] = r[0] + '#' + r[MASTER_COLS.indexOf('Tab')] + ':' + r[MASTER_COLS.indexOf('Sheet Row')];
        seen[r[0]] = true;
      });
      pushToSupabase_(settings, res.rows, new Date());
      done.push(src.name + ' (' + res.rows.length + ' rows, ' + res.tabs + ' tabs)');
      next++;
      props.setProperty('BACKFILL_NEXT', String(next));
    }
    const finished = next >= sources.length;
    if (finished) props.deleteProperty('BACKFILL_NEXT');
    appendLog_(ss, started, done.length, 0, 0, 'Backfill', (finished ? 'Backfill finished. ' : 'Backfill paused, run again. ') + done.join(', '), settings.logKeep);
    ss.toast(finished ? 'History backfill finished.' : 'Backfill paused before the time limit. Run it again to continue.', 'Master Manifest', 10);
  } catch (err) {
    appendLog_(ss, started, done.length, 1, 0, 'ERROR', 'Backfill: ' + (err.message || err), settings.logKeep);
    ss.toast('Backfill stopped: ' + (err.message || err), 'Master Manifest', 10);
  } finally {
    lock.releaseLock();
  }
}

function toJson_(v) {
  if (v instanceof Date) return isNaN(v.getTime()) ? null : v.toISOString();
  return v === '' ? null : v;
}

function dateOnly_(v) {
  if (!(v instanceof Date) || isNaN(v.getTime())) return null;
  return Utilities.formatDate(v, Session.getScriptTimeZone(), 'yyyy-MM-dd');
}

/* ------------------------------------------------------------------ */
/* Log + utilities                                                     */
/* ------------------------------------------------------------------ */

function appendLog_(ss, started, ok, failed, total, supa, details, keep) {
  const log = ss.getSheetByName(TAB.LOG);
  if (!log) return;
  const secs = Math.round((new Date() - started) / 100) / 10;
  log.insertRowAfter(1);
  log.getRange(2, 1, 1, LOG_HEADERS.length).setValues([[started, secs, ok, failed, total, supa, details]]);
  log.getRange(2, 1).setNumberFormat('m/d/yyyy h:mm:ss am/pm');
  const extra = log.getLastRow() - 1 - keep;
  if (extra > 0) log.deleteRows(keep + 2, extra);
}

function getOrCreate_(ss, name) {
  return ss.getSheetByName(name) || ss.insertSheet(name);
}

function styleHeader_(sheet) {
  const cols = Math.max(1, sheet.getLastColumn());
  sheet.getRange(1, 1, 1, cols).setFontWeight('bold').setBackground('#1f2937').setFontColor('#ffffff');
  sheet.setFrozenRows(1);
}

function hours_(v) {
  if (v instanceof Date) return [v.getMonth() + 1, v.getDate()];   // "7-22" auto-read as a date
  const m = String(v || '').match(/(\d{1,2})\s*-\s*(\d{1,2})/);
  return m ? [Number(m[1]), Number(m[2])] : [0, 24];
}

function time_(v) {
  return v instanceof Date ? v.getTime() : 0;
}

function norm_(s) {
  return String(s == null ? '' : s).toLowerCase().replace(/\s+/g, ' ').trim();
}

function slug_(s) {
  return norm_(s).replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
}
