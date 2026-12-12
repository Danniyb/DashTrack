import { FormEvent, useState } from 'react';
import { api } from '../api';
import { useAuth } from '../auth';
import { Card, Msg, useAction } from '../ui';

/** Change password. Also shown on its own (nothing else reachable) when an admin issued a temporary password. */
export default function Account() {
  const { user, refresh, logout } = useAuth();
  const forced = !!user!.mustChangePassword;
  const [cur, setCur] = useState('');
  const [next, setNext] = useState('');
  const [conf, setConf] = useState('');
  const a = useAction();
  const mismatch = conf !== '' && next !== conf;
  const submit = (e: FormEvent) => {
    e.preventDefault();
    void a.run(async () => {
      await api('/auth/password', { method: 'POST', body: { currentPassword: cur, newPassword: next } });
      setCur(''); setNext(''); setConf('');
      await refresh();
      return 'Password changed. Your other devices were signed out.';
    });
  };
  return (
    <div className={forced ? 'forced-box' : 'narrow'}>
      {forced && <p className="brand forced-brand"><span className="brand-mark" aria-hidden="true">RS</span><span className="brand-text"><span className="brand-name">Route Sales</span><span className="brand-sub">Cash Reconciliation · Dashen</span></span></p>}
      <Card title={forced ? 'Choose a new password' : 'Change password'}>
        {forced && <p className="banner">Your password was issued by an administrator. Choose your own to continue.</p>}
        <form className="stack" onSubmit={submit}>
          <div><label htmlFor="cur">{forced ? 'Temporary password' : 'Current password'}</label><input id="cur" type="password" autoComplete="current-password" value={cur} onChange={(e) => setCur(e.target.value)} required /></div>
          <div><label htmlFor="new">New password (at least 8 characters)</label><input id="new" type="password" autoComplete="new-password" minLength={8} value={next} onChange={(e) => setNext(e.target.value)} required /></div>
          <div><label htmlFor="conf">Repeat new password</label><input id="conf" type="password" autoComplete="new-password" value={conf} onChange={(e) => setConf(e.target.value)} required /></div>
          {mismatch && <Msg error="The two new passwords don't match." />}
          <button disabled={a.busy || mismatch || !cur || next.length < 8 || !conf}>Change password</button>
          <Msg error={a.error} ok={a.ok} />
        </form>
        {forced && <p style={{ marginTop: 12 }}><button className="secondary small" onClick={logout}>Sign out</button></p>}
      </Card>
    </div>
  );
}
