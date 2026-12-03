# Permission plan

Signed-in access uses the roles on `employee_roles`. A person can hold more than one role. Holding `admin` does not grant final approval. Final approval requires `final_approver`. Mike holds both `admin` and `final_approver`.

Login and logout stay a separate gate. A signed-out person cannot open these sections. Reports, pay, expenses, and approvals listed here have no workflows yet.

Pay calculation, manifest fields, and report formulas are recorded in `docs/business-rules.md`. They do not change the access rules in this file.

## Access

| Role | Deals | Reports | Pay | Expenses | Employees | Approvals |
| --- | --- | --- | --- | --- | --- | --- |
| Rep | Own deals, live. Cannot change deals | Performance reports, four weeks behind | Own approved statement, immediately after final approval. Potential amounts are not returned | Submit their own, or declare none. Admin approval, then final approval | Other employees by rep-visible ID. No legal names | None |
| Team lead | Their team's deals, live. Cannot change deals | Performance reports, four weeks behind | Own approved statement, immediately after final approval | Submit their own, or declare none. Admin approval, then final approval | None, unless they also hold rep or admin | None |
| Support | All deals, live, including stored client details. Employee IDs only. Can change deals directly | None | Own approved statement, immediately after final approval | Submit their own, or declare none. Admin approval, then final approval | None, unless they also hold rep or admin | No pay or reimbursement approval. No user management or role assignment |
| Admin | All deals. Can change deals directly | Current reports | All pay records, and their own approved statement | All expenses, and their own submission | IDs and legal names | First approval of pay and reimbursements. That approval does not finalize them |
| Final approver | None. No deal changes unless they also hold admin or support | None | Own approved statement, immediately after final approval. No commission preparation | Own submission, and final review of other employees’ admin-approved expenses. No other admin access | None, unless they also hold rep or admin | Final approval of pay and reimbursements after admin approval |

All teams is not a home menu item. Team membership and road-team visibility stay as they are. User management remains planned for admins: create and delete users, update email and details, manage roles and access, and reset passwords. It is not implemented.

`employee_directory()` takes no id. It uses `auth.uid()`. Reps receive employee IDs only. Admins receive IDs and names. A person who holds both receives names. Team lead, support, and final approver receive no directory rows unless they also hold rep or admin. `employees` and `employee_private` stay closed. Role assignment stays server-controlled.

`my_deals()`, `team_deals()`, and `all_deals()` take no id. Identity is `auth.uid()`. A rep sees client name, email, and cell on deals assigned to that rep. A team lead sees those details only for a road team retained on the tour. A rep’s other road-team memberships do not add access. The call-center team text does not grant that access. Support sees every deal through `all_deals()`, including client name, email, cell, location, appointment time, resort, caller, booking date, and source notes. An admin sees that same client data. Assignee legal names are returned only by `all_deals()`, and only when the caller holds admin. Support sees assignee employee IDs. `assignee_list` is one object per salesman. Admin objects carry the exact manifest name and an employee id that is empty until the name is mapped. Support objects carry the resolved employee id only and omit unmapped names. `all_deals()` also returns `road_team_list`, the retained road team ids and names. All deals can filter by show, road team id, and one salesman from that list. My deals and Team deals do not. A final approver receives no deal rows unless they also hold the role that owns that list. Support does not receive `my_deals()` or `team_deals()` unless they also hold rep or team lead. The tour, deal, and mapping tables stay closed.

`set_deal_status(deal, status)` changes one written deal. Support or admin sets it to Pending, Paid in Full, or Canceled. The caller is `auth.uid()`. The function takes the deal and the new status, and the change is stored immediately. There is no approval record and no approver argument. Rep, team lead, and final approver are denied, including a direct call. A person who also holds admin or support can change the deal. `final_approver` alone adds no deal access. `authenticated` cannot update `deals`. All deals shows the status control. My deals and Team deals stay read-only. Pay and reimbursements are separate: admin approval comes first, then `final_approver`. Holding `admin` does not grant that final approval.

`deal_notes(deal)` and `add_deal_note(deal, note)` take the deal and the note text. The author is `auth.uid()`. The timestamp is set by the server. Reps read and add notes on their own deals. Team leads do so for a retained road team. Support and admins do so on every deal. The All deals screen shows that history and the add-note control. `final_approver` alone adds no note access. Notes are permanent, and a correction is a new note. Clients cannot supply an author, change a timestamp, edit a note, or delete a note. `note_deals()` lists the deals a person may annotate and returns no client name, email, or cell. Author legal names are returned only when the caller holds admin. Support sees the author employee ID. The note table stays closed.

## Not available yet

Reports, pay statements, expense submission, team views, and both approval steps have screens and no workflows. Those screens do not show invented records. Approval screens are for pay and reimbursements, not for deal changes.

`public.calculate_commission` calculates one commission from explicit inputs. `public.set_deal_pay_inputs` lets an admin store paid-off and mortgaged deed counts, credit-card preauthorization, the check-overnighted-before-Friday flag, and rescission clearance for a deal that already has one to four resolved salesmen. `public.import_verified_manifest_deals` stores written deals from both verified manifest shows after the manifest read. It is not granted to a browser role. An unmapped salesman name does not create an employee or a login. `public.set_manifest_pay_inputs` stores those same inputs for one verified manifest booking by spreadsheet ID, sheet ID, and booking ID. Only the manifest read calls it, after that read supplies the sale amount, category, and salesman names. A browser cannot pass those source values. The salesman text stays a name. It does not create an employee, a role, or approved pay. `public.manifest_potential_review` is the admin preview of that name-based Potential commission. Linking an exact source name to an employee later is a separate mapping. `public.my_potential_commission` is the personal pay statement. It returns a row only after admin approval and final approval are both stored. Those approvals are not stored yet, so it returns no amounts to any login, including a non-admin calling the old Potential read. Potential quotes stay on `public.manifest_potential_review` and `public.deal_commission_review`, which require admin. A missing or ambiguous verified show date is not assigned to a week. `public.deal_commission_review` is the admin breakdown of stored deals. Eligible for approval requires complete inputs, a calculated commission, Paid in Full, and rescission clearance. For a name-based booking it also requires every salesman name to resolve to exactly one employee. That eligibility is not approved pay. Approved pay still requires admin approval and then `final_approver`. The report demo that treats a written deal as paid does not satisfy these gates. Receipt upload and the pay approval records are not built. When approval is built, the database must keep this calculator, limit each non-admin to that person’s share, require admin approval before `final_approver` can approve, and leave admin approval short of final.

## Testing criteria

`supabase/verify_tours_deals.sql` checks the database rules below. The deal display tests check the All deals control and the read-only copy on the other deal screens.

- A support account sets one deal to Paid in Full and another to Canceled. The stored status changes immediately, and no approval record is created.
- An admin can make the same change. Admin still does not gain `final_approver`.
- Rep, team lead, and final approver are denied by the function and by a direct update. Rep still sees only assigned deals. A team lead still sees only a retained road team. Final approver still receives no deal rows.
- Support who also holds rep, and admin who also holds `final_approver`, can change deals. The final-approver role still adds no deal access by itself.
- A call cannot name another employee, an approver, or a timestamp.
- Notes, client details, and employee-name privacy stay as they are. Support still sees employee IDs. Admin still sees legal names on All deals.
- Existing deal, note, directory, and manifest checks still pass.

## Unresolved

- Whether an expense or receipt can be changed or deleted after it is submitted, including a “no expenses” declaration. A stored receipt is required before an expense week can be submitted, and a no-expenses declaration cannot include a receipt. The exact time of day on the Friday due date remains unresolved.
- Which support actions besides reading deals, adding notes, and changing deals are in scope.
- How the four-week performance-report delay is calculated.
- Receipt file size and type limits.
