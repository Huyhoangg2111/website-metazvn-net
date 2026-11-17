import './server/env.js';
import express from 'express';
import cors from 'cors';
import helmet from 'helmet';
import path from 'path';
import { fileURLToPath } from 'url';
import db from './server/db/index.js';
import jwt from 'jsonwebtoken';
import { parseCookies, SESSION_COOKIE_NAME } from './server/utils/session.js';
import { csrfMiddleware, generateCsrfToken, CSRF_COOKIE_NAME } from './server/middleware/csrf.js';

// Import Routes
import authRoutes from './server/routes/auth.routes.js';
import licenseRoutes from './server/routes/license.routes.js';
import keysRoutes from './server/routes/admin/keys.routes.js';
import productsRoutes from './server/routes/admin/products.routes.js';
import usersRoutes from './server/routes/admin/users.routes.js';

const JWT_SECRET = process.env.JWT_SECRET;
if (!JWT_SECRET) {
  throw new Error('[FATAL] JWT_SECRET environment variable is not set. Refusing to start.');
}


const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const app = express();
const allowedOrigins = (process.env.ALLOWED_ORIGINS || '')
  .split(',')
  .map(origin => origin.trim())
  .filter(Boolean);

function isAllowedOrigin(origin) {
  if (!origin) return true;
  if (origin.startsWith('chrome-extension://')) return true;
  if (allowedOrigins.length === 0) {
    return process.env.NODE_ENV !== 'production';
  }
  return allowedOrigins.includes(origin);
}

const PORT = process.env.PORT || 3000;

let trustProxyValue = 1;
if (process.env.TRUST_PROXY !== undefined) {
  if (process.env.TRUST_PROXY === 'true') {
    trustProxyValue = true;
  } else if (process.env.TRUST_PROXY === 'false') {
    trustProxyValue = false;
  } else {
    const num = parseInt(process.env.TRUST_PROXY, 10);
    trustProxyValue = isNaN(num) ? process.env.TRUST_PROXY : num;
  }
}
app.set('trust proxy', trustProxyValue);

// Security Middlewares
app.use(helmet({
  contentSecurityPolicy: {
    useDefaults: true,
    directives: {
      "default-src": ["'self'"],
      "script-src": ["'self'", "https://accounts.google.com"],
      "style-src": ["'self'", "https://fonts.googleapis.com"],
      "style-src-elem": ["'self'", "'unsafe-inline'", "https://fonts.googleapis.com"],
      "style-src-attr": ["'unsafe-inline'"],
      "font-src": ["'self'", "https://fonts.gstatic.com"],
      "img-src": ["'self'", "data:", "https:"],
      "connect-src": ["'self'", "https://accounts.google.com"],
      "frame-src": ["https://accounts.google.com"],
      "object-src": ["'none'"],
      "base-uri": ["'self'"]
    }
  },
  crossOriginOpenerPolicy: false // Allowed for Google Sign-In popup/redirect flow
}));

// The delegate form is required to read the request: cors() only passes
// (origin, callback) to a static origin function.
app.use(cors((req, resolveOptions) => {
  resolveOptions(null, {
    credentials: true,
    origin(origin, callback) {
      if (isAllowedOrigin(origin)) return callback(null, true);
      // Same-origin browser requests carry an Origin header (module scripts,
      // POSTs). Denying them breaks the page when ALLOWED_ORIGINS is unset.
      if (origin && req.headers.host && origin === `${req.protocol}://${req.headers.host}`) {
        return callback(null, true);
      }
      return callback(new Error('CORS origin denied'));
    }
  });
}));
app.use(express.json({ limit: '256kb' }));
app.use(express.urlencoded({ limit: '256kb', extended: true }));

// Gate admin HTML before static middleware can serve direct .html files.
app.get(['/admin', '/admin.html'], adminHtmlAuthGate, (req, res) => {
  res.sendFile(path.join(__dirname, 'dist', 'admin.html'));
});

app.get(['/admin-permissions', '/admin-permissions.html'], superAdminHtmlAuthGate, (req, res) => {
  res.sendFile(path.join(__dirname, 'dist', 'admin-permissions.html'));
});

app.get(['/download', '/download.html'], (req, res) => {
  res.sendFile(path.join(__dirname, 'dist', 'download.html'));
});

app.get(['/en', '/en/'], (_req, res) => {
  res.sendFile(path.join(__dirname, 'dist', 'en', 'index.html'));
});

for (const [route, file] of [
  ['/platform-access', 'platform-access.html'],
  ['/privacy', 'privacy.html'],
  ['/terms', 'terms.html'],
  ['/data-deletion', 'data-deletion.html'],
  ['/en/platform-access', 'en/platform-access.html'],
  ['/en/privacy', 'en/privacy.html'],
  ['/en/terms', 'en/terms.html'],
  ['/en/data-deletion', 'en/data-deletion.html']
]) {
  app.get(route, (_req, res) => {
    res.sendFile(path.join(__dirname, 'dist', file));
  });
}

// Serve built static files
app.use(express.static(path.join(__dirname, 'dist')));

// CSRF token endpoint (safe method GET, sets cookie and returns token)
app.get('/api/auth/csrf-token', (req, res) => {
  const token = generateCsrfToken();
  res.cookie(CSRF_COOKIE_NAME, token, {
    secure: process.env.NODE_ENV === 'production',
    sameSite: 'strict',
    path: '/',
    maxAge: 24 * 60 * 60 * 1000 // 24 hours
  });
  res.json({ success: true, csrfToken: token });
});

// Apply CSRF Protection to all subsequent routes
app.use(csrfMiddleware);

// Public & Auth Routes
app.use('/api/auth', authRoutes);
app.use('/api/license', licenseRoutes);

// Admin Routes
app.use('/api/admin', keysRoutes);
app.use('/api/admin/products', productsRoutes);
app.use('/api/admin/users', usersRoutes);

app.get('/healthz', async (req, res) => {
  try {
    await db.get('SELECT 1 AS ok');
    res.json({ ok: true });
  } catch (error) {
    res.status(500).json({ ok: false });
  }
});

// HTML Auth Gate Middlewares
function adminHtmlAuthGate(req, res, next) {
  const cookies = parseCookies(req.headers.cookie || '');
  const token = cookies[SESSION_COOKIE_NAME];
  if (!token) {
    return res.redirect('/?login=1&next=' + encodeURIComponent(req.originalUrl));
  }
  try {
    const decoded = jwt.verify(token, JWT_SECRET);
    req.user = decoded;
    next();
  } catch (err) {
    res.clearCookie(SESSION_COOKIE_NAME);
    return res.redirect('/?login=1&next=' + encodeURIComponent(req.originalUrl));
  }
}

function superAdminHtmlAuthGate(req, res, next) {
  adminHtmlAuthGate(req, res, () => {
    if (req.user.role === 'super_admin') {
      return next();
    }
    return res.status(403).send('Forbidden: Quyền Super Admin yêu cầu.');
  });
}

app.use((_req, res) => res.status(404).send('Not found'));

// Initialize DB and Listen
db.initDb()
  .then(() => {
    app.listen(PORT, () => {
      console.log(`[META Z] Web & License Server running at: http://localhost:${PORT}`);
    });
  })
  .catch((err) => {
    console.error('[META Z] Database initialization failed:', err);
    process.exit(1);
  });
