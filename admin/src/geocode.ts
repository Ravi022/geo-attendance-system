// Free geocoding: no API keys, no cost.
//  - "lat, lng" pasted directly
//  - Google Plus Codes (e.g. "JHQC+5V Telford") decoded locally
//  - UK postcodes via postcodes.io
//  - addresses via OpenStreetMap Nominatim (max 1 request/second, user-triggered only)
export type Hit = { label: string; lat: number; lng: number; source: string };

const ALPHA = '23456789CFGHJMPQRVWX';
const PAIR_RES = [20, 1, 0.05, 0.0025, 0.000125];
const PLUS_RE = /\b([23456789CFGHJMPQRVWX]{2,8}\+[23456789CFGHJMPQRVWX]{2,3})/i;
const UK_POSTCODE_RE = /\b([A-Z]{1,2}\d[A-Z\d]?\s*\d[A-Z]{2})\b/i;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

function decodeFull(code: string) {
  const c = code.toUpperCase().replace('+', '');
  let lat = -90, lng = -180;
  const pairs = Math.min(5, Math.floor(Math.min(c.length, 10) / 2));
  for (let i = 0; i < pairs; i++) {
    lat += ALPHA.indexOf(c[2 * i]) * PAIR_RES[i];
    lng += ALPHA.indexOf(c[2 * i + 1]) * PAIR_RES[i];
  }
  let h = PAIR_RES[pairs - 1], w = h;
  if (c.length > 10) { // 11th digit: 5x4 grid refinement
    const g = ALPHA.indexOf(c[10]);
    h = PAIR_RES[4] / 5; w = PAIR_RES[4] / 4;
    lat += Math.floor(g / 4) * h; lng += (g % 4) * w;
  }
  return { lat: lat + h / 2, lng: lng + w / 2 };
}

function prefixFor(refLat: number, refLng: number, len: number) {
  let lat = Math.min(refLat + 90, 179.9999999), lng = (refLng + 180) % 360, out = '';
  for (let i = 0; i < len / 2; i++) {
    const a = Math.floor(lat / PAIR_RES[i]), b = Math.floor(lng / PAIR_RES[i]);
    out += ALPHA[a] + ALPHA[b]; lat -= a * PAIR_RES[i]; lng -= b * PAIR_RES[i];
  }
  return out;
}

export function decodePlusCode(code: string, refLat: number, refLng: number) {
  const idx = code.indexOf('+');
  if (idx >= 8) return decodeFull(code);
  const prefixLen = 8 - idx;
  const area = Math.pow(20, 2 - prefixLen / 2);
  const full = prefixFor(refLat, refLng, prefixLen) + code.toUpperCase();
  const p = decodeFull(full);
  const half = area / 2;
  if (refLat - p.lat > half && p.lat + area < 90) p.lat += area;
  else if (refLat - p.lat < -half && p.lat - area >= -90) p.lat -= area;
  if (refLng - p.lng > half) p.lng += area; else if (refLng - p.lng < -half) p.lng -= area;
  return p;
}

async function nominatim(q: string): Promise<Hit[]> {
  const r = await fetch(`https://nominatim.openstreetmap.org/search?format=jsonv2&limit=5&q=${encodeURIComponent(q)}`);
  if (!r.ok) return [];
  const j = (await r.json()) as { display_name: string; lat: string; lon: string }[];
  return j.map((x) => ({ label: x.display_name, lat: +x.lat, lng: +x.lon, source: 'OpenStreetMap' }));
}

export async function search(input: string, mapLat: number, mapLng: number): Promise<Hit[]> {
  const text = input.trim();
  if (!text) return [];
  const hits: Hit[] = [];

  const ll = text.match(/^(-?\d{1,2}(?:\.\d+)?)\s*[, ]\s*(-?\d{1,3}(?:\.\d+)?)$/);
  if (ll) return [{ label: `Coordinates ${ll[1]}, ${ll[2]}`, lat: +ll[1], lng: +ll[2], source: 'Typed' }];

  const plus = text.match(PLUS_RE);
  let rest = text;
  if (plus) {
    // anything outside the code (e.g. "Telford, United Kingdom") tells us where a short code belongs
    rest = text.replace(plus[1], ' ').replace(/\s*,\s*,/g, ',').trim();
    let refLat = mapLat, refLng = mapLng;
    if (plus[1].indexOf('+') < 8) {
      const locality = text.slice(text.indexOf(plus[1]) + plus[1].length).split(',')[0].trim();
      if (locality) {
        const g = await nominatim(locality + ', ' + (text.split(',').pop() ?? ''));
        if (g[0]) { refLat = g[0].lat; refLng = g[0].lng; }
        await sleep(1100);
      }
    }
    const p = decodePlusCode(plus[1], refLat, refLng);
    hits.push({ label: `Plus Code ${plus[1].toUpperCase()}`, lat: +p.lat.toFixed(6), lng: +p.lng.toFixed(6), source: 'Plus Code' });
  }

  const pc = text.match(UK_POSTCODE_RE);
  if (pc) {
    try {
      const r = await fetch(`https://api.postcodes.io/postcodes/${encodeURIComponent(pc[1].replace(/\s/g, ''))}`);
      if (r.ok) {
        const j = await r.json();
        hits.push({ label: `Postcode ${j.result.postcode} (${j.result.admin_district})`, lat: j.result.latitude, lng: j.result.longitude, source: 'postcodes.io' });
      }
    } catch { /* ignore */ }
  }

  const addr = rest.replace(/^[\s,]+|[\s,]+$/g, '');
  if (addr && !(plus && addr.length < 4)) {
    if (plus) await sleep(1100);
    hits.push(...(await nominatim(addr)));
    if (!hits.length || hits.every((h) => h.source !== 'OpenStreetMap')) {
      // street addresses often fail with a house number; retry without the leading number/word before the first comma
      const simpler = addr.split(',').slice(1).join(',').trim();
      if (simpler) { await sleep(1100); hits.push(...(await nominatim(simpler))); }
    }
  }
  return hits;
}

// Search-as-you-type suggestions. Photon (komoot) is OSM-based, free, no key, and allows autocomplete
// (unlike the public Nominatim server). Results are biased toward the current map position.
export async function suggest(q: string, lat: number, lng: number, signal?: AbortSignal): Promise<Hit[]> {
  const url = `https://photon.komoot.io/api/?q=${encodeURIComponent(q)}&limit=6&lat=${lat}&lon=${lng}&lang=en`;
  const r = await fetch(url, { signal });
  if (!r.ok) return [];
  const j = (await r.json()) as { features: { geometry: { coordinates: [number, number] };
    properties: Record<string, string | undefined> }[] };
  const seen = new Set<string>();
  const out: Hit[] = [];
  for (const f of j.features ?? []) {
    const p = f.properties;
    const street = [p.street, p.housenumber].filter(Boolean).join(' ');
    const parts = [p.name, street && street !== p.name ? street : '', p.district, p.postcode, p.city && p.city !== p.name ? p.city : '', p.county, p.country]
      .filter((x, i, a) => x && a.indexOf(x) === i);
    const label = parts.join(', ');
    if (!label || seen.has(label)) continue;
    seen.add(label);
    out.push({ label, lat: f.geometry.coordinates[1], lng: f.geometry.coordinates[0], source: 'Suggestion' });
  }
  return out;
}
