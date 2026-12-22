export function unresolvedPaymentMessage(status, data) {
  if (status === 202) {
    return data.message || 'Your payment is awaiting capture. Please check your access shortly.';
  }
  if (status === 409) {
    return data.error || 'Your payment requires reconciliation. Contact support before starting another payment.';
  }
  if (status >= 500) {
    return data.error || 'We could not confirm your payment. Please check your access before starting another payment.';
  }
  return null;
}
