const test = require('node:test');
const assert = require('node:assert/strict');
const { Client } = require('pg');

const dbPath = require.resolve('../src/db');

async function withDatabaseUri(uri, callback) {
  const previous = process.env.DATABASE_URI;
  try {
    if (uri === null) delete process.env.DATABASE_URI;
    else process.env.DATABASE_URI = uri;
    delete require.cache[dbPath];
    await callback();
  } finally {
    delete require.cache[dbPath];
    if (previous === undefined) delete process.env.DATABASE_URI;
    else process.env.DATABASE_URI = previous;
  }
}

test('requires an explicit database URI', async () => {
  await withDatabaseUri(null, () => {
    assert.throws(() => require('../src/db'), /DATABASE_URI is required/);
  });
});

test('allows local PostgreSQL without TLS or with sslmode=disable', async () => {
  for (const uri of [
    'postgresql://local:placeholder@localhost:5432/projectpilot_payment_test',
    'postgresql://local:placeholder@127.0.0.1:5432/projectpilot_payment_test?sslmode=disable',
    'postgresql://local:placeholder@[::1]:5432/projectpilot_payment_test?sslmode=disable',
  ]) {
    await withDatabaseUri(uri, async () => {
      const pool = require('../src/db');
      assert.equal(pool.options.connectionString, uri);
      assert.equal(pool.options.ssl, undefined);
      if (uri.includes('sslmode=disable')) {
        assert.equal(new Client(pool.options).connectionParameters.ssl, false);
      }
      await pool.end();
    });
  }
});

test('requires sslmode=verify-full for remote PostgreSQL', async () => {
  const base = 'postgresql://remote:placeholder@db.example.invalid:5432/projectpilot';
  for (const suffix of ['', '?sslmode=disable', '?sslmode=require', '?sslmode=no-verify',
    '?sslmode=verify-full&sslmode=disable']) {
    await withDatabaseUri(base + suffix, () => {
      assert.throws(() => require('../src/db'), /sslmode=verify-full/);
    });
  }
  await withDatabaseUri(base + '?sslmode=verify-full', async () => {
    const pool = require('../src/db');
    assert.equal(pool.options.connectionString, base + '?sslmode=verify-full');
    assert.equal(pool.options.ssl, undefined);
    const effectiveSsl = new Client(pool.options).connectionParameters.ssl;
    assert.equal(typeof effectiveSsl, 'object');
    assert.notEqual(effectiveSsl.rejectUnauthorized, false);
    await pool.end();
  });
});

test('rejects a query-string host override that could evade the local check', async () => {
  await withDatabaseUri('postgresql://local:placeholder@localhost/db?host=db.example.invalid&sslmode=disable', () => {
    assert.throws(() => require('../src/db'), /host in the URL authority/);
  });
});

test('rejects malformed and non-PostgreSQL URLs without exposing them', async () => {
  for (const uri of ['not a URL', 'https://user:secret@example.invalid/db']) {
    await withDatabaseUri(uri, () => {
      assert.throws(() => require('../src/db'), (error) =>
        error.message.startsWith('DATABASE_URI') && !error.message.includes('secret'));
    });
  }
});
