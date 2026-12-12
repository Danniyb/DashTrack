import { useEffect, useState } from 'react';
import { api } from '../api';
import { Card } from '../ui';

type Pt = { lat: number; lng: number; at: string };
const km = (pts: Pt[]) => {
  let d = 0;
  for (let i = 1; i < pts.length; i++) {
    const [a, b] = [pts[i - 1], pts[i]];
    const R = 6371, rad = Math.PI / 180;
    const h = Math.sin(((b.lat - a.lat) * rad) / 2) ** 2 + Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin(((b.lng - a.lng) * rad) / 2) ** 2;
    d += 2 * R * Math.asin(Math.sqrt(h));
  }
  return d;
};
const hm = (iso: string) => new Date(iso).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });

/** Dependency-free route trail (works offline, no map tiles): points scaled into an SVG, plus an OpenStreetMap link. */
function Trail({ pts }: { pts: Pt[] }) {
  const W = 600, H = 260, pad = 18;
  const minLat = Math.min(...pts.map((p) => p.lat)), maxLat = Math.max(...pts.map((p) => p.lat));
  const minLng = Math.min(...pts.map((p) => p.lng)), maxLng = Math.max(...pts.map((p) => p.lng));
  const cos = Math.cos(((minLat + maxLat) / 2) * (Math.PI / 180));
  const spanX = Math.max((maxLng - minLng) * cos, 1e-5), spanY = Math.max(maxLat - minLat, 1e-5);
  const k = Math.min((W - 2 * pad) / spanX, (H - 2 * pad) / spanY);
  const xy = (p: Pt) => [pad + ((p.lng - minLng) * cos) * k, H - pad - (p.lat - minLat) * k] as const;
  const line = pts.map((p) => xy(p).join(',')).join(' ');
  const [sx, sy] = xy(pts[0]), [ex, ey] = xy(pts[pts.length - 1]);
  return (
    <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label="Route trail" style={{ width: '100%', background: 'var(--bg)', borderRadius: 8, border: '1px solid var(--line)' }}>
      <polyline points={line} fill="none" stroke="var(--amber)" strokeWidth={3} strokeLinejoin="round" strokeLinecap="round" />
      <circle cx={sx} cy={sy} r={7} fill="var(--ok)" /><circle cx={ex} cy={ey} r={7} fill="var(--bad)" />
    </svg>
  );
}

export default function RouteTrail({ tripId }: { tripId: string }) {
  const [shifts, setShifts] = useState<any[] | null>(null);
  useEffect(() => { api(`/shifts/route?tripId=${tripId}`).then((r) => setShifts(r.shifts)).catch(() => setShifts([])); }, [tripId]);
  if (shifts === null) return null;
  return (
    <Card title="Route trail">
      {shifts.length === 0 && <p className="muted">The cashier did not start location tracking for this trip.</p>}
      {shifts.map((s) => {
        const pts: Pt[] = s.points.map((p: any) => ({ lat: Number(p.lat), lng: Number(p.lng), at: p.at }));
        const last = pts[pts.length - 1];
        return (
          <div key={s.id} className="stack" style={{ marginBottom: 10 }}>
            <p className="muted">{s.cashier} · {hm(s.startedAt)}–{s.endedAt ? hm(s.endedAt) : 'in progress'} · {pts.length} {pts.length === 1 ? 'point' : 'points'} · {km(pts).toFixed(1)} km</p>
            {pts.length === 1 ? (
              <p className="muted">Only one location point so far ({hm(last.at)}). <a href={`https://www.openstreetmap.org/?mlat=${last.lat}&mlon=${last.lng}#map=15/${last.lat}/${last.lng}`} target="_blank" rel="noreferrer">Open it on a map</a></p>
            ) : pts.length > 1 ? (
              <>
                <Trail pts={pts} />
                <p className="muted">Green = start, red = latest position ({hm(last.at)}). <a href={`https://www.openstreetmap.org/?mlat=${last.lat}&mlon=${last.lng}#map=15/${last.lat}/${last.lng}`} target="_blank" rel="noreferrer">Open latest position on a map</a></p>
              </>
            ) : <p className="muted">No location points received yet.</p>}
          </div>
        );
      })}
    </Card>
  );
}
