import { useCallback, useEffect, useState } from 'react';
import { supabase, type Req } from '../supabase';
import { RegionTabs, useDirectory, type Region } from '../region';

const TYPE = { leave: 'Leave', half_day: 'Half day', correction: 'Correction (mark present)' } as const;

export default function Requests() {
  const dir = useDirectory();
  const [region, setRegion] = useState<Region>('ALL');
  const [view, setView] = useState<'pending' | 'all'>('pending');
  const [rows, setRows] = useState<Req[]>([]);
  const [notes, setNotes] = useState<Record<string, string>>({});
  const [msg, setMsg] = useState('');

  const load = useCallback(async () => {
    let q = supabase.from('attendance_requests').select('*, profiles(full_name, office_id)').order('created_at', { ascending: false }).limit(300);
    if (view === 'pending') q = q.eq('status', 'pending');
    const { data } = await q; setRows((data as Req[]) ?? []);
  }, [view]);
  useEffect(() => { load(); }, [load]);

  async function decide(id: string, approve: boolean) {
    const { error } = await supabase.rpc('decide_request', { p_id: id, p_approve: approve, p_note: notes[id] || null });
    setMsg(error ? error.message : approve ? 'Approved and applied to attendance.' : 'Rejected.'); load();
  }

  const shown = rows.filter((r) => dir.match(region, dir.countryOfOffice(r.profiles?.office_id)));
  return (
    <>
      <h1>Leave & correction requests</h1>
      <RegionTabs value={region} onChange={setRegion} />
      <div className="tabs">
        <button className={view === 'pending' ? 'tab on' : 'tab'} onClick={() => setView('pending')}>Pending</button>
        <button className={view === 'all' ? 'tab on' : 'tab'} onClick={() => setView('all')}>History</button>
      </div>
      {msg && <p>{msg}</p>}
      {shown.length === 0 ? <div className="card">Nothing here.</div> : (
        <table>
          <thead><tr><th>Employee</th><th>Date</th><th>Type</th><th>Reason</th><th>Status</th><th>Decision</th></tr></thead>
          <tbody>{shown.map((r) => (
            <tr key={r.id}>
              <td>{r.profiles?.full_name}</td><td>{r.work_date}</td><td>{TYPE[r.type]}</td><td style={{ maxWidth: 320 }}>{r.reason}</td>
              <td><span className={`tag ${r.status === 'approved' ? 'present' : r.status === 'rejected' ? 'absent' : 'half_day'}`}>{r.status}</span></td>
              <td>{r.status === 'pending' ? (
                <div style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
                  <input placeholder="Note (optional)" value={notes[r.id] ?? ''} onChange={(e) => setNotes({ ...notes, [r.id]: e.target.value })} />
                  <button onClick={() => decide(r.id, true)}>Approve</button>
                  <button className="danger" onClick={() => decide(r.id, false)}>Reject</button>
                </div>) : (r.admin_note ?? '—')}</td>
            </tr>))}</tbody>
        </table>)}
    </>
  );
}
