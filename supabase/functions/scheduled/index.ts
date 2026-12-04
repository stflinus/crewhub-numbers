// Runs every few minutes (scheduled from the database, see SETUP.md step 7):
//  1. Creates reminder notifications for calendar events that are coming up.
//  2. Sends push notifications for any notifications not yet pushed: web push to browsers/desktops,
//     and Expo push to the iPhone/Android app (no extra keys needed).
//  3. Clears resolved errors older than 14 days.
// Deploy: supabase functions deploy scheduled --no-verify-jwt
// JWT verification stays off because the database scheduler cannot present a user token.
// CRON_SECRET is required. A missing or wrong x-cron-secret is refused.
// Secrets: CRON_SECRET, VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY, VAPID_SUBJECT (mailto:you@company.com)
import { createClient } from 'npm:@supabase/supabase-js@2';
import webpush from 'npm:web-push@3.6.7';

Deno.serve(async (req) => {
  const secret = Deno.env.get('CRON_SECRET');
  if (!secret || req.headers.get('x-cron-secret') !== secret) return new Response('Forbidden', { status: 403 });

  const db = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, { auth: { persistSession: false } });
  const result = { reminders: 0, pushed: 0, expiredSubscriptions: 0 };
  const now = Date.now();

  // ---- 1. Event reminders ----
  const { data: events } = await db.from('events').select('*')
    .eq('cancelled', false).is('reminder_sent_at', null).not('reminder_minutes', 'is', null)
    .gte('starts_at', new Date(now - 3600_000).toISOString())
    .lte('starts_at', new Date(now + 15 * 86400_000).toISOString());

  for (const ev of events ?? []) {
    const due = new Date(ev.starts_at).getTime() - ev.reminder_minutes * 60_000;
    if (due > now) continue;

    // Who it's for: everyone, or the team (usual members, lead, and anyone temporarily helping today).
    let people: { id: string }[] = [];
    if (!ev.team_id) {
      const { data } = await db.from('people').select('id').eq('staff_status', 'active');
      people = data ?? [];
    } else {
      const today = new Date().toISOString().slice(0, 10);
      const [{ data: members }, { data: team }, { data: temps }] = await Promise.all([
        db.from('people').select('id').eq('staff_status', 'active').eq('team_id', ev.team_id),
        db.from('teams').select('lead_id').eq('id', ev.team_id).single(),
        db.from('temp_assignments').select('person_id').eq('team_id', ev.team_id).lte('start_date', today).gte('end_date', today),
      ]);
      const ids = new Set([...(members ?? []).map((m) => m.id), ...(temps ?? []).map((t) => t.person_id)]);
      if (team?.lead_id) ids.add(team.lead_id);
      people = [...ids].map((id) => ({ id }));
    }
    const when = ev.all_day ? 'today' : new Date(ev.starts_at).toLocaleString('en-US', { timeZone: 'America/Chicago', weekday: 'short', hour: 'numeric', minute: '2-digit' });
    if (people.length) {
      await db.from('notifications').insert(people.map((p) => ({
        person_id: p.id, title: `Reminder: ${ev.title}`, body: `${when}${ev.location ? ` · ${ev.location}` : ''}`, link: '/calendar',
      })));
    }
    await db.from('events').update({ reminder_sent_at: new Date().toISOString() }).eq('id', ev.id);
    result.reminders++;
  }

  // ---- 2. Push notifications ----
  const pub = Deno.env.get('VAPID_PUBLIC_KEY');
  const priv = Deno.env.get('VAPID_PRIVATE_KEY');
  if (pub && priv) {
    webpush.setVapidDetails(Deno.env.get('VAPID_SUBJECT') ?? 'mailto:admin@example.com', pub, priv);
    const { data: pending } = await db.from('notifications').select('id, person_id, title, body, link')
      .is('pushed_at', null).gte('created_at', new Date(now - 86400_000).toISOString()).limit(500);
    if (pending?.length) {
      const personIds = [...new Set(pending.map((n) => n.person_id))];
      const { data: subs } = await db.from('push_subscriptions').select('*').in('person_id', personIds);
      for (const n of pending) {
        for (const s of (subs ?? []).filter((x) => x.person_id === n.person_id)) {
          try {
            await webpush.sendNotification({ endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } },
              JSON.stringify({ title: n.title, body: n.body, link: n.link }), { TTL: 3600 });
            result.pushed++;
          } catch (err) {
            const code = (err as { statusCode?: number }).statusCode;
            if (code === 404 || code === 410) {
              await db.from('push_subscriptions').delete().eq('id', s.id);
              result.expiredSubscriptions++;
            }
          }
        }
      }
      await db.from('notifications').update({ pushed_at: new Date().toISOString() }).in('id', pending.map((n) => n.id));
    }
  }

  // ---- 2b. Phone app push notifications (Expo) ----
  // Works with no extra keys. If EXPO_ACCESS_TOKEN is set (Expo "enhanced push security"), it's sent along.
  {
    const { data: pending } = await db.from('notifications').select('id, person_id, title, body, link')
      .is('app_pushed_at', null).gte('created_at', new Date(now - 86400_000).toISOString()).limit(500);
    if (pending?.length) {
      const personIds = [...new Set(pending.map((n) => n.person_id))];
      const { data: tokens } = await db.from('push_tokens').select('id, person_id, token').in('person_id', personIds);
      const messages: { to: string; title: string; body?: string; data: { link: string | null }; sound: 'default'; tokenId: string }[] = [];
      for (const n of pending) {
        for (const t of (tokens ?? []).filter((x) => x.person_id === n.person_id)) {
          messages.push({ to: t.token, title: n.title, body: n.body ?? undefined, data: { link: n.link }, sound: 'default', tokenId: t.id });
        }
      }
      const headers: Record<string, string> = { 'Content-Type': 'application/json', Accept: 'application/json' };
      const expoToken = Deno.env.get('EXPO_ACCESS_TOKEN');
      if (expoToken) headers.Authorization = `Bearer ${expoToken}`;
      for (let i = 0; i < messages.length; i += 100) {
        const chunk = messages.slice(i, i + 100);
        try {
          const res = await fetch('https://exp.host/--/api/v2/push/send', {
            method: 'POST', headers, body: JSON.stringify(chunk.map(({ tokenId: _t, ...m }) => m)),
          });
          const out = await res.json() as { data?: { status: string; details?: { error?: string } }[] };
          for (const [j, ticket] of (out.data ?? []).entries()) {
            if (ticket.status === 'ok') result.pushed++;
            else if (ticket.details?.error === 'DeviceNotRegistered') {
              await db.from('push_tokens').delete().eq('id', chunk[j].tokenId);
              result.expiredSubscriptions++;
            }
          }
        } catch (err) {
          console.error('expo push failed', err);
        }
      }
      await db.from('notifications').update({ app_pushed_at: new Date().toISOString() }).in('id', pending.map((n) => n.id));
    }
  }

  // ---- 3. Housekeeping ----
  await db.rpc('purge_resolved_errors');

  return new Response(JSON.stringify(result), { headers: { 'Content-Type': 'application/json' } });
});
