import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { api } from '../api';
import { useAuth } from '../auth';
import { Card, fmt, Msg, StatusBadge, useAction } from '../ui';

export default function Dashboard() {
  const nav = useNavigate();
  const [range, setRange] = useState('week');
  const [d, setD] = useState<any>(null);
  const [error, setError] = useState('');
  useEffect(() => {
    const load = () => api(`/analytics?range=${range}`).then((r) => { setD(r); setError(''); }).catch((e) => setError(e.message));
    void load();
    const t = setInterval(load, 30000); // live-ish: refresh every 30s
    return () => clearInterval(t);
  }, [range]);
  if (!d) return <Msg error={error} />;
  const Rank = ({ rows, cols }: { rows: any[]; cols: [string, string, boolean?][] }) =>
    rows.length === 0 ? <p className="muted">No sales in this period.</p> : (
      <div className="scroll"><table>
        <thead><tr><th>#</th><th>Name</th>{cols.map(([, l]) => <th key={l} className="num">{l}</th>)}</tr></thead>
        <tbody>{rows.map((r, i) => <tr key={r.id}><td>{i + 1}</td><td>{r.name ?? r.plate}</td>{cols.map(([k, , money]) => <td key={k} className="num">{money ? fmt(r[k]) : r[k]}</td>)}</tr>)}</tbody>
      </table></div>
    );
  return (
    <>
      <Highlights />
      <Card title="Fleet today">
        {d.fleetToday.length === 0 ? <p className="muted">No trips today.</p> : (
          <div className="grid2">{d.fleetToday.map((t: any) => (
            <div key={t.id} className="card clickable" style={{ margin: 0 }} onClick={() => nav(`/trips/${t.id}`)}>
              <h3>{t.plate} <StatusBadge s={t.status} /></h3>
              <div className="big">{fmt(t.salesValue)}</div><div className="muted">ETB · {t.salesCount} sales</div>
            </div>))}</div>
        )}
        <Msg error={error} />
      </Card>
      <Card title="Rankings" right={<select aria-label="Time range" value={range} onChange={(e) => setRange(e.target.value)} style={{ width: 140 }}><option value="week">Last 7 days</option><option value="month">Last 30 days</option><option value="all">All time</option></select>}>
        <h3>Best customers by birr spent</h3><Rank rows={d.customersByValue} cols={[['value', 'ETB', true], ['dozens', 'Dozens']]} />
        <h3 style={{ marginTop: 16 }}>Best customers by dozens</h3><Rank rows={d.customersByDozens} cols={[['dozens', 'Dozens'], ['value', 'ETB', true]]} />
        <h3 style={{ marginTop: 16 }}>Best-selling beer</h3><Rank rows={d.beers} cols={[['value', 'ETB', true], ['dozens', 'Dozens']]} />
        <h3 style={{ marginTop: 16 }}>Best-performing vehicle</h3><Rank rows={d.vehicles} cols={[['value', 'ETB', true], ['dozens', 'Dozens']]} />
      </Card>
    </>
  );
}

function Highlights() {
  const { user } = useAuth();
  const [list, setList] = useState<any[]>([]);
  const [note, setNote] = useState('');
  const a = useAction();
  const load = () => api('/highlights').then(setList).catch(() => undefined);
  useEffect(() => { void load(); }, []);
  const line = (s: any) =>
    `${s.period}: ${fmt(s.totalValue)} ETB · ${s.totalDozens} dozens` +
    (s.topBeer ? ` · top beer ${s.topBeer.name}` : '') + (s.topVehicle ? ` · top vehicle ${s.topVehicle.name}` : '') + (s.topCustomer ? ` · top customer ${s.topCustomer.name}` : '');
  if (user!.role !== 'agent' && list.length === 0) return null;
  return (
    <Card title={user!.role === 'agent' ? 'Share a highlight with management' : 'Highlights from agents'}>
      {user!.role === 'agent' && (
        <form className="stack" onSubmit={(e) => { e.preventDefault(); void a.run(async () => { await api('/highlights', { method: 'POST', body: { message: note || undefined } }); setNote(''); await load(); return 'Sent to management.'; }); }}>
          <input aria-label="Note" placeholder="What should management notice? (optional)" value={note} onChange={(e) => setNote(e.target.value)} />
          <button disabled={a.busy}>Send snapshot</button>
          <Msg error={a.error} ok={a.ok} />
        </form>
      )}
      {list.slice(0, 5).map((h) => (
        <div key={h.id} style={{ borderTop: '1px solid var(--line)', marginTop: 10, paddingTop: 8 }}>
          <strong>{h.agentName}</strong> <span className="muted">{new Date(h.at).toLocaleString()}</span>
          {h.message && <p style={{ margin: '4px 0' }}>{h.message}</p>}
          <p className="muted" style={{ margin: 0 }}>{line(h.snapshot)}</p>
        </div>
      ))}
    </Card>
  );
}
