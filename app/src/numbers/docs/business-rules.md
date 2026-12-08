# Business rules

Confirmed decisions for pay, manifests, tours, deals, and reporting. This file records the rules. Applying them is a separate change.

Who can see deals, reports, and pay stays in `supabase/permissions.md`. Receipt handling stays in `supabase/receipts.md`. Report and pay screens still have no full workflows and show no invented records. Confirmed expense rules are below.

## Pay

- Deduct PAC per deed, and no other deduction. Add the PAC amounts across the deal’s deeds. A deed with a loan, including a mortgaged deed, is $1,400. A paid-off deed is $1,200. One mortgaged deed plus one paid-off deed is $2,600 PAC. “Paid off” is that deed condition. It is not the office status Paid in Full.
- Apply the standard commission tier to the deal after PAC, unless the deal is a check overnighted before Friday. That check uses 20% instead of the tier. There is no separate 22% check rate. The tiers are:
  - Under $3,000 after PAC: 12%.
  - $3,000–$4,999.99: 14%.
  - $5,000 or more: 16%.
- A POP-category deal receives +2%. POP is the attendance category stored on the tour as `POP`.
- A credit-card preauthorization receives +2%.
- Those eligible bonuses stack on the tier or on the 20% check rate. Total commission is capped at 22%.
- Round the full deal commission to the nearest cent. An exact half cent rounds away from zero. Then split that rounded commission equally among the participating reps and give leftover pennies, one each, in listed rep order, starting with the first. On a stored deal, participating reps are the resolved assignees, at most four. If any assignment is unresolved, that stored quote is unavailable and not eligible, and a mapped rep does not receive the unmapped rep’s share. On a verified manifest booking, the name-based preview splits across every valid trimmed salesman name, still at most four, including names that are not mapped yet. A mapped rep’s own Potential is only the shares for that rep’s names. Report credit for a blank salesman, including cell E12, is not a pay assignment.
- Travel clubs are out of scope.
- A personal pay statement shows only pay that has admin approval and then final approval. A non-admin cannot read Potential amounts from that statement. Admin preparation still shows Potential, including only that person’s share when the preview is for one mapped rep and other reps are on the same deal. Admin enters paid-off and mortgaged deed counts, credit-card preauthorization, the check-overnighted-before-Friday flag, and rescission clearance, and can review the calculation breakdown. An unanswered bonus stays distinct from a confirmed no. Rescission clearance is not a commission bonus. Eligible for approval requires those inputs to be complete, a calculated commission, office status Paid in Full, and rescission clearance. Paid in Full plus clearance alone is not enough. Eligible for approval is not approved pay. Approved pay still requires admin approval and then Mike’s final approval. There is no automatic rescission timer. The report demo that treats every valid written deal as paid does not make a deal eligible for approval and does not change office status.
- Pay includes admin commission preparation for written deals from the verified manifest shows: the show, booking, salesman names, category, and sale amount. Admin enters deed counts and payment flags for those bookings. The browser submits the spreadsheet, sheet, show name, and booking ID with those inputs. The read-only manifest connection reads the sale amount, category, and salesman names from that verified sheet. A missing booking and a duplicate booking are rejected. No employee ID is required for that preview. The inputs are stored by spreadsheet ID, sheet ID, and booking ID, and the server calculates the Potential commission, including equal splits, rounding, bonuses, and the 22% cap. A salesman name does not create an account and does not permit approved pay. Linking that exact source name to an employee ID later keeps the stored inputs and does not add a second commission. PAC and the payment flags stay unanswered until an admin enters them. The report’s demo that counts a written deal as paid is not pay eligibility.
- Potential commission in admin preparation belongs to the show’s Saturday–Friday week, using America/Chicago time. The week comes from the verified show dates. A show whose dates are missing, do not match one verified show, or cross a Friday is “Week not assigned,” and those amounts stay out of weekly totals. A name total adds only that name’s calculated Potential shares. Unavailable commissions in the week are identified and left out of the total. Approved pay is a separate statement and does not include those Potential amounts.
- `public.calculate_commission` calculates one deal’s commission from its inputs. `public.commission_approval_eligibility` reports whether Paid in Full and rescission clearance are both present. Neither function reads a deal, approves pay, or shows a statement. A missing required input returns unavailable.
- Commissions require admin approval first, then Mike’s `final_approver` approval. Reimbursements require first approval from support or an admin, then Mike’s `final_approver` approval. The approved personal statement becomes visible immediately after final approval. A performance-report delay does not hide it. Holding `admin` or `support` does not grant final approval. Mike holds both `admin` and `final_approver`. First approval alone does not finalize pay or a reimbursement.
- The database enforces the calculation, who owns the row, and both approval steps. A client cannot supply the commission amount, the owner, an approver, or a timestamp.

### Unresolved pay questions

These stay open. The open items already listed in `supabase/permissions.md` also stay in force. The four-week performance-report delay is a completed Saturday–Friday week whose Friday is at least 28 days before the current America/Chicago date.

- Whether a deal with no deeds is zero PAC or cannot be calculated. A missing deed list stays unavailable and is not treated as zero.
- Which tier applies when the sale price minus PAC is zero or negative. The calculator returns unavailable for that net.
- How director overrides interact with the 22% total-commission cap.
- Whether director-override weekly collections are counted before or after PAC. This is awaiting Tuesday confirmation.
- What an admin reviews before recording rescission clearance. Admin records the clearance itself.
- An assigned deal stays on that person’s Potential list when its office status is Canceled. Canceled is not eligible for approval.
- Paid-off and mortgaged deed counts, and credit-card preauthorization, are admin-entered pay inputs. The manifest columns A–R do not contain them. Zero of both deed counts is not zero PAC.
- Live salesman tokens are not mapped in `employee_source_names`. A name-based Potential preview can still be calculated. Approved pay still waits for an explicit mapping, a real Paid in Full deal, and both approval gates.

## Manifest

The development source is this copy:

https://docs.google.com/spreadsheets/d/1dUCBZ-B7Jl2XLBqFkPz5JjPdteKahqmRzXepjA6rTBk/edit

Using this copy does not authorize edits to active manifests or setup of a production import.

- `AMOUNT` is the sale price. It is not money collected.
- The exact values `YES`, `POP`, and `NQ` mean the client attended. Preserve each category. Do not collapse them.
- Other supplied values stay as entered. They are not reinterpreted as `YES`, `POP`, or `NQ`, and they do not mean the client attended.

Internal manifest management with web access is discussion only. It is not approved scope. That discussion is awaiting Tuesday confirmation.

## Tours and deals

- Every active attended tour has resolved rep assignments, including a tour that does not become a written deal. An unresolved attended source row is flagged for correction and does not become an active tour.
- `SALESMAN` supplies those assignments. Split names on `/`, `\`, or `&`, then trim each name. Other punctuation stays inside the token.
- Resolve each token through an explicit employee mapping. A missing mapping and more than one mapping for the same token are flagged. Neither one chooses an employee.
- A sale price is valid when the trimmed source text is a positive number, with an optional leading `$`, thousands commas, and at most two decimal places. Zero, a blank, and any other text are not a valid sale price.
- A valid sale price creates one written deal, initially `Canceled`, only when the tour resolves to 1–4 employees. More than four employees on a deal remains outside scope. The two verified manifest tabs are the exception: their written deals are stored from the manifest read even when a salesman name is unmapped. The name is kept and does not create an employee or grant access. A repeat read of those tabs keeps the office status, payment confirmation, deal notes, and pay inputs, and does not create a second deal. An employee already stored for the same salesman name is kept.
- One tour has at most one written deal. The source identity is the spreadsheet id, the sheet id, and the booking ID. A repeated booking ID in one import is rejected and does not replace another client. A moved row keeps the same tour.
- `CONF/CXL` is the source appointment value. It stays separate from the office deal status.
- The manifest Team value is the call-center association. It does not grant team-lead access.
- A tour’s road teams are established when its rep assignments first resolve, then retained. The retained team is the one team shared by every assigned rep. If there is no single shared team and every assigned rep has exactly one road team, those teams are retained. A rep’s other or later memberships are not added. When a rep belongs to more than one road team and that does not narrow to one shared team, no team lead receives the tour.
- Source cells are kept on the tour. Approved override rows have a place beside that source data. This slice does not apply those override rows.
- The cloned manifest synchronizes every Monday at 3:00 AM America/Chicago. The schedule follows Central Standard Time and Central Daylight Time. An admin can still start the same synchronization. A second run waits until the first finishes. After a successful sync, each completed Saturday–Friday week is locked: existing bookings, sale prices, and employee assignments stay as stored, and a new booking can still be added. Deal status, payment confirmation, notes, and pay inputs remain available to the roles that already have them. Presenter and director continue to come from E12. The reporting snapshot is replaced only after the import succeeds. A failed sync keeps the published snapshot and records the failure.
- Support and admin set a written deal to Paid in Full or Canceled through the server. The change is stored immediately and does not require approval. Rep, team lead, and final approver cannot change deals. The database enforces that, and a direct table update stays blocked.
- Support and admin can save an office correction on a written deal: tour classification (`YES`, `POP`, or `NQ`), the associated reason, the sale price, and one to four different sales reps. The reason is chosen from reasons already stored on tours, or left blank; no new reason categories are created. The sale price must be above zero with at most two decimals. The sale credit splits equally among the reps, with any leftover cents going to the earlier reps in listed order, so the shares always add up to the sale. A change reason is required. The original manifest values are kept beside the correction. Every save returns the correction to first approval: support or admin gives first approval, then Mike’s `final_approver` role gives final approval. Holding admin or support does not grant final approval. Active corrections replace the manifest show code, sale price, salesman, and reason in the report, and the web and app screens apply them over the saved snapshot. Office status and notes are separate and unchanged.
- Deal notes are separate timestamped entries. The author is the signed-in employee. A correction is a new note. The app does not edit or delete notes.
- Support can read every written deal and its stored client details, and can add notes on those deals. Support sees employee IDs for assignees and note authors. Employee legal names stay with admin.

## Reporting

Reports remain required. The admin show report below reads the live manifest. It does not replace call-center reports.

- The call-center team view groups booking rows by the manifest Team cell. Outer whitespace is trimmed. The remaining text is one team name and is not split. A blank Team stays Unassigned and is not credited to the road lead. Confirmed appointments are rows whose CONF/CXL cell is `CONF`, counted before attendance filtering. Shown tours are `YES` + `POP` + `NQ`. Show rate = shown tours ÷ confirmed appointments. YES, POP, and NQ percentages each use shown tours as the denominator. Purchase percentage = valid written deals ÷ shown tours. Each booking counts once for its call-center team. Salesman splits and road-lead credit do not apply. For this demo, every valid written deal counts as paid. Year-to-date adds those counts, then calculates the rates. Other historical call-center report formulas are not recorded in this repository yet, so they are not invented here.
- Separately from those call-center reports, support rep tour mix, paid-deal close rates, and the CXL percentage.
- Rep tour mix counts attended tours for each rep. `YES`, `POP`, and `NQ` stay separate, including tours with no written deal.
- Show, road team, and rep selections use the same metrics. Tour counts stay split into `YES`, `POP`, and `NQ`. Written deals and written sales are reported for that same selection.
- Close percentage = written deal credit ÷ attended tour credit. It is shown for all attended tours and again for `YES`, `POP`, and `NQ`. Confirmed paid sales are reported beside it and are not added into that percentage. POP percentage = POP tour credit ÷ attended tour credit. NQ percentage = NQ tour credit ÷ attended tour credit.
- Average written sale price = written sales ÷ written deal credit. A zero deal credit makes that average unavailable.
- Sales, tour credit, and deal credit split equally among the participating reps on a row. Show totals count each attended row and each valid sale once.
- Canceled deals are excluded from paid-deal counts and are not confirmed paid.
- Cancellation percentage = canceled deal credit ÷ written deal credit. A written-deal credit of zero makes the percentage unavailable. Zero canceled deals with written deals present is 0%.
- Average confirmed paid sale = confirmed paid sales ÷ confirmed paid deal credit. A confirmed-paid credit of zero makes that average unavailable.
- Confirmed example: 10 written deals, 5 paid, and 5 canceled. Cancellation percentage is 50%. That example does not by itself state the close percentage. The close percentage for those 10 deals is paid deal credit ÷ attended tour credit, not 5 ÷ 10, unless the attended tour credit is also 10.
- Call-center YES, POP, and NQ reason breakdowns use the stored manifest POP/NQ reason cell. Each attended booking counts once. The percentage is that reason’s count divided by the tours in the same category. A blank stored reason is Unspecified. A snapshot saved before the cell was kept reports the breakdown as unavailable. No separate reason list is invented.

The admin report reads two verified tabs from the cloned manifest: `FL 11/18-11/19` (sheet 388144267, November 18–19, 2026) and `TX 11/11-11/12` (sheet 545821852, November 11–12, 2026). The tab title supplies the month and day. The year is part of that verified catalog. Each tab is read across its full grid and keeps its own cell E12 lead. A row stays distinct by spreadsheet, sheet, and booking ID. Show, rep, and road-team filters combine. The show filter defaults to “YTD — loaded shows” and also offers each loaded tab. YTD adds the credits and sales of loaded shows whose start date falls from January 1 through the report date, then recalculates percentages and averages. It does not average the shows’ percentages. The screen lists the included shows. The full year is not loaded. A verified tab that is absent or whose grid read is incomplete is reported. Mike’s November 25, 2026 Velocity Sales Tracker export is the field reference. Confirmed paid and canceled figures use the office deal status stored on the deal. Written sales stay the manifest sale price. A missing office-status load is unavailable and is not shown as zero. Rep names come from the manifest salesman cell. Employee IDs stay deferred, and no road team is invented from the call-center Team column or from the export. A road team filter applies only to a confirmed mapping supplied for a source name. An allocation problem is reported and the valid sale stays in the show total.

Cell E12 is the show team lead for reporting credit only. An attended row with a blank salesman cell is credited entirely to that lead. Rows that already name reps keep those names and their equal splits. A repeated name, an empty separator, or more than four names stays an exception and is not given to the lead. A missing, null, invalid, or ambiguous E12 is reported, and those blank rows stay unallocated. The report stays available. This credit does not grant an account role and does not change the manifest. On `FL 11/18-11/19`, lead Shane receives the two unassigned NQ rows: 10 tours, 3 deals, $17,884.47 written sales, and a 30% overall close. Show totals still count each attended row and each valid sale once.

The export’s `deed_statuses` values include an unexplained `mr` flag. That flag is ignored.

These reference metrics stay unavailable on this report because the live manifest does not have their inputs:

- Amount collected needs money collected. `AMOUNT` is the sale price. Confirmed paid and canceled amounts use the office deal price and stay separate from that collected total.
- Deed count, loan, and PAC need deed and loan fields.
- Payment-method bonuses need a payment method.

Reps and team leads see aggregate performance for completed Saturday–Friday reporting weeks whose Friday is at least 28 days before the current America/Chicago date. Admins and support see current reports. A rep’s own deals stay available immediately. Approved personal pay is not delayed.

### Presenter, director, and payment confirmation

Presenter and director are show-level names. The presenter is the single name in cell E12 on the blue line. A blank E12, or an E12 value that is not one person, is flagged and not guessed. A Podium speaker label is not the presenter.

TODO: CONFIRM WITH MIKE — The director is provisionally the same person as the presenter in E12. Change that assignment when the director source is confirmed.

Confirmed paid sales are the full sale price of each contract whose office status is Paid in Full. Each booking is counted once. Written sales stay the manifest sale price and are not added to confirmed paid sales. Support or admin records the confirmation in CrewHub. The status change stores when it was marked Paid in Full and which account confirmed it. Older Paid in Full rows have no confirmation time. That time is not backfilled. Those rows still count as confirmed paid, and their commission period stays unconfirmed.

TODO: CONFIRM WITH MIKE — The Friday commission cutoff and late-payment treatment are provisional business rules. Verify before production deployment.

A contract qualifies for its show's Saturday–Friday commission period only when it is marked Paid in Full at or before 5:00 PM America/Chicago on that Friday. A later confirmation does not change that period's commission total. It is not assigned to a future commission period until that rule is confirmed. The cutoff lives in `commission-cutoff.ts` and `commission_cutoff`.

Paid contracts always count toward the original seminar's profit and loss, regardless of when payment is confirmed. Each paid contract is counted once. Written sales are not added to We Got Paid. Expense categories and reimbursement forms stay as they are.

### Unresolved reporting questions

- How a payment marked after the Friday cutoff qualifies for a future commission period. It is not assumed.
- Whether a team lead’s delayed aggregate report should be limited to that lead’s team. The released weeks are the same company-wide weeks a rep can see. Team deals stay live.

## Expenses

A reporting week is Saturday through Friday, America/Chicago. A reimbursement is on time when it is submitted at or before 5:00 PM America/Chicago on that Friday. A submission after that instant is late. It is still accepted, and it is not moved to another week. The deadline is `expense_submission_deadline`. Friday’s civil date itself does not start the reminder or the lock.

The first owed Friday is December 4, 2026. Weeks that closed before these rules were in force are not owed.

- A reminder begins when an owed week is five civil days past its Friday and has no submitted form.
- Access locks when an owed week is twelve civil days past its Friday and has no submitted form. The lock closes the rest of the signed-in website and phone app. Expenses stays open so the week can be finished, and account settings stay open. Signing out stays available.
- Submitting that week’s expenses, or submitting a no-expenses declaration, unlocks immediately. A draft does not. One submitted form finishes the week for the reminder and the lock. Another draft in that week does not reopen the lock.
- Support or an admin records first approval. Mike records final approval through the `final_approver` role. Holding admin or support does not grant final approval. Unlocking is not approval.
- A submitted form and its receipts cannot be edited or deleted. Returning a form for correction does not reopen it. Additional expenses, including expenses in the same week, are a separate form. Each form still needs a stored receipt on every personal line. A no-expenses declaration cannot include a personal line or a receipt.
- A new receipt is a PDF, JPG, JPEG, or PNG file of 10 MB or less. The website, the phone app, and the server each check the size and the file signature. Renaming a file does not change its type. Receipts already stored stay available.

### Unresolved expense questions

- Travel-manager reimbursement first approval remains provisional. Support commission first approval remains provisional.

## Awaiting Tuesday confirmation

These items are not confirmed decisions and are not approved scope:

- How a late payment qualifies for a future commission period.
- Director overrides on weekly collections before or after PAC.
- Whether Mike wants internal manifest management with web access. This is discussion only.
