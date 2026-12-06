const crypto = require('crypto');
const Razorpay = require('razorpay');
const pool = require('../db');
const { signAuthToken, setAuthCookie } = require('../utils/auth');

// Price is fixed server-side — never trust an amount sent from the browser.
const UNLOCK_AMOUNT_PAISE = 4900; // ₹49 (Razorpay works in the smallest currency unit)

function settlementConflict(reason) {
  const err = new Error(reason);
  err.statusCode = 409;
  return err;
}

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

  // The gateway lookup is complete before acquiring a connection or order lock.
  let client;
  let transactionStarted = false;
  let u;
  try {
    client = await pool.connect();
    await client.query('BEGIN');
    transactionStarted = true;

    const { rows: orderRows } = await client.query(
      `SELECT razorpay_order_id, user_id, amount, currency, purpose, status,
              razorpay_payment_id, paid_at
       FROM payment_orders WHERE razorpay_order_id = $1 FOR UPDATE`,
      [storedOrder.razorpay_order_id]
    );
    const order = orderRows[0];
    if (!order || String(order.user_id) !== String(req.user.userId) ||
        order.amount !== UNLOCK_AMOUNT_PAISE || order.amount !== payment.amount ||
        order.currency !== 'INR' || order.currency !== payment.currency ||
        order.purpose !== 'projectpilot_unlock' ||
        order.razorpay_order_id !== payment.order_id) {
      throw settlementConflict('Locked order no longer matches the verified payment');
    }
    if (order.status !== 'pending' && order.status !== 'paid') {
      throw settlementConflict('Order is not available for settlement');
    }
    if (order.status === 'paid' &&
        (order.razorpay_payment_id !== payment.id || !order.paid_at)) {
      throw settlementConflict('Order was settled with a different payment');
    }

    const { rows: ledgerRows } = await client.query(
      `SELECT user_id, razorpay_order_id, razorpay_payment_id, amount, status
       FROM payments WHERE razorpay_payment_id = $1 OR razorpay_order_id = $2`,
      [payment.id, order.razorpay_order_id]
    );
    for (const ledger of ledgerRows) {
      if (String(ledger.user_id) !== String(order.user_id) ||
          ledger.razorpay_order_id !== order.razorpay_order_id ||
          ledger.razorpay_payment_id !== payment.id ||
          ledger.amount !== payment.amount || ledger.status !== 'captured') {
        throw settlementConflict('Payment ledger conflicts with the verified settlement');
      }
    }

    if (order.status === 'paid') {
      if (ledgerRows.length !== 1) {
        throw settlementConflict('Paid order has no matching payment ledger entry');
      }
    } else {
      if (order.razorpay_payment_id || order.paid_at) {
        throw settlementConflict('Pending order already has settlement details');
      }
      if (ledgerRows.length === 0) {
        const inserted = await client.query(
          `INSERT INTO payments (user_id, razorpay_order_id, razorpay_payment_id, amount, status)
           VALUES ($1, $2, $3, $4, 'captured')
           ON CONFLICT (razorpay_payment_id) DO NOTHING RETURNING id`,
          [order.user_id, order.razorpay_order_id, payment.id, payment.amount]
        );
        if (inserted.rows.length === 0) {
          // Another transaction inserted this payment ID. Never treat a
          // uniqueness conflict as proof that its owner and order match.
          const { rows: existingRows } = await client.query(
            `SELECT user_id, razorpay_order_id, razorpay_payment_id, amount, status
             FROM payments WHERE razorpay_payment_id = $1`,
            [payment.id]
          );
          const existing = existingRows[0];
          if (!existing || String(existing.user_id) !== String(order.user_id) ||
              existing.razorpay_order_id !== order.razorpay_order_id ||
              existing.amount !== payment.amount || existing.status !== 'captured') {
            throw settlementConflict('Payment ID already belongs to another settlement');
          }
        }
      }

      const updatedOrder = await client.query(
        `UPDATE payment_orders
         SET status = 'paid', razorpay_payment_id = $2, paid_at = now()
         WHERE razorpay_order_id = $1 AND status = 'pending'
         RETURNING razorpay_order_id, razorpay_payment_id, paid_at`,
        [order.razorpay_order_id, payment.id]
      );
      if (updatedOrder.rows.length !== 1 ||
          updatedOrder.rows[0].razorpay_payment_id !== payment.id ||
          !updatedOrder.rows[0].paid_at) {
        throw settlementConflict('Order settlement could not be confirmed');
      }
    }

    const { rows } = await client.query(
      `UPDATE users SET is_paid = true WHERE id = $1
       RETURNING id, google_sub, name, email, picture, is_paid`,
      [order.user_id]
    );
    u = rows[0];
    if (!u) throw settlementConflict('Order owner no longer exists');

    await client.query('COMMIT');
    transactionStarted = false;
  } catch (err) {
    if (transactionStarted) await client.query('ROLLBACK').catch(() => {});
    console.error('Payment settlement error:', err.message);
    if (err.statusCode === 409) {
      return res.status(409).json({
        error: 'Payment requires reconciliation. Please contact support before trying again.',
      });
    }
    return res.status(500).json({
      error: 'Payment received but unlocking hit a snag. Please retry in a moment — you will not be charged again.',
    });
  } finally {
    if (client) client.release();
  }

  // Only a committed settlement can refresh the paid cookie.
  const token = signAuthToken({
    sub: u.google_sub, userId: u.id, name: u.name, email: u.email, picture: u.picture, isPaid: u.is_paid,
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

  console.log(`[webhook] received & signature OK — event: ${event.event}`);

  // We only act on a successful capture. We stamped the order with the userId in
  // `notes` at create-order time, so we know who to unlock.
  if (event.event === 'payment.captured') {
    const payment = event.payload?.payment?.entity;
    const userId = payment?.notes?.userId;
    if (payment && userId) {
      const client = await pool.connect();
      try {
        await client.query('BEGIN');
        await client.query(
          `INSERT INTO payments (user_id, razorpay_order_id, razorpay_payment_id, amount, status)
           VALUES ($1, $2, $3, $4, 'captured')
           ON CONFLICT (razorpay_payment_id) DO NOTHING`,
          [userId, payment.order_id, payment.id, payment.amount]
        );
        await client.query(`UPDATE users SET is_paid = true WHERE id = $1`, [userId]);
        await client.query('COMMIT');
        console.log(`[webhook] unlocked user ${userId} for payment ${payment.id}`);
      } catch (err) {
        await client.query('ROLLBACK').catch(() => {});
        console.error('Webhook DB error:', err.message);
        // 500 → Razorpay will retry the delivery later. That's the desired
        // behavior: don't acknowledge until we've actually unlocked.
        return res.status(500).json({ error: 'Processing failed' });
      } finally {
        client.release();
      }
    }
  }

  // 200 tells Razorpay "received, stop retrying" — for both events we handled
  // and ones we simply don't care about.
  return res.json({ received: true });
}

module.exports = { createOrder, verifyPayment, handleWebhook };
