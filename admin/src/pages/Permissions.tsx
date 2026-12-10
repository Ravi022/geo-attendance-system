import { useCallback, useEffect, useState } from 'react';
import { supabase, type Profile } from '../supabase';
import { RegionTabs, useDirectory, type Region } from '../region';

type Key = 'allow_multiple_sessions' | 'allow_leave' | 'allow_correction' | 'allow_monthly_view' | 'allow_route_view';
const COLS: { k: Key; label: string; hint: string }[] = [
  { k: 'allow_multiple_sessions', label: 'Multiple sign-in/out per day', hint: 'OFF: exactly one sign-in and one sign-out per day. ON: any number, worked time is the total of all sessions.' },
  { k: 'allow_leave', label: 'Leave & half-day requests', hint: 'OFF: the leave option is hidden in the app and the server refuses it.' },
  { k: 'allow_correction', label: 'Attendance corrections', hint: 'OFF: the correction option is hidden in the app and the server refuses it.' },
  { k: 'allow_monthly_view', label: 'Monthly attendance screen', hint: 'OFF: the menu item is hidden in the app.' },
  { k: 'allow_route_view', label: 'See own route (India)', hint: 'OFF: employee cannot see their own recorded route. Admins always can.' },
];

export default function Permissions() {
  const dir = useDirectory();
  const [region, setRegion] = useState<Region>('ALL');
  const [people, setPeople] = useState<Profile[]>([]);
  const [msg, setMsg] = useState('');
  const load = useCallback(async () => {
    const { data } = await supabase.from('profiles').select('*').eq('role', 'employee').order('full_name');
    setPeople((data as Profile[]) ?? []);
  }, []);
  useEffect(() => { load(); }, [load]);

  const shown = people.filter((p) => dir.match(region, dir.countryOfOffice(p.office_id)));

  async function setOne(id: string, k: Key, v: boolean) {
    setPeople((ps) => ps.map((p) => (p.id === id ? { ...p, [k]: v } : p))); // instant feedback
    const { error } = await supabase.from('profiles').update({ [k]: v }).eq('id', id);
    setMsg(error ? error.message : ''); if (error) load();
  }
  async function setAll(k: Key, v: boolean) {
    const ids = shown.map((p) => p.id); if (!ids.length) return;
    if (!confirm(`Turn "${COLS.find((c) => c.k === k)!.label}" ${v ? 'ON' : 'OFF'} for ${ids.length} employee(s) shown?`)) return;
    const { error } = await supabase.from('profiles').update({ [k]: v }).in('id', ids);
    setMsg(error ? error.message : `Updated ${ids.length} employee(s).`); load();
  }

  return (
    <>
      <h1>Employee permissions</h1>
      <p style={{ marginTop: -8 }}>Choose what each employee can do in the app. Changes apply the next time they open the app. Use the buttons in the header to set a whole column for everyone shown.</p>
      <RegionTabs value={region} onChange={setRegion} />
      {msg && <p className="err">{msg}</p>}
      <table>
        <thead>
          <tr><th>Employee</th><th>Region</th>{COLS.map((c) => <th key={c.k} title={c.hint} style={{ minWidth: 120 }}>{c.label} <span title={c.hint} style={{ cursor: 'help' }}>ⓘ</span></th>)}</tr>
          <tr><th /><th />{COLS.map((c) => (
            <th key={c.k}><button className="ghost" style={{ padding: '2px 8px', marginRight: 4 }} onClick={() => setAll(c.k, true)}>All on</button>
              <button className="ghost" style={{ padding: '2px 8px' }} onClick={() => setAll(c.k, false)}>All off</button></th>))}</tr>
        </thead>
        <tbody>
          {shown.map((p) => (
            <tr key={p.id}>
              <td>{p.full_name}{!p.active && <span className="badge" style={{ marginLeft: 6 }}>inactive</span>}</td>
              <td>{dir.countryOfOffice(p.office_id) === 'IN' ? '🇮🇳 India' : dir.countryOfOffice(p.office_id) === 'UK' ? '🇬🇧 UK' : '—'}</td>
              {COLS.map((c) => <td key={c.k}><input type="checkbox" checked={p[c.k]} onChange={(e) => setOne(p.id, c.k, e.target.checked)} /></td>)}
            </tr>))}
          {shown.length === 0 && <tr><td colSpan={2 + COLS.length}>No employees here.</td></tr>}
        </tbody>
      </table>
      <p style={{ color: '#6b7280', fontSize: 13 }}>
        Defaults for new employees: multiple sign-ins OFF, leave OFF, corrections OFF, monthly screen ON, own route ON.
        Multiple sign-ins, leave, corrections and route visibility are enforced by the server. The monthly-screen switch only hides it in the app.
      </p>
    </>
  );
}
