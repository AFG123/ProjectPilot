import { useState } from 'react';
import { Lock, Loader2 } from 'lucide-react';
import { useAuth } from '../context/useAuth';
import { unresolvedPaymentMessage } from './paymentVerification';

// Loads Razorpay's checkout script once and caches it on window.
function loadRazorpayScript() {
  return new Promise((resolve) => {
    if (window.Razorpay) return resolve(true);
    const script = document.createElement('script');
    script.src = 'https://checkout.razorpay.com/v1/checkout.js';
    script.onload = () => resolve(true);
    script.onerror = () => resolve(false);
    document.body.appendChild(script);
  });
}

function readPendingPayment(key, reconciliationKey) {
  if (!key) return '';
  try {
    const reconciliation = localStorage.getItem(reconciliationKey);
    if (reconciliation) return reconciliation;
  } catch { /* Session storage remains a fallback. */ }
  try { return sessionStorage.getItem(key) || ''; } catch { return ''; }
}

// Self-contained ₹49 unlock button. Used on GeneratePage, SavedPage and the
// locked DeepDivePage. On success it flips isPaid via setPaidUser, so the next
// deep dive opens fully (no reload) and the paywall CTAs disappear.
export default function UnlockButton({ label = 'Unlock all deep dives · ₹49', subtext = 'One-time · Instant access' }) {
  const { user, setPaidUser } = useAuth();
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [unresolvedPayment, setUnresolvedPayment] = useState(null);
  const pendingKey = user?.email ? `pp_unresolved_payment:${user.email.toLowerCase()}` : null;
  const reconciliationKey = pendingKey && `pp_reconciliation:${user.email.toLowerCase()}`;
  const pendingMessage = user?.isPaid ? '' :
    (unresolvedPayment?.key === pendingKey ? unresolvedPayment.message : readPendingPayment(pendingKey, reconciliationKey));

  function markUnresolved(message, requiresReconciliation = false) {
    if (pendingKey) {
      try { sessionStorage.setItem(pendingKey, message); } catch { /* in-memory state still blocks checkout */ }
      if (requiresReconciliation) {
        try { localStorage.setItem(reconciliationKey, message); } catch { /* Tab-level guard still applies. */ }
      }
    }
    setUnresolvedPayment({ key: pendingKey, message });
  }

  async function handleUnlock() {
    if (loading || user?.isPaid || pendingMessage) return;
    // A different tab may have recorded a conflict since this button rendered.
    const unresolved = readPendingPayment(pendingKey, reconciliationKey);
    if (unresolved) {
      setUnresolvedPayment({ key: pendingKey, message: unresolved });
      return;
    }
    setError('');
    setLoading(true);
    try {
      const ok = await loadRazorpayScript();
      if (!ok) throw new Error('Could not load the payment gateway. Check your connection.');

      // 1. Backend creates the order (price is fixed server-side).
      const orderRes = await fetch(`${import.meta.env.VITE_API_URL}/api/payment/create-order`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include', // sends the auth cookie
      });
      const order = await orderRes.json();
      if (!orderRes.ok) throw new Error(order.error || 'Could not start payment.');

      // 2. Open Razorpay's checkout popup. Razorpay handles card/UPI itself.
      const rzp = new window.Razorpay({
        key: order.keyId,
        amount: order.amount,
        currency: order.currency,
        order_id: order.orderId,
        name: 'ProjectPilot',
        description: 'Unlock all project deep dives',
        prefill: { name: user?.name, email: user?.email },
        theme: { color: '#7c5cff' },
        // 3 + 4. Razorpay hands back the signed receipt → we verify server-side.
        handler: async (response) => {
          let receivedVerification = false;
          try {
            const verifyRes = await fetch(`${import.meta.env.VITE_API_URL}/api/payment/verify`, {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              credentials: 'include', // sends the auth cookie; server resets it with isPaid=true
              body: JSON.stringify(response),
            });
            receivedVerification = true;
            const data = (await verifyRes.json().catch(() => null)) || {};
            const unresolvedMessage = unresolvedPaymentMessage(verifyRes.status, data);
            if (unresolvedMessage) {
              markUnresolved(unresolvedMessage, verifyRes.status === 409);
              return;
            }
            if (!verifyRes.ok) throw new Error(data.error || 'Payment verification failed.');
            if (!data.user?.isPaid) {
              markUnresolved('We could not confirm your access. Please check again before starting another payment.');
              return;
            }
            if (pendingKey) {
              try { sessionStorage.removeItem(pendingKey); } catch { /* storage unavailable */ }
              try { localStorage.removeItem(reconciliationKey); } catch { /* storage unavailable */ }
            }
            setUnresolvedPayment(null);
            setPaidUser(data.user); // isPaid → true, cards unlock now
          } catch (err) {
            if (receivedVerification) setError(err.message);
            else markUnresolved('We could not confirm your payment. Please check your access before starting another payment.');
          } finally {
            setLoading(false);
          }
        },
        // User closed the popup without paying — re-enable the button.
        modal: { ondismiss: () => setLoading(false) },
      });

      rzp.on('payment.failed', (resp) => {
        setError(resp.error?.description || 'Payment failed. Please try again.');
        setLoading(false);
      });

      rzp.open();
      // Note: do NOT reset loading here — the popup is now open and its
      // callbacks (handler / ondismiss / payment.failed) own the reset.
    } catch (err) {
      setError(err.message);
      setLoading(false);
    }
  }

  return (
    <div className="pp-legacy-interactions text-center py-4">
      <span className="sr-only" role="status">{loading ? 'Processing payment.' : ''}</span>
      <button
        onClick={handleUnlock}
        disabled={loading || !!pendingMessage} aria-busy={loading}
        className="inline-flex items-center gap-2 px-5 py-2.5 bg-gradient-to-r from-brand-500 to-accent-500 hover:opacity-90 disabled:opacity-60 disabled:cursor-not-allowed text-white text-sm font-semibold rounded-full transition-opacity shadow-lg shadow-brand-500/30"
      >
        {loading ? <><Loader2 size={14} className="animate-spin" aria-hidden="true" /> Processing…</> : <><Lock size={14} /> {label}</>}
      </button>
      {error
        ? <p role="alert" className="text-xs text-red-400 mt-2">{error}</p>
        : pendingMessage
          ? <p className="text-xs text-amber-300 mt-2" role="status">{pendingMessage}</p>
          : <p className="text-xs text-slate-600 mt-2">{subtext}</p>}
    </div>
  );
}
