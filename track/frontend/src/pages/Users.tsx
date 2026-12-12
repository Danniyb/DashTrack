import { useCallback, useEffect, useState } from 'react';
import { api } from '../api';
import { useAuth } from '../auth';
import { Badge, Card, Msg, useAction } from '../ui';

export default function Users() {
  const { user: me } = useAuth();
  const [rows, setRows] = useState<any[]>([]);
  const [temp, setTemp] = useState<{ username: string; tempPassword: string } | null>(null);
  const a = useAction();
  const load = useCallback(async () => setRows(await api('/users')), []);
  useEffect(() => { void load(); }, [load]);
  const act = (fn: () => Promise<string | void>) => a.run(async () => { const m = await fn(); await load(); return m; });
  return (
    <>
      {temp && (
        <div className="banner" role="status">
          <strong>Temporary password for {temp.username}:</strong> <code style={{ fontSize: '1.1rem', userSelect: 'all' }}>{temp.tempPassword}</code>
          <p style={{ margin: '6px 0 0' }}>Shown once. Give it to them in person; they must choose their own at next sign-in. <button className="small secondary" onClick={() => setTemp(null)}>Done</button></p>
        </div>
      )}
      <Card title="Users and sessions">
        <p className="muted">Deactivating a user (or revoking sessions) signs them out on their very next action. Nothing is deleted. New accounts are still created with <code>npm run admin</code>.</p>
        <div className="scroll"><table>
          <thead><tr><th>Name</th><th>Role</th><th>Status</th><th /></tr></thead>
          <tbody>{rows.map((u) => (
            <tr key={u.id} data-user={u.username}>
              <td>{u.name}<div className="muted">{u.username}{u.vehicle ? ` · ${u.vehicle}` : ''}</div></td>
              <td>{u.role}</td>
              <td>{u.active ? <Badge tone="ok">active</Badge> : <Badge tone="bad">inactive</Badge>} {!!u.mustChangePassword && <Badge tone="warn">must change password</Badge>}</td>
              <td><div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                {u.id !== me!.id && <button className="small secondary" disabled={a.busy} onClick={() => { if (u.active && !confirm(`Deactivate ${u.name}? They are signed out immediately.`)) return; void act(async () => { await api(`/users/${u.id}/active`, { method: 'POST', body: { active: !u.active } }); }); }}>{u.active ? 'Deactivate' : 'Reactivate'}</button>}
                <button className="small secondary" disabled={a.busy || !u.active} onClick={() => void act(async () => { await api(`/users/${u.id}/revoke`, { method: 'POST' }); return `${u.name} was signed out everywhere.`; })}>Revoke sessions</button>
                {u.id !== me!.id && <button className="small secondary" disabled={a.busy || !u.active} onClick={() => { if (!confirm(`Reset the password for ${u.name}? Their current password stops working now.`)) return; void act(async () => { setTemp(await api(`/users/${u.id}/reset-password`, { method: 'POST' })); }); }}>Reset password</button>}
              </div></td>
            </tr>
          ))}</tbody>
        </table></div>
        <Msg error={a.error} ok={a.ok} />
      </Card>
    </>
  );
}
