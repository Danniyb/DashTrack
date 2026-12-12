import { createContext, ReactNode, useCallback, useContext, useEffect, useState } from 'react';
import { api, ApiError, clearCache } from './api';

export type Role = 'warehouse' | 'cashier' | 'agent' | 'management' | 'fsr' | 'admin';
export type User = { id: number; name: string; role: Role; vehicleId: number | null; permissions?: string[]; mustChangePassword?: boolean };

const Ctx = createContext<{ user: User | null; login: (u: string, p: string) => Promise<void>; logout: () => void; refresh: () => Promise<void> }>(null as any);
export const useAuth = () => useContext(Ctx);

localStorage.removeItem('token'); // older versions kept the token here; it now lives only in an httpOnly cookie

export function AuthProvider({ children }: { children: ReactNode }) {
  // Only non-secret profile info is kept locally (so the cashier screen can open offline).
  const [user, setUser] = useState<User | null>(() => JSON.parse(localStorage.getItem('user') ?? 'null'));
  const save = (u: User) => { localStorage.setItem('user', JSON.stringify(u)); setUser(u); };
  const clearLocal = useCallback(() => { localStorage.removeItem('user'); clearCache(); setUser(null); }, []);

  const login = async (username: string, password: string) => save((await api('/auth/login', { method: 'POST', body: { username, password } })).user);
  const logout = () => { void api('/auth/logout', { method: 'POST' }).catch(() => undefined); clearLocal(); };
  const refresh = useCallback(async () => save(await api('/auth/me')), []);

  useEffect(() => {
    window.addEventListener('auth-expired', clearLocal);
    return () => window.removeEventListener('auth-expired', clearLocal);
  }, [clearLocal]);

  // Re-read role/permissions from the server (management can change them, or end the session, at any time).
  useEffect(() => {
    if (user) refresh().catch((e) => { if (e instanceof ApiError && e.status === 401) clearLocal(); });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user?.id]);

  return <Ctx.Provider value={{ user, login, logout, refresh }}>{children}</Ctx.Provider>;
}
