-- New shared roles. Values cannot be used until this statement commits,
-- so the foundation objects live in the next migration.
alter type public.app_role add value if not exists 'support';
alter type public.app_role add value if not exists 'final_approver';
