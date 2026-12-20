const { Pool } = require('pg');

const connectionString = process.env.DATABASE_URI;
if (!connectionString) throw new Error('DATABASE_URI is required');

let databaseUrl;
try {
  databaseUrl = new URL(connectionString);
} catch {
  throw new Error('DATABASE_URI must be a valid PostgreSQL URL');
}
if (databaseUrl.protocol !== 'postgres:' && databaseUrl.protocol !== 'postgresql:') {
  throw new Error('DATABASE_URI must be a PostgreSQL URL');
}

const isLocal = ['localhost', '127.0.0.1', '[::1]'].includes(databaseUrl.hostname.toLowerCase());
if (databaseUrl.searchParams.has('host')) {
  throw new Error('DATABASE_URI must put its host in the URL authority');
}
// Let the URI control SSL. node-postgres replaces an explicit ssl object when
// sslmode is present in the URI, so combining the two can silently change it.
// Remote databases (including Neon) must validate the server certificate and
// hostname; loopback PostgreSQL may use sslmode=disable.
const sslModes = databaseUrl.searchParams.getAll('sslmode');
if (!isLocal && (sslModes.length !== 1 || sslModes[0] !== 'verify-full')) {
  throw new Error('Remote DATABASE_URI must use sslmode=verify-full');
}

const pool = new Pool({ connectionString });

module.exports = pool;
