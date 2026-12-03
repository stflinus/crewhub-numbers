-- Link records that already exist. This script inserts nothing.
-- Run it only after supabase/migrations/20261202140100_shared_foundation.sql,
-- and only against the database that should hold the link.
--
-- Pass the existing people.id and the existing Numbers employee id.
-- Do not match by name, email, or phone. Do not invent an employee id.
--
-- select public.link_existing_record(
--   '<people.id>'::uuid,
--   'numbers_employee',
--   '<employees.id>',
--   '<employees.employee_id>'
-- );
--
-- crewhub_people links are already stored from people.id. A second crewhub link
-- for the same person is rejected.
--
-- A salesman token is also an explicit row. Insert employee_source_names only
-- with the person id already stored in identity_links. The import does not
-- look up people.full_name or people.email.
-- This phase does not copy tours or deals from another database.
--
-- Removing provisional first approval, without changing admin or final approval:
--
-- delete from public.role_permissions
-- where provisional
--   and role in ('support', 'travel_manager')
--   and permission in ('commission.first_approve', 'expense.first_approve');

select source, count(*) as links
from public.identity_links
group by source
order by source;
