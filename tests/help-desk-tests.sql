\set ON_ERROR_STOP 1
-- Help Desk access checks. Run after rls-tests.sql (reuses its test schema and people).
truncate test.results;

-- ============ REP submits ============
select test.act_as('r1@x.com');
set role authenticated;
select test.check('rep: can submit ticket', test.affected($$
  insert into public.tickets (person_id, category, priority, subject, description)
  values ((select id from public.people where email = 'r2@x.com'), 'IT / Computer', 'urgent', 'Cannot log in to email',
          'Since this morning my email says the password is wrong.')$$), 1);
select test.check('rep: ticket is filed under themselves even if another person is given',
  (select p.email from public.tickets t join public.people p on p.id = t.person_id where t.subject = 'Cannot log in to email'), 'r1@x.com');
select test.check('rep: first ticket number is 1001', (select number from public.tickets where subject = 'Cannot log in to email'), 1001);
select test.check('rep: new ticket is open', (select status::text from public.tickets where subject = 'Cannot log in to email'), 'open');
select test.check('rep: cannot change status',
  test.affected($$update public.tickets set status = 'closed' where subject = 'Cannot log in to email'$$), 0);
select test.check('rep: internal flag ignored on own reply', test.affected($$
  insert into public.ticket_messages (ticket_id, body, internal)
  select id, 'Also my phone email is down.', true from public.tickets where subject = 'Cannot log in to email'$$), 1);
select test.check('rep: own reply visible (not internal)', (select count(*)::int from public.ticket_messages where body = 'Also my phone email is down.' and not internal), 1);
reset role;

select test.check('reply stored as not internal', (select internal from public.ticket_messages where body = 'Also my phone email is down.'), false);
select test.check('admin notified of new ticket (urgent tag)',
  (select count(*)::int from public.notifications n join public.people p on p.id = n.person_id
    where p.email = 'admin@x.com' and n.title = '[URGENT] New ticket #1001: IT / Computer'), 1);

-- ============ another rep ============
select test.act_as('lead@x.com');
set role authenticated;
select test.check('other person: cannot see the ticket', (select count(*)::int from public.tickets), 0);
select test.check('other person: cannot see its messages', (select count(*)::int from public.ticket_messages), 0);
select test.denied('other person: cannot reply on it', $$
  insert into public.ticket_messages (ticket_id, body) values ((select id from public.tickets limit 1), 'hi')$$);
select test.check('other person: can submit their own', test.affected($$
  insert into public.tickets (person_id, category, subject, description)
  values (public.app_me(), 'Complaint', 'Private concern', 'Something happened at the office that needs attention.')$$), 1);
reset role;

-- ============ ADMIN works the ticket ============
select test.act_as('admin@x.com');
set role authenticated;
select test.check('admin: sees all tickets', (select count(*)::int from public.tickets), 2);
select test.check('admin: internal note', test.affected($$
  insert into public.ticket_messages (ticket_id, body, internal)
  select id, 'Probably the password policy reset.', true from public.tickets where number = 1001$$), 1);
select test.check('admin: public reply', test.affected($$
  insert into public.ticket_messages (ticket_id, body)
  select id, 'I reset your password, check your texts.' from public.tickets where number = 1001$$), 1);
select test.check('admin: change status', test.affected($$update public.tickets set status = 'in_progress' where number = 1001$$), 1);
select test.check('admin: cannot change ticket owner',
  (select test.affected($$update public.tickets set person_id = (select id from public.people where email = 'tm@x.com') where number = 1001$$)) = 1
  and (select p.email from public.tickets t join public.people p on p.id = t.person_id where t.number = 1001) = 'r1@x.com', true);
select test.check('admin: status history written', (select count(*)::int from public.ticket_messages where body = 'Status changed from Open to In Progress' and is_system), 1);
select test.check('admin: activity logs number + category only',
  (select count(*)::int from public.activity_log where module = 'Help Desk' and description = '#1002 · Complaint'), 1);
select test.check('admin: activity never contains complaint subject',
  (select count(*)::int from public.activity_log where description like '%Private concern%'), 0);
reset role;

-- ============ REP sees replies ============
select test.act_as('r1@x.com');
set role authenticated;
select test.check('rep: sees public reply', (select count(*)::int from public.ticket_messages where body like 'I reset your password%'), 1);
select test.check('rep: does not see internal note', (select count(*)::int from public.ticket_messages where internal), 0);
select test.check('rep: sees status history', (select count(*)::int from public.ticket_messages where is_system), 1);
select test.check('rep: notified of reply', (select count(*)::int from public.notifications where title = 'Reply on ticket #1001'), 1);
select test.check('rep: notified of status', (select count(*)::int from public.notifications where title = 'Ticket #1001 is In Progress'), 1);
select test.check('rep: reply bumps updated time', (select updated_at > created_at from public.tickets where number = 1001), true);
reset role;

select test.check('admin notified of rep reply', (select count(*)::int from public.notifications n join public.people p on p.id = n.person_id
    where p.email = 'admin@x.com' and n.title = 'New reply on ticket #1001'), 1);

select test.act_as('admin@x.com');
set role authenticated;
select test.check('admin: close', test.affected($$update public.tickets set status = 'closed' where number = 1001$$), 1);
select test.check('admin: closed time stamped', (select closed_at is not null from public.tickets where number = 1001), true);
reset role;

select test.act_as('r1@x.com');
set role authenticated;
select test.denied('rep: cannot reply on closed ticket', $$
  insert into public.ticket_messages (ticket_id, body) select id, 'one more thing' from public.tickets where number = 1001$$);
select test.check('rep: can save own push token', test.affected($$
  insert into public.push_tokens (person_id, token, platform) values (public.app_me(), 'ExponentPushToken[abc]', 'ios')$$), 1);
reset role;

select test.act_as('r2@x.com');
set role authenticated;
select test.check('other person: cannot see push tokens', (select count(*)::int from public.push_tokens), 0);
select test.denied('other person: cannot add token for someone else', $$
  insert into public.push_tokens (person_id, token, platform)
  values ((select id from public.people where email = 'r1@x.com'), 'ExponentPushToken[evil]', 'android')$$);
reset role;

select n, case when ok then 'PASS' else 'FAIL' end as result, name, detail from test.results order by n;
select count(*) filter (where ok) as passed, count(*) filter (where not ok) as failed from test.results;
