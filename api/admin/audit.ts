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
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');
}

function getSupabaseEnv() {
  const url = String(
    process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL || ''
  )
    .trim()
    .replace(/\/+$/, '');
  const serviceKey = String(process.env.SUPABASE_SERVICE_ROLE_KEY || '').trim();
  const fallbackKey = String(
    process.env.SUPABASE_ANON_KEY || process.env.VITE_SUPABASE_ANON_KEY || ''
  ).trim();
  return {
    url,
    key: serviceKey || fallbackKey,
    hasServiceRole: Boolean(serviceKey),
  };
}

async function callSupabaseRpc(
  fnName: string,
  params: Record<string, any>
): Promise<{ ok: boolean; status?: number; data?: any; error?: string }> {
  const { url, key } = getSupabaseEnv();
  if (!url || !key) {
    return { ok: false, error: 'Supabase non configuré.' };
  }
  try {
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), 5000);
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
    const json = await resp.json().catch(() => null);
    if (!resp.ok) {
      return {
        ok: false,
        status: resp.status,
        error: json?.message || `RPC HTTP ${resp.status}`,
      };
    }
    return { ok: true, status: resp.status, data: json };
  } catch (err: any) {
    return { ok: false, error: err?.message || 'Network error' };
  }
}

export default async function handler(req: any, res: any) {
  applySafeCorsHeaders(req, res);

  if (req.method === 'OPTIONS') {
    return res.status(200).end();
  }

  // Immutabilité : refus strict de modification/suppression sur les journaux d'audit
  if (req.method === 'PUT' || req.method === 'PATCH' || req.method === 'DELETE') {
    return res.status(405).json({
      success: false,
      error: "Les journaux d'audit sont strictement immuables : modification et suppression interdites.",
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

  const jwtSecret = expectedPassword ? resolveJwtSecret(expectedPassword) : '';
  const serverProof = expectedPassword ? deriveServerProof(expectedPassword) : '';

  const authHeader = String(req.headers?.authorization || '');
  const bearer = authHeader.replace(/^Bearer\s+/i, '').trim();
  const authCheck =
    bearer && jwtSecret && expectedEmail
      ? verifyAdminJwt(bearer, jwtSecret, expectedEmail)
      : { valid: false };

  // LECTURE DES LOGS : réservée STRICTEMENT au Super Admin authentifié par JWT
  if (req.method === 'GET') {
    if (!authCheck.valid) {
      return res.status(401).json({
        success: false,
        error: 'Accès refusé : jeton Super Admin requis pour lire les journaux d’audit.',
      });
    }

    const reqUrl = new URL(req.url || '/api/admin/audit', 'http://localhost');
    const action = reqUrl.searchParams.get('action') || null;
    const actorEmail = reqUrl.searchParams.get('actor_email') || null;
    const search = reqUrl.searchParams.get('search') || null;
    const fromParam = reqUrl.searchParams.get('from') || null;
    const toParam = reqUrl.searchParams.get('to') || null;
    const limitParam = Math.min(
      Math.max(1, Number(reqUrl.searchParams.get('limit') || 200)),
      500
    );

    const fromIso = fromParam ? new Date(`${fromParam}T00:00:00.000Z`).toISOString() : null;
    const toIso = toParam ? new Date(`${toParam}T23:59:59.999Z`).toISOString() : null;

    const rpc = await callSupabaseRpc('list_audit_logs', {
      p_server_proof: serverProof || null,
      p_action: action || null,
      p_actor_email: actorEmail || null,
      p_search: search || null,
      p_from: fromIso,
      p_to: toIso,
      p_limit: limitParam,
    });

    if (rpc.ok) {
      return res.status(200).json({
        success: true,
        logs: Array.isArray(rpc.data) ? rpc.data : [],
      });
    }

    return res.status(503).json({
      success: false,
      error:
        rpc.error ||
        "Impossible de charger audit_logs (exécutez la migration 20261214_audit_logs.sql dans Supabase).",
      logs: [],
    });
  }

  // AJOUT D'UN ÉVÉNEMENT AUDIT (APPEND-ONLY)
  if (req.method === 'POST') {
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

    const action = String(body?.action || '').trim().toUpperCase();
    const ALLOWED_ACTIONS = new Set([
      'LOGIN',
      'LOGIN_FAILED',
      'CLIENT_REGISTER',
      'CLIENT_LOGIN',
      'VALIDATE_PHARMACY',
      'REJECT_PHARMACY',
      'CHANGE_PLAN',
      'UPDATE_PHARMACY',
      'DELETE_PHARMACY',
      'MASS_ASSIGNMENT_ATTEMPT',
      'TOGGLE_2FA',
    ]);

    if (!ALLOWED_ACTIONS.has(action)) {
      return res.status(400).json({
        success: false,
        error: 'Action audit non reconnue.',
      });
    }

    // Toutes les actions d'administration exigent un JWT Super Admin valide
    const PUBLIC_AUDIT_ACTIONS = new Set([
      'MASS_ASSIGNMENT_ATTEMPT',
      'CLIENT_REGISTER',
      'CLIENT_LOGIN',
    ]);
    if (!PUBLIC_AUDIT_ACTIONS.has(action) && !authCheck.valid) {
      return res.status(401).json({
        success: false,
        error: 'Authentification Super Admin requise.',
      });
    }

    const clientIp = extractClientIp(req);
    const rpc = await callSupabaseRpc('log_audit_event', {
      p_actor_id: authCheck.valid ? 'super_admin' : String(body?.actor_id || '').slice(0, 128) || null,
      p_actor_role: authCheck.valid
        ? 'SUPER_ADMIN'
        : String(body?.actor_role || 'USER').slice(0, 40),
      p_actor_email: authCheck.valid
        ? authCheck.email || expectedEmail
        : String(body?.actor_email || '').slice(0, 160) || null,
      p_action: action,
      p_target_id: body?.target_id ? String(body.target_id).slice(0, 128) : null,
      p_target_type: body?.target_type ? String(body.target_type).slice(0, 64) : null,
      p_old_value: body?.old_value ?? null,
      p_new_value: body?.new_value ?? null,
      p_ip_address: clientIp,
      p_server_proof: serverProof || null,
    });

    if (!rpc.ok) {
      return res.status(503).json({
        success: false,
        error: rpc.error || "Erreur d'écriture dans audit_logs.",
      });
    }

    return res.status(201).json({
      success: true,
      id: rpc.data,
    });
  }

  return res.status(405).json({
    success: false,
    error: 'Méthode non autorisée.',
  });
}
