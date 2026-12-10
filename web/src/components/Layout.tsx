import {
  Activity,
  AlertTriangle,
  BarChart3,
  Bell,
  Bookmark,
  CalendarDays,
  FileText,
  FolderKanban,
  Handshake,
  LayoutDashboard,
  LifeBuoy,
  LineChart,
  LogOut,
  type LucideIcon,
  Menu,
  Plane,
  Receipt,
  Users,
  UsersRound,
  Wallet,
  X,
} from 'lucide-react';
import { useEffect, useState } from 'react';
import { NavLink, Navigate, Outlet, useLocation } from 'react-router';
import { APP_NAME, APP_TAGLINE } from '../config';
import { hasRole, isAdmin, useAuth } from '../lib/auth';
import { useExpenseAccess } from '../lib/expense-access';
import { useData } from '../lib/data';
import { formatRoles, Role } from '../lib/types';
import { supabase } from '../lib/supabase';

interface NavItem {
  to: string;
  label: string;
  icon: LucideIcon;
  roles?: Role[];
}

const NAV: NavItem[] = [
  { to: '/', label: 'Dashboard', icon: LayoutDashboard },
  { to: '/calendar', label: 'Calendar', icon: CalendarDays },
  { to: '/travel', label: 'Travel', icon: Plane, roles: ['admin', 'travel_manager', 'team_lead', 'rep'] },
  { to: '/pay', label: 'Pay', icon: Wallet },
  { to: '/invoices', label: 'Invoices', icon: FileText, roles: ['admin'] },
  { to: '/expenses', label: 'Expenses', icon: Receipt },
  { to: '/time-off', label: 'Time Off', icon: CalendarDays },
  { to: '/help-desk', label: 'Help Desk', icon: LifeBuoy },
  { to: '/reports', label: 'Reports', icon: BarChart3, roles: ['admin', 'support', 'rep', 'team_lead'] },
  { to: '/bookings', label: 'Bookings', icon: Bookmark, roles: ['admin', 'support'] },
  { to: '/deals', label: 'Deals', icon: Handshake, roles: ['admin', 'support', 'team_lead'] },
  { to: '/profit-loss', label: 'P&L', icon: LineChart, roles: ['admin'] },
  { to: '/projects', label: 'Projects', icon: FolderKanban, roles: ['admin'] },
  { to: '/people', label: 'People', icon: Users, roles: ['admin'] },
  { to: '/teams', label: 'Teams', icon: UsersRound, roles: ['admin'] },
  { to: '/activity', label: 'Activity', icon: Activity, roles: ['admin'] },
  { to: '/errors', label: 'Errors', icon: AlertTriangle, roles: ['admin'] },
];

export default function Layout() {
  const { me, signOut } = useAuth();
  const { compliance } = useExpenseAccess();
  const { unread } = useData();
  const [open, setOpen] = useState(false);
  const [openErrors, setOpenErrors] = useState(0);
  const [openTickets, setOpenTickets] = useState(0);
  const loc = useLocation();

  useEffect(() => setOpen(false), [loc.pathname]);
  useEffect(() => {
    if (!isAdmin(me)) return;
    const check = () => supabase.from('error_log').select('id', { count: 'exact', head: true }).eq('status', 'open')
      .then(({ count }) => setOpenErrors(count ?? 0));
    const tickets = () => supabase.from('tickets').select('id', { count: 'exact', head: true }).eq('status', 'open')
      .then(({ count }) => setOpenTickets(count ?? 0));
    void tickets();
    const t2 = setInterval(tickets, 60_000);
    void check();
    const t = setInterval(check, 60_000);
    return () => { clearInterval(t); clearInterval(t2); };
  }, [me, loc.pathname]);

  if (!me) return null;
  const locked = compliance?.locked === true;
  const items = NAV.filter((n) => !n.roles || n.roles.some((role) => hasRole(me, role)))
    .filter((n) => !locked || n.to === '/expenses');
  const lockedOut = locked && loc.pathname !== '/expenses' && loc.pathname !== '/account';
  const initials = me.full_name.split(/\s+/).map((s) => s[0]).join('').slice(0, 2).toUpperCase();

  return (
    <div className="shell">
      <header className="topbar">
        <div className="topbar-inner">
          <NavLink to="/" className="brand">
            <span className="brand-mark">{APP_NAME.slice(0, 2).toUpperCase()}</span>
            <span className="brand-text">
              <strong>{APP_NAME}</strong>
              <small className="brand-tag">{APP_TAGLINE}</small>
            </span>
          </NavLink>
          <button
            className="menu-btn"
            aria-label={open ? 'Close menu' : 'Menu'}
            aria-expanded={open}
            onClick={() => setOpen((o) => !o)}
          >
            {open ? <X className="menu-icon" aria-hidden /> : <Menu className="menu-icon" aria-hidden />}
          </button>
          <nav className={`nav ${open ? 'open' : ''}`}>
            <div className="nav-scroll">
              {items.map((n) => {
                const Icon = n.icon;
                return (
                  <NavLink key={n.to} to={n.to} end={n.to === '/'}>
                    <Icon className="nav-icon" aria-hidden />
                    <span className="nav-label">{n.label}</span>
                    {n.to === '/errors' && openErrors > 0 && <span className="count">{openErrors}</span>}
                    {n.to === '/help-desk' && openTickets > 0 && <span className="count">{openTickets}</span>}
                  </NavLink>
                );
              })}
            </div>
            {!locked && (
              <NavLink to="/notifications" className="nav-notify">
                <Bell className="nav-icon" aria-hidden />
                <span className="nav-label">Notifications</span>
                {unread > 0 && <span className="count">{unread}</span>}
              </NavLink>
            )}
            <div className="nav-user">
              <NavLink to="/account" className="user-chip" title="Account settings">
                <span className="avatar">{initials}</span>
                <span className="user-text">
                  <strong>{me.full_name}</strong>
                  <small>{formatRoles(me)}</small>
                </span>
              </NavLink>
              <button className="nav-logout" type="button" onClick={() => void signOut()} aria-label="Sign out">
                <LogOut className="nav-icon" aria-hidden />
                <span className="nav-label">Sign out</span>
              </button>
            </div>
          </nav>
        </div>
      </header>
      <main className="main">
        {compliance && compliance.reminders.length > 0 && (
          <p role="status">An expense week is five or more days overdue. Submit it, or declare no expenses, before access locks at twelve days.</p>
        )}
        {lockedOut ? <Navigate to="/expenses" replace /> : <Outlet />}
      </main>
    </div>
  );
}
