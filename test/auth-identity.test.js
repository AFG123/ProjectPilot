const test = require('node:test');
const assert = require('node:assert/strict');
const jwt = require('jsonwebtoken');
const Module = require('node:module');
const { signAuthToken } = require('../src/utils/auth');

const middlewarePath = require.resolve('../src/middleware/auth');
const controllerPath = require.resolve('../src/controllers/authController');
const CREATED_AT = new Date('2026-12-20T08:00:00.123Z');
const USER = {
  id: 7, google_sub: null, name: 'Current owner', email: 'owner@example.com',
  picture: null, is_paid: true, created_at: CREATED_AT,
};

test.before(() => { process.env.JWT_SECRET = 'identity-test-secret'; });

function loadMiddleware(query) {
  const originalLoad = Module._load;
  delete require.cache[middlewarePath];
  Module._load = function (request, parent, isMain) {
    if (parent?.filename === middlewarePath && request === '../db') return { query };
    return originalLoad.call(this, request, parent, isMain);
  };
  try { return require(middlewarePath); }
  finally {
    Module._load = originalLoad;
    delete require.cache[middlewarePath];
  }
}

function loadGoogleController(query, payload) {
  const originalLoad = Module._load;
  const auth = require('../src/utils/auth');
  delete require.cache[controllerPath];
  Module._load = function (request, parent, isMain) {
    if (parent?.filename === controllerPath) {
      if (request === '../db') return { query };
      if (request === '../utils/auth') {
        return { ...auth, setAuthCookie: (res, signed) => { res.token = signed; } };
      }
      if (request === 'google-auth-library') {
        return { OAuth2Client: class {
          async verifyIdToken() { return { getPayload: () => payload }; }
        } };
      }
    }
    return originalLoad.call(this, request, parent, isMain);
  };
  try { return require(controllerPath); }
  finally {
    Module._load = originalLoad;
    delete require.cache[controllerPath];
  }
}

function token(overrides = {}) {
  return signAuthToken({
    sub: null, userId: 7, name: 'Current owner', email: USER.email,
    picture: null, isPaid: false, accountCreatedAt: CREATED_AT,
    ...overrides,
  });
}

async function invoke(middleware, authToken) {
  const req = { cookies: authToken ? { token: authToken } : {} };
  const res = {
    statusCode: 200,
    status(code) { this.statusCode = code; return this; },
    json(body) { this.body = body; return this; },
  };
  let passed = false;
  await middleware(req, res, () => { passed = true; });
  return { req, res, passed };
}

test('valid signed token authenticates the current account and reads its paid status', async () => {
  const { requireAuth } = loadMiddleware(async (_sql, params) => {
    assert.deepEqual(params, [7]);
    return { rows: [USER] };
  });
  const result = await invoke(requireAuth, token());
  assert.equal(result.passed, true);
  assert.equal(result.req.user.isPaid, true);
  assert.equal(result.req.user.tokenIsPaid, false);
  assert.equal(result.req.user.email, USER.email);
});

test('deleted or nonexistent account cannot authenticate', async () => {
  const { requireAuth } = loadMiddleware(async () => ({ rows: [] }));
  const result = await invoke(requireAuth, token());
  assert.equal(result.passed, false);
  assert.equal(result.res.statusCode, 401);
});

test('old token cannot authenticate when its user ID is reused', async () => {
  const { requireAuth } = loadMiddleware(async () => ({ rows: [USER] }));
  for (const oldToken of [
    token({ email: 'former@example.com' }),
    token({ accountCreatedAt: new Date('2026-12-19T08:00:00.123Z') }),
  ]) {
    const result = await invoke(requireAuth, oldToken);
    assert.equal(result.passed, false);
    assert.equal(result.res.statusCode, 401);
  }
});

test('legacy tokens without account binding and invalid signatures remain rejected', async () => {
  const { requireAuth } = loadMiddleware(async () => ({ rows: [USER] }));
  const legacy = jwt.sign({ userId: 7, email: USER.email }, process.env.JWT_SECRET);
  const parts = token().split('.');
  const invalidSignature = `${parts[0]}.${parts[1]}.${parts[2][0] === 'a' ? 'b' : 'a'}${parts[2].slice(1)}`;
  for (const oldToken of [legacy, invalidSignature,
    jwt.sign({ userId: 7, email: USER.email, accountCreatedAt: CREATED_AT.toISOString(),
      exp: Math.floor(Date.now() / 1000) - 1 }, process.env.JWT_SECRET)]) {
    const result = await invoke(requireAuth, oldToken);
    assert.equal(result.passed, false);
    assert.equal(result.res.statusCode, 401);
  }
});

test('optional authentication treats a deleted account as a guest', async () => {
  const { optionalAuth } = loadMiddleware(async () => ({ rows: [] }));
  const result = await invoke(optionalAuth, token());
  assert.equal(result.passed, true);
  assert.equal(result.req.user, undefined);
});

test('account lookup failure does not authenticate the request', async () => {
  const { requireAuth } = loadMiddleware(async () => { throw new Error('database unavailable'); });
  const originalError = console.error;
  console.error = () => {};
  try {
    const result = await invoke(requireAuth, token());
    assert.equal(result.passed, false);
    assert.equal(result.res.statusCode, 503);
  } finally { console.error = originalError; }
});

test('returning Google account signs the stored email and remains authenticated', async () => {
  const account = { ...USER, google_sub: 'google-owner' };
  const controller = loadGoogleController(async (sql) => {
    if (sql.includes('SELECT id, name, email')) return { rows: [account] };
    if (sql.includes('UPDATE users')) return { rowCount: 1 };
    throw new Error('Unexpected query');
  }, {
    sub: 'google-owner', name: 'Owner', email: 'new-google-email@example.com', picture: null,
  });
  const res = { json(body) { this.body = body; return this; } };
  await controller.googleAuth({ body: { credential: 'mock-google-token' } }, res);
  assert.equal(res.body.user.email, account.email);
  const claims = jwt.verify(res.token, process.env.JWT_SECRET);
  assert.equal(claims.email, account.email);
  assert.equal(claims.accountCreatedAt, CREATED_AT.toISOString());
  const { requireAuth } = loadMiddleware(async () => ({ rows: [account] }));
  assert.equal((await invoke(requireAuth, res.token)).passed, true);
});
