import { FormEvent, useState } from 'react';
import { NavLink, Navigate, Route, Routes } from 'react-router-dom';
import { Role, useAuth } from './auth';
import { Card, Msg, useAction } from './ui';
import { usePending } from './offline';
import Cashier from './pages/Cashier';
import Trips from './pages/Trips';
import TripDetail from './pages/TripDetail';
import { Loading, Stock } from './pages/Warehouse';
import RestockPage from './pages/Restock';
import Beers from './pages/Beers';
import Dashboard from './pages/Dashboard';
import { Audit, Discrepancies, Permissions } from './pages/Admin';
import Promotions from './pages/Promotions';
import Customers from './pages/Customers';
import Account from './pages/Account';
import Users from './pages/Users';

function Login() {
  const { login } = useAuth();
  const [u, setU] = useState('');
  const [p, setP] = useState('');
  const a = useAction();
  const submit = (e: FormEvent) => { e.preventDefault(); void a.run(() => login(u, p)); };
  return (
    <div className="login">
      <h1 className="brand" style={{ marginBottom: 14 }}>Dash<b>Track</b></h1>
      <Card title="Sign in">
        <form className="stack" onSubmit={submit}>
          <div><label htmlFor="u">Username</label><input id="u" autoComplete="username" value={u} onChange={(e) => setU(e.target.value)} /></div>
          <div><label htmlFor="p">Password</label><input id="p" type="password" autoComplete="current-password" value={p} onChange={(e) => setP(e.target.value)} /></div>
          <button disabled={a.busy || !u || !p}>Sign in</button>
          <Msg error={a.error} />
        </form>
      </Card>
    </div>
  );
}

const NAV: Record<Role, [string, string][]> = {
  cashier: [['/', 'Today']],
  warehouse: [['/', 'Loading'], ['/stock', 'Depot stock'], ['/restock', 'Restock']],
  agent: [['/', 'Trips'], ['/dashboard', 'Dashboard'], ['/restock', 'Restock'], ['/beers', 'Beers & prices'], ['/promotions', 'Promotions'], ['/customers', 'Customers'], ['/discrepancies', 'Discrepancies']],
  management: [['/', 'Dashboard'], ['/trips', 'Trips'], ['/restock', 'Restock'], ['/beers', 'Beers & prices'], ['/promotions', 'Promotions'], ['/customers', 'Customers'], ['/discrepancies', 'Discrepancies'], ['/permissions', 'Agent permissions'], ['/users', 'Users'], ['/audit', 'Audit log']],
};

export default function App() {
  const { user, logout } = useAuth();
  const pend = usePending();
  if (!user) return <Login />;
  if (user.mustChangePassword) return <div className="shell"><Account /></div>; // temporary password: nothing else is reachable
  const home = { cashier: <Cashier />, warehouse: <Loading />, agent: <Trips />, management: <Dashboard /> }[user.role];
  return (
    <div className="shell">
      <div className="topbar">
        <span className="brand">Dash<b>Track</b></span>
        <span className="muted">
          {user.name} · {user.role}
          {user.role === 'cashier' && pend.length > 0 && ` · ${pend.length} pending sync`}{' '}
          <button className="secondary small" onClick={logout}>Sign out</button>
        </span>
      </div>
      <nav className="tabs">
        {[...NAV[user.role], ['/account', 'Account'] as [string, string]].map(([to, label]) => (
          <NavLink key={to} to={to} end>{label}</NavLink>
        ))}
      </nav>
      <Routes>
        <Route path="/" element={home} />
        <Route path="/trips" element={<Trips />} />
        <Route path="/trips/:id" element={<TripDetail />} />
        <Route path="/dashboard" element={<Dashboard />} />
        <Route path="/stock" element={<Stock />} />
        <Route path="/restock" element={<RestockPage />} />
        <Route path="/beers" element={<Beers />} />
        <Route path="/discrepancies" element={<Discrepancies />} />
        <Route path="/audit" element={<Audit />} />
        <Route path="/users" element={<Users />} />
        <Route path="/account" element={<Account />} />
        <Route path="/promotions" element={<Promotions />} />
        <Route path="/customers" element={<Customers />} />
        <Route path="/permissions" element={<Permissions />} />
        <Route path="*" element={<Navigate to="/" />} />
      </Routes>
    </div>
  );
}
