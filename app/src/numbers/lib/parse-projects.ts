export const PROJECT_EXPENSE_CATEGORIES = [
  ['commissions', 'Commissions'],
  ['hotels', 'Hotels'],
  ['flights', 'Flights'],
  ['venues', 'Venues'],
  ['marketing', 'Marketing'],
  ['dialer', 'Dialer'],
  ['supplies', 'Supplies'],
  ['other', 'Other'],
] as const;

export type ProjectExpenseCategory = (typeof PROJECT_EXPENSE_CATEGORIES)[number][0];

export type SalesProjectShow = {
  id: string;
  name: string;
  startsAt: string | null;
  endsAt: string | null;
  spreadsheetId: string | null;
  sheetId: number | null;
};

export type SalesProjectExpense = {
  id: string;
  description: string;
  category: ProjectExpenseCategory;
  amount: string;
};

export type SalesProject = {
  id: string;
  name: string;
  notes: string | null;
  archived: boolean;
  createdAt: string;
  updatedAt: string;
  showIds: string[];
  shows: SalesProjectShow[];
  expenses: SalesProjectExpense[];
};

export type SalesSeminar = {
  id: string;
  name: string;
  startsAt: string | null;
  endsAt: string | null;
  spreadsheetId: string | null;
  sheetId: number | null;
  notes: string | null;
  archived: boolean;
  projectIds: string[];
  locationLabel: string | null;
};

export type SalesLocation = {
  id: string;
  name: string;
  notes: string | null;
  archived: boolean;
  createdAt: string;
  updatedAt: string;
};

const AMOUNT = /^\d+\.\d{2}$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function objectValue(value: unknown, label: string): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error(`${label} is not a record`);
  return value as Record<string, unknown>;
}

function textValue(value: unknown, label: string): string {
  if (typeof value !== 'string' || value.trim() === '') throw new Error(`${label} is missing`);
  return value;
}

function optionalText(value: unknown): string | null {
  if (value === null || value === undefined) return null;
  if (typeof value !== 'string') throw new Error('text is not valid');
  const trimmed = value.trim();
  return trimmed === '' ? null : trimmed;
}

function amountValue(value: unknown, label: string): string {
  const text = textValue(value, label);
  if (!AMOUNT.test(text)) throw new Error(`${label} is not valid`);
  return text;
}

function boolValue(value: unknown, label: string): boolean {
  if (typeof value !== 'boolean') throw new Error(`${label} is not valid`);
  return value;
}

function uuidValue(value: unknown, label: string): string {
  const text = textValue(value, label);
  if (!UUID.test(text)) throw new Error(`${label} is not valid`);
  return text;
}

function optionalInstant(value: unknown): string | null {
  if (value === null || value === undefined) return null;
  if (typeof value !== 'string' || value.trim() === '') throw new Error('instant is not valid');
  return value;
}

function optionalSheetId(value: unknown): number | null {
  if (value === null || value === undefined) return null;
  if (typeof value !== 'number' || !Number.isInteger(value) || value <= 0) throw new Error('sheet id is not valid');
  return value;
}

function categoryValue(value: unknown): ProjectExpenseCategory {
  const text = textValue(value, 'category');
  if (!PROJECT_EXPENSE_CATEGORIES.some(([category]) => category === text)) {
    throw new Error('category is not valid');
  }
  return text as ProjectExpenseCategory;
}

function interpretShow(value: unknown): SalesProjectShow {
  const row = objectValue(value, 'project show');
  return {
    id: uuidValue(row.id, 'show id'),
    name: textValue(row.name, 'show name'),
    startsAt: optionalInstant(row.startsAt),
    endsAt: optionalInstant(row.endsAt),
    spreadsheetId: optionalText(row.spreadsheetId),
    sheetId: optionalSheetId(row.sheetId),
  };
}

function interpretExpense(value: unknown): SalesProjectExpense {
  const row = objectValue(value, 'project expense');
  return {
    id: uuidValue(row.id, 'expense id'),
    description: textValue(row.description, 'expense description'),
    category: categoryValue(row.category),
    amount: amountValue(row.amount, 'expense amount'),
  };
}

export function interpretSalesProjects(value: unknown): SalesProject[] {
  if (!Array.isArray(value)) throw new Error('sales projects is not a list');
  return value.map((item) => {
    const row = objectValue(item, 'sales project');
    const showIdsRaw = row.showIds;
    if (!Array.isArray(showIdsRaw)) throw new Error('project show ids are not a list');
    const showsRaw = row.shows;
    if (!Array.isArray(showsRaw)) throw new Error('project shows are not a list');
    const expensesRaw = row.expenses;
    if (!Array.isArray(expensesRaw)) throw new Error('project expenses are not a list');
    return {
      id: uuidValue(row.id, 'project id'),
      name: textValue(row.name, 'project name'),
      notes: optionalText(row.notes),
      archived: boolValue(row.archived, 'archived'),
      createdAt: textValue(row.createdAt, 'created at'),
      updatedAt: textValue(row.updatedAt, 'updated at'),
      showIds: showIdsRaw.map((id) => uuidValue(id, 'show id')),
      shows: showsRaw.map(interpretShow),
      expenses: expensesRaw.map(interpretExpense),
    };
  });
}

export function interpretSalesSeminars(value: unknown): SalesSeminar[] {
  if (!Array.isArray(value)) throw new Error('sales seminars is not a list');
  return value.map((item) => {
    const row = objectValue(item, 'sales seminar');
    const projectIdsRaw = row.projectIds;
    if (!Array.isArray(projectIdsRaw)) throw new Error('seminar project ids are not a list');
    return {
      id: uuidValue(row.id, 'seminar id'),
      name: textValue(row.name, 'seminar name'),
      startsAt: optionalInstant(row.startsAt),
      endsAt: optionalInstant(row.endsAt),
      spreadsheetId: optionalText(row.spreadsheetId),
      sheetId: optionalSheetId(row.sheetId),
      notes: optionalText(row.notes),
      archived: boolValue(row.archived, 'archived'),
      projectIds: projectIdsRaw.map((id) => uuidValue(id, 'project id')),
      locationLabel: optionalText(row.locationLabel),
    };
  });
}

export function interpretSalesLocations(value: unknown): SalesLocation[] {
  if (!Array.isArray(value)) throw new Error('sales locations is not a list');
  return value.map((item) => {
    const row = objectValue(item, 'sales location');
    return {
      id: uuidValue(row.id, 'location id'),
      name: textValue(row.name, 'location name'),
      notes: optionalText(row.notes),
      archived: boolValue(row.archived, 'archived'),
      createdAt: textValue(row.createdAt, 'created at'),
      updatedAt: textValue(row.updatedAt, 'updated at'),
    };
  });
}

/** Evenly allocate a project expense across N linked shows. Remainder pennies stay on earlier shows. */
export function allocateProjectExpenseCents(totalCents: number, showCount: number): number[] {
  if (showCount <= 0) return [];
  if (!Number.isInteger(totalCents) || totalCents < 0) throw new Error('expense cents are not valid');
  const base = Math.floor(totalCents / showCount);
  const remainder = totalCents - base * showCount;
  return Array.from({ length: showCount }, (_, index) => base + (index < remainder ? 1 : 0));
}

export function projectExpenseTotalCents(expenses: readonly SalesProjectExpense[]): number {
  return expenses.reduce((sum, expense) => sum + Number(expense.amount.replace('.', '')), 0);
}

export function formatProjectCents(cents: number): string {
  const sign = cents < 0 ? '-' : '';
  const absolute = Math.abs(cents);
  return `${sign}${Math.floor(absolute / 100)}.${String(absolute % 100).padStart(2, '0')}`;
}

export function locationMatchesShow(locationName: string, showName: string, locationLabel: string | null): boolean {
  const needle = locationName.trim().toLowerCase();
  if (needle === '') return false;
  if ((locationLabel ?? '').trim().toLowerCase() === needle) return true;
  const show = showName.trim().toLowerCase();
  if (show === needle) return true;
  const beforeDash = show.split(' — ')[0]?.trim() ?? '';
  return beforeDash === needle || show.startsWith(`${needle} —`) || show.startsWith(`${needle},`);
}

export function projectShowKeys(project: SalesProject): Set<string> {
  const keys = new Set<string>();
  for (const show of project.shows) {
    if (show.spreadsheetId && show.sheetId !== null) {
      keys.add(`${show.spreadsheetId}:${show.sheetId}`);
    }
  }
  return keys;
}
