import rateLimit from 'express-rate-limit';

/**
 * Rate limiter for public authentication endpoints.
 * Prevents brute-force login attempts.
 */
export const authLimiter = rateLimit({
  windowMs: 15 * 60 * 1000, // 15 minutes
  max: 20,                    // Max 20 login attempts per window
  standardHeaders: true,
  legacyHeaders: false,
  message: {
    success: false,
    error: 'Quá nhiều lần thử đăng nhập. Vui lòng thử lại sau 15 phút.'
  }
});

/**
 * Rate limiter for the license verify endpoint (called by Chrome Extensions).
 * Prevents brute-force key guessing.
 */
export const licenseLimiter = rateLimit({
  windowMs: 1 * 60 * 1000,  // 1 minute
  max: 30,                    // Max 30 verifications per minute per IP
  standardHeaders: true,
  legacyHeaders: false,
  message: {
    success: false,
    error: 'Quá nhiều yêu cầu xác thực. Vui lòng thử lại sau.'
  }
});

/**
 * General API rate limiter for admin endpoints.
 */
export const adminApiLimiter = rateLimit({
  windowMs: 1 * 60 * 1000,  // 1 minute
  max: 120,                   // 120 requests per minute (generous for admin use)
  standardHeaders: true,
  legacyHeaders: false,
  message: {
    success: false,
    error: 'Quá nhiều yêu cầu API. Vui lòng thử lại sau.'
  }
});
