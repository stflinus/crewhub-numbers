import { isNetworkFailure } from './auth-errors';
import { supabase } from './supabase';

export type ManifestPayInputSave = { state: 'ready'; manifestId: string } | { state: 'error'; kind: 'network' | 'unavailable' };

export async function setManifestPayInputs(input: {
  spreadsheetId: string;
  sheetId: number;
  showName: string;
  bookingId: string;
  paidOffCount: number;
  mortgagedCount: number;
  creditCardPreauthorization: boolean | null;
  checkOvernightedBeforeFriday: boolean | null;
  rescissionCleared: boolean | null;
}): Promise<ManifestPayInputSave> {
  try {
    const { data, error } = await supabase.functions.invoke('manifest-preview', {
      body: {
        spreadsheetId: input.spreadsheetId,
        sheetId: input.sheetId,
        showName: input.showName,
        bookingId: input.bookingId,
        paidOffCount: input.paidOffCount,
        mortgagedCount: input.mortgagedCount,
        creditCardPreauthorization: input.creditCardPreauthorization,
        checkOvernightedBeforeFriday: input.checkOvernightedBeforeFriday,
        rescissionCleared: input.rescissionCleared,
      },
    });
    if (error) {
      const like = error instanceof Error ? { message: error.message, name: error.name } : { message: '' };
      return { state: 'error', kind: isNetworkFailure(like) ? 'network' : 'unavailable' };
    }
    const manifestId = data && typeof data === 'object' ? (data as { manifestId?: unknown }).manifestId : undefined;
    if (typeof manifestId !== 'string') {
      return { state: 'error', kind: 'unavailable' };
    }
    return { state: 'ready', manifestId };
  } catch (error) {
    const like = error instanceof Error ? { message: error.message, name: error.name } : { message: '' };
    return { state: 'error', kind: isNetworkFailure(like) ? 'network' : 'unavailable' };
  }
}
