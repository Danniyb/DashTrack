import { api, ApiError } from './api';
import { dbp } from './offline';

/**
 * Shift GPS tracking. Fixes are stored in IndexedDB first and uploaded in batches, so a patchy
 * connection never loses the trail. Browsers only deliver positions while the page is open.
 */
const INTERVAL_MS = 30_000;
let watchId: number | null = null;
let lastAt = 0;
let flushTimer: number | null = null;

export function startWatching(shiftId: number, onError: (msg: string) => void) {
  if (watchId !== null) return;
  if (!('geolocation' in navigator)) return onError('This device does not support location tracking.');
  watchId = navigator.geolocation.watchPosition(
    async (pos) => {
      if (pos.timestamp - lastAt < INTERVAL_MS) return; // one point per interval
      lastAt = pos.timestamp;
      await (await dbp).add('points', {
        shiftId,
        lat: pos.coords.latitude,
        lng: pos.coords.longitude,
        accuracy: pos.coords.accuracy,
        recordedAt: new Date(pos.timestamp).toISOString(),
      });
      void flushPoints();
    },
    (err) => onError(err.code === err.PERMISSION_DENIED ? 'Location permission denied. Allow location for this site, then start the shift again.' : 'Could not get a location fix yet.'),
    { enableHighAccuracy: true, maximumAge: 10_000, timeout: 30_000 },
  );
  flushTimer = window.setInterval(() => void flushPoints(), INTERVAL_MS);
}

export function stopWatching() {
  if (watchId !== null) navigator.geolocation.clearWatch(watchId);
  if (flushTimer !== null) clearInterval(flushTimer);
  watchId = flushTimer = null;
  lastAt = 0;
}

export const pendingPoints = async () => (await dbp).count('points');

let flushing = false;
export async function flushPoints() {
  if (flushing) return;
  flushing = true;
  try {
    const db = await dbp;
    const [vals, keys] = [await db.getAll('points'), await db.getAllKeys('points')];
    const byShift = new Map<number, { keys: IDBValidKey[]; points: any[] }>();
    vals.forEach((v, i) => {
      const g = byShift.get(v.shiftId) ?? { keys: [], points: [] };
      g.keys.push(keys[i]);
      g.points.push({ lat: v.lat, lng: v.lng, accuracy: v.accuracy, recordedAt: v.recordedAt });
      byShift.set(v.shiftId, g);
    });
    for (const [shiftId, g] of byShift) {
      try {
        await api(`/shifts/${shiftId}/points`, { method: 'POST', body: { points: g.points.slice(0, 500) } });
        const tx = db.transaction('points', 'readwrite');
        await Promise.all([...g.keys.slice(0, 500).map((k) => tx.store.delete(k)), tx.done]);
      } catch (e) {
        if (e instanceof ApiError && e.status > 0 && e.status !== 401) { // server refused (e.g. unknown shift): drop, don't retry forever
          const tx = db.transaction('points', 'readwrite');
          await Promise.all([...g.keys.map((k) => tx.store.delete(k)), tx.done]);
        } else break; // offline: keep for later
      }
    }
  } finally {
    flushing = false;
  }
}
