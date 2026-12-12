import { useEffect, useState } from 'react';
import { api } from '../api';
import { Badge, Card, Empty, Loaded, StatusBadge, useLoad, useServerToday } from '../ui';
import PlanForm from './PlanForm';

/** FSR trip planning (FR-07, BR-17): plan a vehicle's trip; the agent may change it until loading is recorded. */
export default function FsrPlan() {
  const today = useServerToday();
  const [date, setDate] = useState('');
  useEffect(() => { if (today && !date) setDate(today); }, [today, date]);
  const s = useLoad(async () => {
    if (!date) return null as any;
    const [plans, vehicles] = await Promise.all([api(`/fsr/plans?date=${date}`), api(`/vehicles?date=${date}`)]);
    return { plans, vehicles };
  }, [date]);
  const past = !!today && date < today;
  const free = (s.data?.vehicles ?? []).filter((v: any) => !v.tripId);
  return (
    <>
      <Card title="Trip plans" right={<input type="date" aria-label="Date" min={today ?? undefined} value={date} onChange={(e) => setDate(e.target.value)} style={{ width: 170 }} />}>
        <p className="muted">Your plan goes to the vehicle&apos;s agent, who can change it until the warehouse records the loading.</p>
        <Loaded s={s} empty={(d) => (d && d.plans.length === 0 ? <Empty>No trips planned for this date yet.</Empty> : null)}>
          {(d) => (
            <div className="scroll"><table>
              <thead><tr><th>Vehicle</th><th>Status</th><th>Planned by</th><th>Plan (dozens)</th></tr></thead>
              <tbody>{d.plans.map((p: any) => (
                <tr key={p.id}>
                  <td>{p.plate}</td><td><StatusBadge s={p.status} /></td>
                  <td>{p.plannedBy}{p.updatedBy && <div className="muted">changed by {p.updatedBy}</div>}</td>
                  <td>{p.items.map((i: any) => `${i.name} ${i.allocated}`).join(' · ')}</td>
                </tr>
              ))}</tbody>
            </table></div>
          )}
        </Loaded>
      </Card>
      {past && <p className="muted">Trips can only be planned for today or later.</p>}
      {!past && s.data && free.length === 0 && <Empty>Every active vehicle already has a trip on this date.</Empty>}
      {!past && free.map((v: any) => <PlanForm key={v.id + date} vehicle={v} date={date} onDone={s.reload} />)}
      {!past && free.length > 0 && <p className="muted"><Badge>Note</Badge> Planning needs a connection.</p>}
    </>
  );
}
