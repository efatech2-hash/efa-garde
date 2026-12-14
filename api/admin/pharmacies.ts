import crypto from 'crypto';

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

function verifyAdminJwt(
  token: string,
  secret: string,
  expectedEmail: string
): { valid: boolean; email?: string } {
  const parts = token.trim().split('.');
  if (parts.length !== 3) return { valid: false };
  const [header, body, sig] = parts;
  if (!header || !body || !sig) return { valid: false };

  const expectedSig = base64UrlEncode(
    crypto.createHmac('sha256', secret).update(`${header}.${body}`).digest()
  );
  if (!timingSafeEqualStr(sig, expectedSig)) return { valid: false };

  try {
    const parsed = JSON.parse(base64UrlDecode(body));
    const nowSec = Math.floor(Date.now() / 1000);
    if (!parsed || parsed.role !== 'super_admin' || parsed.sub !== 'super_admin') {
      return { valid: false };
    }
    if (
      typeof parsed.email !== 'string' ||
      !timingSafeEqualStr(parsed.email.trim().toLowerCase(), expectedEmail)
    ) {
      return { valid: false };
    }
    if (typeof parsed.exp !== 'number' || parsed.exp <= nowSec) {
      return { valid: false };
    }
    return { valid: true, email: parsed.email.trim().toLowerCase() };
  } catch {
    return { valid: false };
  }
}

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
  res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');
}

async function callSupabaseRpc(
  fnName: string,
  params: Record<string, any>
): Promise<{ ok: boolean; status?: number; data?: any; error?: string }> {
  const url = String(
    process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL || ''
  )
    .trim()
    .replace(/\/+$/, '');
  const key = String(
    process.env.SUPABASE_SERVICE_ROLE_KEY ||
      process.env.SUPABASE_ANON_KEY ||
      process.env.VITE_SUPABASE_ANON_KEY ||
      ''
  ).trim();

  if (!url || !key) {
    return { ok: false, error: 'Configuration Supabase manquante.' };
  }

  try {
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), 6000);
    const resp = await fetch(`${url}/rest/v1/rpc/${fnName}`, {
      method: 'POST',
      headers: {
        apikey: key,
        Authorization: `Bearer ${key}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(params),
      signal: controller.signal,
    });
    clearTimeout(timeoutId);
    const data = await resp.json().catch(() => null);
    if (!resp.ok) {
      return {
        ok: false,
        status: resp.status,
        error: data?.message || `RPC HTTP ${resp.status}`,
      };
    }
    return { ok: true, status: resp.status, data };
  } catch (err: any) {
    return { ok: false, error: err?.message || 'Erreur réseau Supabase' };
  }
}

export default async function handler(req: any, res: any) {
  applySafeCorsHeaders(req, res);

  if (req.method === 'OPTIONS') {
    return res.status(200).end();
  }

  if (req.method !== 'POST') {
    return res.status(405).json({
      success: false,
      error: 'Méthode non autorisée. Utilisez POST.',
    });
  }

  const expectedEmail = String(
    process.env.SUPER_ADMIN_EMAIL || process.env.VITE_SUPER_ADMIN_EMAIL || ''
  )
    .trim()
    .toLowerCase();

  const expectedPassword = String(
    process.env.SUPER_ADMIN_PASSWORD || process.env.VITE_SUPER_ADMIN_PASSWORD || ''
  ).trim();

  if (!expectedEmail || !expectedPassword) {
    return res.status(503).json({
      success: false,
      error: 'Configuration Super Admin manquante sur le serveur.',
    });
  }

  const jwtSecret = resolveJwtSecret(expectedPassword);
  const serverProof = deriveServerProof(expectedPassword);

  const authHeader = String(req.headers?.authorization || '');
  const bearer = authHeader.replace(/^Bearer\s+/i, '').trim();
  const authCheck = bearer
    ? verifyAdminJwt(bearer, jwtSecret, expectedEmail)
    : { valid: false };

  if (!authCheck.valid) {
    return res.status(401).json({
      success: false,
      error: 'Accès refusé : rôle SUPER_ADMIN requis.',
    });
  }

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

  const pharmacyId = String(body?.pharmacyId || '').trim();
  const patch = body?.patch && typeof body.patch === 'object' ? body.patch : {};
  const auditAction = String(body?.auditAction || 'UPDATE_PHARMACY')
    .trim()
    .toUpperCase();

  if (!pharmacyId) {
    return res.status(400).json({
      success: false,
      error: 'pharmacyId requis.',
    });
  }

  const clientIp = extractClientIp(req);
  const rpc = await callSupabaseRpc('admin_mutate_pharmacy', {
    p_pharmacy_id: pharmacyId,
    p_patch: patch,
    p_audit_action: auditAction,
    p_actor_email: authCheck.email || expectedEmail,
    p_ip_address: clientIp,
    p_server_proof: serverProof,
  });

  if (!rpc.ok || rpc.data?.ok === false) {
    return res.status(rpc.data?.error === 'not_found' ? 404 : 500).json({
      success: false,
      error: rpc.error || rpc.data?.error || 'Échec de mise à jour sécurisée.',
    });
  }

  return res.status(200).json({
    success: true,
    pharmacy: rpc.data?.pharmacy || null,
  });
}
