import { useCallback, useEffect, useState } from 'react';
import { api } from '../api';
import { useAuth } from '../auth';
import { Badge, Card, fmt, Msg, useAction } from '../ui';

export default function Beers() {
  const { user } = useAuth();
  const can = (p: string) => !!user!.permissions?.includes(p);
  const [beers, setBeers] = useState<any[]>([]);
  const [name, setName] = useState('');
  const [price, setPrice] = useState('');
  const [newPrice, setNewPrice] = useState<Record<number, string>>({});
  const a = useAction();
  const load = useCallback(async () => setBeers(await api('/beer-types')), []);
  useEffect(() => { void load(); }, [load]);
  const act = (fn: () => Promise<unknown>) => a.run(async () => { await fn(); await load(); });
  return (
    <>
      <Card title="Beer types and prices">
        <p className="muted">Price changes apply to future sales only. Every past sale keeps the price it was sold at. Deactivated beers disappear from new sales but stay in history.</p>
        {!can('price.change') && !can('beer_type.manage') && <p className="msg">You can view prices. Ask management for permission to change them.</p>}
        <div className="scroll"><table>
          <thead><tr><th>Beer</th><th className="num">Price / dozen</th>{can('price.change') && <th>New price</th>}{can('beer_type.manage') && <th />}</tr></thead>
          <tbody>{beers.map((b) => (
            <tr key={b.id}>
              <td>{b.name} {!b.active && <Badge>inactive</Badge>}</td><td className="num">{fmt(b.price)}{b.promoPrice != null && <div><Badge tone="ok">promo {fmt(b.promoPrice)}</Badge></div>}</td>
              {can('price.change') && <td><div style={{ display: 'flex', gap: 6 }}>
                <input aria-label={`New price for ${b.name}`} type="number" min={0.01} step="0.01" style={{ width: 110 }} value={newPrice[b.id] ?? ''} onChange={(e) => setNewPrice({ ...newPrice, [b.id]: e.target.value })} />
                <button className="small" disabled={a.busy || !newPrice[b.id]} onClick={() => void act(async () => { await api(`/beer-types/${b.id}/prices`, { method: 'POST', body: { price: Number(newPrice[b.id]) } }); setNewPrice({ ...newPrice, [b.id]: '' }); })}>Set</button>
              </div></td>}
              {can('beer_type.manage') && <td><button className="small secondary" disabled={a.busy} onClick={() => void act(() => api(`/beer-types/${b.id}`, { method: 'PATCH', body: { active: !b.active } }))}>{b.active ? 'Deactivate' : 'Activate'}</button></td>}
            </tr>
          ))}</tbody>
        </table></div>
        <Msg error={a.error} />
      </Card>
      {can('beer_type.manage') && (
        <Card title="Add a beer type">
          <form className="row" onSubmit={(e) => { e.preventDefault(); void act(async () => { await api('/beer-types', { method: 'POST', body: { name, price: Number(price) } }); setName(''); setPrice(''); }); }}>
            <div><label htmlFor="bn">Name</label><input id="bn" value={name} onChange={(e) => setName(e.target.value)} required /></div>
            <div><label htmlFor="bp">Price per dozen (ETB)</label><input id="bp" type="number" min={0.01} step="0.01" value={price} onChange={(e) => setPrice(e.target.value)} required /></div>
            <div style={{ alignSelf: 'end' }}><button disabled={a.busy}>Add beer</button></div>
          </form>
        </Card>
      )}
    </>
  );
}
