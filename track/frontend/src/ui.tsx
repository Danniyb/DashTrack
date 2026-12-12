import { ReactNode, useEffect, useState } from 'react';
import { api } from './api';

export const fmt = (n: number | string | null | undefined) =>
  Number(n ?? 0).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 });

let cachedToday: { date: string; at: number } | null = null;
/** The company's current date from the server (not the device clock). */
export function useServerToday() {
  const fresh = () => (cachedToday && Date.now() - cachedToday.at < 5 * 60_000 ? cachedToday.date : null);
  const [d, setD] = useState<string | null>(fresh());
  useEffect(() => {
    if (fresh()) return;
    api('/meta')
      .then((m) => { cachedToday = { date: m.today, at: Date.now() }; setD(m.today); })
      .catch(() => setD(new Date().toLocaleDateString('en-CA'))); // offline fallback
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  return d;
}

export const Card = ({ title, children, right }: { title?: ReactNode; children: ReactNode; right?: ReactNode }) => (
  <section className="card">
    {(title || right) && (
      <header>
        <h2>{title}</h2>
        {right}
      </header>
    )}
    {children}
  </section>
);

export const Badge = ({ tone = 'neutral', children }: { tone?: 'ok' | 'bad' | 'warn' | 'neutral'; children: ReactNode }) => (
  <span className={`badge ${tone}`}>{children}</span>
);

const STATUS_TONE: Record<string, 'ok' | 'bad' | 'warn' | 'neutral'> = {
  reconciled: 'ok', verified: 'ok', received_confirmed: 'ok',
  closed: 'warn', loaded: 'warn', claimed: 'neutral', forwarded: 'warn', ordered: 'warn', in_transit: 'warn',
  flagged: 'bad', received_discrepancy: 'bad', active: 'ok', scheduled: 'warn',
};
export const StatusBadge = ({ s }: { s: string }) => <Badge tone={STATUS_TONE[s] ?? 'neutral'}>{s.replace(/_/g, ' ')}</Badge>;

export const Msg = ({ error, ok }: { error?: string; ok?: string }) =>
  error ? <p className="msg error" role="alert">{error}</p> : ok ? <p className="msg ok">{ok}</p> : null;

/** Small helper for forms: tracks busy + error state around an async action. */
export function useAction() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [ok, setOk] = useState('');
  const run = async (fn: () => Promise<string | void>) => {
    setBusy(true); setError(''); setOk('');
    try { setOk((await fn()) || ''); } catch (e: any) { setError(e.message); } finally { setBusy(false); }
  };
  return { busy, error, ok, run };
}
