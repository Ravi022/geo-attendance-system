import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { RegionTabs, useDirectory, type Region } from '../region';
import { supabase, type Office, type Profile } from '../supabase';

export default function Employees() {
  const dir = useDirectory();
  const [region, setRegion] = useState<Region>('ALL');
  const [people, setPeople] = useState<Profile[]>([]); const [offices, setOffices] = useState<Office[]>([]); const [msg, setMsg] = useState('');
  const load = async () => {
    const [p, o] = await Promise.all([supabase.from('profiles').select('*').order('full_name'), supabase.from('offices').select('*')]);
    setPeople((p.data as Profile[]) ?? []); setOffices((o.data as Office[]) ?? []);
  };
  useEffect(() => { load(); }, []);
  async function patch(id: string, v: Partial<Profile>) {
    const { error } = await supabase.from('profiles').update(v).eq('id', id); setMsg(error?.message ?? ''); load();
  }
  return (
    <>
      <h1>Employees</h1>
      <RegionTabs value={region} onChange={setRegion} />
      <p>Create logins from the “Add employees” page (bulk), then adjust office, role and active status here. What each employee can do in the app (leave, corrections, multiple sign-ins…) is controlled on the <Link to="/permissions">Permissions</Link> page.</p>
      {msg && <p className="err">{msg}</p>}
      <table>
        <thead><tr><th>Name</th><th>Region</th><th>Office</th><th>Role</th><th>Active</th><th /></tr></thead>
        <tbody>{people.filter((p) => dir.match(region, dir.countryOfOffice(p.office_id))).map((p) => (
          <tr key={p.id}><td>{p.full_name}</td><td>{p.office_id ? (dir.countryOfOffice(p.office_id) === 'IN' ? '🇮🇳 India' : '🇬🇧 UK') : '—'}</td>
            <td><select value={p.office_id ?? ''} onChange={(e) => patch(p.id, { office_id: e.target.value || null })}>
              <option value="">— none —</option>{offices.map((o) => <option key={o.id} value={o.id}>{o.name} ({o.country})</option>)}</select></td>
            <td><select value={p.role} onChange={(e) => patch(p.id, { role: e.target.value as Profile['role'] })}><option>employee</option><option>admin</option></select></td>
            <td><input type="checkbox" checked={p.active} onChange={(e) => patch(p.id, { active: e.target.checked })} /></td>
            <td><Link to={`/calendar?user=${p.id}`}><button className="ghost">Calendar</button></Link></td></tr>))}
        </tbody>
      </table>
    </>
  );
}
