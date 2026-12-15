import crypto from 'crypto';

const CLIENT_REGISTER_ALLOWED_FIELDS = new Set<string>([
  'nom',
  'telephone',
  'numero',
  'numero_whatsapp',
  'email',
]);

const FORBIDDEN_FIELDS = new Set<string>([
  'id',
  'role',
  'is_admin',
  'is_active',
  'is_pending',
  'is_verified',
  'is_premium',
  'is_star',
  'etoile_doree',
  'subscription_status',
  'subscription_plan',
  'subscription_end_at',
  'plan',
  'prix',
  'status',
  'validated_at',
]);

function sanitizePlainTextServer(input: unknown): string {
  if (typeof input !== 'string') return '';
  return input
    .replace(/<script\b[^<]*(?:(?!<\/script>)<[^<]*)*<\/script>/gi, '')
    .replace(/<style\b[^<]*(?:(?!<\/style>)<[^<]*)*<\/style>/gi, '')
    .replace(/<iframe\b[^<]*(?:(?!<\/iframe>)<[^<]*)*<\/iframe>/gi, '')
    .replace(/<[^>]*>/g, '')
    .replace(/javascript\s*:/gi, '')
    .replace(/vbscript\s*:/gi, '')
    .replace(/data\s*:\s*text\/html/gi, '')
    .replace(/on(?:load|error|click|mouseover|focus|mouseenter|submit)\s*=/gi, '')
    .trim();
}

function normalizePhoneServer(raw: string): {
  isValid: boolean;
  canonical: string;
  compareKey: string;
} {
  const digits = String(raw || '').replace(/\D/g, '');
  if (digits.length === 8) {
    return {
      isValid: true,
      canonical: `+228${digits}`,
      compareKey: digits,
    };
  }
  if (digits.length === 11 && digits.startsWith('228')) {
    return {
      isValid: true,
      canonical: `+${digits}`,
      compareKey: digits.slice(3),
    };
  }
  if (digits.length >= 8 && digits.length <= 15) {
    return {
      isValid: true,
      canonical: `+${digits}`,
      compareKey: digits.slice(-8),
    };
  }
  return { isValid: false, canonical: '', compareKey: '' };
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
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
}

function resolveSupabaseConfig(): { url: string; key: string; isServiceRole: boolean } {
  const url = String(
    process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL || ''
  )
    .trim()
    .replace(/\/+$/, '');
  const serviceKey = String(process.env.SUPABASE_SERVICE_ROLE_KEY || '').trim();
  const anonKey = String(
    process.env.SUPABASE_ANON_KEY || process.env.VITE_SUPABASE_ANON_KEY || ''
  ).trim();
  return {
    url,
    key: serviceKey || anonKey,
    isServiceRole: Boolean(serviceKey),
  };
}

async function supabaseRest(
  url: string,
  key: string,
  path: string,
  options: {
    method?: 'GET' | 'POST' | 'PATCH';
    body?: any;
    prefer?: string;
  } = {}
): Promise<{ ok: boolean; status: number; data: any; error?: string }> {
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), 7000);
  try {
    const headers: Record<string, string> = {
      apikey: key,
      Authorization: `Bearer ${key}`,
      'Content-Type': 'application/json',
    };
    if (options.prefer) {
      headers.Prefer = options.prefer;
    }
    const resp = await fetch(`${url}/rest/v1/${path}`, {
      method: options.method || 'GET',
      headers,
      body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
      signal: controller.signal,
    });
    const text = await resp.text();
    let parsed: any = null;
    try {
      parsed = text ? JSON.parse(text) : null;
    } catch {
      parsed = text;
    }
    if (!resp.ok) {
      return {
        ok: false,
        status: resp.status,
        data: parsed,
        error: parsed?.message || parsed?.error || `HTTP ${resp.status}`,
      };
    }
    return { ok: true, status: resp.status, data: parsed };
  } catch (err: any) {
    return {
      ok: false,
      status: 503,
      data: null,
      error: err?.message || 'Erreur réseau Supabase',
    };
  } finally {
    clearTimeout(timeoutId);
  }
}

async function writeAuditLog(
  url: string,
  key: string,
  payload: {
    actor_id?: string | null;
    actor_role: string;
    actor_email?: string | null;
    action: string;
    target_id?: string | null;
    target_type?: string | null;
    old_value?: Record<string, any> | null;
    new_value?: Record<string, any> | null;
    ip_address?: string | null;
  }
): Promise<void> {
  try {
    const rpcRes = await supabaseRest(url, key, 'rpc/log_audit_event', {
      method: 'POST',
      body: {
        p_actor_id: payload.actor_id || null,
        p_actor_role: payload.actor_role,
        p_actor_email: payload.actor_email || null,
        p_action: payload.action,
        p_target_id: payload.target_id || null,
        p_target_type: payload.target_type || null,
        p_old_value: payload.old_value || null,
        p_new_value: payload.new_value || null,
        p_ip_address: payload.ip_address || null,
        p_server_proof: null,
      },
    });
    if (!rpcRes.ok) {
      await supabaseRest(url, key, 'audit_logs', {
        method: 'POST',
        body: [
          {
            actor_id: payload.actor_id || null,
            actor_role: payload.actor_role,
            actor_email: payload.actor_email || null,
            action: payload.action,
            target_id: payload.target_id || null,
            target_type: payload.target_type || null,
            old_value: payload.old_value || null,
            new_value: payload.new_value || null,
            ip_address: payload.ip_address || null,
          },
        ],
      });
    }
  } catch {
    // Non-blocking audit fallback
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

  const { url, key } = resolveSupabaseConfig();
  if (!url || !key || url.includes('placeholder.supabase.co')) {
    return res.status(503).json({
      success: false,
      error: 'Configuration Supabase manquante sur le serveur.',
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

  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return res.status(400).json({
      success: false,
      error: 'Corps JSON invalide.',
    });
  }

  const clientIp = extractClientIp(req);
  const rejectedKeys: string[] = [];
  for (const [k, v] of Object.entries(body)) {
    if (v === undefined) continue;
    if (!CLIENT_REGISTER_ALLOWED_FIELDS.has(k) || FORBIDDEN_FIELDS.has(k)) {
      rejectedKeys.push(k);
    }
  }

  if (rejectedKeys.length > 0) {
    await writeAuditLog(url, key, {
      actor_role: 'CLIENT',
      actor_email: typeof body.email === 'string' ? body.email : null,
      action: 'MASS_ASSIGNMENT_ATTEMPT',
      target_type: 'api_auth_register',
      new_value: { rejected_keys: rejectedKeys },
      ip_address: clientIp,
    });
    return res.status(400).json({
      success: false,
      error: `Champs non autorisés détectés (${rejectedKeys.join(', ')}).`,
    });
  }

  const cleanNom = sanitizePlainTextServer(body.nom).replace(/\s+/g, ' ');
  const rawPhone = sanitizePlainTextServer(
    body.numero_whatsapp || body.telephone || body.numero || ''
  );
  const phoneNorm = normalizePhoneServer(rawPhone);
  const cleanEmail = body.email
    ? sanitizePlainTextServer(body.email).toLowerCase()
    : '';

  if (cleanNom.length < 2) {
    return res.status(400).json({
      success: false,
      error: 'Veuillez renseigner votre nom complet.',
    });
  }

  if (!phoneNorm.isValid) {
    return res.status(400).json({
      success: false,
      error: 'Veuillez entrer un numéro de téléphone valide (ex: 90 12 34 56).',
    });
  }

  // 1. Lookup anti-doublon par numéro normalisé
  const existingRes = await supabaseRest(
    url,
    key,
    'clients?select=*&order=created_at.asc',
    { method: 'GET' }
  );

  if (existingRes.ok && Array.isArray(existingRes.data)) {
    const matched = existingRes.data.find((row: any) => {
      const candidatePhone =
        row?.telephone || row?.numero_whatsapp || row?.numero || '';
      const norm = normalizePhoneServer(candidatePhone);
      return Boolean(norm.isValid && norm.compareKey === phoneNorm.compareKey);
    });

    if (matched) {
      const patchFields: Record<string, any> = {};
      if (!String(matched.nom || '').trim() && cleanNom) patchFields.nom = cleanNom;
      if (!String(matched.email || '').trim() && cleanEmail) patchFields.email = cleanEmail;

      if (Object.keys(patchFields).length > 0 && matched.id) {
        await supabaseRest(
          url,
          key,
          `clients?id=eq.${encodeURIComponent(String(matched.id))}`,
          {
            method: 'PATCH',
            body: patchFields,
          }
        );
      }

      const clientOut = {
        ...matched,
        nom: String(matched.nom || '').trim() || cleanNom,
        telephone:
          matched.telephone || matched.numero_whatsapp || phoneNorm.canonical,
        numero: matched.numero || matched.telephone || phoneNorm.canonical,
        numero_whatsapp:
          matched.numero_whatsapp || matched.telephone || phoneNorm.canonical,
        email: matched.email || cleanEmail || undefined,
      };

      await writeAuditLog(url, key, {
        actor_id: String(matched.id || ''),
        actor_role: 'CLIENT',
        actor_email: clientOut.email || null,
        action: 'CLIENT_LOGIN',
        target_id: String(matched.id || ''),
        target_type: 'client',
        new_value: { recoveredExisting: true, telephone: phoneNorm.canonical },
        ip_address: clientIp,
      });

      return res.status(200).json({
        success: true,
        recoveredExisting: true,
        client: clientOut,
      });
    }
  }

  // 2. Création du nouveau client
  const now = new Date().toISOString();
  const targetId = crypto.randomUUID();
  const attemptPayload: Record<string, any> = {
    id: targetId,
    nom: cleanNom,
    telephone: phoneNorm.canonical,
    numero_whatsapp: phoneNorm.canonical,
    date_inscription: now,
    created_at: now,
  };
  if (cleanEmail) {
    attemptPayload.email = cleanEmail;
  }

  let insertedRow: any = null;
  let lastErr: string | null = null;

  for (let attempt = 0; attempt < 6; attempt++) {
    const insertRes = await supabaseRest(url, key, 'clients', {
      method: 'POST',
      body: [attemptPayload],
      prefer: 'return=representation',
    });

    if (insertRes.ok) {
      insertedRow = Array.isArray(insertRes.data)
        ? insertRes.data[0]
        : insertRes.data;
      lastErr = null;
      break;
    }

    lastErr = insertRes.error || `HTTP ${insertRes.status}`;
    const msg = String(lastErr);
    const lowerMsg = msg.toLowerCase();

    const missingColMatch =
      msg.match(/Could not find the '([^']+)' column/i) ||
      msg.match(/column "([^"]+)" of relation/i);
    if (missingColMatch?.[1]) {
      const missingCol = missingColMatch[1];
      if (Object.prototype.hasOwnProperty.call(attemptPayload, missingCol)) {
        delete attemptPayload[missingCol];
        if (missingCol === 'telephone' && !attemptPayload.numero) {
          attemptPayload.numero = phoneNorm.canonical;
        }
        continue;
      }
    }

    if (lowerMsg.includes('numero') && !attemptPayload.numero) {
      attemptPayload.numero = phoneNorm.canonical;
      continue;
    }

    break;
  }

  if (lastErr) {
    return res.status(500).json({
      success: false,
      error: `Impossible d'enregistrer votre compte dans la base de données (${lastErr}).`,
    });
  }

  const finalClientId = String(insertedRow?.id || targetId);
  const clientObj = {
    id: finalClientId,
    nom: String(insertedRow?.nom || cleanNom),
    telephone: String(insertedRow?.telephone || phoneNorm.canonical),
    numero: String(insertedRow?.numero || insertedRow?.telephone || phoneNorm.canonical),
    numero_whatsapp: String(
      insertedRow?.numero_whatsapp || insertedRow?.telephone || phoneNorm.canonical
    ),
    email: insertedRow?.email || cleanEmail || undefined,
    date_inscription: insertedRow?.date_inscription || insertedRow?.created_at || now,
    created_at: insertedRow?.created_at || now,
  };

  // Sync non-bloquante dans utilisateurs / users
  const userRow = {
    auth_user_id: finalClientId,
    email: cleanEmail || null,
    nom: clientObj.nom,
    role: 'client',
    telephone: clientObj.telephone,
    pharmacie_id: null,
    created_at: now,
    updated_at: now,
  };
  await supabaseRest(url, key, 'utilisateurs', {
    method: 'POST',
    body: [userRow],
  });
  await supabaseRest(url, key, 'users', {
    method: 'POST',
    body: [userRow],
  });

  // Audit Log immuable CLIENT_REGISTER
  await writeAuditLog(url, key, {
    actor_id: finalClientId,
    actor_role: 'CLIENT',
    actor_email: cleanEmail || null,
    action: 'CLIENT_REGISTER',
    target_id: finalClientId,
    target_type: 'client',
    new_value: {
      nom: clientObj.nom,
      telephone: clientObj.telephone,
      email: clientObj.email || null,
    },
    ip_address: clientIp,
  });

  return res.status(200).json({
    success: true,
    recoveredExisting: false,
    client: clientObj,
  });
}
