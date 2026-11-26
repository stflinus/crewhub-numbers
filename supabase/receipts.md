# Receipts bucket

`receipts` is a private Supabase Storage bucket. This migration creates the bucket and leaves client access closed. It does not add policies on `storage.objects`.

Objects will live at:

```text
receipts/{employees.id}/{object name}
```

`employees.id` is the internal id. The path does not use the rep-visible `employee_id` or the employee's name.

When access policies are added later:

- `anon` cannot read or write the bucket.
- The owning employee can read, upload, replace, and delete objects only in that employee's folder. Ownership is `employee_private.auth_user_id = auth.uid()`.
- `admin` and `final_approver` can read every receipt for review and final approval. They cannot change or delete receipt files.
- A rep cannot read another employee's receipts.
- `team_lead` and `support` do not get receipt access unless a later decision grants it.
- Role rows in `employee_roles` stay server-managed. Receipt policies must not let a user assign roles.

No size or file-type limit is set yet. Add those with the access policies, not before an owner can be identified.
