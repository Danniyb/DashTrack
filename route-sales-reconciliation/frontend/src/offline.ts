import { openDB } from 'idb';
import { useEffect, useState } from 'react';
import { api, ApiError } from './api';

/**
 * Offline-first outbox (FR-14, FR-46, NFR-06, NFR-13). Sales, expenses and customer feedback are written
 * to IndexedDB with a UUID generated on the device, then sent to the server whenever possible. The server
 * ignores repeats of the same id, so retrying (after a reload, a lost connection or "Sync now") can never
 * create duplicates. The outbox survives reloads and works while the app is opened offline.
 */
export type OutboxKind = 'sale' | 'expense' | 'feedback';
export type OutboxItem = {
  id: string; kind: OutboxKind; payload: any; createdAt: number; userId?: number;
  error?: string; conflict?: boolean; attempts?: number; lastTriedAt?: number;
};

const ENDPOINT: Record<OutboxKind, string> = { sale: '/sales', expense: '/expenses', feedback: '/feedback' };

export const dbp = openDB('route-sales', 1, {
  upgrade(db) {
    db.createObjectStore('outbox', { keyPath: 'id' });
    db.createObjectStore('points', { autoIncrement: true });
  },
});
const listeners = new Set<() => void>();
const notify = () => listeners.forEach((f) => f());

export const uuid = (): string =>
  crypto.randomUUID?.() ??
  'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0;
    return (c === 'x' ? r : (r & 0x3) | 0x8).toString(16);
  });

const currentUserId = () => {
  try { return JSON.parse(localStorage.getItem('user') ?? 'null')?.id as number | undefined; } catch { return undefined; }
};

export async function enqueue(kind: OutboxKind, payload: any) {
  await (await dbp).put('outbox', { id: payload.id, kind, payload, createdAt: Date.now(), userId: currentUserId(), attempts: 0 } satisfies OutboxItem);
  notify();
  void flush();
}

/** Entries of the signed-in user only (a shared phone never shows another person's entries). */
export const pending = async () => {
  const me = currentUserId();
  return ((await (await dbp).getAll('outbox')) as OutboxItem[]).filter((i) => i.userId === undefined || i.userId === me).sort((a, b) => a.createdAt - b.createdAt);
};

export async function discard(id: string) {
  await (await dbp).delete('outbox', id);
  notify();
}

/** Send a rejected entry again (for example after the agent fixed the trip, or a price was added). */
export async function retry(id: string) {
  const db = await dbp;
  const it = (await db.get('outbox', id)) as OutboxItem | undefined;
  if (!it) return;
  await db.put('outbox', { ...it, error: undefined, conflict: undefined });
  notify();
  await flush();
}

let flushing = false;
let lastSyncAt: number | null = null;
export const getLastSync = () => lastSyncAt;

export async function flush() {
  if (flushing) return;
  flushing = true;
  notify();
  try {
    const db = await dbp;
    const me = currentUserId();
    const items = ((await db.getAll('outbox')) as OutboxItem[]).filter((i) => i.userId === undefined || i.userId === me).sort((a, b) => a.createdAt - b.createdAt);
    for (const it of items) {
      if (it.error) continue; // rejected by the server: waits for the user to retry or remove it
      try {
        await api(ENDPOINT[it.kind], { method: 'POST', body: it.payload });
        await db.delete('outbox', it.id);
        lastSyncAt = Date.now();
      } catch (e) {
        if (e instanceof ApiError && e.status >= 400 && e.status < 500 && e.status !== 401 && e.status !== 429) {
          // The server refused this entry (for example 409: the trip was already reconciled). Keep it visible.
          await db.put('outbox', { ...it, error: e.message, conflict: e.status === 409, attempts: (it.attempts ?? 0) + 1, lastTriedAt: Date.now() });
        } else {
          // Offline, signed out, rate-limited or a server error: keep it and try again later.
          await db.put('outbox', { ...it, attempts: (it.attempts ?? 0) + 1, lastTriedAt: Date.now() });
          break;
        }
      }
    }
  } finally {
    flushing = false;
    notify();
  }
}

export function startAutoSync() {
  window.addEventListener('online', () => void flush());
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') void flush(); });
  setInterval(() => void flush(), 20000);
  void flush();
}

export function usePending() {
  const [items, setItems] = useState<OutboxItem[]>([]);
  useEffect(() => {
    const load = () => void pending().then(setItems);
    load();
    listeners.add(load);
    return () => void listeners.delete(load);
  }, []);
  return items;
}

export function useSyncing() {
  const [s, setS] = useState(flushing);
  useEffect(() => {
    const f = () => setS(flushing);
    listeners.add(f);
    return () => void listeners.delete(f);
  }, []);
  return s;
}
