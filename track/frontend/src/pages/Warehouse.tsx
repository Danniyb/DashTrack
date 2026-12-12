import { useCallback, useEffect, useState } from 'react';
import { api } from '../api';
import { Card, Msg, StatusBadge, useAction } from '../ui';

export function Loading() {
  const [trips, setTrips] = useState<any[]>([]);
  const [error, setError] = useState('');
  const load = useCallback(async () => {
    try {
      const list = await api('/trips');
      setTrips(await Promise.all(list.map((t: any) => api(`/trips/${t.id}`))));
    } catch (e: any) { setError(e.message); }
  }, []);
  useEffect(() => { void load(); }, [load]);
  return (
    <>
      <Msg error={error} />
      {trips.length === 0 && <Card title="Loading"><p className="muted">No trips planned for today yet.</p></Card>}
      {trips.map((t) => <LoadForm key={t.id} trip={t} onDone={load} />)}
    </>
  );
}

function LoadForm({ trip, onDone }: { trip: any; onDone: () => void }) {
  const editable = trip.status === 'planned' || trip.status === 'loaded';
  const [qty, setQty] = useState<Record<number, string>>(() => Object.fromEntries(trip.items.map((i: any) => [i.beerTypeId, trip.status === 'planned' ? '' : String(i.loaded)])));
  const a = useAction();
  const [warn, setWarn] = useState<string[]>([]);
  return (
    <Card title={`${trip.plate}`} right={<StatusBadge s={trip.status} />}>
      <form className="stack" onSubmit={(e) => {
        e.preventDefault();
        void a.run(async () => {
          const r = await api(`/trips/${trip.id}/loading`, { method: 'PUT', body: { items: trip.items.map((i: any) => ({ beerTypeId: i.beerTypeId, loadedDozens: Number(qty[i.beerTypeId] || 0) })) } });
          setWarn(r.warnings); onDone(); return 'Loading recorded.';
        });
      }}>
        <p className="muted">Count what actually goes on the truck. The agent's plan is shown for reference only.</p>
        <div className="row">{trip.items.map((i: any) => (
          <div key={i.beerTypeId}><label htmlFor={`l${trip.id}-${i.beerTypeId}`}>{i.name} (planned {i.allocated})</label>
            <input id={`l${trip.id}-${i.beerTypeId}`} type="number" min={0} step={1} inputMode="numeric" disabled={!editable} value={qty[i.beerTypeId] ?? ''} onChange={(e) => setQty({ ...qty, [i.beerTypeId]: e.target.value })} required /></div>
        ))}</div>
        {editable && <button disabled={a.busy}>{trip.status === 'loaded' ? 'Update loading' : 'Record loading'}</button>}
        {warn.map((w) => <Msg key={w} error={w} />)}
        <Msg error={a.error} ok={a.ok} />
      </form>
    </Card>
  );
}

export function Stock() {
  const [rows, setRows] = useState<any[]>([]);
  useEffect(() => { void api('/stock').then(setRows); }, []);
  return (
    <Card title="Depot stock">
      <table><thead><tr><th>Beer</th><th className="num">Dozens</th></tr></thead>
        <tbody>{rows.map((r) => <tr key={r.beerTypeId}><td>{r.name}{!r.active && <span className="muted"> (inactive)</span>}</td><td className="num">{r.dozens}</td></tr>)}</tbody></table>
    </Card>
  );
}
