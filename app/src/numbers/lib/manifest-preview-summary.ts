import type { ManifestEntry } from '../supabase/functions/_shared/parse-manifest-sheet';
import { isRepName, readSalesmanTokens } from './show-report';

const attendedShowCodes = new Set(['YES', 'POP', 'NQ']);

/** Distinct salesman tokens from YES, POP, and NQ rows, in first-seen order. */
export function attendedSalesmanTokens(entries: readonly ManifestEntry[]): string[] {
  const tokens: string[] = [];
  const seen = new Set<string>();
  for (const entry of entries) {
    if (entry.kind !== 'record' || !attendedShowCodes.has(entry.showCode)) {
      continue;
    }
    for (const token of readSalesmanTokens(entry.salesman).tokens) {
      if (!isRepName(token) || seen.has(token.toLocaleLowerCase('en-US'))) {
        continue;
      }
      seen.add(token.toLocaleLowerCase('en-US'));
      tokens.push(token);
    }
  }
  return tokens;
}
