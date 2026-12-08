# Receipts bucket

`receipts` is a private Supabase Storage bucket. This migration creates the bucket and leaves client access closed. It does not add policies on `storage.objects`.

Objects will live at:

```text
receipts/{employees.id}/{object name}
```

`employees.id` is the internal id. The path does not use the rep-visible `employee_id` or the employee's name.

Expense submission and approval are defined in `permissions.md`. Whether a receipt can be changed or deleted after submission is unresolved. This file does not decide that.

The bucket stays closed to clients until receipt policies are added. Those policies must keep role assignment server-managed. A new receipt is a PDF, JPG, JPEG, or PNG of at most 10 MB. The file signature is checked before the object is stored. Receipts already in the bucket are not rewritten.

An expense submission requires a stored receipt on every line. A no-expenses declaration requires no receipt. Whether a receipt can be changed or deleted after submission remains unresolved.
