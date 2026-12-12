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

/** KPI tile for dashboards: label, big value, optional sub-line; tone colours the left edge. */
export const Kpi = ({ label, value, sub, tone }: { label: string; value: ReactNode; sub?: ReactNode; tone?: 'ok' | 'bad' | 'warn' }) => (
  <div className={`kpi${tone ? ` ${tone}` : ''}`}>
    <div className="kpi-label">{label}</div>
    <div className="kpi-value">{value}</div>
    {sub && <div className="kpi-sub">{sub}</div>}
  </div>
);

export const Badge = ({ tone = 'neutral', children }: { tone?: 'ok' | 'bad' | 'warn' | 'neutral'; children: ReactNode }) => (
  <span className={`badge ${tone}`}>{children}</span>
);

const STATUS_TONE: Record<string, 'ok' | 'bad' | 'warn' | 'neutral'> = {
  reconciled: 'ok', verified: 'ok', received_confirmed: 'ok',
  closed: 'warn', loaded: 'warn', claimed: 'neutral', forwarded: 'warn', ordered: 'warn', in_transit: 'warn',
  flagged: 'bad', received_discrepancy: 'bad', active: 'ok', scheduled: 'warn', planned: 'neutral',
  new: 'warn', handled: 'ok', cancelled: 'neutral', ended: 'neutral', requested: 'neutral',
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

// ---- Shared states and controls (design system) ------------------------------------------------

/** Loading state: announced to screen readers, with a short visible label. */
export const Loading = ({ label = 'Loading…' }: { label?: string }) => (
  <p className="state loading" role="status" aria-live="polite"><span className="spinner" aria-hidden="true" /> {label}</p>
);

/** Empty state: what is missing and, when useful, what to do next. */
export const Empty = ({ children }: { children: ReactNode }) => <p className="state empty">{children}</p>;

/** Error state with a retry button. */
export const ErrorBox = ({ error, onRetry }: { error: string; onRetry?: () => void }) => (
  <div className="msg error" role="alert">
    {error}
    {onRetry && <> <button type="button" className="small secondary" onClick={onRetry}>Try again</button></>}
  </div>
);

/** Load data with loading / error / reload handling, so every screen shows the same three states. */
export function useLoad<T>(fn: () => Promise<T>, deps: unknown[]) {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  const [n, setN] = useState(0);
  useEffect(() => {
    let live = true;
    setLoading(true);
    fn()
      .then((d) => { if (live) { setData(d); setError(''); } })
      .catch((e) => { if (live) setError(e?.message ?? 'Could not load'); })
      .finally(() => { if (live) setLoading(false); });
    return () => { live = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [...deps, n]);
  return { data, error, loading, reload: () => setN((x) => x + 1), setData };
}

/** Renders loading, error or the content, in one place. */
export function Loaded<T>({ s, children, empty }: { s: { data: T | null; error: string; loading: boolean; reload: () => void }; children: (d: T) => ReactNode; empty?: (d: T) => ReactNode | null }) {
  if (s.error && s.data === null) return <ErrorBox error={s.error} onRetry={s.reload} />;
  if (s.data === null) return <Loading />;
  const e = empty?.(s.data);
  return <>{s.error && <ErrorBox error={s.error} onRetry={s.reload} />}{e ?? children(s.data)}</>;
}

/**
 * Destructive actions ask for confirmation in place (no browser dialog): the first press shows
 * "Confirm" and "Cancel"; only the second press acts.
 */
export function ConfirmButton({ label, confirmLabel, question, onConfirm, disabled, className = 'small secondary' }: {
  label: string; confirmLabel?: string; question: string; onConfirm: () => void; disabled?: boolean; className?: string;
}) {
  const [asking, setAsking] = useState(false);
  if (!asking) return <button type="button" className={className} disabled={disabled} onClick={() => setAsking(true)}>{label}</button>;
  return (
    <span className="confirm" role="group" aria-label={question}>
      <span className="confirm-q">{question}</span>
      <button type="button" className="small danger" autoFocus onClick={() => { setAsking(false); onConfirm(); }}>{confirmLabel ?? label}</button>
      <button type="button" className="small secondary" onClick={() => setAsking(false)}>Cancel</button>
    </span>
  );
}

/** Field with label, hint and an inline validation message linked for screen readers. */
export function Field({ id, label, hint, error, children }: { id: string; label: string; hint?: string; error?: string; children: ReactNode }) {
  return (
    <div className="field">
      <label htmlFor={id}>{label}</label>
      {children}
      {hint && !error && <small id={`${id}-hint`} className="hint">{hint}</small>}
      {error && <small id={`${id}-err`} className="field-error" role="alert">{error}</small>}
    </div>
  );
}

export const APP_NAME = 'Route Sales and Cash Reconciliation System';

/** Sets the browser tab title for the current screen. */
export function usePageTitle(title: string) {
  useEffect(() => { document.title = `${title} · ${APP_NAME}`; }, [title]);
}

/** Online/offline state of this device. */
export function useOnline() {
  const [on, setOn] = useState(typeof navigator === 'undefined' ? true : navigator.onLine);
  useEffect(() => {
    const up = () => setOn(true);
    const down = () => setOn(false);
    window.addEventListener('online', up);
    window.addEventListener('offline', down);
    return () => { window.removeEventListener('online', up); window.removeEventListener('offline', down); };
  }, []);
  return on;
}

export const ROLE_LABEL: Record<string, string> = {
  cashier: 'Cashier', warehouse: 'Warehouse man', agent: 'Agent', management: 'Management', fsr: 'FSR', admin: 'System admin',
};
export const FEEDBACK_TYPE_LABEL: Record<string, string> = {
  stock_out: 'Stock-out', price: 'Price', quality: 'Quality', service: 'Service', other: 'Other',
};
