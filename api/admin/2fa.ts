import crypto from 'crypto';
import { generateSecret, generateURI, verifySync } from 'otplib';
import QRCode from 'qrcode';

function base64UrlDecode(segment: string): string {
  const b64 = segment.replace(/-/g, '+').replace(/_/g, '/');
  const padded = b64.padEnd(Math.ceil(b64.length / 4) * 4, '=');
  return Buffer.from(padded, 'base64').toString('utf8');
}

function base64UrlEncode(input: string | Buffer): string {
  return Buffer.from(input)
    .toString('base64')
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '');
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

function verifyAdminJwt(
  token: string,
  secret: string,
  expectedEmail: string
): boolean {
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
    if (
      typeof parsed.email !== 'string' ||
      !timingSafeEqualStr(parsed.email.trim().toLowerCase(), expectedEmail)
    ) {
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

function encryptSecret(plaintext: string, key: Buffer): string {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const encrypted = Buffer.concat([
    cipher.update(plaintext, 'utf8'),
    cipher.final(),
  ]);
  const tag = cipher.getAuthTag();
  return `enc:v1:${iv.toString('hex')}:${tag.toString('hex')}:${encrypted.toString('hex')}`;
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

function generateBackupCodes(count = 8): string[] {
  const alphabet = '23456789ABCDEFGHJKLMNPQRSTUVWXYZ';
  const codes = new Set<string>();
  while (codes.size < count) {
    const bytes = crypto.randomBytes(8);
    let raw = '';
    for (let i = 0; i < 8; i++) {
      raw += alphabet[bytes[i] % alphabet.length];
    }
    codes.add(`${raw.slice(0, 4)}-${raw.slice(4, 8)}`);
  }
  return Array.from(codes);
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

interface MemoryTwoFactorRecord {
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

function checkMemoryLockout(email: string, ip: string): LockoutResult {
  const nowMs = Date.now();
  let activeLockUntil: number | null = null;
  for (const key of getMemoryKeys(email, ip)) {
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
  if (activeLockUntil && activeLockUntil > nowMs) {
    const retryAfterSeconds = Math.max(1, Math.ceil((activeLockUntil - nowMs) / 1000));
    return {
      locked: true,
      remainingAttempts: 0,
      remainingMinutes: Math.max(1, Math.ceil(retryAfterSeconds / 60)),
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
  const existing = checkMemoryLockout(email, ip);
  if (existing.locked) return existing;
  const nowMs = Date.now();
  const keys = getMemoryKeys(email, ip);
  let maxAttempts = 0;
  for (const key of keys) {
    const cur = memoryAttemptStore.get(key)?.attempts || 0;
    if (cur > maxAttempts) maxAttempts = cur;
  }
  const next = maxAttempts + 1;
  if (next >= MAX_ADMIN_LOGIN_ATTEMPTS) {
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
      retryAfterSeconds: 300,
      lockedUntil: new Date(lockUntilMs).toISOString(),
    };
  }
  for (const key of keys) {
    memoryAttemptStore.set(key, {
      attempts: next,
      lockedUntilMs: null,
      lastAttemptMs: nowMs,
    });
  }
  return {
    locked: false,
    remainingAttempts: Math.max(0, MAX_ADMIN_LOGIN_ATTEMPTS - next),
    remainingMinutes: 0,
    retryAfterSeconds: 0,
    lockedUntil: null,
  };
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
  if (rpc.ok && rpc.data) return normalizeRpcResult(rpc.data);
  return checkMemoryLockout(email, ip);
}

async function recordFailedAttempt(email: string, ip: string): Promise<LockoutResult> {
  const rpc = await callSupabaseRpc('record_super_admin_failed_attempt', {
    p_email: email,
    p_ip: ip,
  });
  if (rpc.ok && rpc.data) return normalizeRpcResult(rpc.data);
  return recordMemoryFailedAttempt(email, ip);
}

async function resetAttempts(email: string, ip: string): Promise<void> {
  for (const k of getMemoryKeys(email, ip)) {
    memoryAttemptStore.delete(k);
  }
  await callSupabaseRpc('reset_super_admin_attempts', {
    p_email: email,
    p_ip: ip,
  });
}

async function getStatus(email: string) {
  const rpc = await callSupabaseRpc('get_super_admin_2fa_status', {
    p_email: email,
  });
  if (rpc.ok && rpc.data) {
    return {
      twoFactorEnabled: Boolean(rpc.data.two_factor_enabled),
      remainingBackupCodesCount: Number(rpc.data.remaining_backup_codes_count || 0),
    };
  }
  const mem = memory2faStore.get(email);
  return {
    twoFactorEnabled: Boolean(mem?.two_factor_enabled),
    remainingBackupCodesCount: mem?.two_factor_backup_codes?.length || 0,
  };
}

async function getRecord(email: string, serverProof: string) {
  const rpc = await callSupabaseRpc('get_super_admin_2fa_record', {
    p_email: email,
    p_server_proof: serverProof,
  });
  if (rpc.ok && rpc.data) {
    return {
      two_factor_enabled: Boolean(rpc.data.two_factor_enabled),
      two_factor_secret: rpc.data.two_factor_secret || null,
      two_factor_pending_secret: rpc.data.two_factor_pending_secret || null,
    };
  }
  const mem = memory2faStore.get(email);
  return {
    two_factor_enabled: Boolean(mem?.two_factor_enabled),
    two_factor_secret: mem?.two_factor_secret || null,
    two_factor_pending_secret: mem?.two_factor_pending_secret || null,
  };
}

async function savePendingSecret(
  email: string,
  encryptedPending: string,
  serverProof: string
): Promise<{ ok: boolean; error?: string }> {
  const rpc = await callSupabaseRpc('upsert_super_admin_2fa_pending', {
    p_email: email,
    p_pending_secret: encryptedPending,
    p_server_proof: serverProof,
  });
  if (rpc.ok && rpc.data) {
    if (rpc.data.ok === false) {
      return { ok: false, error: String(rpc.data.error || 'already_enabled') };
    }
    return { ok: true };
  }
  const existing = memory2faStore.get(email);
  if (existing?.two_factor_enabled) {
    return { ok: false, error: 'already_enabled' };
  }
  memory2faStore.set(email, {
    email,
    two_factor_secret: existing?.two_factor_secret || null,
    two_factor_enabled: false,
    two_factor_backup_codes: existing?.two_factor_backup_codes || [],
    two_factor_pending_secret: encryptedPending,
  });
  return { ok: true };
}

async function activateTwoFactor(
  email: string,
  encryptedSecret: string,
  hashedBackupCodes: string[],
  serverProof: string
): Promise<boolean> {
  const rpc = await callSupabaseRpc('activate_super_admin_2fa', {
    p_email: email,
    p_secret: encryptedSecret,
    p_backup_codes: hashedBackupCodes,
    p_server_proof: serverProof,
  });
  if (rpc.ok && rpc.data?.ok) {
    return true;
  }
  memory2faStore.set(email, {
    email,
    two_factor_secret: encryptedSecret,
    two_factor_enabled: true,
    two_factor_backup_codes: hashedBackupCodes,
    two_factor_pending_secret: null,
  });
  return true;
}

async function disableTwoFactor(email: string, serverProof: string): Promise<boolean> {
  const rpc = await callSupabaseRpc('disable_super_admin_2fa', {
    p_email: email,
    p_server_proof: serverProof,
  });
  if (rpc.ok && rpc.data?.ok) {
    return true;
  }
  memory2faStore.set(email, {
    email,
    two_factor_secret: null,
    two_factor_enabled: false,
    two_factor_backup_codes: [],
    two_factor_pending_secret: null,
  });
  return true;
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
  const authHeader = String(req.headers?.authorization || '');
  const bearer = authHeader.replace(/^Bearer\s+/i, '').trim();

  if (!bearer || !verifyAdminJwt(bearer, jwtSecret, expectedEmail)) {
    return res.status(401).json({
      success: false,
      error: 'Authentification Super Admin requise.',
    });
  }

  if (req.method === 'GET') {
    const status = await getStatus(expectedEmail);
    return res.status(200).json({
      success: true,
      twoFactorEnabled: status.twoFactorEnabled,
      remainingBackupCodesCount: status.remainingBackupCodesCount,
      email: expectedEmail,
    });
  }

  if (req.method !== 'POST') {
    return res.status(405).json({
      success: false,
      error: 'Méthode non autorisée.',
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

    const action = String(body?.action || '').trim();
    const serverProof = deriveServerProof(expectedPassword);
    const encKey = deriveEncryptionKey(expectedPassword);
    const clientIp = extractClientIp(req);

    // 1. SETUP : Générer un secret TOTP + QR code (sans activer tant que non confirmé)
    if (action === 'setup') {
      const status = await getStatus(expectedEmail);
      if (status.twoFactorEnabled) {
        return res.status(400).json({
          success: false,
          error: 'La double authentification est déjà activée.',
        });
      }

      const secret = generateSecret();
      const otpauthUri = generateURI({
        issuer: 'EFA GARDE',
        label: expectedEmail,
        secret,
      });
      const qrCodeDataUrl = await QRCode.toDataURL(otpauthUri, {
        width: 220,
        margin: 2,
      });

      const encryptedPending = encryptSecret(secret, encKey);
      const saved = await savePendingSecret(
        expectedEmail,
        encryptedPending,
        serverProof
      );
      if (!saved.ok) {
        return res.status(400).json({
          success: false,
          error: 'La double authentification est déjà activée.',
        });
      }

      return res.status(200).json({
        success: true,
        qrCodeDataUrl,
        manualSecret: secret,
        issuer: 'EFA GARDE',
        account: expectedEmail,
      });
    }

    // 2. CONFIRM : Vérifier code à 6 chiffres -> activer 2FA + générer 8 codes de secours hashés
    if (action === 'confirm') {
      const code = String(body?.code || '').replace(/\s+/g, '');
      if (!/^\d{6}$/.test(code)) {
        return res.status(400).json({
          success: false,
          error: 'Veuillez saisir le code à 6 chiffres affiché dans votre application Authenticator.',
        });
      }

      const record = await getRecord(expectedEmail, serverProof);
      if (record.two_factor_enabled) {
        return res.status(400).json({
          success: false,
          error: 'La double authentification est déjà activée.',
        });
      }

      if (!record.two_factor_pending_secret) {
        return res.status(400).json({
          success: false,
          error: 'Aucune configuration 2FA en attente. Cliquez sur Activer la double authentification.',
        });
      }

      const pendingSecret = decryptSecret(record.two_factor_pending_secret, encKey);
      if (!pendingSecret) {
        return res.status(400).json({
          success: false,
          error: 'Secret temporaire invalide. Veuillez relancer la configuration 2FA.',
        });
      }

      const check = verifySync({
        token: code,
        secret: pendingSecret,
        epochTolerance: 30,
      });
      if (!check?.valid) {
        return res.status(400).json({
          success: false,
          error: 'Code à 6 chiffres invalide ou expiré. Vérifiez votre application et réessayez.',
        });
      }

      const plaintextBackupCodes = generateBackupCodes(8);
      const hashedBackupCodes = plaintextBackupCodes.map((c) =>
        hashBackupCode(normalizeBackupCode(c), expectedPassword)
      );
      const encryptedActiveSecret = encryptSecret(pendingSecret, encKey);

      await activateTwoFactor(
        expectedEmail,
        encryptedActiveSecret,
        hashedBackupCodes,
        serverProof
      );

      void callSupabaseRpc('log_audit_event', {
        p_actor_id: 'super_admin',
        p_actor_role: 'SUPER_ADMIN',
        p_actor_email: expectedEmail,
        p_action: 'TOGGLE_2FA',
        p_target_id: 'super_admin_2fa',
        p_target_type: 'security',
        p_old_value: { two_factor_enabled: false },
        p_new_value: { two_factor_enabled: true },
        p_ip_address: clientIp,
        p_server_proof: serverProof,
      }).catch(() => {});

      return res.status(200).json({
        success: true,
        twoFactorEnabled: true,
        backupCodes: plaintextBackupCodes,
        remainingBackupCodesCount: plaintextBackupCodes.length,
      });
    }

    // 3. DISABLE : Demande mot de passe + code 2FA actuel pour désactiver
    if (action === 'disable') {
      const password = String(body?.password || '').trim();
      const code = String(body?.code || '').replace(/\s+/g, '');

      if (!password || !code) {
        return res.status(400).json({
          success: false,
          error: 'Mot de passe Super Admin et code 2FA actuel requis.',
        });
      }

      const lockState = await checkLockout(expectedEmail, clientIp);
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

      const record = await getRecord(expectedEmail, serverProof);
      if (!record.two_factor_enabled || !record.two_factor_secret) {
        return res.status(400).json({
          success: false,
          error: 'La double authentification n’est pas activée.',
        });
      }

      const isPasswordValid = timingSafeEqualStr(password, expectedPassword);
      let isTotpValid = false;
      if (/^\d{6}$/.test(code)) {
        const activeSecret = decryptSecret(record.two_factor_secret, encKey);
        if (activeSecret) {
          const check = verifySync({
            token: code,
            secret: activeSecret,
            epochTolerance: 30,
          });
          isTotpValid = Boolean(check?.valid);
        }
      }

      if (!isPasswordValid || !isTotpValid) {
        const failed = await recordFailedAttempt(expectedEmail, clientIp);
        if (failed.locked) {
          res.setHeader('Retry-After', String(failed.retryAfterSeconds));
          return res.status(429).json({
            success: false,
            locked: true,
            remainingMinutes: failed.remainingMinutes,
            retryAfterSeconds: failed.retryAfterSeconds,
            lockedUntil: failed.lockedUntil,
            error: `Trop de tentatives, réessayez dans 5 minutes. Il reste ${failed.remainingMinutes} min.`,
          });
        }
        const unit = failed.remainingAttempts === 1 ? 'tentative' : 'tentatives';
        return res.status(401).json({
          success: false,
          locked: false,
          remainingAttempts: failed.remainingAttempts,
          error: `Mot de passe ou code 2FA actuel incorrect. Il vous reste ${failed.remainingAttempts} ${unit} avant blocage 5 min.`,
        });
      }

      await resetAttempts(expectedEmail, clientIp);
      await disableTwoFactor(expectedEmail, serverProof);

      void callSupabaseRpc('log_audit_event', {
        p_actor_id: 'super_admin',
        p_actor_role: 'SUPER_ADMIN',
        p_actor_email: expectedEmail,
        p_action: 'TOGGLE_2FA',
        p_target_id: 'super_admin_2fa',
        p_target_type: 'security',
        p_old_value: { two_factor_enabled: true },
        p_new_value: { two_factor_enabled: false },
        p_ip_address: clientIp,
        p_server_proof: serverProof,
      }).catch(() => {});

      return res.status(200).json({
        success: true,
        twoFactorEnabled: false,
        remainingBackupCodesCount: 0,
      });
    }

    return res.status(400).json({
      success: false,
      error: 'Action 2FA non reconnue.',
    });
  } catch {
    return res.status(500).json({
      success: false,
      error: 'Erreur interne lors de la configuration 2FA.',
    });
  }
}
