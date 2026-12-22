import { useCallback, useEffect, useRef, useState } from 'react';

import { AuthContext } from './useAuth';

const API = import.meta.env.VITE_API_URL;
const LOGOUT_EVENT = 'projectpilot:logout';

function purgeLegacyDeepDives() {
  try {
    Object.keys(localStorage)
      .filter((k) => k.startsWith('pp_dd_'))
      .forEach((k) => localStorage.removeItem(k));
  } catch { /* Local storage may be unavailable. */ }
}

function clearLocalCaches({ clearHandoff = false } = {}) {
  purgeLegacyDeepDives();
  try {
    sessionStorage.removeItem('pp_generations_cache');
    if (clearHandoff) {
      sessionStorage.removeItem('pp_projects');
      sessionStorage.removeItem('pp_profile');
    }
  } catch { /* Session storage may be unavailable. */ }
}

export function AuthProvider({ children }) {
  const [user, setUser] = useState(null);
  const [loading, setLoading] = useState(true);
  const [sessionExpired, setSessionExpired] = useState(false);
  const [sessionCheckFailed, setSessionCheckFailed] = useState(false);
  const sessionVersion = useRef(0);
  const logoutChannel = useRef(null);

  const finishLogout = useCallback(() => {
    sessionVersion.current += 1;
    clearLocalCaches({ clearHandoff: true });
    setUser(null);
    setLoading(false);
    setSessionExpired(false);
    setSessionCheckFailed(false);
  }, []);

  useEffect(() => {
    function receiveStorageLogout(event) {
      if (event.key === LOGOUT_EVENT && event.newValue === 'logout') finishLogout();
    }

    window.addEventListener('storage', receiveStorageLogout);
    try {
      if (typeof window.BroadcastChannel === 'function') {
        const channel = new window.BroadcastChannel(LOGOUT_EVENT);
        channel.onmessage = (event) => { if (event.data === 'logout') finishLogout(); };
        logoutChannel.current = channel;
      }
    } catch { /* The storage listener still works when a channel cannot open. */ }

    return () => {
      window.removeEventListener('storage', receiveStorageLogout);
      logoutChannel.current?.close();
      logoutChannel.current = null;
    };
  }, [finishLogout]);

  // Ignore a late response from a request started before a sign-in or sign-out.
  const sessionFetch = useCallback(async (path, options) => {
    const version = sessionVersion.current;
    const response = await fetch(API + path, { ...options, credentials: 'include' });
    if (!options?.signal?.aborted && version === sessionVersion.current && response.status === 401) {
      sessionVersion.current += 1;
      clearLocalCaches();
      setUser(null);
      setSessionExpired(true);
      setSessionCheckFailed(false);
    }
    return response;
  }, []);

  // The JWT now lives in an httpOnly cookie the browser sends automatically —
  // JS can't read it. So on load we ask the server who we are instead of
  // decoding a token from localStorage.
  useEffect(() => {
    purgeLegacyDeepDives();
    const request = new AbortController();
    const version = sessionVersion.current;
    fetch(`${API}/api/auth/me`, { credentials: 'include', signal: request.signal })
      .then(async (response) => {
        if (response.status === 401) {
          if (!request.signal.aborted && version === sessionVersion.current) clearLocalCaches();
          return null;
        }
        if (!response.ok) throw new Error('Session check unavailable');
        return response.json();
      })
      .then((data) => {
        if (!request.signal.aborted && version === sessionVersion.current) setUser(data?.user ?? null);
      })
      .catch(() => {
        if (!request.signal.aborted && version === sessionVersion.current) setSessionCheckFailed(true);
      })
      .finally(() => { if (!request.signal.aborted) setLoading(false); });
    return () => request.abort();
  }, []);

  function acceptSession(account) {
    sessionVersion.current += 1;
    clearLocalCaches();
    setSessionExpired(false);
    setSessionCheckFailed(false);
    setUser(account);
  }

  async function loginWithGoogle(credential) {
    const res = await fetch(`${API}/api/auth/google`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'include', // let the browser store the cookie the server sets
      body: JSON.stringify({ credential }),
    });
    if (!res.ok) {
      const errData = await res.json().catch(() => ({}));
      throw new Error(errData.error || 'Authentication failed');
    }
    const data = await res.json();
    acceptSession(data.user);
    return data.user;
  }

  async function registerWithCredentials(email, password) {
    const res = await fetch(`${API}/api/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'include',
      body: JSON.stringify({ email, password }),
    });
    if (!res.ok) {
      const errData = await res.json().catch(() => ({}));
      throw new Error(errData.error || 'Registration failed');
    }
    const data = await res.json();
    acceptSession(data.user);
    return data.user;
  }

  async function loginWithCredentials(email, password) {
    const res = await fetch(`${API}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'include',
      body: JSON.stringify({ email, password }),
    });
    if (!res.ok) {
      const errData = await res.json().catch(() => ({}));
      throw new Error(errData.error || 'Login failed');
    }
    const data = await res.json();
    acceptSession(data.user);
    return data.user;
  }

  async function logout() {
    const res = await fetch(`${API}/api/auth/logout`, { method: 'POST', credentials: 'include' });
    const data = await res.json().catch(() => null);
    if (!res.ok || data?.ok !== true) throw new Error('Could not sign out. Please try again.');
    finishLogout();
    try {
      if (logoutChannel.current) {
        logoutChannel.current.postMessage('logout');
        return;
      }
    } catch { /* Try the storage event if posting fails. */ }
    try {
      localStorage.setItem(LOGOUT_EVENT, 'logout');
      localStorage.removeItem(LOGOUT_EVENT);
    } catch { /* Local logout already succeeded. */ }
  }

  // After a successful payment the server overwrites the cookie with isPaid=true.
  // We just refresh the in-memory user so locked cards unlock without a reload.
  function setPaidUser(updatedUser) {
    setUser((current) => current?.email === updatedUser.email ? updatedUser : current);
  }

  return (
    <AuthContext.Provider
      value={{
        user,
        loading,
        sessionExpired,
        sessionCheckFailed,
        sessionFetch,
        loginWithGoogle,
        registerWithCredentials,
        loginWithCredentials,
        logout,
        setPaidUser,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}
