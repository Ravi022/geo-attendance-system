import { useEffect, useState } from 'react';
import { RegionTabs, useDirectory, type Region } from '../region';
import { downloadCsv, fmtMins, supabase, today } from '../supabase';

type S = { user_id: string; full_name: string; days_present: number; days_absent: number; days_half: number;
  total_worked_minutes: number; avg_worked_minutes: number; late_days: number; short_days: number };

export default function Reports() {
  const [from, setFrom] = useState(today().slice(0, 8) + '01'); const [to, setTo] = useState(today());
  const dir = useDirectory();
  const [region, setRegion] = useState<Region>('ALL');
  const [allRows, setRows] = useState<S[]>([]);
  const rows = allRows.filter((r) => dir.match(region, dir.countryOfUser(r.user_id)));
  useEffect(() => { supabase.rpc('employee_summary', { p_from: from, p_to: to }).then(({ data }) => setRows((data as S[]) ?? [])); }, [from, to]);
  return (
    <>
      <h1>Employee analytics</h1>
      <RegionTabs value={region} onChange={setRegion} />
      <div className="row">
        <label>From<input type="date" value={from} onChange={(e) => setFrom(e.target.value)} /></label>
        <label>To<input type="date" value={to} onChange={(e) => setTo(e.target.value)} /></label>
        <button onClick={() => downloadCsv(`summary_${from}_${to}.csv`, rows)}>Export CSV</button>
      </div>
      <table>
        <thead><tr><th>Employee</th><th>Present</th><th>Absent</th><th>Half</th><th>Total hours</th><th>Avg / day</th><th>Late days</th><th>Short days</th></tr></thead>
        <tbody>{rows.map((r) => (
          <tr key={r.user_id}><td>{r.full_name}</td><td>{r.days_present}</td><td>{r.days_absent}</td><td>{r.days_half}</td>
            <td>{fmtMins(r.total_worked_minutes)}</td><td>{fmtMins(r.avg_worked_minutes)}</td><td>{r.late_days}</td><td>{r.short_days}</td></tr>))}
        </tbody>
      </table>
      <p style={{ color: '#6b7280' }}>Short days = worked less than the office's required duration. Late = signed in after office start time.</p>
    </>
  );
}
