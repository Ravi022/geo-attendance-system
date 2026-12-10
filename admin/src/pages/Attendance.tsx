import { useEffect, useState } from 'react';
import RouteMap from '../RouteMap';
import { RegionTabs, useDirectory, type Region } from '../region';
import { downloadCsv, fmtDT, fmtMins, supabase, today, type Row } from '../supabase';

type Pt = { lat: number; lng: number; recorded_at: string };

export default function Attendance() {
  const monthStart = today().slice(0, 8) + '01';
  const [from, setFrom] = useState(monthStart); const [to, setTo] = useState(today());
  const dir = useDirectory();
  const [region, setRegion] = useState<Region>('ALL');
  const [allRows, setRows] = useState<Row[]>([]);
  const rows = allRows.filter((r) => dir.match(region, dir.countryOfOffice(r.office_id)));
  const [sel, setSel] = useState<Row | null>(null);
  const [pts, setPts] = useState<Pt[]>([]);
  const [km, setKm] = useState<number | null>(null);

  useEffect(() => {
    supabase.from('attendance_report').select('*').gte('work_date', from).lte('work_date', to)
      .order('work_date', { ascending: false }).order('full_name').then(({ data }) => setRows((data as Row[]) ?? []));
  }, [from, to]);

  async function showRoute(r: Row) {
    setSel(r);
    const [p, d] = await Promise.all([
      supabase.from('route_points').select('lat,lng,recorded_at').eq('attendance_id', r.id).order('recorded_at').limit(5000),
      supabase.rpc('route_distance_m', { p_attendance: r.id }),
    ]);
    setPts((p.data as Pt[]) ?? []); setKm(typeof d.data === 'number' ? d.data / 1000 : null);
  }

  const line = pts.map((p) => [p.lat, p.lng] as [number, number]);
  const center: [number, number] | null = line[0] ?? (sel?.sign_in_lat ? [sel.sign_in_lat, sel.sign_in_lng!] : null);

  return (
    <>
      <h1>Attendance</h1>
      <RegionTabs value={region} onChange={setRegion} />
      <div className="row">
        <label>From<input type="date" value={from} onChange={(e) => setFrom(e.target.value)} /></label>
        <label>To<input type="date" value={to} onChange={(e) => setTo(e.target.value)} /></label>
        <button onClick={() => downloadCsv(`attendance_${from}_${to}.csv`, rows.map((r) => ({
          date: r.work_date, employee: r.full_name, office: r.office_name, status: r.status,
          sign_in: r.sign_in_at, sign_in_lat: r.sign_in_lat, sign_in_lng: r.sign_in_lng,
          sign_out: r.sign_out_at, sign_out_lat: r.sign_out_lat, sign_out_lng: r.sign_out_lng,
          worked_minutes: r.worked_minutes, late_minutes: r.late_minutes })))}>Export CSV</button>
      </div>
      {sel && (
        <div className="card">
          <b>{sel.full_name} · {sel.work_date}</b> — route points: {pts.length}{km != null && ` · ~${km.toFixed(2)} km travelled`}
          <button className="ghost" style={{ marginLeft: 12 }} onClick={() => setSel(null)}>Close</button>
          {center ? (
            <RouteMap key={sel.id} line={line.length ? line : [center]} times={pts.map((p) => p.recorded_at)} />
          ) : <p>No location data.</p>}
        </div>
      )}
      <table>
        <thead><tr><th>Date</th><th>Employee</th><th>Status</th><th>Sign in</th><th>Sign out</th><th>Worked</th><th>Late</th><th>Dist. at in/out</th><th /></tr></thead>
        <tbody>{rows.map((r) => (
          <tr key={r.id}>
            <td>{r.work_date}</td><td>{r.full_name}</td><td><span className={`tag ${r.status}`} title={r.status_reason ?? ''}>{r.status}</span>{r.marked_by && ' ✎'}</td>
            <td>{fmtDT(r.sign_in_at)}</td><td>{fmtDT(r.sign_out_at)}</td><td>{fmtMins(r.worked_minutes)}</td>
            <td>{r.late_minutes ? `${r.late_minutes}m` : '—'}</td>
            <td>{r.sign_in_distance_m != null ? `${Math.round(r.sign_in_distance_m)}m` : '—'} / {r.sign_out_distance_m != null ? `${Math.round(r.sign_out_distance_m)}m` : '—'}</td>
            <td><button className="ghost" onClick={() => showRoute(r)}>Map / route</button></td>
          </tr>))}
        </tbody>
      </table>
    </>
  );
}
