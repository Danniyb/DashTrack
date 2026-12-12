import { useCallback, useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { api } from '../api';
import { useAuth } from '../auth';
import { Card, fmt, Msg, StatusBadge, useAction, useServerToday } from '../ui';

export default function Trips() {
  const { user } = useAuth();
  const nav = useNavigate();
  const serverToday = useServerToday();
  const [date, setDate] = useState('');
  useEffect(() => { if (serverToday && !date) setDate(serverToday); }, [serverToday, date]);
  const [trips, setTrips] = useState<any[]>([]);
  const [vehicles, setVehicles] = useState<any[]>([]);
  const [error, setError] = useState('');
  const load = useCallback(async () => {
    if (!date) return;
    try {
      setTrips(await api(`/trips?date=${date}`));
      setVehicles(user!.role === 'agent' ? await api(`/vehicles?date=${date}`) : []);
      setError('');
    } catch (e: any) { setError(e.message); }
  }, [date, user]);
  useEffect(() => { void load(); }, [load]);
  const unplanned = vehicles.filter((v) => !v.tripId);
  return (
    <>
      <Card title="Trips" right={<input type="date" aria-label="Date" value={date} onChange={(e) => setDate(e.target.value)} style={{ width: 160 }} />}>
        <Msg error={error} />
        {trips.length === 0 ? <p className="muted">No trips on this date.</p> : (
          <div className="scroll"><table>
            <thead><tr><th>Vehicle</th><th>Status</th><th className="num">Sales so far (ETB)</th></tr></thead>
            <tbody>{trips.map((t) => (
              <tr key={t.id} className="clickable" onClick={() => nav(`/trips/${t.id}`)}>
                <td><a href={`/trips/${t.id}`} onClick={(e) => e.preventDefault()}>{t.plate}</a></td><td><StatusBadge s={t.status} /></td><td className="num">{fmt(t.salesValue)}</td>
              </tr>
            ))}</tbody>
          </table></div>
        )}
      </Card>
      {unplanned.map((v) => <PlanForm key={v.id + date} vehicle={v} date={date} onDone={load} />)}
    </>
  );
}

function PlanForm({ vehicle, date, onDone }: { vehicle: any; date: string; onDone: () => void }) {
  const [beers, setBeers] = useState<any[]>([]);
  const [qty, setQty] = useState<Record<number, string>>({});
  const a = useAction();
  useEffect(() => { void api('/beer-types').then((b) => setBeers(b.filter((x: any) => x.active))); }, []);
  return (
    <Card title={`Plan ${vehicle.plate}`}>
      <form className="stack" onSubmit={(e) => {
        e.preventDefault();
        void a.run(async () => {
          const items = beers.map((b) => ({ beerTypeId: b.id, allocatedDozens: Number(qty[b.id] || 0) })).filter((i) => i.allocatedDozens > 0);
          await api('/trips', { method: 'POST', body: { vehicleId: vehicle.id, date, items } });
          onDone();
        });
      }}>
        <p className="muted">Dozens per beer type for {date}. The warehouse loads and records the actual quantities separately.</p>
        <div className="row">{beers.map((b) => (
          <div key={b.id}><label htmlFor={`q${vehicle.id}-${b.id}`}>{b.name}</label>
            <input id={`q${vehicle.id}-${b.id}`} type="number" min={0} step={1} inputMode="numeric" value={qty[b.id] ?? ''} onChange={(e) => setQty({ ...qty, [b.id]: e.target.value })} placeholder="0" /></div>
        ))}</div>
        <button disabled={a.busy || !Object.values(qty).some((v) => Number(v) > 0)}>Create trip</button>
        <Msg error={a.error} />
      </form>
    </Card>
  );
}
