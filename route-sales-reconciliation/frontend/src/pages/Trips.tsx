import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../api';
import { useAuth } from '../auth';
import { Badge, Card, Empty, fmt, Loaded, StatusBadge, useLoad, useServerToday } from '../ui';
import PlanForm from './PlanForm';

export default function Trips() {
  const { user } = useAuth();
  const serverToday = useServerToday();
  const [date, setDate] = useState('');
  useEffect(() => { if (serverToday && !date) setDate(serverToday); }, [serverToday, date]);
  const s = useLoad(async () => {
    if (!date) return null as any;
    const [trips, vehicles] = await Promise.all([api(`/trips?date=${date}`), user!.role === 'agent' ? api(`/vehicles?date=${date}`) : Promise.resolve([])]);
    return { trips, vehicles };
  }, [date]);
  const unplanned = (s.data?.vehicles ?? []).filter((v: any) => !v.tripId);
  const past = !!serverToday && date < serverToday;
  return (
    <>
      <Card title={`Trips on ${date}`} right={<input type="date" aria-label="Date" value={date} onChange={(e) => setDate(e.target.value)} style={{ width: 170 }} />}>
        <Loaded s={s} empty={(d) => (d && d.trips.length === 0 ? <Empty>No trips on this date.{user!.role === 'agent' && !past ? ' Plan one below.' : ''}</Empty> : null)}>
          {(d) => (
            <div className="scroll"><table>
              <caption className="sr-only">Trips on {date}</caption>
              <thead><tr><th>Vehicle</th><th>Status</th><th>Planned by</th><th className="num">Sales so far (ETB)</th></tr></thead>
              <tbody>{d.trips.map((t: any) => (
                <tr key={t.id}>
                  <td><Link to={`/trips/${t.id}`}>{t.plate}</Link></td>
                  <td><StatusBadge s={t.status} /></td>
                  <td>{t.plannedBy}{t.plannedByRole === 'fsr' && <> <Badge tone="warn">FSR plan</Badge></>}</td>
                  <td className="num">{fmt(t.salesValue)}</td>
                </tr>
              ))}</tbody>
            </table></div>
          )}
        </Loaded>
      </Card>
      {!past && unplanned.map((v: any) => <PlanForm key={v.id + date} vehicle={v} date={date} onDone={s.reload} />)}
    </>
  );
}
