import { useCallback, useEffect, useState } from 'react';
import { api } from '../api';
import { useAuth } from '../auth';
import { Card, Msg, StatusBadge, useAction } from '../ui';

export default function RestockPage() {
  const { user } = useAuth();
  const [list, setList] = useState<any[]>([]);
  const [beers, setBeers] = useState<any[]>([]);
  const [note, setNote] = useState('');
  const a = useAction();
  const load = useCallback(async () => { setList(await api('/restock')); setBeers((await api('/beer-types')).filter((b: any) => b.active)); }, []);
  useEffect(() => { void load(); }, [load]);
  const act = (path: string, body?: unknown) => a.run(async () => { await api(path, { method: 'POST', body }); await load(); });
  return (
    <>
      {user!.role === 'warehouse' && (
        <Card title="Request a truck from the brewery">
          <form className="stack" onSubmit={(e) => { e.preventDefault(); void a.run(async () => { await api('/restock', { method: 'POST', body: { note: note || undefined } }); setNote(''); await load(); }); }}>
            <input aria-label="Note" placeholder="Note (optional)" value={note} onChange={(e) => setNote(e.target.value)} />
            <button disabled={a.busy}>Send request</button>
          </form>
        </Card>
      )}
      <Msg error={a.error} />
      {list.length === 0 && <p className="muted">No restock requests yet.</p>}
      {list.map((r) => (
        <Card key={r.id} title={`Request #${r.id}`} right={<StatusBadge s={r.status} />}>
          {r.note && <p>{r.note}</p>}
          {r.items.length > 0 && <table><thead><tr><th>Beer</th><th className="num">Ordered</th><th className="num">Received</th></tr></thead>
            <tbody>{r.items.map((i: any) => <tr key={i.beerTypeId}><td>{i.name}</td><td className="num">{i.ordered}</td><td className="num">{i.received ?? '–'}</td></tr>)}</tbody></table>}
          <p className="muted">{r.events.map((e: any) => `${e.status.replace(/_/g, ' ')} (${e.userName})`).join(' → ')}</p>
          {user!.role === 'agent' && r.status === 'requested' && <button disabled={a.busy} onClick={() => void act(`/restock/${r.id}/forward`)}>Forward to management</button>}
          {user!.role === 'management' && r.status === 'forwarded' && <Quantities label="Place order" beers={beers} onSubmit={(items) => act(`/restock/${r.id}/order`, { items: items.map((i) => ({ beerTypeId: i.beerTypeId, orderedDozens: i.dozens })) })} />}
          {user!.role === 'management' && r.status === 'ordered' && <button disabled={a.busy} onClick={() => void act(`/restock/${r.id}/transit`)}>Mark in transit</button>}
          {user!.role === 'warehouse' && (r.status === 'in_transit' || r.status === 'ordered') && (
            <Quantities label="Record what arrived" beers={beers} zeroOk hint={r.items} onSubmit={(items) => act(`/restock/${r.id}/receive`, { items: items.map((i) => ({ beerTypeId: i.beerTypeId, receivedDozens: i.dozens })) })} />
          )}
        </Card>
      ))}
    </>
  );
}

function Quantities({ label, beers, onSubmit, zeroOk, hint }: { label: string; beers: any[]; onSubmit: (i: { beerTypeId: number; dozens: number }[]) => unknown; zeroOk?: boolean; hint?: any[] }) {
  const [q, setQ] = useState<Record<number, string>>({});
  const items = beers.filter((b) => q[b.id] !== undefined && q[b.id] !== '' && (zeroOk || Number(q[b.id]) > 0)).map((b) => ({ beerTypeId: b.id, dozens: Number(q[b.id]) }));
  return (
    <form className="stack" onSubmit={(e) => { e.preventDefault(); void onSubmit(items); }}>
      <div className="row">{beers.map((b) => (
        <div key={b.id}><label htmlFor={`rq${label}${b.id}`}>{b.name}{hint?.find((h) => h.beerTypeId === b.id) ? ` (ordered ${hint.find((h) => h.beerTypeId === b.id).ordered})` : ''}</label>
          <input id={`rq${label}${b.id}`} type="number" min={0} step={1} inputMode="numeric" value={q[b.id] ?? ''} onChange={(e) => setQ({ ...q, [b.id]: e.target.value })} /></div>
      ))}</div>
      <button disabled={items.length === 0}>{label}</button>
    </form>
  );
}
