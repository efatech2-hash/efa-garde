import { supabase, isSupabaseConfigured } from '../lib/supabase';

export type AuditActionType =
  | 'LOGIN'
  | 'LOGIN_FAILED'
  | 'CLIENT_REGISTER'
  | 'CLIENT_LOGIN'
  | 'VALIDATE_PHARMACY'
  | 'REJECT_PHARMACY'
  | 'CHANGE_PLAN'
  | 'UPDATE_PHARMACY'
  | 'DELETE_PHARMACY'
  | 'MASS_ASSIGNMENT_ATTEMPT'
  | 'TOGGLE_2FA';

export interface AuditLogEntry {
  id: string;
  actor_id: string | null;
  actor_role: string;
  actor_email: string | null;
  action: AuditActionType | string;
  target_id: string | null;
  target_type: string | null;
  old_value: Record<string, any> | null;
  new_value: Record<string, any> | null;
  ip_address: string | null;
  created_at: string;
}

export interface AuditLogFilters {
  action?: string;
  actor_email?: string;
  search?: string;
  from?: string;
  to?: string;
  limit?: number;
}

const SUPER_ADMIN_TOKEN_KEY = 'super_admin_token';

function getSuperAdminToken(): string | null {
  if (typeof window === 'undefined') return null;
  try {
    return localStorage.getItem(SUPER_ADMIN_TOKEN_KEY);
  } catch {
    return null;
  }
}

/**
 * Journalise un événement immuable dans `public.audit_logs` via `/api/admin/audit`
 * (ou RPC `log_audit_event` pour les tentatives de Mass Assignment côté client/pharmacien).
 */
export async function recordAuditEvent(params: {
  action: AuditActionType;
  actor_id?: string | null;
  actor_role?: string;
  actor_email?: string | null;
  target_id?: string | null;
  target_type?: string | null;
  old_value?: Record<string, any> | null;
  new_value?: Record<string, any> | null;
}): Promise<boolean> {
  try {
    const token = getSuperAdminToken();
    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
    };
    if (token) {
      headers.Authorization = `Bearer ${token}`;
    }

    const res = await fetch('/api/admin/audit', {
      method: 'POST',
      headers,
      body: JSON.stringify(params),
    });
    if (res.ok) return true;
  } catch {
    // Fallback RPC si /api/admin/audit est indisponible hors ligne ou en dev pure client
  }

  if (
    params.action === 'MASS_ASSIGNMENT_ATTEMPT' ||
    params.action === 'CLIENT_REGISTER' ||
    params.action === 'CLIENT_LOGIN'
  ) {
    try {
      if (isSupabaseConfigured && supabase) {
        const { error } = await supabase.rpc('log_audit_event', {
          p_actor_id: params.actor_id || null,
          p_actor_role: params.actor_role || (params.action.startsWith('CLIENT_') ? 'CLIENT' : 'USER'),
          p_actor_email: params.actor_email || null,
          p_action: params.action,
          p_target_id: params.target_id || null,
          p_target_type: params.target_type || null,
          p_old_value: params.old_value || null,
          p_new_value: params.new_value || null,
          p_ip_address: null,
          p_server_proof: null,
        });
        return !error;
      }
    } catch {
      return false;
    }
  }

  return false;
}

/**
 * Lecture seule des logs d'audit (réservé au Super Admin avec JWT valide).
 */
export async function fetchAuditLogs(
  filters: AuditLogFilters = {}
): Promise<{ ok: boolean; logs: AuditLogEntry[]; error?: string }> {
  const token = getSuperAdminToken();
  if (!token) {
    return {
      ok: false,
      logs: [],
      error: 'Session Super Admin requise pour consulter les logs d’audit.',
    };
  }

  const query = new URLSearchParams();
  if (filters.action) query.set('action', filters.action);
  if (filters.actor_email) query.set('actor_email', filters.actor_email);
  if (filters.search) query.set('search', filters.search);
  if (filters.from) query.set('from', filters.from);
  if (filters.to) query.set('to', filters.to);
  if (filters.limit) query.set('limit', String(filters.limit));

  const qs = query.toString();
  const res = await fetch(`/api/admin/audit${qs ? `?${qs}` : ''}`, {
    method: 'GET',
    headers: {
      Authorization: `Bearer ${token}`,
    },
  });

  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    return {
      ok: false,
      logs: [],
      error: data?.error || 'Erreur lors du chargement des logs d’audit.',
    };
  }

  return {
    ok: true,
    logs: Array.isArray(data?.logs) ? data.logs : [],
  };
}
