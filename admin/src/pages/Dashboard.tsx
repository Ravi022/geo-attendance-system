import { useCallback, useEffect, useState } from 'react';
import { fmtDT, fmtMins, supabase, todayIn, TZ, type Row } from '../supabase';
import { RegionTabs, useDirectory, type Region } from '../region';

export default function Dashboard() {
  const dir = useDirectory();
  const [region, setRegion] = useState<Region>('ALL');
  const [rows, setRows] = useState<Row[]>([]);
  const [msg, setMsg] = useState('');
  // UK and India can be on different calendar dates, so each person uses their own region's "today".
  const ukDay = todayIn(TZ.UK), inDay = todayIn(TZ.IN);
  const dayOf = (c: 'UK' | 'IN' | undefined) => (c === 'IN' ? inDay : ukDay);

  const load = useCallback(async () => {
    const days = Array.from(new Set([ukDay, inDay]));
    const { data } = await supabase.from('attendance_report').select('*').in('work_date', days);
    setRows((data as Row[]) ?? []);
  }, [ukDay, inDay]);
  useEffect(() => { load(); const t = setInterval(load, 30000); return () => clearInterval(t); }, [load]);

  async function mark(user: string, status: string) {
    const { error } = await supabase.rpc('admin_mark', { p_user: user, p_date: dayOf(dir.countryOfUser(user)), p_status: status, p_note: 'Marked by admin' });
    setMsg(error ? error.message : ''); load();
  }

  const people = dir.profiles.filter((p) => p.role === 'employee' && p.active && dir.match(region, dir.countryOfOffice(p.office_id)));
  const byUser = new Map(rows.filter((r) => r.work_date === dayOf(dir.countryOfOffice(r.office_id))).map((r) => [r.user_id, r]));
  const mine = people.map((p) => byUser.get(p.id)).filter(Boolean) as Row[];
  const present = mine.filter((r) => r.status === 'present').length;
  const onLeave = mine.filter((r) => r.status === 'leave' || r.status === 'half_day').length;
  const inNow = mine.filter((r) => r.sign_in_at && !r.sign_out_at).length;

  return (
    <>
      <h1>Today</h1>
      <p style={{ color: '#6b7280', marginTop: -8 }}>UK: {ukDay} · India: {inDay}</p>
      <RegionTabs value={region} onChange={setRegion} />
      <div className="stats">
        <div className="stat">Employees<b>{people.length}</b></div>
        <div className="stat">Present<b>{present}</b></div>
        <div className="stat">Currently in<b>{inNow}</b></div>
        <div className="stat">Leave / half day<b>{onLeave}</b></div>
        <div className="stat">Not in yet / absent<b>{people.length - present - onLeave}</b></div>
      </div>
      {msg && <p className="err">{msg}</p>}
      <table>
        <thead><tr><th>Employee</th><th>Region</th><th>Status</th><th>Sign in</th><th>Sign out</th><th>Worked</th><th>Late</th><th>Override</th></tr></thead>
        <tbody>
          {people.map((p) => {
            const r = byUser.get(p.id); const c = dir.countryOfOffice(p.office_id);
            return (
              <tr key={p.id}>
                <td>{p.full_name}</td><td>{c === 'IN' ? '🇮🇳 India' : '🇬🇧 UK'}</td>
                <td><span className={`tag ${r?.status ?? 'absent'}`}>{r?.status ?? 'not in'}</span></td>
                <td>{fmtDT(r?.sign_in_at ?? null)}</td><td>{fmtDT(r?.sign_out_at ?? null)}</td>
                <td>{fmtMins(r?.worked_minutes)}</td><td>{r?.late_minutes ? `${r.late_minutes} min` : '—'}</td>
                <td style={{ display: 'flex', gap: 6 }}>
                  <button onClick={() => mark(p.id, 'present')}>Present</button>
                  <button className="danger" onClick={() => mark(p.id, 'absent')}>Absent</button>
                  <button className="ghost" onClick={() => mark(p.id, 'half_day')}>Half</button>
                  <button className="ghost" onClick={() => mark(p.id, 'leave')}>Leave</button>
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </>
  );
}
