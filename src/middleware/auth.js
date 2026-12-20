const jwt = require('jsonwebtoken');
const { COOKIE_NAME } = require('../utils/auth');
const pool = require('../db');

// The JWT now lives in an httpOnly cookie (set at login / payment), so we read
// it from req.cookies instead of the Authorization header. cookie-parser
// (registered in app.js) populates req.cookies.
function getToken(req) {
  return req.cookies?.[COOKIE_NAME];
}

async function verifiedAccount(token) {
  const claims = jwt.verify(token, process.env.JWT_SECRET);
  if (!Number.isSafeInteger(claims.userId) || claims.userId <= 0 ||
      typeof claims.email !== 'string' ||
      typeof claims.accountCreatedAt !== 'string') return null;

  const { rows } = await pool.query(
    `SELECT id, google_sub, name, email, picture, is_paid, created_at
     FROM users WHERE id = $1`,
    [claims.userId]
  );
  const account = rows[0];
  if (!account || !account.created_at ||
      account.email.toLowerCase() !== claims.email.toLowerCase() ||
      new Date(account.created_at).toISOString() !== claims.accountCreatedAt) return null;

  return {
    ...claims,
    sub: account.google_sub,
    name: account.name,
    email: account.email,
    picture: account.picture,
    isPaid: !!account.is_paid,
    tokenIsPaid: !!claims.isPaid,
  };
}

async function requireAuth(req, res, next) {
  const token = getToken(req);
  if (!token) {
    return res.status(401).json({ error: 'Authentication required' });
  }
  try {
    req.user = await verifiedAccount(token);
    if (!req.user) return res.status(401).json({ error: 'Invalid or expired token' });
    next();
  } catch (error) {
    if (!error.name?.startsWith('JsonWebToken') && error.name !== 'TokenExpiredError' &&
        error.name !== 'NotBeforeError') {
      console.error('Authentication account lookup failed:', error.message);
      return res.status(503).json({ error: 'Authentication temporarily unavailable' });
    }
    return res.status(401).json({ error: 'Invalid or expired token' });
  }
}

// Attaches req.user if a valid cookie is present, but never blocks the request.
// Used on routes that are public but save extra data for logged-in users.
async function optionalAuth(req, res, next) {
  const token = getToken(req);
  if (token) {
    try {
      req.user = await verifiedAccount(token) || undefined;
    } catch {
      // Invalid token or unavailable database — continue as guest.
    }
  }
  next();
}

module.exports = { requireAuth, optionalAuth };
