export type DealNote = {
  noteId: string;
  dealId: string;
  noteText: string;
  createdAt: string;
  authorEmployeeId: string;
  authorName: string | null;
};

export type NoteDeal = {
  dealId: string;
  bookingId: string;
  showName: string;
  confirmedStatus: 'pending' | 'paid_in_full' | 'canceled';
};

export type DealNotePayload =
  | { status: 'ready'; rows: DealNote[] }
  | { status: 'invalid' };

export type NoteDealPayload =
  | { status: 'ready'; rows: NoteDeal[] }
  | { status: 'invalid' };

const statuses: readonly NoteDeal['confirmedStatus'][] = ['pending', 'paid_in_full', 'canceled'];

function textValue(value: unknown): string | undefined {
  if (typeof value !== 'string') {
    return undefined;
  }
  return value;
}

function isStatus(value: string): value is NoteDeal['confirmedStatus'] {
  return statuses.includes(value as NoteDeal['confirmedStatus']);
}

/**
 * Non-admin notes must not include an author legal name.
 * Admin notes must include one. Any other shape is invalid.
 */
export function interpretDealNotes(data: unknown, view: 'ids' | 'names'): DealNotePayload {
  if (!Array.isArray(data)) {
    return { status: 'invalid' };
  }
  const rows: DealNote[] = [];
  const seen = new Set<string>();
  for (const entry of data) {
    if (!entry || typeof entry !== 'object') {
      return { status: 'invalid' };
    }
    const row = entry as Record<string, unknown>;
    if (
      'client_email' in row ||
      'client_given_name' in row ||
      'client_family_name' in row ||
      'client_cell' in row
    ) {
      return { status: 'invalid' };
    }
    const noteId = textValue(row.note_id)?.trim();
    const dealId = textValue(row.deal_id)?.trim();
    const noteText = textValue(row.note_text);
    const createdAt = textValue(row.created_at)?.trim();
    const authorEmployeeId = textValue(row.author_employee_id)?.trim();
    if (
      !noteId ||
      !dealId ||
      noteText === undefined ||
      noteText.trim() === '' ||
      noteText !== noteText.trim() ||
      noteText.length > 2000 ||
      !createdAt ||
      Number.isNaN(Date.parse(createdAt)) ||
      !authorEmployeeId
    ) {
      return { status: 'invalid' };
    }
    let authorName: string | null;
    if (view === 'ids') {
      if (row.author_name !== null) {
        return { status: 'invalid' };
      }
      authorName = null;
    } else if (typeof row.author_name === 'string' && row.author_name.trim() !== '') {
      authorName = row.author_name.trim();
    } else {
      return { status: 'invalid' };
    }
    if (seen.has(noteId)) {
      return { status: 'invalid' };
    }
    seen.add(noteId);
    rows.push({
      noteId,
      dealId,
      noteText,
      createdAt,
      authorEmployeeId,
      authorName,
    });
  }
  return { status: 'ready', rows };
}

/** Deal headers for notes. Client name, email, and cell are rejected. */
export function interpretNoteDeals(data: unknown): NoteDealPayload {
  if (!Array.isArray(data)) {
    return { status: 'invalid' };
  }
  const rows: NoteDeal[] = [];
  const seen = new Set<string>();
  for (const entry of data) {
    if (!entry || typeof entry !== 'object') {
      return { status: 'invalid' };
    }
    const row = entry as Record<string, unknown>;
    if (
      'client_email' in row ||
      'client_given_name' in row ||
      'client_family_name' in row ||
      'client_cell' in row ||
      'sale_price' in row
    ) {
      return { status: 'invalid' };
    }
    const dealId = textValue(row.deal_id)?.trim();
    const bookingId = textValue(row.booking_id)?.trim();
    const showName = textValue(row.show_name)?.trim();
    const confirmedStatus = textValue(row.confirmed_status);
    if (!dealId || !bookingId || !showName || confirmedStatus === undefined || !isStatus(confirmedStatus)) {
      return { status: 'invalid' };
    }
    if (seen.has(dealId)) {
      return { status: 'invalid' };
    }
    seen.add(dealId);
    rows.push({ dealId, bookingId, showName, confirmedStatus });
  }
  return { status: 'ready', rows };
}
