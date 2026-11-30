import type { ManifestEntry } from '../supabase/functions/_shared/parse-manifest-sheet';

const attendedShowCodes = new Set(['YES', 'POP', 'NQ']);

/** Distinct salesman tokens from YES, POP, and NQ rows, in first-seen order. */
export function attendedSalesmanTokens(entries: readonly ManifestEntry[]): string[] {
  const tokens: string[] = [];
  const seen = new Set<string>();
  for (const entry of entries) {
    if (entry.kind !== 'record' || !attendedShowCodes.has(entry.showCode)) {
      continue;
    }
    for (const part of entry.salesman.split(/[/\\&]/)) {
      const token = part.trim();
      if (token === '' || seen.has(token)) {
        continue;
      }
      seen.add(token);
      tokens.push(token);
    }
  }
  return tokens;
}
