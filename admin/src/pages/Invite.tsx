import { useEffect, useState } from 'react';
import { downloadCsv, supabase, type Office } from '../supabase';

type Res = { email: string; ok: boolean; password?: string; error?: string };

export default function Invite() {
  const [offices, setOffices] = useState<Office[]>([]);
  const [officeId, setOfficeId] = useState('');
  const [text, setText] = useState('');
  const [res, setRes] = useState<Res[]>([]);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');

  useEffect(() => { supabase.from('offices').select('*').order('name').then(({ data }) => {
    const o = (data as Office[]) ?? []; setOffices(o); if (o[0]) setOfficeId(o[0].id); }); }, []);

  async function run() {
    setErr(''); setRes([]);
    const users = text.split('\n').map((l) => l.trim()).filter(Boolean).map((l) => {
      const [name, email, officeName] = l.split(',').map((s) => s.trim());
      const match = officeName ? offices.find((o) => o.name.toLowerCase() === officeName.toLowerCase()) : undefined;
      return { full_name: name, email, office_id: match?.id ?? officeId };
    });
    if (!users.length) return setErr('Paste at least one line.');
    setBusy(true);
    const { data, error } = await supabase.functions.invoke('bulk-invite', { body: { users } });
    setBusy(false);
    if (error) return setErr(error.message);
    setRes(data.results);
  }

  return (
    <>
      <h1>Add employees</h1>
      <div className="card">
        <p>One employee per line: <code>Full name, email, office name (optional)</code></p>
        <textarea rows={8} style={{ width: '100%', boxSizing: 'border-box' }} value={text} onChange={(e) => setText(e.target.value)}
          placeholder={'Asha Patel, asha@company.com, Telford Office\nTom Reed, tom@company.com'} />
        <div className="row" style={{ marginTop: 10 }}>
          <label>Default office (when a line has none)
            <select value={officeId} onChange={(e) => setOfficeId(e.target.value)}>
              {offices.map((o) => <option key={o.id} value={o.id}>{o.name} ({o.country})</option>)}</select></label>
          <button disabled={busy} onClick={run}>{busy ? 'Creating…' : 'Create accounts'}</button>
        </div>
        {err && <p className="err">{err}</p>}
      </div>
      {res.length > 0 && (
        <>
          <p>{res.filter((r) => r.ok).length} created, {res.filter((r) => !r.ok).length} failed.
            <b> Download now: temporary passwords are shown only once.</b>{' '}
            <button onClick={() => downloadCsv('new_employees.csv', res.map((r) => ({ email: r.email, temp_password: r.password ?? '', status: r.ok ? 'created' : r.error })))}>Download CSV</button></p>
          <table><thead><tr><th>Email</th><th>Result</th><th>Temporary password</th></tr></thead>
            <tbody>{res.map((r) => <tr key={r.email}><td>{r.email}</td><td className={r.ok ? '' : 'err'}>{r.ok ? 'Created' : r.error}</td><td><code>{r.password ?? ''}</code></td></tr>)}</tbody></table>
        </>
      )}
    </>
  );
}
