import crypto from 'crypto';
import { verifySync } from 'otplib';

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

function deriveEncryptionKey(expectedPassword: string): Buffer {
  const raw =
    process.env.TWO_FACTOR_ENCRYPTION_KEY?.trim() ||
    process.env.JWT_SECRET?.trim() ||
    `${expectedPassword}:efa-garde-2fa-aes256-v1`;
  return crypto.createHash('sha256').update(raw).digest();
}

function deriveBackupHmacKey(expectedPassword: string): Buffer {
  const raw =
    process.env.TWO_FACTOR_ENCRYPTION_KEY?.trim() ||
    process.env.JWT_SECRET?.trim() ||
    `${expectedPassword}:efa-garde-2fa-backup-hmac-v1`;
  return crypto.createHash('sha256').update(`backup:${raw}`).digest();
}

function deriveServerProof(expectedPassword: string): string {
  const raw =
    process.env.TWO_FACTOR_ENCRYPTION_KEY?.trim() ||
    process.env.JWT_SECRET?.trim() ||
    expectedPassword;
  return crypto
    .createHash('sha256')
    .update(`efa-2fa-rpc-proof:${raw}`)
    .digest('hex');
}

function decryptSecret(payload: string, key: Buffer): string | null {
  if (!payload || typeof payload !== 'string') return null;
  const parts = payload.split(':');
  if (parts.length !== 5 || parts[0] !== 'enc' || parts[1] !== 'v1') {
    return null;
  }
  try {
    const iv = Buffer.from(parts[2], 'hex');
    const tag = Buffer.from(parts[3], 'hex');
    const ciphertext = Buffer.from(parts[4], 'hex');
    const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
    decipher.setAuthTag(tag);
    const plain = Buffer.concat([decipher.update(ciphertext), decipher.final()]);
    return plain.toString('utf8');
  } catch {
    return null;
  }
}

function normalizeBackupCode(code: string): string {
  return String(code || '')
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, '');
}

function hashBackupCode(normalizedCode: string, expectedPassword: string): string {
  return crypto
    .createHmac('sha256', deriveBackupHmacKey(expectedPassword))
    .update(normalizedCode)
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

function verifyJwtPayload(token: string, secret: string): Record<string, any> | null {
  const parts = token.trim().split('.');
  if (parts.length !== 3) return null;
  const [header, body, sig] = parts;
  if (!header || !body || !sig) return null;

  const expectedSig = base64UrlEncode(
    crypto.createHmac('sha256', secret).update(`${header}.${body}`).digest()
  );
  if (!timingSafeEqualStr(sig, expectedSig)) return null;

  try {
    const parsed = JSON.parse(base64UrlDecode(body));
    const nowSec = Math.floor(Date.now() / 1000);
    if (!parsed || typeof parsed.exp !== 'number' || parsed.exp <= nowSec) {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

function verifyJwt(token: string, secret: string): boolean {
  const parsed = verifyJwtPayload(token, secret);
  return Boolean(
    parsed && parsed.role === 'super_admin' && parsed.sub === 'super_admin'
  );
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

export interface MemoryTwoFactorRecord {
  email: string;
  two_factor_secret: string | null;
  two_factor_enabled: boolean;
  two_factor_backup_codes: string[];
  two_factor_pending_secret: string | null;
}

const MAX_ADMIN_LOGIN_ATTEMPTS = 3;
const LOCKOUT_DURATION_MS = 5 * 60 * 1000;

const globalStore = globalThis as typeof globalThis & {
  __efaSuperAdminAttempts?: Map<string, MemoryAttemptBucket>;
  __efaSuperAdmin2faStore?: Map<string, MemoryTwoFactorRecord>;
};
const memoryAttemptStore: Map<string, MemoryAttemptBucket> =
  globalStore.__efaSuperAdminAttempts || new Map<string, MemoryAttemptBucket>();
globalStore.__efaSuperAdminAttempts = memoryAttemptStore;

const memory2faStore: Map<string, MemoryTwoFactorRecord> =
  globalStore.__efaSuperAdmin2faStore || new Map<string, MemoryTwoFactorRecord>();
globalStore.__efaSuperAdmin2faStore = memory2faStore;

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

async function callSupabaseRpc(
  fnName: string,
  params: Record<string, any>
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
      body: JSON.stringify(params),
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
  const rpc = await callSupabaseRpc('check_super_admin_lockout', {
    p_email: email,
    p_ip: ip,
  });
  if (rpc.ok && rpc.data) {
    return normalizeRpcResult(rpc.data);
  }
  return checkMemoryLockout(email, ip);
}

async function recordFailedAttempt(email: string, ip: string): Promise<LockoutResult> {
  const rpc = await callSupabaseRpc('record_super_admin_failed_attempt', {
    p_email: email,
    p_ip: ip,
  });
  if (rpc.ok && rpc.data) {
    return normalizeRpcResult(rpc.data);
  }
  return recordMemoryFailedAttempt(email, ip);
}

async function resetAttempts(email: string, ip: string): Promise<void> {
  resetMemoryAttempts(email, ip);
  await callSupabaseRpc('reset_super_admin_attempts', {
    p_email: email,
    p_ip: ip,
  });
}

async function recordLoginAudit(params: {
  action: 'LOGIN' | 'LOGIN_FAILED';
  email: string;
  ip: string;
  serverProof: string;
  details?: Record<string, any>;
}): Promise<void> {
  await callSupabaseRpc('log_audit_event', {
    p_actor_id: 'super_admin',
    p_actor_role: 'SUPER_ADMIN',
    p_actor_email: params.email,
    p_action: params.action,
    p_target_id: 'super_admin_session',
    p_target_type: 'auth',
    p_old_value: null,
    p_new_value: {
      ip: params.ip,
      ...(params.details || {}),
    },
    p_ip_address: params.ip,
    p_server_proof: params.serverProof,
  }).catch(() => {});
}

async function getTwoFactorStatus(email: string): Promise<{ two_factor_enabled: boolean }> {
  const rpc = await callSupabaseRpc('get_super_admin_2fa_status', {
    p_email: email,
  });
  if (rpc.ok && rpc.data) {
    return { two_factor_enabled: Boolean(rpc.data.two_factor_enabled) };
  }
  const mem = memory2faStore.get(email);
  return { two_factor_enabled: Boolean(mem?.two_factor_enabled) };
}

async function getTwoFactorRecord(
  email: string,
  serverProof: string
): Promise<{
  two_factor_enabled: boolean;
  two_factor_secret: string | null;
}> {
  const rpc = await callSupabaseRpc('get_super_admin_2fa_record', {
    p_email: email,
    p_server_proof: serverProof,
  });
  if (rpc.ok && rpc.data) {
    return {
      two_factor_enabled: Boolean(rpc.data.two_factor_enabled),
      two_factor_secret: rpc.data.two_factor_secret || null,
    };
  }
  const mem = memory2faStore.get(email);
  return {
    two_factor_enabled: Boolean(mem?.two_factor_enabled),
    two_factor_secret: mem?.two_factor_secret || null,
  };
}

async function consumeBackupCode(
  email: string,
  codeHash: string,
  serverProof: string
): Promise<{ valid: boolean; remainingCount: number }> {
  const rpc = await callSupabaseRpc('consume_super_admin_backup_code', {
    p_email: email,
    p_code_hash: codeHash,
    p_server_proof: serverProof,
  });
  if (rpc.ok && rpc.data) {
    return {
      valid: Boolean(rpc.data.valid),
      remainingCount: Number(rpc.data.remaining_count ?? 0),
    };
  }

  const mem = memory2faStore.get(email);
  if (!mem || !mem.two_factor_enabled) {
    return { valid: false, remainingCount: 0 };
  }
  const idx = mem.two_factor_backup_codes.findIndex((h) =>
    timingSafeEqualStr(h, codeHash)
  );
  if (idx === -1) {
    return { valid: false, remainingCount: mem.two_factor_backup_codes.length };
  }
  mem.two_factor_backup_codes.splice(idx, 1);
  memory2faStore.set(email, mem);
  return { valid: true, remainingCount: mem.two_factor_backup_codes.length };
}

function applySafeCorsHeaders(req: any, res: any): void {
  const requestOrigin = typeof req?.headers?.origin === 'string' ? req.headers.origin : '';
  if (requestOrigin) {
    try {
      const originUrl = new URL(requestOrigin);
      const hostHeader = String(
        req?.headers?.['x-forwarded-host'] || req?.headers?.host || ''
      ).split(':')[0];
      if (
        !hostHeader ||
        originUrl.hostname === hostHeader ||
        originUrl.hostname === 'localhost' ||
        originUrl.hostname === '127.0.0.1'
      ) {
        res.setHeader('Access-Control-Allow-Origin', requestOrigin);
        res.setHeader('Vary', 'Origin');
      }
    } catch {
      // Ignore malformed Origin header
    }
  }
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');
}

export default async function handler(req: any, res: any) {
  applySafeCorsHeaders(req, res);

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

    const clientIp = extractClientIp(req);
    const challengeToken = String(body?.challengeToken || '').trim();

    // =========================================================================
    // ÉTAPE 2 : VÉRIFICATION CODE 2FA (TOTP 6 chiffres OU CODE DE SECOURS)
    // =========================================================================
    if (challengeToken) {
      const challenge = verifyJwtPayload(challengeToken, jwtSecret);
      if (
        !challenge ||
        challenge.sub !== 'super_admin_2fa_challenge' ||
        challenge.purpose !== '2fa_challenge' ||
        typeof challenge.email !== 'string' ||
        !timingSafeEqualStr(challenge.email.trim().toLowerCase(), expectedEmail)
      ) {
        return res.status(401).json({
          success: false,
          challengeExpired: true,
          error: 'Session de vérification expirée. Veuillez ressaisir vos identifiants.',
        });
      }

      const reqEmail = expectedEmail;

      // Vérifier AVANT le code TOTP/secours si bloqué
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

      const serverProof = deriveServerProof(expectedPassword);
      const encKey = deriveEncryptionKey(expectedPassword);
      const useBackupCode = Boolean(body?.useBackupCode || body?.backupCode);

      let verified = false;
      let usedBackupCode = false;
      let remainingBackupCodesCount: number | undefined;

      if (useBackupCode) {
        const rawBackup = String(body?.backupCode || body?.code || '');
        const normalized = normalizeBackupCode(rawBackup);
        if (normalized.length >= 6) {
          const codeHash = hashBackupCode(normalized, expectedPassword);
          const consumed = await consumeBackupCode(reqEmail, codeHash, serverProof);
          if (consumed.valid) {
            verified = true;
            usedBackupCode = true;
            remainingBackupCodesCount = consumed.remainingCount;
          }
        }
      } else {
        const cleanTotp = String(body?.totpCode || body?.code || '').replace(/\s+/g, '');
        if (/^\d{6}$/.test(cleanTotp)) {
          const record = await getTwoFactorRecord(reqEmail, serverProof);
          if (record.two_factor_enabled && record.two_factor_secret) {
            const secret = decryptSecret(record.two_factor_secret, encKey);
            if (secret) {
              const totpCheck = verifySync({
                token: cleanTotp,
                secret,
                epochTolerance: 30,
              });
              verified = Boolean(totpCheck?.valid);
            }
          }
        }
      }

      if (!verified) {
        const failedState = await recordFailedAttempt(reqEmail, clientIp);
        void recordLoginAudit({
          action: 'LOGIN_FAILED',
          email: reqEmail,
          ip: clientIp,
          serverProof,
          details: { step: useBackupCode ? '2fa_backup_code' : '2fa_totp', locked: failedState.locked },
        });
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
          error: useBackupCode
            ? `Code de secours invalide ou déjà utilisé. Il vous reste ${failedState.remainingAttempts} ${unit} avant blocage 5 min.`
            : `Code Google Authenticator incorrect. Il vous reste ${failedState.remainingAttempts} ${unit} avant blocage 5 min.`,
        });
      }

      await resetAttempts(reqEmail, clientIp);
      void recordLoginAudit({
        action: 'LOGIN',
        email: reqEmail,
        ip: clientIp,
        serverProof,
        details: { two_factor_verified: true, used_backup_code: usedBackupCode },
      });

      const nowSec = Math.floor(Date.now() / 1000);
      const tokenPayload = {
        sub: 'super_admin',
        email: reqEmail,
        role: 'super_admin',
        two_factor_verified: true,
        iat: nowSec,
        exp: nowSec + 24 * 3600,
      };
      const token = signJwt(tokenPayload, jwtSecret);

      return res.status(200).json({
        success: true,
        requires2FA: false,
        usedBackupCode,
        remainingBackupCodesCount,
        message: 'Authentification Super Admin réussie.',
        token,
        super_admin_token: token,
        redirect: '/#/efa-admin',
      });
    }

    // =========================================================================
    // ÉTAPE 1 : EMAIL + MOT DE PASSE (+ RATE LIMIT)
    // =========================================================================
    const { email, password } = body || {};
    const reqEmail = String(email || '').trim().toLowerCase();
    const reqPassword = String(password || '').trim();

    if (!reqEmail || !reqPassword) {
      return res.status(400).json({
        success: false,
        error: 'Email et mot de passe requis.',
      });
    }

    // 1. Vérifier AVANT toute vérification de mot de passe si l'email OU l'IP est bloqué
    const serverProof = deriveServerProof(expectedPassword);
    const lockState = await checkLockout(reqEmail, clientIp);
    if (lockState.locked) {
      void recordLoginAudit({
        action: 'LOGIN_FAILED',
        email: reqEmail,
        ip: clientIp,
        serverProof,
        details: { reason: 'rate_limit_locked', remainingMinutes: lockState.remainingMinutes },
      });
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
      void recordLoginAudit({
        action: 'LOGIN_FAILED',
        email: reqEmail,
        ip: clientIp,
        serverProof,
        details: { step: 'password', locked: failedState.locked },
      });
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

    // 2. Identifiants valides : réinitialiser les échecs Step 1
    await resetAttempts(reqEmail, clientIp);

    // 3. Vérifier si la 2FA est activée pour ce Super Admin
    const twoFactorStatus = await getTwoFactorStatus(reqEmail);
    if (twoFactorStatus.two_factor_enabled) {
      const nowSec = Math.floor(Date.now() / 1000);
      const nextChallengeToken = signJwt(
        {
          sub: 'super_admin_2fa_challenge',
          purpose: '2fa_challenge',
          email: reqEmail,
          iat: nowSec,
          exp: nowSec + 300,
        },
        jwtSecret
      );

      return res.status(200).json({
        success: true,
        requires2FA: true,
        challengeToken: nextChallengeToken,
        message: 'Entrez le code à 6 chiffres de Google Authenticator.',
      });
    }

    // 4. Si 2FA désactivée -> connexion directe comme avant
    void recordLoginAudit({
      action: 'LOGIN',
      email: reqEmail,
      ip: clientIp,
      serverProof,
      details: { two_factor_verified: false },
    });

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
      requires2FA: false,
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
