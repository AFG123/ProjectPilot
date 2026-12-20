const pool = require('../db');

const UNLOCK_AMOUNT_PAISE = 4900;
const UNLOCK_PURPOSE = 'projectpilot_unlock';

class SettlementError extends Error {
  constructor(code, message, cause) {
    super(message);
    this.name = 'SettlementError';
    this.code = code;
    if (cause) this.cause = cause;
  }
}

function conflict(reason) {
  return new SettlementError('conflict', reason);
}

// Payment authenticity is established by the caller: Razorpay's Payments API
// for browser verification, or a validated raw-body webhook signature.
async function settleCapturedPayment({ payment, expectedUserId = null, expectedOrderId = null }) {
  if (!payment || typeof payment.id !== 'string' || !payment.id ||
      typeof payment.order_id !== 'string' || !payment.order_id ||
      !Number.isInteger(payment.amount) || payment.status !== 'captured' ||
      payment.currency !== 'INR' || payment.amount !== UNLOCK_AMOUNT_PAISE ||
      (expectedOrderId !== null && payment.order_id !== expectedOrderId)) {
    throw new SettlementError('invalid_payment', 'Captured payment details are invalid');
  }

  let client;
  let transactionStarted = false;
  let rollbackError;
  try {
    client = await pool.connect();
    await client.query('BEGIN');
    transactionStarted = true;

    const { rows: orderRows } = await client.query(
      `SELECT razorpay_order_id, user_id, amount, currency, purpose, status,
              razorpay_payment_id, paid_at
       FROM payment_orders WHERE razorpay_order_id = $1 FOR UPDATE`,
      [payment.order_id]
    );
    const order = orderRows[0];
    if (!order) throw new SettlementError('unknown_order', 'No local owner for captured payment order');
    if ((expectedUserId !== null && String(order.user_id) !== String(expectedUserId)) ||
        order.amount !== UNLOCK_AMOUNT_PAISE || order.amount !== payment.amount ||
        order.currency !== 'INR' || order.currency !== payment.currency ||
        order.purpose !== UNLOCK_PURPOSE || order.razorpay_order_id !== payment.order_id) {
      throw conflict('Locked order no longer matches the verified payment');
    }
    if (order.status !== 'pending' && order.status !== 'paid') {
      throw conflict('Order is not available for settlement');
    }
    if (order.status === 'paid' &&
        (order.razorpay_payment_id !== payment.id || !order.paid_at)) {
      throw conflict('Order was settled with a different payment');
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
        throw conflict('Payment ledger conflicts with the verified settlement');
      }
    }

    const alreadySettled = order.status === 'paid';
    if (alreadySettled) {
      if (ledgerRows.length !== 1) {
        throw conflict('Paid order has no matching payment ledger entry');
      }
    } else {
      if (order.razorpay_payment_id || order.paid_at) {
        throw conflict('Pending order already has settlement details');
      }
      if (ledgerRows.length === 0) {
        const inserted = await client.query(
          `INSERT INTO payments (user_id, razorpay_order_id, razorpay_payment_id, amount, status)
           VALUES ($1, $2, $3, $4, 'captured')
           ON CONFLICT (razorpay_payment_id) DO NOTHING RETURNING id`,
          [order.user_id, order.razorpay_order_id, payment.id, payment.amount]
        );
        if (inserted.rows.length === 0) {
          const { rows: existingRows } = await client.query(
            `SELECT user_id, razorpay_order_id, razorpay_payment_id, amount, status
             FROM payments WHERE razorpay_payment_id = $1`,
            [payment.id]
          );
          const existing = existingRows[0];
          if (!existing || String(existing.user_id) !== String(order.user_id) ||
              existing.razorpay_order_id !== order.razorpay_order_id ||
              existing.amount !== payment.amount || existing.status !== 'captured') {
            throw conflict('Payment ID already belongs to another settlement');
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
        throw conflict('Order settlement could not be confirmed');
      }
    }

    const { rows: userRows } = await client.query(
      `UPDATE users SET is_paid = true WHERE id = $1
       RETURNING id, google_sub, name, email, picture, is_paid`,
      [order.user_id]
    );
    const user = userRows[0];
    if (!user) throw conflict('Order owner no longer exists');

    await client.query('COMMIT');
    transactionStarted = false;
    return { user, orderId: order.razorpay_order_id, paymentId: payment.id, alreadySettled };
  } catch (err) {
    if (transactionStarted) {
      try { await client.query('ROLLBACK'); }
      catch (error) { rollbackError = error; }
    }
    const settlementError = err instanceof SettlementError ? err :
      new SettlementError('database_unavailable', 'Payment settlement database failure', err);
    if (rollbackError) settlementError.rollbackError = rollbackError;
    throw settlementError;
  } finally {
    if (client) client.release(rollbackError);
  }
}

module.exports = { settleCapturedPayment, SettlementError };
