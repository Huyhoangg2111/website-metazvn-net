import crypto from 'crypto';
import { parseCookies } from '../utils/session.js';

export const CSRF_COOKIE_NAME = 'metaz_csrf';

export function generateCsrfToken() {
  return crypto.randomBytes(32).toString('hex');
}

export function csrfMiddleware(req, res, next) {
  // Method safe check: GET, HEAD, OPTIONS are exempt
  const safeMethods = ['GET', 'HEAD', 'OPTIONS'];
  if (safeMethods.includes(req.method)) {
    return next();
  }

  // - /api/license/verify (Public verification API)
  // - /api/license/track-campaign (Public campaign tracking API)
  // - /api/auth/google (Google OAuth callback endpoint)
  const isExempt = 
    req.path.startsWith('/api/license/verify') || 
    req.path.startsWith('/api/license/track-campaign') || 
    req.path.startsWith('/api/auth/google');
  if (isExempt) {
    return next();
  }

  // Double-submit cookie verification
  const cookies = parseCookies(req.headers.cookie || '');
  const cookieToken = cookies[CSRF_COOKIE_NAME];
  const headerToken = req.headers['x-csrf-token'];

  if (!cookieToken || !headerToken || cookieToken !== headerToken) {
    return res.status(403).json({ success: false, error: 'Forbidden: Invalid or missing CSRF token' });
  }

  // Origin / Referer check for state-changing requests
  const origin = req.headers.origin;
  const referer = req.headers.referer;
  const allowedOrigins = (process.env.ALLOWED_ORIGINS || '')
    .split(',')
    .map(o => o.trim())
    .filter(Boolean);

  if (process.env.NODE_ENV === 'production' && allowedOrigins.length > 0) {
    let requestOrigin = origin;
    if (!requestOrigin && referer) {
      try {
        const refUrl = new URL(referer);
        requestOrigin = refUrl.origin;
      } catch (e) {
        // Invalid URL
      }
    }

    if (requestOrigin && !allowedOrigins.includes(requestOrigin)) {
      return res.status(403).json({ success: false, error: 'Forbidden: Invalid request origin' });
    }
  }

  next();
}
