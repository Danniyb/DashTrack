import { useEffect, useState } from 'react';
import { api } from '../api';
import { Badge, Card, fmt, Msg, useAction } from '../ui';

export function Discrepancies() {
  const [rows, setRows] = useState<any[]>([]);
  const [vehicles, setVehicles] = useState<any[]>([]);
  const [vehicleId, setVehicleId] = useState('');
  const [error, setError] = useState('');
  useEffect(() => { void api('/vehicles').then(setVehicles).catch(() => undefined); }, []);
  useEffect(() => { api(`/reports/discrepancies${vehicleId ? `?vehicleId=${vehicleId}` : ''}`).then(setRows).catch((e) => setError(e.message)); }, [vehicleId]);
  return (
    <Card title="Discrepancy history" right={<select aria-label="Vehicle" value={vehicleId} onChange={(e) => setVehicleId(e.target.value)} style={{ width: 160 }}><option value="">All vehicles</option>{vehicles.map((v) => <option key={v.id} value={v.id}>{v.plate}</option>)}</select>}>
      <Msg error={error} />
      {rows.length === 0 ? <p className="muted">No discrepancies recorded.</p> : (
        <div className="scroll"><table>
          <thead><tr><th>Date</th><th>Vehicle</th><th>Type</th><th className="num">Amount</th><th>Reason</th><th>Recorded by</th></tr></thead>
          <tbody>{rows.map((r) => (
            <tr key={r.id}><td>{r.tripDate}</td><td>{r.plate}</td><td>{r.kind === 'money' ? 'Money (ETB)' : `Stock · ${r.beerName}`}</td><td className="num">{fmt(r.amount)}</td><td>{r.reason ?? <Badge tone="bad">no reason</Badge>}</td><td>{r.recordedBy}</td></tr>
          ))}</tbody>
        </table></div>
      )}
    </Card>
  );
}

export function Audit() {
  const [rows, setRows] = useState<any[]>([]);
  useEffect(() => { void api('/reports/audit').then(setRows); }, []);
  return (
    <Card title="Audit log">
      <div className="scroll"><table>
        <thead><tr><th>When</th><th>Who</th><th>Action</th><th>Details</th></tr></thead>
        <tbody>{rows.map((r) => (
          <tr key={r.id}><td>{new Date(r.at).toLocaleString()}</td><td>{r.userName}</td><td>{r.action} #{r.entityId}</td><td className="muted">{r.details ? JSON.stringify(typeof r.details === 'string' ? JSON.parse(r.details) : r.details) : ''}</td></tr>
        ))}</tbody>
      </table></div>
    </Card>
  );
}

export function Permissions() {
  const [d, setD] = useState<any>(null);
  const a = useAction();
  const load = () => api('/permissions').then(setD);
  useEffect(() => { void load(); }, []);
  if (!d) return null;
  return (
    <Card title="Agent permissions">
      <p className="muted">Choose which privileged actions each agent may perform. Changes apply immediately, are enforced on the server, and are written to the audit log.</p>
      <div className="scroll"><table>
        <thead><tr><th>Agent</th>{d.available.map((p: any) => <th key={p.key}>{p.label}</th>)}</tr></thead>
        <tbody>{d.agents.map((ag: any) => (
          <tr key={ag.id}><td>{ag.name}</td>{d.available.map((p: any) => (
            <td key={p.key}><input type="checkbox" style={{ width: 22, minHeight: 22 }} aria-label={`${ag.name}: ${p.label}`} disabled={a.busy} checked={ag.granted.includes(p.key)}
              onChange={(e) => void a.run(async () => { await api(`/permissions/${ag.id}`, { method: 'PUT', body: { permission: p.key, granted: e.target.checked } }); await load(); })} /></td>
          ))}</tr>
        ))}</tbody>
      </table></div>
      <Msg error={a.error} />
    </Card>
  );
}
