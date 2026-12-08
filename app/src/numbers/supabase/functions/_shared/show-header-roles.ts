/** Row 12 is the blue header line. Column E is the presenter cell. */
export const MANIFEST_BLUE_LINE_ROW = 12;
const PRESENTER_COLUMN = 4;

export type ShowHeaderRead = {
  presenterName: string | null;
  directorName: string | null;
  headerNote: string;
};

/**
 * Same one-person rule as teamLeadName: a blank cell is missing, and more than one
 * person, a blank part, or a repeated name is not guessed.
 */
function onePresenterName(cell: string): { name: string | null; problem: 'missing' | 'ambiguous' | null } {
  if (cell.trim() === '') {
    return { name: null, problem: 'missing' };
  }
  const tokens = cell.split(/[/\\&]/).map((part) => part.trim());
  if (tokens.length !== 1 || tokens[0] === '' || new Set(tokens).size !== tokens.length) {
    return { name: null, problem: 'ambiguous' };
  }
  return { name: tokens[0] ?? null, problem: null };
}

function cellText(row: readonly unknown[] | undefined, index: number): string {
  if (!row || index < 0) {
    return '';
  }
  const value = row[index];
  if (typeof value === 'string') {
    return value.trim();
  }
  if (typeof value === 'number' && Number.isFinite(value)) {
    return Object.is(value, -0) ? '0' : String(value);
  }
  if (typeof value === 'boolean') {
    return value ? 'TRUE' : 'FALSE';
  }
  return '';
}

function columnName(index: number): string {
  let remaining = index + 1;
  let name = '';
  while (remaining > 0) {
    const letter = (remaining - 1) % 26;
    name = String.fromCharCode(65 + letter) + name;
    remaining = Math.floor((remaining - 1) / 26);
  }
  return name;
}

function cellAddress(rowNumber: number, column: number): string {
  return `${columnName(column)}${rowNumber}`;
}

/**
 * Presenter is the single name in E12. A blank or multi-name cell is flagged and not guessed.
 * TODO: CONFIRM WITH MIKE — The director is provisionally the same person as the presenter in E12. Change this assignment when the director source is confirmed.
 */
export function readShowHeaderRoles(rows: readonly (readonly unknown[])[]): ShowHeaderRead {
  const leadCell = cellText(rows[MANIFEST_BLUE_LINE_ROW - 1], PRESENTER_COLUMN);
  const lead = onePresenterName(leadCell);
  const presenterName = lead.name;
  const directorName = lead.name;
  const sentences: string[] = [];
  if (lead.problem === 'missing') {
    sentences.push('E12 does not name a presenter. The director uses that same cell and was not assigned.');
  } else if (lead.problem === 'ambiguous') {
    sentences.push(`E12 contains "${leadCell}", which is not one presenter. The director uses that same cell and was not assigned.`);
  }

  let summaryName = '';
  let summaryAddress = '';
  let locationHits = 0;
  for (let index = 0; index < MANIFEST_BLUE_LINE_ROW - 1 && index < rows.length; index += 1) {
    const row = rows[index] ?? [];
    for (let column = 0; column < row.length; column += 1) {
      const text = cellText(row, column);
      if (text.toLocaleLowerCase('en-US') === 'podium speaker') {
        const speaker = cellText(row, column + 1);
        sentences.push(
          `A cell labeled Podium speaker at ${cellAddress(index + 1, column + 1)} contains ${speaker === '' ? 'no name' : `"${speaker}"`}. Presenter and director stay the E12 name.`,
        );
      }
      if (text.toLocaleLowerCase('en-US') === 'location') {
        locationHits += 1;
        summaryName = cellText(rows[index + 1], column - 1);
        summaryAddress = cellAddress(index + 2, column - 1);
      }
    }
  }
  if (locationHits === 1 && summaryName !== '' && presenterName !== null && summaryName !== presenterName) {
    sentences.push(
      `The summary name left of Location is ${summaryName} (${summaryAddress}). E12 is ${presenterName}. Presenter and director use E12.`,
    );
  }
  return {
    presenterName,
    directorName,
    headerNote: sentences.join(' ').slice(0, 500),
  };
}
