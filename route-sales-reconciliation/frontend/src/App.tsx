import { FormEvent, ReactElement, useEffect, useRef, useState } from 'react';
import { matchPath, NavLink, Navigate, Route, Routes, useLocation } from 'react-router-dom';
import { apiPage } from './api';
import { Icon } from './icons';
import { Role, useAuth } from './auth';
import { flush, usePending, useSyncing } from './offline';
import { APP_NAME, ConfirmButton, Msg, ROLE_LABEL, useAction, useOnline, usePageTitle } from './ui';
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
import { FsrSales, FsrTrip, FsrRankings } from './pages/FsrSales';
import FsrPlan from './pages/FsrPlan';
import { FeedbackInbox, FsrFeedback } from './pages/Feedback';
import SystemInfo from './pages/System';

function Brand({ compact = false }: { compact?: boolean }) {
  return (
    <span className="brand">
      <span className="brand-mark" aria-hidden="true">RS</span>
      {!compact && <span className="brand-text"><span className="brand-name">Route Sales</span><span className="brand-sub">Cash Reconciliation · Dashen</span></span>}
    </span>
  );
}

function Login() {
  const { login } = useAuth();
  const [u, setU] = useState('');
  const [p, setP] = useState('');
  const a = useAction();
  usePageTitle('Sign in');
  const submit = (e: FormEvent) => { e.preventDefault(); void a.run(() => login(u.trim(), p)); };
  return (
    <div className="login-page">
      <aside className="login-hero" aria-hidden="true">
        <Brand />
        <div>
          <h2>Every route, every dozen, every birr accounted for.</h2>
          <p>Trip planning, offline route sales, two-way reconciliation and restocking for distributors of Dashen Brewery Company.</p>
        </div>
        <ul className="login-points">
          <li>Money check and stock check for every vehicle, every day</li>
          <li>Works on the road without a connection</li>
          <li>Each role sees exactly what it needs</li>
        </ul>
      </aside>
      <main className="login-main" id="main">
        <div className="login-box">
          <div className="login-brand-mobile"><Brand /></div>
          <h1>Sign in</h1>
          <p className="muted">{APP_NAME} for Dashen Brewery Company</p>
          <form className="stack" onSubmit={submit} noValidate>
            <div><label htmlFor="u">Username</label><input id="u" autoComplete="username" autoCapitalize="none" value={u} onChange={(e) => setU(e.target.value)} required /></div>
            <div><label htmlFor="p">Password</label><input id="p" type="password" autoComplete="current-password" value={p} onChange={(e) => setP(e.target.value)} required /></div>
            <button className="block" disabled={a.busy || !u.trim() || !p}>{a.busy ? 'Signing in…' : 'Sign in'}</button>
            <Msg error={a.error} />
          </form>
        </div>
      </main>
    </div>
  );
}

type Screen = { path: string; label?: string; title: string; subtitle?: string; icon?: string; group?: string; element: ReactElement; badge?: 'feedback' };

/**
 * Role-based navigation (FR-02, NFR-12). Each role gets only its own screens, grouped in the sidebar:
 * other paths are not registered for that role at all, so typing an address of another role's screen
 * leads home. The server enforces the same rules on every request (NFR-03).
 */
function screensFor(role: Role, perms: string[]): Screen[] {
  const account: Screen = { path: '/account', title: 'Account', subtitle: 'Change your password', element: <Account /> };
  const trip: Screen = { path: '/trips/:id', title: 'Trip', subtitle: 'Plan, checks, expenses, route and sales of one vehicle-day', element: <TripDetail /> };
  const business = (home: 'dashboard' | 'trips'): Screen[] => [
    { path: home === 'dashboard' ? '/' : '/dashboard', label: 'Dashboard', title: 'Dashboard', subtitle: 'Fleet status today and sales rankings', icon: 'dashboard', group: 'Overview', element: <Dashboard /> },
    { path: home === 'trips' ? '/' : '/trips', label: 'Trips', title: 'Trips', subtitle: 'Plan vehicles, follow the day and open reconciliations', icon: 'truck', group: 'Operations', element: <Trips /> },
    trip,
    { path: '/restock', label: 'Restock', title: 'Restock', subtitle: 'Requests from the warehouse to Dashen Brewery Company', icon: 'restock', group: 'Operations', element: <RestockPage /> },
    { path: '/feedback', label: 'Customer feedback', title: 'Customer feedback', subtitle: 'What the FSR heard on customer visits', icon: 'chat', group: 'Sales & customers', element: <FeedbackInbox />, badge: 'feedback' },
    { path: '/customers', label: 'Customers', title: 'Customers', subtitle: 'Review customer records and merge duplicates', icon: 'users', group: 'Sales & customers', element: <Customers /> },
    { path: '/discrepancies', label: 'Discrepancies', title: 'Discrepancy history', subtitle: 'Every money and stock mismatch with its reason', icon: 'alert', group: 'Sales & customers', element: <Discrepancies /> },
    { path: '/beers', label: 'Beers & prices', title: 'Beers and prices', subtitle: 'Beer types and versioned prices per dozen', icon: 'tag', group: 'Catalog', element: <Beers /> },
    { path: '/promotions', label: 'Promotions', title: 'Promotions', subtitle: 'Temporary prices for one beer type', icon: 'percent', group: 'Catalog', element: <Promotions /> },
  ];
  switch (role) {
    case 'cashier':
      return [{ path: '/', label: 'Today', title: 'Today', subtitle: 'Your vehicle, sales, expenses and end of day', icon: 'truck', group: 'My route', element: <Cashier /> }, account];
    case 'warehouse':
      return [
        { path: '/', label: 'Loading', title: 'Loading', subtitle: 'Record what actually goes on each truck', icon: 'truck', group: 'Warehouse', element: <Loading /> },
        { path: '/stock', label: 'Depot stock', title: 'Depot stock', subtitle: 'Dozens in the warehouse per beer type', icon: 'box', group: 'Warehouse', element: <Stock /> },
        { path: '/restock', label: 'Restock', title: 'Restock', subtitle: 'Request a truck and confirm deliveries', icon: 'restock', group: 'Warehouse', element: <RestockPage /> },
        account,
      ];
    case 'agent':
      return [
        ...business('trips'),
        ...(perms.includes('employee.add') || perms.includes('vehicle.add')
          ? [{ path: '/users', label: 'Team', title: 'Team', subtitle: 'Cashiers, warehouse staff and vehicles you manage', icon: 'users', group: 'Administration', element: <Users /> }]
          : []),
        account,
      ];
    case 'management':
      return [
        ...business('dashboard'),
        { path: '/users', label: 'Users & vehicles', title: 'Users and vehicles', subtitle: 'Accounts, roles, sessions and the fleet', icon: 'users', group: 'Administration', element: <Users /> },
        { path: '/permissions', label: 'Agent privileges', title: 'Agent privileges', subtitle: 'What each agent may change', icon: 'shield', group: 'Administration', element: <Permissions /> },
        { path: '/audit', label: 'Audit log', title: 'Audit log', subtitle: 'Who changed what, and when', icon: 'log', group: 'Administration', element: <Audit /> },
        account,
      ];
    case 'fsr':
      return [
        { path: '/', label: 'Confirmed sales', title: 'Confirmed sales', subtitle: 'Trips the agent has reconciled', icon: 'receipt', group: 'Sales', element: <FsrSales /> },
        { path: '/sales/:id', title: 'Confirmed trip', subtitle: 'Sales by beer type, customer and line', element: <FsrTrip /> },
        { path: '/rankings', label: 'Rankings', title: 'Rankings', subtitle: 'Top customers, beer types and vehicles (confirmed trips)', icon: 'chart', group: 'Sales', element: <FsrRankings /> },
        { path: '/plan', label: 'Plan trips', title: 'Plan trips', subtitle: 'Plan a vehicle-day; the agent can adjust it until loading', icon: 'calendar', group: 'Field work', element: <FsrPlan /> },
        { path: '/feedback', label: 'Customer feedback', title: 'Customer feedback', subtitle: 'Record what customers tell you, even offline', icon: 'chat', group: 'Field work', element: <FsrFeedback /> },
        account,
      ];
    case 'admin':
      return [
        { path: '/', label: 'Users & vehicles', title: 'Users and vehicles', subtitle: 'Accounts, roles, sessions and the fleet', icon: 'users', group: 'Administration', element: <Users /> },
        { path: '/system', label: 'System', title: 'System', subtitle: 'Versions, settings and database migrations', icon: 'server', group: 'Administration', element: <SystemInfo /> },
        account,
      ];
  }
}

function Page({ s }: { s: Screen }) {
  usePageTitle(s.title);
  return (
    <main id="main" tabIndex={-1} className="content">
      <header className="page-head">
        <h1>{s.title}</h1>
        {s.subtitle && <p>{s.subtitle}</p>}
      </header>
      {s.element}
    </main>
  );
}

/** Shown to roles that record entries offline (cashier, FSR): connection, pending entries, sync now. */
function SyncStatus() {
  const online = useOnline();
  const pend = usePending();
  const syncing = useSyncing();
  const rejected = pend.filter((p) => p.error).length;
  const waiting = pend.length - rejected;
  const tone = !online ? 'offline' : rejected ? 'bad' : waiting ? 'warn' : 'ok';
  const text = !online
    ? `Offline${waiting ? ` · ${waiting} waiting to sync` : ''}`
    : syncing ? 'Syncing…'
    : rejected ? `${rejected} rejected${waiting ? ` · ${waiting} waiting` : ''}`
    : waiting ? `${waiting} waiting to sync` : 'All synced';
  return (
    <span className={`sync-pill ${tone}`} role="status" aria-live="polite">
      <span className="dot" aria-hidden="true" />{text}
      {online && waiting > 0 && !syncing && <button type="button" className="small secondary" onClick={() => void flush()}>Sync now</button>}
    </span>
  );
}

/** Count of feedback still marked "new" (agent and management sidebar badge). */
function useNewFeedback(enabled: boolean) {
  const [n, setN] = useState(0);
  const loc = useLocation();
  useEffect(() => {
    if (!enabled) return;
    const load = () => apiPage('/feedback?status=new&limit=1').then((r) => setN(r.total)).catch(() => undefined);
    void load();
    const t = setInterval(load, 60000);
    return () => clearInterval(t);
  }, [enabled, loc.pathname]);
  return n;
}

function UserMenu({ onSignOut, waiting }: { onSignOut: () => void; waiting: number }) {
  const { user } = useAuth();
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent | KeyboardEvent) => {
      if (e instanceof KeyboardEvent ? e.key === 'Escape' : !ref.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener('mousedown', close);
    document.addEventListener('keydown', close);
    return () => { document.removeEventListener('mousedown', close); document.removeEventListener('keydown', close); };
  }, [open]);
  const initials = user!.name.split(' ').map((w) => w[0]).slice(0, 2).join('').toUpperCase();
  return (
    <div className="user-menu" ref={ref}>
      <button type="button" className="user-btn" aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen(!open)}>
        <span className="avatar" aria-hidden="true">{initials}</span>
        <span className="user-btn-text"><span className="user-name">{user!.name}</span><span className="user-role">{ROLE_LABEL[user!.role]}</span></span>
        <Icon name="chevron" size={16} />
      </button>
      {open && (
        <div className="menu" role="menu">
          <div className="menu-head"><strong>{user!.name}</strong><span>{ROLE_LABEL[user!.role]}</span></div>
          <NavLink role="menuitem" to="/account" onClick={() => setOpen(false)}><Icon name="user" /> Account and password</NavLink>
          {waiting > 0
            ? <div className="menu-confirm"><ConfirmButton className="menu-item" label="Sign out" question={`${waiting} entr${waiting === 1 ? 'y has' : 'ies have'} not been sent yet. They stay on this device and are sent when you sign in again.`} confirmLabel="Sign out anyway" onConfirm={onSignOut} /></div>
            : <button role="menuitem" type="button" className="menu-item" onClick={onSignOut}><Icon name="logout" /> Sign out</button>}
        </div>
      )}
    </div>
  );
}

export default function App() {
  const { user, logout } = useAuth();
  const pend = usePending();
  const loc = useLocation();
  const [drawer, setDrawer] = useState(false);
  const isInbox = user?.role === 'agent' || user?.role === 'management';
  const newFeedback = useNewFeedback(!!user && !user.mustChangePassword && isInbox);
  useEffect(() => { setDrawer(false); }, [loc.pathname]);
  useEffect(() => {
    if (!drawer) return;
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') setDrawer(false); };
    document.addEventListener('keydown', esc);
    return () => document.removeEventListener('keydown', esc);
  }, [drawer]);
  if (!user) return <Login />;
  if (user.mustChangePassword) return <div className="forced"><main id="main" className="content"><Account /></main></div>; // temporary password: nothing else is reachable
  const screens = screensFor(user.role, user.permissions ?? []);
  const offlineRole = user.role === 'cashier' || user.role === 'fsr';
  const waiting = pend.filter((p) => !p.error).length;
  const groups = [...new Set(screens.filter((x) => x.label).map((x) => x.group!))];
  const current = screens.find((x) => x.path !== '/' && matchPath(x.path, loc.pathname)) ?? screens.find((x) => x.path === loc.pathname) ?? screens[0];
  return (
    <div className={`app${drawer ? ' drawer-open' : ''}`}>
      <a className="skip-link" href="#main">Skip to content</a>
      <aside className="sidebar" id="sidebar">
        <div className="sidebar-top">
          <Brand />
          <button type="button" className="icon-btn drawer-close" aria-label="Close menu" onClick={() => setDrawer(false)}><Icon name="close" /></button>
        </div>
        <nav aria-label="Main">
          {groups.map((g) => (
            <div className="nav-group" key={g}>
              <div className="nav-group-label">{g}</div>
              {screens.filter((x) => x.label && x.group === g).map((x) => (
                <NavLink key={x.path} to={x.path} end={x.path === '/'} className="nav-item">
                  <Icon name={x.icon ?? 'dashboard'} />
                  <span>{x.label}</span>
                  {x.badge === 'feedback' && newFeedback > 0 && <span className="nav-count" aria-label={`${newFeedback} new`}>{newFeedback}</span>}
                </NavLink>
              ))}
            </div>
          ))}
        </nav>
        <div className="sidebar-foot">{APP_NAME}<br />Dashen Brewery Company · v1.0</div>
      </aside>
      <div className="scrim" aria-hidden="true" onClick={() => setDrawer(false)} />
      <div className="main-col">
        <header className="topbar">
          <button type="button" className="icon-btn menu-btn" aria-label="Menu" aria-controls="sidebar" aria-expanded={drawer} onClick={() => setDrawer(true)}><Icon name="menu" size={22} /></button>
          <div className="crumb"><span className="crumb-role">{ROLE_LABEL[user.role]}</span><span className="crumb-sep" aria-hidden="true">/</span><span>{current.title}</span></div>
          <div className="topbar-right">
            {offlineRole && <SyncStatus />}
            <UserMenu onSignOut={logout} waiting={offlineRole ? waiting : 0} />
          </div>
        </header>
        <Routes location={loc}>
          {screens.map((x) => <Route key={x.path} path={x.path} element={<Page s={x} />} />)}
          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
      </div>
    </div>
  );
}
