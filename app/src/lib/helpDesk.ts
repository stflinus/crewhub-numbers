import { useCallback, useEffect, useState } from 'react';
import { Tone } from '../components/theme';
import { reportError } from './errors';
import { supabase } from './supabase';
import { Ticket, TicketPriority, TicketStatus } from './types';

export const STATUS_TONE: Record<TicketStatus, Tone> = { open: 'blue', in_progress: 'amber', closed: 'grey' };
export const PRIORITY_TONE: Record<TicketPriority, Tone> = { low: 'grey', normal: 'blue', urgent: 'red' };

/** Urgent first, then newest. */
export const byUrgency = (a: Ticket, b: Ticket) =>
  Number(b.priority === 'urgent') - Number(a.priority === 'urgent') || b.number - a.number;

/** Every ticket this person may see (their own; admins get all), kept live. */
export function useTickets() {
  const [rows, setRows] = useState<Ticket[] | null>(null);
  const load = useCallback(async () => {
    const { data, error } = await supabase.from('tickets').select('*').order('number', { ascending: false }).limit(1000);
    if (error) return void reportError('help_desk/load', error, 'Tickets could not be loaded.', '/help-desk');
    setRows(data as Ticket[]);
  }, []);
  useEffect(() => {
    let cancelled = false;
    void supabase.from('tickets').select('*').order('number', { ascending: false }).limit(1000).then(({ data, error }) => {
      if (cancelled) return;
      if (error) return void reportError('help_desk/load', error, 'Tickets could not be loaded.', '/help-desk');
      setRows(data as Ticket[]);
    });
    const ch = supabase.channel(`tickets-list-${Math.random().toString(36).slice(2)}`)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'tickets' }, () => void load())
      .subscribe();
    return () => { cancelled = true; void supabase.removeChannel(ch); };
  }, [load]);
  return { rows, load };
}
