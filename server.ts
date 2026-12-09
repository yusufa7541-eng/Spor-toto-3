import 'dotenv/config';
import crypto from 'crypto';
import express from 'express';
import http from 'http';
import path from 'path';
import { fileURLToPath } from 'url';
import { claimInitialPin, getStoredPinHash } from './server/db.ts';
import { createGeminiRouter } from './server/routes/gemini.ts';
import { createAdminStateRouter, createPublicStateRouter } from './server/routes/state.ts';
import { loadCacheFromDisk } from './server/services/cacheStore.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const SESSION_COOKIE_NAME = 'st_session';
const SESSION_TTL_MS = 14 * 24 * 60 * 60 * 1000;
const EPHEMERAL_FALLBACK_SECRET = crypto.randomBytes(32).toString('hex');

function getSessionSecret(): string {
  const configured = (process.env.SESSION_SECRET || '').trim();
  if (configured) return configured;
  const appPin = (process.env.APP_PIN || '').trim();
  if (appPin) {
    return crypto.createHmac('sha256', appPin).update('spor-toto-session-hmac-v1').digest('hex');
  }
  return EPHEMERAL_FALLBACK_SECRET;
}

function sha256Buffer(val: string): Buffer {
  return crypto.createHash('sha256').update(val, 'utf-8').digest();
}

function verifyEnvPin(candidate: string, expected: string): boolean {
  const a = sha256Buffer(candidate);
  const b = sha256Buffer(expected);
  return crypto.timingSafeEqual(a, b);
}

function hashPinWithSalt(pin: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(pin, salt, 64).toString('hex');
  return `${salt}:${derived}`;
}

function verifySaltedPin(pin: string, stored: string): boolean {
  const [salt, expectedHex] = stored.split(':');
  if (!salt || !expectedHex) return false;
  try {
    const derived = crypto.scryptSync(pin, salt, 64);
    const expected = Buffer.from(expectedHex, 'hex');
    if (derived.length !== expected.length) return false;
    return crypto.timingSafeEqual(derived, expected);
  } catch {
    return false;
  }
}

function signSessionToken(): string {
  const payload = Buffer.from(
    JSON.stringify({
      iat: Date.now(),
      exp: Date.now() + SESSION_TTL_MS,
      n: crypto.randomBytes(8).toString('hex')
    }),
    'utf-8'
  ).toString('base64url');
  const sig = crypto.createHmac('sha256', getSessionSecret()).update(payload).digest('base64url');
  return `${payload}.${sig}`;
}

function verifySessionToken(token: string | undefined | null): boolean {
  if (!token || !token.includes('.')) return false;
  const parts = token.split('.');
  if (parts.length !== 2) return false;
  const [payload, sig] = parts;
  if (!payload || !sig) return false;
  const expectedSig = crypto
    .createHmac('sha256', getSessionSecret())
    .update(payload)
    .digest('base64url');
  const a = sha256Buffer(sig);
  const b = sha256Buffer(expectedSig);
  if (!crypto.timingSafeEqual(a, b)) return false;
  try {
    const parsed = JSON.parse(Buffer.from(payload, 'base64url').toString('utf-8')) as {
      exp?: number;
    };
    return typeof parsed.exp === 'number' && parsed.exp > Date.now();
  } catch {
    return false;
  }
}

function parseCookies(req: express.Request): Record<string, string> {
  const header = req.headers.cookie || '';
  const out: Record<string, string> = {};
  for (const part of header.split(';')) {
    const idx = part.indexOf('=');
    if (idx <= 0) continue;
    const k = part.slice(0, idx).trim();
    const v = part.slice(idx + 1).trim();
    if (k) out[k] = decodeURIComponent(v);
  }
  return out;
}

function extractRequestToken(req: express.Request): string | null {
  const auth = req.headers.authorization;
  if (typeof auth === 'string' && auth.toLowerCase().startsWith('bearer ')) {
    const t = auth.slice(7).trim();
    if (t) return t;
  }
  const cookies = parseCookies(req);
  return cookies[SESSION_COOKIE_NAME] || null;
}

function setSessionCookie(req: express.Request, res: express.Response, token: string): void {
  const isHttps = req.secure || req.headers['x-forwarded-proto'] === 'https';
  const maxAgeSec = Math.floor(SESSION_TTL_MS / 1000);
  const attrs = [
    `${SESSION_COOKIE_NAME}=${encodeURIComponent(token)}`,
    'Path=/',
    `Max-Age=${maxAgeSec}`,
    'HttpOnly',
    isHttps ? 'SameSite=None' : 'SameSite=Lax',
    ...(isHttps ? ['Secure', 'Partitioned'] : [])
  ];
  res.setHeader('Set-Cookie', attrs.join('; '));
}

function clearSessionCookie(req: express.Request, res: express.Response): void {
  const isHttps = req.secure || req.headers['x-forwarded-proto'] === 'https';
  const attrs = [
    `${SESSION_COOKIE_NAME}=`,
    'Path=/',
    'Max-Age=0',
    'HttpOnly',
    isHttps ? 'SameSite=None' : 'SameSite=Lax',
    ...(isHttps ? ['Secure', 'Partitioned'] : [])
  ];
  res.setHeader('Set-Cookie', attrs.join('; '));
}

const pinAttemptTracker = new Map<string, { count: number; resetAt: number }>();

function checkPinRateLimit(ip: string): boolean {
  const now = Date.now();
  const entry = pinAttemptTracker.get(ip);
  if (!entry || now > entry.resetAt) {
    pinAttemptTracker.set(ip, { count: 1, resetAt: now + 10 * 60 * 1000 });
    return true;
  }
  if (entry.count >= 12) return false;
  entry.count += 1;
  return true;
}

async function startServer() {
  loadCacheFromDisk();

  const app = express();
  app.set('trust proxy', 1);
  const PORT = Number(process.env.PORT) || 3000;

  app.use(express.json({ limit: '4mb' }));

  // Lightweight public health endpoint
  app.get('/api/health', (_req, res) => {
    res.json({ ok: true, ts: new Date().toISOString() });
  });

  // PIN Auth status / verify / setup / logout
  app.get('/api/auth/status', async (req, res) => {
    const envPin = (process.env.APP_PIN || '').trim();
    const storedHash = envPin ? null : await getStoredPinHash();
    const needsSetup = !envPin && !storedHash;
    const token = extractRequestToken(req);
    const authenticated = !needsSetup && verifySessionToken(token);
    res.json({ authenticated, pinRequired: true, needsSetup });
  });

  app.post('/api/auth/verify', async (req, res) => {
    const ip = req.ip || 'unknown';
    if (!checkPinRateLimit(ip)) {
      res.status(429).json({
        error: 'Çok fazla hatalı PIN denemesi. Lütfen birkaç dakika bekleyin.'
      });
      return;
    }
    const rawPin =
      typeof (req.body as { pin?: unknown })?.pin === 'string'
        ? (req.body as { pin: string }).pin.trim()
        : '';
    if (!rawPin) {
      res.status(400).json({ error: 'Lütfen PIN kodunu girin.' });
      return;
    }

    const envPin = (process.env.APP_PIN || '').trim();
    let valid = false;
    if (envPin) {
      valid = verifyEnvPin(rawPin, envPin);
    } else {
      const storedHash = await getStoredPinHash();
      if (!storedHash) {
        res.status(409).json({ error: 'Önce bir başlangıç PIN kodu belirlenmeli.' });
        return;
      }
      valid = verifySaltedPin(rawPin, storedHash);
    }

    if (!valid) {
      res.status(401).json({ error: 'Hatalı PIN kodu.' });
      return;
    }

    pinAttemptTracker.delete(ip);
    const token = signSessionToken();
    setSessionCookie(req, res, token);
    res.json({ ok: true, token });
  });

  app.post('/api/auth/setup', async (req, res) => {
    const envPin = (process.env.APP_PIN || '').trim();
    if (envPin) {
      res.status(409).json({ error: 'PIN sunucu ortamında (APP_PIN) zaten tanımlı.' });
      return;
    }
    const existing = await getStoredPinHash();
    if (existing) {
      res.status(409).json({ error: 'PIN zaten tanımlanmış.' });
      return;
    }
    const rawPin =
      typeof (req.body as { pin?: unknown })?.pin === 'string'
        ? (req.body as { pin: string }).pin.trim()
        : '';
    if (rawPin.length < 4 || rawPin.length > 32) {
      res.status(400).json({ error: 'PIN en az 4, en fazla 32 karakter olmalıdır.' });
      return;
    }

    const claimed = await claimInitialPin(hashPinWithSalt(rawPin));
    if (!claimed) {
      res.status(409).json({ error: 'PIN zaten tanımlanmış.' });
      return;
    }
    const token = signSessionToken();
    setSessionCookie(req, res, token);
    res.json({ ok: true, token });
  });

  app.post('/api/auth/logout', (req, res) => {
    clearSessionCookie(req, res);
    res.json({ ok: true });
  });

  // Public read-only routes (Guest + Admin, zero Gemini quota, zero private vault data)
  app.use('/api', createPublicStateRouter());

  // Auth & CSRF middleware protecting all Admin / Gemini / Private state routes
  app.use('/api', (req, res, next) => {
    const token = extractRequestToken(req);
    if (!verifySessionToken(token)) {
      res.status(401).json({
        code: 'AUTH_REQUIRED',
        error: 'Bu işlem için Yetkili Girişi (PIN) gereklidir.'
      });
      return;
    }
    if (
      req.method !== 'GET' &&
      req.method !== 'HEAD' &&
      req.method !== 'OPTIONS' &&
      !req.headers.authorization
    ) {
      const xrw = req.headers['x-requested-with'];
      const origin = req.headers.origin;
      const host = req.headers.host;
      const originHostOk =
        origin && host
          ? (() => {
              try {
                return new URL(origin).host === host;
              } catch {
                return false;
              }
            })()
          : true;
      if (xrw !== 'SporTotoAnaliz' || !originHostOk) {
        res.status(403).json({ error: 'Geçersiz istek kaynağı.' });
        return;
      }
    }
    next();
  });

  // Protected modular routers (Admin-only!)
  app.use('/api', createAdminStateRouter());
  app.use('/api', createGeminiRouter());

  const httpServer = http.createServer(app);

  if (process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        ...(process.env.DISABLE_HMR === 'true'
          ? { hmr: false, ws: false }
          : { ws: { server: httpServer } })
      },
      appType: 'spa'
    });
    if (process.env.DISABLE_HMR === 'true') {
      app.get('/@vite/client', async (_req, res, next) => {
        try {
          const transformed = await vite.transformRequest('/@vite/client');
          if (!transformed?.code) return next();
          const patched = transformed.code
            .replace('const socket = options.createConnection();', 'return;')
            .replace('ws.send(JSON.stringify(data));', 'ws?.send(JSON.stringify(data));');
          res.setHeader('Content-Type', 'application/javascript; charset=utf-8');
          res.send(patched);
        } catch {
          next();
        }
      });
    }
    app.use(vite.middlewares);
  } else {
    const distPath = path.join(__dirname, 'dist');
    app.use(
      express.static(distPath, {
        setHeaders: (res, filePath) => {
          if (filePath.endsWith('sw.js')) {
            res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
            res.setHeader('Service-Worker-Allowed', '/');
          } else if (filePath.endsWith('manifest.webmanifest')) {
            res.setHeader('Content-Type', 'application/manifest+json; charset=utf-8');
            res.setHeader('Cache-Control', 'no-cache');
          }
        }
      })
    );
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  httpServer.listen(PORT, '0.0.0.0', () => {
    console.log(`Server listening on http://localhost:${PORT}`);
  });
}

startServer();
