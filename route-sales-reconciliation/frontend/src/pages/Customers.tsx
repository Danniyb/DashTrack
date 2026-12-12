import { useCallback, useEffect, useState } from 'react';
import { api } from '../api';
import { useAuth } from '../auth';
import { Card, fmt, Msg, useAction } from '../ui';

export default function Customers() {
  const { user } = useAuth();
  const can = !!user!.permissions?.includes('customer.merge');
  const [q, setQ] = useState('');
  const [rows, setRows] = useState<any[]>([]);
  const [source, setSource] = useState<any>(null);
  const [target, setTarget] = useState('');
  const a = useAction();
  const load = useCallback(() => api(`/customers/admin?q=${encodeURIComponent(q)}`).then(setRows), [q]);
  useEffect(() => { const t = setTimeout(() => void load(), 200); return () => clearTimeout(t); }, [load]);
  return (
    <>
      {source && (
        <Card title={`Merge “${source.name}” into another customer`}>
          <p className="muted">All of this customer's sales move to the one you pick. The duplicate is deactivated, not deleted, and future sales under its name go to the survivor.</p>
          <div className="row">
            <select aria-label="Merge into" value={target} onChange={(e) => setTarget(e.target.value)}>
              <option value="">Merge into…</option>{rows.filter((r) => r.id !== source.id).map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}
            </select>
            <button disabled={a.busy || !target} onClick={() => void a.run(async () => {
              const r = await api('/customers/merge', { method: 'POST', body: { sourceId: source.id, targetId: Number(target) } });
              setSource(null); setTarget(''); await load(); return `Merged into ${r.into} (${r.salesMoved} sales moved).`;
            })}>Confirm merge</button>
            <button className="secondary" onClick={() => setSource(null)}>Cancel</button>
          </div>
        </Card>
      )}
      <Msg error={a.error} ok={a.ok} />
      <Card title="All customers" right={<input aria-label="Search customers" placeholder="Search…" value={q} onChange={(e) => setQ(e.target.value)} style={{ width: 180 }} />}>
        <p className="muted">Cashiers create customers by typing names. Look here for near-duplicates (e.g. “Dawit Hotel” and “Dawit Yirgalem Hotel”).{!can && ' Merging needs the customer-merge permission from management.'}</p>
        <div className="scroll"><table>
          <thead><tr><th>Name</th><th className="num">Sales</th><th className="num">Total (ETB)</th>{can && <th />}</tr></thead>
          <tbody>{rows.map((r) => (
            <tr key={r.id}><td>{r.name}</td><td className="num">{r.salesCount}</td><td className="num">{fmt(r.total)}</td>
              {can && <td><button className="small secondary" onClick={() => { setSource(r); setTarget(''); }}>Merge…</button></td>}</tr>
          ))}</tbody>
        </table></div>
      </Card>
    </>
  );
}
