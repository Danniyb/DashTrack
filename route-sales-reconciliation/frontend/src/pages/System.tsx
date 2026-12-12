import { api } from '../api';
import { Card, Loaded, useLoad } from '../ui';

/** System Admin: read-only system information. Settings are changed in the server configuration (.env). */
export default function SystemInfo() {
  const s = useLoad(() => api('/system'), []);
  return (
    <Loaded s={s}>
      {(d: any) => (
        <>
          <Card title="Version and status">
            <table><tbody>
              <tr><th scope="row">Application version</th><td>{d.appVersion}</td></tr>
              <tr><th scope="row">Environment</th><td>{d.environment}</td></tr>
              <tr><th scope="row">Server (Node.js)</th><td>{d.nodeVersion}</td></tr>
              <tr><th scope="row">Database</th><td>{d.databaseVersion}</td></tr>
            </tbody></table>
          </Card>
          <Card title="Settings">
            <p className="muted">Set in the server configuration file (.env) and applied when the server restarts.</p>
            <table><tbody>
              <tr><th scope="row">Company time zone</th><td>{d.settings.timezone}</td></tr>
              <tr><th scope="row">Unusual expense threshold (ETB)</th><td>{d.settings.expenseFlagThreshold}</td></tr>
              <tr><th scope="row">Session length</th><td>{d.settings.sessionHours} hours</td></tr>
              <tr><th scope="row">Sign-in lockout</th><td>{d.settings.loginLockout}</td></tr>
              <tr><th scope="row">Sign-in rate limit</th><td>{d.settings.loginRateLimit}</td></tr>
            </tbody></table>
          </Card>
          <Card title="Accounts and vehicles">
            <table>
              <thead><tr><th>Role</th><th className="num">Active</th><th className="num">Inactive</th></tr></thead>
              <tbody>
                {d.accounts.map((r: any) => <tr key={r.role}><td>{r.role}</td><td className="num">{r.active}</td><td className="num">{r.inactive}</td></tr>)}
                <tr><td>vehicles</td><td className="num">{d.vehicles.active}</td><td className="num">{d.vehicles.inactive}</td></tr>
              </tbody>
            </table>
          </Card>
          <Card title="Database migrations">
            <table><tbody>{d.migrations.map((m: any) => <tr key={m.id}><td>{m.id}</td><td className="muted">{m.description}</td><td className="muted">{new Date(m.appliedAt).toLocaleString()}</td></tr>)}</tbody></table>
          </Card>
        </>
      )}
    </Loaded>
  );
}
