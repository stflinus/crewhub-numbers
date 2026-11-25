import { useEffect, useState } from 'react';
import { NavLink, Outlet, useLocation } from 'react-router-dom';
import { APP_NAME, APP_TAGLINE } from '../config';
import { useAuth } from '../lib/auth';
import { useData } from '../lib/data';
import { Role, ROLE_LABEL } from '../lib/types';
import { supabase } from '../lib/supabase';

interface NavItem { to: string; label: string; roles?: Role[] }

const NAV: NavItem[] = [
  { to: '/', label: 'Dashboard' },
  { to: '/calendar', label: 'Calendar' },
  { to: '/travel', label: 'Travel', roles: ['admin', 'travel_manager', 'team_lead', 'rep'] },
  { to: '/pay', label: 'Pay' },
  { to: '/time-off', label: 'Time Off' },
  { to: '/help-desk', label: 'Help Desk' },
  { to: '/people', label: 'People', roles: ['admin'] },
  { to: '/teams', label: 'Teams', roles: ['admin'] },
  { to: '/activity', label: 'Activity', roles: ['admin'] },
  { to: '/errors', label: 'Errors', roles: ['admin'] },
];

export default function Layout() {
  const { me, signOut } = useAuth();
  const { unread } = useData();
  const [open, setOpen] = useState(false);
  const [openErrors, setOpenErrors] = useState(0);
  const [openTickets, setOpenTickets] = useState(0);
  const loc = useLocation();

  useEffect(() => setOpen(false), [loc.pathname]);
  useEffect(() => {
    if (me?.role !== 'admin') return;
    const check = () => supabase.from('error_log').select('id', { count: 'exact', head: true }).eq('status', 'open')
      .then(({ count }) => setOpenErrors(count ?? 0));
    const tickets = () => supabase.from('tickets').select('id', { count: 'exact', head: true }).eq('status', 'open')
      .then(({ count }) => setOpenTickets(count ?? 0));
    void tickets();
    const t2 = setInterval(tickets, 60_000);
    void check();
    const t = setInterval(check, 60_000);
    return () => { clearInterval(t); clearInterval(t2); };
  }, [me?.role, loc.pathname]);

  if (!me) return null;
  const items = NAV.filter((n) => !n.roles || n.roles.includes(me.role));
  const initials = me.full_name.split(/\s+/).map((s) => s[0]).join('').slice(0, 2).toUpperCase();

  return (
    <div className="shell">
      <header className="topbar">
        <div className="topbar-inner">
          <NavLink to="/" className="brand">
            <span className="brand-mark">{APP_NAME.slice(0, 2).toUpperCase()}</span>
            <span className="brand-text">
              <strong>{APP_NAME}</strong>
              <small>{APP_TAGLINE}</small>
            </span>
          </NavLink>
          <button className="menu-btn" aria-label="Menu" aria-expanded={open} onClick={() => setOpen((o) => !o)}>
            <span /><span /><span />
          </button>
          <nav className={`nav ${open ? 'open' : ''}`}>
            {items.map((n) => (
              <NavLink key={n.to} to={n.to} end={n.to === '/'}>
                {n.label}
                {n.to === '/errors' && openErrors > 0 && <span className="count">{openErrors}</span>}
                {n.to === '/help-desk' && openTickets > 0 && <span className="count">{openTickets}</span>}
              </NavLink>
            ))}
            <NavLink to="/notifications" className="nav-notify">
              Notifications{unread > 0 && <span className="count">{unread}</span>}
            </NavLink>
            <div className="nav-user">
              <NavLink to="/account" className="user-chip" title="Account settings">
                <span className="avatar">{initials}</span>
                <span className="user-text">
                  <strong>{me.full_name}</strong>
                  <small>{ROLE_LABEL[me.role]}</small>
                </span>
              </NavLink>
              <button className="btn btn-ghost btn-sm" onClick={() => void signOut()}>Sign out</button>
            </div>
          </nav>
        </div>
      </header>
      <main className="main">
        <Outlet />
      </main>
    </div>
  );
}
