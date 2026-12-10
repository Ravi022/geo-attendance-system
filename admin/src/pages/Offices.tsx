import { useEffect, useState } from 'react';
import { Circle, MapContainer, TileLayer, useMap, useMapEvents } from 'react-leaflet';
import { search, suggest, type Hit } from '../geocode';
import { supabase, type Office } from '../supabase';
import { RegionTabs, type Region } from '../region';

type Reg = 'UK' | 'IN';
const blank = (r: Reg): Omit<Office, 'id'> => r === 'UK'
  ? { name: 'Telford Office', country: 'UK', timezone: 'Europe/London', lat: 52.6766, lng: -2.4469, radius_m: 25, max_accuracy_m: 30,
      work_start: '09:00', required_minutes: 480, min_present_percent: 50, require_geofence_signout: true, track_route: false, track_interval_s: 60 }
  : { name: 'India Office', country: 'IN', timezone: 'Asia/Kolkata', lat: 28.6139, lng: 77.209, radius_m: 25, max_accuracy_m: 30,
      work_start: '09:30', required_minutes: 540, min_present_percent: 50, require_geofence_signout: true, track_route: true, track_interval_s: 60 };

function Picker({ onPick }: { onPick: (lat: number, lng: number) => void }) {
  useMapEvents({ click: (e) => onPick(e.latlng.lat, e.latlng.lng) });
  return null;
}

function FlyTo({ to }: { to: [number, number, number] | null }) {
  const map = useMap();
  useEffect(() => { if (to) map.setView([to[0], to[1]], 19); }, [to, map]);
  return null;
}

export default function Offices() {
  const [list, setList] = useState<Office[]>([]);
  const [f, setF] = useState<Partial<Office> & Omit<Office, 'id'>>(blank('UK'));
  const [region, setRegion] = useState<Reg>('UK');
  const [msg, setMsg] = useState('');
  const [q, setQ] = useState('');
  const [hits, setHits] = useState<Hit[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [sugg, setSugg] = useState<Hit[]>([]);
  const [showSugg, setShowSugg] = useState(false);
  const [gps, setGps] = useState('');
  const [locating, setLocating] = useState(false);
  const [fly, setFly] = useState<[number, number, number] | null>(null);
  const load = () => supabase.from('offices').select('*').order('name').then(({ data }) => setList((data as Office[]) ?? []));
  useEffect(() => { load(); }, []);
  const set = <K extends keyof Office>(k: K, v: Office[K]) => setF((p) => ({ ...p, [k]: v }));

  // live suggestions while typing (debounced; skips coordinates and Plus Codes)
  useEffect(() => {
    const t = q.trim();
    if (t.length < 3 || /^-?\d+(\.\d+)?\s*[, ]\s*-?\d/.test(t) || /[23456789CFGHJMPQRVWX]{2,8}\+/i.test(t)) { setSugg([]); return; }
    const ctl = new AbortController();
    const id = setTimeout(() => { suggest(t, f.lat, f.lng, ctl.signal).then(setSugg).catch(() => {}); }, 350);
    return () => { clearTimeout(id); ctl.abort(); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [q]);

  async function runSearch() {
    setShowSugg(false);
    setBusy(true); setHits(null);
    try { setHits(await search(q, f.lat, f.lng)); } catch { setHits([]); }
    setBusy(false);
  }
  function pick(h: Hit) {
    setF((p) => ({ ...p, lat: +h.lat.toFixed(6), lng: +h.lng.toFixed(6) }));
    setFly([h.lat, h.lng, Date.now()]); setHits(null); setShowSugg(false); setSugg([]);
  }

  // Stand at the office entrance on a phone and take the best GPS fix over ~15 s.
  function useMyLocation() {
    if (!navigator.geolocation) return setGps('This browser has no location support.');
    setLocating(true); setGps('Getting a GPS fix… stay still, outdoors if you can.');
    let best: GeolocationPosition | null = null;
    const finish = (id: number, timer: number) => {
      navigator.geolocation.clearWatch(id); clearTimeout(timer); setLocating(false);
      if (!best) return setGps('Could not get a location. Allow location access and retry.');
      const { latitude: la, longitude: ln, accuracy: ac } = best.coords;
      setF((p) => ({ ...p, lat: +la.toFixed(6), lng: +ln.toFixed(6) }));
      setFly([la, ln, Date.now()]);
      setGps(ac <= 15 ? `Pin set from your location (accuracy ±${Math.round(ac)} m).`
        : `Pin set, but accuracy is only ±${Math.round(ac)} m. On a laptop this is usually Wi-Fi guesswork; use a phone outdoors, or click the map to adjust.`);
    };
    let id = 0; let timer = 0;
    id = navigator.geolocation.watchPosition((pos) => {
      if (!best || pos.coords.accuracy < best.coords.accuracy) best = pos;
      setGps(`Getting a GPS fix… currently ±${Math.round(best.coords.accuracy)} m`);
      if (best.coords.accuracy <= 5) finish(id, timer);
    }, (err) => { navigator.geolocation.clearWatch(id); clearTimeout(timer); setLocating(false); setGps(`Location error: ${err.message}`); },
    { enableHighAccuracy: true, maximumAge: 0, timeout: 20000 });
    timer = window.setTimeout(() => finish(id, timer), 15000);
  }

  async function save() {
    const { id, ...body } = f as Office;
    body.country = region;                       // region is fixed by the tab you are on
    if (region === 'UK') body.track_route = false; // the UK never records routes
    const { error } = id ? await supabase.from('offices').update(body).eq('id', id) : await supabase.from('offices').insert(body);
    setMsg(error ? error.message : 'Saved'); if (!error) { setF(blank(region)); load(); }
  }

  return (
    <>
      <h1>Office settings</h1>
      <RegionTabs all={false} value={region} onChange={(r: Region) => { const x = r as Reg; setRegion(x); setF(blank(x)); setMsg(''); setHits(null); setQ(''); }} />
      {region === 'UK'
        ? <div className="note"><b>UK rules:</b> staff tap sign-in and sign-out inside the geofence. Time, date and location are recorded for both. No route tracking.</div>
        : <div className="note in"><b>India rules:</b> same geofence sign-in/out, plus the phone records the staff member's route between sign-in and sign-out (visible to admins on the Attendance page).</div>}
      <div className="card">
        <b>{f.id ? 'Edit office' : 'New office'}</b> — search for the address, then click the map to place the pin exactly.
        <div className="row" style={{ marginTop: 10 }}>
          <label style={{ flex: 1, minWidth: 280, position: 'relative' }}>Search address, postcode, Plus Code or "lat, lng"
            <input value={q} placeholder="Start typing, e.g. Halesfield 15, or paste a Plus Code like JHQC+5V Telford" autoComplete="off"
              onChange={(e) => { setQ(e.target.value); setShowSugg(true); }} onFocus={() => setShowSugg(true)}
              onBlur={() => setTimeout(() => setShowSugg(false), 150)}
              onKeyDown={(e) => e.key === 'Enter' && runSearch()} />
            {showSugg && sugg.length > 0 && (
              <ul className="sugg">{sugg.map((h, i) => (
                <li key={i} onMouseDown={() => { setQ(h.label); pick(h); }}>📍 {h.label}</li>))}</ul>)}</label>
          <button disabled={busy || !q.trim()} onClick={runSearch}>{busy ? 'Searching…' : 'Search'}</button>
          <button className="ghost" disabled={locating} onClick={useMyLocation}>{locating ? 'Locating…' : '📍 Use my current location'}</button>
        </div>
        {gps && <p style={{ margin: '0 0 8px', color: '#374151' }}>{gps}</p>}
        {hits && (hits.length === 0
          ? <p className="err">No match found. Try the postcode, a Plus Code, or paste "lat, lng" from Google Maps.</p>
          : <table style={{ marginBottom: 8 }}><tbody>{hits.map((h, i) => (
              <tr key={i}><td>{h.label}<br /><small style={{ color: '#6b7280' }}>{h.source} · {h.lat.toFixed(5)}, {h.lng.toFixed(5)}</small></td>
                <td style={{ width: 120 }}><button className="ghost" onClick={() => pick(h)}>Use this spot</button></td></tr>))}</tbody></table>)}
        <div className="map"><MapContainer key={f.id ?? 'new'} center={[f.lat, f.lng]} zoom={18} style={{ height: '100%' }}>
          <TileLayer attribution="© OpenStreetMap" url="https://tile.openstreetmap.org/{z}/{x}/{y}.png" />
          <FlyTo to={fly} />
          <Picker onPick={(la, ln) => setF((p) => ({ ...p, lat: +la.toFixed(6), lng: +ln.toFixed(6) }))} />
          <Circle center={[f.lat, f.lng]} radius={f.radius_m} />
        </MapContainer></div>
        <div className="row">
          <label>Name<input value={f.name} onChange={(e) => set('name', e.target.value)} /></label>
          <label>Latitude<input type="number" step="0.000001" value={f.lat} onChange={(e) => set('lat', +e.target.value)} /></label>
          <label>Longitude<input type="number" step="0.000001" value={f.lng} onChange={(e) => set('lng', +e.target.value)} /></label>
          <label>Radius (m) — 25 = 50 m diameter<input type="number" value={f.radius_m} onChange={(e) => set('radius_m', +e.target.value)} /></label>
          <label>Max GPS error (m)<input type="number" value={f.max_accuracy_m} onChange={(e) => set('max_accuracy_m', +e.target.value)} /></label>
        </div>
        <div className="row">
          <label>Office start<input type="time" value={f.work_start.slice(0, 5)} onChange={(e) => set('work_start', e.target.value)} /></label>
          <label>Office hours (minutes)<input type="number" value={f.required_minutes} onChange={(e) => set('required_minutes', +e.target.value)} /></label>
          <label title="Worked less than this share of the office hours = absent, at least this much = present">Present if worked at least (% of office hours)
            <input type="number" min={0} max={100} value={f.min_present_percent} onChange={(e) => set('min_present_percent', Math.min(100, Math.max(0, +e.target.value)))} /></label>
          <label>Timezone<input value={f.timezone} onChange={(e) => set('timezone', e.target.value)} /></label>
          <label>Must be on site to sign out<select value={String(f.require_geofence_signout)} onChange={(e) => set('require_geofence_signout', e.target.value === 'true')}><option value="true">Yes</option><option value="false">No</option></select></label>
          {region === 'IN' && <>
            <label>Track route between sign-in and sign-out<select value={String(f.track_route)} onChange={(e) => set('track_route', e.target.value === 'true')}><option value="true">Yes</option><option value="false">No</option></select></label>
            <label>Record a point every (seconds)<input type="number" min={15} value={f.track_interval_s} onChange={(e) => set('track_interval_s', +e.target.value)} /></label>
          </>}
        </div>
        <button onClick={save}>{f.id ? 'Update' : 'Create'}</button>
        {f.id && <button className="ghost" style={{ marginLeft: 8 }} onClick={() => setF(blank(region))}>Cancel</button>}
        {msg && <span style={{ marginLeft: 12 }}>{msg}</span>}
      </div>
      <table>
        <thead><tr><th>Name</th><th>Radius</th><th>Hours</th>{region === 'IN' && <th>Route tracking</th>}<th /></tr></thead>
        <tbody>{list.filter((o) => o.country === region).map((o) => (
          <tr key={o.id}><td>{o.name}</td><td>{o.radius_m} m</td><td>{o.work_start.slice(0, 5)} · {o.required_minutes / 60} h</td>
            {region === 'IN' && <td>{o.track_route ? `Every ${o.track_interval_s}s` : 'Off'}</td>}<td><button className="ghost" onClick={() => setF(o)}>Edit</button></td></tr>))}
        </tbody>
      </table>
    </>
  );
}
