// CSRF defense for a cookie-authenticated API.
//
// Every state-changing request must carry the configured frontend origin in
// Origin or Referer. Safe (read-only) methods pass through unchanged.
const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

function sameSiteCsrf(allowedOrigin) {
  const trustedOrigin = new URL(allowedOrigin).origin;

  return function (req, res, next) {
    if (SAFE_METHODS.has(req.method)) return next();

    const origin = req.headers.origin;
    const referer = req.headers.referer;

    // Prefer Origin (sent on all cross-origin browser writes). Fall back to
    // Referer for the rare browser that omits Origin.
    const source = origin || referer;
    if (typeof source === 'string') {
      try {
        const url = new URL(source);
        // Origin is an origin; Referer may include a path and query.
        if ((url.protocol === 'http:' || url.protocol === 'https:') &&
            !url.username && !url.password &&
            (!origin || (url.pathname === '/' && !url.search && !url.hash)) &&
            url.origin === trustedOrigin) {
          return next();
        }
      } catch {
        // Malformed or relative Origin/Referer values fail closed.
      }
    }

    return res.status(403).json({ error: 'Request blocked: invalid origin.' });
  };
}

module.exports = { sameSiteCsrf };
