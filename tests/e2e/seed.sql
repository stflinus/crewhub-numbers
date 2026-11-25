insert into public.teams (name, color) values ('Bo Team', '#2563eb'), ('Dan Team', '#7c3aed'), ('Will Team', '#ea580c');
insert into public.people (full_name, email, role, team_id) values
 ('Paula Admin', 'admin@test.local', 'admin', null),
 ('Tina Travel', 'travel@test.local', 'travel_manager', null),
 ('Bo Lead', 'bo@test.local', 'team_lead', (select id from teams where name='Bo Team')),
 ('Ray Rep', 'ray@test.local', 'rep', (select id from teams where name='Bo Team')),
 ('Kim Rep', 'kim@test.local', 'rep', (select id from teams where name='Bo Team')),
 ('Dan Lead', 'dan@test.local', 'team_lead', (select id from teams where name='Dan Team')),
 ('Zed Rep', 'zed@test.local', 'rep', (select id from teams where name='Dan Team')),
 ('Will Lead', 'will@test.local', 'team_lead', (select id from teams where name='Will Team')),
 ('Cody Rep', 'cody@test.local', 'rep', null);
update public.teams t set lead_id = p.id from public.people p where p.email = lower(split_part(t.name,' ',1)) || '@test.local';
insert into auth.users (email, pw) select email, 'Test12345!' from public.people where email in ('admin@test.local','travel@test.local','bo@test.local','ray@test.local','zed@test.local');
