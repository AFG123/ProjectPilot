const crypto = require('crypto');
const Razorpay = require('razorpay');
const pool = require('../db');
const { signAuthToken, setAuthCookie } = require('../utils/auth');
const { settleCapturedPayment, SettlementError } = require('../services/paymentSettlementService');

// Price is fixed server-side — never trust an amount sent from the browser.
const UNLOCK_AMOUNT_PAISE = 4900; // ₹49 (Razorpay works in the smallest currency unit)

let razorpay;
function getRazorpay() {
  if (!razorpay) {
    razorpay = new Razorpay({
      key_id: process.env.RAZORPAY_KEY_ID,
      key_secret: process.env.RAZORPAY_KEY_SECRET,
    });
  }
  return razorpay;
}

// POST /api/payment/create-order  (requireAuth)
// Step 1 of the flow: ask Razorpay to open an order for ₹49, hand the id back
// to the browser so it can launch checkout.
async function createOrder(req, res) {
  // Fail loudly (in the logs) if the keys aren't configured — the single most
  // common cause of a create-order 500 in a fresh deployment.
  if (!process.env.RAZORPAY_KEY_ID || !process.env.RAZORPAY_KEY_SECRET) {
    console.error('[create-order] RAZORPAY_KEY_ID / RAZORPAY_KEY_SECRET is not set in this environment');
    return res.status(500).json({ error: 'Payments are not configured. Please try again later.' });
  }
  try {
    const order = await getRazorpay().orders.create({
      amount: UNLOCK_AMOUNT_PAISE,
      currency: 'INR',
      receipt: `unlock_${req.user.userId}_${Date.now()}`,
      notes: { userId: String(req.user.userId), purpose: 'projectpilot_unlock' },
    });

    // Do not expose an order to checkout until its owner is recorded locally.
    await pool.query(
      `INSERT INTO payment_orders (razorpay_order_id, user_id, amount, currency, purpose)
       VALUES ($1, $2, $3, $4, $5)`,
      [order.id, req.user.userId, order.amount, order.currency, 'projectpilot_unlock']
    );

    return res.json({
      orderId: order.id,
      amount: order.amount,
      currency: order.currency,
      keyId: process.env.RAZORPAY_KEY_ID, // public key — safe to send to the browser
    });
  } catch (err) {
    // Gateway and database failures both prevent this order from reaching checkout.
    console.error('[create-order] gateway or database error:', err?.statusCode, err?.error?.description || err?.message || err);
    return res.status(500).json({ error: 'Could not start payment. Please try again.' });
  }
}

// POST /api/payment/verify  (requireAuth)
// Step 4: require a locally owned order, then verify the signed Razorpay
// checkout response, then confirm the payment's status and details with Razorpay.
async function verifyPayment(req, res) {
  const { razorpay_order_id, razorpay_payment_id, razorpay_signature } = req.body;
  if (!razorpay_order_id || !razorpay_payment_id || !razorpay_signature) {
    return res.status(400).json({ error: 'Missing payment confirmation fields' });
  }

  let storedOrder;
  try {
    const { rows } = await pool.query(
      'SELECT razorpay_order_id, user_id, amount, currency, purpose FROM payment_orders WHERE razorpay_order_id = $1',
      [razorpay_order_id]
    );
    storedOrder = rows[0];
  } catch (err) {
    console.error('Payment order lookup error:', err.message);
    return res.status(500).json({ error: 'Could not verify payment. Please try again.' });
  }
  if (!storedOrder || String(storedOrder.user_id) !== String(req.user.userId)) {
    return res.status(403).json({ error: 'Payment order does not belong to this account' });
  }

  const expected = crypto
    .createHmac('sha256', process.env.RAZORPAY_KEY_SECRET)
    .update(`${storedOrder.razorpay_order_id}|${razorpay_payment_id}`)
    .digest('hex');

  // Constant-time compare to avoid leaking the signature via timing.
  const sigBuf = Buffer.from(razorpay_signature);
  const expBuf = Buffer.from(expected);
  const valid =
    sigBuf.length === expBuf.length && crypto.timingSafeEqual(sigBuf, expBuf);

  if (!valid) {
    return res.status(400).json({ error: 'Payment verification failed' });
  }

  let payment;
  try {
    payment = await getRazorpay().payments.fetch(razorpay_payment_id);
  } catch (err) {
    console.error('[verify-payment] Razorpay payment lookup failed:', err?.statusCode, err?.error?.description || err?.message || err);
    return res.status(503).json({
      error: 'Could not confirm your payment right now. Please check your access shortly before starting another payment.',
      retryable: true,
    });
  }

  // The order is the local source of ownership and purpose. The payment's
  // order_id links Razorpay's payment to that locally owned unlock order.
  if (storedOrder.purpose !== 'projectpilot_unlock' ||
      storedOrder.amount !== UNLOCK_AMOUNT_PAISE || storedOrder.currency !== 'INR' ||
      payment?.id !== razorpay_payment_id ||
      payment.order_id !== storedOrder.razorpay_order_id ||
      payment.amount !== storedOrder.amount || payment.currency !== 'INR') {
    return res.status(400).json({ error: 'Payment details do not match the unlock order' });
  }

  if (payment.status === 'authorized') {
    return res.status(202).json({
      status: 'pending',
      message: 'Your payment is awaiting capture. Please check your access shortly before starting another payment.',
    });
  }
  if (payment.status !== 'captured') {
    return res.status(400).json({ error: 'Payment has not been captured' });
  }

  let u;
  try {
    ({ user: u } = await settleCapturedPayment({
      payment, expectedUserId: req.user.userId,
      expectedOrderId: storedOrder.razorpay_order_id,
    }));
  } catch (err) {
    console.error('Payment settlement error:', err);
    if (err instanceof SettlementError &&
        (err.code === 'conflict' || err.code === 'unknown_order')) {
      return res.status(409).json({
        error: 'Payment requires reconciliation. Please contact support before trying again.',
      });
    }
    return res.status(500).json({
      error: 'Payment received but unlocking hit a snag. Please retry in a moment — you will not be charged again.',
    });
  }

  // The service has committed before we refresh the paid cookie.
  const token = signAuthToken({
    sub: u.google_sub, userId: u.id, name: u.name, email: u.email, picture: u.picture,
    isPaid: u.is_paid, accountCreatedAt: req.user.accountCreatedAt,
  });
  setAuthCookie(res, token);
  return res.json({
    user: { name: u.name, email: u.email, picture: u.picture, isPaid: u.is_paid },
  });
}

// POST /api/payment/webhook  (NO auth cookie — Razorpay's servers call this)
// The safety net for the whole flow. If a user pays but their browser dies
// before /verify runs (closed tab, dead network), they'd be charged but locked.
// Razorpay also POSTs every captured payment here and RETRIES until we 200,
// so the unlock eventually happens no matter what the browser did.
//
// Trust comes from the X-Razorpay-Signature header: an HMAC of the RAW request
// body using our webhook secret. That's why this route is mounted with
// express.raw() (see app.js) — req.body is the raw Buffer, not parsed JSON.
async function handleWebhook(req, res) {
  const secret = process.env.RAZORPAY_WEBHOOK_SECRET;
  if (!secret) {
    console.error('Webhook hit but RAZORPAY_WEBHOOK_SECRET is not set');
    return res.status(500).json({ error: 'Webhook not configured' });
  }
  if (!Buffer.isBuffer(req.body)) {
    return res.status(400).json({ error: 'Malformed webhook body' });
  }

  const signature = req.headers['x-razorpay-signature'] || '';
  const expected = crypto.createHmac('sha256', secret).update(req.body).digest('hex');
  const sigBuf = Buffer.from(signature);
  const expBuf = Buffer.from(expected);
  const valid = sigBuf.length === expBuf.length && crypto.timingSafeEqual(sigBuf, expBuf);
  if (!valid) {
    // The #1 misconfig: the secret here doesn't match the one in the Razorpay
    // dashboard. Log it loudly so it's obvious in the Railway logs.
    console.warn('[webhook] SIGNATURE MISMATCH — RAZORPAY_WEBHOOK_SECRET does not match the Razorpay dashboard secret');
    return res.status(400).json({ error: 'Invalid webhook signature' });
  }

  let event;
  try {
    event = JSON.parse(req.body.toString('utf8'));
  } catch {
    return res.status(400).json({ error: 'Malformed webhook body' });
  }
  if (!event || typeof event !== 'object' || typeof event.event !== 'string') {
    return res.status(400).json({ error: 'Malformed webhook event' });
  }

  if (event.event !== 'payment.captured') {
    return res.json({ received: true });
  }

  const payment = event.payload?.payment?.entity;
  if (!payment || typeof payment.id !== 'string' || !payment.id ||
      typeof payment.order_id !== 'string' || !payment.order_id ||
      !Number.isInteger(payment.amount) || payment.amount <= 0 ||
      typeof payment.currency !== 'string' || !payment.currency ||
      payment.status !== 'captured') {
    console.error('[webhook] invalid captured payment payload:', {
      orderId: payment?.order_id, paymentId: payment?.id,
    });
    return res.status(400).json({ error: 'Invalid captured payment payload' });
  }

  try {
    const result = await settleCapturedPayment({ payment });
    console.log(`[webhook] ${result.alreadySettled ? 'confirmed' : 'settled'} order ${result.orderId} payment ${result.paymentId}`);
    return res.json({ received: true });
  } catch (err) {
    console.error('[webhook] payment reconciliation failed:', {
      orderId: payment.order_id, paymentId: payment.id,
      code: err instanceof SettlementError ? err.code : 'unexpected',
      message: err.message, cause: err.cause?.message,
    });
    if (err instanceof SettlementError &&
        (err.code === 'conflict' || err.code === 'invalid_payment')) {
      return res.status(409).json({ error: 'Payment requires reconciliation' });
    }
    return res.status(503).json({ error: 'Payment reconciliation unavailable' });
  }
}

module.exports = { createOrder, verifyPayment, handleWebhook };
