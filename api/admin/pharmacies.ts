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

function resolveSupabaseEnv(): { url: string; key: string; isServiceRole: boolean } {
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

async function callSupabaseRest(
  path: string,
  options: { method?: 'GET' | 'POST' | 'PATCH' | 'DELETE'; body?: any; prefer?: string } = {}
): Promise<{
  ok: boolean;
  status?: number;
  data?: any;
  error?: string;
  code?: string;
  details?: string;
  hint?: string;
}> {
  const { url, key } = resolveSupabaseEnv();
  if (!url || !key) {
    return { ok: false, error: 'Configuration Supabase manquante.' };
  }

  try {
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), 7000);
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
    clearTimeout(timeoutId);
    const data = await resp.json().catch(() => null);
    if (!resp.ok) {
      return {
        ok: false,
        status: resp.status,
        data,
        error: data?.message || data?.error || `HTTP ${resp.status}`,
        code: data?.code ? String(data.code) : undefined,
        details: data?.details ? String(data.details) : undefined,
        hint: data?.hint ? String(data.hint) : undefined,
      };
    }
    return { ok: true, status: resp.status, data };
  } catch (err: any) {
    return { ok: false, error: err?.message || 'Erreur réseau Supabase' };
  }
}

async function callSupabaseRpc(
  fnName: string,
  params: Record<string, any>
): Promise<{
  ok: boolean;
  status?: number;
  data?: any;
  error?: string;
  code?: string;
  details?: string;
  hint?: string;
}> {
  return callSupabaseRest(`rpc/${fnName}`, {
    method: 'POST',
    body: params,
  });
}

// Allowlist stricte pour l'action VALIDATE_PHARMACY (seuls status + validated_at sont autorisés en entrée)
const VALIDATION_ALLOWED_FIELDS = new Set<string>([
  'status',
  'validated_at',
  'updated_at',
]);

const VALIDATION_ALLOWED_STATUSES = new Set<string>([
  'approved',
  'published',
  'rejected',
  'pending',
]);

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

  const mode = String(body?.mode || 'mutate').trim();
  const clientIp = extractClientIp(req);
  const actorEmail = authCheck.email || expectedEmail;
  const { isServiceRole } = resolveSupabaseEnv();

  // MODE 1 : VALIDATION / PUBLICATION D'UNE PHARMACIE EN ATTENTE (status + validated_at uniquement)
  if (mode === 'approve_pending') {
    const pendingId = String(body?.pendingId || body?.pharmacyId || '').trim();
    const requestedStatus = String(body?.status || 'approved').trim().toLowerCase();
    const targetStatus = requestedStatus === 'published' ? 'published' : 'approved';

    if (!pendingId) {
      return res.status(400).json({
        success: false,
        error: 'pendingId requis pour valider la pharmacie.',
      });
    }

    // 1. RPC atomique SQL
    const rpc = await callSupabaseRpc('admin_approve_pharmacy', {
      p_pending_id: pendingId,
      p_status: targetStatus,
      p_actor_email: actorEmail,
      p_ip_address: clientIp,
      p_server_proof: serverProof,
    });

    if (rpc.ok && rpc.data?.ok === true) {
      return res.status(200).json({
        success: true,
        pharmacy: rpc.data?.pharmacy || null,
      });
    }

    // 2. Fallback REST avec service_role si la migration 20261214_fix_clients_chat_and_approve.sql n'est pas encore appliquée
    if (isServiceRole) {
      const nowIso = new Date().toISOString();
      const existingRes = await callSupabaseRest(
        `pharmacies?id=eq.${encodeURIComponent(pendingId)}&select=*&limit=1`
      );
      const existingRow = Array.isArray(existingRes.data) ? existingRes.data[0] : null;

      const pendingRes = await callSupabaseRest(
        `pharmacies_pending?id=eq.${encodeURIComponent(pendingId)}&select=*&limit=1`
      );
      const pendingRow = Array.isArray(pendingRes.data) ? pendingRes.data[0] : null;

      let resolvedPharma: any = existingRow;
      if (!resolvedPharma && pendingRow?.email_pro) {
        const byEmailRes = await callSupabaseRest(
          `pharmacies?email_pro=ilike.${encodeURIComponent(String(pendingRow.email_pro).trim().toLowerCase())}&select=*&limit=1`
        );
        resolvedPharma = Array.isArray(byEmailRes.data) ? byEmailRes.data[0] : null;
      }

      let updatedPharma: any = null;
      const oldStatus = resolvedPharma?.status || 'pending';

      if (resolvedPharma?.id) {
        let patchPayload: Record<string, any> = {
          status: targetStatus,
          validated_at: nowIso,
          is_pending: false,
          is_active: true,
          is_verified: true,
          is_registered: true,
          updated_at: nowIso,
        };
        for (let i = 0; i < 4; i++) {
          const updRes = await callSupabaseRest(
            `pharmacies?id=eq.${encodeURIComponent(String(resolvedPharma.id))}`,
            {
              method: 'PATCH',
              body: patchPayload,
              prefer: 'return=representation',
            }
          );
          if (updRes.ok) {
            updatedPharma = Array.isArray(updRes.data) ? updRes.data[0] : updRes.data;
            break;
          }
          const colMatch =
            String(updRes.error || '').match(/Could not find the '([^']+)' column/i) ||
            String(updRes.error || '').match(/column "([^"]+)"/i);
          if (colMatch?.[1] && colMatch[1] in patchPayload) {
            delete patchPayload[colMatch[1]];
            continue;
          }
          return res.status(500).json({
            success: false,
            error: updRes.error || 'Échec de validation pharmacie.',
          });
        }
      } else if (pendingRow) {
        const insertPayload: Record<string, any> = {
          id: pendingRow.id || pendingId,
          nom: pendingRow.nom || 'Pharmacie',
          phone: pendingRow.phone || '',
          tel: pendingRow.phone || '',
          adresse: pendingRow.adresse || '',
          quartier: pendingRow.quartier || 'Lomé',
          horaires: '24h/24',
          titulaire: pendingRow.titulaire || 'Pharmacien Titulaire',
          numero_ordre: pendingRow.numero_ordre || null,
          email_pro: pendingRow.email_pro ? String(pendingRow.email_pro).trim().toLowerCase() : null,
          mot_de_passe: pendingRow.mot_de_passe || null,
          piece_url: pendingRow.piece_url || null,
          photo_url: pendingRow.photo_url || null,
          lat: pendingRow.lat || 6.1319,
          lng: pendingRow.lng || 1.2228,
          plan: 'register',
          prix: 25000,
          subscription_status: 'AFFICHAGE_SIMPLE',
          status: targetStatus,
          validated_at: nowIso,
          is_pending: false,
          is_active: true,
          is_verified: true,
          is_registered: true,
          is_garde: false,
          is_online: false,
          created_at: pendingRow.created_at || nowIso,
          updated_at: nowIso,
        };
        for (let i = 0; i < 8; i++) {
          const insRes = await callSupabaseRest('pharmacies', {
            method: 'POST',
            body: [insertPayload],
            prefer: 'return=representation',
          });
          if (insRes.ok) {
            updatedPharma = Array.isArray(insRes.data) ? insRes.data[0] : insRes.data;
            break;
          }
          const colMatch =
            String(insRes.error || '').match(/Could not find the '([^']+)' column/i) ||
            String(insRes.error || '').match(/column "([^"]+)"/i);
          if (colMatch?.[1] && colMatch[1] in insertPayload && colMatch[1] !== 'id' && colMatch[1] !== 'nom') {
            delete insertPayload[colMatch[1]];
            continue;
          }
          return res.status(500).json({
            success: false,
            error: insRes.error || 'Échec insertion pharmacie validée.',
          });
        }
      } else {
        return res.status(404).json({
          success: false,
          error: 'Pharmacie en attente introuvable.',
        });
      }

      const finalId = String(updatedPharma?.id || pendingId);
      await callSupabaseRest(`pharmacies_pending?id=eq.${encodeURIComponent(pendingId)}`, {
        method: 'DELETE',
      });
      if (finalId !== pendingId) {
        await callSupabaseRest(`pharmacies_pending?id=eq.${encodeURIComponent(finalId)}`, {
          method: 'DELETE',
        });
      }
      await callSupabaseRest(`pre_inscriptions?id=eq.${encodeURIComponent(pendingId)}`, {
        method: 'PATCH',
        body: { statut: 'approved', updated_at: nowIso },
      });

      await callSupabaseRpc('log_audit_event', {
        p_actor_id: 'super_admin',
        p_actor_role: 'SUPER_ADMIN',
        p_actor_email: actorEmail,
        p_action: 'VALIDATE_PHARMACY',
        p_target_id: finalId,
        p_target_type: 'pharmacy',
        p_old_value: { status: oldStatus, is_pending: true, is_active: false },
        p_new_value: {
          status: targetStatus,
          validated_at: nowIso,
          is_pending: false,
          is_active: true,
        },
        p_ip_address: clientIp,
        p_server_proof: serverProof,
      });

      if (updatedPharma && 'mot_de_passe' in updatedPharma) {
        delete updatedPharma.mot_de_passe;
      }
      return res.status(200).json({
        success: true,
        pharmacy: updatedPharma,
      });
    }

    return res.status(rpc.data?.error === 'not_found' ? 404 : 500).json({
      success: false,
      error: rpc.error || rpc.data?.error || 'Échec de validation pharmacie.',
    });
  }

  // MODE 2 : REJET D'UNE PHARMACIE EN ATTENTE
  if (mode === 'reject_pending') {
    const pendingId = String(body?.pendingId || body?.pharmacyId || '').trim();
    if (!pendingId) {
      return res.status(400).json({
        success: false,
        error: 'pendingId requis.',
      });
    }

    const rpc = await callSupabaseRpc('admin_reject_pharmacy', {
      p_pending_id: pendingId,
      p_actor_email: actorEmail,
      p_ip_address: clientIp,
      p_server_proof: serverProof,
    });

    if (rpc.ok && rpc.data?.ok === true) {
      return res.status(200).json({ success: true });
    }

    if (isServiceRole) {
      const nowIso = new Date().toISOString();
      await callSupabaseRest(`pharmacies?id=eq.${encodeURIComponent(pendingId)}`, {
        method: 'PATCH',
        body: { status: 'rejected', is_pending: false, is_active: false, updated_at: nowIso },
      });
      await callSupabaseRest(`pharmacies_pending?id=eq.${encodeURIComponent(pendingId)}`, {
        method: 'PATCH',
        body: { status: 'rejected' },
      });
      await callSupabaseRpc('log_audit_event', {
        p_actor_id: 'super_admin',
        p_actor_role: 'SUPER_ADMIN',
        p_actor_email: actorEmail,
        p_action: 'REJECT_PHARMACY',
        p_target_id: pendingId,
        p_target_type: 'pharmacy',
        p_old_value: { status: 'pending' },
        p_new_value: { status: 'rejected', is_pending: false, is_active: false },
        p_ip_address: clientIp,
        p_server_proof: serverProof,
      });
      return res.status(200).json({ success: true });
    }

    return res.status(500).json({
      success: false,
      error: rpc.error || rpc.data?.error || 'Échec du rejet pharmacie.',
      code: rpc.code,
      details: rpc.details,
      hint: rpc.hint,
    });
  }

  // MODE 2B : ACTIVATION ATOMIQUE D'ABONNEMENT (Star Mensuel 15k, Star Annuel 140k, Standard 90k)
  if (mode === 'activate_subscription') {
    const pharmacyId = String(body?.pharmacyId || '').trim();
    const rawPlanType = String(body?.planType || '').trim().toLowerCase();
    const durationOverride = Number(body?.durationDays || 0);

    if (!pharmacyId) {
      return res.status(400).json({
        success: false,
        error: 'pharmacyId requis pour activer un abonnement.',
      });
    }

    const validPlanTypes = new Set([
      'premium_140k',
      'populaire_annuel',
      'star_annuel',
      'premium_15k',
      'populaire_mensuel',
      'star_mensuel',
      'basic_90k',
      'annual',
      'standard',
    ]);
    if (!validPlanTypes.has(rawPlanType)) {
      return res.status(400).json({
        success: false,
        error: `Plan d'abonnement invalide : "${rawPlanType}".`,
      });
    }

    // 1. RPC atomique SQL (met à jour pharmacies + abonnements + audit_logs)
    const rpc = await callSupabaseRpc('admin_activate_subscription', {
      p_pharmacy_id: pharmacyId,
      p_plan_type: rawPlanType,
      p_duration_days: Number.isFinite(durationOverride) && durationOverride > 0 ? durationOverride : null,
      p_actor_email: actorEmail,
      p_ip_address: clientIp,
      p_server_proof: serverProof,
    });

    if (rpc.ok && rpc.data?.ok === true) {
      return res.status(200).json({
        success: true,
        pharmacy: rpc.data?.pharmacy || null,
      });
    }

    console.warn('[api/admin/pharmacies] admin_activate_subscription RPC échoué:', {
      error: rpc.error || rpc.data?.error,
      code: rpc.code,
      details: rpc.details,
      hint: rpc.hint,
      isServiceRole,
    });

    // 2. Fallback REST service_role avec suppression auto des colonnes manquantes
    if (isServiceRole) {
      const isStarAnnuel = ['premium_140k', 'populaire_annuel', 'star_annuel'].includes(rawPlanType);
      const isStarMensuel = ['premium_15k', 'populaire_mensuel', 'star_mensuel'].includes(rawPlanType);
      const isPremium = isStarAnnuel || isStarMensuel;
      const days =
        Number.isFinite(durationOverride) && durationOverride > 0
          ? durationOverride
          : isStarMensuel
          ? 30
          : 365;
      const now = new Date();
      const nowIso = now.toISOString();
      const endIso = new Date(now.getTime() + days * 86400000).toISOString();
      const exactPlanVal = isStarAnnuel
        ? 'populaire_annuel'
        : isStarMensuel
        ? 'populaire_mensuel'
        : 'annual';
      const abnPlanName = isStarAnnuel
        ? 'star_annuel'
        : isStarMensuel
        ? 'star_mensuel'
        : 'annuel_officine';
      const exactPrix = isStarAnnuel ? 140000 : isStarMensuel ? 15000 : 90000;

      const patchPayload: Record<string, any> = {
        subscription_plan: isPremium ? 'premium' : 'basic',
        subscription_status: 'ACTIVE',
        subscription_start_at: nowIso,
        subscription_end_at: endIso,
        subscription_end: endIso,
        subscription_end_date: endIso,
        subscription_days_left: days,
        plan: exactPlanVal,
        prix: exactPrix,
        position: isPremium ? 0 : 1,
        badge: isPremium ? 'POPULAIRE' : null,
        is_premium: isPremium,
        etoile_doree: isPremium,
        is_always_visible: isPremium,
        is_active: true,
        is_verified: true,
        is_registered: true,
        is_pending: false,
        status: 'approved',
        validated_at: nowIso,
        updated_at: nowIso,
      };

      const requiredCols = new Set([
        'subscription_status',
        'plan',
        'is_active',
        'is_premium',
        'etoile_doree',
      ]);

      let updatedPharma: any = null;
      let lastPatchRes: any = null;
      for (let i = 0; i < 16; i++) {
        const updRes = await callSupabaseRest(
          `pharmacies?id=eq.${encodeURIComponent(pharmacyId)}`,
          {
            method: 'PATCH',
            body: patchPayload,
            prefer: 'return=representation',
          }
        );
        lastPatchRes = updRes;
        if (updRes.ok) {
          updatedPharma = Array.isArray(updRes.data) ? updRes.data[0] : updRes.data;
          break;
        }
        const msg = String(updRes.error || '');
        const colMatch =
          msg.match(/Could not find the ['"]?([a-zA-Z0-9_]+)['"]? column/i) ||
          msg.match(/column ['"]?([a-zA-Z0-9_]+)['"]?/i);
        const missingCol = colMatch?.[1];
        if (missingCol && missingCol in patchPayload && !requiredCols.has(missingCol)) {
          delete patchPayload[missingCol];
          continue;
        }
        break;
      }

      if (updatedPharma) {
        if ('mot_de_passe' in updatedPharma) {
          delete updatedPharma.mot_de_passe;
        }
        // Synchroniser abonnements avec service_role
        const abnSearch = await callSupabaseRest(
          `abonnements?or=(pharmacie_id.eq.${encodeURIComponent(pharmacyId)},pharmacy_id.eq.${encodeURIComponent(pharmacyId)})&order=created_at.desc`
        );
        const abnRows = Array.isArray(abnSearch.data) ? abnSearch.data : [];
        const abnBody: Record<string, any> = {
          pharmacie_id: pharmacyId,
          pharmacy_id: pharmacyId,
          nom_pharmacie: updatedPharma.nom || 'Pharmacie',
          plan: abnPlanName,
          statut: 'paye_valide',
          montant: exactPrix,
          date_debut: nowIso,
          expire_le: endIso,
          validated_at: nowIso,
          updated_at: nowIso,
        };
        if (abnRows[0]?.id) {
          await callSupabaseRest(`abonnements?id=eq.${encodeURIComponent(abnRows[0].id)}`, {
            method: 'PATCH',
            body: abnBody,
          });
        } else {
          await callSupabaseRest('abonnements', {
            method: 'POST',
            body: [{ id: crypto.randomUUID(), ...abnBody, created_at: nowIso }],
          });
        }

        await callSupabaseRpc('log_audit_event', {
          p_actor_id: 'super_admin',
          p_actor_role: 'SUPER_ADMIN',
          p_actor_email: actorEmail,
          p_action: 'CHANGE_PLAN',
          p_target_id: pharmacyId,
          p_target_type: 'pharmacy',
          p_new_value: patchPayload,
          p_ip_address: clientIp,
          p_server_proof: serverProof,
        });

        return res.status(200).json({
          success: true,
          pharmacy: updatedPharma,
        });
      }

      const finalErr = lastPatchRes?.error || rpc.error || rpc.data?.error || 'Échec activation abonnement';
      console.error('[api/admin/pharmacies] Échec REST activate_subscription:', {
        pharmacyId,
        rawPlanType,
        patchRes: lastPatchRes,
        rpc,
      });
      return res.status(lastPatchRes?.status === 404 ? 404 : 500).json({
        success: false,
        error: finalErr,
        code: lastPatchRes?.code || rpc.code,
        details: lastPatchRes?.details || rpc.details,
        hint: lastPatchRes?.hint || rpc.hint,
      });
    }

    return res.status(rpc.data?.error === 'Pharmacie introuvable en base de données' ? 404 : 500).json({
      success: false,
      error: rpc.error || rpc.data?.error || 'Échec activation abonnement Supabase.',
      code: rpc.code,
      details: rpc.details,
      hint:
        rpc.hint ||
        'Vérifiez que la migration 20261215_fix_chat_coalesce_selfchat_and_plans.sql est exécutée dans Supabase.',
    });
  }

  // MODE 3 : MUTATION EXISTANTE (VALIDATION STATUS / CHANGEMENT PLAN / MISE À JOUR ADMIN)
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

  // Allowlist stricte pour VALIDATE_PHARMACY : UNIQUEMENT status + validated_at (plus updated_at)
  let effectivePatch: Record<string, any> = patch;
  if (auditAction === 'VALIDATE_PHARMACY') {
    const rejected: string[] = [];
    for (const key of Object.keys(patch)) {
      if (!VALIDATION_ALLOWED_FIELDS.has(key)) {
        rejected.push(key);
      }
    }
    if (rejected.length > 0) {
      await callSupabaseRpc('log_audit_event', {
        p_actor_id: 'super_admin',
        p_actor_role: 'SUPER_ADMIN',
        p_actor_email: actorEmail,
        p_action: 'MASS_ASSIGNMENT_ATTEMPT',
        p_target_id: pharmacyId,
        p_target_type: 'pharmacy_validate',
        p_new_value: { rejected_keys: rejected },
        p_ip_address: clientIp,
        p_server_proof: serverProof,
      });
      return res.status(400).json({
        success: false,
        error: `Validation autorisée uniquement sur status et validated_at (rejeté : ${rejected.join(', ')}).`,
      });
    }

    const reqStatus = String(patch.status || 'approved').trim().toLowerCase();
    if (!VALIDATION_ALLOWED_STATUSES.has(reqStatus)) {
      return res.status(400).json({
        success: false,
        error: 'Statut de validation invalide.',
      });
    }
    effectivePatch = {
      status: reqStatus,
      validated_at: patch.validated_at || new Date().toISOString(),
    };
  }

  const rpc = await callSupabaseRpc('admin_mutate_pharmacy', {
    p_pharmacy_id: pharmacyId,
    p_patch: effectivePatch,
    p_audit_action: auditAction,
    p_actor_email: actorEmail,
    p_ip_address: clientIp,
    p_server_proof: serverProof,
  });

  if (rpc.ok && rpc.data?.ok === true) {
    return res.status(200).json({
      success: true,
      pharmacy: rpc.data?.pharmacy || null,
    });
  }

  // Fallback service_role avec suppression auto des colonnes manquantes
  if (isServiceRole) {
    const nowIso = new Date().toISOString();
    const restPatch: Record<string, any> =
      auditAction === 'VALIDATE_PHARMACY'
        ? {
            status: effectivePatch.status || 'approved',
            validated_at: effectivePatch.validated_at || nowIso,
            is_active: true,
            is_pending: false,
            is_verified: true,
            is_registered: true,
            updated_at: nowIso,
          }
        : { ...effectivePatch, updated_at: nowIso };

    let lastUpdRes: any = null;
    for (let i = 0; i < 12; i++) {
      const upd = await callSupabaseRest(
        `pharmacies?id=eq.${encodeURIComponent(pharmacyId)}`,
        {
          method: 'PATCH',
          body: restPatch,
          prefer: 'return=representation',
        }
      );
      lastUpdRes = upd;
      if (upd.ok) {
        const updated = Array.isArray(upd.data) ? upd.data[0] : upd.data;
        if (updated && 'mot_de_passe' in updated) {
          delete updated.mot_de_passe;
        }
        if (
          auditAction === 'CHANGE_PLAN' &&
          String(restPatch.subscription_status || '').toUpperCase() === 'AFFICHAGE_SIMPLE'
        ) {
          await callSupabaseRest(
            `abonnements?or=(pharmacie_id.eq.${encodeURIComponent(pharmacyId)},pharmacy_id.eq.${encodeURIComponent(pharmacyId)})&statut=eq.paye_valide`,
            {
              method: 'PATCH',
              body: { statut: 'remplace', expire_le: nowIso, updated_at: nowIso },
            }
          );
        }
        await callSupabaseRpc('log_audit_event', {
          p_actor_id: 'super_admin',
          p_actor_role: 'SUPER_ADMIN',
          p_actor_email: actorEmail,
          p_action: auditAction,
          p_target_id: pharmacyId,
          p_target_type: 'pharmacy',
          p_new_value: restPatch,
          p_ip_address: clientIp,
          p_server_proof: serverProof,
        });
        return res.status(200).json({
          success: true,
          pharmacy: updated || null,
        });
      }
      const msg = String(upd.error || '');
      const colMatch =
        msg.match(/Could not find the ['"]?([a-zA-Z0-9_]+)['"]? column/i) ||
        msg.match(/column ['"]?([a-zA-Z0-9_]+)['"]?/i);
      const missingCol = colMatch?.[1];
      if (missingCol && missingCol in restPatch) {
        delete restPatch[missingCol];
        continue;
      }
      break;
    }

    console.error('[api/admin/pharmacies] Échec REST mutate:', {
      pharmacyId,
      auditAction,
      lastUpdRes,
      rpc,
    });
    return res.status(lastUpdRes?.status === 404 ? 404 : 500).json({
      success: false,
      error: lastUpdRes?.error || rpc.error || rpc.data?.error || 'Échec de mise à jour sécurisée.',
      code: lastUpdRes?.code || rpc.code,
      details: lastUpdRes?.details || rpc.details,
      hint: lastUpdRes?.hint || rpc.hint,
    });
  }

  return res.status(rpc.data?.error === 'not_found' ? 404 : 500).json({
    success: false,
    error: rpc.error || rpc.data?.error || 'Échec de mise à jour sécurisée.',
    code: rpc.code,
    details: rpc.details,
    hint: rpc.hint,
  });
}
