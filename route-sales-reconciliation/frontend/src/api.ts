const BASE = import.meta.env.VITE_API_URL ?? '/api';

export class ApiError extends Error {
  constructor(public status: number, message: string, public code?: string) {
    super(message);
  }
}

/**
 * The session lives in an httpOnly cookie that the browser sends automatically; scripts on the page
 * (including any injected ones) can never read it.
 */
export async function api<T = any>(path: string, opts: { method?: string; body?: unknown } = {}): Promise<T> {
  return (await apiRaw<T>(path, opts)).data;
}

/** A page of a list endpoint, with the total count the server sends in X-Total-Count. */
export async function apiPage<T = any>(path: string): Promise<{ rows: T[]; total: number }> {
  const r = await apiRaw<T[]>(path);
  return { rows: r.data, total: Number(r.headers.get('X-Total-Count') ?? r.data.length) };
}

async function apiRaw<T>(path: string, opts: { method?: string; body?: unknown } = {}): Promise<{ data: T; headers: Headers }> {
  let res: Response;
  try {
    res = await fetch(BASE + path, {
      method: opts.method ?? 'GET',
      credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json' },
      body: opts.body === undefined ? undefined : JSON.stringify(opts.body),
    });
  } catch {
    throw new ApiError(0, 'No connection. Check your internet and try again.');
  }
  const data = await res.json().catch(() => null);
  if (!res.ok) {
    // Session ended (expired, revoked, user deactivated): let the app drop back to the sign-in screen.
    if (res.status === 401 && path !== '/auth/login') window.dispatchEvent(new Event('auth-expired'));
    throw new ApiError(res.status, data?.error ?? (res.status >= 500 ? 'The server had a problem. Try again in a moment.' : res.statusText), data?.code);
  }
  return { data: data as T, headers: res.headers };
}

/** GET that falls back to the last good response when offline (used by the cashier screen). */
export async function cachedGet<T = any>(path: string): Promise<T> {
  try {
    const d = await api<T>(path);
    localStorage.setItem('cache:' + path, JSON.stringify(d));
    return d;
  } catch (e) {
    if (e instanceof ApiError && e.status === 0) {
      const c = localStorage.getItem('cache:' + path);
      if (c) return JSON.parse(c) as T;
    }
    throw e;
  }
}

export const clearCache = () => Object.keys(localStorage).filter((k) => k.startsWith('cache:')).forEach((k) => localStorage.removeItem(k));
