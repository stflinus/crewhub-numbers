-- Private file storage for pay documents and trip documents.
-- Files are never public and never get permanent share links. A file can only be
-- downloaded by someone who is allowed to see its matching database row.

insert into storage.buckets (id, name, public)
values ('pay-docs', 'pay-docs', false), ('trip-docs', 'trip-docs', false)
on conflict (id) do update set public = false;

-- Pay documents: readable only if the caller can see the pay_documents row
-- (that subquery runs under the caller's own access rules).
create policy pay_docs_read on storage.objects for select to authenticated
  using (bucket_id = 'pay-docs'
         and exists (select 1 from public.pay_documents d where d.storage_path = storage.objects.name));
create policy pay_docs_insert on storage.objects for insert to authenticated
  with check (bucket_id = 'pay-docs' and public.app_is_admin());
create policy pay_docs_delete on storage.objects for delete to authenticated
  using (bucket_id = 'pay-docs' and public.app_is_admin());

create policy trip_docs_read on storage.objects for select to authenticated
  using (bucket_id = 'trip-docs'
         and exists (select 1 from public.trip_documents d where d.storage_path = storage.objects.name));
create policy trip_docs_insert on storage.objects for insert to authenticated
  with check (bucket_id = 'trip-docs' and public.app_is_travel());
create policy trip_docs_delete on storage.objects for delete to authenticated
  using (bucket_id = 'trip-docs' and public.app_is_travel());
