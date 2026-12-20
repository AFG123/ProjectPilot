const test = require('node:test');
const assert = require('node:assert/strict');
const { sameSiteCsrf } = require('../src/middleware/csrf');

const guard = sameSiteCsrf('https://projectpilot.example');

function check(headers = {}, method = 'POST') {
  let nextCalled = false;
  let statusCode;
  let body;
  const response = {
    status(code) { statusCode = code; return this; },
    json(value) { body = value; return this; },
  };
  guard({ method, headers }, response, () => { nextCalled = true; });
  return { nextCalled, statusCode, body };
}

test('accepts the exact frontend Origin and a same-origin Referer', () => {
  assert.equal(check({ origin: 'https://projectpilot.example' }).nextCalled, true);
  assert.equal(check({ referer: 'https://projectpilot.example/checkout?step=1' }).nextCalled, true);
});

test('rejects a lookalike hostname', () => {
  assert.equal(check({ origin: 'https://projectpilot.example.attacker.test' }).statusCode, 403);
});

test('rejects a different port', () => {
  assert.equal(check({ origin: 'https://projectpilot.example:8443' }).statusCode, 403);
});

test('rejects a different protocol', () => {
  assert.equal(check({ origin: 'http://projectpilot.example' }).statusCode, 403);
});

test('rejects malformed, relative, and credential-bearing origins', () => {
  for (const origin of ['null', 'not a URL', '/checkout', 'https://user@projectpilot.example',
    'https://projectpilot.example/checkout']) {
    assert.equal(check({ origin }).statusCode, 403, origin);
  }
});

test('does not fall back to Referer when a nonempty invalid Origin is present', () => {
  assert.equal(check({ origin: 'not a URL', referer: 'https://projectpilot.example/page' }).statusCode, 403);
});

test('rejects a write with neither Origin nor Referer', () => {
  const result = check();
  assert.equal(result.statusCode, 403);
  assert.deepEqual(result.body, { error: 'Request blocked: invalid origin.' });
});

test('preserves safe-method access without Origin or Referer', () => {
  for (const method of ['GET', 'HEAD', 'OPTIONS']) {
    assert.equal(check({}, method).nextCalled, true, method);
  }
});
