import { useEffect, useState } from 'react';
import { NavLink, Navigate, Route, Routes } from 'react-router-dom';
import type { Session } from '@supabase/supabase-js';
import { supabase } from './supabase';
import Dashboard from './pages/Dashboard';
import Attendance from './pages/Attendance';
import Reports from './pages/Reports';
import Offices from './pages/Offices';
import Employees from './pages/Employees';
import Invite from './pages/Invite';
import Requests from './pages/Requests';
import Permissions from './pages/Permissions';
import EmployeeCalendar from './pages/EmployeeCalendar';

function Login() {
  const [email, setEmail] = useState(''); const [pw, setPw] = useState(''); const [err, setErr] = useState('');
  return (
    <main style={{ maxWidth: 360 }}>
      <h1>GeoAttend Admin</h1>
      <div className="card" style={{ display: 'grid', gap: 10 }}>
        <input placeholder="Email" value={email} onChange={(e) => setEmail(e.target.value)} />
        <input placeholder="Password" type="password" value={pw} onChange={(e) => setPw(e.target.value)} />
        <button onClick={async () => { const { error } = await supabase.auth.signInWithPassword({ email, password: pw }); if (error) setErr(error.message); }}>Sign in</button>
        {err && <span className="err">{err}</span>}
      </div>
    </main>
  );
}

export default function App() {
  const [session, setSession] = useState<Session | null | undefined>(undefined);
  const [isAdmin, setIsAdmin] = useState<boolean | undefined>(undefined);

  useEffect(() => {
    supabase.auth.getSession().then(({ data }) => setSession(data.session));
    const { data } = supabase.auth.onAuthStateChange((_e, s) => setSession(s));
    return () => data.subscription.unsubscribe();
  }, []);
  useEffect(() => {
    if (!session) { setIsAdmin(undefined); return; }
    supabase.from('profiles').select('role').eq('id', session.user.id).single().then(({ data }) => setIsAdmin(data?.role === 'admin'));
  }, [session]);

  if (session === undefined) return null;
  if (!session) return <Login />;
  if (isAdmin === undefined) return null;
  if (!isAdmin) return <main><h1>Not an admin</h1><p>Ask an existing admin to grant you the admin role.</p><button onClick={() => supabase.auth.signOut()}>Log out</button></main>;

  return (
    <>
      <nav>
        <NavLink to="/">Today</NavLink><NavLink to="/attendance">Attendance</NavLink><NavLink to="/calendar">Calendar</NavLink><NavLink to="/reports">Reports</NavLink>
        <NavLink to="/employees">Employees</NavLink><NavLink to="/invite">Add employees</NavLink><NavLink to="/permissions">Permissions</NavLink><NavLink to="/requests">Requests</NavLink><NavLink to="/offices">Office settings</NavLink>
        <span className="sp" /><button className="ghost" onClick={() => supabase.auth.signOut()}>Log out</button>
      </nav>
      <main>
        <Routes>
          <Route path="/" element={<Dashboard />} />
          <Route path="/attendance" element={<Attendance />} />
          <Route path="/reports" element={<Reports />} />
          <Route path="/employees" element={<Employees />} />
          <Route path="/invite" element={<Invite />} />
          <Route path="/calendar" element={<EmployeeCalendar />} />
          <Route path="/permissions" element={<Permissions />} />
          <Route path="/requests" element={<Requests />} />
          <Route path="/offices" element={<Offices />} />
          <Route path="*" element={<Navigate to="/" />} />
        </Routes>
      </main>
    </>
  );
}
