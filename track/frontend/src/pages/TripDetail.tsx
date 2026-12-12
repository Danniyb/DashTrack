import { useCallback, useEffect, useState } from 'react';
import { useParams } from 'react-router-dom';
import { api } from '../api';
import { useAuth } from '../auth';
import { Badge, Card, fmt, Msg, StatusBadge, useAction } from '../ui';
import RouteTrail from './RouteTrail';

const REASONS = ['Customer promised late payment', 'Cashier miscount', 'Cash shortage', 'Damaged or broken stock'];

export default function TripDetail() {
  const { id } = useParams();
  const { user } = useAuth();
  const [trip, setTrip] = useState<any>(null);
  const [rec, setRec] = useState<any>(null);
  const [sales, setSales] = useState<any[]>([]);
  const [expenses, setExpenses] = useState<any[]>([]);
  const [reasons, setReasons] = useState<Record<string, string>>({});
  const [error, setError] = useState('');
  const a = useAction();
  const isAgent = user!.role === 'agent';

  const load = useCallback(async () => {
    try {
      setTrip(await api(`/trips/${id}`));
      setRec(await api(`/trips/${id}/reconciliation`));
      setSales(await api(`/sales?tripId=${id}`));
      setExpenses(await api(`/expenses?tripId=${id}`));
    } catch (e: any) { setError(e.message); }
  }, [id]);
  useEffect(() => { void load(); }, [load]);

  if (error) return <Msg error={error} />;
  if (!trip || !rec) return <p className="muted">Loading…</p>;

  const reconcile = () => a.run(async () => {
    const list: any[] = [];
    if (!rec.money.ok && reasons.money) list.push({ kind: 'money', reason: reasons.money });
    for (const s of rec.stock.filter((x: any) => !x.ok)) if (reasons[`s${s.beerTypeId}`]) list.push({ kind: 'stock', beerTypeId: s.beerTypeId, reason: reasons[`s${s.beerTypeId}`] });
    await api(`/trips/${id}/reconcile`, { method: 'POST', body: { reasons: list } });
    await load();
    return 'Reconciled.';
  });
  const mark = (eid: string, status: 'verified' | 'flagged') => a.run(async () => { await api(`/expenses/${eid}`, { method: 'PATCH', body: { status } }); await load(); });
  const m = rec.money;
  const canReconcile = isAgent && trip.status === 'closed';
  // A plain function (not a nested component) so the input keeps focus while typing.
  const reasonInput = (k: string) => (
    <input list="reasons" placeholder="Reason (optional)" value={reasons[k] ?? ''} onChange={(e) => setReasons({ ...reasons, [k]: e.target.value })} />
  );


  return (
    <>
      <Card title={`${trip.plate} · ${trip.tripDate}`} right={<StatusBadge s={trip.status} />}>
        {trip.status === 'loaded' && <p className="muted">Cashier has not closed the day yet. Figures below are live.</p>}
        <datalist id="reasons">{REASONS.map((r) => <option key={r} value={r} />)}</datalist>
      </Card>

      <Card title="Money check" right={<Badge tone={m.ok ? 'ok' : 'bad'}>{!m.settlementSubmitted ? 'awaiting deposit' : m.ok ? 'matches' : 'mismatch'}</Badge>}>
        <div className={`check ${m.ok ? 'ok' : 'bad'}`}>
          <table><tbody>
            <tr><td>Expected sales value</td><td className="num"><strong>{fmt(m.expected)}</strong></td></tr>
            <tr><td className="muted">… of which cash / bank transfer</td><td className="num muted">{fmt(m.cashSales)} / {fmt(m.bankSales)}</td></tr>
            <tr><td>Cash deposited</td><td className="num">{fmt(m.cashDeposited)}</td></tr>
            <tr><td>Bank transfers forwarded</td><td className="num">{fmt(m.bankForwarded)}</td></tr>
            <tr><td>Expenses claimed</td><td className="num">{fmt(m.expensesClaimed)}</td></tr>
            <tr><td>Total accounted for</td><td className="num">{fmt(m.accounted)}</td></tr>
            <tr><td><strong>Difference</strong> <span className="muted">(+ short, − over)</span></td><td className="num"><strong>{fmt(m.difference)}</strong></td></tr>
          </tbody></table>
          {canReconcile && !m.ok && <div style={{ marginTop: 8 }}><label>Why is there a difference?</label>{reasonInput('money')}</div>}
        </div>
      </Card>

      <Card title="Stock check" right={<Badge tone={rec.stock.every((s: any) => s.ok) ? 'ok' : 'bad'}>{rec.stock.every((s: any) => s.ok) ? 'matches' : 'mismatch'}</Badge>}>
        <div className="scroll"><table>
          <thead><tr><th>Beer</th><th className="num">Loaded</th><th className="num">Sold</th><th className="num">Returned</th><th className="num">Difference</th>{canReconcile && <th>Reason</th>}</tr></thead>
          <tbody>{rec.stock.map((s: any) => (
            <tr key={s.beerTypeId}><td>{s.name}</td><td className="num">{s.loaded}</td><td className="num">{s.sold}</td><td className="num">{s.returned}</td>
              <td className="num">{s.ok ? <Badge tone="ok">0</Badge> : <Badge tone="bad">{s.difference > 0 ? '+' : ''}{s.difference}</Badge>}</td>
              {canReconcile && <td>{!s.ok && reasonInput(`s${s.beerTypeId}`)}</td>}</tr>
          ))}</tbody>
        </table></div>
        <p className="muted">Difference = loaded − sold − returned. Positive means bottles unaccounted for.</p>
      </Card>

      <Card title="Expense claims">
        {expenses.length === 0 ? <p className="muted">No expenses claimed.</p> : (
          <div className="scroll"><table><tbody>{expenses.map((e) => (
            <tr key={e.id}><td>{e.description} {e.anomaly && <Badge tone="warn">above threshold</Badge>}</td><td className="num">{fmt(e.amount)}</td><td><StatusBadge s={e.status} /></td>
              <td>{isAgent && trip.status !== 'reconciled' && <><button className="small secondary" disabled={a.busy} onClick={() => void mark(e.id, 'verified')}>Receipt OK</button>{' '}<button className="small secondary" disabled={a.busy} onClick={() => void mark(e.id, 'flagged')}>Flag</button></>}</td></tr>
          ))}</tbody></table></div>
        )}
        {isAgent && <p className="muted">Check each claim against the paper receipt the cashier handed you.</p>}
      </Card>

      {trip.status === 'reconciled' && rec.recorded.length > 0 && (
        <Card title="Recorded discrepancies">
          <table><tbody>{rec.recorded.map((d: any) => (
            <tr key={d.id}><td>{d.kind === 'money' ? 'Money' : `Stock · ${d.beerName}`}</td><td className="num">{fmt(d.amount)}</td><td>{d.reason ?? <Badge tone="bad">no reason given</Badge>}</td></tr>
          ))}</tbody></table>
        </Card>
      )}

      <RouteTrail tripId={String(id)} />

      <Card title={`Sales (${sales.length})`}>
        <div className="scroll"><table>
          <thead><tr><th>Time</th><th>Customer</th><th>Beer</th><th className="num">Dozens</th><th className="num">Price</th><th>Pay</th></tr></thead>
          <tbody>{sales.map((s) => (
            <tr key={s.id}><td>{new Date(s.soldAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</td><td>{s.customerName}</td><td>{s.beerName}</td><td className="num">{s.dozens}</td><td className="num">{fmt(s.unitPrice)} {!!s.promo && <Badge tone="ok">promo</Badge>}</td><td>{s.paymentMethod.replace('_', ' ')}{s.bankReference ? ` · ${s.bankReference}` : ''}</td></tr>
          ))}</tbody>
        </table></div>
      </Card>

      {canReconcile && (
        <>
          <button className="amber" disabled={a.busy} onClick={() => void reconcile()}>{rec.ok ? 'Confirm reconciliation' : 'Record discrepancies and reconcile'}</button>
          <Msg error={a.error} ok={a.ok} />
        </>
      )}
    </>
  );
}
