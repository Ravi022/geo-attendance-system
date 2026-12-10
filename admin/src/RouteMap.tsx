import { useEffect, useRef, useState } from 'react';
import { CircleMarker, LayersControl, MapContainer, Polyline, TileLayer, Tooltip, useMap } from 'react-leaflet';
import L from 'leaflet';

type LL = [number, number];

/** Zoom to the whole route, and re-measure the map when it is resized (fullscreen toggle). */
function Fit({ line, full }: { line: LL[]; full: boolean }) {
  const map = useMap();
  const sig = `${line.length}:${line[0]?.join(',')}:${line[line.length - 1]?.join(',')}`; // refit only when the route itself changes
  useEffect(() => {
    const t = setTimeout(() => {
      map.invalidateSize();
      if (line.length > 1) map.fitBounds(L.latLngBounds(line), { padding: [30, 30], maxZoom: 19 });
    }, 80);
    return () => clearTimeout(t);
  }, [map, full, sig]); // eslint-disable-line react-hooks/exhaustive-deps
  return null;
}

/**
 * Route map: street + satellite layers, fullscreen, zoom up to street level,
 * hover any dot to see its time. All tiles are free (OpenStreetMap, Esri imagery).
 */
function LeafletRoute({ line, times, height = 360 }: { line: LL[]; times?: string[]; height?: number }) {
  const [full, setFull] = useState(false);
  useEffect(() => {
    if (!full) return;
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') setFull(false); };
    window.addEventListener('keydown', esc);
    return () => window.removeEventListener('keydown', esc);
  }, [full]);
  if (!line.length) return <p>No location data.</p>;

  const wrap: React.CSSProperties = full
    ? { position: 'fixed', inset: 0, zIndex: 2000, background: '#fff' }
    : { position: 'relative', height, borderRadius: 12, overflow: 'hidden', margin: '12px 0' };
  const time = (i: number) => (times?.[i] ? new Date(times[i]).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : '');

  return (
    <div style={wrap}>
      <button type="button" onClick={() => setFull(!full)}
        style={{ position: 'absolute', top: 10, right: 10, zIndex: 1000, padding: '8px 12px', borderRadius: 8, border: '1px solid #ccc', background: '#fff', cursor: 'pointer', fontWeight: 600, display: 'inline-flex', alignItems: 'center', gap: 6, color: '#0f172a' }}>
        {full ? <><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18" /></svg> Exit full screen (Esc)</> : <><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5" /></svg> Full screen</>}
      </button>
      <MapContainer center={line[0]} zoom={17} maxZoom={21} scrollWheelZoom style={{ height: '100%', width: '100%' }}>
        <LayersControl position="topleft">
          <LayersControl.BaseLayer name="Street">
            <TileLayer attribution="© OpenStreetMap" url="https://tile.openstreetmap.org/{z}/{x}/{y}.png" maxNativeZoom={19} maxZoom={21} />
          </LayersControl.BaseLayer>
          <LayersControl.BaseLayer checked name="Satellite">
            <TileLayer attribution="Imagery © Esri, Maxar, Earthstar Geographics"
              url="https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}" maxNativeZoom={19} maxZoom={21} />
          </LayersControl.BaseLayer>
        </LayersControl>
        {line.length > 1 && <Polyline positions={line} pathOptions={{ color: '#0f766e', weight: 5 }} />}
        {line.map((p, i) => (
          <CircleMarker key={i} center={p} radius={i === 0 || i === line.length - 1 ? 9 : 4}
            pathOptions={{ color: i === 0 ? '#15803d' : i === line.length - 1 ? '#b4332b' : '#0f766e', fillOpacity: 1 }}>
            <Tooltip>{i === 0 ? 'Start ' : i === line.length - 1 ? 'End ' : ''}{time(i)}</Tooltip>
          </CircleMarker>))}
        <Fit line={line} full={full} />
      </MapContainer>
    </div>
  );
}

// ---------------------------------------------------------------- Google Maps (used when VITE_GOOGLE_MAPS_KEY is set)
const KEY = import.meta.env.VITE_GOOGLE_MAPS_KEY as string | undefined;
let loader: Promise<void> | null = null;
function loadGoogle(key: string) {
  const w = window as any;
  if (w.google?.maps) return Promise.resolve();
  if (!loader) loader = new Promise<void>((res, rej) => {
    const el = document.createElement('script');
    el.src = `https://maps.googleapis.com/maps/api/js?key=${encodeURIComponent(key)}&v=weekly`;
    el.async = true; el.onload = () => res(); el.onerror = () => rej(new Error('Could not load Google Maps'));
    document.head.appendChild(el);
  });
  return loader;
}

function GoogleRoute({ line, times, height = 360 }: { line: LL[]; times?: string[]; height?: number }) {
  const box = useRef<HTMLDivElement>(null);
  const [err, setErr] = useState('');
  useEffect(() => {
    let dead = false;
    (window as any).gm_authFailure = () => setErr('Google rejected the API key (check the key, billing and allowed websites).');
    loadGoogle(KEY!).then(() => {
      if (dead || !box.current || !line.length) return;
      const g = (window as any).google.maps;
      const map = new g.Map(box.current, {
        center: { lat: line[0][0], lng: line[0][1] }, zoom: 18, maxZoom: 21, mapTypeId: 'hybrid',
        fullscreenControl: true, mapTypeControl: true, streetViewControl: true, gestureHandling: 'greedy',
      });
      if (line.length > 1) new g.Polyline({ map, path: line.map(([lat, lng]) => ({ lat, lng })), strokeColor: '#0f766e', strokeOpacity: 0.95, strokeWeight: 5 });
      const bounds = new g.LatLngBounds();
      line.forEach(([lat, lng], i) => {
        bounds.extend({ lat, lng });
        const end = i === 0 || i === line.length - 1;
        const t = times?.[i] ? new Date(times[i]).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : '';
        new g.Marker({
          map, position: { lat, lng }, title: `${i === 0 ? 'Start ' : i === line.length - 1 ? 'End ' : ''}${t}`,
          icon: { path: g.SymbolPath.CIRCLE, scale: end ? 9 : 4, fillColor: i === 0 ? '#15803d' : i === line.length - 1 ? '#b4332b' : '#0f766e', fillOpacity: 1, strokeColor: '#fff', strokeWeight: 1.5 },
        });
      });
      if (line.length > 1) map.fitBounds(bounds, 40);
    }).catch((e) => setErr(e.message));
    return () => { dead = true; };
  }, [line]); // eslint-disable-line react-hooks/exhaustive-deps
  if (err) return <p className="note">{err}</p>;
  return <div ref={box} style={{ height, borderRadius: 12, overflow: 'hidden', margin: '12px 0' }} />;
}

export default function RouteMap(props: { line: LL[]; times?: string[]; height?: number }) {
  if (!props.line.length) return <p>No location data.</p>;
  return KEY ? <GoogleRoute {...props} /> : <LeafletRoute {...props} />;
}
