import { isNetworkFailure } from './auth-errors';
import {
  interpretDealNotes,
  interpretNoteDeals,
  type DealNote,
  type NoteDeal,
} from './parse-deal-notes';
import { supabase } from './supabase';

export type NoteLoad<T> =
  | { state: 'ready'; rows: T[] }
  | { state: 'error'; kind: 'network' | 'unavailable' };

function failureKind(error: { message?: string; code?: string; status?: number }): 'network' | 'unavailable' {
  return isNetworkFailure(error) ? 'network' : 'unavailable';
}

/** Loads notes for one deal. The function accepts the deal id and no author. */
export async function loadDealNotes(
  dealId: string,
  view: 'ids' | 'names',
): Promise<NoteLoad<DealNote>> {
  try {
    const { data, error, status } = await supabase.rpc('deal_notes', { target_deal: dealId });
    if (error) {
      return { state: 'error', kind: failureKind({ message: error.message, code: error.code, status }) };
    }
    const payload = interpretDealNotes(data, view);
    if (payload.status === 'invalid') {
      return { state: 'error', kind: 'unavailable' };
    }
    return { state: 'ready', rows: payload.rows };
  } catch (error) {
    const like =
      error instanceof Error ? { message: error.message, name: error.name } : { message: '' };
    return { state: 'error', kind: isNetworkFailure(like) ? 'network' : 'unavailable' };
  }
}

/** Adds one note. The database records the signed-in employee and the time. */
export async function addDealNote(
  dealId: string,
  noteText: string,
  view: 'ids' | 'names',
): Promise<NoteLoad<DealNote>> {
  try {
    const { data, error, status } = await supabase.rpc('add_deal_note', {
      target_deal: dealId,
      note_body: noteText,
    });
    if (error) {
      return { state: 'error', kind: failureKind({ message: error.message, code: error.code, status }) };
    }
    const payload = interpretDealNotes(data, view);
    if (payload.status === 'invalid') {
      return { state: 'error', kind: 'unavailable' };
    }
    return { state: 'ready', rows: payload.rows };
  } catch (error) {
    const like =
      error instanceof Error ? { message: error.message, name: error.name } : { message: '' };
    return { state: 'error', kind: isNetworkFailure(like) ? 'network' : 'unavailable' };
  }
}

/** Deals the signed-in employee may annotate, without client contact fields. */
export async function loadNoteDeals(): Promise<NoteLoad<NoteDeal>> {
  try {
    const { data, error, status } = await supabase.rpc('note_deals');
    if (error) {
      return { state: 'error', kind: failureKind({ message: error.message, code: error.code, status }) };
    }
    const payload = interpretNoteDeals(data);
    if (payload.status === 'invalid') {
      return { state: 'error', kind: 'unavailable' };
    }
    return { state: 'ready', rows: payload.rows };
  } catch (error) {
    const like =
      error instanceof Error ? { message: error.message, name: error.name } : { message: '' };
    return { state: 'error', kind: isNetworkFailure(like) ? 'network' : 'unavailable' };
  }
}
