// Admin-only account actions: send setup/reset emails, disable, re-enable, delete.
// Deploy: supabase functions deploy manage-account
// Needs secret APP_URL (e.g. https://crewhub.yourcompany.com).
import { createClient } from 'npm:@supabase/supabase-js@2';

const appUrl = (Deno.env.get('APP_URL') ?? '').replace(/\/$/, '');
const cors = {
  ...(appUrl ? { 'Access-Control-Allow-Origin': appUrl } : {}),
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
  Vary: 'Origin',
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, 'Content-Type': 'application/json' } });

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors });
  if (req.method !== 'POST') return json({ error: 'Method not allowed' }, 405);

  const url = Deno.env.get('SUPABASE_URL')!;
  const anonKey = Deno.env.get('SUPABASE_ANON_KEY')!;
  const serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;
  if (!appUrl) return json({ error: 'APP_URL is not configured.' }, 500);

  // 1. Confirm the caller is a signed-in, active administrator.
  const caller = createClient(url, anonKey, { global: { headers: { Authorization: req.headers.get('Authorization') ?? '' } } });
  const { data: isAdmin, error: adminErr } = await caller.rpc('app_is_admin');
  if (adminErr || isAdmin !== true) return json({ error: 'Only an administrator can do this.' }, 403);
  const { data: callerId } = await caller.rpc('app_me');

  let body: { action?: string; personId?: string };
  try { body = await req.json(); } catch { return json({ error: 'Bad request' }, 400); }
  const { action, personId } = body;
  if (!personId || !['invite', 'disable', 'enable', 'delete'].includes(action ?? '')) return json({ error: 'Bad request' }, 400);
  if (personId === callerId && action !== 'invite') return json({ error: "You can't do that to your own account." }, 400);

  const admin = createClient(url, serviceKey, { auth: { persistSession: false } });
  const { data: person, error: pErr } = await admin.from('people').select('*').eq('id', personId).single();
  if (pErr || !person) return json({ error: 'Person not found.' }, 404);

  const { data: callerRow } = await admin.from('people').select('full_name').eq('id', callerId).single();
  const log = (event: string, description: string) =>
    admin.from('activity_log').insert({ actor_id: callerId, actor_name: callerRow?.full_name ?? 'Administrator', event, module: 'People', description });

  try {
    switch (action) {
      case 'invite': {
        if (person.account_status === 'disabled') return json({ error: 'Re-enable this account first.' }, 400);
        if (person.user_id) {
          // Already has a login: send a password-reset link instead.
          const { error } = await admin.auth.resetPasswordForEmail(person.email, { redirectTo: `${appUrl}/set-password` });
          if (error) throw error;
          await log('Password reset sent', person.full_name);
          return json({ ok: true, message: `Password reset email sent to ${person.email}` });
        }
        const { data, error } = await admin.auth.admin.inviteUserByEmail(person.email, {
          redirectTo: `${appUrl}/set-password`,
          data: { full_name: person.full_name },
        });
        if (error) throw error;
        await admin.from('people').update({ user_id: data.user.id, account_status: 'invited' }).eq('id', personId);
        await log('Setup email sent', person.full_name);
        return json({ ok: true, message: `Setup email sent to ${person.email}` });
      }
      case 'disable': {
        if (person.user_id) {
          const { error } = await admin.auth.admin.updateUserById(person.user_id, { ban_duration: '876000h' });
          if (error) throw error;
        }
        await admin.from('people').update({ account_status: 'disabled' }).eq('id', personId);
        return json({ ok: true, message: `${person.full_name}'s account is disabled` });
      }
      case 'enable': {
        if (person.user_id) {
          const { error } = await admin.auth.admin.updateUserById(person.user_id, { ban_duration: 'none' });
          if (error) throw error;
        }
        await admin.from('people').update({ account_status: person.user_id ? 'active' : 'not_invited' }).eq('id', personId);
        return json({ ok: true, message: `${person.full_name}'s account is enabled` });
      }
      case 'delete': {
        // Remove their paystub files from storage first, then the person (cascades rows), then the login.
        const { data: docs } = await admin.from('pay_documents').select('storage_path').eq('person_id', personId);
        if (docs?.length) await admin.storage.from('pay-docs').remove(docs.map((d) => d.storage_path));
        const { error } = await admin.from('people').delete().eq('id', personId);
        if (error) throw error;
        if (person.user_id) await admin.auth.admin.deleteUser(person.user_id);
        await log('Person deleted', person.full_name);
        return json({ ok: true, message: `${person.full_name} was deleted` });
      }
    }
    return json({ error: 'Bad request' }, 400);
  } catch (err) {
    return json({ error: err instanceof Error ? err.message : String(err) }, 500);
  }
});
