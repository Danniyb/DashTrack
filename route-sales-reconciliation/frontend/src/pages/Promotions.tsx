import { useCallback, useEffect, useState } from 'react';
import { api } from '../api';
import { useAuth } from '../auth';
import { Card, fmt, Msg, StatusBadge, useAction } from '../ui';

const when = (iso: string) => new Date(iso).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' });

export default function Promotions() {
  const { user } = useAuth();
  const can = !!user!.permissions?.includes('promotion.manage');
  const [promos, setPromos] = useState<any[]>([]);
  const [beers, setBeers] = useState<any[]>([]);
  const [f, setF] = useState({ beerTypeId: '', price: '', starts: '', ends: '' });
  const a = useAction();
  const load = useCallback(async () => { setPromos(await api('/promotions')); setBeers((await api('/beer-types')).filter((b: any) => b.active)); }, []);
  useEffect(() => { void load(); }, [load]);
  const beer = beers.find((b) => b.id === Number(f.beerTypeId));
  return (
    <>
      {can ? (
        <Card title="New promotion">
          <form className="stack" onSubmit={(e) => {
            e.preventDefault();
            void a.run(async () => {
              await api('/promotions', { method: 'POST', body: { beerTypeId: Number(f.beerTypeId), price: Number(f.price), startsAt: new Date(f.starts).toISOString(), endsAt: new Date(f.ends).toISOString() } });
              setF({ beerTypeId: '', price: '', starts: '', ends: '' }); await load(); return 'Promotion created.';
            });
          }}>
            <div className="row">
              <div><label htmlFor="pb">Beer</label><select id="pb" value={f.beerTypeId} onChange={(e) => setF({ ...f, beerTypeId: e.target.value })} required><option value="">Choose…</option>{beers.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}</select></div>
              <div><label htmlFor="pp">Promo price per dozen{beer ? ` (normal ${fmt(beer.price)})` : ''}</label><input id="pp" type="number" min={0.01} step="0.01" value={f.price} onChange={(e) => setF({ ...f, price: e.target.value })} required /></div>
            </div>
            <div className="row">
              <div><label htmlFor="ps">Starts</label><input id="ps" type="datetime-local" value={f.starts} onChange={(e) => setF({ ...f, starts: e.target.value })} required /></div>
              <div><label htmlFor="pe">Ends</label><input id="pe" type="datetime-local" value={f.ends} onChange={(e) => setF({ ...f, ends: e.target.value })} required /></div>
            </div>
            <button disabled={a.busy}>Create promotion</button>
            <Msg error={a.error} ok={a.ok} />
          </form>
        </Card>
      ) : <p className="msg">You can view promotions. Ask management for the promotion permission to create them.</p>}
      <Card title="All promotions">
        <p className="muted">A promotion sets a temporary price in a time window. Each sale keeps the exact price it was made at, so ending or cancelling a promotion never changes past sales.</p>
        {promos.length === 0 ? <p className="muted">No promotions yet.</p> : (
          <div className="scroll"><table>
            <thead><tr><th>Beer</th><th className="num">Price</th><th>Window</th><th>Status</th>{can && <th />}</tr></thead>
            <tbody>{promos.map((p) => (
              <tr key={p.id}><td>{p.beerName}</td><td className="num">{fmt(p.price)}</td><td>{when(p.startsAt)} → {when(p.endsAt)}</td><td><StatusBadge s={p.status} /></td>
                {can && <td>{(p.status === 'active' || p.status === 'scheduled') && <button className="small secondary" disabled={a.busy} onClick={() => void a.run(async () => { await api(`/promotions/${p.id}/cancel`, { method: 'POST' }); await load(); })}>Cancel</button>}</td>}</tr>
            ))}</tbody>
          </table></div>
        )}
      </Card>
    </>
  );
}
