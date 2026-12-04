-- Shared vocabulary with the operations database.
-- These values are not granted final approval and are not the same role as each other.
alter type public.employee_role add value if not exists 'travel_manager';
alter type public.employee_role add value if not exists 'call_center';
