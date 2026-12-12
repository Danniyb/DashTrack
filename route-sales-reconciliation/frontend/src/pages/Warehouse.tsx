import { useState } from 'react';
import { api } from '../api';
import { Card, Empty, Loaded, Msg, StatusBadge, useAction, useLoad } from '../ui';

export function Loading() {
  const s = useLoad(async () => {
    const list = await api('/trips');
    return (await Promise.all(list.map((t: any) => api(`/trips/${t.id}`)))) as any[];
  }, []);
  return (
    <Loaded s={s} empty={(d) => (d.length === 0 ? <Card title="Today's trips"><Empty>No trips planned for today yet.</Empty></Card> : null)}>
      {(trips) => <>{trips.map((t) => <LoadForm key={t.id} trip={t} onDone={s.reload} />)}</>}
    </Loaded>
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
  const s = useLoad(() => api('/stock'), []);
  return (
    <Card title="Stock by beer type">
      <Loaded s={s} empty={(d: any[]) => (d.length === 0 ? <Empty>No beer types yet.</Empty> : null)}>
        {(rows: any[]) => (
          <table><thead><tr><th>Beer</th><th className="num">Dozens</th></tr></thead>
            <tbody>{rows.map((r) => <tr key={r.beerTypeId}><td>{r.name}{!r.active && <span className="muted"> (inactive)</span>}</td><td className={`num${r.dozens < 0 ? ' neg' : ''}`}>{r.dozens}{r.dozens < 0 && <span className="sr-only"> (negative, check the count)</span>}</td></tr>)}</tbody></table>
        )}
      </Loaded>
    </Card>
  );
}
