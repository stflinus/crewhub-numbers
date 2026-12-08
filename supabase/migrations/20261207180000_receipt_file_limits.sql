-- New receipt uploads are PDF, JPG, JPEG, or PNG, and at most 10 MB.
-- Existing receipt objects stay where they are. The completed reimbursement
-- form is still a PDF in this private bucket. A person cannot write a receipt
-- object directly; receipt-upload checks the file signature first.

update storage.buckets
set
  file_size_limit = 10485760,
  allowed_mime_types = array['application/pdf', 'image/jpeg', 'image/png']::text[]
where id = 'receipts';

drop policy if exists receipts_owner_insert on storage.objects;

create policy receipts_owner_insert on storage.objects
for insert to authenticated
with check (
  bucket_id = 'receipts'
  and (storage.foldername(name))[1] = public.app_me()::text
  and pg_catalog.array_length(storage.foldername(name), 1) = 1
  and name like '%-expense-reimbursement.pdf'
  and lower(storage.extension(name)) = 'pdf'
);

create or replace function public.attach_expense_receipt(target_line uuid, storage_path text, file_name text)
returns jsonb
language plpgsql
security definer
set search_path to ''
as $$
#variable_conflict use_variable
declare
  v_me uuid := public.expense_caller();
  v_submission uuid;
  v_row public.expense_submissions%rowtype;
  v_name text := pg_catalog.btrim(coalesce(file_name, ''));
  v_path text := coalesce(storage_path, '');
  v_ext text := lower(coalesce(substring(v_name from '\.([^.]+)$'), ''));
begin
  select line.submission_id into v_submission from public.expense_lines as line where line.id = target_line;
  v_row := public.expense_require_own_draft(v_submission);
  if char_length(v_name) < 1 or char_length(v_name) > 120
    or v_path <> pg_catalog.btrim(v_path)
    or v_path not like (v_me::text || '/%')
    or pg_catalog.strpos(pg_catalog.substr(v_path, char_length(v_me::text) + 2), '/') > 0
    or v_path like '%..%'
    or v_path like '%-expense-reimbursement.pdf'
  then
    raise exception 'receipt file is not valid' using errcode = '22023';
  end if;
  if v_ext not in ('pdf', 'jpg', 'jpeg', 'png') then
    raise exception 'This receipt must be a PDF, JPG, or PNG file.' using errcode = '22023';
  end if;
  if exists (
    select 1 from public.expense_submissions as submission
    where submission.form_pdf_path = v_path
  ) then
    raise exception 'receipt file is not valid' using errcode = '22023';
  end if;
  if not exists (
    select 1 from storage.objects as object
    where object.bucket_id = 'receipts'
      and object.name = v_path
      and coalesce((object.metadata->>'size')::bigint, 0) between 1 and 10485760
      and (
        (
          v_ext = 'pdf'
          and lower(storage.extension(object.name)) = 'pdf'
          and lower(coalesce(object.metadata->>'mimetype', '')) = 'application/pdf'
        )
        or (
          v_ext in ('jpg', 'jpeg')
          and lower(storage.extension(object.name)) in ('jpg', 'jpeg')
          and lower(coalesce(object.metadata->>'mimetype', '')) = 'image/jpeg'
        )
        or (
          v_ext = 'png'
          and lower(storage.extension(object.name)) = 'png'
          and lower(coalesce(object.metadata->>'mimetype', '')) = 'image/png'
        )
      )
  ) then
    raise exception 'This receipt must be a PDF, JPG, or PNG file of 10 MB or less.' using errcode = '22023';
  end if;
  insert into public.expense_receipts (line_id, storage_path, file_name)
  values (target_line, v_path, v_name);
  return public.expense_authorized_json(v_row.id);
end;
$$;
