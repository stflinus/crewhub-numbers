/**
 * Read-only preview of the development Master tab.
 * Uses GOOGLE_SERVICE_ACCOUNT_JSON, or a file path in GOOGLE_SERVICE_ACCOUNT_FILE.
 * Prints counts and location filters. It does not print client rows or the credential.
 */
import fs from 'node:fs';

import { fetchGoogleAccessToken, readServiceAccount } from '../supabase/functions/_shared/google-access-token.ts';
import { rowsFromValues } from '../supabase/functions/_shared/manifest-source.ts';
import {
  DEVELOPMENT_MASTER_SHEET_ID,
  DEVELOPMENT_MASTER_SPREADSHEET_ID,
  DEVELOPMENT_MASTER_TAB,
  developmentMasterCoverage,
  developmentMasterMetadataUrl,
  developmentMasterSheetFromMetadata,
  developmentMasterValuesUrl,
  parseDevelopmentMasterSheet,
} from '../supabase/functions/_shared/development-master-sheet.ts';

function credentialJson(): string {
  const inline = process.env.GOOGLE_SERVICE_ACCOUNT_JSON;
  if (inline && inline.trim() !== '') {
    return inline;
  }
  const file = process.env.GOOGLE_SERVICE_ACCOUNT_FILE;
  if (file && file.trim() !== '') {
    return fs.readFileSync(file, 'utf8');
  }
  return '';
}

const account = readServiceAccount(credentialJson());
if (!account) {
  console.error('Google service account JSON is not available. Set GOOGLE_SERVICE_ACCOUNT_JSON or GOOGLE_SERVICE_ACCOUNT_FILE.');
  process.exit(2);
}

const token = await fetchGoogleAccessToken(account, fetch, Date.now());
if (!token) {
  console.error('The service account could not obtain a read-only Google token.');
  process.exit(1);
}

const metadataResponse = await fetch(developmentMasterMetadataUrl(), {
  method: 'GET',
  headers: { Authorization: `Bearer ${token}` },
});
if (!metadataResponse.ok) {
  console.error(`Spreadsheet metadata read failed with HTTP ${metadataResponse.status}.`);
  process.exit(1);
}
const sheet = developmentMasterSheetFromMetadata(await metadataResponse.json());
if (!sheet) {
  console.error(`The Master tab ${DEVELOPMENT_MASTER_SHEET_ID} was not in the spreadsheet.`);
  process.exit(1);
}
const coverage = developmentMasterCoverage(sheet);
const valuesResponse = await fetch(developmentMasterValuesUrl(coverage.requestedRange), {
  method: 'GET',
  headers: { Authorization: `Bearer ${token}` },
});
if (!valuesResponse.ok) {
  console.error(`Master tab values read failed with HTTP ${valuesResponse.status}.`);
  process.exit(1);
}
const rows = rowsFromValues(await valuesResponse.json());
if (!rows) {
  console.error('Master tab values could not be read.');
  process.exit(1);
}
const parsed = parseDevelopmentMasterSheet(rows);
const records = parsed.shows.reduce((sum, show) => sum + show.entries.length, 0);
const reasons = new Map<string, number>();
for (const item of parsed.exceptions) {
  reasons.set(item.reason, (reasons.get(item.reason) ?? 0) + 1);
}

console.log(`spreadsheet ${DEVELOPMENT_MASTER_SPREADSHEET_ID}`);
console.log(`tab ${DEVELOPMENT_MASTER_TAB} sheet ${DEVELOPMENT_MASTER_SHEET_ID}`);
console.log(`range ${coverage.requestedRange} complete ${coverage.complete}`);
console.log(`shows ${parsed.shows.length} records ${records} duplicates ${parsed.duplicateClientIds}`);
console.log('location filters:');
for (const show of parsed.shows) {
  console.log(`- ${show.tab} (${show.showStart} through ${show.showEnd}, records ${show.entries.length})`);
}
console.log('missing source fields:');
for (const field of parsed.missingFields) {
  console.log(`- ${field.field}: ${field.reason}`);
}
if (parsed.unmappedColumns.length > 0) {
  console.log(`unmapped columns with values: ${parsed.unmappedColumns.join(', ')}`);
}
if (parsed.headerMismatches.length > 0) {
  console.log('header mismatches:');
  for (const mismatch of parsed.headerMismatches) {
    console.log(`- ${mismatch}`);
  }
}
console.log('row exceptions:');
for (const [reason, count] of reasons) {
  console.log(`- ${count} ${reason}`);
}
