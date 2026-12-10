import assert from 'node:assert/strict';
import fs from 'node:fs';

import {
  SHOW_PL_DEMO_ASSUMPTION,
  SHOW_PL_NO_DOUBLE_COUNT,
  combineShowProfitLoss,
  draftExpenseAmount,
  enteredExpenseTotal,
  formatCents,
  interpretShowProfitLoss,
  missingExpenseCategories,
  moneyCents,
  showProfitLoss,
  type ShowExpenseCategory,
  type ShowProfitLoss,
} from '../lib/parse-profit-loss.ts';

const categories = ['commissions', 'hotels', 'flights', 'venues', 'marketing', 'dialer', 'supplies'] as const;

function expenses(values: Partial<Record<ShowExpenseCategory, string | null>>) {
  return Object.fromEntries(categories.map((category) => [category, values[category] ?? null])) as Record<ShowExpenseCategory, string | null>;
}

const partial = expenses({ commissions: '100.00', hotels: '0.00' });
assert.deepEqual(missingExpenseCategories(partial), ['flights', 'venues', 'marketing', 'dialer', 'supplies']);
assert.equal(enteredExpenseTotal(partial), null);
assert.equal(showProfitLoss('9644.09', partial), null);

const complete = expenses({
  commissions: '100.00',
  hotels: '0.00',
  flights: '250.50',
  venues: '1000.00',
  marketing: '20.00',
  dialer: '15.25',
  supplies: '4.25',
});
assert.deepEqual(missingExpenseCategories(complete), []);
assert.equal(enteredExpenseTotal(complete), '1390.00');
assert.equal(showProfitLoss('9644.09', complete), '8254.09');
assert.equal(showProfitLoss('100.00', complete), formatCents(moneyCents('100.00') - moneyCents('1390.00')));
assert.equal(complete.hotels, '0.00');

const fullSale = interpretShowProfitLoss([{
  showId: '11111111-1111-4111-8111-111111111111',
  showName: 'VA 9/9-9/10',
  paidBookingCount: 1,
  weGotPaid: '3266.41',
  expenses: complete,
}]);
assert.equal(fullSale[0].weGotPaid, '3266.41');
assert.equal(fullSale[0].paidBookingCount, 1);
assert.throws(() => interpretShowProfitLoss([{ ...fullSale[0], weGotPaid: '10' }]), /We Got Paid/);

assert.equal(draftExpenseAmount(''), null);
assert.equal(draftExpenseAmount('0'), '0.00');
assert.equal(draftExpenseAmount('50.5'), '50.50');
assert.equal(draftExpenseAmount('10'), '10.00');
assert.equal(draftExpenseAmount('10.555'), null);

function showRow(name: string, sale: string, values: Partial<Record<ShowExpenseCategory, string | null>>): ShowProfitLoss {
  return { showId: name, showName: name, paidBookingCount: 1, weGotPaid: sale, expenses: expenses(values) };
}
const combined = combineShowProfitLoss([
  showRow('FL', '10.00', complete),
  showRow('VA', '5.50', { ...complete, hotels: '1.00' }),
]);
assert.equal(combined.weGotPaid, '15.50');
assert.equal(combined.paidBookingCount, 2);
assert.equal(combined.expenses.hotels, '1.00');
assert.equal(enteredExpenseTotal(combined.expenses), '2781.00');
assert.equal(showProfitLoss(combined.weGotPaid, combined.expenses), '-2765.50');
const mixed = combineShowProfitLoss([
  showRow('FL', '10.00', complete),
  showRow('VA', '5.50', partial),
]);
assert.equal(mixed.expenses.commissions, '200.00');
assert.equal(mixed.expenses.hotels, '0.00');
assert.equal(mixed.expenses.flights, null);
assert.equal(showProfitLoss(mixed.weGotPaid, mixed.expenses), null);

const migration = fs.readFileSync(new URL('../../../../supabase/migrations/20261203070000_show_profit_loss.sql', import.meta.url), 'utf8');
assert.equal(migration.includes("deal.confirmed_status = 'paid_in_full'"), true);
assert.equal(migration.includes('sum(deal.sale_price)'), true);
assert.equal(migration.includes('assignee'), false);
assert.equal(migration.includes('Weekly expense submissions'), true);
assert.equal(migration.includes('amount >= 0'), true);
assert.equal(migration.includes("app_has_role('admin'"), true);

const page = fs.readFileSync(new URL('../../../../web/src/pages/ProfitLoss.tsx', import.meta.url), 'utf8');
const app = fs.readFileSync(new URL('../../../../web/src/App.tsx', import.meta.url), 'utf8');
const nav = fs.readFileSync(new URL('../../../../web/src/components/Layout.tsx', import.meta.url), 'utf8');
assert.equal(SHOW_PL_DEMO_ASSUMPTION.includes('Paid in Full'), true);
assert.equal(SHOW_PL_DEMO_ASSUMPTION.includes('original seminar'), true);
assert.equal(SHOW_PL_DEMO_ASSUMPTION.includes('Written sales are not added'), true);
assert.equal(SHOW_PL_NO_DOUBLE_COUNT.includes('Weekly expense submissions'), true);
assert.equal(page.includes(SHOW_PL_DEMO_ASSUMPTION), false);
assert.equal(page.includes(SHOW_PL_NO_DOUBLE_COUNT), false);
assert.equal(page.includes('Not entered'), false);
assert.equal(page.includes('All shows'), true);
assert.equal(page.includes('Total Expenses'), true);
assert.equal(page.includes('Net Profit/Loss'), true);
assert.equal(page.includes('A blank amount has not been entered, and $0.00 is a confirmed zero.'), true);
assert.equal(app.includes("path=\"profit-loss\" element={<Only roles={['admin']}>"), true);
assert.equal(nav.includes("to: '/profit-loss'"), true);
assert.equal(nav.includes("label: 'P&L'"), true);
assert.equal(nav.includes("roles: ['admin']"), true);
assert.equal(/to:\s*'\/profit-loss'[\s\S]*?roles:\s*\['admin'\]/.test(nav), true);
const mobile = fs.readFileSync(new URL('../app/(app)/profit-loss.tsx', import.meta.url), 'utf8');
const panel = fs.readFileSync(new URL('../components/profit-loss-panel.tsx', import.meta.url), 'utf8');
assert.equal(mobile.includes('ProfitLossPanel'), true);
assert.equal(mobile.includes('profit-loss'), true);
assert.equal(panel.includes('All shows'), true);
assert.equal(panel.includes('Total Expenses'), true);
assert.equal(panel.includes('Net Profit/Loss'), true);
assert.equal(panel.includes('We Got Paid'), true);
assert.equal(panel.includes('A blank amount has not been entered, and $0.00 is a confirmed zero.'), true);
assert.equal(panel.includes('set_show_expense') || panel.includes('saveShowExpense'), true);
assert.equal(panel.includes('Paid reimbursements'), true);
assert.equal(panel.includes('not added to the show category totals'), true);
assert.equal(migration.includes('expense_payments'), false);

console.log('profit loss tests passed');
