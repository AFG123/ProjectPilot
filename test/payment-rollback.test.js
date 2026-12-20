const test = require('node:test');
const assert = require('node:assert/strict');
const Module = require('node:module');

const servicePath = require.resolve('../src/services/paymentSettlementService');
const PAYMENT = {
  id: 'pay_rollback_test', order_id: 'order_rollback_test',
  amount: 4900, currency: 'INR', status: 'captured',
};
const ORDER = {
  razorpay_order_id: PAYMENT.order_id, user_id: 7, amount: 4900,
  currency: 'INR', purpose: 'projectpilot_unlock', status: 'pending',
  razorpay_payment_id: null, paid_at: null,
};

function loadService(clients) {
  const originalLoad = Module._load;
  delete require.cache[servicePath];
  Module._load = function (request, parent, isMain) {
    if (parent?.filename === servicePath && request === '../db') {
      return { connect: async () => clients.shift() };
    }
    return originalLoad.call(this, request, parent, isMain);
  };
  try { return require(servicePath); }
  finally {
    Module._load = originalLoad;
    delete require.cache[servicePath];
  }
}

function client({ failUserUpdate = false, failRollback = false } = {}) {
  const calls = [];
  const releases = [];
  const originalError = new Error('entitlement update failed');
  const rollbackError = new Error('rollback connection failure');
  return {
    calls, releases, originalError, rollbackError,
    async query(sql) {
      calls.push(sql);
      if (sql === 'BEGIN' || sql === 'COMMIT') return { rows: [] };
      if (sql === 'ROLLBACK') {
        if (failRollback) throw rollbackError;
        return { rows: [] };
      }
      if (sql.includes('FROM payment_orders') && sql.includes('FOR UPDATE')) {
        return { rows: [ORDER] };
      }
      if (sql.includes('FROM payments') && sql.includes('OR razorpay_order_id')) {
        return { rows: [] };
      }
      if (sql.includes('INSERT INTO payments')) return { rows: [{ id: 1 }] };
      if (sql.includes('UPDATE payment_orders')) {
        return { rows: [{ ...ORDER, status: 'paid', razorpay_payment_id: PAYMENT.id,
          paid_at: new Date() }] };
      }
      if (sql.includes('UPDATE users')) {
        if (failUserUpdate) throw originalError;
        return { rows: [{ id: 7, google_sub: null, name: 'Owner',
          email: 'owner@example.com', picture: null, is_paid: true }] };
      }
      throw new Error(`Unexpected SQL: ${sql}`);
    },
    release(error) { releases.push(error); },
  };
}

test('normal settlement failure rolls back and releases a healthy connection once', async () => {
  const failed = client({ failUserUpdate: true });
  const { settleCapturedPayment, SettlementError } = loadService([failed]);
  await assert.rejects(settleCapturedPayment({ payment: PAYMENT }), (error) => {
    assert.ok(error instanceof SettlementError);
    assert.equal(error.code, 'database_unavailable');
    assert.equal(error.cause, failed.originalError);
    assert.equal(error.rollbackError, undefined);
    return true;
  });
  assert.equal(failed.calls.filter((sql) => sql === 'ROLLBACK').length, 1);
  assert.equal(failed.calls.includes('COMMIT'), false);
  assert.deepEqual(failed.releases, [undefined]);
});

test('rollback failure preserves the original error and destroys the connection once', async () => {
  const failed = client({ failUserUpdate: true, failRollback: true });
  const { settleCapturedPayment, SettlementError } = loadService([failed]);
  await assert.rejects(settleCapturedPayment({ payment: PAYMENT }), (error) => {
    assert.ok(error instanceof SettlementError);
    assert.equal(error.code, 'database_unavailable');
    assert.equal(error.cause, failed.originalError);
    assert.equal(error.rollbackError, failed.rollbackError);
    return true;
  });
  assert.equal(failed.calls.filter((sql) => sql === 'ROLLBACK').length, 1);
  assert.deepEqual(failed.releases, [failed.rollbackError]);
});

test('a fresh connection can settle successfully after a rollback failure', async () => {
  const failed = client({ failUserUpdate: true, failRollback: true });
  const healthy = client();
  const { settleCapturedPayment } = loadService([failed, healthy]);
  await assert.rejects(settleCapturedPayment({ payment: PAYMENT }));
  const result = await settleCapturedPayment({ payment: PAYMENT });
  assert.equal(result.alreadySettled, false);
  assert.equal(result.user.is_paid, true);
  assert.equal(healthy.calls.at(-1), 'COMMIT');
  assert.deepEqual(failed.releases, [failed.rollbackError]);
  assert.deepEqual(healthy.releases, [undefined]);
});
