# Permission plan

Signed-in access uses the roles on `employee_roles`. A person can hold more than one role. Holding `admin` does not grant final approval. Final approval requires `final_approver`. Mike holds both `admin` and `final_approver`.

Login and logout stay a separate gate. A signed-out person cannot open these sections. Reports, pay, expenses, and approvals listed here have no workflows yet.

Pay calculation, manifest fields, and report formulas are recorded in `docs/business-rules.md`. They do not change the access rules in this file.

## Access

| Role | Deals | Reports | Pay | Expenses | Employees | Approvals |
| --- | --- | --- | --- | --- | --- | --- |
| Rep | Own deals, live | Performance reports, four weeks behind | Own approved statement, immediately after final approval | Submit their own, or declare none. Admin approval, then final approval | Other employees by rep-visible ID. No legal names | None |
| Team lead | Their team's deals, live | Performance reports, four weeks behind | Own approved statement, immediately after final approval | Submit their own, or declare none. Admin approval, then final approval | None, unless they also hold rep or admin | None |
| Support | Works across all teams | None | Own approved statement, immediately after final approval | Submit their own, or declare none. Admin approval, then final approval | None, unless they also hold rep or admin | Changes that require approval enter the workflow |
| Admin | All deals | Current reports | All pay records, and their own approved statement | All expenses, and their own submission | IDs and legal names | First-stage approval only |
| Final approver | None | None | Own approved statement, immediately after final approval | Own submission | None, unless they also hold rep or admin | Final approval after admin approval |

Admins can also view all teams. User management remains planned for admins: create and delete users, update email and details, manage roles and access, and reset passwords. It is not implemented.

`employee_directory()` takes no id. It uses `auth.uid()`. Reps receive employee IDs only. Admins receive IDs and names. A person who holds both receives names. Team lead, support, and final approver receive no directory rows unless they also hold rep or admin. `employees` and `employee_private` stay closed. Role assignment stays server-controlled.

`my_deals()`, `team_deals()`, and `all_deals()` take no id. Identity is `auth.uid()`. A rep sees client name, email, and cell on deals assigned to that rep. A team lead sees those details only for a road team retained on the tour. A rep’s other road-team memberships do not add access. The call-center team text does not grant that access. An admin sees every deal, including client details and assignee legal names. Assignee legal names are returned only by `all_deals()`. Support and final approver receive no deal rows from these functions unless they also hold the role that owns that list. The tour, deal, and mapping tables stay closed.

Deal status is displayed. Payment and cancellation changes wait for admin review and then final approval. This slice does not edit that status.

## Not available yet

Reports, pay statements, expense submission, team views, and both approval steps have screens and no workflows. Those screens do not show invented records.

## Unresolved

- Whether an expense or receipt can be changed or deleted after it is submitted, including a “no expenses” declaration.
- Which support actions are direct cross-team work, and which must enter approval.
- How the four-week performance-report delay is calculated.
- Receipt file size and type limits.
