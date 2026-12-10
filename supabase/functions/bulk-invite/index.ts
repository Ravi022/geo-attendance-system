// Edge Function: admins create many employee logins at once.
// The service-role key lives only here (server side), never in the browser.
import { createClient } from 'jsr:@supabase/supabase-js@2';

const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
};
const json = (b: unknown, status = 200) =>
  new Response(JSON.stringify(b), { status, headers: { ...cors, 'Content-Type': 'application/json' } });

function tempPassword() {
  const chars = 'abcdefghjkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const bytes = crypto.getRandomValues(new Uint8Array(12));
  return Array.from(bytes, (b) => chars[b % chars.length]).join('');
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors });
  const url = Deno.env.get('SUPABASE_URL')!;
  const caller = createClient(url, Deno.env.get('SUPABASE_ANON_KEY')!, {
    global: { headers: { Authorization: req.headers.get('Authorization') ?? '' } },
  });

  const { data: u } = await caller.auth.getUser();
  if (!u.user) return json({ error: 'Not signed in' }, 401);
  const { data: me } = await caller.from('profiles').select('role,active').eq('id', u.user.id).single();
  if (me?.role !== 'admin' || !me.active) return json({ error: 'Admins only' }, 403);

  const body = await req.json().catch(() => ({}));
  const users: { email: string; full_name?: string; office_id?: string | null; role?: string }[] = body.users;
  if (!Array.isArray(users) || users.length === 0 || users.length > 200)
    return json({ error: 'Send 1-200 users' }, 400);

  const admin = createClient(url, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!);
  const results = [];
  for (const x of users) {
    const email = String(x.email ?? '').trim().toLowerCase();
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) { results.push({ email, ok: false, error: 'Invalid email' }); continue; }
    const password = tempPassword();
    const { data, error } = await admin.auth.admin.createUser({
      email, password, email_confirm: true, user_metadata: { full_name: x.full_name || email, must_change_password: true },
    });
    if (error || !data.user) { results.push({ email, ok: false, error: error?.message ?? 'Failed' }); continue; }
    // profile row is created by the signup trigger; now set office/role
    const { error: pe } = await admin.from('profiles').update({
      office_id: x.office_id || null, role: x.role === 'admin' ? 'admin' : 'employee',
    }).eq('id', data.user.id);
    results.push({ email, ok: !pe, password, error: pe?.message });
  }
  return json({ results });
});
