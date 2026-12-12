import { FormEvent, useCallback, useEffect, useState } from 'react';
import { api } from '../api';
import { useAuth } from '../auth';
import { Badge, Card, ConfirmButton, Empty, Loading, Msg, ROLE_LABEL, useAction } from '../ui';

type Temp = { username: string; tempPassword: string };

export default function Users() {
  const { user: me } = useAuth();
  // Management and the System Admin manage every account and vehicle; an agent only with his privileges.
  const isMgmt = me!.role === 'management' || me!.role === 'admin';
  const can = (p: string) => isMgmt || !!me!.permissions?.includes(p);
  const canManage = isMgmt || can('employee.add');
  const [rows, setRows] = useState<any[]>([]);
  const [vehicles, setVehicles] = useState<any[]>([]);
  const [ready, setReady] = useState(false);
  const [loadErr, setLoadErr] = useState('');
  const [editId, setEditId] = useState<number | null>(null);
  const [temp, setTemp] = useState<Temp | null>(null);
  const a = useAction();
  const load = useCallback(async () => {
    try {
      setVehicles(await api('/vehicles/all'));
      if (canManage) setRows(await api('/users'));
      setLoadErr('');
    } catch (e: any) { setLoadErr(e.message); } finally { setReady(true); }
  }, [canManage]);
  useEffect(() => { void load(); }, [load]);
  const act = (fn: () => Promise<string | void>) => a.run(async () => { const m = await fn(); await load(); return m; });
  const agents = rows.filter((u) => u.role === 'agent' && u.active);

  if (!ready) return <Loading />;
  return (
    <>
      {loadErr && <Msg error={loadErr} />}
      {temp && (
        <div className="banner" role="status">
          <strong>Temporary password for {temp.username}:</strong> <code style={{ fontSize: '1.1rem', userSelect: 'all' }}>{temp.tempPassword}</code>
          <p style={{ margin: '6px 0 0' }}>Shown once. Give it to them in person; they must choose their own at first sign-in. <button className="small secondary" onClick={() => setTemp(null)}>Done</button></p>
        </div>
      )}

      {can('employee.add') && <AddEmployee isMgmt={isMgmt} vehicles={vehicles} onCreated={(t) => { setTemp(t); void load(); }} />}
      {can('vehicle.add') && <AddVehicle isMgmt={isMgmt} agents={agents} onCreated={() => void load()} />}
      {!can('employee.add') && !can('vehicle.add') && <p className="msg">Ask management for permission to add employees or vehicles.</p>}

      <Card title="Vehicles">
        <div className="scroll"><table>
          <thead><tr><th>Vehicle</th><th>Supervising agent</th><th>Cashier</th><th>Status</th>{isMgmt && <th><span className="sr-only">Actions</span></th>}</tr></thead>
          <tbody>{vehicles.map((v) => (
            <tr key={v.id} data-vehicle={v.plate}>
              <td>{v.plate}</td>
              <td>{isMgmt
                ? <select aria-label={`Supervising agent of ${v.plate}`} value={v.agentId ?? ''} disabled={a.busy} onChange={(e) => void act(async () => { await api(`/vehicles/${v.id}`, { method: 'PATCH', body: { agentId: Number(e.target.value) } }); return `${v.plate} reassigned.`; })}>
                    {!v.agentId && <option value="">—</option>}
                    {rows.filter((u) => u.role === 'agent' && (u.active || u.id === v.agentId)).map((g) => <option key={g.id} value={g.id}>{g.name}</option>)}
                  </select>
                : v.agentName ?? '—'}</td>
              <td>{v.cashierName ?? <span className="muted">none</span>}</td>
              <td>{v.active ? <Badge tone="ok">active</Badge> : <Badge tone="bad">inactive</Badge>}</td>
              {isMgmt && <td>{v.active
                ? <ConfirmButton label="Deactivate" question={`Deactivate ${v.plate}? It can no longer get new trips.`} disabled={a.busy} onConfirm={() => void act(async () => { await api(`/vehicles/${v.id}/active`, { method: 'POST', body: { active: false } }); })} />
                : <button className="small secondary" disabled={a.busy} onClick={() => void act(async () => { await api(`/vehicles/${v.id}/active`, { method: 'POST', body: { active: true } }); })}>Reactivate</button>}</td>}
            </tr>
          ))}</tbody>
        </table></div>
        {vehicles.length === 0 && <Empty>No vehicles yet.</Empty>}
        <Msg error={a.error} ok={a.ok} />
      </Card>

      {canManage && (
        <Card title="Users and sessions">
          <p className="muted">Deactivating a user (or revoking sessions) signs them out on their very next action. Nothing is deleted.</p>
          <div className="scroll"><table>
            <thead><tr><th>Name</th><th>Role</th><th>Status</th><th><span className="sr-only">Actions</span></th></tr></thead>
            <tbody>{rows.map((u) => editId === u.id ? (
              <tr key={u.id}><td colSpan={4}><EditUser u={u} vehicles={vehicles} self={u.id === me!.id} onDone={(m) => { setEditId(null); void act(async () => m); }} onCancel={() => setEditId(null)} /></td></tr>
            ) : (
              <tr key={u.id} data-user={u.username}>
                <td>{u.name}<div className="muted">{u.username}{u.vehicle ? ` · ${u.vehicle}` : ''}</div></td>
                <td>{ROLE_LABEL[u.role] ?? u.role}</td>
                <td>{u.active ? <Badge tone="ok">active</Badge> : <Badge tone="bad">inactive</Badge>} {!!u.mustChangePassword && <Badge tone="warn">must change password</Badge>}</td>
                <td><div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                  {isMgmt && <button className="small secondary" disabled={a.busy} onClick={() => setEditId(u.id)}>Edit</button>}
                  {u.id !== me!.id && (u.active
                    ? <ConfirmButton label="Deactivate" question={`Deactivate ${u.name}? They are signed out immediately.`} disabled={a.busy} onConfirm={() => void act(async () => { await api(`/users/${u.id}/active`, { method: 'POST', body: { active: false } }); })} />
                    : <button className="small secondary" disabled={a.busy} onClick={() => void act(async () => { await api(`/users/${u.id}/active`, { method: 'POST', body: { active: true } }); })}>Reactivate</button>)}
                  <button className="small secondary" disabled={a.busy || !u.active} onClick={() => void act(async () => { await api(`/users/${u.id}/revoke`, { method: 'POST' }); return `${u.name} was signed out everywhere.`; })}>Revoke sessions</button>
                  {u.id !== me!.id && <ConfirmButton label="Reset password" question={`Reset the password for ${u.name}? Their current password stops working now.`} disabled={a.busy || !u.active} onConfirm={() => void act(async () => { setTemp(await api(`/users/${u.id}/reset-password`, { method: 'POST' })); })} />}
                </div></td>
              </tr>
            ))}</tbody>
          </table></div>
          <Msg error={a.error} ok={a.ok} />
        </Card>
      )}
    </>
  );
}

// Top-level components (not defined inside Users) so inputs keep focus while typing.
function AddEmployee({ isMgmt, vehicles, onCreated }: { isMgmt: boolean; vehicles: any[]; onCreated: (t: Temp) => void }) {
  const roles = isMgmt ? ['cashier', 'warehouse', 'agent', 'management', 'fsr', 'admin'] : ['cashier', 'warehouse'];
  const [f, setF] = useState({ name: '', username: '', role: 'cashier', vehicleId: '' });
  const a = useAction();
  const submit = (e: FormEvent) => {
    e.preventDefault();
    void a.run(async () => {
      const r = await api('/users', { method: 'POST', body: { name: f.name, username: f.username, role: f.role, vehicleId: f.role === 'cashier' ? Number(f.vehicleId) : undefined } });
      onCreated({ username: r.username, tempPassword: r.tempPassword });
      setF({ ...f, name: '', username: '', vehicleId: '' });
      return `Created ${r.role} “${r.username}”.`;
    });
  };
  return (
    <Card title="Add an employee">
      <form className="stack" onSubmit={submit}>
        <div className="row">
          <div><label htmlFor="en">Full name</label><input id="en" value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} required minLength={2} /></div>
          <div><label htmlFor="eu">Username</label><input id="eu" autoCapitalize="none" autoComplete="off" value={f.username} onChange={(e) => setF({ ...f, username: e.target.value })} required minLength={3} placeholder="e.g. selam.t" /></div>
        </div>
        <div className="row">
          <div><label htmlFor="er">Role</label><select id="er" value={f.role} onChange={(e) => setF({ ...f, role: e.target.value, vehicleId: '' })}>{roles.map((r) => <option key={r} value={r}>{ROLE_LABEL[r]}</option>)}</select></div>
          {f.role === 'cashier' && (
            <div><label htmlFor="ev">Vehicle</label>
              <select id="ev" value={f.vehicleId} onChange={(e) => setF({ ...f, vehicleId: e.target.value })} required>
                <option value="">Choose…</option>
                {vehicles.filter((v) => v.active).map((v) => <option key={v.id} value={v.id} disabled={!!v.cashierName}>{v.plate}{v.cashierName ? ` — has ${v.cashierName}` : ''}</option>)}
              </select></div>
          )}
        </div>
        <p className="muted">{isMgmt ? 'You can add any role.' : 'You can add cashiers (on your own vehicles) and warehouse staff.'} A temporary password is generated and shown once.</p>
        <button disabled={a.busy || !f.name.trim() || !f.username.trim() || (f.role === 'cashier' && !f.vehicleId)}>Add employee</button>
        <Msg error={a.error} ok={a.ok} />
      </form>
    </Card>
  );
}

function AddVehicle({ isMgmt, agents, onCreated }: { isMgmt: boolean; agents: any[]; onCreated: () => void }) {
  const [plate, setPlate] = useState('');
  const [agentId, setAgentId] = useState('');
  const a = useAction();
  return (
    <Card title="Add a vehicle">
      <form className="stack" onSubmit={(e) => {
        e.preventDefault();
        void a.run(async () => {
          const r = await api('/vehicles', { method: 'POST', body: { plate, agentId: isMgmt ? Number(agentId) : undefined } });
          setPlate(''); setAgentId(''); onCreated();
          return `Added vehicle ${r.plate}.`;
        });
      }}>
        <div className="row">
          <div><label htmlFor="vp">Plate number</label><input id="vp" value={plate} onChange={(e) => setPlate(e.target.value)} required placeholder="e.g. AA-1234" /></div>
          {isMgmt && <div><label htmlFor="va">Supervising agent</label><select id="va" value={agentId} onChange={(e) => setAgentId(e.target.value)} required><option value="">Choose…</option>{agents.map((g) => <option key={g.id} value={g.id}>{g.name}</option>)}</select></div>}
        </div>
        {!isMgmt && <p className="muted">The vehicle will be assigned to you.</p>}
        <button disabled={a.busy || !plate.trim() || (isMgmt && !agentId)}>Add vehicle</button>
        <Msg error={a.error} ok={a.ok} />
      </form>
    </Card>
  );
}

/** Change name, role or vehicle (management and System Admin). The user's sessions end when access changes. */
function EditUser({ u, vehicles, self, onDone, onCancel }: { u: any; vehicles: any[]; self: boolean; onDone: (msg: string) => void; onCancel: () => void }) {
  const [name, setName] = useState(u.name);
  const [role, setRole] = useState(u.role);
  const [vehicleId, setVehicleId] = useState(u.vehicleId ? String(u.vehicleId) : '');
  const a = useAction();
  const submit = (e: FormEvent) => {
    e.preventDefault();
    void a.run(async () => {
      await api(`/users/${u.id}`, { method: 'PATCH', body: { name: name.trim(), ...(self ? {} : { role }), vehicleId: role === 'cashier' ? Number(vehicleId) : null } });
      onDone(`Saved changes for ${name.trim()}.`);
    });
  };
  return (
    <form className="stack edit-row" onSubmit={submit}>
      <div className="row">
        <div><label htmlFor={`un${u.id}`}>Full name</label><input id={`un${u.id}`} value={name} onChange={(e) => setName(e.target.value)} required minLength={2} /></div>
        <div><label htmlFor={`ur${u.id}`}>Role</label><select id={`ur${u.id}`} value={role} disabled={self} onChange={(e) => setRole(e.target.value)}>{Object.keys(ROLE_LABEL).map((r) => <option key={r} value={r}>{ROLE_LABEL[r]}</option>)}</select></div>
        {role === 'cashier' && <div><label htmlFor={`uv${u.id}`}>Vehicle</label><select id={`uv${u.id}`} value={vehicleId} onChange={(e) => setVehicleId(e.target.value)} required><option value="">Choose…</option>{vehicles.filter((v) => v.active).map((v) => <option key={v.id} value={v.id}>{v.plate}{v.cashierName && v.id !== u.vehicleId ? ` (has ${v.cashierName})` : ''}</option>)}</select></div>}
      </div>
      {role !== u.role && <p className="muted">Changing the role signs {u.name} out everywhere.</p>}
      <div className="row" style={{ flexWrap: 'nowrap' }}>
        <button disabled={a.busy || name.trim().length < 2 || (role === 'cashier' && !vehicleId)}>Save</button>
        <button type="button" className="secondary" onClick={onCancel}>Cancel</button>
      </div>
      <Msg error={a.error} />
    </form>
  );
}
