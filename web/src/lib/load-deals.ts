import { isNetworkFailure } from '../../../app/src/numbers/lib/auth-errors';
import {
  interpretDealNotes,
  type DealNote,
} from '../../../app/src/numbers/lib/parse-deal-notes';
import {
  interpretDealStatus,
  interpretDeals,
  type DealRow,
  type DealStatus,
} from '../../../app/src/numbers/lib/parse-deals';
import { supabase } from './supabase';

export type DealLoad =
  | { state: 'ready'; rows: DealRow[] }
  | { state: 'error'; kind: 'network' | 'unavailable' };

export type DealStatusUpdate =
  | { state: 'ready'; status: DealStatus }
  | { state: 'error'; kind: 'network' | 'unavailable' };

export type NoteLoad =
  | { state: 'ready'; rows: DealNote[] }
  | { state: 'error'; kind: 'network' | 'unavailable' };

function failureKind(error: unknown): 'network' | 'unavailable' {
  const like = error instanceof Error ? { message: error.message, name: error.name } : { message: '' };
  return isNetworkFailure(like) ? 'network' : 'unavailable';
}

/** Loads every written deal. Support receives employee ids. Admin receives legal names. */
export async function loadAllDeals(view: 'ids' | 'names'): Promise<DealLoad> {
  try {
    const { data, error } = await supabase.rpc('all_deals');
    if (error) {
      return { state: 'error', kind: failureKind(error) };
    }
    const payload = interpretDeals(data, view, 'full');
    if (payload.status === 'invalid') {
      return { state: 'error', kind: 'unavailable' };
    }
    return { state: 'ready', rows: payload.rows };
  } catch (error) {
    return { state: 'error', kind: failureKind(error) };
  }
}

/** Loads retained road-team deals for a team lead, including correction status. */
export async function loadTeamDeals(view: 'ids' | 'names' = 'ids'): Promise<DealLoad> {
  try {
    const { data, error } = await supabase.rpc('team_deals');
    if (error) {
      return { state: 'error', kind: failureKind(error) };
    }
    const payload = interpretDeals(data, view, 'basic');
    if (payload.status === 'invalid') {
      return { state: 'error', kind: 'unavailable' };
    }
    return { state: 'ready', rows: payload.rows };
  } catch (error) {
    return { state: 'error', kind: failureKind(error) };
  }
}

/** Stores Paid in Full or Canceled. The database records the signed-in employee. */
export async function updateDealStatus(dealId: string, status: DealStatus): Promise<DealStatusUpdate> {
  try {
    const { data, error } = await supabase.rpc('set_deal_status', {
      target_deal: dealId,
      next_status: status,
    });
    if (error) {
      return { state: 'error', kind: failureKind(error) };
    }
    const stored = interpretDealStatus(data, dealId, status);
    if (stored === null) {
      return { state: 'error', kind: 'unavailable' };
    }
    return { state: 'ready', status: stored };
  } catch (error) {
    return { state: 'error', kind: failureKind(error) };
  }
}

/** Loads notes for one deal, including the server time and author. */
export async function loadDealNotes(dealId: string, view: 'ids' | 'names'): Promise<NoteLoad> {
  try {
    const { data, error } = await supabase.rpc('deal_notes', { target_deal: dealId });
    if (error) {
      return { state: 'error', kind: failureKind(error) };
    }
    const payload = interpretDealNotes(data, view);
    if (payload.status === 'invalid') {
      return { state: 'error', kind: 'unavailable' };
    }
    return { state: 'ready', rows: payload.rows };
  } catch (error) {
    return { state: 'error', kind: failureKind(error) };
  }
}

/** Adds one note. The database chooses the author and the timestamp. */
export async function createDealNote(dealId: string, noteText: string): Promise<NoteLoad> {
  try {
    const { data, error } = await supabase.rpc('add_deal_note', {
      target_deal: dealId,
      note_body: noteText,
    });
    if (error) {
      return { state: 'error', kind: failureKind(error) };
    }
    const payload = interpretDealNotes(data, 'names');
    if (payload.status === 'invalid') {
      return { state: 'error', kind: 'unavailable' };
    }
    return { state: 'ready', rows: payload.rows };
  } catch (error) {
    return { state: 'error', kind: failureKind(error) };
  }
}
