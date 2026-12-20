// Additive Razorpay order-ownership migration. Run only after verifying the
// intended database, branch and backup. Never use a pooled Neon endpoint for DDL.
require('dotenv').config();
const pool = require('../src/db');

const expectedColumns = new Map([
  ['razorpay_order_id', ['text', true, null]],
  ['user_id', ['integer', true, null]],
  ['amount', ['integer', true, null]],
  ['currency', ['text', true, null]],
  ['purpose', ['text', true, null]],
  ['status', ['text', true, "'pending'::text"]],
  ['razorpay_payment_id', ['text', false, null]],
  ['created_at', ['timestamp with time zone', true, 'now()']],
  ['paid_at', ['timestamp with time zone', false, null]],
]);

const expectedConstraints = new Map([
  ['payment_orders_pkey', 'PRIMARY KEY (razorpay_order_id)'],
  ['payment_orders_user_id_fkey', 'FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE RESTRICT'],
  ['payment_orders_amount_check', 'CHECK ((amount > 0))'],
  ['payment_orders_currency_check', "CHECK ((currency = 'INR'::text))"],
  ['payment_orders_purpose_check', "CHECK ((purpose = 'projectpilot_unlock'::text))"],
  ['payment_orders_status_check',
    "CHECK ((status = ANY (ARRAY['pending'::text, 'paid'::text, 'expired'::text])))"],
  ['payment_orders_razorpay_payment_id_key', 'UNIQUE (razorpay_payment_id)'],
]);

const expectedIndexes = new Map([
  ['payment_orders_pkey',
    'CREATE UNIQUE INDEX payment_orders_pkey ON public.payment_orders USING btree (razorpay_order_id)'],
  ['payment_orders_razorpay_payment_id_key',
    'CREATE UNIQUE INDEX payment_orders_razorpay_payment_id_key ON public.payment_orders USING btree (razorpay_payment_id)'],
  ['payment_orders_user_created_idx',
    'CREATE INDEX payment_orders_user_created_idx ON public.payment_orders USING btree (user_id, created_at DESC)'],
  ['payment_orders_status_created_idx',
    'CREATE INDEX payment_orders_status_created_idx ON public.payment_orders USING btree (status, created_at)'],
]);

function requireExpected(actual, expected, category, exact = false) {
  if (exact && actual.size !== expected.size) {
    throw new Error(`payment_orders ${category} count mismatch`);
  }
  for (const [name, definition] of expected) {
    if (!actual.has(name) || JSON.stringify(actual.get(name)) !== JSON.stringify(definition)) {
      throw new Error(`payment_orders ${category} mismatch: ${name}`);
    }
  }
}

async function validatePaymentOrders(client) {
  const { rows: relations } = await client.query(
    `SELECT relkind FROM pg_class WHERE oid = to_regclass('public.payment_orders')`
  );
  if (relations.length !== 1 || relations[0].relkind !== 'r') {
    throw new Error('payment_orders must be an ordinary table');
  }

  const { rows: columns } = await client.query(`
    SELECT a.attname AS name, format_type(a.atttypid, a.atttypmod) AS type,
           a.attnotnull AS required, pg_get_expr(d.adbin, d.adrelid) AS default_value
    FROM pg_attribute a
    LEFT JOIN pg_attrdef d ON d.adrelid = a.attrelid AND d.adnum = a.attnum
    WHERE a.attrelid = 'public.payment_orders'::regclass
      AND a.attnum > 0 AND NOT a.attisdropped
  `);
  requireExpected(new Map(columns.map((c) =>
    [c.name, [c.type, c.required, c.default_value]])), expectedColumns, 'column', true);

  const { rows: constraints } = await client.query(`
    SELECT conname, pg_get_constraintdef(oid) AS definition
    FROM pg_constraint WHERE conrelid = 'public.payment_orders'::regclass
      AND contype IN ('p', 'u', 'f', 'c')
  `);
  requireExpected(new Map(constraints.map((c) => [c.conname, c.definition])),
    expectedConstraints, 'constraint', true);

  const { rows: indexes } = await client.query(`
    SELECT i.relname AS name, pg_get_indexdef(i.oid) AS definition,
           x.indisvalid, x.indisready
    FROM pg_index x JOIN pg_class i ON i.oid = x.indexrelid
    WHERE x.indrelid = 'public.payment_orders'::regclass
  `);
  requireExpected(new Map(indexes.map((i) => [i.name, i.definition])),
    expectedIndexes, 'index');
  for (const index of indexes) {
    if (expectedIndexes.has(index.name) && (!index.indisvalid || !index.indisready)) {
      throw new Error(`payment_orders index is unusable: ${index.name}`);
    }
  }
}

async function main() {
  let client;
  let transactionStarted = false;
  let rollbackFailed = false;
  try {
    const connectionUrl = new URL(process.env.DATABASE_URI);
    const isNeon = connectionUrl.hostname.endsWith('.neon.tech');
    const isLocal = ['localhost', '127.0.0.1', '[::1]']
      .includes(connectionUrl.hostname.toLowerCase());
    if (!isNeon && !isLocal) {
      throw new Error('Migration target must be Neon or loopback PostgreSQL');
    }
    const expected = {
      host: process.env.MIGRATION_EXPECTED_DIRECT_HOST,
      database: process.env.MIGRATION_EXPECTED_DATABASE,
      user: process.env.MIGRATION_EXPECTED_USER,
      branchId: process.env.MIGRATION_EXPECTED_BRANCH_ID,
    };
    if (isNeon &&
        (!Object.values(expected).every(Boolean) ||
         connectionUrl.hostname !== expected.host ||
         connectionUrl.hostname.includes('-pooler.') ||
         connectionUrl.pathname.slice(1) !== expected.database ||
         decodeURIComponent(connectionUrl.username) !== expected.user ||
         connectionUrl.searchParams.getAll('sslmode').length !== 1 ||
         connectionUrl.searchParams.get('sslmode') !== 'verify-full')) {
      throw new Error('Neon migration target must match reviewed direct host, database, user and TLS mode');
    }
    client = await pool.connect();
    if (isNeon && client.connection.stream.authorized !== true) {
      throw new Error('Neon TLS certificate or hostname was not verified');
    }
    await client.query('BEGIN');
    transactionStarted = true;
    await client.query("SET LOCAL lock_timeout = '5s'");

    const { rows: [target] } = await client.query(`
      SELECT current_database() AS database, current_user AS username,
             current_setting('neon.branch_id', true) AS branch_id
    `);
    if (target.database !== connectionUrl.pathname.slice(1) ||
        target.username !== decodeURIComponent(connectionUrl.username) ||
        (isNeon && target.branch_id !== expected.branchId)) {
      throw new Error('Migration database, user or branch does not match the reviewed target');
    }

    await client.query(`
      CREATE TABLE IF NOT EXISTS public.payment_orders (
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
      )
    `);
    await client.query(`
      CREATE INDEX IF NOT EXISTS payment_orders_user_created_idx
      ON public.payment_orders (user_id, created_at DESC)
    `);
    await client.query(`
      CREATE INDEX IF NOT EXISTS payment_orders_status_created_idx
      ON public.payment_orders (status, created_at)
    `);

    // IF NOT EXISTS only checks names. Verify the required shapes before commit.
    await validatePaymentOrders(client);
    await client.query('COMMIT');
    transactionStarted = false;
    console.log('payment_orders table and indexes validated');
  } catch (error) {
    if (transactionStarted) {
      try { await client.query('ROLLBACK'); }
      catch { rollbackFailed = true; }
    }
    throw error;
  } finally {
    if (client) client.release(rollbackFailed ? new Error('Rollback failed') : undefined);
    await pool.end();
  }
}

main().catch((error) => {
  console.error('payment_orders migration failed:', error);
  process.exitCode = 1;
});
