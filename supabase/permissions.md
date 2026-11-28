# Permission plan

Signed-in access uses the roles on `employee_roles`. A person can hold more than one role. Holding `admin` does not grant final approval. Final approval requires `final_approver`. Mike holds both `admin` and `final_approver`.

Login and logout stay a separate gate. A signed-out person cannot open these sections. Future modules listed here have no records yet.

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

## Not available yet

Deals, reports, pay statements, expense submission, team views, and both approval steps have screens and no workflows. Those screens do not show invented records.

## Unresolved

- Whether an expense or receipt can be changed or deleted after it is submitted, including a “no expenses” declaration.
- Which support actions are direct cross-team work, and which must enter approval.
- How the four-week performance-report delay is calculated.
- Receipt file size and type limits.
