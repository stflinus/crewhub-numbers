import { ReactNode } from 'react';
import { Navigate, Route, Routes } from 'react-router';
import Layout from './components/Layout';
import { Spinner, Toasts } from './components/ui';
import { APP_NAME } from './config';
import { hasRole, useAuth } from './lib/auth';
import { DataProvider } from './lib/data';
import { ExpenseAccessProvider } from './lib/expense-access';
import { configured } from './lib/supabase';
import { Role } from './lib/types';
import Account from './pages/Account';
import Bookings from './pages/Bookings';
import Activity from './pages/Activity';
import CalendarPage from './pages/Calendar';
import Dashboard from './pages/Dashboard';
import Deals from './pages/Deals';
import Expenses from './pages/Expenses';
import Errors from './pages/Errors';
import HelpDesk, { TicketDetail } from './pages/HelpDesk';
import Login, { ForgotPassword, SetPassword } from './pages/Login';
import Notifications from './pages/Notifications';
import Invoices from './pages/Invoices';
import Pay from './pages/Pay';
import ProfitLoss from './pages/ProfitLoss';
import People from './pages/People';
import Projects from './pages/Projects';
import Reports from './pages/Reports';
import Teams from './pages/Teams';
import TimeOffPage from './pages/TimeOff';
import Travel from './pages/Travel';
import TripDetail from './pages/TripDetail';

function Only({ roles, children }: { roles: Role[]; children: ReactNode }) {
  const { me } = useAuth();
  if (!me || !roles.some((role) => hasRole(me, role))) return <Navigate to="/" replace />;
  return <>{children}</>;
}

export default function App() {
  const { loading, session, me, recovery, signOut } = useAuth();

  if (!configured) {
    return (
      <div className="center-screen">
        <div className="auth-card">
          <h1>{APP_NAME} isn't connected yet</h1>
          <p>Add the Supabase URL and key to the <code>.env</code> file and rebuild. See SETUP.md, step 4.</p>
        </div>
      </div>
    );
  }

  if (loading) return <div className="center-screen"><Spinner /></div>;

  if (!session) {
    return (
      <>
        <Routes>
          <Route path="/forgot-password" element={<ForgotPassword />} />
          <Route path="*" element={<Login />} />
        </Routes>
        <Toasts />
      </>
    );
  }

  if (recovery) return (<><SetPassword /><Toasts /></>);

  if (!me) {
    return (
      <div className="center-screen">
        <div className="auth-card">
          <h1>No access</h1>
          <p>This login isn't linked to an active person in {APP_NAME}. Ask an administrator to check your account.</p>
          <button className="btn" onClick={() => void signOut()}>Sign out</button>
        </div>
      </div>
    );
  }

  return (
    <DataProvider>
      <ExpenseAccessProvider>
      <Routes>
        <Route element={<Layout />}>
          <Route index element={<Dashboard />} />
          <Route path="calendar" element={<CalendarPage />} />
          <Route path="travel" element={<Only roles={['admin', 'travel_manager', 'team_lead', 'rep']}><Travel /></Only>} />
          <Route path="travel/:id" element={<Only roles={['admin', 'travel_manager', 'team_lead', 'rep']}><TripDetail /></Only>} />
          <Route path="pay" element={<Pay />} />
          <Route path="invoices" element={<Only roles={['admin']}><Invoices /></Only>} />
          <Route path="expenses" element={<Expenses />} />
          <Route path="time-off" element={<TimeOffPage />} />
          <Route path="help-desk" element={<HelpDesk />} />
          <Route path="help-desk/:id" element={<TicketDetail />} />
          <Route path="reports" element={<Only roles={['admin', 'support', 'rep', 'team_lead']}><Reports /></Only>} />
          <Route path="deals" element={<Only roles={['admin', 'support', 'team_lead']}><Deals /></Only>} />
          <Route path="bookings" element={<Only roles={['admin', 'support']}><Bookings /></Only>} />
          <Route path="profit-loss" element={<Only roles={['admin']}><ProfitLoss /></Only>} />
          <Route path="projects" element={<Only roles={['admin']}><Projects /></Only>} />
          <Route path="people" element={<Only roles={['admin']}><People /></Only>} />
          <Route path="teams" element={<Only roles={['admin']}><Teams /></Only>} />
          <Route path="activity" element={<Only roles={['admin']}><Activity /></Only>} />
          <Route path="errors" element={<Only roles={['admin']}><Errors /></Only>} />
          <Route path="notifications" element={<Notifications />} />
          <Route path="account" element={<Account />} />
          <Route path="set-password" element={<Navigate to="/" replace />} />
          <Route path="*" element={<div className="card"><div className="card-body"><h2>Page not found</h2></div></div>} />
        </Route>
      </Routes>
      </ExpenseAccessProvider>
      <Toasts />
    </DataProvider>
  );
}
