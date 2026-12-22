import { Link, Outlet, useLocation } from 'react-router-dom';
import { Alert } from '../design/components';
import { useAuth } from '../context/useAuth';
import './public.css';

export default function PublicLayout() {
  const { user } = useAuth();
  const location = useLocation();
  return <div className="ds pp-public">
    <a className="ds-skip" href="#public-main">Skip to content</a>
    <main id="public-main">
      {location.state?.signedOut && !user && <div className="ds-container pp-notice" role="status">
        <Alert tone="success" title="Signed out">Your account and saved projects are still available. Sign in again with the same email to find them.</Alert>
      </div>}
      <Outlet />
    </main>
    <footer className="ds-container ds-footer"><Link to="/">ProjectPilot</Link><nav aria-label="Legal and support">
      <Link to="/terms">Terms</Link><Link to="/privacy">Privacy</Link><Link to="/refund">Refunds</Link><Link to="/contact">Contact</Link>
    </nav></footer>
  </div>;
}
