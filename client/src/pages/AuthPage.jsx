import { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { GoogleLogin } from '@react-oauth/google';
import { Alert, Button, Field } from '../design/components';
import { useAuth } from '../context/useAuth';

export default function AuthPage({ signup = false }) {
  const { loginWithGoogle, registerWithCredentials, loginWithCredentials } = useAuth();
  const navigate = useNavigate();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [visible, setVisible] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  async function authenticate(action, confirmEmail = false) {
    setError('');
    setBusy(true);
    try {
      const account = await action();
      navigate('/generate', { replace: true, state: confirmEmail ? { registeredEmail: account.email } : undefined });
    } catch (problem) {
      setError(problem.message || 'Authentication failed. Please try again.');
    } finally {
      setBusy(false);
    }
  }

  function submit(event) {
    event.preventDefault();
    if (busy) return;
    authenticate(
      () => signup ? registerWithCredentials(email.trim(), password) : loginWithCredentials(email.trim(), password),
      signup,
    );
  }

  return <section className="ds-container pp-auth">
    <header className="ds-section-heading"><h1>{signup ? 'Create your account' : 'Log in'}</h1>
      <p>{signup ? 'Use the email you’ll return with. Your account and saved projects will still be here when you sign out.' : 'Use the email you registered with to return to your projects.'}</p>
    </header>
    <div className="ds-spec ds-stack">
      {error && <div role="alert"><Alert tone="error" title={signup ? 'Could not sign up' : 'Could not log in'}>{error}</Alert></div>}
      <form className="ds-stack" onSubmit={submit}>
        <Field label="Email address" type="email" autoComplete="email" required value={email} onChange={(e) => setEmail(e.target.value)} />
        <Field label="Password" type={visible ? 'text' : 'password'} autoComplete={signup ? 'new-password' : 'current-password'} required minLength={signup ? 6 : undefined} hint={signup ? 'Use at least 6 characters.' : undefined} value={password} onChange={(e) => setPassword(e.target.value)} />
        <div className="pp-password"><Button variant="ghost" aria-pressed={visible} onClick={() => setVisible(!visible)}>Show password</Button></div>
        <Button type="submit" busy={busy}>{signup ? 'Sign up' : 'Log in'}</Button>
      </form>
      {import.meta.env.VITE_GOOGLE_CLIENT_ID && <div className="pp-google" inert={busy}>
        <GoogleLogin text={signup ? 'signup_with' : 'signin_with'} onSuccess={({ credential }) => {
          if (credential && !busy) authenticate(() => loginWithGoogle(credential), signup);
          else if (!busy) setError('Google did not return a sign-in credential. Please try again.');
        }} onError={() => setError('Google sign-in failed. Please try again.')} />
      </div>}
      <p>{signup ? 'Already have an account?' : 'New to ProjectPilot?'}{' '}
        <Link className="ds-resource" to={signup ? '/login' : '/signup'}>{signup ? 'Log in' : 'Sign up'}</Link>
      </p>
    </div>
  </section>;
}
