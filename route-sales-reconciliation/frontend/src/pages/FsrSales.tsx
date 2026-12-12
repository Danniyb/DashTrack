import { useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { api } from '../api';
import { Card, Empty, fmt, Kpi, Loaded, useLoad } from '../ui';

/**
 * FSR screens (FR-37, FR-38). They call only /api/fsr/* endpoints, which return confirmed (reconciled)
 * trips and sales data only. No money field (cash, deposits, transfers, expenses, mismatches) exists in
 * these responses, so none can be shown here (NFR-04).
 */
export function FsrSales() {
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const s = useLoad(() => api(`/fsr/trips?limit=100${from ? `&from=${from}` : ''}${to ? `&to=${to}` : ''}`), [from, to]);
  return (
    <Card title="Confirmed trips" right={
      <div className="row" style={{ flexWrap: 'nowrap', gap: 6 }}>
        <input type="date" aria-label="From date" value={from} onChange={(e) => setFrom(e.target.value)} style={{ width: 160 }} />
        <input type="date" aria-label="To date" value={to} onChange={(e) => setTo(e.target.value)} style={{ width: 160 }} />
      </div>}>
      <p className="muted">Trips appear here after the agent confirms the day&apos;s reconciliation.</p>
      <Loaded s={s} empty={(d: any[]) => (d.length === 0 ? <Empty>No confirmed trips{from || to ? ' in this period' : ' yet'}.</Empty> : null)}>
        {(d: any[]) => (
          <>
          <section className="kpis" aria-label="Totals for the listed trips">
            <Kpi label="Confirmed trips" value={d.length} />
            <Kpi label="Dozens sold" value={d.reduce((a, t) => a + Number(t.dozens || 0), 0)} />
            <Kpi label="Sales value" value={fmt(d.reduce((a, t) => a + Number(t.salesValue || 0), 0))} sub="ETB" tone="ok" />
          </section>
          <div className="scroll"><table>
            <caption className="sr-only">Confirmed trips</caption>
            <thead><tr><th>Date</th><th>Vehicle</th><th className="num">Sales</th><th className="num">Dozens</th><th className="num">Sales value (ETB)</th></tr></thead>
            <tbody>{d.map((t) => (
              <tr key={t.id}><td><Link to={`/sales/${t.id}`}>{t.tripDate}</Link></td><td>{t.plate}</td><td className="num">{t.salesCount}</td><td className="num">{t.dozens}</td><td className="num">{fmt(t.salesValue)}</td></tr>
            ))}</tbody>
          </table></div>
          </>
        )}
      </Loaded>
    </Card>
  );
}

export function FsrTrip() {
  const { id } = useParams();
  const s = useLoad(() => api(`/fsr/trips/${id}`), [id]);
  return (
    <>
      <Link className="back-link" to="/">← Confirmed sales</Link>
      <Loaded s={s}>
        {(t: any) => (
          <>
            <section className="kpis" aria-label={`${t.plate} on ${t.tripDate}`}>
              <Kpi label="Vehicle" value={t.plate} sub={t.tripDate} />
              <Kpi label="Dozens sold" value={t.totals.dozens} />
              <Kpi label="Sales value" value={fmt(t.totals.salesValue)} sub="ETB" tone="ok" />
            </section>
            <p className="muted">Confirmed by the agent on {new Date(t.confirmedAt).toLocaleString()}.</p>
            <Card title="By beer type">
              <div className="scroll"><table>
                <thead><tr><th>Beer type</th><th className="num">Price per dozen</th><th className="num">Dozens</th><th className="num">Sales value</th></tr></thead>
                <tbody>{t.byBeer.map((b: any) => <tr key={b.beerType + b.pricePerDozen}><td>{b.beerType}</td><td className="num">{fmt(b.pricePerDozen)}</td><td className="num">{b.dozens}</td><td className="num">{fmt(b.salesValue)}</td></tr>)}</tbody>
              </table></div>
            </Card>
            <Card title="By customer">
              {t.byCustomer.length === 0 ? <Empty>No sales on this trip.</Empty> : <div className="scroll"><table>
                <thead><tr><th>Customer</th><th className="num">Dozens</th><th className="num">Sales value</th></tr></thead>
                <tbody>{t.byCustomer.map((c: any) => <tr key={c.customer}><td>{c.customer}</td><td className="num">{c.dozens}</td><td className="num">{fmt(c.salesValue)}</td></tr>)}</tbody>
              </table></div>}
            </Card>
            <Card title={`Sales (${t.lines.length})`}>
              <div className="scroll"><table>
                <thead><tr><th>Time</th><th>Customer</th><th>Beer type</th><th className="num">Dozens</th><th className="num">Price per dozen</th><th className="num">Value</th></tr></thead>
                <tbody>{t.lines.map((l: any, i: number) => <tr key={i}><td>{new Date(l.soldAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</td><td>{l.customer}</td><td>{l.beerType}</td><td className="num">{l.dozens}</td><td className="num">{fmt(l.pricePerDozen)}</td><td className="num">{fmt(l.salesValue)}</td></tr>)}</tbody>
              </table></div>
            </Card>
          </>
        )}
      </Loaded>
    </>
  );
}

export function RankTable({ rows, cols }: { rows: any[]; cols: [string, string, boolean?][] }) {
  if (rows.length === 0) return <Empty>No sales in this period.</Empty>;
  return (
    <div className="scroll"><table>
      <thead><tr><th>#</th><th>Name</th>{cols.map(([, l]) => <th key={l} className="num">{l}</th>)}</tr></thead>
      <tbody>{rows.map((r, i) => <tr key={r.id}><td>{i + 1}</td><td>{r.name ?? r.plate}</td>{cols.map(([k, , money]) => <td key={k} className="num">{money ? fmt(r[k]) : r[k]}</td>)}</tr>)}</tbody>
    </table></div>
  );
}

export function FsrRankings() {
  const [range, setRange] = useState('week');
  const s = useLoad(() => api(`/fsr/analytics?range=${range}`), [range]);
  return (
    <Card title="Rankings (confirmed trips)" right={<select aria-label="Time range" value={range} onChange={(e) => setRange(e.target.value)} style={{ width: 150 }}><option value="week">Last 7 days</option><option value="month">Last 30 days</option><option value="all">All time</option></select>}>
      <Loaded s={s}>
        {(d: any) => (
          <>
            <h3>Top customers by sales value</h3><RankTable rows={d.customersByValue} cols={[['value', 'ETB', true], ['dozens', 'Dozens']]} />
            <h3 className="mt">Top customers by dozens</h3><RankTable rows={d.customersByDozens} cols={[['dozens', 'Dozens'], ['value', 'ETB', true]]} />
            <h3 className="mt">Beer types by sales value</h3><RankTable rows={d.beers} cols={[['value', 'ETB', true], ['dozens', 'Dozens']]} />
            <h3 className="mt">Vehicles by sales value</h3><RankTable rows={d.vehicles} cols={[['value', 'ETB', true], ['dozens', 'Dozens']]} />
          </>
        )}
      </Loaded>
    </Card>
  );
}
