const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const Module = require('node:module');

const controllerPath = require.resolve('../src/controllers/paymentController');
const settlementPath = require.resolve('../src/services/paymentSettlementService');
const ORDER_ID = 'order_test_123';
const PAYMENT_ID = 'pay_test_456';
const SECRET = 'test-payment-secret';
const STORED_ORDER = {
  razorpay_order_id: ORDER_ID, user_id: 7, amount: 4900,
  currency: 'INR', purpose: 'projectpilot_unlock', status: 'pending',
  razorpay_payment_id: null, paid_at: null,
};
const CAPTURED_PAYMENT = {
  id: PAYMENT_ID, order_id: ORDER_ID, amount: 4900,
  currency: 'INR', status: 'captured',
};

function loadController({ createOrder, fetchPayment, query, connect }) {
  const calls = { gateway: [], payments: [], queries: [], transactions: [], cookies: [], events: [] };
  const pool = {
    query: async (sql, params) => {
      calls.queries.push({ sql, params });
      return query(sql, params);
    },
    connect: async () => {
      calls.events.push('connect');
      if (!connect) throw new Error('Unexpected transaction');
      return connect(calls);
    },
  };
  class RazorpayStub {
    constructor() {
      this.orders = {
        create: async (options) => {
          calls.gateway.push(options);
          return createOrder(options);
        },
      };
      this.payments = {
        fetch: async (id) => {
          calls.events.push('fetch payment');
          calls.payments.push(id);
          return fetchPayment ? fetchPayment(id) : CAPTURED_PAYMENT;
        },
      };
    }
  }

  const originalLoad = Module._load;
  delete require.cache[controllerPath];
  delete require.cache[settlementPath];
  Module._load = function (request, parent, isMain) {
    if (parent?.filename === settlementPath && request === '../db') return pool;
    if (parent?.filename === controllerPath) {
      if (request === 'razorpay') return RazorpayStub;
      if (request === '../db') return pool;
      if (request === '../utils/auth') {
        return {
          signAuthToken: () => 'test-token',
          setAuthCookie: (_res, token) => {
            calls.events.push('cookie');
            calls.cookies.push(token);
          },
        };
      }
    }
    return originalLoad.call(this, request, parent, isMain);
  };
  try {
    return { controller: require(controllerPath), calls };
  } finally {
    Module._load = originalLoad;
    delete require.cache[controllerPath];
    delete require.cache[settlementPath];
  }
}

function response() {
  return {
    statusCode: 200,
    status(code) { this.statusCode = code; return this; },
    json(body) { this.body = body; return this; },
  };
}

function signedRequest(userId, orderId = ORDER_ID) {
  return {
    user: { userId },
    body: {
      razorpay_order_id: orderId,
      razorpay_payment_id: PAYMENT_ID,
      razorpay_signature: crypto.createHmac('sha256', SECRET)
        .update(`${orderId}|${PAYMENT_ID}`).digest('hex'),
    },
  };
}

test.before(() => {
  process.env.RAZORPAY_KEY_ID = 'rzp_test_key';
  process.env.RAZORPAY_KEY_SECRET = SECRET;
  process.env.RAZORPAY_WEBHOOK_SECRET = 'test-webhook-secret';
});

test('createOrder records the authenticated owner before returning checkout details', async () => {
  const { controller, calls } = loadController({
    createOrder: async () => ({ id: ORDER_ID, amount: 4900, currency: 'INR' }),
    query: async () => ({ rows: [] }),
  });
  const res = response();
  await controller.createOrder({ user: { userId: 7 } }, res);

  assert.equal(res.statusCode, 200);
  assert.deepEqual(res.body, {
    orderId: ORDER_ID, amount: 4900, currency: 'INR', keyId: 'rzp_test_key',
  });
  assert.deepEqual(calls.queries[0].params, [ORDER_ID, 7, 4900, 'INR', 'projectpilot_unlock']);
  assert.equal(calls.gateway[0].notes.userId, '7');
});

test('createOrder with a failed insert does not return the gateway order', async () => {
  const { controller, calls } = loadController({
    createOrder: async () => ({ id: ORDER_ID, amount: 4900, currency: 'INR' }),
    query: async () => { throw new Error('database unavailable'); },
  });
  const res = response();
  const oldError = console.error;
  console.error = () => {};
  try {
    await controller.createOrder({ user: { userId: 7 } }, res);
  } finally {
    console.error = oldError;
  }
  assert.equal(res.statusCode, 500);
  assert.equal(res.body.orderId, undefined);
  assert.equal(calls.queries.length, 1);
});

function settlementHarness({ lockedOrder = STORED_ORDER, ledger = [], insertConflictLedger, failAt, connectionError } = {}) {
  const state = {
    order: lockedOrder && { ...lockedOrder },
    ledger: ledger.map((row) => ({ ...row })),
    released: 0,
  };
  const user = {
    id: 7, google_sub: 'google-7', name: 'Owner',
    email: 'owner@example.com', picture: null, is_paid: true,
  };
  const { controller, calls } = loadController({
    query: async () => ({ rows: [STORED_ORDER] }),
    connect: async (record) => {
      if (connectionError) throw connectionError;
      return {
        query: async (sql, params) => {
          record.transactions.push({ sql, params });
          record.events.push(sql === 'BEGIN' || sql === 'COMMIT' || sql === 'ROLLBACK' ? sql : 'query');
          if (failAt && sql.includes(failAt)) throw new Error(`failed at ${failAt}`);
          if (sql === 'BEGIN' || sql === 'COMMIT' || sql === 'ROLLBACK') return { rows: [] };
          if (sql.includes('FROM payment_orders') && sql.includes('FOR UPDATE')) {
            return { rows: state.order ? [{ ...state.order }] : [] };
          }
          if (sql.includes('FROM payments') && sql.includes('OR razorpay_order_id')) {
            return { rows: state.ledger.filter((row) =>
              row.razorpay_payment_id === params[0] || row.razorpay_order_id === params[1]) };
          }
          if (sql.includes('INSERT INTO payments')) {
            if (insertConflictLedger) {
              state.ledger.push({ ...insertConflictLedger });
              return { rows: [] };
            }
            state.ledger.push({
              user_id: params[0], razorpay_order_id: params[1],
              razorpay_payment_id: params[2], amount: params[3], status: 'captured',
            });
            return { rows: [{ id: 1 }] };
          }
          if (sql.includes('FROM payments') && sql.includes('WHERE razorpay_payment_id')) {
            return { rows: state.ledger.filter((row) => row.razorpay_payment_id === params[0]) };
          }
          if (sql.includes('UPDATE payment_orders')) {
            state.order = {
              ...state.order, status: 'paid', razorpay_payment_id: params[1],
              paid_at: '2026-12-06T00:00:00.000Z',
            };
            return { rows: [{ ...state.order }] };
          }
          if (sql.includes('UPDATE users')) return { rows: [{ ...user }] };
          throw new Error(`Unexpected SQL: ${sql}`);
        },
        release: () => { state.released += 1; },
      };
    },
  });
  return { controller, calls, state };
}

test('first settlement locks the order, records payment, marks paid, and commits before issuing a cookie', async () => {
  const { controller, calls, state } = settlementHarness();
  const res = response();
  await controller.verifyPayment(signedRequest(7), res);

  assert.equal(res.statusCode, 200);
  assert.equal(res.body.user.isPaid, true);
  assert.equal(calls.queries[0].params[0], ORDER_ID);
  assert.deepEqual(calls.payments, [PAYMENT_ID]);
  assert.ok(calls.transactions.some(({ sql }) => sql.includes('FOR UPDATE')));
  assert.ok(calls.events.indexOf('fetch payment') < calls.events.indexOf('BEGIN'));
  assert.deepEqual(calls.transactions.find(({ sql }) => sql.includes('INSERT INTO payments')).params,
    [7, ORDER_ID, PAYMENT_ID, 4900]);
  assert.equal(state.order.status, 'paid');
  assert.equal(state.order.razorpay_payment_id, PAYMENT_ID);
  assert.ok(state.order.paid_at);
  assert.match(calls.transactions.find(({ sql }) => sql.includes('UPDATE payment_orders')).sql,
    /SET status = 'paid', razorpay_payment_id = \$2, paid_at = now\(\)/);
  assert.equal(calls.transactions.at(-1).sql, 'COMMIT');
  assert.ok(calls.events.indexOf('COMMIT') < calls.events.indexOf('cookie'));
  assert.equal(state.released, 1);
  assert.equal(calls.cookies.length, 1);
});

test('verifyPayment rejects a signed payment presented by another account', async () => {
  const { controller, calls } = loadController({
    query: async () => ({ rows: [STORED_ORDER] }),
  });
  const res = response();
  await controller.verifyPayment(signedRequest(8), res);

  assert.equal(res.statusCode, 403);
  assert.equal(calls.queries.length, 1);
  assert.equal(calls.payments.length, 0);
  assert.equal(calls.cookies.length, 0);
});

test('verifyPayment rejects an order absent from the ownership table', async () => {
  const { controller, calls } = loadController({ query: async () => ({ rows: [] }) });
  const res = response();
  await controller.verifyPayment(signedRequest(7), res);

  assert.equal(res.statusCode, 403);
  assert.equal(calls.queries.length, 1);
  assert.equal(calls.cookies.length, 0);
});

async function verifyWithoutSettlement({ payment = CAPTURED_PAYMENT, order = STORED_ORDER, request = signedRequest(7), fetchPayment }) {
  const { controller, calls } = loadController({
    query: async () => ({ rows: [order] }),
    fetchPayment: fetchPayment || (async () => payment),
  });
  const res = response();
  await controller.verifyPayment(request, res);
  assert.equal(calls.transactions.length, 0);
  assert.equal(calls.cookies.length, 0);
  return { res, calls };
}

test('authorized payment remains pending and does not unlock', async () => {
  const { res, calls } = await verifyWithoutSettlement({
    payment: { ...CAPTURED_PAYMENT, status: 'authorized' },
  });
  assert.equal(res.statusCode, 202);
  assert.equal(res.body.status, 'pending');
  assert.match(res.body.message, /awaiting capture/i);
  assert.deepEqual(calls.payments, [PAYMENT_ID]);
});

test('failed and refunded payments do not unlock', async () => {
  for (const status of ['failed', 'refunded', 'created']) {
    const { res } = await verifyWithoutSettlement({ payment: { ...CAPTURED_PAYMENT, status } });
    assert.equal(res.statusCode, 400, status);
  }
});

test('incorrect fetched payment ID or order ID does not unlock', async () => {
  for (const change of [{ id: 'pay_other' }, { order_id: 'order_other' }]) {
    const { res } = await verifyWithoutSettlement({ payment: { ...CAPTURED_PAYMENT, ...change } });
    assert.equal(res.statusCode, 400);
  }
});

test('amount must match the stored order and ₹49 unlock price', async () => {
  for (const variant of [
    { payment: { ...CAPTURED_PAYMENT, amount: 4800 } },
    { order: { ...STORED_ORDER, amount: 4800 } },
  ]) {
    const { res } = await verifyWithoutSettlement(variant);
    assert.equal(res.statusCode, 400);
  }
});

test('currency must be INR in both the payment and stored order', async () => {
  for (const variant of [
    { payment: { ...CAPTURED_PAYMENT, currency: 'USD' } },
    { order: { ...STORED_ORDER, currency: 'USD' } },
  ]) {
    const { res } = await verifyWithoutSettlement(variant);
    assert.equal(res.statusCode, 400);
  }
});

test('stored order must be for the unlock purpose', async () => {
  const { res } = await verifyWithoutSettlement({ order: { ...STORED_ORDER, purpose: 'other' } });
  assert.equal(res.statusCode, 400);
});

test('invalid HMAC signature is rejected before fetching payment', async () => {
  const request = signedRequest(7);
  request.body.razorpay_signature = 'invalid';
  const { res, calls } = await verifyWithoutSettlement({ request });
  assert.equal(res.statusCode, 400);
  assert.equal(calls.payments.length, 0);
});

test('Razorpay API failure returns a retryable error without unlocking', async () => {
  const oldError = console.error;
  console.error = () => {};
  try {
    const { res, calls } = await verifyWithoutSettlement({
      fetchPayment: async () => { throw new Error('gateway unavailable'); },
    });
    assert.equal(res.statusCode, 503);
    assert.equal(res.body.retryable, true);
    assert.deepEqual(calls.payments, [PAYMENT_ID]);
  } finally {
    console.error = oldError;
  }
});

const MATCHING_LEDGER = {
  user_id: 7, razorpay_order_id: ORDER_ID, razorpay_payment_id: PAYMENT_ID,
  amount: 4900, status: 'captured',
};

async function verifySettlementWithoutSuccess(harness, expectedStatus) {
  const oldError = console.error;
  console.error = () => {};
  const res = response();
  try {
    await harness.controller.verifyPayment(signedRequest(7), res);
  } finally {
    console.error = oldError;
  }
  assert.equal(res.statusCode, expectedStatus);
  assert.equal(harness.calls.cookies.length, 0);
  return res;
}

test('repeated verification of the same paid order is idempotent', async () => {
  const harness = settlementHarness();
  await harness.controller.verifyPayment(signedRequest(7), response());
  const originalPaidAt = harness.state.order.paid_at;
  const res = response();
  await harness.controller.verifyPayment(signedRequest(7), res);

  assert.equal(res.statusCode, 200);
  assert.equal(harness.state.ledger.length, 1);
  assert.equal(harness.state.order.paid_at, originalPaidAt);
  assert.equal(harness.calls.transactions.filter(({ sql }) => sql.includes('INSERT INTO payments')).length, 1);
  assert.equal(harness.calls.transactions.filter(({ sql }) => sql.includes('UPDATE payment_orders')).length, 1);
  assert.equal(harness.state.released, 2);
});

test('matching pre-existing ledger entry can complete a pending order', async () => {
  const harness = settlementHarness({ ledger: [MATCHING_LEDGER] });
  const res = response();
  await harness.controller.verifyPayment(signedRequest(7), res);

  assert.equal(res.statusCode, 200);
  assert.equal(harness.state.ledger.length, 1);
  assert.equal(harness.state.order.status, 'paid');
  assert.equal(harness.calls.transactions.some(({ sql }) => sql.includes('INSERT INTO payments')), false);
});

test('a uniqueness race validates the existing ledger instead of silently accepting it', async () => {
  const matching = settlementHarness({ insertConflictLedger: MATCHING_LEDGER });
  await matching.controller.verifyPayment(signedRequest(7), response());
  assert.equal(matching.state.order.status, 'paid');

  const conflicting = settlementHarness({ insertConflictLedger: { ...MATCHING_LEDGER, user_id: 8 } });
  await verifySettlementWithoutSuccess(conflicting, 409);
  assert.ok(conflicting.calls.transactions.some(({ sql }) => sql === 'ROLLBACK'));
});

test('existing ledger records with a different owner or order are reconciliation conflicts', async () => {
  for (const changed of [{ user_id: 8 }, { razorpay_order_id: 'order_other' }]) {
    const harness = settlementHarness({ ledger: [{ ...MATCHING_LEDGER, ...changed }] });
    const res = await verifySettlementWithoutSuccess(harness, 409);
    assert.match(res.body.error, /reconciliation/i);
    assert.ok(harness.calls.transactions.some(({ sql }) => sql === 'ROLLBACK'));
    assert.equal(harness.state.released, 1);
  }
});

test('already-paid order with a different payment ID is rejected without changing paid_at', async () => {
  const paidAt = '2026-12-05T00:00:00.000Z';
  const harness = settlementHarness({
    lockedOrder: { ...STORED_ORDER, status: 'paid', razorpay_payment_id: 'pay_other', paid_at: paidAt },
  });
  await verifySettlementWithoutSuccess(harness, 409);
  assert.equal(harness.state.order.paid_at, paidAt);
  assert.equal(harness.calls.transactions.some(({ sql }) => sql.includes('UPDATE payment_orders')), false);
});

test('already-paid order without its matching ledger is a reconciliation conflict', async () => {
  const harness = settlementHarness({
    lockedOrder: { ...STORED_ORDER, status: 'paid', razorpay_payment_id: PAYMENT_ID,
      paid_at: '2026-12-05T00:00:00.000Z' },
  });
  await verifySettlementWithoutSuccess(harness, 409);
  assert.equal(harness.calls.transactions.some(({ sql }) => sql.includes('UPDATE payment_orders')), false);
});

test('missing or changed order after locking is rejected', async () => {
  for (const lockedOrder of [
    null,
    { ...STORED_ORDER, user_id: 8 },
    { ...STORED_ORDER, amount: 4800 },
    { ...STORED_ORDER, currency: 'USD' },
    { ...STORED_ORDER, purpose: 'other' },
    { ...STORED_ORDER, status: 'expired' },
  ]) {
    const harness = settlementHarness({ lockedOrder });
    await verifySettlementWithoutSuccess(harness, 409);
    assert.ok(harness.calls.transactions.some(({ sql }) => sql === 'ROLLBACK'));
  }
});

test('transaction failure rolls back, releases the connection, and issues no cookie', async () => {
  const harness = settlementHarness({ failAt: 'UPDATE payment_orders' });
  await verifySettlementWithoutSuccess(harness, 500);
  assert.ok(harness.calls.transactions.some(({ sql }) => sql === 'ROLLBACK'));
  assert.equal(harness.state.released, 1);
});

test('connection acquisition failure returns an error without rollback or cookie', async () => {
  const harness = settlementHarness({ connectionError: new Error('pool unavailable') });
  await verifySettlementWithoutSuccess(harness, 500);
  assert.equal(harness.calls.transactions.length, 0);
  assert.equal(harness.state.released, 0);
});

function webhookRequest(event = { event: 'payment.captured', payload: { payment: { entity: CAPTURED_PAYMENT } } }) {
  const body = Buffer.from(JSON.stringify(event));
  return {
    body,
    headers: {
      'x-razorpay-signature': crypto.createHmac('sha256', process.env.RAZORPAY_WEBHOOK_SECRET)
        .update(body).digest('hex'),
    },
  };
}

async function deliverWebhook(harness, req) {
  const oldLog = console.log;
  const oldError = console.error;
  const oldWarn = console.warn;
  console.log = console.error = console.warn = () => {};
  const res = response();
  try {
    await harness.controller.handleWebhook(req, res);
  } finally {
    console.log = oldLog;
    console.error = oldError;
    console.warn = oldWarn;
  }
  return res;
}

test('webhook-first settlement uses the local owner even when payment notes name another user', async () => {
  const harness = settlementHarness();
  const payment = { ...CAPTURED_PAYMENT, notes: { userId: '999' } };
  const webhookRes = await deliverWebhook(harness, webhookRequest({
    event: 'payment.captured', payload: { payment: { entity: payment } },
  }));
  assert.equal(webhookRes.statusCode, 200);
  assert.equal(harness.state.order.status, 'paid');
  assert.equal(harness.state.ledger[0].user_id, 7);
  assert.equal(harness.calls.cookies.length, 0);
  assert.equal((await deliverWebhook(harness, webhookRequest({
    event: 'payment.captured', payload: { payment: { entity: payment } },
  }))).statusCode, 200);
  assert.equal(harness.state.ledger.length, 1);

  const browserRes = response();
  await harness.controller.verifyPayment(signedRequest(7), browserRes);
  assert.equal(browserRes.statusCode, 200);
  assert.equal(harness.state.ledger.length, 1);
  assert.equal(harness.calls.cookies.length, 1);
});

test('browser-first settlement and duplicate webhook deliveries stay idempotent', async () => {
  const harness = settlementHarness();
  await harness.controller.verifyPayment(signedRequest(7), response());
  const paidAt = harness.state.order.paid_at;
  const first = await deliverWebhook(harness, webhookRequest());
  const second = await deliverWebhook(harness, webhookRequest());

  assert.equal(first.statusCode, 200);
  assert.equal(second.statusCode, 200);
  assert.equal(harness.state.ledger.length, 1);
  assert.equal(harness.state.order.paid_at, paidAt);
  assert.equal(harness.calls.transactions.filter(({ sql }) => sql.includes('INSERT INTO payments')).length, 1);
  assert.equal(harness.calls.transactions.filter(({ sql }) => sql.includes('UPDATE payment_orders')).length, 1);
});

test('a second captured payment ID cannot settle an already-paid order', async () => {
  const harness = settlementHarness();
  assert.equal((await deliverWebhook(harness, webhookRequest())).statusCode, 200);
  const paidAt = harness.state.order.paid_at;
  const secondPayment = { ...CAPTURED_PAYMENT, id: 'pay_second' };
  const result = await deliverWebhook(harness, webhookRequest({
    event: 'payment.captured', payload: { payment: { entity: secondPayment } },
  }));

  assert.equal(result.statusCode, 409);
  assert.equal(harness.state.ledger.length, 1);
  assert.equal(harness.state.order.razorpay_payment_id, PAYMENT_ID);
  assert.equal(harness.state.order.paid_at, paidAt);
});

test('webhook rejects a ledger with a conflicting owner or order', async () => {
  for (const changed of [{ user_id: 8 }, { razorpay_order_id: 'order_other' }]) {
    const harness = settlementHarness({ ledger: [{ ...MATCHING_LEDGER, ...changed }] });
    const result = await deliverWebhook(harness, webhookRequest());
    assert.equal(result.statusCode, 409);
    assert.equal(harness.state.order.status, 'pending');
  }
});

test('unknown webhook order and database failure are not acknowledged', async () => {
  const unknown = settlementHarness({ lockedOrder: null });
  assert.equal((await deliverWebhook(unknown, webhookRequest())).statusCode, 503);
  const unavailable = settlementHarness({ connectionError: new Error('pool unavailable') });
  assert.equal((await deliverWebhook(unavailable, webhookRequest())).statusCode, 503);
});

test('invalid webhook signature and malformed JSON do not settle', async () => {
  const harness = settlementHarness();
  const invalidSignature = webhookRequest();
  invalidSignature.headers['x-razorpay-signature'] = 'invalid';
  assert.equal((await deliverWebhook(harness, invalidSignature)).statusCode, 400);

  const body = Buffer.from('{bad json');
  const malformed = {
    body,
    headers: { 'x-razorpay-signature': crypto.createHmac('sha256', process.env.RAZORPAY_WEBHOOK_SECRET)
      .update(body).digest('hex') },
  };
  assert.equal((await deliverWebhook(harness, malformed)).statusCode, 400);
  assert.equal((await deliverWebhook(harness, webhookRequest(null))).statusCode, 400);
  assert.equal(harness.calls.transactions.length, 0);
});

test('captured webhook requires complete matching payment details', async () => {
  for (const changed of [
    { id: undefined }, { order_id: undefined }, { amount: undefined },
    { currency: undefined }, { status: 'authorized' },
  ]) {
    const harness = settlementHarness();
    const payment = { ...CAPTURED_PAYMENT, ...changed };
    const result = await deliverWebhook(harness, webhookRequest({
      event: 'payment.captured', payload: { payment: { entity: payment } },
    }));
    assert.equal(result.statusCode, 400);
    assert.equal(harness.calls.transactions.length, 0);
  }
  for (const changed of [{ amount: 4800 }, { currency: 'USD' }]) {
    const harness = settlementHarness();
    const result = await deliverWebhook(harness, webhookRequest({
      event: 'payment.captured', payload: { payment: { entity: { ...CAPTURED_PAYMENT, ...changed } } },
    }));
    assert.equal(result.statusCode, 409);
  }
});

test('irrelevant signed webhook events are acknowledged without settlement', async () => {
  const harness = settlementHarness();
  const result = await deliverWebhook(harness, webhookRequest({ event: 'payment.authorized' }));
  assert.equal(result.statusCode, 200);
  assert.equal(harness.calls.transactions.length, 0);
});
