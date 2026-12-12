import { FormEvent, useCallback, useEffect, useMemo, useState } from 'react';
import { api, cachedGet } from '../api';
import { discard, enqueue, flush, OutboxItem, retry, usePending, uuid } from '../offline';
import { flushPoints, pendingPoints, startWatching, stopWatching } from '../tracking';
import { Badge, Card, ConfirmButton, Empty, fmt, Loading, Msg, StatusBadge, useAction } from '../ui';

/** Status of an entry still on the phone: waiting, or refused by the server with the reason and what to do. */
function PendingState({ p }: { p: OutboxItem }) {
  if (!p.error) return <Badge tone="warn">pending sync</Badge>;
  return (
    <>
      <Badge tone="bad">{p.conflict ? 'conflict' : 'rejected'}</Badge>
      <div className="muted">{p.error}</div>
      <div className="row" style={{ flexWrap: 'nowrap', gap: 4 }}>
        <button className="small secondary" onClick={() => void retry(p.id)}>Retry</button>
        <ConfirmButton label="Remove" question="Remove this entry from the phone? It will not be sent." onConfirm={() => void discard(p.id)} />
      </div>
    </>
  );
}

export default function Cashier() {
  const [trip, setTrip] = useState<any>(null);
  const [loaded, setLoaded] = useState(false);
  const [beers, setBeers] = useState<any[]>([]);
  const [sales, setSales] = useState<any[]>([]);
  const [expenses, setExpenses] = useState<any[]>([]);
  const [err, setErr] = useState('');
  const pend = usePending();

  const load = useCallback(async () => {
    try {
      const t = await cachedGet('/trips/mine');
      setTrip(t);
      setBeers((await cachedGet('/beer-types')).filter((b: any) => b.active));
      if (t) {
        setSales(await cachedGet(`/sales?tripId=${t.id}`));
        setExpenses(await cachedGet(`/expenses?tripId=${t.id}`));
      }
      setErr('');
    } catch (e: any) { setErr(e.message); } finally { setLoaded(true); }
  }, []);
  useEffect(() => { void load(); }, [load, pend.length === 0]);

  const pendSales = pend.filter((p) => p.kind === 'sale');
  const pendExp = pend.filter((p) => p.kind === 'expense');
  const soldByBeer = useMemo(() => {
    const m: Record<number, number> = {};
    for (const s of sales) m[s.beerTypeId] = (m[s.beerTypeId] ?? 0) + s.dozens;
    for (const p of pendSales) m[p.payload.beerTypeId] = (m[p.payload.beerTypeId] ?? 0) + p.payload.dozens;
    return m;
  }, [sales, pendSales]);

  if (!loaded) return <Loading />;
  if (!trip) return <Card title="No trip today"><p>Your agent has not planned a trip for your vehicle today. {err && <span className="muted">({err})</span>}</p></Card>;

  const open = trip.status === 'loaded';
  return (
    <>
      {err && <Msg error={`Showing the last saved copy: ${err}`} />}
      {pend.length > 0 && (
        <div className="banner" role="status">
          <strong>{pend.length} entr{pend.length === 1 ? 'y' : 'ies'} waiting to sync.</strong> They are saved on this phone and upload automatically when you are online.{' '}
          <button className="small secondary" onClick={() => void flush()}>Sync now</button>
        </div>
      )}
      <Card title={<>Vehicle {trip.plate} · {trip.tripDate}</>} right={<StatusBadge s={trip.status} />}>
        {trip.status === 'planned' && <p>Waiting for the warehouse to load your vehicle.</p>}
        {trip.items.length > 0 && (
          <div className="scroll"><table>
            <thead><tr><th>Beer</th><th className="num">Loaded</th><th className="num">Sold</th><th className="num">Left on truck</th></tr></thead>
            <tbody>{trip.items.map((i: any) => (
              <tr key={i.beerTypeId}><td>{i.name}</td><td className="num">{i.loaded}</td><td className="num">{soldByBeer[i.beerTypeId] ?? 0}</td><td className="num">{i.loaded - (soldByBeer[i.beerTypeId] ?? 0)}</td></tr>
            ))}</tbody>
          </table></div>
        )}
      </Card>

      <ShiftCard />

      {open && <SaleForm trip={trip} beers={beers.filter((b) => trip.items.some((i: any) => i.beerTypeId === b.id && i.loaded > 0))} />}

      <Card title="Sales today">
        {sales.length + pendSales.length === 0 ? <Empty>No sales logged yet.</Empty> : (
          <div className="scroll"><table>
            <thead><tr><th>Customer</th><th className="num">Dozens</th><th className="num">Total</th></tr></thead>
            <tbody>
              {pendSales.map((p) => {
                const beer = beers.find((b) => b.id === p.payload.beerTypeId);
                return (
                  <tr key={p.id}>
                    <td>{p.payload.customerName}<div className="muted">{beer?.name} · {p.payload.paymentMethod.replace('_', ' ')}</div></td>
                    <td className="num">{p.payload.dozens}</td>
                    <td className="num"><PendingState p={p} /></td>
                  </tr>
                );
              })}
              {sales.map((s) => (
                <tr key={s.id}><td>{s.customerName}<div className="muted">{s.beerName} · {s.paymentMethod.replace('_', ' ')}</div></td><td className="num">{s.dozens}</td><td className="num">{fmt(s.total)}</td></tr>
              ))}
            </tbody>
          </table></div>
        )}
        <p className="muted" style={{ marginTop: 8 }}>Total: <strong>{fmt(sales.reduce((s, x) => s + x.total, 0))}</strong> ETB synced</p>
      </Card>

      {open && <ExpenseForm trip={trip} />}
      {(expenses.length + pendExp.length > 0) && (
        <Card title="Expenses">
          <table><tbody>
            {pendExp.map((p) => <tr key={p.id}><td>{p.payload.description}</td><td className="num">{fmt(p.payload.amount)}</td><td><PendingState p={p} /></td></tr>)}
            {expenses.map((e) => <tr key={e.id}><td>{e.description}</td><td className="num">{fmt(e.amount)}</td><td><StatusBadge s={e.status} /></td></tr>)}
          </tbody></table>
        </Card>
      )}

      {(trip.status === 'loaded' || trip.status === 'closed') && <CloseDay trip={trip} blocked={pend.length > 0} onDone={load} />}
      {trip.status === 'reconciled' && <Card title="Day reconciled"><p>Your agent has reconciled this day. Nothing more to do.</p></Card>}
    </>
  );
}

function SaleForm({ trip, beers }: { trip: any; beers: any[] }) {
  const [beerTypeId, setBeer] = useState('');
  const [dozens, setDozens] = useState('');
  const [method, setMethod] = useState<'cash' | 'bank_transfer'>('cash');
  const [customer, setCustomer] = useState('');
  const [ref, setRef] = useState('');
  const [suggest, setSuggest] = useState<string[]>([]);
  const [done, setDone] = useState('');
  const beer = beers.find((b) => b.id === Number(beerTypeId));

  useEffect(() => { // search-as-you-type to reuse existing customers instead of creating near-duplicates
    if (customer.trim().length < 2) return setSuggest([]);
    const t = setTimeout(() => api(`/customers?q=${encodeURIComponent(customer.trim())}`).then((r) => setSuggest(r.map((c: any) => c.name))).catch(() => setSuggest([])), 200);
    return () => clearTimeout(t);
  }, [customer]);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    await enqueue('sale', {
      id: uuid(), tripId: trip.id, beerTypeId: Number(beerTypeId), customerName: customer.trim(), dozens: Number(dozens),
      paymentMethod: method, bankReference: method === 'bank_transfer' && ref ? ref : undefined, soldAt: new Date().toISOString(),
    });
    setDone(`Saved: ${dozens} dozen ${beer?.name} to ${customer.trim()}`);
    setDozens(''); setCustomer(''); setRef('');
  };
  return (
    <Card title="Log a sale">
      <form className="stack" onSubmit={submit}>
        <div className="row">
          <div><label htmlFor="beer">Beer</label>
            <select id="beer" value={beerTypeId} onChange={(e) => setBeer(e.target.value)} required>
              <option value="">Choose…</option>{beers.map((b) => <option key={b.id} value={b.id}>{b.name}{b.promoPrice != null ? ' (promo)' : ''}</option>)}
            </select></div>
          <div><label htmlFor="doz">Dozens</label><input id="doz" type="number" min={1} step={1} inputMode="numeric" value={dozens} onChange={(e) => setDozens(e.target.value)} required /></div>
        </div>
        <div><label htmlFor="cust">Customer</label>
          <input id="cust" list="cust-list" value={customer} onChange={(e) => setCustomer(e.target.value)} placeholder="Name or business" required />
          <datalist id="cust-list">{suggest.map((s) => <option key={s} value={s} />)}</datalist></div>
        <div className="row">
          <div><label htmlFor="pay">Payment</label>
            <select id="pay" value={method} onChange={(e) => setMethod(e.target.value as any)}><option value="cash">Cash</option><option value="bank_transfer">Bank transfer</option></select></div>
          {method === 'bank_transfer' && <div><label htmlFor="ref">Bank reference (optional)</label><input id="ref" value={ref} onChange={(e) => setRef(e.target.value)} /></div>}
        </div>
        {beer?.price != null && Number(dozens) > 0 && (
          <p className="muted">≈ {fmt((beer.promoPrice ?? beer.price) * Number(dozens))} ETB at {fmt(beer.promoPrice ?? beer.price)} per dozen{beer.promoPrice != null && <> <Badge tone="ok">promotion</Badge></>} (final price is set by the server)</p>
        )}
        <button className="amber" disabled={!beerTypeId || !dozens || !customer.trim()}>Save sale</button>
        <Msg ok={done} />
      </form>
    </Card>
  );
}

function ExpenseForm({ trip }: { trip: any }) {
  const [amount, setAmount] = useState('');
  const [desc, setDesc] = useState('');
  const [done, setDone] = useState('');
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    await enqueue('expense', { id: uuid(), tripId: trip.id, amount: Number(amount), description: desc.trim(), incurredAt: new Date().toISOString() });
    setDone(`Saved: ${desc.trim()}, ${fmt(amount)} ETB. Hand the paper receipt to your agent.`);
    setAmount(''); setDesc('');
  };
  return (
    <Card title="Log an expense">
      <form className="stack" onSubmit={submit}>
        <div className="row">
          <div><label htmlFor="eamt">Amount (ETB)</label><input id="eamt" type="number" min={0.01} step="0.01" inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} required /></div>
          <div style={{ flexGrow: 3 }}><label htmlFor="edesc">What was it for?</label><input id="edesc" value={desc} onChange={(e) => setDesc(e.target.value)} placeholder="e.g. city entry fee, fuel" required /></div>
        </div>
        <button className="secondary" disabled={!amount || !desc.trim()}>Save expense</button>
        <Msg ok={done} />
      </form>
    </Card>
  );
}

function CloseDay({ trip, blocked, onDone }: { trip: any; blocked: boolean; onDone: () => void }) {
  const [returns, setReturns] = useState<Record<number, string>>(() => Object.fromEntries(trip.items.map((i: any) => [i.beerTypeId, String(i.returned || '')])));
  const [cash, setCash] = useState(trip.settlement ? String(trip.settlement.cashDeposited) : '');
  const [bank, setBank] = useState(trip.settlement ? String(trip.settlement.bankTransferForwarded) : '');
  const [ref, setRef] = useState(trip.settlement?.depositReference ?? '');
  const a = useAction();
  const submit = (e: FormEvent) => {
    e.preventDefault();
    void a.run(async () => {
      await api(`/trips/${trip.id}/close`, { method: 'POST', body: {
        returns: trip.items.map((i: any) => ({ beerTypeId: i.beerTypeId, returnedDozens: Number(returns[i.beerTypeId] || 0) })),
        cashDeposited: Number(cash || 0), bankTransferForwarded: Number(bank || 0), depositReference: ref || undefined } });
      await onDone();
      return 'Day closed. Give your agent the paper receipts.';
    });
  };
  return (
    <Card title="End of day" right={trip.status === 'closed' ? <Badge tone="warn">submitted</Badge> : undefined}>
      <form className="stack" onSubmit={submit}>
        <p className="muted">Count what is left on the truck, then enter what you deposited at the bank.</p>
        {trip.items.map((i: any) => (
          <div key={i.beerTypeId}><label htmlFor={`ret${i.beerTypeId}`}>Left over: {i.name} (dozens)</label>
            <input id={`ret${i.beerTypeId}`} type="number" min={0} step={1} inputMode="numeric" value={returns[i.beerTypeId] ?? ''} onChange={(e) => setReturns({ ...returns, [i.beerTypeId]: e.target.value })} placeholder="0" /></div>
        ))}
        <div className="row">
          <div><label htmlFor="cash">Cash deposited (ETB)</label><input id="cash" type="number" min={0} step="0.01" inputMode="decimal" value={cash} onChange={(e) => setCash(e.target.value)} required /></div>
          <div><label htmlFor="bank">Bank transfers forwarded (ETB)</label><input id="bank" type="number" min={0} step="0.01" inputMode="decimal" value={bank} onChange={(e) => setBank(e.target.value)} required /></div>
        </div>
        <div><label htmlFor="ref">Deposit reference (optional)</label><input id="ref" value={ref} onChange={(e) => setRef(e.target.value)} /></div>
        {blocked && <Msg error="Wait for pending entries to sync before closing the day, so your totals are complete." />}
        <button className="amber" disabled={a.busy || blocked || cash === '' || bank === ''}>{trip.status === 'closed' ? 'Update end of day' : 'Close day'}</button>
        <Msg error={a.error} ok={a.ok} />
      </form>
    </Card>
  );
}

function ShiftCard() {
  const [shift, setShift] = useState<any>(null);
  const [geoErr, setGeoErr] = useState('');
  const [queued, setQueued] = useState(0);
  const a = useAction();
  useEffect(() => {
    api('/shifts/active').then((s) => { setShift(s); if (s) startWatching(s.id, setGeoErr); }).catch(() => undefined);
    const t = setInterval(() => void pendingPoints().then(setQueued), 5000);
    return () => clearInterval(t);
  }, []);
  const start = () => a.run(async () => { const s = await api('/shifts/start', { method: 'POST', body: {} }); setShift(s); setGeoErr(''); startWatching(s.id, setGeoErr); });
  const end = () => a.run(async () => {
    stopWatching();
    await flushPoints();
    await api(`/shifts/${shift.id}/end`, { method: 'POST' });
    setShift(null);
    return 'Shift ended.';
  });
  return (
    <Card title="Shift tracking" right={shift ? <Badge tone="ok">tracking</Badge> : <Badge>off</Badge>}>
      <p className="muted">Optional. While a shift is on, this phone records its location every 30 seconds so your agent can see the route. Keep this app open on screen.</p>
      {shift ? <button className="secondary" disabled={a.busy} onClick={() => void end()}>End shift</button> : <button className="secondary" disabled={a.busy} onClick={() => void start()}>Start shift</button>}
      {shift && queued > 0 && <p className="muted">{queued} location points waiting to upload.</p>}
      <Msg error={geoErr || a.error} ok={a.ok} />
    </Card>
  );
}
