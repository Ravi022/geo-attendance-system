import { createClient } from '@supabase/supabase-js';
export const supabase = createClient(
  import.meta.env.VITE_SUPABASE_URL ?? 'http://localhost',
  import.meta.env.VITE_SUPABASE_ANON_KEY ?? 'missing',
);
export const fmtMins = (m: number | null | undefined) =>
  m == null ? '—' : `${Math.floor(m / 60)}h ${String(m % 60).padStart(2, '0')}m`;
export const fmtDT = (iso: string | null) => (iso ? new Date(iso).toLocaleString([], { dateStyle: 'short', timeStyle: 'short' }) : '—');
export const today = () => new Date().toISOString().slice(0, 10);
/** Today's date (YYYY-MM-DD) in a given timezone, e.g. the office's. UK and India can be on different dates. */
export const todayIn = (tz: string) => new Date().toLocaleDateString('en-CA', { timeZone: tz });
export const TZ = { UK: 'Europe/London', IN: 'Asia/Kolkata' } as const;
export function downloadCsv(name: string, rows: Record<string, unknown>[]) {
  if (!rows.length) return;
  const cols = Object.keys(rows[0]);
  const esc = (v: unknown) => `"${String(v ?? '').replace(/"/g, '""')}"`;
  const csv = [cols.join(','), ...rows.map((r) => cols.map((c) => esc(r[c])).join(','))].join('\n');
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([csv], { type: 'text/csv' }));
  a.download = name; a.click();
}
export type Office = {
  id: string; name: string; country: 'UK' | 'IN'; timezone: string; lat: number; lng: number; radius_m: number;
  max_accuracy_m: number; work_start: string; required_minutes: number; min_present_percent: number; require_geofence_signout: boolean;
  track_route: boolean; track_interval_s: number;
};
export type Profile = { id: string; full_name: string | null; role: 'admin' | 'employee'; office_id: string | null; active: boolean;
  allow_multiple_sessions: boolean; allow_leave: boolean; allow_correction: boolean;
  allow_monthly_view: boolean; allow_route_view: boolean; created_at: string };
export type Row = {
  id: string; user_id: string; full_name: string; office_id: string | null; office_name: string | null; work_date: string; status: string;
  sign_in_at: string | null; sign_in_lat: number | null; sign_in_lng: number | null; sign_in_distance_m: number | null;
  sign_out_at: string | null; sign_out_lat: number | null; sign_out_lng: number | null; sign_out_distance_m: number | null;
  session_count?: number; status_reason?: string | null; worked_minutes: number | null; late_minutes: number | null; required_minutes: number | null; marked_by: string | null; note: string | null;
};
export type Req = {
  id: string; user_id: string; work_date: string; type: 'leave' | 'half_day' | 'correction'; reason: string;
  status: 'pending' | 'approved' | 'rejected'; admin_note: string | null; created_at: string;
  profiles?: { full_name: string | null; office_id: string | null } | null;
};
