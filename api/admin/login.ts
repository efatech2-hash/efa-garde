import crypto from 'crypto';

function base64UrlEncode(input: string | Buffer): string {
  return Buffer.from(input)
    .toString('base64')
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '');
}

function base64UrlDecode(segment: string): string {
  const b64 = segment.replace(/-/g, '+').replace(/_/g, '/');
  const padded = b64.padEnd(Math.ceil(b64.length / 4) * 4, '=');
  return Buffer.from(padded, 'base64').toString('utf8');
}

function timingSafeEqualStr(a: string, b: string): boolean {
  const h1 = crypto.createHash('sha256').update(a).digest();
  const h2 = crypto.createHash('sha256').update(b).digest();
  return crypto.timingSafeEqual(h1, h2);
}

function resolveJwtSecret(expectedPassword: string): string {
  if (process.env.JWT_SECRET && process.env.JWT_SECRET.trim()) {
    return process.env.JWT_SECRET.trim();
  }
  return crypto
    .createHash('sha256')
    .update(`${expectedPassword}:efa-garde-admin-jwt`)
    .digest('hex');
}

function signJwt(payload: object, secret: string): string {
  const header = base64UrlEncode(JSON.stringify({ alg: 'HS256', typ: 'JWT' }));
  const body = base64UrlEncode(JSON.stringify(payload));
  const signature = base64UrlEncode(
    crypto.createHmac('sha256', secret).update(`${header}.${body}`).digest()
  );
  return `${header}.${body}.${signature}`;
}

function verifyJwt(token: string, secret: string): boolean {
  const parts = token.trim().split('.');
  if (parts.length !== 3) return false;
  const [header, body, sig] = parts;
  if (!header || !body || !sig) return false;

  const expectedSig = base64UrlEncode(
    crypto.createHmac('sha256', secret).update(`${header}.${body}`).digest()
  );
  if (!timingSafeEqualStr(sig, expectedSig)) return false;

  try {
    const parsed = JSON.parse(base64UrlDecode(body));
    const nowSec = Math.floor(Date.now() / 1000);
    if (!parsed || parsed.role !== 'super_admin' || parsed.sub !== 'super_admin') {
      return false;
    }
    if (typeof parsed.exp !== 'number' || parsed.exp <= nowSec) {
      return false;
    }
    return true;
  } catch {
    return false;
  }
}

interface LockoutResult {
  locked: boolean;
  remainingAttempts: number;
  remainingMinutes: number;
  retryAfterSeconds: number;
  lockedUntil: string | null;
}

interface MemoryAttemptBucket {
  attempts: number;
  lockedUntilMs: number | null;
  lastAttemptMs: number;
}

const MAX_ADMIN_LOGIN_ATTEMPTS = 3;
const LOCKOUT_DURATION_MS = 5 * 60 * 1000;

const globalStore = globalThis as typeof globalThis & {
  __efaSuperAdminAttempts?: Map<string, MemoryAttemptBucket>;
};
const memoryAttemptStore: Map<string, MemoryAttemptBucket> =
  globalStore.__efaSuperAdminAttempts || new Map<string, MemoryAttemptBucket>();
globalStore.__efaSuperAdminAttempts = memoryAttemptStore;

function extractClientIp(req: any): string {
  const xff = req?.headers?.['x-forwarded-for'];
  const rawForwarded = Array.isArray(xff) ? xff[0] : xff;
  const firstForwarded =
    typeof rawForwarded === 'string' ? rawForwarded.split(',')[0]?.trim() : '';
  const xRealIp =
    typeof req?.headers?.['x-real-ip'] === 'string'
      ? req.headers['x-real-ip'].trim()
      : '';
  const xVercelIp =
    typeof req?.headers?.['x-vercel-forwarded-for'] === 'string'
      ? req.headers['x-vercel-forwarded-for'].split(',')[0]?.trim()
      : '';
  const socketIp =
    typeof req?.socket?.remoteAddress === 'string'
      ? req.socket.remoteAddress.trim()
      : '';

  const candidate = firstForwarded || xRealIp || xVercelIp || socketIp || 'unknown';
  return candidate.replace(/^::ffff:/i, '') || 'unknown';
}

function getMemoryKeys(email: string, ip: string): string[] {
  const keys: string[] = [];
  if (email) keys.push(`email:${email}`);
  if (ip && ip !== 'unknown') keys.push(`ip:${ip}`);
  return keys;
}

function pruneExpiredMemoryLock(keys: string[], nowMs: number): number | null {
  let activeLockUntil: number | null = null;
  for (const key of keys) {
    const entry = memoryAttemptStore.get(key);
    if (!entry) continue;
    if (entry.lockedUntilMs && entry.lockedUntilMs > nowMs) {
      if (!activeLockUntil || entry.lockedUntilMs > activeLockUntil) {
        activeLockUntil = entry.lockedUntilMs;
      }
    } else if (entry.lockedUntilMs && entry.lockedUntilMs <= nowMs) {
      entry.lockedUntilMs = null;
      memoryAttemptStore.set(key, entry);
    }
  }
  return activeLockUntil;
}

function checkMemoryLockout(email: string, ip: string): LockoutResult {
  const nowMs = Date.now();
  const keys = getMemoryKeys(email, ip);
  const activeLockUntil = pruneExpiredMemoryLock(keys, nowMs);

  if (activeLockUntil && activeLockUntil > nowMs) {
    const retryAfterSeconds = Math.max(1, Math.ceil((activeLockUntil - nowMs) / 1000));
    const remainingMinutes = Math.max(1, Math.ceil(retryAfterSeconds / 60));
    return {
      locked: true,
      remainingAttempts: 0,
      remainingMinutes,
      retryAfterSeconds,
      lockedUntil: new Date(activeLockUntil).toISOString(),
    };
  }

  return {
    locked: false,
    remainingAttempts: MAX_ADMIN_LOGIN_ATTEMPTS,
    remainingMinutes: 0,
    retryAfterSeconds: 0,
    lockedUntil: null,
  };
}

function recordMemoryFailedAttempt(email: string, ip: string): LockoutResult {
  const nowMs = Date.now();
  const keys = getMemoryKeys(email, ip);
  const existing = checkMemoryLockout(email, ip);
  if (existing.locked) return existing;

  let maxAttempts = 0;
  for (const key of keys) {
    const current = memoryAttemptStore.get(key)?.attempts || 0;
    if (current > maxAttempts) maxAttempts = current;
  }

  const nextAttempts = maxAttempts + 1;
  if (nextAttempts >= MAX_ADMIN_LOGIN_ATTEMPTS) {
    const lockUntilMs = nowMs + LOCKOUT_DURATION_MS;
    for (const key of keys) {
      memoryAttemptStore.set(key, {
        attempts: 0,
        lockedUntilMs: lockUntilMs,
        lastAttemptMs: nowMs,
      });
    }
    return {
      locked: true,
      remainingAttempts: 0,
      remainingMinutes: 5,
      retryAfterSeconds: Math.ceil(LOCKOUT_DURATION_MS / 1000),
      lockedUntil: new Date(lockUntilMs).toISOString(),
    };
  }

  for (const key of keys) {
    memoryAttemptStore.set(key, {
      attempts: nextAttempts,
      lockedUntilMs: null,
      lastAttemptMs: nowMs,
    });
  }

  return {
    locked: false,
    remainingAttempts: Math.max(0, MAX_ADMIN_LOGIN_ATTEMPTS - nextAttempts),
    remainingMinutes: 0,
    retryAfterSeconds: 0,
    lockedUntil: null,
  };
}

function resetMemoryAttempts(email: string, ip: string): void {
  const keys = getMemoryKeys(email, ip);
  for (const key of keys) {
    memoryAttemptStore.delete(key);
  }
}

async function callSupabaseAttemptRpc(
  fnName:
    | 'check_super_admin_lockout'
    | 'record_super_admin_failed_attempt'
    | 'reset_super_admin_attempts',
  email: string,
  ip: string
): Promise<{ ok: boolean; data?: any }> {
  const supabaseUrl = String(
    process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL || ''
  )
    .trim()
    .replace(/\/+$/, '');
  const supabaseKey = String(
    process.env.SUPABASE_SERVICE_ROLE_KEY ||
      process.env.SUPABASE_ANON_KEY ||
      process.env.VITE_SUPABASE_ANON_KEY ||
      ''
  ).trim();

  if (!supabaseUrl || !supabaseKey) {
    return { ok: false };
  }

  try {
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), 4000);
    const resp = await fetch(`${supabaseUrl}/rest/v1/rpc/${fnName}`, {
      method: 'POST',
      headers: {
        apikey: supabaseKey,
        Authorization: `Bearer ${supabaseKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        p_email: email,
        p_ip: ip,
      }),
      signal: controller.signal,
    });
    clearTimeout(timeoutId);

    if (!resp.ok) {
      return { ok: false };
    }

    if (fnName === 'reset_super_admin_attempts') {
      return { ok: true };
    }

    const data = await resp.json().catch(() => null);
    if (!data || typeof data !== 'object') {
      return { ok: false };
    }
    return { ok: true, data };
  } catch {
    return { ok: false };
  }
}

function normalizeRpcResult(data: any): LockoutResult {
  const locked = Boolean(data?.locked);
  const remainingMinutes = locked
    ? Math.max(1, Number(data?.remaining_minutes || 5))
    : 0;
  const retryAfterSeconds = locked
    ? Math.max(1, Number(data?.retry_after_seconds || remainingMinutes * 60))
    : 0;
  const remainingAttempts = locked
    ? 0
    : Math.max(0, Number(data?.remaining_attempts ?? MAX_ADMIN_LOGIN_ATTEMPTS));
  const lockedUntil = data?.locked_until ? String(data.locked_until) : null;
  return {
    locked,
    remainingAttempts,
    remainingMinutes,
    retryAfterSeconds,
    lockedUntil,
  };
}

async function checkLockout(email: string, ip: string): Promise<LockoutResult> {
  const rpc = await callSupabaseAttemptRpc('check_super_admin_lockout', email, ip);
  if (rpc.ok && rpc.data) {
    return normalizeRpcResult(rpc.data);
  }
  return checkMemoryLockout(email, ip);
}

async function recordFailedAttempt(email: string, ip: string): Promise<LockoutResult> {
  const rpc = await callSupabaseAttemptRpc(
    'record_super_admin_failed_attempt',
    email,
    ip
  );
  if (rpc.ok && rpc.data) {
    return normalizeRpcResult(rpc.data);
  }
  return recordMemoryFailedAttempt(email, ip);
}

async function resetAttempts(email: string, ip: string): Promise<void> {
  resetMemoryAttempts(email, ip);
  await callSupabaseAttemptRpc('reset_super_admin_attempts', email, ip);
}

export default async function handler(req: any, res: any) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');

  if (req.method === 'OPTIONS') {
    return res.status(200).end();
  }

  const expectedEmail = String(
    process.env.SUPER_ADMIN_EMAIL ||
      process.env.VITE_SUPER_ADMIN_EMAIL ||
      ''
  )
    .trim()
    .toLowerCase();

  const expectedPassword = String(
    process.env.SUPER_ADMIN_PASSWORD ||
      process.env.VITE_SUPER_ADMIN_PASSWORD ||
      ''
  ).trim();

  if (!expectedEmail || !expectedPassword) {
    return res.status(503).json({
      success: false,
      error:
        'Configuration Super Admin manquante sur le serveur (SUPER_ADMIN_EMAIL / SUPER_ADMIN_PASSWORD).',
    });
  }

  const jwtSecret = resolveJwtSecret(expectedPassword);

  if (req.method === 'GET') {
    const authHeader = String(req.headers?.authorization || '');
    const bearer = authHeader.replace(/^Bearer\s+/i, '').trim();
    if (!bearer || !verifyJwt(bearer, jwtSecret)) {
      return res.status(401).json({ success: false, error: 'Jeton invalide ou expiré.' });
    }
    return res.status(200).json({ success: true });
  }

  if (req.method !== 'POST') {
    return res.status(405).json({
      success: false,
      error: 'Méthode non autorisée. Utilisez POST.',
    });
  }

  try {
    let body = req.body;
    if (typeof body === 'string') {
      try {
        body = JSON.parse(body);
      } catch {
        body = {};
      }
    } else if (!body && typeof req.on === 'function') {
      const buffers: Buffer[] = [];
      for await (const chunk of req) {
        buffers.push(typeof chunk === 'string' ? Buffer.from(chunk) : chunk);
      }
      const raw = Buffer.concat(buffers).toString('utf-8');
      try {
        body = JSON.parse(raw);
      } catch {
        body = {};
      }
    }

    const { email, password } = body || {};
    const reqEmail = String(email || '').trim().toLowerCase();
    const reqPassword = String(password || '').trim();
    const clientIp = extractClientIp(req);

    if (!reqEmail || !reqPassword) {
      return res.status(400).json({
        success: false,
        error: 'Email et mot de passe requis.',
      });
    }

    // 1. Vérifier AVANT toute vérification de mot de passe si l'email OU l'IP est bloqué
    const lockState = await checkLockout(reqEmail, clientIp);
    if (lockState.locked) {
      res.setHeader('Retry-After', String(lockState.retryAfterSeconds));
      return res.status(429).json({
        success: false,
        locked: true,
        remainingMinutes: lockState.remainingMinutes,
        retryAfterSeconds: lockState.retryAfterSeconds,
        lockedUntil: lockState.lockedUntil,
        error: `Trop de tentatives, réessayez dans 5 minutes. Il reste ${lockState.remainingMinutes} min.`,
      });
    }

    const isEmailValid = timingSafeEqualStr(reqEmail, expectedEmail);
    const isPasswordValid = timingSafeEqualStr(reqPassword, expectedPassword);

    if (!isEmailValid || !isPasswordValid) {
      const failedState = await recordFailedAttempt(reqEmail, clientIp);
      if (failedState.locked) {
        res.setHeader('Retry-After', String(failedState.retryAfterSeconds));
        return res.status(429).json({
          success: false,
          locked: true,
          remainingMinutes: failedState.remainingMinutes,
          retryAfterSeconds: failedState.retryAfterSeconds,
          lockedUntil: failedState.lockedUntil,
          error: `Trop de tentatives, réessayez dans 5 minutes. Il reste ${failedState.remainingMinutes} min.`,
        });
      }

      const unit = failedState.remainingAttempts === 1 ? 'tentative' : 'tentatives';
      return res.status(401).json({
        success: false,
        locked: false,
        remainingAttempts: failedState.remainingAttempts,
        error: `Mot de passe incorrect. Il vous reste ${failedState.remainingAttempts} ${unit} avant blocage 5 min.`,
      });
    }

    // 2. Connexion réussie : réinitialiser attempts = 0 et locked_until = NULL
    await resetAttempts(reqEmail, clientIp);

    const nowSec = Math.floor(Date.now() / 1000);
    const tokenPayload = {
      sub: 'super_admin',
      email: reqEmail,
      role: 'super_admin',
      iat: nowSec,
      exp: nowSec + 24 * 3600,
    };

    const token = signJwt(tokenPayload, jwtSecret);

    return res.status(200).json({
      success: true,
      message: 'Authentification Super Admin réussie.',
      token,
      super_admin_token: token,
      redirect: '/#/efa-admin',
    });
  } catch {
    return res.status(500).json({
      success: false,
      error: 'Erreur interne lors de la connexion Super Admin.',
    });
  }
}
