import { useEffect, useState } from 'react';
import { api } from '../api';
import { Card, Msg, useAction } from '../ui';

type Item = { beerTypeId: number; allocated: number };

/**
 * Trip plan form (FR-07, FR-08): dozens of each beer type for one vehicle on one date.
 * Used by the agent and the FSR to create a plan, and by the agent to change it until loading is recorded.
 */
export default function PlanForm({ vehicle, date, onDone, existing, tripId, onCancel }: {
  vehicle: { id: number; plate: string }; date: string; onDone: () => void;
  existing?: Item[]; tripId?: number; onCancel?: () => void;
}) {
  const [beers, setBeers] = useState<any[] | null>(null);
  const [loadErr, setLoadErr] = useState('');
  const [qty, setQty] = useState<Record<number, string>>(() => Object.fromEntries((existing ?? []).map((i) => [i.beerTypeId, String(i.allocated)])));
  const a = useAction();
  useEffect(() => { void api('/beer-types').then((b) => setBeers(b.filter((x: any) => x.active))).catch((e) => setLoadErr(e.message)); }, []);
  const editing = !!tripId;
  const invalid = Object.values(qty).some((v) => v !== '' && (!Number.isInteger(Number(v)) || Number(v) < 0));
  const total = Object.values(qty).reduce((s, v) => s + (Number(v) || 0), 0);
  return (
    <Card title={editing ? `Change plan · ${vehicle.plate}` : `Plan ${vehicle.plate}`}>
      <form className="stack" onSubmit={(e) => {
        e.preventDefault();
        void a.run(async () => {
          const items = (beers ?? []).map((b) => ({ beerTypeId: b.id, allocatedDozens: Number(qty[b.id] || 0) })).filter((i) => i.allocatedDozens > 0);
          if (editing) await api(`/trips/${tripId}/plan`, { method: 'PUT', body: { items } });
          else await api('/trips', { method: 'POST', body: { vehicleId: vehicle.id, date, items } });
          onDone();
          return editing ? 'Plan updated.' : 'Trip planned.';
        });
      }}>
        <p className="muted">Dozens per beer type for {date}. The warehouse records what is actually loaded{editing ? '; after that the plan is locked' : ''}.</p>
        {loadErr && <Msg error={loadErr} />}
        {!beers && !loadErr && <p className="muted">Loading beer types…</p>}
        <div className="row">{(beers ?? []).map((b) => (
          <div key={b.id}><label htmlFor={`q${vehicle.id}-${b.id}`}>{b.name}</label>
            <input id={`q${vehicle.id}-${b.id}`} type="number" min={0} step={1} inputMode="numeric" value={qty[b.id] ?? ''} aria-invalid={qty[b.id] !== undefined && qty[b.id] !== '' && Number(qty[b.id]) < 0}
              onChange={(e) => setQty({ ...qty, [b.id]: e.target.value })} placeholder="0" /></div>
        ))}</div>
        {invalid && <p className="field-error" role="alert">Enter whole dozens (0 or more).</p>}
        <div className="row" style={{ flexWrap: 'nowrap' }}>
          <button disabled={a.busy || invalid || total <= 0}>{editing ? 'Save changes' : 'Create trip'}</button>
          {onCancel && <button type="button" className="secondary" onClick={onCancel}>Cancel</button>}
        </div>
        <Msg error={a.error} ok={a.ok} />
      </form>
    </Card>
  );
}
