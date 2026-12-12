import { openDB } from 'idb';
import { useEffect, useState } from 'react';
import { api, ApiError } from './api';

/**
 * Offline-first outbox. Sales/expenses are written to IndexedDB with a locally generated UUID,
 * then pushed to the server whenever possible. The server ignores repeats of the same id,
 * so retrying can never create duplicates.
 */
export type OutboxItem = { id: string; kind: 'sale' | 'expense'; payload: any; error?: string; createdAt: number };

export const dbp = openDB('dashtrack', 2, {
  upgrade(db, oldVersion) {
    if (oldVersion < 1) db.createObjectStore('outbox', { keyPath: 'id' });
    if (oldVersion < 2) db.createObjectStore('points', { autoIncrement: true });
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

export async function enqueue(kind: OutboxItem['kind'], payload: any) {
  await (await dbp).put('outbox', { id: payload.id, kind, payload, createdAt: Date.now() } satisfies OutboxItem);
  notify();
  void flush();
}

export const pending = async () => (await (await dbp).getAll('outbox')) as OutboxItem[];

export async function discard(id: string) {
  await (await dbp).delete('outbox', id);
  notify();
}

let flushing = false;
export async function flush() {
  if (flushing) return;
  flushing = true;
  try {
    const db = await dbp;
    const items = (await db.getAll('outbox')) as OutboxItem[];
    for (const it of items) {
      if (it.error) continue; // rejected by the server: needs the cashier's attention
      try {
        await api(it.kind === 'sale' ? '/sales' : '/expenses', { method: 'POST', body: it.payload });
        await db.delete('outbox', it.id);
      } catch (e) {
        if (e instanceof ApiError && e.status > 0 && e.status !== 401) await db.put('outbox', { ...it, error: e.message });
        else break; // offline or signed out: try again later
      }
    }
  } finally {
    flushing = false;
    notify();
  }
}

export function startAutoSync() {
  window.addEventListener('online', () => void flush());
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
