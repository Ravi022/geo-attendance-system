import { useCallback, useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import RouteMap from '../RouteMap';
import { fmtDT, fmtMins, supabase, todayIn, TZ, type Req, type Row } from '../supabase';
import { RegionTabs, useDirectory, type Region } from '../region';
import { MONTHS, daysIn, dow, isWeekend, longDate, ymd } from '../dates';

type Sess = { id: string; sign_in_at: string; sign_out_at: string | null; sign_in_distance_m: number | null; sign_out_distance_m: number | null };
type Pt = { lat: number; lng: number; recorded_at: string };
const C: Record<string, { bg: string; fg: string; label: string }> = {
  present: { bg: '#dcfce7', fg: '#166534', label: 'Present' }, absent: { bg: '#fee2e2', fg: '#991b1b', label: 'Absent' },
  half_day: { bg: '#fef3c7', fg: '#92400e', label: 'Half day' }, leave: { bg: '#dbeafe', fg: '#1e40af', label: 'Leave' },
};

export default function EmployeeCalendar() {
  const dir = useDirectory();
  const [sp, setSp] = useSearchParams();
  const [region, setRegion] = useState<Region>('ALL');
  const [uid, setUid] = useState(sp.get('user') ?? '');
  const now = new Date();
  const [y, setY] = useState(now.getFullYear()); const [m, setM] = useState(now.getMonth());
  const [rows, setRows] = useState<Row[]>([]); const [reqs, setReqs] = useState<Req[]>([]);
  const [sel, setSel] = useState('');
  const [sess, setSess] = useState<Sess[]>([]); const [pts, setPts] = useState<Pt[]>([]); const [km, setKm] = useState<number | null>(null);
  const [msg, setMsg] = useState('');

  const employees = dir.profiles.filter((p) => p.role === 'employee' && dir.match(region, dir.countryOfOffice(p.office_id)));
  const person = dir.profiles.find((p) => p.id === uid);
  const country = dir.countryOfOffice(person?.office_id) ?? 'UK';
  const today = todayIn(country === 'IN' ? TZ.IN : TZ.UK);
  const joined = person?.created_at?.slice(0, 10) ?? '0000-00-00';

  useEffect(() => { if (!uid && employees[0]) setUid(employees[0].id); }, [employees, uid]);
  useEffect(() => { if (uid) setSp({ user: uid }, { replace: true }); }, [uid, setSp]);
  useEffect(() => { setSel(m === now.getMonth() && y === now.getFullYear() ? today : ymd(y, m, 1)); /* eslint-disable-next-line */ }, [y, m, uid]);

  const load = useCallback(async () => {
    if (!uid) return;
    const from = ymd(y, m, 1), to = ymd(y, m, daysIn(y, m));
    const [a, r] = await Promise.all([
      supabase.from('attendance_report').select('*').eq('user_id', uid).gte('work_date', from).lte('work_date', to),
      supabase.from('attendance_requests').select('*').eq('user_id', uid).gte('work_date', from).lte('work_date', to).order('created_at', { ascending: false }),
    ]);
    setRows((a.data as Row[]) ?? []); setReqs((r.data as Req[]) ?? []);
  }, [uid, y, m]);
  useEffect(() => { load(); }, [load]);

  const byDate = useMemo(() => new Map(rows.map((r) => [r.work_date, r])), [rows]);
  const selRow = byDate.get(sel);

  useEffect(() => {
    setSess([]); setPts([]); setKm(null);
    if (!selRow) return;
    supabase.from('attendance_sessions').select('*').eq('attendance_id', selRow.id).order('sign_in_at').then(({ data }) => setSess((data as Sess[]) ?? []));
    supabase.from('route_points').select('lat,lng,recorded_at').eq('attendance_id', selRow.id).order('recorded_at').limit(5000).then(({ data }) => setPts((data as Pt[]) ?? []));
    supabase.rpc('route_distance_m', { p_attendance: selRow.id }).then(({ data }) => setKm(typeof data === 'number' ? data / 1000 : null));
  }, [selRow?.id]); // eslint-disable-line

  const stats = useMemo(() => {
    let present = 0, half = 0, leave = 0, absent = 0, late = 0, short = 0, worked = 0, wd = 0, exp = 0;
    const required = rows.find((r) => r.required_minutes)?.required_minutes ?? 480;
    for (let d = 1; d <= daysIn(y, m); d++) {
      const ds = ymd(y, m, d);
      if (ds < joined || ds > today || isWeekend(y, m, d)) continue;
      const r = byDate.get(ds);
      if (r?.status === 'leave') { leave++; continue; }
      if (r?.status === 'half_day') { half++; exp += 0.5; } else if (r?.status === 'present') { present++; exp += 1; }
      else if (r?.status === 'absent' || (!r && ds < today)) { absent++; exp += 1; }
      if (r?.worked_minutes != null) { worked += r.worked_minutes; wd++; if (r.worked_minutes < (r.required_minutes ?? required)) short++; }
      if (r?.late_minutes && r.late_minutes > 0) late++;
    }
    return { present, half, leave, absent, late, short, worked, avg: wd ? Math.round(worked / wd) : null, expected: Math.round(exp * required), required };
  }, [rows, byDate, y, m, joined, today]);

  function shift(delta: number) { const d = new Date(y, m + delta, 1); setY(d.getFullYear()); setM(d.getMonth()); }
  async function mark(status: string) {
    const { error } = await supabase.rpc('admin_mark', { p_user: uid, p_date: sel, p_status: status, p_note: 'Marked by admin' });
    setMsg(error ? error.message : `Marked ${status}.`); load();
  }

  const cells: (number | null)[] = [...Array(dow(y, m, 1)).fill(null), ...Array.from({ length: daysIn(y, m) }, (_, i) => i + 1)];
  const line = pts.map((p) => [p.lat, p.lng] as [number, number]);
  const pendingDates = new Set(reqs.filter((q) => q.status === 'pending').map((q) => q.work_date));
  const center: [number, number] | null = line[0] ?? (selRow?.sign_in_lat ? [selRow.sign_in_lat, selRow.sign_in_lng!] : null);

  return (
    <>
      <h1>Employee attendance calendar</h1>
      <RegionTabs value={region} onChange={(r) => { setRegion(r); setUid(''); }} />
      <div className="row">
        <label>Employee
          <select value={uid} onChange={(e) => setUid(e.target.value)} style={{ minWidth: 240 }}>
            {employees.map((p) => <option key={p.id} value={p.id}>{p.full_name} ({dir.countryOfOffice(p.office_id) ?? 'no office'})</option>)}</select></label>
        <button className="ghost" onClick={() => shift(-1)}>‹ Prev</button>
        <b style={{ minWidth: 150, textAlign: 'center', paddingBottom: 8 }}>{MONTHS[m]} {y}</b>
        <button className="ghost" onClick={() => shift(1)}>Next ›</button>
      </div>
      {!person ? <div className="card">No employees in this region yet.</div> : (
        <>
          <div className="stats">
            {([['Present', stats.present], ['Absent', stats.absent], ['Half day', stats.half], ['Leave', stats.leave], ['Late days', stats.late], ['Short days', stats.short]] as const)
              .map(([l, n]) => <div className="stat" key={l}>{l}<b>{n}</b></div>)}
            <div className="stat">Hours worked<b style={{ fontSize: 20 }}>{fmtMins(stats.worked)}</b><small>of {fmtMins(stats.expected)} · avg {fmtMins(stats.avg)}/day</small></div>
          </div>
          <div className="calwrap">
            <div className="card" style={{ flex: '1 1 420px' }}>
              <div className="cal">
                {['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].map((d) => <div key={d} className="calhead">{d}</div>)}
                {cells.map((d, i) => {
                  if (d === null) return <div key={i} />;
                  const ds = ymd(y, m, d), r = byDate.get(ds), wk = isWeekend(y, m, d);
                  const missing = !r && !wk && ds < today && ds >= joined;
                  const c = r ? C[r.status] : missing ? C.absent : undefined;
                  return (
                    <button key={i} className={`day${ds === sel ? ' sel' : ''}${ds === today ? ' today' : ''}`}
                      style={{ background: c?.bg ?? (wk ? '#f3f4f6' : '#fff'), color: c?.fg ?? (wk ? '#9ca3af' : '#111827') }} onClick={() => setSel(ds)}>
                      {d}{pendingDates.has(ds) && <i className="pend" />}
                      {r?.session_count && r.session_count > 1 ? <small>{r.session_count}×</small> : null}
                    </button>);
                })}
              </div>
              <p style={{ fontSize: 12, color: '#6b7280' }}>Green present · red absent (incl. no record on past working days) · amber half day · blue leave · orange dot = pending request</p>
            </div>

            <div className="card" style={{ flex: '1 1 380px' }}>
              <b>{longDate(sel)}</b>
              {selRow ? (
                <>
                  <p><span className={`tag ${selRow.status}`}>{selRow.status}</span> {selRow.marked_by && '✎ set by admin'} {selRow.note && <small>— {selRow.note}</small>}</p>
                  {selRow.status_reason && <p style={{ color: '#6b7280', marginTop: -8 }}>{selRow.status_reason}</p>}
                  <p>Worked <b>{fmtMins(selRow.worked_minutes)}</b>{selRow.late_minutes ? ` · late ${selRow.late_minutes} min` : ''}
                    {selRow.worked_minutes != null && selRow.required_minutes != null && selRow.worked_minutes < selRow.required_minutes ? ` · short ${fmtMins(selRow.required_minutes - selRow.worked_minutes)}` : ''}</p>
                  {sess.length > 0 && <table><thead><tr><th>#</th><th>In</th><th>Out</th><th>Dist. in/out</th></tr></thead><tbody>
                    {sess.map((s, i) => <tr key={s.id}><td>{i + 1}</td><td>{fmtDT(s.sign_in_at)}</td><td>{fmtDT(s.sign_out_at)}</td>
                      <td>{s.sign_in_distance_m != null ? Math.round(s.sign_in_distance_m) : '—'} / {s.sign_out_distance_m != null ? Math.round(s.sign_out_distance_m) : '—'} m</td></tr>)}</tbody></table>}
                </>
              ) : <p style={{ color: '#6b7280' }}>No record for this day.</p>}
              {reqs.filter((q) => q.work_date === sel).map((q) => <p key={q.id} className="note">Request ({q.type.replace('_', ' ')}) · <b>{q.status}</b>: {q.reason}</p>)}
              <div className="row" style={{ marginTop: 8 }}>
                <button onClick={() => mark('present')}>Present</button><button className="danger" onClick={() => mark('absent')}>Absent</button>
                <button className="ghost" onClick={() => mark('half_day')}>Half</button><button className="ghost" onClick={() => mark('leave')}>Leave</button>
              </div>
              {msg && <p>{msg}</p>}
              {pts.length > 1 && center && (
                <>
                  <p>Route: {pts.length} points{km != null ? ` · about ${km.toFixed(2)} km` : ''}</p>
                  <RouteMap key={selRow?.id} line={line} times={pts.map((p) => p.recorded_at)} height={320} />
                </>)}
            </div>
          </div>
        </>)}
    </>
  );
}
