import { useState } from 'react';
import { Link, NavLink, useLocation, useNavigate } from 'react-router-dom';
import { Layers3, Menu, Moon, Sun, X } from 'lucide-react';
import { useAuth } from '../context/useAuth';
import { Alert, Button } from '../design/components';
import './navbar.css';

function Avatar({ user }) {
  const [broken, setBroken] = useState(false);
  return !broken && user.picture
    ? <img className="pp-nav-avatar" src={user.picture} alt="" referrerPolicy="no-referrer" onError={() => setBroken(true)} />
    : <span aria-hidden="true">{(user.name || user.email || '?')[0].toUpperCase()}</span>;
}

function closeMenuOnEscape(event) {
  if (event.key === 'Escape' && event.currentTarget.open) {
    event.currentTarget.open = false;
    event.currentTarget.querySelector('summary')?.focus();
  }
}

export default function Navbar() {
  const { user, loading, logout } = useAuth();
  const [theme, setTheme] = useState(() => document.documentElement.dataset.ppTheme || 'dark');
  const [signingOut, setSigningOut] = useState(false);
  const [logoutError, setLogoutError] = useState('');
  const navigate = useNavigate();
  const location = useLocation();
  const registeredEmail = location.state?.registeredEmail;

  function toggleTheme() {
    const next = theme === 'dark' ? 'light' : 'dark';
    document.documentElement.dataset.ppTheme = next;
    setTheme(next);
    try { localStorage.setItem('projectpilot-theme', next); } catch { /* Applies for this visit. */ }
  }

  async function handleLogout(event) {
    if (signingOut) return;
    event.currentTarget.closest('details').open = false;
    setSigningOut(true);
    setLogoutError('');
    try {
      await logout();
      navigate('/', { replace: true, state: { signedOut: true } });
    } catch {
      setLogoutError('Could not sign out. Please try again.');
    } finally {
      setSigningOut(false);
    }
  }

  function dismissSignup() {
    navigate(location.pathname + location.search + location.hash, { replace: true, state: null });
  }

  return <header className="ds ds-header pp-app-header">
    <div className="ds-container ds-nav pp-app-nav">
      <Link to="/" className="ds-brand" aria-label="ProjectPilot home"><Layers3 size={21} aria-hidden="true" /><span>ProjectPilot</span></Link>
      <nav className="ds-nav-links" aria-label="Workspace">
        <NavLink to="/generate">Generate</NavLink>
        {user ? <NavLink to="/saved">My Projects</NavLink> : <>
          <Link to="/#how-it-works">How it works</Link>
          <Link to="/#pricing">Pricing</Link>
        </>}
      </nav>
      <div className="ds-nav-actions">
        <Button variant="ghost" aria-label="Light theme" aria-pressed={theme === 'light'} onClick={toggleTheme}>
          {theme === 'dark' ? <Sun size={18} /> : <Moon size={18} />}
        </Button>
        {!loading && (user ? (
          <details className="ds-menu pp-profile" key={`account-${location.key}`} onKeyDown={closeMenuOnEscape}>
            <summary aria-label="Account menu"><Avatar key={user.picture} user={user} /></summary>
            <div className="ds-stack">
              <div className="pp-profile-identity"><strong>{user.name}</strong><small>{user.email}</small></div>
              <Link to="/generate">Generate</Link><Link to="/saved">My Projects</Link>
              <Button variant="outline" busy={signingOut} onClick={handleLogout}>Sign out</Button>
            </div>
          </details>
        ) : (
          <nav className="ds-nav-actions" aria-label="Account">
            <Link className="ds-button ghost" to="/login">Log in</Link>
            <Link className="ds-button primary" to="/signup">Sign up</Link>
          </nav>
        ))}
        {!loading && !user && <details className="ds-menu ds-mobile pp-mobile-nav" key={`guest-${location.key}`} onKeyDown={closeMenuOnEscape}>
          <summary aria-label="Navigation menu"><Menu size={18} /></summary>
          <nav aria-label="Mobile workspace">
            <NavLink to="/generate">Generate</NavLink>
            <Link to="/#how-it-works">How it works</Link><Link to="/#pricing">Pricing</Link>
          </nav>
        </details>}
      </div>
    </div>
    {registeredEmail && user?.email === registeredEmail && <div className="ds-container pp-nav-notice">
      <div role="status"><Alert tone="success" title="Account ready">Use <strong>{registeredEmail}</strong> when you return to sign in and find your saved projects.</Alert></div>
      <Button variant="ghost" aria-label="Dismiss signup confirmation" onClick={dismissSignup}><X size={16} /></Button>
    </div>}
    {logoutError && <div className="ds-container pp-nav-notice"><div role="alert"><Alert tone="error" title={logoutError} /></div></div>}
  </header>;
}
