// Run explicitly: node --test testing/postgres/payment-settlement.integration.js
// This file never reads .env. It only targets the dedicated loopback database.
const test = require('node:test');
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { Pool } = require('pg');

const DATABASE_NAME = 'projectpilot_payment_test';
const DATABASE_PORT = 5432;
const DATABASE_USER = process.env.PROJECTPILOT_TEST_DB_USER || 'postgres';
const connectionString = `postgresql://${encodeURIComponent(DATABASE_USER)}@localhost:${DATABASE_PORT}/${DATABASE_NAME}?sslmode=disable`;
// Override any unrelated DATABASE_URI before loading the application pool.
process.env.DATABASE_URI = connectionString;
const pool = require('../../src/db');
const { settleCapturedPayment, SettlementError } = require('../../src/services/paymentSettlementService');

function name(prefix) { return `${prefix}_${randomUUID().replaceAll('-', '')}`; }
function captured(orderId, paymentId) {
  return { id: paymentId, order_id: orderId, amount: 4900, currency: 'INR', status: 'captured' };
}
function deferred() {
  let resolve;
  const promise = new Promise((done) => { resolve = done; });
  return { promise, resolve };
}
async function within(promise, label) {
  let timer;
  try {
    return await Promise.race([
      promise,
      new Promise((_, reject) => { timer = setTimeout(() => reject(new Error(`Timed out waiting for ${label}`)), 5000); }),
    ]);
  } finally { clearTimeout(timer); }
}

async function verifyTarget() {
  const { rows: [target] } = await pool.query(
    'SELECT current_database() AS database, inet_server_addr()::text AS address, inet_server_port() AS port'
  );
  if (target.database !== DATABASE_NAME || target.port !== DATABASE_PORT ||
      !['::1/128', '127.0.0.1/32', '::1', '127.0.0.1'].includes(target.address)) {
    throw new Error('Refusing writes: connected database is not the dedicated loopback test database');
  }
  const { rows } = await pool.query(
    `SELECT tablename FROM pg_catalog.pg_tables WHERE schemaname = 'public'
     AND tablename IN ('users', 'payments', 'payment_orders')`
  );
  assert.deepEqual(rows.map((r) => r.tablename).sort(), ['payment_orders', 'payments', 'users']);
}

async function fixture(count = 1) {
  const users = [];
  const orders = [];
  try {
    for (let i = 0; i < count; i++) {
      const email = `${name('integration')}@example.invalid`;
      const { rows: [user] } = await pool.query(
        `INSERT INTO users (name, email, is_paid) VALUES ($1, $2, false) RETURNING id`,
        ['Integration Test', email]
      );
      users.push(user.id);
      const orderId = name('order_integration');
      await pool.query(
        `INSERT INTO payment_orders (razorpay_order_id, user_id, amount, currency, purpose)
         VALUES ($1, $2, 4900, 'INR', 'projectpilot_unlock')`,
        [orderId, user.id]
      );
      orders.push(orderId);
    }
    return { users, orders };
  } catch (error) {
    await cleanup({ users, orders });
    throw error;
  }
}

async function cleanup({ users, orders }) {
  // Delete only this test's UUID-named rows, in foreign-key order.
  if (orders.length) {
    await pool.query('DELETE FROM payments WHERE razorpay_order_id = ANY($1::text[])', [orders]);
    await pool.query('DELETE FROM payment_orders WHERE razorpay_order_id = ANY($1::text[])', [orders]);
  }
  if (users.length) await pool.query('DELETE FROM users WHERE id = ANY($1::integer[])', [users]);
}

async function state(orderId, userId, db = pool) {
  const [order, ledger, user] = await Promise.all([
    db.query('SELECT status, razorpay_payment_id, paid_at FROM payment_orders WHERE razorpay_order_id = $1', [orderId]),
    db.query('SELECT razorpay_payment_id, user_id, amount, status FROM payments WHERE razorpay_order_id = $1', [orderId]),
    db.query('SELECT is_paid FROM users WHERE id = $1', [userId]),
  ]);
  return { order: order.rows[0], ledger: ledger.rows, user: user.rows[0] };
}

function assertPaid(snapshot, paymentId, userId) {
  assert.equal(snapshot.order.status, 'paid');
  assert.equal(snapshot.order.razorpay_payment_id, paymentId);
  assert.ok(snapshot.order.paid_at);
  assert.equal(snapshot.ledger.length, 1);
  assert.equal(snapshot.ledger[0].razorpay_payment_id, paymentId);
  assert.equal(snapshot.ledger[0].user_id, userId);
  assert.equal(snapshot.ledger[0].amount, 4900);
  assert.equal(snapshot.ledger[0].status, 'captured');
  assert.equal(snapshot.user.is_paid, true);
}

test('PostgreSQL settlement integration (dedicated local database only)', async (t) => {
  try {
    await verifyTarget(); // No fixtures or writes before this succeeds.

    await t.test('1. concurrent identical settlement serializes and commits atomically', async () => {
      const data = await fixture();
      const [userId] = data.users;
      const [orderId] = data.orders;
      const paymentId = name('pay_integration');
      const atCommit = deferred();
      const allowCommit = deferred();
      const secondLockAttempt = deferred();
      const originalConnect = pool.connect.bind(pool);
      const observer = new Pool({ connectionString });
      let connectionNumber = 0;
      let first;
      let second;
      try {
        pool.connect = async () => {
          const client = await originalConnect();
          const number = ++connectionNumber;
          return {
            query: async (sql, params) => {
              if (number === 1 && sql === 'COMMIT') {
                atCommit.resolve();
                await allowCommit.promise;
              }
              if (number === 2 && String(sql).includes('FOR UPDATE')) secondLockAttempt.resolve();
              return client.query(sql, params);
            },
            release: () => client.release(),
          };
        };
        first = settleCapturedPayment({ payment: captured(orderId, paymentId), expectedUserId: userId });
        first.catch(() => {}); // Observe early failure while waiting for the gate.
        await within(Promise.race([atCommit.promise, first.then(() => {
          throw new Error('First settlement completed before the commit gate');
        })]), 'first commit gate');
        // First transaction has written all three rows but has not committed.
        second = settleCapturedPayment({ payment: captured(orderId, paymentId) });
        second.catch(() => {});
        await within(Promise.race([secondLockAttempt.promise, second.then(() => {
          throw new Error('Second settlement completed before the order lock');
        })]), 'second lock attempt');
        const beforeCommit = await state(orderId, userId, observer); // Independent pool.
        assert.equal(beforeCommit.order.status, 'pending');
        assert.equal(beforeCommit.order.razorpay_payment_id, null);
        assert.equal(beforeCommit.order.paid_at, null);
        assert.equal(beforeCommit.ledger.length, 0);
        assert.equal(beforeCommit.user.is_paid, false);
        assert.equal(await Promise.race([second.then(() => 'settled'),
          new Promise((resolve) => setTimeout(() => resolve('waiting'), 100))]), 'waiting');
        allowCommit.resolve();
        const results = await Promise.all([first, second]);
        assert.deepEqual(results.map((r) => r.alreadySettled), [false, true]);
        assertPaid(await state(orderId, userId, observer), paymentId, userId);
      } finally {
        allowCommit.resolve();
        await Promise.allSettled([first, second].filter(Boolean));
        pool.connect = originalConnect;
        await observer.end();
        await cleanup(data);
      }
    });

    await t.test('2. duplicate settlement retains one ledger row and original paid_at', async () => {
      const data = await fixture();
      const [userId] = data.users;
      const [orderId] = data.orders;
      const paymentId = name('pay_integration');
      try {
        const first = await settleCapturedPayment({ payment: captured(orderId, paymentId), expectedUserId: userId });
        assert.equal(first.alreadySettled, false);
        const paidAt = (await state(orderId, userId)).order.paid_at;
        const repeat = await settleCapturedPayment({ payment: captured(orderId, paymentId), expectedUserId: userId });
        assert.equal(repeat.alreadySettled, true);
        const after = await state(orderId, userId);
        assertPaid(after, paymentId, userId);
        assert.equal(after.order.paid_at.getTime(), paidAt.getTime());
      } finally { await cleanup(data); }
    });

    await t.test('3. PostgreSQL failure during entitlement update rolls back all writes', async () => {
      const data = await fixture();
      const [userId] = data.users;
      const [orderId] = data.orders;
      const paymentId = name('pay_integration');
      const originalConnect = pool.connect.bind(pool);
      try {
        pool.connect = async () => {
          const client = await originalConnect();
          return {
            query: (sql, params) => String(sql).includes('UPDATE users SET is_paid')
              ? client.query('SELECT 1/0') // A real PostgreSQL error after the ledger/order writes.
              : client.query(sql, params),
            release: () => client.release(),
          };
        };
        await assert.rejects(
          settleCapturedPayment({ payment: captured(orderId, paymentId), expectedUserId: userId }),
          (error) => error instanceof SettlementError && error.code === 'database_unavailable'
        );
        pool.connect = originalConnect;
        const rolledBack = await state(orderId, userId);
        assert.equal(rolledBack.order.status, 'pending');
        assert.equal(rolledBack.order.razorpay_payment_id, null);
        assert.equal(rolledBack.order.paid_at, null);
        assert.equal(rolledBack.ledger.length, 0);
        assert.equal(rolledBack.user.is_paid, false);
        const retry = await settleCapturedPayment({ payment: captured(orderId, paymentId), expectedUserId: userId });
        assert.equal(retry.alreadySettled, false);
        assertPaid(await state(orderId, userId), paymentId, userId);
      } finally {
        pool.connect = originalConnect;
        await cleanup(data);
      }
    });

    await t.test('4. a reused payment ID on another order is rejected', async () => {
      const data = await fixture(2);
      const [firstUser, secondUser] = data.users;
      const [firstOrder, secondOrder] = data.orders;
      const paymentId = name('pay_integration');
      try {
        await settleCapturedPayment({ payment: captured(firstOrder, paymentId), expectedUserId: firstUser });
        const originalPaidAt = (await state(firstOrder, firstUser)).order.paid_at;
        await assert.rejects(
          settleCapturedPayment({ payment: captured(secondOrder, paymentId), expectedUserId: secondUser }),
          (error) => error instanceof SettlementError && error.code === 'conflict'
        );
        const original = await state(firstOrder, firstUser);
        assertPaid(original, paymentId, firstUser);
        assert.equal(original.order.paid_at.getTime(), originalPaidAt.getTime());
        const conflicting = await state(secondOrder, secondUser);
        assert.equal(conflicting.order.status, 'pending');
        assert.equal(conflicting.order.razorpay_payment_id, null);
        assert.equal(conflicting.ledger.length, 0);
        assert.equal(conflicting.user.is_paid, false);
      } finally { await cleanup(data); }
    });

    await t.test('5. different users and payments settle concurrently without interference', async () => {
      const data = await fixture(2);
      const payments = data.orders.map((orderId) => captured(orderId, name('pay_integration')));
      try {
        const results = await Promise.all(payments.map((payment, i) =>
          settleCapturedPayment({ payment, expectedUserId: data.users[i] })));
        assert.deepEqual(results.map((r) => r.alreadySettled), [false, false]);
        for (let i = 0; i < 2; i++) {
          assertPaid(await state(data.orders[i], data.users[i]), payments[i].id, data.users[i]);
        }
      } finally { await cleanup(data); }
    });

    await t.test('6. rollback failure retires the PostgreSQL connection and retry succeeds', async () => {
      const data = await fixture();
      const [userId] = data.users;
      const [orderId] = data.orders;
      const paymentId = name('pay_integration');
      const originalConnect = pool.connect.bind(pool);
      const rollbackFailure = new Error('injected rollback failure');
      let releasedWith;
      let connectionCountAtRelease;
      try {
        pool.connect = async () => {
          const client = await originalConnect();
          return {
            query: (sql, params) => {
              if (String(sql).includes('UPDATE users SET is_paid')) {
                return client.query('SELECT 1/0'); // Real PostgreSQL transaction error.
              }
              if (sql === 'ROLLBACK') throw rollbackFailure;
              return client.query(sql, params);
            },
            release: (error) => {
              releasedWith = error;
              connectionCountAtRelease = pool.totalCount;
              client.release(error);
            },
          };
        };
        await assert.rejects(
          settleCapturedPayment({ payment: captured(orderId, paymentId), expectedUserId: userId }),
          (error) => error instanceof SettlementError &&
            error.code === 'database_unavailable' &&
            error.cause?.code === '22012' &&
            error.rollbackError === rollbackFailure
        );
        pool.connect = originalConnect;
        assert.equal(releasedWith, rollbackFailure);
        assert.equal(pool.totalCount, connectionCountAtRelease - 1);
        const rolledBack = await state(orderId, userId);
        assert.equal(rolledBack.order.status, 'pending');
        assert.equal(rolledBack.ledger.length, 0);
        assert.equal(rolledBack.user.is_paid, false);
        const retry = await settleCapturedPayment({
          payment: captured(orderId, paymentId), expectedUserId: userId,
        });
        assert.equal(retry.alreadySettled, false);
        assertPaid(await state(orderId, userId), paymentId, userId);
      } finally {
        pool.connect = originalConnect;
        await cleanup(data);
      }
    });
  } finally {
    await pool.end();
  }
});
