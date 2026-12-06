// Additive migration for Razorpay order ownership.
// payment controller changes; 
require('dotenv').config();
const pool = require('../src/db');

async function main() {
  try {
    await pool.query(`
      CREATE TABLE IF NOT EXISTS payment_orders (
        razorpay_order_id   TEXT PRIMARY KEY,
        user_id             INTEGER NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
        amount              INTEGER NOT NULL CHECK (amount > 0),
        currency            TEXT NOT NULL CHECK (currency = 'INR'),
        purpose             TEXT NOT NULL CHECK (purpose = 'projectpilot_unlock'),
        status              TEXT NOT NULL DEFAULT 'pending'
                            CHECK (status IN ('pending', 'paid', 'expired')),
        razorpay_payment_id TEXT UNIQUE,
        created_at          TIMESTAMPTZ NOT NULL DEFAULT now(),
        paid_at             TIMESTAMPTZ
      );
    `);
    await pool.query(`
      CREATE INDEX IF NOT EXISTS payment_orders_user_created_idx
      ON payment_orders (user_id, created_at DESC);
    `);
    await pool.query(`
      CREATE INDEX IF NOT EXISTS payment_orders_status_created_idx
      ON payment_orders (status, created_at);
    `);
    console.log('payment_orders table ready');
  } finally {
    await pool.end();
  }
}

main().catch((err) => {
  console.error('payment_orders migration failed:', err);
  process.exitCode = 1;
});
