# Business rules

Confirmed decisions for pay, manifests, and reporting. Nothing in this file adds a workflow, a database change, or an import.

Who can see deals, reports, and pay stays in `supabase/permissions.md`. Receipt handling stays in `supabase/receipts.md`. Deal, report, and pay screens still have no workflows and show no invented records.

## Pay

- PAC applies per deed. Add the applicable deductions across the deal’s deeds. A deed with a loan, including a mortgaged deed, is $1,400. A paid-off deed is $1,200. One mortgaged deed plus one paid-off deed is $2,600 PAC.
- Determine the commission tier from the full deal after those PAC deductions, and calculate commission on that amount. Then split that commission equally among the assigned reps.
- The sales agreement rates are:
  - Under $3,000 after PAC: 12%.
  - $3,000–$4,999.99: 14%.
  - $5,000 or more: 16%.
  - PoP bonus: +2%.
  - Credit-card preauthorization bonus: +2%.
  - Standard check deals: 20%.
  - Overnighted checks: 22%.
- Eligible bonuses stack. Total commission is capped at 22%.
- Sales credit and deal count also split equally among the assigned reps. A deal supports at most four reps. More than four reps on a deal is outside scope.
- Rescission eligibility is reviewed manually. There is no automatic rescission timer.
- Admin review comes first. Mike’s final approval makes that person’s approved pay statement visible immediately. A performance-report delay does not hide an approved pay statement. Holding `admin` does not grant final approval. Mike holds both `admin` and `final_approver`.

“Paid off” for the PAC amount is a deed condition. It is not defined as the reporting status “Paid in Full.” The PoP bonus is the rate listed above. It is not defined as the manifest value `POP`.

### Unresolved pay questions

These stay open. The open items already listed in `supabase/permissions.md` also stay in force, including how the four-week performance-report delay is calculated.

- Bonus eligibility details. The listed rates are known.
- How director overrides interact with the 22% total-commission cap.
- Whether director-override weekly collections are counted before or after PAC. This is awaiting Tuesday confirmation.
- The criteria used when someone reviews rescission eligibility.

## Manifest

The development source is this copy:

https://docs.google.com/spreadsheets/d/1dUCBZ-B7Jl2XLBqFkPz5JjPdteKahqmRzXepjA6rTBk/edit

Using this copy does not authorize edits to active manifests or setup of a production import.

- `AMOUNT` is the sale price. It is not money collected.
- Preserve `YES`, `POP`, and `NQ` as supplied. Their business meanings are not defined here.
- Other supplied values stay as entered. They are not reinterpreted as `YES`, `POP`, or `NQ`.

Internal manifest management with web access is discussion only. It is not approved scope. That discussion is awaiting Tuesday confirmation.

## Reporting

Office staff mark each deal `Pending`, `Paid in Full`, or `Canceled`. That responsibility is not assigned to an app role in `supabase/permissions.md`.

- Close percentages use paid deals. They are reported overall and separately for `YES`, `POP`, and `NQ`.
- Pending deals appear on their own and are excluded from paid-deal counts.
- CXL percentage = canceled deals / all written deals × 100. Pending deals are included in the written-deals denominator.
- Confirmed example: 10 written deals, 5 paid, 3 canceled, and 2 pending. CXL is 30%, and pending is reported as 2.

The example confirms the CXL percentage and the separate pending count. It does not state a close percentage.

Reps and team leads still see performance reports four weeks behind. Admins still see current reports. Those access rules are unchanged.

### Unresolved reporting questions

- The denominator for a close percentage.
- How values other than `YES`, `POP`, and `NQ` appear in close percentages.
- Treatment of late deals and late payments in show sales reports. This is awaiting Tuesday confirmation.
- Whether those late deals and payments stay attributed to the original show for profit and loss. This is awaiting Tuesday confirmation.
- How the four-week performance-report delay is calculated. This remains in `supabase/permissions.md`.

## Awaiting Tuesday confirmation

These items are not confirmed decisions and are not approved scope:

- Treatment of late deals and late payments in show sales reports.
- Attribution of those late deals and payments to the original show for profit and loss.
- Director overrides on weekly collections before or after PAC.
- Whether Mike wants internal manifest management with web access. This is discussion only.
