import { createClient, SupabaseClient } from '@supabase/supabase-js';
import {
  Pharmacie,
  Garde,
  Conversation,
  Message,
  PresenceState,
  PlanType,
  PharmaciePending,
  Pub,
  PubPosition,
  PharmacyDailyStat,
  PharmacyStatEvent,
  PharmacyStatType,
  Signalement,
  Client,
  Abonnement,
  DemandeAbonnement,
  SubscriptionStatus,
} from '../types';
import {
  supabase,
  isSupabaseConfigured,
  isValidSupabaseCredentials,
  isNetworkFetchError,
} from '../lib/supabase.ts';
import {
  validateUploadedFile,
  validateImageMagicBytes,
  hashPasswordClient,
  sanitizePlainText,
  PHARMACY_SELF_UPDATE_FIELDS,
  CLIENT_SELF_FIELDS,
  CHAT_MESSAGE_ALLOWED_FIELDS,
  normalizeUuidOrNull,
  validateAllowlistedFields,
} from '../utils/security';
import { isSuperAdminSessionActive } from '../lib/adminAuth';
import { recordAuditEvent } from './auditService';

export interface AdminApiMutationResult {
  ok: boolean;
  status?: number;
  pharmacy?: any;
  error?: string;
  code?: string;
  details?: string;
  hint?: string;
}

export function formatSupabaseErrorDetails(
  err: {
    error?: any;
    message?: any;
    code?: any;
    details?: any;
    hint?: any;
  } | null | undefined
): string {
  if (!err) return 'Erreur inconnue';
  const base = String(err.error || err.message || 'Erreur Supabase').trim();
  const extra = [
    err.code ? `code=${err.code}` : '',
    err.details ? `détails=${err.details}` : '',
    err.hint ? `indice=${err.hint}` : '',
  ]
    .filter(Boolean)
    .join(' | ');
  return extra ? `${base} (${extra})` : base;
}

export async function mutatePharmacyViaAdminApiDetailed(
  pharmacyId: string,
  patch: Record<string, any>,
  auditAction: 'VALIDATE_PHARMACY' | 'REJECT_PHARMACY' | 'CHANGE_PLAN' | 'UPDATE_PHARMACY' | 'DELETE_PHARMACY'
): Promise<AdminApiMutationResult> {
  if (typeof window === 'undefined') {
    return { ok: false, error: 'Environnement navigateur requis.' };
  }
  const token = localStorage.getItem('super_admin_token');
  if (!token) {
    return { ok: false, status: 401, error: 'Jeton Super Admin manquant (reconnectez-vous).' };
  }
  try {
    const res = await fetch('/api/admin/pharmacies', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({ pharmacyId, patch, auditAction }),
    });
    const data = await res.json().catch(() => null);
    if (!res.ok || !data?.success) {
      return {
        ok: false,
        status: res.status,
        error: data?.error || `HTTP ${res.status}`,
        code: data?.code,
        details: data?.details,
        hint: data?.hint,
      };
    }
    return {
      ok: true,
      status: res.status,
      pharmacy: data?.pharmacy || null,
    };
  } catch (err: any) {
    return {
      ok: false,
      status: 0,
      error: err?.message || 'Erreur réseau /api/admin/pharmacies',
    };
  }
}

export async function mutatePharmacyViaAdminApi(
  pharmacyId: string,
  patch: Record<string, any>,
  auditAction: 'VALIDATE_PHARMACY' | 'REJECT_PHARMACY' | 'CHANGE_PLAN' | 'UPDATE_PHARMACY' | 'DELETE_PHARMACY'
): Promise<boolean> {
  const res = await mutatePharmacyViaAdminApiDetailed(pharmacyId, patch, auditAction);
  if (!res.ok) {
    console.error('[EFA ADMIN API] Erreur mutation pharmacie:', {
      pharmacyId,
      auditAction,
      ...res,
    });
  }
  return res.ok;
}

export async function activateSubscriptionViaAdminApi(
  pharmacyId: string,
  planType: string,
  durationDays?: number
): Promise<AdminApiMutationResult> {
  if (typeof window === 'undefined') {
    return { ok: false, error: 'Environnement navigateur requis.' };
  }
  const token = localStorage.getItem('super_admin_token');
  if (!token) {
    return { ok: false, status: 401, error: 'Jeton Super Admin manquant (reconnectez-vous).' };
  }
  try {
    const res = await fetch('/api/admin/pharmacies', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({
        mode: 'activate_subscription',
        pharmacyId,
        planType,
        durationDays,
      }),
    });
    const data = await res.json().catch(() => null);
    if (!res.ok || !data?.success) {
      return {
        ok: false,
        status: res.status,
        error: data?.error || `HTTP ${res.status}`,
        code: data?.code,
        details: data?.details,
        hint: data?.hint,
      };
    }
    return {
      ok: true,
      status: res.status,
      pharmacy: data?.pharmacy || null,
    };
  } catch (err: any) {
    return {
      ok: false,
      status: 0,
      error: err?.message || 'Erreur réseau /api/admin/pharmacies',
    };
  }
}

async function approvePendingViaAdminApi(
  pendingId: string,
  status: 'approved' | 'published' = 'approved'
): Promise<{ ok: boolean; status?: number; pharmacy?: any; error?: string }> {
  if (typeof window === 'undefined') {
    return { ok: false, error: 'Environnement navigateur requis.' };
  }
  const token = localStorage.getItem('super_admin_token');
  if (!token) {
    return { ok: false, status: 401, error: 'Jeton Super Admin manquant.' };
  }
  try {
    const res = await fetch('/api/admin/pharmacies', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({
        mode: 'approve_pending',
        pendingId,
        status,
      }),
    });
    const data = await res.json().catch(() => null);
    if (!res.ok || !data?.success) {
      return {
        ok: false,
        status: res.status,
        error: data?.error || `HTTP ${res.status}`,
      };
    }
    return {
      ok: true,
      status: res.status,
      pharmacy: data?.pharmacy || null,
    };
  } catch (err: any) {
    return {
      ok: false,
      error: err?.message || 'Erreur réseau /api/admin/pharmacies',
    };
  }
}

async function rejectPendingViaAdminApi(
  pendingId: string
): Promise<{ ok: boolean; status?: number; error?: string }> {
  if (typeof window === 'undefined') {
    return { ok: false, error: 'Environnement navigateur requis.' };
  }
  const token = localStorage.getItem('super_admin_token');
  if (!token) {
    return { ok: false, status: 401, error: 'Jeton Super Admin manquant.' };
  }
  try {
    const res = await fetch('/api/admin/pharmacies', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({
        mode: 'reject_pending',
        pendingId,
      }),
    });
    const data = await res.json().catch(() => null);
    if (!res.ok || !data?.success) {
      return {
        ok: false,
        status: res.status,
        error: data?.error || `HTTP ${res.status}`,
      };
    }
    return { ok: true, status: res.status };
  } catch (err: any) {
    return {
      ok: false,
      error: err?.message || 'Erreur réseau /api/admin/pharmacies',
    };
  }
}

/* =========================================================
   EFA GARDE - STORE 100% SUPABASE SANS LOCALSTORAGE DONNÉES
   - Zéro localStorage pour pharmacies, abonnements, messages,
     clients, signalements, gardes.
   - localStorage réservé exclusivement à la session client
     (nom, numéro, id client, rôle, tokens auth).
   ========================================================= */

// In-Memory Realtime Cache
let memoryPharmacies: Pharmacie[] = [];
let memoryPendingPharmacies: PharmaciePending[] = [];
let memoryDemandesAbonnement: DemandeAbonnement[] = [];
let memoryClients: Client[] = [];
let memoryClientsCount = 0;
let memoryConversations: Conversation[] = [];
const memoryMessages: Record<string, Message[]> = {};
let memorySignalements: Signalement[] = [];
let memoryGardes: Garde[] = [];
let memoryPubs: Pub[] = [];
let memoryStats: PharmacyDailyStat[] = [];
let memoryStatEvents: PharmacyStatEvent[] = [];
const recordedChatContactKeys = new Set<string>();
const memoryValidatedCodes: Record<string, any> = {};
const memoryItineraryClicks: Record<
  string,
  { total: number; dates: Record<string, number> }
> = {};

// Nettoyage proactif de tout vestige legacy dans localStorage au démarrage
if (typeof window !== 'undefined') {
  try {
    localStorage.removeItem('efa_pharmacies_v1');
    localStorage.removeItem('efa_pharmacies_pending_v1');
    localStorage.removeItem('efa_demandes_abonnement_v1');
    localStorage.removeItem('efa_clients_v1');
    localStorage.removeItem('efa_conversations_v1');
    localStorage.removeItem('efa_messages_v1');
    localStorage.removeItem('efa_signalements_v1');
    localStorage.removeItem('efa_gardes_v1');
    localStorage.removeItem('efa_pubs_v1');
    localStorage.removeItem('efa_pharmacy_stats_v1');
    localStorage.removeItem('efa_validated_codes_v1');
    localStorage.removeItem('efa_itinerary_clicks_v1');
    localStorage.removeItem('efa_signalements');

    const storedCid = localStorage.getItem('client_id');
    const storedEfaCid = localStorage.getItem('efa_client_id');
    const validCid =
      storedCid && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(storedCid.trim())
        ? storedCid.trim()
        : storedEfaCid && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(storedEfaCid.trim())
        ? storedEfaCid.trim()
        : null;
    if (storedCid && !validCid) {
      localStorage.removeItem('client_id');
    }
    if (storedEfaCid && !validCid) {
      localStorage.removeItem('efa_client_id');
    }
  } catch {
    // ignore
  }
}

// BroadcastChannel for cross-tab realtime synchronization
const realtimeBus =
  typeof window !== 'undefined' && 'BroadcastChannel' in window
    ? new BroadcastChannel('efa_garde_realtime_bus')
    : null;

// Local event emitter for intra-page reactivity
type Listener = () => void;
const listeners = new Set<Listener>();

export function notifyChange() {
  listeners.forEach((fn) => fn());
  if (realtimeBus) {
    try {
      realtimeBus.postMessage({ type: 'SYNC' });
    } catch {
      // ignore
    }
  }
}

if (realtimeBus) {
  realtimeBus.onmessage = (event) => {
    if (event.data?.type === 'SYNC') {
      listeners.forEach((fn) => fn());
    }
  };
}

export function subscribeToStore(fn: Listener): () => void {
  listeners.add(fn);
  return () => {
    listeners.delete(fn);
  };
}

// Presence tracking bus
const presenceBus =
  typeof window !== 'undefined' && 'BroadcastChannel' in window
    ? new BroadcastChannel('efa_garde_presence_bus')
    : null;

interface SupabaseConfig {
  url: string;
  anonKey: string;
}

const cleanEnvVal = (v: unknown) =>
  typeof v === 'string' ? v.trim().replace(/^['"]+|['"]+$/g, '').trim() : '';

export function getStoredSupabaseConfig(): SupabaseConfig {
  const envUrl = cleanEnvVal(
    import.meta.env.VITE_SUPABASE_URL ||
      (typeof process !== 'undefined' && process.env?.VITE_SUPABASE_URL) ||
      ''
  ).replace(/\/+$/, '');
  const envKey = cleanEnvVal(
    import.meta.env.VITE_SUPABASE_ANON_KEY ||
      import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY ||
      (typeof process !== 'undefined' &&
        (process.env?.VITE_SUPABASE_ANON_KEY ||
          process.env?.VITE_SUPABASE_PUBLISHABLE_KEY)) ||
      ''
  );

  if (isValidSupabaseCredentials(envUrl, envKey)) {
    return { url: envUrl, anonKey: envKey };
  }

  try {
    const raw = localStorage.getItem('efa_supabase_config_v1');
    if (raw) {
      const parsed = JSON.parse(raw);
      const savedUrl = cleanEnvVal(parsed.url).replace(/\/+$/, '');
      const savedKey = cleanEnvVal(parsed.anonKey);
      if (isValidSupabaseCredentials(savedUrl, savedKey)) {
        return { url: savedUrl, anonKey: savedKey };
      }
    }
  } catch {
    // fallback
  }
  return { url: '', anonKey: '' };
}

export function saveSupabaseConfig(url: string, anonKey: string) {
  localStorage.setItem(
    'efa_supabase_config_v1',
    JSON.stringify({ url, anonKey })
  );
  notifyChange();
}

let activeSupabaseClient: SupabaseClient | null = null;
export function getSupabaseClient(): SupabaseClient | null {
  const envUrl = cleanEnvVal(
    import.meta.env.VITE_SUPABASE_URL ||
      (typeof process !== 'undefined' && process.env?.VITE_SUPABASE_URL) ||
      ''
  ).replace(/\/+$/, '');
  const envKey = cleanEnvVal(
    import.meta.env.VITE_SUPABASE_ANON_KEY ||
      import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY ||
      (typeof process !== 'undefined' &&
        (process.env?.VITE_SUPABASE_ANON_KEY ||
          process.env?.VITE_SUPABASE_PUBLISHABLE_KEY)) ||
      ''
  );

  if (isValidSupabaseCredentials(envUrl, envKey)) {
    return supabase;
  }

  const config = getStoredSupabaseConfig();
  if (isValidSupabaseCredentials(config.url, config.anonKey)) {
    if (!activeSupabaseClient) {
      activeSupabaseClient = createClient(config.url, config.anonKey, {
        auth: { persistSession: true, autoRefreshToken: true },
        realtime: { params: { eventsPerSecond: 10 } },
      });
    }
    return activeSupabaseClient;
  }

  if (isSupabaseConfigured) {
    return supabase;
  }

  return null;
}

let publicAnonSupabaseClient: SupabaseClient | null = null;
export function getPublicAnonSupabaseClient(): SupabaseClient | null {
  const { url, anonKey } = getStoredSupabaseConfig();
  if (!isValidSupabaseCredentials(url, anonKey)) {
    return null;
  }
  if (!publicAnonSupabaseClient) {
    publicAnonSupabaseClient = createClient(url.trim(), anonKey.trim(), {
      auth: {
        persistSession: false,
        autoRefreshToken: false,
        detectSessionInUrl: false,
        storageKey: 'efa-garde-public-anon',
      },
    });
  }
  return publicAnonSupabaseClient;
}

/**
 * Enregistre un utilisateur dans `public.utilisateurs` et `public.users`
 * Modèle identique à `user_consents` : INSERT direct via supabase.from(...).insert([...])
 */
export async function registerUserInDB(data: {
  auth_user_id?: string | null;
  email?: string | null;
  nom: string;
  role: 'client' | 'pharma' | 'admin' | 'super_admin';
  telephone?: string | null;
  pharmacie_id?: string | null;
}): Promise<void> {
  const now = new Date().toISOString();
  const row = {
    auth_user_id: data.auth_user_id || null,
    email: data.email || null,
    nom: data.nom,
    role: data.role,
    telephone: data.telephone || null,
    pharmacie_id: data.pharmacie_id || null,
    created_at: now,
    updated_at: now,
  };

  try {
    const sb = getSupabaseClient();
    if (sb) {
      const { error: utilisateursError } = await sb
        .from('utilisateurs')
        .insert([row]);
      if (utilisateursError) {
        console.warn('[EFA GARDE] INSERT utilisateurs:', utilisateursError.message);
      }

      const { error: usersError } = await sb.from('users').insert([row]);
      if (usersError) {
        console.warn('[EFA GARDE] INSERT users:', usersError.message);
      }
    }
  } catch (err) {
    console.warn('[EFA GARDE] registerUserInDB warning:', err);
  }
}

/* ===============================
   Anti-Demo Protection
   =============================== */

export function isDemoPharmacy(
  p: Partial<Pharmacie> | null | undefined
): boolean {
  if (!p) return true;
  const demoIds = new Set([
    'pharma-1',
    'pharma-2',
    'pharma-3',
    'pharma-4',
    'pharma-5',
    'pharma-6',
    'pharma-7',
  ]);
  if (p.id && demoIds.has(p.id)) return true;
  const demoNames = [
    'pharmacie du grand marché',
    'pharmacie de l’espérance',
    "pharmacie de l'espérance",
    'pharmacie de la victoire',
    'pharmacie de la paix',
    'pharmacie du 13 janvier',
    'pharmacie baguida',
    'pharmacie hédzranawoé',
    'pharmacie tokoin central',
  ];
  if (p.nom && demoNames.includes(p.nom.trim().toLowerCase())) return true;
  return false;
}

export function purgeDemoData(): void {
  memoryPharmacies = memoryPharmacies.filter((p) => !isDemoPharmacy(p));
  memoryConversations = memoryConversations.filter(
    (c) =>
      !['pharma-1', 'pharma-2', 'pharma-3', 'pharma-4', 'pharma-5', 'pharma-6', 'pharma-7'].includes(
        c.pharmacy_id
      )
  );
}

export function isSubscriptionExpired(
  p: Partial<Pharmacie> | null | undefined
): boolean {
  if (!p) return false;
  const rawEnd =
    p.subscription_end_at || p.subscription_end || p.subscription_end_date;
  if (rawEnd) {
    const endMs = new Date(rawEnd).getTime();
    if (Number.isFinite(endMs) && endMs <= Date.now()) {
      return true;
    }
  }
  if (
    typeof p.subscription_days_left === 'number' &&
    p.subscription_days_left <= 0 &&
    Boolean(rawEnd)
  ) {
    return true;
  }
  return false;
}

function isExplicitStarStatus(subUpper: string): boolean {
  return (
    subUpper === 'STAR_MENSUEL' ||
    subUpper === 'STAR_ANNUEL' ||
    subUpper === 'STAR_MONTHLY' ||
    subUpper === 'STAR_ANNUAL'
  );
}

function isExplicitStandardStatus(subUpper: string): boolean {
  return (
    subUpper === 'STANDARD' ||
    subUpper === 'STANDARD_ANNUAL' ||
    subUpper === 'STANDARD_1AN'
  );
}

export function getPharmacyListTier(p: Partial<Pharmacie> | null | undefined): 0 | 1 | 2 {
  if (!p) return 2;
  if (isSubscriptionExpired(p)) return 2;

  const planStr = String(p.plan || '').toLowerCase();
  const subPlanStr = String(p.subscription_plan || '').toLowerCase();
  const subUpper = String(p.subscription_status || '').trim().toUpperCase();
  const isSimpleOrExpired =
    subUpper === 'AFFICHAGE_SIMPLE' ||
    subUpper === 'EXPIRED' ||
    subUpper === 'INACTIVE';

  if (isSimpleOrExpired) return 2;

  // 0 = JAUNE (STAR MENSUEL 15.000F + STAR ANNUEL 140.000F) -> en tête même si PAS de garde
  const isStarYellow = Boolean(
    isExplicitStarStatus(subUpper) ||
      p.etoile_doree ||
      p.is_premium ||
      subPlanStr === 'premium' ||
      planStr === 'populaire_mensuel' ||
      planStr === 'populaire_annuel' ||
      planStr.includes('star') ||
      planStr.includes('populaire') ||
      planStr === 'top'
  );
  if (isStarYellow) return 0;

  // 1 = STANDARD 90.000F (2ème position sous les Jaunes : VERT si de garde, GRIS si hors garde, AVEC tchat)
  const is25kOnlyPlan =
    planStr === 'register' ||
    planStr === 'free' ||
    planStr.includes('enregistrement') ||
    planStr.includes('25k');
  const hasNormalPaidPlan =
    isExplicitStandardStatus(subUpper) ||
    planStr === 'annual' ||
    planStr === '60k' ||
    planStr === '90k' ||
    subPlanStr === 'basic' ||
    planStr.includes('annuel') ||
    planStr.includes('annual') ||
    planStr.includes('standard');
  const isPaidStandard = Boolean(
    hasNormalPaidPlan || (subUpper === 'ACTIVE' && !is25kOnlyPlan)
  );
  if (isPaidStandard) return 1;

  // 2 = GRIS (25.000F AFFICHAGE SIMPLE, gratuit ou expiré : en bas de liste, sans tchat)
  return 2;
}

/**
 * Règle Abonnement Chat / Réception Photos :
 * - Simple 25.000F (`AFFICHAGE_SIMPLE`) ou expiré : chat et photos bloqués.
 * - Star (Mensuel / Annuel) ou Standard 90.000F non expiré : chat et photos autorisés.
 */
export function isPharmacyChatSubscriptionActive(
  p: Partial<Pharmacie> | null | undefined
): boolean {
  if (!p) return false;
  if (p.is_active === false) return false;
  if (isSubscriptionExpired(p)) return false;

  const planStr = String(p.plan || '').toLowerCase();
  const subPlanStr = String(p.subscription_plan || '').toLowerCase();
  const subStatus = String(p.subscription_status || '').trim().toUpperCase();

  if (
    subStatus === 'AFFICHAGE_SIMPLE' ||
    subStatus === 'EXPIRED' ||
    subStatus === 'INACTIVE'
  ) {
    return false;
  }

  const is25kOnlyPlan =
    planStr === 'register' ||
    planStr === 'free' ||
    planStr.includes('enregistrement') ||
    planStr.includes('25k');

  if (
    subStatus === 'ACTIVE' &&
    is25kOnlyPlan &&
    !p.etoile_doree &&
    !p.is_premium &&
    subPlanStr !== 'premium' &&
    subPlanStr !== 'basic'
  ) {
    return false;
  }

  const isAllowedActiveStatus =
    subStatus === 'ACTIVE' ||
    isExplicitStarStatus(subStatus) ||
    isExplicitStandardStatus(subStatus) ||
    Boolean(p.etoile_doree) ||
    Boolean(p.is_premium) ||
    subPlanStr === 'premium' ||
    subPlanStr === 'basic';

  if (!isAllowedActiveStatus) {
    return false;
  }

  return true;
}

/**
 * Règle Officielle Chat Client :
 * - La pharmacie doit être active (`is_active !== false`)
 * - La pharmacie doit être ACTUELLEMENT DE GARDE (`is_garde === true`)
 * - Elle doit avoir un abonnement Star ou Standard valide (non expiré, jamais 25.000F / gratuit).
 */
export function canPharmacyUseChat(
  p: Partial<Pharmacie> | null | undefined
): boolean {
  if (!p) return false;
  if (p.is_active === false) return false;
  const isGarde = Boolean(p.is_garde ?? p.is_online);
  if (!isGarde) return false;

  return isPharmacyChatSubscriptionActive(p);
}

export function sortPharmaciesPriority(list: Pharmacie[]): Pharmacie[] {
  return [...list].sort((a, b) => {
    const tierA = getPharmacyListTier(a);
    const tierB = getPharmacyListTier(b);

    // 1. Hiérarchie stricte : Jaunes (0) > Standard (1) > Gris Simple/Expiré (2)
    if (tierA !== tierB) return tierA - tierB;

    // 2. Pour PLAN STAR : position (asc) puis etoile_doree
    if (tierA === 0) {
      const posA = a.position !== undefined ? a.position : 999;
      const posB = b.position !== undefined ? b.position : 999;
      if (posA !== posB) return posA - posB;
      if (a.etoile_doree && !b.etoile_doree) return -1;
      if (!a.etoile_doree && b.etoile_doree) return 1;
    }

    // 3. Pour STANDARD (tier 1) : celles DE GARDE d'abord, puis hors garde
    if (tierA === 1) {
      const gardeA = Boolean(a.is_garde ?? a.is_online) ? 0 : 1;
      const gardeB = Boolean(b.is_garde ?? b.is_online) ? 0 : 1;
      if (gardeA !== gardeB) return gardeA - gardeB;
    }

    // 4. Ordre alphabétique
    return (a.nom || '').localeCompare(b.nom || '');
  });
}

/* =========================================================
   PHARMACIES : 100% SUPABASE TABLE `pharmacies` & VUE `view_pharmacies_garde`
   - Carte publique : SELECT * FROM view_pharmacies_garde (is_active=true)
   - Garde gérée par is_garde uniquement
   - pharmacies_pending unifiée sur `status` + `id` UUID
   ========================================================= */

const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function isValidUuid(val: unknown): val is string {
  return typeof val === 'string' && UUID_REGEX.test(val.trim());
}

function generateUuid(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0;
    const v = c === 'x' ? r : (r & 0x3) | 0x8;
    return v.toString(16);
  });
}

/**
 * Génère un UUID déterministe (RFC-4122) à partir de deux chaînes (ex: pharmacyId + clientId)
 * afin que client & pharmacie produisent le même conversation_id valide (compatible UUID et TEXT).
 */
function deterministicUuidFromSeed(seed: string): string {
  let h1 = 0xdeadbeef ^ seed.length;
  let h2 = 0x41c6ce57 ^ seed.length;
  let h3 = 0x9e3779b9;
  let h4 = 0x85ebca6b;
  for (let i = 0; i < seed.length; i++) {
    const ch = seed.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 2654435761);
    h2 = Math.imul(h2 ^ ch, 1597334677);
    h3 = Math.imul(h3 ^ (ch + i), 2246822519);
    h4 = Math.imul(h4 ^ (ch * 31), 3266489917);
  }
  const hex = (n: number) => (n >>> 0).toString(16).padStart(8, '0');
  const raw = (hex(h1) + hex(h2) + hex(h3) + hex(h4)).slice(0, 32);
  return `${raw.slice(0, 8)}-${raw.slice(8, 12)}-4${raw.slice(13, 16)}-8${raw.slice(17, 20)}-${raw.slice(20, 32)}`;
}

export const SUPER_ADMIN_UUID = deterministicUuidFromSeed('efa::super-admin');

export function isSuperAdminId(id?: string | null): boolean {
  if (!id) return false;
  const trimmed = id.trim();
  return trimmed === SUPER_ADMIN_UUID || trimmed === 'super-admin';
}

export function ensureUuid(val: unknown, fallbackSeed?: string): string {
  if (isValidUuid(val)) return val.trim();
  if (typeof val === 'string' && val.trim() === 'super-admin') {
    return SUPER_ADMIN_UUID;
  }
  if (fallbackSeed) {
    return deterministicUuidFromSeed(fallbackSeed);
  }
  return generateUuid();
}

function parseCoord(val: unknown, fallback: number): number {
  if (val === null || val === undefined || val === '') return fallback;
  const cleaned = typeof val === 'string' ? val.replace(',', '.').trim() : val;
  const n = Number(cleaned);
  return Number.isFinite(n) && n !== 0 ? n : fallback;
}

function isStarPlanName(plan?: string | null): boolean {
  if (!plan) return false;
  const p = plan.toLowerCase();
  return (
    p.includes('star') ||
    p.includes('populaire') ||
    p === 'top' ||
    p === 'premium'
  );
}

function isPaidGreenPlanName(plan?: string | null): boolean {
  if (!plan) return false;
  const p = plan.toLowerCase();
  return (
    p.includes('annuel') ||
    p.includes('annual') ||
    p.includes('90k') ||
    p.includes('60k') ||
    p.includes('standard')
  );
}

function normalizeSubscriptionStatus(raw: unknown): SubscriptionStatus {
  const trimmed = String(raw || '').trim();
  const s = trimmed.toUpperCase();
  if (s === 'ACTIVE') return 'ACTIVE';
  if (
    s === 'STAR_MENSUEL' ||
    s === 'STAR_ANNUEL' ||
    s === 'STAR_MONTHLY' ||
    s === 'STAR_ANNUAL' ||
    s === 'STANDARD' ||
    s === 'STANDARD_ANNUAL' ||
    s === 'STANDARD_1AN'
  ) {
    return trimmed as SubscriptionStatus;
  }
  if (s === 'EXPIRED') return 'expired';
  return 'AFFICHAGE_SIMPLE';
}

function normalizePharmacyRow(p: any): Pharmacie {
  const isGarde = Boolean(p.is_garde ?? p.is_online);
  const isPending = Boolean(p.is_pending);
  const isActive = !isPending && p.is_active !== false;
  const phone = String(p.phone || p.tel || '');
  const lat = parseCoord(p.lat ?? p.latitude, 6.1319);
  const lng = parseCoord(p.lng ?? p.longitude, 1.2228);
  const { mot_de_passe: _omitPassword, ...safeRow } = p || {};
  return {
    ...safeRow,
    nom: p.nom || 'Pharmacie',
    tel: phone,
    phone,
    adresse: p.adresse || '',
    quartier: p.quartier || 'Lomé',
    lat,
    lng,
    latitude: p.latitude ?? lat,
    longitude: p.longitude ?? lng,
    plan: p.plan || 'free',
    subscription_status: normalizeSubscriptionStatus(p.subscription_status),
    subscription_end_at: p.subscription_end_at || p.subscription_end_date || p.subscription_end,
    is_garde: isGarde,
    is_online: isGarde,
    is_verified: Boolean(p.is_verified),
    is_active: isActive,
    is_pending: isPending,
  };
}

function applyAbonnementsToPharmacies(
  list: Pharmacie[],
  abns: DemandeAbonnement[]
): Pharmacie[] {
  if (!Array.isArray(abns) || abns.length === 0) return list;

  const nowMs = Date.now();
  const isPaidStatut = (st?: string) => {
    const s = (st || '').toLowerCase();
    return s === 'paye_valide' || s === 'active' || s === 'actif';
  };
  const isExpiredRow = (a: DemandeAbonnement) => {
    if (!a.expire_le) return false;
    const expMs = new Date(a.expire_le).getTime();
    return Number.isFinite(expMs) && expMs <= nowMs;
  };
  const getAbnTimeMs = (a: DemandeAbonnement) => {
    const raw = a.validated_at || a.created_at || a.expire_le;
    const ms = raw ? new Date(raw).getTime() : 0;
    return Number.isFinite(ms) ? ms : 0;
  };

  const validAbns = abns.filter((a) => isPaidStatut(a.statut) && !isExpiredRow(a));
  const expiredAbns = abns.filter((a) => isPaidStatut(a.statut) && isExpiredRow(a));

  return list.map((p) => {
    const currentStatus = normalizeSubscriptionStatus(p.subscription_status);
    const cleanName = (p.nom || '').trim().toLowerCase();
    const matchesTarget = (a: DemandeAbonnement) => {
      const abnPharmaId = (a.pharmacy_id || a.pharmacie_id || '').trim();
      if (abnPharmaId) {
        return Boolean(p.id && abnPharmaId === p.id);
      }
      const abnNom = (a.nom_pharmacie || '').trim().toLowerCase();
      return Boolean(abnNom && cleanName && abnNom === cleanName);
    };

    const matches = validAbns
      .filter(matchesTarget)
      .sort((a, b) => getAbnTimeMs(b) - getAbnTimeMs(a));

    if (matches.length === 0) {
      const hasOnlyExpiredAbn = expiredAbns.some(matchesTarget);
      const rawEnd = p.subscription_end_at || p.subscription_end || p.subscription_end_date;
      const endMs = rawEnd ? new Date(rawEnd as string).getTime() : NaN;
      const hasFuturePharmaDate = Number.isFinite(endMs) && endMs > nowMs;
      const hasExpiredPharmaDate = Number.isFinite(endMs) && endMs <= nowMs;

      if (hasExpiredPharmaDate || (!hasFuturePharmaDate && hasOnlyExpiredAbn)) {
        return {
          ...p,
          subscription_status: 'expired',
          etoile_doree: false,
          is_premium: false,
        };
      }
      return {
        ...p,
        subscription_status: currentStatus,
      };
    }

    // Si la ligne `pharmacies` est plus récente que la dernière ligne `abonnements`, respecter le plan DB actuel de `pharmacies`
    const latestMatch = matches[0];
    const pharmaUpdatedMs = p.updated_at ? new Date(p.updated_at).getTime() : 0;
    const latestAbnMs = getAbnTimeMs(latestMatch);
    const pharmaRawEnd = p.subscription_end_at || p.subscription_end || p.subscription_end_date;
    const pharmaEndMs = pharmaRawEnd ? new Date(pharmaRawEnd as string).getTime() : NaN;
    const hasFuturePharmaEnd = Number.isFinite(pharmaEndMs) && pharmaEndMs > nowMs;
    if (
      Number.isFinite(pharmaUpdatedMs) &&
      pharmaUpdatedMs > latestAbnMs + 2000 &&
      (currentStatus === 'AFFICHAGE_SIMPLE' ||
        (hasFuturePharmaEnd &&
          (currentStatus === 'ACTIVE' ||
            isExplicitStarStatus(currentStatus) ||
            isExplicitStandardStatus(currentStatus))))
    ) {
      return {
        ...p,
        subscription_status: currentStatus,
      };
    }

    const starMatch = matches.find((a) => isStarPlanName(a.plan));
    if (starMatch) {
      const lowerStarPlan = (starMatch.plan || '').toLowerCase();
      return {
        ...p,
        plan:
          lowerStarPlan.includes('annuel') || lowerStarPlan.includes('annual')
            ? 'populaire_annuel'
            : 'populaire_mensuel',
        etoile_doree: true,
        is_premium: true,
        subscription_plan: 'premium',
        position: 0,
        is_always_visible: true,
        subscription_status: currentStatus,
        subscription_end_at: starMatch.expire_le || p.subscription_end_at,
      };
    }

    const annualMatch = matches.find((a) => {
      if (isStarPlanName(a.plan)) return false;
      const lower = (a.plan || '').toLowerCase();
      return (
        lower.includes('annuel') ||
        lower.includes('annual') ||
        lower.includes('90') ||
        lower.includes('60') ||
        lower.includes('standard') ||
        Number(a.montant) >= 60000
      );
    });
    if (annualMatch) {
      return {
        ...p,
        plan: 'annual',
        is_registered: true,
        etoile_doree: false,
        is_premium: false,
        position: 1,
        is_always_visible: false,
        subscription_plan: 'basic',
        subscription_status: currentStatus,
        subscription_end_at: annualMatch.expire_le || p.subscription_end_at,
        prix: Number(annualMatch.montant) || 90000,
      };
    }

    const greenMatch = matches.find(
      (a) =>
        !isStarPlanName(a.plan) &&
        (isPaidGreenPlanName(a.plan) ||
          (Number(a.montant) >= 60000 && !String(a.plan || '').toLowerCase().includes('25')))
    );
    if (greenMatch) {
      return {
        ...p,
        plan: 'annual',
        is_registered: true,
        etoile_doree: false,
        is_premium: false,
        position: 1,
        is_always_visible: false,
        subscription_plan: 'basic',
        subscription_status: currentStatus,
        subscription_end_at: greenMatch.expire_le || p.subscription_end_at,
      };
    }

    const reg25kMatch = matches.find((a) => {
      const lp = String(a.plan || '').toLowerCase();
      return (
        lp.includes('25') ||
        lp.includes('enregistrement') ||
        lp === 'register' ||
        Number(a.montant) === 25000
      );
    });
    if (reg25kMatch) {
      return {
        ...p,
        plan: p.plan && p.plan !== 'free' ? p.plan : 'register',
        is_registered: true,
        subscription_status: currentStatus,
      };
    }

    return {
      ...p,
      subscription_status: currentStatus,
    };
  });
}

export function loadPharmacies(): Pharmacie[] {
  return sortPharmaciesPriority(
    memoryPharmacies.filter(
      (p) =>
        !isDemoPharmacy(p) &&
        !p.is_pending &&
        !(p.is_active === false && p.is_verified === false)
    )
  );
}

export function savePharmacies(list: Pharmacie[]) {
  const uniqueMap = new Map<string, Pharmacie>();
  for (const item of list) {
    if (item && item.id && !uniqueMap.has(item.id)) {
      uniqueMap.set(item.id, item);
    }
  }
  memoryPharmacies = sortPharmaciesPriority(Array.from(uniqueMap.values()));
  notifyChange();
}

/**
 * Lit `public.garde_planning` depuis Supabase :
 * - activeIds : pharmacy_id dont `now() BETWEEN date_debut AND date_fin`
 * - plannedIds : toutes les pharmacy_id ayant au moins une garde planifiée
 */
export async function fetchGardePlanningStatus(): Promise<{
  activeIds: Set<string>;
  plannedIds: Set<string>;
  ok: boolean;
}> {
  const activeIds = new Set<string>();
  const plannedIds = new Set<string>();
  try {
    const client = getSupabaseClient();
    if (!client) return { activeIds, plannedIds, ok: false };

    const nowIso = new Date().toISOString();
    const [activeRes, allRes] = await Promise.all([
      client
        .from('garde_planning')
        .select('pharmacy_id')
        .lte('date_debut', nowIso)
        .gte('date_fin', nowIso),
      client.from('garde_planning').select('pharmacy_id'),
    ]);

    if (activeRes.error) {
      console.warn('[EFA GARDE] SELECT garde_planning actif:', activeRes.error.message);
      return { activeIds, plannedIds, ok: false };
    }

    if (Array.isArray(activeRes.data)) {
      for (const row of activeRes.data as any[]) {
        const pid = String(row.pharmacy_id || '');
        if (pid) activeIds.add(pid);
      }
    }

    if (!allRes.error && Array.isArray(allRes.data)) {
      for (const row of allRes.data as any[]) {
        const pid = String(row.pharmacy_id || '');
        if (pid) plannedIds.add(pid);
      }
    }

    return { activeIds, plannedIds, ok: true };
  } catch (err) {
    console.warn('[EFA GARDE] fetchGardePlanningStatus error:', err);
    return { activeIds, plannedIds, ok: false };
  }
}

function applyGardePlanningToPharmacies(
  list: Pharmacie[],
  planning: { activeIds: Set<string>; plannedIds: Set<string>; ok: boolean }
): Pharmacie[] {
  if (!planning.ok) return list;
  return list.map((p) => {
    const hasActiveGarde = planning.activeIds.has(p.id);
    const isGarde = Boolean(p.is_garde ?? p.is_online) || hasActiveGarde;
    return {
      ...p,
      is_garde: isGarde,
      is_online: isGarde,
    };
  });
}

/**
 * Charge TOUTES les pharmacies depuis Supabase (pour Super Admin)
 */
export async function fetchPharmacies(): Promise<Pharmacie[]> {
  try {
    const client = getSupabaseClient();
    if (client) {
      const [{ data, error }, planning] = await Promise.all([
        client.from('pharmacies').select('*'),
        fetchGardePlanningStatus(),
      ]);

      if (!error && data && Array.isArray(data)) {
        const clean = data
          .map(normalizePharmacyRow)
          .filter(
            (p) =>
              !isDemoPharmacy(p) &&
              !p.is_pending &&
              !(p.is_active === false && p.is_verified === false)
          );
        const withPlanning = applyGardePlanningToPharmacies(clean, planning);
        const enriched = applyAbonnementsToPharmacies(
          withPlanning,
          memoryDemandesAbonnement
        );
        const sorted = sortPharmaciesPriority(enriched);
        memoryPharmacies = sorted;
        notifyChange();
        return sorted;
      }
    }
  } catch (err) {
    console.warn('[EFA GARDE] fetchPharmacies fallback:', err);
  }
  return loadPharmacies();
}

/**
 * CARTE PUBLIQUE : Lecture view_pharmacies_garde WHERE is_active=true
 * Fallback obligatoire : SELECT * FROM public.pharmacies WHERE is_active=true
 * Statut DE GARDE calculé depuis Supabase `garde_planning` (now() BETWEEN date_debut AND date_fin).
 */
export async function fetchApprovedPharmacies(): Promise<Pharmacie[]> {
  try {
    const client = getSupabaseClient();
    if (client) {
      let { data, error } = await client
        .from('view_pharmacies_garde')
        .select('*')
        .eq('is_active', true);

      if (error && isNetworkFetchError(error)) {
        console.warn(
          '[EFA GARDE] Réseau indisponible (view_pharmacies_garde):',
          error.message
        );
        const fallbackList = loadApprovedPharmacies();
        return fallbackList;
      }

      if (error || !Array.isArray(data) || data.length === 0) {
        if (error) {
          console.warn(
            '[EFA GARDE] view_pharmacies_garde fallback vers pharmacies:',
            error.message
          );
        }
        const fallbackRes = await client
          .from('pharmacies')
          .select('*')
          .eq('is_active', true);
        data = fallbackRes.data;
        error = fallbackRes.error;
      }

      if (error) {
        if (isNetworkFetchError(error)) {
          console.warn('[EFA GARDE] SELECT pharmacies réseau indisponible:', error.message);
        } else {
          console.error('[EFA GARDE] Erreur SELECT pharmacies:', error.message);
        }
      }

      if (!error && data && Array.isArray(data)) {
        const planning = await fetchGardePlanningStatus();

        if (memoryDemandesAbonnement.length === 0) {
          const { data: abnData } = await client
            .from('abonnements')
            .select('*')
            .order('created_at', { ascending: false });
          if (Array.isArray(abnData)) {
            memoryDemandesAbonnement = abnData.map((d: any) => ({
              id: d.id,
              nom_pharmacie: d.nom_pharmacie || d.pharmacie_nom || 'Pharmacie',
              telephone: d.telephone || d.phone || '',
              email: d.email,
              montant: Number(d.montant) || 25000,
              plan: d.plan || 'enregistrement_25k',
              statut:
                d.statut === 'paye_valide' ||
                d.statut === 'active' ||
                d.statut === 'actif'
                  ? 'paye_valide'
                  : d.statut || 'en_attente',
              code_validation: d.code_validation,
              created_at: d.created_at || new Date().toISOString(),
              validated_at: d.validated_at,
              pharmacy_id: d.pharmacy_id || d.pharmacie_id,
              pharmacie_id: d.pharmacy_id || d.pharmacie_id,
              expire_le: d.expire_le,
            }));
          }
        }

        const clean = data
          .map(normalizePharmacyRow)
          .filter((p) => !isDemoPharmacy(p) && !p.is_pending && p.is_active !== false);
        const withPlanning = applyGardePlanningToPharmacies(clean, planning);
        const enriched = applyAbonnementsToPharmacies(
          withPlanning,
          memoryDemandesAbonnement
        );
        const sorted = sortPharmaciesPriority(enriched);

        // Préserve les inactives déjà en mémoire pour l'admin (hors pending)
        const inactiveOrOther = memoryPharmacies.filter(
          (p) =>
            p.is_active === false &&
            !p.is_pending &&
            p.is_verified !== false
        );
        memoryPharmacies = sortPharmaciesPriority([...sorted, ...inactiveOrOther]);
        notifyChange();
        return sorted;
      }
    }
  } catch (err) {
    console.warn('[EFA GARDE] fetchApprovedPharmacies fallback:', err);
  }
  return loadApprovedPharmacies();
}

export function loadApprovedPharmacies(): Pharmacie[] {
  return sortPharmaciesPriority(
    memoryPharmacies.filter((p) => {
      if (isDemoPharmacy(p)) return false;
      if (p.is_pending) return false;
      if (p.is_active === false) return false;
      return true;
    })
  );
}

export function loadAllPharmaciesWithPending(): Pharmacie[] {
  return loadApprovedPharmacies();
}

/**
 * Super Admin : Liste des pharmacies en attente de vérification (`status = 'pending'`)
 */
export function loadPendingPharmacies(): PharmaciePending[] {
  return memoryPendingPharmacies.filter((p) => p.status === 'pending');
}

export function savePendingPharmacies(list: PharmaciePending[]) {
  memoryPendingPharmacies = list;
  notifyChange();
}

export async function fetchPendingPharmacies(): Promise<PharmaciePending[]> {
  try {
    const client = getSupabaseClient();
    if (client) {
      let pharmaPendingRows: any[] = [];

      // 1. Source principale : public.pharmacies WHERE is_pending = true (ou is_active = false AND is_verified = false)
      const primaryRes = await client
        .from('pharmacies')
        .select('*')
        .or('is_pending.eq.true,and(is_active.eq.false,is_verified.eq.false)')
        .order('created_at', { ascending: false });

      if (!primaryRes.error && Array.isArray(primaryRes.data)) {
        pharmaPendingRows = primaryRes.data;
      } else {
        if (primaryRes.error) {
          console.warn(
            '[EFA GARDE] fetchPendingPharmacies (pharmacies primary):',
            primaryRes.error.message
          );
        }
        const fallbackRes = await client
          .from('pharmacies')
          .select('*')
          .eq('is_active', false)
          .eq('is_verified', false)
          .order('created_at', { ascending: false });
        if (!fallbackRes.error && Array.isArray(fallbackRes.data)) {
          pharmaPendingRows = fallbackRes.data;
        }
      }

      // 2. Pharmacies déjà approuvées pour filtrer tout résidu dans pharmacies_pending
      const approvedIds = new Set<string>();
      const approvedEmails = new Set<string>();
      const approvedPhones = new Set<string>();
      const approvedRes = await client
        .from('pharmacies')
        .select('id, email_pro, phone, tel, is_pending, is_active')
        .eq('is_active', true);
      if (!approvedRes.error && Array.isArray(approvedRes.data)) {
        for (const r of approvedRes.data as any[]) {
          if (r?.is_pending === true) continue;
          if (r?.id) approvedIds.add(String(r.id));
          const em = String(r?.email_pro || '').trim().toLowerCase();
          if (em) approvedEmails.add(em);
          const ph = String(r?.phone || r?.tel || '').replace(/\s+/g, '').trim();
          if (ph) approvedPhones.add(ph);
        }
      }

      // 3. Source secondaire (compatibilité historique) : public.pharmacies_pending WHERE status = 'pending'
      let legacyPendingRows: any[] = [];
      const legacyRes = await client
        .from('pharmacies_pending')
        .select('*')
        .eq('status', 'pending')
        .order('created_at', { ascending: false });
      if (!legacyRes.error && Array.isArray(legacyRes.data)) {
        legacyPendingRows = legacyRes.data;
      }

      const byId = new Map<string, PharmaciePending>();
      const seenEmails = new Set<string>();
      const seenPhones = new Set<string>();
      const mapRow = (p: any): PharmaciePending => ({
        id: String(p.id),
        nom: p.nom || 'Pharmacie',
        quartier: p.quartier || 'Lomé',
        adresse: p.adresse || '',
        phone: String(p.phone || p.tel || ''),
        titulaire: p.titulaire || 'Titulaire Officine',
        ifu: p.ifu || undefined,
        numero_ordre: p.numero_ordre || undefined,
        horaires: p.horaires || undefined,
        is_garde: Boolean(p.is_garde ?? p.is_online),
        piece_url: p.piece_url || undefined,
        photo_url: p.photo_url || undefined,
        email_pro: p.email_pro || undefined,
        lat: parseCoord(p.lat ?? p.latitude, 6.1319),
        lng: parseCoord(p.lng ?? p.longitude, 1.2228),
        status: 'pending',
        created_at: p.created_at || new Date().toISOString(),
      });

      for (const row of pharmaPendingRows) {
        if (!row?.id || isDemoPharmacy(row) || row.is_pending === false) continue;
        const em = String(row.email_pro || '').trim().toLowerCase();
        const ph = String(row.phone || row.tel || '').replace(/\s+/g, '').trim();
        if ((em && approvedEmails.has(em)) || (ph && approvedPhones.has(ph))) {
          continue;
        }
        byId.set(String(row.id), mapRow(row));
        if (em) seenEmails.add(em);
        if (ph) seenPhones.add(ph);
      }

      const stalePendingIdsToClean: string[] = [];
      for (const row of legacyPendingRows) {
        if (!row?.id || isDemoPharmacy(row)) continue;
        const rid = String(row.id);
        const em = String(row.email_pro || '').trim().toLowerCase();
        const ph = String(row.phone || row.tel || '').replace(/\s+/g, '').trim();
        if (
          approvedIds.has(rid) ||
          (em && approvedEmails.has(em)) ||
          (ph && approvedPhones.has(ph))
        ) {
          stalePendingIdsToClean.push(rid);
          continue;
        }
        if (byId.has(rid) || (em && seenEmails.has(em)) || (ph && seenPhones.has(ph))) {
          continue;
        }
        byId.set(rid, mapRow(row));
        if (em) seenEmails.add(em);
        if (ph) seenPhones.add(ph);
      }

      // Nettoyage silencieux des résidus déjà approuvés dans pharmacies_pending
      if (stalePendingIdsToClean.length > 0) {
        client
          .from('pharmacies_pending')
          .delete()
          .in('id', stalePendingIdsToClean)
          .then(
            (res) => {
              if (res.error) {
                client
                  .from('pharmacies_pending')
                  .update({ status: 'approved' })
                  .in('id', stalePendingIdsToClean)
                  .then(() => {}, () => {});
              }
            },
            () => {}
          );
      }

      const list = Array.from(byId.values()).sort(
        (a, b) =>
          new Date(b.created_at).getTime() - new Date(a.created_at).getTime()
      );
      memoryPendingPharmacies = list;
      return list;
    }
  } catch (err) {
    console.warn('[EFA GARDE] fetchPendingPharmacies fallback:', err);
  }
  return loadPendingPharmacies();
}

/**
 * FORMULAIRE PHARMACIE (ÉTAPE 5) :
 * INSERT réel dans `public.pharmacies` avec :
 * - is_pending = true
 * - subscription_status = 'AFFICHAGE_SIMPLE'
 * - is_active = false
 * - is_verified = false
 * Apparaît immédiatement dans Super Admin > Souscriptions / Pharmacies en attente.
 */
export async function addPendingPharmacy(
  entry: Omit<PharmaciePending, 'id' | 'status' | 'created_at'>
): Promise<PharmaciePending> {
  // Protection Mass Assignment : détecte et bloque tout champ privilégié injecté
  const rawRecord = entry as Record<string, any>;
  const forbiddenKeys = [
    'is_admin',
    'role',
    'subscription_status',
    'subscription_plan',
    'subscription_end_at',
    'is_star',
    'is_premium',
    'etoile_doree',
    'is_always_visible',
    'is_active',
    'is_verified',
    'plan',
  ].filter((k) => rawRecord[k] !== undefined && !(k === 'subscription_status' && rawRecord[k] === 'AFFICHAGE_SIMPLE'));
  if (forbiddenKeys.length > 0) {
    void recordAuditEvent({
      action: 'MASS_ASSIGNMENT_ATTEMPT',
      actor_role: 'PHARMACIE_REGISTER',
      actor_email: rawRecord.email_pro || null,
      target_type: 'pharmacy_pending_insert',
      new_value: { rejected_keys: forbiddenKeys },
    });
    throw new Error(
      `Tentative de modification de champs protégés interdite (${forbiddenKeys.join(', ')}).`
    );
  }

  const id = generateUuid();
  const now = new Date().toISOString();
  const cleanNom = sanitizePlainText(entry.nom);
  const cleanPhone = sanitizePlainText(entry.phone);
  const cleanQuartier = sanitizePlainText(entry.quartier || 'Lomé') || 'Lomé';
  const cleanAdresse = sanitizePlainText(entry.adresse || '');
  const cleanHoraires = sanitizePlainText(entry.horaires || '24h/24') || '24h/24';
  const cleanTitulaire = sanitizePlainText(entry.titulaire || 'Pharmacien Titulaire') || 'Pharmacien Titulaire';
  const cleanIfu = entry.ifu ? sanitizePlainText(entry.ifu) : undefined;
  const cleanOrdre = entry.numero_ordre ? sanitizePlainText(entry.numero_ordre).toUpperCase() : undefined;
  const cleanEmail = entry.email_pro ? sanitizePlainText(entry.email_pro).toLowerCase() : undefined;
  const hashedPassword = entry.mot_de_passe?.trim()
    ? await hashPasswordClient(entry.mot_de_passe.trim())
    : null;
  const gardeFlag = Boolean(entry.is_garde);
  const safeLat = Number.isFinite(entry.lat) ? Number(entry.lat) : 6.1319;
  const safeLng = Number.isFinite(entry.lng) ? Number(entry.lng) : 1.2228;

  const { mot_de_passe: _omitPass, ...safeEntry } = entry;
  const newPending: PharmaciePending = {
    ...safeEntry,
    id,
    nom: cleanNom,
    phone: cleanPhone,
    quartier: cleanQuartier,
    adresse: cleanAdresse,
    titulaire: cleanTitulaire,
    ifu: cleanIfu,
    numero_ordre: cleanOrdre,
    horaires: cleanHoraires,
    email_pro: cleanEmail,
    lat: safeLat,
    lng: safeLng,
    status: 'pending',
    created_at: now,
  };

  const DB_UNREACHABLE_MSG =
    'Impossible de joindre la base de données, vérifie ta connexion ou les variables Vercel';

  const client = getSupabaseClient();
  if (!client) {
    const configErr = new Error(DB_UNREACHABLE_MSG);
    console.error('SUPABASE ERROR', configErr);
    throw configErr;
  }

  const pharmacyPayload: Record<string, any> = {
    id,
    nom: cleanNom,
    phone: cleanPhone,
    tel: cleanPhone,
    quartier: cleanQuartier,
    adresse: cleanAdresse,
    horaires: cleanHoraires,
    titulaire: cleanTitulaire,
    ifu: cleanIfu || null,
    numero_ordre: cleanOrdre || null,
    email_pro: cleanEmail || null,
    mot_de_passe: hashedPassword,
    piece_url: entry.piece_url || null,
    photo_url: entry.photo_url || null,
    lat: safeLat,
    lng: safeLng,
    plan: 'register',
    prix: 25000,
    subscription_status: 'AFFICHAGE_SIMPLE',
    is_registered: true,
    is_pending: true,
    is_active: false,
    is_verified: false,
    is_garde: gardeFlag,
    is_online: gardeFlag,
    created_at: now,
    updated_at: now,
  };

  const PROTECTED_COLS = new Set([
    'id',
    'nom',
    'is_active',
    'is_verified',
    'email_pro',
    'mot_de_passe',
  ]);
  let attemptPayload: Record<string, any> = { ...pharmacyPayload };
  let insertErr: any = null;

  for (let attempt = 0; attempt < 25; attempt++) {
    const res = await client
      .from('pharmacies')
      .insert([attemptPayload])
      .select('id')
      .maybeSingle();

    if (!res.error) {
      insertErr = null;
      break;
    }

    insertErr = res.error;
    console.error('SUPABASE ERROR', res.error);

    if (isNetworkFetchError(res.error)) {
      throw new Error(DB_UNREACHABLE_MSG);
    }

    const msg = String(res.error.message || '');
    const colMatch =
      msg.match(/Could not find the '([^']+)' column/i) ||
      msg.match(/column "([^"]+)" of relation/i);

    if (colMatch?.[1]) {
      const missingCol = colMatch[1];
      const requiresAuthCol =
        (missingCol === 'email_pro' && Boolean(cleanEmail)) ||
        (missingCol === 'mot_de_passe' && Boolean(hashedPassword));

      if (
        requiresAuthCol ||
        (PROTECTED_COLS.has(missingCol) &&
          missingCol !== 'email_pro' &&
          missingCol !== 'mot_de_passe')
      ) {
        throw new Error(
          `Colonne "${missingCol}" absente dans public.pharmacies (${msg}). Exécutez la migration SQL 20261213_pharmacies_complete_columns.sql.`
        );
      }

      if (Object.prototype.hasOwnProperty.call(attemptPayload, missingCol)) {
        delete attemptPayload[missingCol];
        continue;
      }
    }

    const notNullMatch = msg.match(/null value in column "([^"]+)"/i);
    if (notNullMatch?.[1]) {
      const nnCol = notNullMatch[1];
      if (nnCol === 'tel' || nnCol === 'phone') {
        attemptPayload[nnCol] = cleanPhone;
        continue;
      }
      if (nnCol === 'adresse' || nnCol === 'quartier') {
        attemptPayload[nnCol] =
          nnCol === 'quartier'
            ? newPending.quartier || 'Lomé'
            : newPending.adresse || 'Lomé';
        continue;
      }
      if (nnCol === 'horaires') {
        attemptPayload[nnCol] = entry.horaires || '24h/24';
        continue;
      }
    }

    break;
  }

  if (insertErr) {
    if (isNetworkFetchError(insertErr)) {
      throw new Error(DB_UNREACHABLE_MSG);
    }
    throw new Error(
      insertErr.message ||
        insertErr.details ||
        "Impossible d'enregistrer la pharmacie en base de données."
    );
  }

  // Synchronisations secondaires non bloquantes (historique / comptes)
  try {
    await client.from('pharmacies_pending').insert([
      {
        id,
        nom: entry.nom.trim(),
        quartier: entry.quartier || 'Lomé',
        adresse: entry.adresse || '',
        phone: cleanPhone,
        titulaire: entry.titulaire || 'Titulaire Officine',
        numero_ordre: entry.numero_ordre || 'EN-ATTENTE',
        piece_url: entry.piece_url || null,
        photo_url: entry.photo_url || null,
        email_pro: cleanEmail || null,
        mot_de_passe: hashedPassword,
        lat: safeLat,
        lng: safeLng,
        status: 'pending',
        created_at: now,
        submitted_at: now,
      },
    ]);
  } catch {}

  try {
    await client.from('pre_inscriptions').insert([
      {
        id: generateUuid(),
        nom_pharmacie: entry.nom.trim(),
        telephone: cleanPhone,
        email: cleanEmail || null,
        quartier: entry.quartier || 'Lomé',
        adresse: entry.adresse || '',
        titulaire: entry.titulaire || 'Titulaire Officine',
        numero_ordre: entry.numero_ordre || null,
        montant: 25000,
        statut: 'formulaire_soumis',
        created_at: now,
        updated_at: now,
      },
    ]);
  } catch {}

  try {
    await registerUserInDB({
      email: cleanEmail || null,
      nom: entry.titulaire || entry.nom,
      role: 'pharma',
      telephone: cleanPhone,
      pharmacie_id: id,
    });
  } catch {}

  memoryPendingPharmacies = [
    newPending,
    ...memoryPendingPharmacies.filter((p) => p.id !== id),
  ];
  notifyChange();
  return newPending;
}

/**
 * VALIDER ET PUBLIER (Super Admin Dashboard) :
 * - Met à jour la ligne existante dans `public.pharmacies` :
 *   `is_pending = false`, `is_active = true`, `is_verified = true`,
 *   `subscription_status = 'AFFICHAGE_SIMPLE'` (gris en bas de liste jusqu'à abonnement normal).
 * - Si la demande venait uniquement de l'ancienne table `pharmacies_pending`, l'insère dans `public.pharmacies`.
 */
export async function approvePharmacySuperAdmin(id: string): Promise<boolean> {
  if (!isSuperAdminSessionActive()) {
    void recordAuditEvent({
      action: 'MASS_ASSIGNMENT_ATTEMPT',
      actor_role: 'USER',
      target_id: id,
      target_type: 'pharmacy_approve',
      new_value: { attempted_action: 'approvePharmacySuperAdmin' },
    });
    return false;
  }

  const now = new Date().toISOString();
  const memPending = memoryPendingPharmacies.find((p) => p.id === id);
  const found = memoryPharmacies.find((p) => p.id === id);

  // 1. Voie sécurisée serveur (RPC SECURITY DEFINER / service_role) : met à jour uniquement status + validated_at
  const apiRes = await approvePendingViaAdminApi(id, 'approved');
  if (apiRes.ok) {
    const serverRow = apiRes.pharmacy;
    const finalId = String(serverRow?.id || found?.id || id);
    const rowEmail = serverRow?.email_pro
      ? String(serverRow.email_pro).trim().toLowerCase()
      : memPending?.email_pro
      ? String(memPending.email_pro).trim().toLowerCase()
      : null;
    const rowPhone = String(
      serverRow?.phone || serverRow?.tel || memPending?.phone || found?.phone || found?.tel || ''
    ).trim();

    memoryPendingPharmacies = memoryPendingPharmacies.filter(
      (p) =>
        p.id !== id &&
        p.id !== finalId &&
        (!rowEmail || String(p.email_pro || '').trim().toLowerCase() !== rowEmail) &&
        (!rowPhone || String(p.phone || '').trim() !== rowPhone)
    );

    const existingIdx = memoryPharmacies.findIndex((p) => p.id === finalId);
    const mergedSubStatus = normalizeSubscriptionStatus(
      serverRow?.subscription_status || found?.subscription_status || 'AFFICHAGE_SIMPLE'
    );
    if (existingIdx >= 0) {
      memoryPharmacies[existingIdx] = {
        ...memoryPharmacies[existingIdx],
        ...(serverRow || {}),
        is_pending: false,
        is_active: true,
        is_verified: true,
        subscription_status: mergedSubStatus,
        updated_at: serverRow?.updated_at || now,
      };
    } else if (serverRow || memPending) {
      const src = serverRow || memPending;
      memoryPharmacies.unshift({
        id: finalId,
        nom: src.nom || 'Pharmacie',
        tel: rowPhone,
        phone: rowPhone,
        adresse: src.adresse || '',
        quartier: src.quartier || 'Lomé',
        lat: parseCoord(src.lat ?? src.latitude, 6.1319),
        lng: parseCoord(src.lng ?? src.longitude, 1.2228),
        titulaire: src.titulaire || 'Pharmacien Titulaire',
        numero_ordre: src.numero_ordre,
        horaires: src.horaires || '24h/24',
        piece_url: src.piece_url,
        photo_url: src.photo_url,
        email_pro: rowEmail || src.email_pro,
        plan: src.plan || 'register',
        subscription_status: mergedSubStatus,
        is_online: Boolean(src.is_garde ?? src.is_online),
        is_garde: Boolean(src.is_garde ?? src.is_online),
        is_active: true,
        is_verified: true,
        is_registered: true,
        is_pending: false,
        created_at: src.created_at || now,
        updated_at: now,
      });
    }

    notifyChange();
    return true;
  }

  if (apiRes.error) {
    console.warn('[EFA ADMIN] Validation API /api/admin/pharmacies:', apiRes.error);
    if (apiRes.status === 401 || apiRes.status === 400) {
      console.error('SUPABASE ERROR', apiRes.error);
      return false;
    }
  }

  try {
    const client = getSupabaseClient();
    if (client) {
      let existingPharmaRow: any = null;
      if (isValidUuid(id)) {
        const { data: byId } = await client
          .from('pharmacies')
          .select('*')
          .eq('id', id)
          .limit(1)
          .maybeSingle();
        if (byId?.id) {
          existingPharmaRow = byId;
        }
      }

      const { data: pendingRow } = isValidUuid(id)
        ? await client.from('pharmacies_pending').select('*').eq('id', id).maybeSingle()
        : { data: null };

      const preSource: any = existingPharmaRow || pendingRow || memPending || found;
      const preEmail = preSource?.email_pro
        ? String(preSource.email_pro).trim().toLowerCase()
        : null;
      const prePhone = String(preSource?.phone || preSource?.tel || '').trim();

      if (!existingPharmaRow && preEmail) {
        const { data: byEmail } = await client
          .from('pharmacies')
          .select('*')
          .ilike('email_pro', preEmail)
          .order('is_active', { ascending: false })
          .limit(1)
          .maybeSingle();
        if (byEmail?.id) {
          existingPharmaRow = byEmail;
        }
      }

      if (!existingPharmaRow && prePhone) {
        const { data: byPhone } = await client
          .from('pharmacies')
          .select('*')
          .or(`phone.eq.${prePhone},tel.eq.${prePhone}`)
          .order('is_active', { ascending: false })
          .limit(1)
          .maybeSingle();
        if (byPhone?.id) {
          existingPharmaRow = byPhone;
        }
      }

      const source: any = existingPharmaRow || pendingRow || memPending || found;
      const rowPhone = String(source?.phone || source?.tel || prePhone || '').trim();
      const targetUuid = existingPharmaRow?.id || (isValidUuid(id) ? id : generateUuid());

      const existingSubStatus = normalizeSubscriptionStatus(
        existingPharmaRow?.subscription_status || found?.subscription_status
      );
      const hasPaidPlanOnRow =
        isStarPlanName(existingPharmaRow?.plan) ||
        isPaidGreenPlanName(existingPharmaRow?.plan) ||
        Boolean(existingPharmaRow?.etoile_doree || existingPharmaRow?.is_premium);
      const finalSubStatus: SubscriptionStatus =
        existingSubStatus === 'ACTIVE' && hasPaidPlanOnRow
          ? 'ACTIVE'
          : isExplicitStarStatus(existingSubStatus) || isExplicitStandardStatus(existingSubStatus)
          ? existingSubStatus
          : 'AFFICHAGE_SIMPLE';

      const normalizedEmailPro = (source?.email_pro || preEmail)
        ? String(source?.email_pro || preEmail).trim().toLowerCase()
        : null;

      if (existingPharmaRow?.id) {
        // Voie VALIDATE_PHARMACY avec allowlist stricte (status + validated_at uniquement)
        const validateOk = await mutatePharmacyViaAdminApi(
          existingPharmaRow.id,
          { status: 'approved', validated_at: now },
          'VALIDATE_PHARMACY'
        );
        if (!validateOk) {
          console.error('SUPABASE ERROR', apiRes.error || 'Validation pharmacie refusée par RLS/Admin API.');
          return false;
        }
      } else {
        console.error(
          'SUPABASE ERROR',
          apiRes.error || "Pharmacie absente de public.pharmacies : exécutez la migration 20261214_fix_clients_chat_and_approve.sql."
        );
        return false;
      }

      const finalId = existingPharmaRow?.id || targetUuid;

      memoryPendingPharmacies = memoryPendingPharmacies.filter(
        (p) =>
          p.id !== id &&
          p.id !== finalId &&
          (!normalizedEmailPro ||
            String(p.email_pro || '').trim().toLowerCase() !== normalizedEmailPro) &&
          (!rowPhone || String(p.phone || '').trim() !== rowPhone)
      );

      const existingMemIdx = memoryPharmacies.findIndex((p) => p.id === finalId);
      if (existingMemIdx >= 0) {
        memoryPharmacies[existingMemIdx] = {
          ...memoryPharmacies[existingMemIdx],
          is_active: true,
          is_verified: true,
          is_registered: true,
          is_pending: false,
          subscription_status: finalSubStatus,
          updated_at: now,
        };
      } else if (source) {
        memoryPharmacies.unshift({
          id: finalId,
          nom: source.nom || 'Pharmacie',
          tel: rowPhone,
          phone: rowPhone,
          adresse: source.adresse || '',
          quartier: source.quartier || 'Lomé',
          lat: parseCoord(source.lat ?? source.latitude, 6.1319),
          lng: parseCoord(source.lng ?? source.longitude, 1.2228),
          titulaire: source.titulaire || 'Titulaire Officine',
          numero_ordre: source.numero_ordre,
          horaires: source.horaires || '24h/24',
          piece_url: source.piece_url,
          photo_url: source.photo_url,
          email_pro: normalizedEmailPro || source.email_pro,
          plan: source.plan || 'register',
          subscription_status: finalSubStatus,
          is_online: Boolean(source.is_garde ?? source.is_online),
          is_garde: Boolean(source.is_garde ?? source.is_online),
          is_active: true,
          is_verified: true,
          is_registered: true,
          is_pending: false,
          created_at: source.created_at || now,
          updated_at: now,
        });
      }

      notifyChange();
      return true;
    }
  } catch (err) {
    console.error('SUPABASE ERROR', err);
    return false;
  }

  memoryPendingPharmacies = memoryPendingPharmacies.filter((p) => p.id !== id);
  if (found) {
    found.is_active = true;
    found.is_verified = true;
    found.is_pending = false;
    found.subscription_status = normalizeSubscriptionStatus(found.subscription_status);
    found.updated_at = now;
  } else if (memPending) {
    memoryPharmacies.unshift({
      id: isValidUuid(id) ? id : generateUuid(),
      nom: memPending.nom,
      tel: memPending.phone,
      phone: memPending.phone,
      adresse: memPending.adresse,
      quartier: memPending.quartier,
      lat: memPending.lat,
      lng: memPending.lng,
      titulaire: memPending.titulaire,
      numero_ordre: memPending.numero_ordre,
      horaires: memPending.horaires || '24h/24',
      piece_url: memPending.piece_url,
      photo_url: memPending.photo_url,
      email_pro: memPending.email_pro,
      plan: 'register',
      subscription_status: 'AFFICHAGE_SIMPLE',
      is_online: Boolean(memPending.is_garde),
      is_garde: Boolean(memPending.is_garde),
      is_active: true,
      is_verified: true,
      is_pending: false,
      created_at: memPending.created_at || now,
      updated_at: now,
    });
  }

  notifyChange();
  return true;
}

/**
 * CRÉER UNE NOUVELLE PHARMACIE (Super Admin) :
 * - Fait toujours un INSERT avec un nouvel UUID unique (n'écrase jamais une pharmacie existante).
 * - Statut initial forcé à `subscription_status: 'AFFICHAGE_SIMPLE'`.
 */
export async function createPharmacySuperAdmin(input: {
  nom: string;
  phone: string;
  quartier?: string;
  adresse?: string;
  horaires?: string;
  email_pro?: string;
  mot_de_passe?: string;
  titulaire?: string;
  ifu?: string;
  numero_ordre?: string;
  piece_url?: string;
  photo_url?: string;
  is_garde?: boolean;
  lat?: number;
  lng?: number;
}): Promise<Pharmacie> {
  const now = new Date().toISOString();
  const newId = generateUuid();
  const cleanPhone = String(input.phone || '').trim();
  const cleanEmail = input.email_pro?.trim().toLowerCase() || undefined;
  const hashedPass = input.mot_de_passe?.trim()
    ? await hashPasswordClient(input.mot_de_passe.trim())
    : undefined;
  const gardeFlag = Boolean(input.is_garde);
  const newPharma: Pharmacie = {
    id: newId,
    nom: input.nom.trim(),
    tel: cleanPhone,
    phone: cleanPhone,
    quartier: (input.quartier || 'Lomé').trim(),
    adresse: (input.adresse || '').trim(),
    horaires: (input.horaires || '24h/24').trim(),
    email_pro: cleanEmail,
    titulaire: input.titulaire?.trim() || 'Titulaire Officine',
    numero_ordre: input.numero_ordre?.trim().toUpperCase() || undefined,
    piece_url: input.piece_url || undefined,
    photo_url: input.photo_url || undefined,
    lat: Number.isFinite(input.lat) ? Number(input.lat) : 6.1319,
    lng: Number.isFinite(input.lng) ? Number(input.lng) : 1.2228,
    plan: 'register',
    subscription_status: 'AFFICHAGE_SIMPLE',
    is_registered: true,
    is_online: gardeFlag,
    is_garde: gardeFlag,
    is_active: true,
    is_verified: true,
    is_pending: false,
    prix: 25000,
    created_at: now,
    updated_at: now,
  };

  const payload: Record<string, any> = {
    id: newId,
    nom: newPharma.nom,
    phone: cleanPhone,
    tel: cleanPhone,
    adresse: newPharma.adresse,
    quartier: newPharma.quartier,
    horaires: newPharma.horaires,
    lat: newPharma.lat,
    lng: newPharma.lng,
    email_pro: cleanEmail || null,
    mot_de_passe: hashedPass || null,
    titulaire: newPharma.titulaire,
    numero_ordre: newPharma.numero_ordre || null,
    ifu: input.ifu?.trim() || null,
    piece_url: newPharma.piece_url || null,
    photo_url: newPharma.photo_url || null,
    plan: 'register',
    subscription_status: 'AFFICHAGE_SIMPLE',
    is_registered: true,
    is_active: true,
    is_verified: true,
    is_garde: gardeFlag,
    is_online: gardeFlag,
    created_at: now,
    updated_at: now,
  };

  const DB_UNREACHABLE_MSG =
    'Impossible de joindre la base de données, vérifie ta connexion ou les variables Vercel';

  try {
    const sb = getSupabaseClient();
    if (!sb) {
      const configErr = new Error(DB_UNREACHABLE_MSG);
      console.error('SUPABASE ERROR', configErr);
      throw configErr;
    }

    const PROTECTED_AUTH_COLS = new Set(['id', 'nom', 'email_pro', 'mot_de_passe']);
    let attemptPayload: Record<string, any> = { ...payload };
    let insertedRow: any = null;
    let insertErr: any = null;

    for (let attempt = 0; attempt < 25; attempt++) {
      const res = await sb
        .from('pharmacies')
        .insert([attemptPayload])
        .select('*')
        .maybeSingle();

      if (!res.error) {
        insertedRow = res.data;
        insertErr = null;
        break;
      }

      insertErr = res.error;
      console.error('SUPABASE ERROR', res.error);

      if (isNetworkFetchError(res.error)) {
        throw new Error(DB_UNREACHABLE_MSG);
      }

      const msg = String(res.error.message || '');
      const colMatch =
        msg.match(/Could not find the '([^']+)' column/i) ||
        msg.match(/column "([^"]+)" of relation/i);

      if (colMatch?.[1]) {
        const missingCol = colMatch[1];
        const requiresAuthCol =
          (missingCol === 'email_pro' && Boolean(cleanEmail)) ||
          (missingCol === 'mot_de_passe' && Boolean(hashedPass));

        if (
          requiresAuthCol ||
          (PROTECTED_AUTH_COLS.has(missingCol) && (missingCol === 'id' || missingCol === 'nom'))
        ) {
          throw new Error(
            `Colonne "${missingCol}" absente dans public.pharmacies (${msg}). Exécutez la migration SQL 20261213_pharmacies_complete_columns.sql.`
          );
        }

        if (Object.prototype.hasOwnProperty.call(attemptPayload, missingCol)) {
          delete attemptPayload[missingCol];
          continue;
        }
      }

      // Gestion NOT NULL éventuelle (code 23502)
      const notNullMatch = msg.match(/null value in column "([^"]+)"/i);
      if (notNullMatch?.[1]) {
        const nnCol = notNullMatch[1];
        if (nnCol === 'tel' || nnCol === 'phone') {
          attemptPayload[nnCol] = cleanPhone;
          continue;
        }
        if (nnCol === 'adresse' || nnCol === 'quartier') {
          attemptPayload[nnCol] = nnCol === 'quartier' ? newPharma.quartier || 'Lomé' : newPharma.adresse || 'Lomé';
          continue;
        }
        if (nnCol === 'horaires') {
          attemptPayload[nnCol] = newPharma.horaires || '24h/24';
          continue;
        }
      }

      break;
    }

    if (insertErr) {
      if (isNetworkFetchError(insertErr)) {
        throw new Error(DB_UNREACHABLE_MSG);
      }
      throw new Error(
        insertErr.message ||
          insertErr.details ||
          'Erreur lors de la création dans Supabase.'
      );
    }

    if (insertedRow) {
      const normalized = normalizePharmacyRow(insertedRow);
      memoryPharmacies = sortPharmaciesPriority([
        normalized,
        ...memoryPharmacies.filter((p) => p.id !== normalized.id),
      ]);
      if (cleanEmail) {
        await registerUserInDB({
          email: cleanEmail,
          nom: newPharma.titulaire || newPharma.nom,
          role: 'pharma',
          telephone: cleanPhone,
          pharmacie_id: normalized.id,
        });
      }
      notifyChange();
      return normalized;
    }

    if (cleanEmail) {
      await registerUserInDB({
        email: cleanEmail,
        nom: newPharma.titulaire || newPharma.nom,
        role: 'pharma',
        telephone: cleanPhone,
        pharmacie_id: newId,
      });
    }
  } catch (err: any) {
    console.error('SUPABASE ERROR', err);
    if (isNetworkFetchError(err)) {
      throw new Error(DB_UNREACHABLE_MSG);
    }
    throw err;
  }

  memoryPharmacies = sortPharmaciesPriority([newPharma, ...memoryPharmacies]);
  notifyChange();
  return newPharma;
}

/**
 * CONTRÔLE MANUEL SUPER ADMIN : Bascule une pharmacie entre `AFFICHAGE_SIMPLE` et `ACTIVE`.
 */
export async function setPharmacySubscriptionStatusSuperAdmin(
  pharmacyId: string,
  status: 'ACTIVE' | 'AFFICHAGE_SIMPLE'
): Promise<Pharmacie | null> {
  if (!isSuperAdminSessionActive()) {
    void recordAuditEvent({
      action: 'MASS_ASSIGNMENT_ATTEMPT',
      actor_role: 'USER',
      target_id: pharmacyId,
      target_type: 'pharmacy_subscription',
      new_value: { attempted_subscription_status: status },
    });
    return null;
  }

  const now = new Date().toISOString();
  const idx = memoryPharmacies.findIndex((p) => p.id === pharmacyId);
  const oldStatus = idx >= 0 ? memoryPharmacies[idx].subscription_status : undefined;
  const nextEndAt =
    status === 'ACTIVE'
      ? memoryPharmacies[idx]?.subscription_end_at ||
        new Date(Date.now() + 365 * 86400000).toISOString()
      : undefined;

  if (idx >= 0) {
    memoryPharmacies[idx] = {
      ...memoryPharmacies[idx],
      subscription_status: status,
      is_active: true,
      ...(status === 'ACTIVE'
        ? {
            subscription_start_at:
              memoryPharmacies[idx].subscription_start_at || now,
            subscription_end_at: nextEndAt,
          }
        : {}),
      updated_at: now,
    };
  }

  const payload: Record<string, any> = {
    subscription_status: status,
    is_active: true,
    updated_at: now,
  };
  if (status === 'ACTIVE' && nextEndAt) {
    payload.subscription_end_at = nextEndAt;
  }

  const apiRes = await mutatePharmacyViaAdminApiDetailed(pharmacyId, payload, 'CHANGE_PLAN');
  if (!apiRes.ok) {
    let sbErr: any = null;
    const sb = getSupabaseClient();
    if (sb && isValidUuid(pharmacyId)) {
      const { error } = await sb
        .from('pharmacies')
        .update(payload)
        .eq('id', pharmacyId);
      sbErr = error;
    }
    const detailMsg = formatSupabaseErrorDetails(sbErr || apiRes);
    console.error('[EFA] setPharmacySubscriptionStatusSuperAdmin failed:', {
      pharmacyId,
      status,
      apiRes,
      sbErr,
    });
    throw new Error(detailMsg);
  }

  if (apiRes.pharmacy) {
    syncPharmacyMemory(apiRes.pharmacy);
  } else {
    notifyChange();
  }
  return idx >= 0 ? memoryPharmacies[idx] : apiRes.pharmacy || null;
}

export async function rejectPharmacySuperAdmin(id: string): Promise<boolean> {
  if (!isSuperAdminSessionActive()) {
    void recordAuditEvent({
      action: 'MASS_ASSIGNMENT_ATTEMPT',
      actor_role: 'USER',
      target_id: id,
      target_type: 'pharmacy_reject',
      new_value: { attempted_action: 'rejectPharmacySuperAdmin' },
    });
    return false;
  }

  const memPending = memoryPendingPharmacies.find((p) => p.id === id);
  const apiRes = await rejectPendingViaAdminApi(id);
  if (apiRes.ok) {
    memoryPendingPharmacies = memoryPendingPharmacies.filter((p) => p.id !== id);
    memoryPharmacies = memoryPharmacies.filter(
      (p) => !(p.id === id && (p.is_pending || p.is_active === false))
    );
    notifyChange();
    return true;
  }

  const now = new Date().toISOString();
  memoryPendingPharmacies = memoryPendingPharmacies.filter((p) => p.id !== id);
  memoryPharmacies = memoryPharmacies.filter(
    (p) => !(p.id === id && (p.is_pending || p.is_active === false))
  );

  try {
    const client = getSupabaseClient();
    if (client) {
      if (isValidUuid(id)) {
        const { error: delPharmaErr } = await client
          .from('pharmacies')
          .delete()
          .eq('id', id)
          .eq('is_active', false);
        if (delPharmaErr) {
          console.warn(
            '[EFA] rejectPharmacySuperAdmin pharmacies:',
            delPharmaErr.message
          );
        }
      }
      if (isValidUuid(id)) {
        const delPendRes = await client
          .from('pharmacies_pending')
          .delete()
          .eq('id', id);
        if (delPendRes.error) {
          const { error: pendErr } = await client
            .from('pharmacies_pending')
            .update({ status: 'rejected' })
            .eq('id', id);
          if (pendErr) {
            console.warn('[EFA] rejectPharmacySuperAdmin pending:', pendErr.message);
          }
        }
        await client
          .from('pre_inscriptions')
          .update({ statut: 'rejected', updated_at: now })
          .eq('id', id);
      }
      if (memPending?.email_pro) {
        await client
          .from('pharmacies_pending')
          .delete()
          .eq('email_pro', memPending.email_pro.trim().toLowerCase());
      }
    }
    void recordAuditEvent({
      action: 'REJECT_PHARMACY',
      target_id: id,
      target_type: 'pharmacy',
      old_value: memPending ? { nom: memPending.nom, status: 'pending' } : { status: 'pending' },
      new_value: { status: 'rejected' },
    });
  } catch (err) {
    console.warn('[EFA] rejectPharmacySuperAdmin warning:', err);
  }

  notifyChange();
  return true;
}

export function updatePharmacyStatus(
  pharmacieId: string,
  isOnline: boolean
): Pharmacie | null {
  const idx = memoryPharmacies.findIndex((p) => p.id === pharmacieId);
  if (idx === -1) return null;
  memoryPharmacies[idx] = {
    ...memoryPharmacies[idx],
    is_garde: isOnline,
    is_online: isOnline,
  };

  try {
    const sb = getSupabaseClient();
    if (sb && isValidUuid(pharmacieId)) {
      sb.from('pharmacies')
        .update({
          is_garde: isOnline,
          updated_at: new Date().toISOString(),
        })
        .eq('id', pharmacieId)
        .then(
          () => {},
          () => {}
        );
    }
  } catch {}

  notifyChange();
  return memoryPharmacies[idx];
}

/**
 * Mise à jour strictement encadrée du profil d'une pharmacie par son titulaire :
 * n'accepte QUE `PHARMACY_SELF_UPDATE_FIELDS` (`nom`, `tel`, `phone`, `adresse`,
 * `quartier`, `horaires`, `description`, `photo_url`).
 * Toute tentative d'injection (`subscription_status`, `is_admin`, `is_star`, etc.)
 * est bloquée et journalisée dans `audit_logs` en `MASS_ASSIGNMENT_ATTEMPT`.
 */
export async function updatePharmacySelf(
  pharmacieId: string,
  rawUpdates: Record<string, any>
): Promise<{ ok: boolean; pharmacy?: Pharmacie | null; error?: string }> {
  const check = validateAllowlistedFields<Pharmacie>(
    rawUpdates,
    PHARMACY_SELF_UPDATE_FIELDS
  );

  if (!check.ok) {
    const idx = memoryPharmacies.findIndex((p) => p.id === pharmacieId);
    const current = idx >= 0 ? memoryPharmacies[idx] : undefined;
    void recordAuditEvent({
      action: 'MASS_ASSIGNMENT_ATTEMPT',
      actor_id: pharmacieId,
      actor_role: 'PHARMACIEN',
      actor_email: current?.email_pro || null,
      target_id: pharmacieId,
      target_type: 'pharmacy_self_update',
      old_value: current ? { subscription_status: current.subscription_status, plan: current.plan } : null,
      new_value: { rejected_keys: check.rejectedKeys },
    });
    return {
      ok: false,
      error: `Champs interdits détectés (${check.rejectedKeys.join(', ')}). Modification bloquée.`,
    };
  }

  const idx = memoryPharmacies.findIndex((p) => p.id === pharmacieId);
  const sanitized = { ...check.sanitized, updated_at: new Date().toISOString() };
  if (idx >= 0) {
    memoryPharmacies[idx] = { ...memoryPharmacies[idx], ...sanitized };
  }

  try {
    const sb = getSupabaseClient();
    if (sb && isValidUuid(pharmacieId) && Object.keys(check.sanitized).length > 0) {
      const { error } = await sb
        .from('pharmacies')
        .update(sanitized)
        .eq('id', pharmacieId);
      if (error) {
        return { ok: false, error: error.message };
      }
    }
  } catch (err: any) {
    return { ok: false, error: err?.message || 'Erreur mise à jour profil pharmacie' };
  }

  notifyChange();
  return { ok: true, pharmacy: idx >= 0 ? memoryPharmacies[idx] : null };
}

export function updatePharmacyPlan(
  pharmacieId: string,
  plan: PlanType
): Pharmacie | null {
  if (!isSuperAdminSessionActive()) {
    void recordAuditEvent({
      action: 'MASS_ASSIGNMENT_ATTEMPT',
      actor_id: pharmacieId,
      actor_role: 'PHARMACIEN',
      target_id: pharmacieId,
      target_type: 'pharmacy_plan_change',
      new_value: { attempted_plan: plan },
    });
    throw new Error("Modification directe du plan interdite : réservée au Super Admin.");
  }

  const idx = memoryPharmacies.findIndex((p) => p.id === pharmacieId);
  if (idx === -1) return null;
  const oldPlan = memoryPharmacies[idx].plan;
  memoryPharmacies[idx] = { ...memoryPharmacies[idx], plan };

  void mutatePharmacyViaAdminApi(pharmacieId, { plan, updated_at: new Date().toISOString() }, 'CHANGE_PLAN').then((rpcOk) => {
    if (!rpcOk) {
      try {
        const sb = getSupabaseClient();
        if (sb) {
          sb.from('pharmacies')
            .update({
              plan,
              updated_at: new Date().toISOString(),
            })
            .eq('id', pharmacieId)
            .then(
              () => {},
              () => {}
            );
        }
      } catch {}
      void recordAuditEvent({
        action: 'CHANGE_PLAN',
        target_id: pharmacieId,
        target_type: 'pharmacy',
        old_value: { plan: oldPlan },
        new_value: { plan },
      });
    }
  });

  notifyChange();
  return memoryPharmacies[idx];
}

export function syncPharmacyMemory(pharma: Pharmacie): Pharmacie {
  const { mot_de_passe: _omit, ...safePharma } = pharma as any;
  const cleanPharma = normalizePharmacyRow(safePharma);
  const idx = memoryPharmacies.findIndex((p) => p.id === cleanPharma.id);
  if (idx >= 0) {
    memoryPharmacies[idx] = { ...memoryPharmacies[idx], ...cleanPharma };
  } else {
    memoryPharmacies.unshift(cleanPharma);
  }
  notifyChange();
  return cleanPharma;
}

export function updatePharmacySuperAdmin(
  pharmacieId: string,
  updates: Partial<Pharmacie>
): Pharmacie | null {
  if (!isSuperAdminSessionActive()) {
    void recordAuditEvent({
      action: 'MASS_ASSIGNMENT_ATTEMPT',
      actor_role: 'USER',
      target_id: pharmacieId,
      target_type: 'pharmacy_admin_update',
      new_value: { rejected_keys: Object.keys(updates || {}) },
    });
    return null;
  }

  const idx = memoryPharmacies.findIndex((p) => p.id === pharmacieId);
  if (idx === -1) return null;
  const previous = memoryPharmacies[idx];
  const sanitizedUpdates: Partial<Pharmacie> = { ...updates };
  for (const textKey of ['nom', 'adresse', 'quartier', 'horaires', 'titulaire', 'description'] as const) {
    if (typeof (sanitizedUpdates as any)[textKey] === 'string') {
      (sanitizedUpdates as any)[textKey] = sanitizePlainText((sanitizedUpdates as any)[textKey]);
    }
  }
  memoryPharmacies[idx] = { ...previous, ...sanitizedUpdates };

  const isPlanChange =
    'plan' in sanitizedUpdates ||
    'subscription_status' in sanitizedUpdates ||
    'subscription_plan' in sanitizedUpdates ||
    'subscription_end_at' in sanitizedUpdates;
  const auditAction = isPlanChange ? 'CHANGE_PLAN' : 'UPDATE_PHARMACY';

  const dbPatch: Record<string, any> = {
    ...sanitizedUpdates,
    updated_at: new Date().toISOString(),
  };
  if (dbPatch.badge === undefined && 'badge' in sanitizedUpdates) {
    dbPatch.badge = null;
  }
  if (dbPatch.subscription_end_at === undefined && 'subscription_end_at' in sanitizedUpdates) {
    dbPatch.subscription_end_at = null;
  }

  void mutatePharmacyViaAdminApi(pharmacieId, dbPatch, auditAction).then((rpcOk) => {
    if (!rpcOk) {
      try {
        const sb = getSupabaseClient();
        if (sb) {
          sb.from('pharmacies')
            .update(dbPatch)
            .eq('id', pharmacieId)
            .then(
              () => {},
              () => {}
            );
        }
      } catch {}
      void recordAuditEvent({
        action: auditAction,
        target_id: pharmacieId,
        target_type: 'pharmacy',
        old_value: {
          plan: previous.plan,
          subscription_status: previous.subscription_status,
          is_active: previous.is_active,
        },
        new_value: dbPatch,
      });
    }
  });

  notifyChange();
  return memoryPharmacies[idx];
}

export interface SubscriptionActivationOptions {
  planType: 'basic_90k' | 'premium_140k' | 'premium_15k';
  durationDays?: number;
}

export async function activateSubscriptionInDB(
  pharmacyId: string,
  options: SubscriptionActivationOptions
): Promise<Pharmacie | null> {
  if (!isSuperAdminSessionActive()) {
    void recordAuditEvent({
      action: 'MASS_ASSIGNMENT_ATTEMPT',
      actor_role: 'USER',
      target_id: pharmacyId,
      target_type: 'activate_subscription',
      new_value: { attempted_plan_type: options?.planType },
    });
    throw new Error('Session Super Admin expirée ou invalide. Veuillez vous reconnecter.');
  }

  const prevPharma = memoryPharmacies.find((p) => p.id === pharmacyId);
  const { planType } = options;
  const now = new Date();
  const nowIso = now.toISOString();
  const isPremium = planType === 'premium_140k' || planType === 'premium_15k';
  const durationDays =
    options.durationDays || (planType === 'premium_15k' ? 30 : 365);
  const end = new Date(now.getTime() + durationDays * 86400000);
  const endIso = end.toISOString();

  const abnPlanName =
    planType === 'premium_140k'
      ? 'star_annuel'
      : planType === 'premium_15k'
      ? 'star_mensuel'
      : 'annuel_officine';

  const exactPlanValue: PlanType =
    planType === 'premium_140k'
      ? 'populaire_annuel'
      : planType === 'premium_15k'
      ? 'populaire_mensuel'
      : 'annual';

  const exactPrix =
    planType === 'premium_140k'
      ? 140000
      : planType === 'premium_15k'
      ? 15000
      : 90000;

  const updates: Partial<Pharmacie> = {
    subscription_plan: isPremium ? 'premium' : 'basic',
    subscription_status: 'ACTIVE',
    subscription_start_at: nowIso,
    subscription_end_at: endIso,
    subscription_end: endIso,
    subscription_days_left: durationDays,
    is_active: true,
    is_verified: true,
    is_pending: false,
    is_premium: isPremium,
    etoile_doree: isPremium,
    position: isPremium ? 0 : 1,
    is_always_visible: isPremium,
    badge: isPremium ? 'POPULAIRE' : undefined,
    plan: exactPlanValue,
    prix: exactPrix,
    updated_at: nowIso,
  };

  // 1. Appel sécurisé via /api/admin/pharmacies (mode atomique activate_subscription)
  const apiRes = await activateSubscriptionViaAdminApi(
    pharmacyId,
    planType,
    options.durationDays
  );

  if (!apiRes.ok) {
    console.error('[EFA GARDE] Échec activation abonnement via API Super Admin:', {
      pharmacyId,
      planType,
      ...apiRes,
    });

    // Tentative secondaire via mode mutate générique uniquement si l'endpoint activate_subscription n'était pas encore déployé
    const updatePayload: Record<string, any> = {
      ...updates,
      badge: isPremium ? 'POPULAIRE' : null,
    };
    Object.keys(updatePayload).forEach((k) => {
      if (updatePayload[k] === undefined) {
        delete updatePayload[k];
      }
    });

    const mutateFallback = await mutatePharmacyViaAdminApiDetailed(
      pharmacyId,
      updatePayload,
      'CHANGE_PLAN'
    );

    if (!mutateFallback.ok) {
      // Journaliser l'erreur exacte complète (message + code + details + hint) et la propager à l'UI
      const detailedError = formatSupabaseErrorDetails({
        error: apiRes.error || mutateFallback.error,
        code: apiRes.code || mutateFallback.code,
        details: apiRes.details || mutateFallback.details,
        hint: apiRes.hint || mutateFallback.hint,
      });
      console.error('[EFA GARDE] Échec définitif activation abonnement:', {
        pharmacyId,
        planType,
        apiRes,
        mutateFallback,
      });
      throw new Error(detailedError);
    }

    if (mutateFallback.pharmacy) {
      syncPharmacyMemory(mutateFallback.pharmacy);
    }
  } else if (apiRes.pharmacy) {
    syncPharmacyMemory(apiRes.pharmacy);
  }

  const currentPharma = memoryPharmacies.find((p) => p.id === pharmacyId) || prevPharma;
  const pharmaNom = currentPharma?.nom || 'Pharmacie';

  memoryDemandesAbonnement = memoryDemandesAbonnement.filter(
    (d) => d.pharmacie_id !== pharmacyId && d.pharmacy_id !== pharmacyId
  );
  memoryDemandesAbonnement.unshift({
    id: generateUuid(),
    nom_pharmacie: pharmaNom,
    telephone: currentPharma?.tel || currentPharma?.phone || '',
    email: currentPharma?.email_pro,
    montant: exactPrix,
    plan: abnPlanName,
    statut: 'paye_valide',
    created_at: nowIso,
    validated_at: nowIso,
    expire_le: endIso,
    pharmacy_id: pharmacyId,
    pharmacie_id: pharmacyId,
  });

  let updated: Pharmacie | null = null;
  const idx = memoryPharmacies.findIndex((p) => p.id === pharmacyId);
  if (idx >= 0) {
    memoryPharmacies[idx] = { ...memoryPharmacies[idx], ...updates };
    updated = memoryPharmacies[idx];
  } else if (apiRes.pharmacy) {
    updated = syncPharmacyMemory(apiRes.pharmacy);
  } else {
    updated = await fetchPharmacyById(pharmacyId);
    if (updated) {
      updated = { ...updated, ...updates };
      syncPharmacyMemory(updated);
    }
  }
  await fetchDemandesAbonnement().catch(() => {});
  notifyChange();
  return updated;
}

export async function fetchPharmacyById(id: string): Promise<Pharmacie | null> {
  try {
    const client = getSupabaseClient();
    if (client && isValidUuid(id)) {
      const { data, error } = await client
        .from('pharmacies')
        .select('*')
        .eq('id', id)
        .maybeSingle();
      if (!error && data) {
        const normalized = normalizePharmacyRow(data);
        syncPharmacyMemory(normalized);
        return normalized;
      }
    }
  } catch (err) {
    console.warn('[EFA GARDE] fetchPharmacyById fallback:', err);
  }
  return memoryPharmacies.find((p) => p.id === id) || null;
}

export async function fetchPharmacyByEmail(email: string): Promise<Pharmacie | null> {
  const cleanEmail = (email || '').trim().toLowerCase();
  if (!cleanEmail) return null;
  try {
    const client = getSupabaseClient();
    if (client) {
      const { data, error } = await client
        .from('pharmacies')
        .select('*')
        .ilike('email_pro', cleanEmail)
        .order('is_active', { ascending: false })
        .order('created_at', { ascending: false })
        .limit(1)
        .maybeSingle();
      if (!error && data) {
        const normalized = normalizePharmacyRow(data);
        syncPharmacyMemory(normalized);
        return normalized;
      }
    }
  } catch (err) {
    console.warn('[EFA GARDE] fetchPharmacyByEmail fallback:', err);
  }
  return (
    memoryPharmacies.find(
      (p) => (p.email_pro || '').trim().toLowerCase() === cleanEmail
    ) || null
  );
}

export async function approvePendingPharmacy(
  pendingId: string
): Promise<Pharmacie | null> {
  await approvePharmacySuperAdmin(pendingId);
  return memoryPharmacies.find((p) => p.id === pendingId) || null;
}

export async function rejectPendingPharmacy(pendingId: string): Promise<boolean> {
  return rejectPharmacySuperAdmin(pendingId);
}

export async function registerNewPharmacy(data: {
  nom: string;
  adresse: string;
  lat: number;
  lng: number;
  tel: string;
  is_online: boolean;
  horaires?: string;
  quartier?: string;
  titulaire?: string;
}): Promise<Pharmacie> {
  const pending = await addPendingPharmacy({
    nom: data.nom,
    adresse: data.adresse,
    quartier: data.quartier || 'Lomé',
    phone: data.tel,
    titulaire: data.titulaire || 'Titulaire Officine',
    lat: data.lat,
    lng: data.lng,
  });
  const found = memoryPharmacies.find((p) => p.id === pending.id);
  return (
    found || {
      id: pending.id,
      nom: data.nom,
      adresse: data.adresse,
      lat: data.lat,
      lng: data.lng,
      tel: data.tel,
      phone: data.tel,
      plan: 'free',
      is_online: data.is_online,
      is_garde: data.is_online,
      is_pending: true,
      is_active: false,
      is_verified: false,
    }
  );
}

/* =========================================================
   CLIENTS : TABLE `public.clients`
   - Inscription client -> INSERT INTO public.clients (nom, numero)
   - Super Admin Clients Inscrits -> SELECT COUNT(*) FROM public.clients en Realtime
   - Session locale autorisée : nom, numero, client_id
   ========================================================= */

export function loadClients(): Client[] {
  return memoryClients;
}

export function saveClients(clients: Client[]): void {
  memoryClients = clients;
  notifyChange();
}

export async function fetchClients(): Promise<Client[]> {
  try {
    const sb = getSupabaseClient();
    if (sb) {
      const { data, error } = await sb
        .from('clients')
        .select('*')
        .order('created_at', { ascending: false });

      if (!error && Array.isArray(data)) {
        const mapped: Client[] = data.map((row: any) => ({
          id: String(row.id),
          nom: (row.nom || '').trim(),
          telephone: (row.telephone || row.numero_whatsapp || row.numero || '').trim(),
          numero: (row.numero || row.telephone || row.numero_whatsapp || '').trim(),
          numero_whatsapp: (row.numero_whatsapp || row.telephone || row.numero || '').trim(),
          email: row.email ? String(row.email).trim() : undefined,
          date_inscription: row.date_inscription || row.created_at || new Date().toISOString(),
          created_at: row.created_at || row.date_inscription,
        }));
        memoryClients = mapped;
        memoryClientsCount = mapped.length;
        notifyChange();
        return mapped;
      }
      if (error) {
        console.warn('[EFA GARDE] fetchClients error:', error.message);
      }
    }
  } catch (err) {
    console.warn('[EFA GARDE] fetchClients warning:', err);
  }
  return memoryClients;
}

export function getClientDisplayName(clientId: string): string {
  if (!clientId) return '';
  if (isSuperAdminId(clientId)) return 'Support EFA GARDE';
  const normalizedTarget = clientId.replace(/^client-/, '').trim();
  const matched = memoryClients.find(
    (c) =>
      c.id === clientId ||
      c.id === normalizedTarget ||
      c.telephone === normalizedTarget ||
      c.numero_whatsapp === normalizedTarget ||
      c.numero === normalizedTarget
  );

  if (matched) {
    if (matched.nom && matched.nom.trim()) {
      return matched.nom.trim();
    }
    const tel =
      matched.telephone?.trim() ||
      matched.numero_whatsapp?.trim() ||
      matched.numero?.trim();
    if (tel) return tel;
  }

  if (typeof window !== 'undefined') {
    const localId =
      localStorage.getItem('client_id') || localStorage.getItem('efa_client_id');
    if (localId && (localId === clientId || localId === normalizedTarget)) {
      const localNom = localStorage.getItem('efa_client_nom')?.trim();
      if (localNom) return localNom;
      const localTel = localStorage.getItem('efa_client_whatsapp')?.trim();
      if (localTel) return localTel;
    }
  }

  return clientId;
}

export function normalizeClientName(raw: string): string {
  return (raw || '')
    .trim()
    .replace(/\s+/g, ' ')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();
}

export interface NormalizedPhoneResult {
  canonical: string;
  local: string;
  compareKey: string;
  variants: string[];
  isValid: boolean;
}

export function normalizeClientPhone(raw: string): NormalizedPhoneResult {
  const trimmed = (raw || '').trim();
  const digits = trimmed.replace(/\D/g, '');
  if (!digits) {
    return { canonical: '', local: '', compareKey: '', variants: [], isValid: false };
  }

  let local = digits;
  let isTogo = false;

  if (digits.startsWith('00228') && digits.length >= 13) {
    local = digits.slice(5);
    isTogo = local.length === 8;
  } else if (digits.startsWith('228') && digits.length >= 11) {
    local = digits.slice(3);
    isTogo = local.length === 8;
  } else if (digits.length === 8) {
    local = digits;
    isTogo = true;
  }

  if (isTogo) {
    const canonical = `+228${local}`;
    const compareKey = `228${local}`;
    const variants = Array.from(
      new Set([local, `228${local}`, `+228${local}`, `00228${local}`])
    );
    return { canonical, local, compareKey, variants, isValid: true };
  }

  const strippedIntl = digits.startsWith('00') ? digits.slice(2) : digits;
  const canonical = trimmed.startsWith('+') || digits.startsWith('00')
    ? `+${strippedIntl}`
    : strippedIntl;
  const compareKey = strippedIntl;
  const variants = Array.from(
    new Set([trimmed.replace(/\s+/g, ''), digits, `+${strippedIntl}`, strippedIntl])
  ).filter(Boolean);

  return {
    canonical,
    local: strippedIntl,
    compareKey,
    variants,
    isValid: strippedIntl.length >= 8,
  };
}

function mapRowToClient(row: any): Client {
  const rawPhone = String(
    row?.telephone || row?.numero_whatsapp || row?.numero || ''
  ).trim();
  const norm = normalizeClientPhone(rawPhone);
  const displayPhone = norm.isValid ? norm.canonical : rawPhone;
  return {
    id: String(row.id),
    nom: String(row.nom || '').trim(),
    telephone: displayPhone,
    numero: displayPhone,
    numero_whatsapp: displayPhone,
    email: row.email ? String(row.email).trim() : undefined,
    date_inscription:
      row.date_inscription || row.created_at || new Date().toISOString(),
    created_at: row.created_at || row.date_inscription,
  };
}

function resolveClientSessionUuid(rawId: string): string {
  return isValidUuid(rawId)
    ? rawId.trim()
    : ensureUuid(rawId, `client::${rawId}`);
}

function persistClientSessionLocally(
  client: Client,
  isNewClient = false
): void {
  const sessionUuid = resolveClientSessionUuid(client.id);
  authenticatedClientUuid = sessionUuid;

  if (typeof window !== 'undefined') {
    const phoneToStore =
      client.telephone || client.numero_whatsapp || client.numero || '';
    localStorage.setItem('client_id', sessionUuid);
    localStorage.setItem('efa_client_id', sessionUuid);
    localStorage.setItem('efa_client_nom', client.nom);
    localStorage.setItem('efa_client_whatsapp', phoneToStore);
    if (client.email) {
      localStorage.setItem('efa_client_email', client.email);
    } else {
      localStorage.removeItem('efa_client_email');
    }
    localStorage.setItem('role', 'client');
    localStorage.setItem('efa_garde_role', 'client');
    localStorage.removeItem('pharma_id');
    localStorage.removeItem('efa_active_pharma_id');
    localStorage.removeItem('is_super_admin');
    localStorage.removeItem('super_admin_token');
  }

  const targetKey = normalizeClientPhone(
    client.telephone || client.numero_whatsapp || client.numero || ''
  ).compareKey;

  memoryClients = memoryClients.filter((c) => {
    if (c.id === client.id || resolveClientSessionUuid(c.id) === sessionUuid) {
      return false;
    }
    if (targetKey) {
      const cKey = normalizeClientPhone(
        c.telephone || c.numero_whatsapp || c.numero || ''
      ).compareKey;
      if (cKey && cKey === targetKey) return false;
    }
    return true;
  });
  memoryClients.unshift(client);
  if (isNewClient) {
    memoryClientsCount += 1;
  }
  notifyChange();
}

async function fetchAllClientsForLookup(): Promise<{
  rows: Client[];
  fromSupabase: boolean;
}> {
  try {
    const sb = getSupabaseClient();
    if (sb) {
      const { data, error } = await sb
        .from('clients')
        .select('*')
        .order('created_at', { ascending: true });

      if (!error && Array.isArray(data)) {
        const mapped = data.map(mapRowToClient);
        memoryClients = [...mapped].reverse();
        memoryClientsCount = mapped.length;
        return { rows: mapped, fromSupabase: true };
      }
      if (error) {
        console.warn('[EFA GARDE] lookup clients error:', error.message);
      }
    }
  } catch (err) {
    console.warn('[EFA GARDE] lookup clients warning:', err);
  }
  return { rows: memoryClients, fromSupabase: false };
}

export async function findClientByPhoneInDB(
  rawPhone: string
): Promise<{ client: Client | null; fromSupabase: boolean }> {
  const target = normalizeClientPhone(rawPhone);
  if (!target.isValid) return { client: null, fromSupabase: false };

  const { rows, fromSupabase } = await fetchAllClientsForLookup();
  const matched =
    rows.find((c) => {
      const cKey = normalizeClientPhone(
        c.telephone || c.numero_whatsapp || c.numero || ''
      ).compareKey;
      return Boolean(cKey && cKey === target.compareKey);
    }) || null;

  return { client: matched, fromSupabase };
}

/**
 * CONNEXION CLIENT EXISTANT ("J'AI DÉJÀ UN COMPTE") :
 * - Aucun code WhatsApp / aucun OTP
 * - Vérifie nom (insensible à la casse, accents et espaces) + numéro normalisé dans public.clients
 */
export async function loginExistingClientInDB(data: {
  nom: string;
  numero_whatsapp: string;
}): Promise<{ ok: true; client: Client } | { ok: false; error: string }> {
  const targetNom = normalizeClientName(data.nom);
  const targetPhone = normalizeClientPhone(data.numero_whatsapp);

  if (targetNom.length < 2 || !targetPhone.isValid) {
    return {
      ok: false,
      error: 'Nom ou numéro introuvable. Vérifie ou crée un nouveau compte.',
    };
  }

  const { rows } = await fetchAllClientsForLookup();
  const matched = rows.find((c) => {
    const cPhoneKey = normalizeClientPhone(
      c.telephone || c.numero_whatsapp || c.numero || ''
    ).compareKey;
    const cNomKey = normalizeClientName(c.nom || '');
    return (
      Boolean(cPhoneKey && cPhoneKey === targetPhone.compareKey) &&
      Boolean(cNomKey && cNomKey === targetNom)
    );
  });

  if (!matched) {
    return {
      ok: false,
      error: 'Nom ou numéro introuvable. Vérifie ou crée un nouveau compte.',
    };
  }

  persistClientSessionLocally(matched, false);
  return { ok: true, client: matched };
}

/**
 * INSCRIPTION / RÉCUPÉRATION CLIENT ("JE SUIS NOUVEAU") :
 * - Anti-doublon obligatoire : si le numéro normalisé existe déjà dans public.clients,
 *   connecte directement au compte existant sans créer de doublon (recoveredExisting: true)
 * - Sinon crée le compte dans public.clients et connecte directement (sans OTP)
 */
export async function registerNewOrRecoverClientInDB(data: {
  nom: string;
  numero_whatsapp: string;
  email?: string;
}): Promise<{ client: Client; recoveredExisting: boolean }> {
  // Protection Mass Assignment : allowlist stricte des champs client
  const allowCheck = validateAllowlistedFields<Record<string, any>>(
    data as Record<string, any>,
    CLIENT_SELF_FIELDS
  );
  if (!allowCheck.ok) {
    void recordAuditEvent({
      action: 'MASS_ASSIGNMENT_ATTEMPT',
      actor_role: 'CLIENT',
      actor_email: data.email || null,
      target_type: 'client_register',
      new_value: { rejected_keys: allowCheck.rejectedKeys },
    });
    throw new Error(
      `Champs non autorisés détectés (${allowCheck.rejectedKeys.join(', ')}).`
    );
  }

  const cleanNom = sanitizePlainText(data.nom).replace(/\s+/g, ' ');
  const phoneNorm = normalizeClientPhone(sanitizePlainText(data.numero_whatsapp));
  const cleanPhone = phoneNorm.isValid
    ? phoneNorm.canonical
    : sanitizePlainText(data.numero_whatsapp).replace(/\s+/g, '');
  const cleanEmail = data.email ? sanitizePlainText(data.email).toLowerCase() : '';
  const now = new Date().toISOString();

  // 1. Voie API sécurisée (/api/auth/register) avec service_role + audit_logs
  if (typeof window !== 'undefined') {
    try {
      const apiPayload: Record<string, any> = {
        nom: cleanNom,
        numero_whatsapp: cleanPhone,
      };
      if (cleanEmail) {
        apiPayload.email = cleanEmail;
      }

      const apiRes = await fetch('/api/auth/register', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(apiPayload),
      });
      const apiData = await apiRes.json().catch(() => null);

      if (apiRes.ok && apiData?.success && apiData?.client) {
        const mappedClient = mapRowToClient(apiData.client);
        persistClientSessionLocally(mappedClient, !apiData.recoveredExisting);
        return {
          client: mappedClient,
          recoveredExisting: Boolean(apiData.recoveredExisting),
        };
      }

      if (apiRes.status >= 400 && apiRes.status < 500 && apiRes.status !== 404) {
        throw new Error(
          apiData?.error || "Impossible d'enregistrer votre compte. Vérifiez vos informations."
        );
      }
    } catch (apiErr: any) {
      if (apiErr instanceof Error && !isNetworkFetchError(apiErr) && apiErr.message && !apiErr.message.includes('JSON')) {
        throw apiErr;
      }
    }
  }

  // 2. Fallback direct client Supabase uniquement si configuré côté navigateur
  if (!isSupabaseConfigured) {
    throw new Error(
      "Impossible d'enregistrer votre compte : service d'inscription temporairement indisponible. Vérifiez votre connexion Internet et réessayez."
    );
  }

  const { client: existingClient } = await findClientByPhoneInDB(cleanPhone);
  if (existingClient) {
    const recoveredNom = existingClient.nom?.trim() || cleanNom;
    const recoveredEmail = existingClient.email || cleanEmail || undefined;
    const recoveredPhone =
      existingClient.telephone || existingClient.numero_whatsapp || cleanPhone;

    try {
      const sb = getSupabaseClient();
      if (sb) {
        const patchFields: Record<string, any> = {};
        if (!existingClient.nom?.trim() && cleanNom) patchFields.nom = cleanNom;
        if (!existingClient.email && cleanEmail) patchFields.email = cleanEmail;
        if (Object.keys(patchFields).length > 0 && isValidUuid(existingClient.id)) {
          await sb
            .from('clients')
            .update(patchFields)
            .eq('id', existingClient.id);
        }
      }
    } catch {
      // Non bloquant
    }

    const recoveredObj: Client = {
      ...existingClient,
      nom: recoveredNom,
      telephone: recoveredPhone,
      numero: recoveredPhone,
      numero_whatsapp: recoveredPhone,
      email: recoveredEmail,
    };
    persistClientSessionLocally(recoveredObj, false);
    void recordAuditEvent({
      action: 'CLIENT_LOGIN',
      actor_id: recoveredObj.id,
      actor_role: 'CLIENT',
      actor_email: recoveredEmail || null,
      target_id: recoveredObj.id,
      target_type: 'client',
      new_value: { recoveredExisting: true, telephone: recoveredPhone },
    });
    return { client: recoveredObj, recoveredExisting: true };
  }

  const sb = getSupabaseClient();
  if (!sb) {
    throw new Error(
      "Impossible de joindre la base de données. Vérifiez votre connexion Internet et réessayez."
    );
  }

  const targetId = generateUuid();
  let clientId = targetId;
  let finalNom = cleanNom;
  let finalPhone = cleanPhone;
  let finalEmail: string | undefined = cleanEmail || undefined;
  let finalDate = now;
  let isNewClient = false;

  const attemptPayload: Record<string, any> = {
    id: targetId,
    nom: cleanNom,
    telephone: cleanPhone,
    numero_whatsapp: cleanPhone,
    date_inscription: now,
    created_at: now,
  };
  if (cleanEmail) {
    attemptPayload.email = cleanEmail;
  }

  let insertedRow: any = null;
  let lastError: any = null;

  try {
    for (let attempt = 0; attempt < 6; attempt++) {
      const { data: rowData, error: insertErr } = await sb
        .from('clients')
        .insert([attemptPayload])
        .select('*')
        .maybeSingle();

      if (!insertErr) {
        insertedRow = rowData;
        lastError = null;
        break;
      }

      lastError = insertErr;
      const msg = String(insertErr.message || '');
      const lowerMsg = msg.toLowerCase();

      if (insertErr.code === '23505' || lowerMsg.includes('duplicate')) {
        const { client: existingAfterRace } = await findClientByPhoneInDB(cleanPhone);
        if (existingAfterRace) {
          persistClientSessionLocally(existingAfterRace, false);
          return { client: existingAfterRace, recoveredExisting: true };
        }
      }

      const missingColMatch =
        msg.match(/Could not find the '([^']+)' column/i) ||
        msg.match(/column "([^"]+)" of relation/i);
      if (missingColMatch?.[1]) {
        const missingCol = missingColMatch[1];
        if (Object.prototype.hasOwnProperty.call(attemptPayload, missingCol)) {
          delete attemptPayload[missingCol];
          if (missingCol === 'telephone' && !attemptPayload.numero) {
            attemptPayload.numero = cleanPhone;
          }
          continue;
        }
      }

      if (lowerMsg.includes('numero') && !attemptPayload.numero) {
        attemptPayload.numero = cleanPhone;
        continue;
      }

      break;
    }
  } catch (networkErr: any) {
    lastError = networkErr;
  }

  if (lastError) {
    console.error('[EFA GARDE] INSERT clients échoué:', lastError.message, lastError);
    if (isNetworkFetchError(lastError)) {
      throw new Error(
        "Impossible de joindre la base de données pour enregistrer votre compte. Vérifiez votre connexion Internet et réessayez."
      );
    }
    throw new Error(
      `Impossible d'enregistrer votre compte dans la base de données (${lastError.message}). Veuillez réessayer.`
    );
  }

  if (insertedRow) {
    const mapped = mapRowToClient(insertedRow);
    clientId = mapped.id;
    finalNom = mapped.nom || cleanNom;
    finalPhone = mapped.telephone || cleanPhone;
    finalEmail = mapped.email || cleanEmail || undefined;
    finalDate = mapped.created_at || mapped.date_inscription || now;
  }
  isNewClient = true;

  await registerUserInDB({
    auth_user_id: isValidUuid(clientId) ? clientId : null,
    email: finalEmail || null,
    nom: finalNom,
    role: 'client',
    telephone: finalPhone,
  });

  const clientObj: Client = {
    id: clientId,
    nom: finalNom,
    telephone: finalPhone,
    numero: finalPhone,
    numero_whatsapp: finalPhone,
    email: finalEmail,
    date_inscription: finalDate,
    created_at: finalDate,
  };

  persistClientSessionLocally(clientObj, isNewClient);
  void recordAuditEvent({
    action: 'CLIENT_REGISTER',
    actor_id: clientObj.id,
    actor_role: 'CLIENT',
    actor_email: finalEmail || null,
    target_id: clientObj.id,
    target_type: 'client',
    new_value: { nom: finalNom, telephone: finalPhone, email: finalEmail || null },
  });
  return { client: clientObj, recoveredExisting: false };
}

export async function registerClientInDB(data: {
  nom: string;
  numero_whatsapp: string;
  email?: string;
  password?: string;
}): Promise<Client> {
  const res = await registerNewOrRecoverClientInDB({
    nom: data.nom,
    numero_whatsapp: data.numero_whatsapp,
    email: data.email,
  });
  return res.client;
}

/**
 * SUPER ADMIN : SELECT COUNT(*) FROM public.clients en Realtime
 */
export async function fetchClientsCount(): Promise<number> {
  try {
    const sb = getSupabaseClient();
    if (sb) {
      const { count, error } = await sb
        .from('clients')
        .select('*', { count: 'exact', head: true });
      if (!error && typeof count === 'number') {
        memoryClientsCount = count;
        return count;
      }
    }
  } catch {}
  return memoryClientsCount || memoryClients.length;
}

let authenticatedClientUuid: string | null = null;

export function getOrCreateClientId(): string {
  if (typeof window === 'undefined') return '00000000-0000-4000-8000-000000000001';
  if (isValidUuid(authenticatedClientUuid)) {
    localStorage.setItem('client_id', authenticatedClientUuid);
    localStorage.setItem('efa_client_id', authenticatedClientUuid);
    return authenticatedClientUuid;
  }
  const storedRaw =
    localStorage.getItem('client_id') || localStorage.getItem('efa_client_id');
  const cid = isValidUuid(storedRaw) ? storedRaw.trim() : generateUuid();
  localStorage.setItem('client_id', cid);
  localStorage.setItem('efa_client_id', cid);
  return cid;
}

/**
 * Retourne l'UUID persistant du client connecté (d'abord session client stockée,
 * puis Supabase Auth si disponible, sinon UUID v4 généré).
 */
export async function resolveClientUuid(): Promise<string> {
  if (typeof window !== 'undefined') {
    const storedRole =
      localStorage.getItem('efa_garde_role') || localStorage.getItem('role');
    const storedCid =
      localStorage.getItem('client_id') || localStorage.getItem('efa_client_id');
    if (storedRole === 'client' && isValidUuid(storedCid)) {
      authenticatedClientUuid = storedCid.trim();
      return authenticatedClientUuid;
    }
  }

  try {
    const sb = getSupabaseClient();
    if (sb) {
      const { data } = await sb.auth.getUser();
      const authUid = data?.user?.id;
      if (isValidUuid(authUid)) {
        authenticatedClientUuid = authUid.trim();
        if (typeof window !== 'undefined') {
          localStorage.setItem('client_id', authenticatedClientUuid);
          localStorage.setItem('efa_client_id', authenticatedClientUuid);
        }
        return authenticatedClientUuid;
      }
    }
  } catch {
    // fallback invité UUID ci-dessous
  }
  return getOrCreateClientId();
}

export interface ConnectedPharmacyContext {
  isPharmaUser: boolean;
  pharmacyId: string | null;
  authUserId: string | null;
  email: string | null;
}

export function getConnectedPharmacyContext(): ConnectedPharmacyContext {
  if (typeof window === 'undefined') {
    return { isPharmaUser: false, pharmacyId: null, authUserId: null, email: null };
  }

  let session: { role?: string; pharmaId?: string; email?: string } | null = null;
  try {
    const raw = localStorage.getItem('efa_session');
    if (raw) session = JSON.parse(raw);
  } catch {
    session = null;
  }

  const storedRole = String(
    localStorage.getItem('efa_garde_role') ||
      localStorage.getItem('role') ||
      session?.role ||
      ''
  )
    .trim()
    .toLowerCase();

  const rawAuthUid =
    (isValidUuid(authenticatedClientUuid) ? authenticatedClientUuid : null) ||
    localStorage.getItem('client_id') ||
    localStorage.getItem('efa_client_id');
  const authUserId = isValidUuid(rawAuthUid) ? rawAuthUid.trim() : null;
  const email = session?.email ? String(session.email).trim().toLowerCase() : null;

  if (storedRole === 'client') {
    return { isPharmaUser: false, pharmacyId: null, authUserId, email };
  }

  const sessionRole = String(session?.role || '').trim().toLowerCase();
  const isPharmaUser =
    storedRole === 'pharma' ||
    storedRole === 'pharmacien' ||
    storedRole === 'pharmacy' ||
    storedRole === 'pharma_active' ||
    storedRole === 'pharma_pending' ||
    sessionRole === 'pharma' ||
    sessionRole === 'pharma_active' ||
    sessionRole === 'pharma_pending';

  if (!isPharmaUser) {
    return { isPharmaUser: false, pharmacyId: null, authUserId, email };
  }

  const rawPharmaId =
    session?.pharmaId ||
    localStorage.getItem('pharma_id') ||
    localStorage.getItem('efa_active_pharma_id') ||
    null;
  const pharmacyId = rawPharmaId && rawPharmaId.trim() ? rawPharmaId.trim() : null;

  return { isPharmaUser: true, pharmacyId, authUserId, email };
}

export function isOwnPharmacy(
  pharmacy?: Partial<Pharmacie> | null,
  targetPharmacyId?: string | null
): boolean {
  const ctx = getConnectedPharmacyContext();
  if (!ctx.isPharmaUser) return false;

  const candidateId = (pharmacy?.id || targetPharmacyId || '').trim();
  if (ctx.pharmacyId && candidateId && candidateId === ctx.pharmacyId) {
    return true;
  }

  const ownerUserId = (
    (pharmacy as any)?.owner_user_id ||
    (pharmacy as any)?.user_id ||
    ''
  ).trim();
  if (ctx.authUserId && ownerUserId && ownerUserId === ctx.authUserId) {
    return true;
  }
  if (ctx.pharmacyId && ownerUserId && ownerUserId === ctx.pharmacyId) {
    return true;
  }

  const pharmaEmail = (pharmacy?.email_pro || '').trim().toLowerCase();
  if (ctx.email && pharmaEmail && pharmaEmail === ctx.email) {
    return true;
  }

  return false;
}

function normalizeMessageSender(
  rawSender: any,
  rawSenderType: any,
  senderId?: string | null,
  pharmaIds?: Array<string | null | undefined>
): 'client' | 'pharma' | 'admin' {
  const raw = String(rawSender || rawSenderType || '').trim().toLowerCase();
  if (raw === 'pharma' || raw === 'pharmacy' || raw === 'pharmacien') {
    return 'pharma';
  }
  if (raw === 'admin' || raw === 'super_admin' || raw === 'system') {
    return 'admin';
  }
  if (raw === 'client') {
    return 'client';
  }
  const sid = String(senderId || '').trim();
  if (
    sid &&
    Array.isArray(pharmaIds) &&
    pharmaIds.some((pid) => pid && pid.trim() === sid)
  ) {
    return 'pharma';
  }
  if (isSuperAdminId(sid)) {
    return 'admin';
  }
  return 'client';
}

function extractMessageBodyText(rawMsg: any): string {
  if (!rawMsg || typeof rawMsg !== 'object') return '';
  const body = rawMsg.texte ?? rawMsg.text ?? rawMsg.content ?? '';
  return String(body ?? '');
}

export function isSelfChatAttempt(
  clientId?: string | null,
  pharmacieId?: string | null,
  pharmacyUserId?: string | null,
  sender: 'client' | 'pharma' | 'admin' = 'client'
): boolean {
  if (sender === 'admin') return false;

  const cleanClient = (clientId || '').trim();
  const cleanPharma = (pharmacieId || '').trim();
  const cleanPharmaUser = (pharmacyUserId || '').trim();

  if (isSuperAdminId(cleanClient)) return false;

  if (cleanClient && cleanPharma && cleanClient === cleanPharma) {
    return true;
  }
  if (cleanClient && cleanPharmaUser && cleanClient === cleanPharmaUser) {
    return true;
  }

  const matchedPharma = cleanPharma
    ? memoryPharmacies.find((p) => p.id === cleanPharma)
    : undefined;
  const matchedOwnerUid = (
    (matchedPharma as any)?.owner_user_id ||
    (matchedPharma as any)?.user_id ||
    ''
  ).trim();
  if (cleanClient && matchedOwnerUid && cleanClient === matchedOwnerUid) {
    return true;
  }

  const ctx = getConnectedPharmacyContext();
  if (sender === 'client') {
    if (isOwnPharmacy(matchedPharma, cleanPharma)) {
      return true;
    }
    if (
      ctx.isPharmaUser &&
      ctx.pharmacyId &&
      ((cleanPharma && cleanPharma === ctx.pharmacyId) ||
        (cleanPharmaUser && cleanPharmaUser === ctx.pharmacyId) ||
        (cleanClient && cleanClient === ctx.pharmacyId))
    ) {
      return true;
    }
  } else if (sender === 'pharma') {
    // IMPORTANT : ne jamais comparer cleanClient avec ctx.authUserId (localStorage.client_id),
    // sinon un navigateur ayant déjà testé la vue client bloque les réponses de la pharmacie.
    if (ctx.isPharmaUser && ctx.pharmacyId && cleanClient && cleanClient === ctx.pharmacyId) {
      return true;
    }
  }

  return false;
}

function isSelfConversation(c: Conversation): boolean {
  if (!c) return false;
  if (c.admin_id || isSuperAdminId(c.client_id)) return false;
  const pid = (c.pharmacy_id || c.pharmacie_id || '').trim();
  const puid = (c.pharmacy_user_id || '').trim();
  const cid = (c.client_id || '').trim();
  if (!cid) return false;
  if (pid && cid === pid) return true;
  if (puid && cid === puid) return true;
  const matchedPharma = pid ? memoryPharmacies.find((p) => p.id === pid) : undefined;
  const ownerUid = (
    (matchedPharma as any)?.owner_user_id ||
    (matchedPharma as any)?.user_id ||
    ''
  ).trim();
  if (ownerUid && cid === ownerUid) return true;
  return false;
}

/* =========================================================
   ABONNEMENTS : TABLE `public.abonnements`
   - Inscription pharmacie / Paiement WhatsApp -> INSERT INTO public.abonnements
   - Générer code 4 chiffres -> UPDATE public.abonnements SET code_validation
   ========================================================= */

export function loadDemandesAbonnement(): DemandeAbonnement[] {
  return memoryDemandesAbonnement;
}

export function saveDemandesAbonnement(list: DemandeAbonnement[]): void {
  memoryDemandesAbonnement = list;
  notifyChange();
}

export async function fetchDemandesAbonnement(): Promise<DemandeAbonnement[]> {
  try {
    const sb = getSupabaseClient();
    if (sb) {
      const { data, error } = await sb
        .from('abonnements')
        .select('*')
        .order('created_at', { ascending: false });

      if (!error && data && Array.isArray(data)) {
        const mapped: DemandeAbonnement[] = data.map((d: any) => ({
          id: d.id,
          nom_pharmacie: d.nom_pharmacie || d.pharmacie_nom || 'Pharmacie',
          telephone: d.telephone || d.phone || '',
          email: d.email,
          montant: Number(d.montant) || 25000,
          plan: d.plan || 'enregistrement_25k',
          statut:
            d.statut === 'paye_valide' ||
            d.statut === 'active' ||
            d.statut === 'actif'
              ? 'paye_valide'
              : d.statut || 'en_attente',
          code_validation: d.code_validation,
          created_at: d.created_at || new Date().toISOString(),
          validated_at: d.validated_at,
          pharmacy_id: d.pharmacy_id || d.pharmacie_id,
          pharmacie_id: d.pharmacy_id || d.pharmacie_id,
          expire_le: d.expire_le,
        }));
        memoryDemandesAbonnement = mapped;
        if (memoryPharmacies.length > 0) {
          memoryPharmacies = sortPharmaciesPriority(
            applyAbonnementsToPharmacies(memoryPharmacies, mapped)
          );
        }
        notifyChange();
        return mapped;
      }
    }
  } catch (err) {
    console.warn('[EFA] fetchDemandesAbonnement warning:', err);
  }
  return memoryDemandesAbonnement;
}

/**
 * INSCRIPTION PHARMACIE / PAIEMENT WHATSAPP :
 * INSERT INTO public.abonnements (montant=25000, statut='en_attente')
 */
export async function createSubscriptionPaymentRequest(data: {
  nom_pharmacie: string;
  telephone: string;
  email?: string;
  montant?: number;
}): Promise<DemandeAbonnement> {
  const cleanNom = data.nom_pharmacie.trim();
  const cleanPhone = data.telephone.trim().replace(/\s+/g, '');
  const now = new Date().toISOString();
  const id = crypto.randomUUID();

  const demande: DemandeAbonnement = {
    id,
    nom_pharmacie: cleanNom,
    telephone: cleanPhone,
    email: data.email?.trim() || undefined,
    montant: data.montant || 25000,
    plan: 'enregistrement_25k',
    statut: 'en_attente',
    created_at: now,
  };

  memoryDemandesAbonnement = memoryDemandesAbonnement.filter(
    (d) => d.telephone !== cleanPhone && d.id !== id
  );
  memoryDemandesAbonnement.unshift(demande);

  // Synchronisation Supabase directe (modèle exact user_consents)
  try {
    const sb = getSupabaseClient();
    if (sb) {
      // 1. INSERT dans public.pre_inscriptions
      const { error: preErr } = await sb.from('pre_inscriptions').insert([
        {
          id: demande.id,
          nom_pharmacie: demande.nom_pharmacie,
          telephone: demande.telephone,
          email: demande.email || null,
          montant: demande.montant,
          statut: 'en_attente',
          created_at: demande.created_at,
          updated_at: demande.created_at,
        },
      ]);
      if (preErr) {
        console.warn('[EFA GARDE] INSERT pre_inscriptions:', preErr.message);
      }

      // 2. INSERT dans public.abonnements (pharmacie_id: null tant que la pharmacie n'est pas encore créée)
      const entrepriseId =
        'sub-' + cleanNom.toLowerCase().replace(/[^a-z0-9]/g, '-') + '-' + cleanPhone;
      const expireLe = new Date(
        Date.now() + 30 * 24 * 3600 * 1000
      ).toISOString();

      const { error: abnErr } = await sb.from('abonnements').insert([
        {
          id: demande.id,
          entreprise_id: entrepriseId,
          pharmacy_id: null,
          pharmacie_id: null,
          nom_pharmacie: demande.nom_pharmacie,
          telephone: demande.telephone,
          email: demande.email || null,
          montant: demande.montant,
          plan: demande.plan,
          statut: 'en_attente',
          created_at: demande.created_at,
          updated_at: demande.created_at,
          expire_le: expireLe,
        },
      ]);

      if (abnErr) {
        if (
          abnErr.code === '23505' ||
          abnErr.message?.includes('duplicate')
        ) {
          await sb
            .from('abonnements')
            .update({
              nom_pharmacie: demande.nom_pharmacie,
              telephone: demande.telephone,
              email: demande.email || null,
              montant: demande.montant,
              plan: demande.plan,
              statut: 'en_attente',
              updated_at: demande.created_at,
              expire_le: expireLe,
            })
            .eq('entreprise_id', entrepriseId);
        } else {
          console.warn('[EFA GARDE] INSERT abonnements:', abnErr.message);
        }
      }
    }
  } catch (err) {
    console.warn(
      '[EFA] createSubscriptionPaymentRequest Supabase warning:',
      err
    );
  }

  notifyChange();
  return demande;
}

/**
 * VALIDER ABONNEMENT & GÉNÉRER CODE 4 CHIFFRES (Super Admin) :
 * - UPDATE abonnements SET statut='paye_valide', expire_le=now()+interval WHERE id=[id]
 * - UPDATE pharmacies SET is_active=true WHERE id=pharmacie_id (si null, match nom_pharmacie=pharmacies.nom)
 * - Ne modifie jamais is_garde.
 */
export async function validateSubscriptionPaymentAndGenerateCode(
  demandeId: string,
  customCode?: string,
  demandeObj?: DemandeAbonnement
): Promise<{
  code: string;
  demande: DemandeAbonnement | null;
  ok: boolean;
  error?: string;
}> {
  if (!isSuperAdminSessionActive()) {
    void recordAuditEvent({
      action: 'MASS_ASSIGNMENT_ATTEMPT',
      actor_role: 'USER',
      target_id: demandeId,
      target_type: 'subscription_validate',
      new_value: { attempted_action: 'validateSubscriptionPaymentAndGenerateCode' },
    });
    return { code: '', demande: null, ok: false, error: 'Action réservée au Super Admin.' };
  }
  const code = customCode || Math.floor(1000 + Math.random() * 9000).toString();
  const nowDate = new Date();
  const now = nowDate.toISOString();

  const found =
    memoryDemandesAbonnement.find((d) => d.id === demandeId) || demandeObj;

  const planStr = (found?.plan || '').toLowerCase();
  const isMonthly =
    planStr.includes('mensuel') ||
    planStr.includes('star_mensuel') ||
    Number(found?.montant) === 15000;
  const intervalDays = isMonthly ? 30 : 365;
  const expireLe = new Date(
    nowDate.getTime() + intervalDays * 24 * 3600 * 1000
  ).toISOString();

  if (found) {
    found.statut = 'paye_valide';
    found.code_validation = code;
    found.validated_at = now;
    found.expire_le = expireLe;
  }
  memoryValidatedCodes[code] = {
    demandeId,
    nom_pharmacie: found?.nom_pharmacie,
    telephone: found?.telephone,
    validated_at: now,
  };

  let dbOk = true;
  let dbErrorMsg: string | undefined;

  // Synchronisation Supabase table abonnements + pharmacies
  try {
    const sb = getSupabaseClient();
    if (sb) {
      // 1) Récupère la ligne d'abonnement exacte en DB si possible
      const { data: abnRow, error: fetchAbnErr } = await sb
        .from('abonnements')
        .select('*')
        .eq('id', demandeId)
        .maybeSingle();

      if (fetchAbnErr) {
        console.error(
          '[EFA] SELECT abonnements validation:',
          fetchAbnErr.message
        );
      }

      let targetPharmaId: string | null = null;
      const rawPid =
        abnRow?.pharmacie_id ||
        abnRow?.pharmacy_id ||
        found?.pharmacie_id ||
        found?.pharmacy_id;
      if (isValidUuid(rawPid)) {
        targetPharmaId = rawPid;
      }

      const targetNom = (
        abnRow?.nom_pharmacie ||
        found?.nom_pharmacie ||
        ''
      ).trim();

      // Si pharmacie_id null, match nom_pharmacie = pharmacies.nom
      if (!targetPharmaId && targetNom) {
        const { data: matchedByExact, error: matchErr } = await sb
          .from('pharmacies')
          .select('id, nom')
          .ilike('nom', targetNom)
          .limit(1)
          .maybeSingle();
        if (matchErr) {
          console.error('[EFA] Match pharmacie par nom:', matchErr.message);
        }
        if (matchedByExact?.id && isValidUuid(matchedByExact.id)) {
          targetPharmaId = matchedByExact.id;
        }
      }

      const effectivePlan = abnRow?.plan || found?.plan || 'enregistrement_25k';
      const effectiveMontant =
        Number(abnRow?.montant ?? found?.montant) || 25000;
      const effectiveMonthly =
        effectivePlan.toLowerCase().includes('mensuel') ||
        effectiveMontant === 15000;
      const effectiveExpireLe = new Date(
        nowDate.getTime() + (effectiveMonthly ? 30 : 365) * 24 * 3600 * 1000
      ).toISOString();

      if (found) {
        found.expire_le = effectiveExpireLe;
        found.plan = effectivePlan;
        found.montant = effectiveMontant;
        if (targetPharmaId) {
          found.pharmacie_id = targetPharmaId;
          found.pharmacy_id = targetPharmaId;
        }
      }

      // 2) UPDATE abonnements SET statut='paye_valide', plan=..., montant=..., expire_le=now()+interval WHERE id=[id]
      const abnUpdatePayload: Record<string, any> = {
        statut: 'paye_valide',
        plan: effectivePlan,
        montant: effectiveMontant,
        code_validation: code,
        expire_le: effectiveExpireLe,
        updated_at: now,
      };
      if (targetPharmaId) {
        abnUpdatePayload.pharmacie_id = targetPharmaId;
      }

      let { data: updatedAbnRows, error: abnErr } = await sb
        .from('abonnements')
        .update(abnUpdatePayload)
        .eq('id', demandeId)
        .select('id');

      if (abnErr) {
        console.warn(
          '[EFA] UPDATE abonnements complet échoué, tentative minimale:',
          abnErr.message
        );
        const minRes = await sb
          .from('abonnements')
          .update({
            statut: 'paye_valide',
            plan: effectivePlan,
            montant: effectiveMontant,
            code_validation: code,
            expire_le: effectiveExpireLe,
          })
          .eq('id', demandeId)
          .select('id');
        updatedAbnRows = minRes.data;
        abnErr = minRes.error;
      }

      // Si aucune ligne touchée par id (ou si appel par pharmacie_id), essai par pharmacie_id
      if (!abnErr && (!updatedAbnRows || updatedAbnRows.length === 0) && targetPharmaId) {
        const byPidRes = await sb
          .from('abonnements')
          .update({
            statut: 'paye_valide',
            plan: effectivePlan,
            montant: effectiveMontant,
            expire_le: effectiveExpireLe,
          })
          .eq('pharmacie_id', targetPharmaId)
          .select('id');
        abnErr = byPidRes.error;
      }

      if (abnErr) {
        dbOk = false;
        dbErrorMsg = abnErr.message;
        console.error('[EFA GARDE] Erreur UPDATE abonnements:', abnErr);
      }

      // 3) UPDATE pharmacies SET is_active=true (+ plan & subscription_status) WHERE id=pharmacie_id (sans toucher is_garde)
      if (targetPharmaId) {
        const isStar = isStarPlanName(effectivePlan);
        const lowerEffPlan = effectivePlan.toLowerCase();
        const isAnnual90k =
          !isStar &&
          (lowerEffPlan.includes('annuel') ||
            lowerEffPlan.includes('annual') ||
            lowerEffPlan.includes('90') ||
            effectiveMontant >= 60000);
        const pharmaPlanValue: PlanType = isStar
          ? lowerEffPlan.includes('annuel')
            ? 'populaire_annuel'
            : 'populaire_mensuel'
          : isAnnual90k
          ? 'annual'
          : 'register';

        const isRegistrationOnly25k =
          !isStar && !isAnnual90k && effectiveMontant <= 25000;
        const pharmaUpdate: Record<string, any> = {
          is_active: true,
          is_registered: true,
          plan: pharmaPlanValue,
          subscription_status: isRegistrationOnly25k ? 'AFFICHAGE_SIMPLE' : 'ACTIVE',
          subscription_end_at: effectiveExpireLe,
          updated_at: now,
        };
        if (isStar) {
          pharmaUpdate.subscription_plan = 'premium';
          pharmaUpdate.etoile_doree = true;
          pharmaUpdate.is_premium = true;
        } else if (!isRegistrationOnly25k) {
          pharmaUpdate.subscription_plan = 'basic';
          pharmaUpdate.etoile_doree = false;
          pharmaUpdate.is_premium = false;
        } else {
          pharmaUpdate.etoile_doree = false;
          pharmaUpdate.is_premium = false;
        }

        const rpcOk = await mutatePharmacyViaAdminApi(targetPharmaId, pharmaUpdate, 'CHANGE_PLAN');
        if (!rpcOk) {
          const protectedUpdateCols = new Set([
            'is_active',
            'plan',
            'subscription_status',
            'subscription_end_at',
            'subscription_plan',
            'etoile_doree',
            'is_premium',
          ]);
          const updateAttempt: Record<string, any> = { ...pharmaUpdate };
          let pharmaErr: any = null;
          for (let attempt = 0; attempt < 6; attempt++) {
            const res = await sb
              .from('pharmacies')
              .update(updateAttempt)
              .eq('id', targetPharmaId);
            pharmaErr = res.error;
            if (!pharmaErr) break;
            const msg = String(pharmaErr.message || '');
            const match =
              msg.match(/column ['"]?([a-zA-Z0-9_]+)['"]? of relation/i) ||
              msg.match(/Could not find the ['"]?([a-zA-Z0-9_]+)['"]? column/i);
            const missingCol = match?.[1];
            if (missingCol && missingCol in updateAttempt && !protectedUpdateCols.has(missingCol)) {
              delete updateAttempt[missingCol];
              continue;
            }
            break;
          }

          if (pharmaErr) {
            console.warn(
              '[EFA] UPDATE pharmacies complet échoué, fallback essentiel:',
              pharmaErr.message
            );
            const minPh = await sb
              .from('pharmacies')
              .update({
                is_active: true,
                plan: pharmaPlanValue,
                subscription_status: isRegistrationOnly25k ? 'AFFICHAGE_SIMPLE' : 'ACTIVE',
              })
              .eq('id', targetPharmaId);
            pharmaErr = minPh.error;
          }

          if (pharmaErr) {
            dbOk = false;
            dbErrorMsg = dbErrorMsg
              ? `${dbErrorMsg} | ${pharmaErr.message}`
              : pharmaErr.message;
            console.error('[EFA GARDE] Erreur UPDATE pharmacies:', pharmaErr);
          }
        }
      }

      void recordAuditEvent({
        action: 'VALIDATE_PHARMACY',
        target_id: targetPharmaId || demandeId,
        target_type: 'subscription_payment',
        old_value: { statut: abnRow?.statut || 'en_attente' },
        new_value: {
          statut: 'paye_valide',
          plan: effectivePlan,
          montant: effectiveMontant,
          nom_pharmacie: targetNom,
        },
      });
    }
  } catch (err: any) {
    dbOk = false;
    dbErrorMsg = err?.message || String(err);
    console.error(
      '[EFA] validateSubscriptionPaymentAndGenerateCode Supabase error:',
      err
    );
  }

  if (memoryPharmacies.length > 0) {
    memoryPharmacies = sortPharmaciesPriority(
      applyAbonnementsToPharmacies(memoryPharmacies, memoryDemandesAbonnement)
    );
  }

  notifyChange();
  return { code, demande: found || null, ok: dbOk, error: dbErrorMsg };
}

/**
 * REFUSER ABONNEMENT (Super Admin) :
 * UPDATE public.abonnements SET statut='rejete' WHERE id=[id]
 */
export async function rejectSubscriptionPayment(
  demandeId: string
): Promise<boolean> {
  if (!isSuperAdminSessionActive()) {
    void recordAuditEvent({
      action: 'MASS_ASSIGNMENT_ATTEMPT',
      actor_role: 'USER',
      target_id: demandeId,
      target_type: 'subscription_reject',
      new_value: { attempted_action: 'rejectSubscriptionPayment' },
    });
    return false;
  }

  const now = new Date().toISOString();
  const found = memoryDemandesAbonnement.find((d) => d.id === demandeId);
  const oldStatut = found?.statut || 'en_attente';
  if (found) {
    found.statut = 'rejete';
  }

  try {
    const sb = getSupabaseClient();
    if (sb) {
      const { error } = await sb
        .from('abonnements')
        .update({
          statut: 'rejete',
          updated_at: now,
        })
        .eq('id', demandeId);
      if (error) {
        await sb
          .from('abonnements')
          .update({ statut: 'rejete' })
          .eq('id', demandeId);
      }
    }
    void recordAuditEvent({
      action: 'REJECT_PHARMACY',
      target_id: demandeId,
      target_type: 'subscription_payment',
      old_value: { statut: oldStatut, nom_pharmacie: found?.nom_pharmacie || null },
      new_value: { statut: 'rejete' },
    });
  } catch (err) {
    console.warn('[EFA] rejectSubscriptionPayment warning:', err);
  }

  if (memoryPharmacies.length > 0) {
    memoryPharmacies = sortPharmaciesPriority(
      applyAbonnementsToPharmacies(memoryPharmacies, memoryDemandesAbonnement)
    );
  }

  notifyChange();
  return true;
}

/**
 * VÉRIFICATION CODE 4 CHIFFRES :
 * SELECT * FROM public.abonnements WHERE code_validation = $code
 */
export async function verifyRegistrationCode(
  code: string,
  _telephone?: string
): Promise<{ valid: boolean; demande?: DemandeAbonnement; error?: string }> {
  const cleanCode = code.trim();
  if (!cleanCode || cleanCode.length !== 4) {
    return {
      valid: false,
      error: 'Veuillez saisir un code à 4 chiffres valide.',
    };
  }

  // 1. Vérification Supabase en direct
  try {
    const sb = getSupabaseClient();
    if (sb) {
      const { data, error } = await sb
        .from('abonnements')
        .select('*')
        .eq('code_validation', cleanCode)
        .in('statut', ['paye_valide', 'active'])
        .limit(1);

      if (!error && data && data.length > 0) {
        const row = data[0];
        const demande: DemandeAbonnement = {
          id: row.id,
          nom_pharmacie: row.nom_pharmacie || 'Pharmacie',
          telephone: row.telephone || '',
          email: row.email,
          montant: row.montant || 25000,
          plan: row.plan,
          statut: 'paye_valide',
          code_validation: cleanCode,
          created_at: row.created_at,
        };
        return { valid: true, demande };
      }
    }
  } catch (err) {
    console.warn('[EFA] verifyRegistrationCode Supabase warning:', err);
  }

  // 2. Vérification mémoire runtime
  const localMatch = memoryDemandesAbonnement.find(
    (d) =>
      d.code_validation === cleanCode &&
      (d.statut === 'paye_valide' || d.statut === 'en_attente')
  );
  if (localMatch) {
    return { valid: true, demande: localMatch };
  }

  if (memoryValidatedCodes[cleanCode]) {
    const info = memoryValidatedCodes[cleanCode];
    return {
      valid: true,
      demande: {
        id: info.demandeId || 'code-' + cleanCode,
        nom_pharmacie: info.nom_pharmacie || 'Pharmacie',
        telephone: info.telephone || '',
        montant: 25000,
        statut: 'paye_valide',
        code_validation: cleanCode,
        created_at: new Date().toISOString(),
      },
    };
  }

  return {
    valid: false,
    error:
      "Code à 4 chiffres invalide ou paiement non encore validé par l'administrateur.",
  };
}

export async function fetchAbonnements(
  pharmacyId?: string
): Promise<Abonnement[]> {
  try {
    const sb = getSupabaseClient();
    if (sb) {
      const { data, error } = await sb
        .from('abonnements')
        .select('*')
        .order('created_at', { ascending: false });

      if (!error && Array.isArray(data)) {
        const mapped = data.map((a: any) => ({
          ...a,
          pharmacy_id: a.pharmacy_id || a.pharmacie_id || undefined,
          pharmacie_id: a.pharmacie_id || a.pharmacy_id || undefined,
        })) as Abonnement[];

        if (pharmacyId) {
          return mapped.filter(
            (a) =>
              a.pharmacy_id === pharmacyId ||
              a.pharmacie_id === pharmacyId ||
              a.entreprise_id === pharmacyId
          );
        }
        return mapped;
      }
      if (error) {
        if (isNetworkFetchError(error)) {
          console.warn('[EFA GARDE] fetchAbonnements réseau indisponible:', error.message);
        } else {
          console.error('[EFA GARDE] fetchAbonnements error:', error.message);
        }
      }
    }
  } catch (err) {
    console.warn('fetchAbonnements error:', err);
  }
  return [];
}

/* =========================================================
   MESSAGERIE & CHAT : TABLES `public.conversations` & `public.messages`
   - INSERT / SELECT sur conversations + messages + Realtime channel
   - Pas de reload, zéro localStorage pour le contenu des messages
   ========================================================= */

export const MS_24_HOURS = 24 * 60 * 60 * 1000;

export function isMessageExpired(m: Message): boolean {
  const now = Date.now();
  const created = new Date(m.created_at).getTime();
  if (Number.isFinite(created) && now - created >= MS_24_HOURS) {
    return true;
  }
  if (m.expires_at) {
    const exp = new Date(m.expires_at).getTime();
    if (Number.isFinite(exp) && exp <= now) return true;
  }
  return false;
}

export function saveConversations(convs: Conversation[]) {
  memoryConversations = convs;
  notifyChange();
}

export function loadConversations(
  pharmacieId?: string,
  clientId?: string,
  pharmacyUserId?: string
): Conversation[] {
  const all = [...memoryConversations]
    .filter((c) => !isSelfConversation(c))
    .map((c) => {
      const pid = c.pharmacy_id || c.pharmacie_id || '';
      return {
        ...c,
        pharmacy_id: pid,
        pharmacie_id: c.pharmacie_id || pid,
      };
    });

  all.sort((a, b) => {
    const timeA = new Date(a.last_message_at || a.updated_at || a.created_at || 0).getTime();
    const timeB = new Date(b.last_message_at || b.updated_at || b.created_at || 0).getTime();
    return timeB - timeA;
  });

  if (pharmacyUserId && pharmacieId) {
    return all.filter(
      (c) =>
        c.pharmacy_user_id === pharmacyUserId ||
        c.pharmacy_user_id === pharmacieId ||
        c.pharmacy_id === pharmacieId ||
        c.pharmacie_id === pharmacieId
    );
  }
  if (pharmacieId) {
    return all.filter(
      (c) =>
        c.pharmacy_id === pharmacieId ||
        c.pharmacie_id === pharmacieId ||
        c.pharmacy_user_id === pharmacieId
    );
  }
  if (clientId) {
    return all.filter(
      (c) => c.client_id === clientId || c.admin_id === clientId
    );
  }
  return all;
}

type ChatErrorListener = (errorMessage: string) => void;
const chatErrorListeners = new Set<ChatErrorListener>();

export function subscribeChatError(fn: ChatErrorListener): () => void {
  chatErrorListeners.add(fn);
  return () => {
    chatErrorListeners.delete(fn);
  };
}

function notifyChatError(errorMessage: string) {
  chatErrorListeners.forEach((fn) => {
    try {
      fn(errorMessage);
    } catch {}
  });
}

export async function fetchConversations(
  pharmacieId?: string,
  clientId?: string,
  pharmacyUserId?: string
): Promise<Conversation[]> {
  try {
    const sb = getSupabaseClient();
    if (sb) {
      let { data, error } = await sb
        .from('conversations')
        .select('*')
        .order('last_message_at', { ascending: false });

      if (error && !isNetworkFetchError(error)) {
        const fallbackRes = await sb
          .from('conversations')
          .select('*')
          .order('created_at', { ascending: false });
        data = fallbackRes.data;
        error = fallbackRes.error;
      }

      if (error && !isNetworkFetchError(error)) {
        const noOrderRes = await sb.from('conversations').select('*');
        data = noOrderRes.data;
        error = noOrderRes.error;
      }

      if (error) {
        if (isNetworkFetchError(error)) {
          console.warn('[EFA CHAT] SELECT conversations réseau indisponible:', error.message);
          return loadConversations(pharmacieId, clientId, pharmacyUserId);
        }
        console.error('[EFA CHAT] SELECT conversations échoué:', error.message, error);
      }

      const normalized: Conversation[] = Array.isArray(data)
        ? data.map((row: any) => {
            const pid = row.pharmacy_id || row.pharmacie_id || '';
            const rawCid = row.client_id || row.admin_id;
            return {
              ...row,
              pharmacy_id: pid,
              pharmacie_id: row.pharmacie_id || pid,
              client_id: isValidUuid(rawCid)
                ? rawCid.trim()
                : ensureUuid(rawCid, `client::${row.id || pid || 'unknown'}`),
              admin_id: row.admin_id || undefined,
            };
          })
        : [];

      // Merge avec les conversations en mémoire si pas encore persistées
      const seen = new Set(normalized.map((c) => c.id));
      const merged = [...normalized];
      for (const memC of memoryConversations) {
        if (memC && memC.id && !seen.has(memC.id)) {
          merged.push(memC);
          seen.add(memC.id);
        }
      }

      // Filet de sécurité : récupérer aussi les messages récents (24h) scoped sur la pharmacie/client
      // (ou throttlé à 15s en scan global) pour éviter les scans lourds à chaque rafraîchissement.
      try {
        const nowMs = Date.now();
        const isScoped = Boolean(pharmacieId || clientId);
        if (isScoped || nowMs - lastGlobalMsgRecoveryAt >= 15000) {
          if (!isScoped) {
            lastGlobalMsgRecoveryAt = nowMs;
          }
          const cutoff24h = new Date(nowMs - MS_24_HOURS).toISOString();
          let msgQuery = sb
            .from('messages')
            .select('*')
            .gte('created_at', cutoff24h);
          const validScopePharmaId = normalizeUuidOrNull(pharmacieId);
          const validScopeClientId = normalizeUuidOrNull(clientId);
          if (validScopePharmaId) {
            msgQuery = msgQuery.or(
              `pharmacy_id.eq.${validScopePharmaId},sender_id.eq.${validScopePharmaId},receiver_id.eq.${validScopePharmaId}`
            );
          } else if (validScopeClientId) {
            msgQuery = msgQuery.or(
              `client_id.eq.${validScopeClientId},sender_id.eq.${validScopeClientId},receiver_id.eq.${validScopeClientId}`
            );
          }
          let { data: recentMsgs, error: msgFetchErr } = await msgQuery.order(
            'created_at',
            { ascending: true }
          );

          if (msgFetchErr && !isNetworkFetchError(msgFetchErr)) {
            let fbQ = sb.from('messages').select('*');
            if (validScopePharmaId) fbQ = fbQ.eq('pharmacy_id', validScopePharmaId);
            else if (validScopeClientId) fbQ = fbQ.eq('client_id', validScopeClientId);
            const fallbackMsgs = await fbQ;
            if (!fallbackMsgs.error) {
              recentMsgs = fallbackMsgs.data;
            } else if (validScopePharmaId || validScopeClientId) {
              const broadFb = await sb.from('messages').select('*').gte('created_at', cutoff24h);
              recentMsgs = broadFb.data;
            }
          }

          if (Array.isArray(recentMsgs)) {
          for (const rawM of recentMsgs as any[]) {
            const cId = rawM.conversation_id;
            if (!cId) continue;

            const existingConv = merged.find((c) => c.id === cId);
            const deducedSender = normalizeMessageSender(
              rawM.sender,
              rawM.sender_type,
              rawM.sender_id,
              [rawM.pharmacy_id, existingConv?.pharmacy_id, existingConv?.pharmacy_user_id]
            );

            const mObj: Message = {
              id: String(rawM.id || generateUuid()),
              conversation_id: cId,
              pharmacy_id: rawM.pharmacy_id || existingConv?.pharmacy_id,
              client_id: rawM.client_id || existingConv?.client_id,
              sender_id: rawM.sender_id,
              receiver_id: rawM.receiver_id,
              sender_type:
                rawM.sender_type === 'pharmacy' ? 'pharma' : rawM.sender_type || deducedSender,
              sender: deducedSender,
              texte: extractMessageBodyText(rawM),
              type: rawM.type || 'text',
              media_url: rawM.media_url,
              audio_duration: rawM.audio_duration,
              is_read: Boolean(rawM.is_read),
              created_at: rawM.created_at || new Date().toISOString(),
              expires_at: rawM.expires_at,
            };

            if (isMessageExpired(mObj)) continue;

            const curList = memoryMessages[cId] || [];
            if (!curList.some((x) => x.id === mObj.id)) {
              curList.push(mObj);
              curList.sort(
                (a, b) =>
                  new Date(a.created_at).getTime() -
                  new Date(b.created_at).getTime()
              );
              memoryMessages[cId] = curList;
            }

            const preview =
              mObj.type === 'audio'
                ? '🎤 Message vocal'
                : mObj.type === 'image'
                ? '📷 Photo'
                : mObj.texte || '';

            if (!existingConv) {
              const pId =
                rawM.pharmacy_id ||
                (deducedSender === 'pharma' ? rawM.sender_id : rawM.receiver_id) ||
                '';
              const rawClId =
                rawM.client_id ||
                (deducedSender === 'client' ? rawM.sender_id : rawM.receiver_id);
              const clId = isValidUuid(rawClId)
                ? rawClId.trim()
                : ensureUuid(rawClId, `client::${cId}`);
              if (pId || clId) {
                const synthConv: Conversation = {
                  id: cId,
                  client_id: clId,
                  pharmacy_id: pId,
                  pharmacie_id: pId,
                  pharmacy_user_id: pId,
                  last_message: preview,
                  last_message_at: mObj.created_at,
                  created_at: mObj.created_at,
                  updated_at: mObj.created_at,
                  unread_count_pharmacy: deducedSender === 'client' ? 1 : 0,
                  unread_count_client: deducedSender === 'pharma' ? 1 : 0,
                };
                merged.unshift(synthConv);
                seen.add(cId);
              }
            } else {
              const existingTime = new Date(
                existingConv.last_message_at || existingConv.updated_at || 0
              ).getTime();
              const msgTime = new Date(mObj.created_at).getTime();
              if (msgTime >= existingTime) {
                existingConv.last_message = preview || existingConv.last_message;
                existingConv.last_message_at = mObj.created_at;
                existingConv.updated_at = mObj.created_at;
              }
            }
          }
          }
        }
      } catch (msgRecoveryErr) {
        console.warn('[EFA CHAT] Recovery messages récents:', msgRecoveryErr);
      }

      memoryConversations = merged;
      notifyChange();
      return loadConversations(pharmacieId, clientId, pharmacyUserId);
    }
  } catch (err) {
    console.warn('fetchConversations error:', err);
  }
  return loadConversations(pharmacieId, clientId, pharmacyUserId);
}

const inFlightConversationInserts = new Map<string, Promise<string>>();
const persistedConversationIds = new Set<string>();

function remapConversationIdInMemory(oldId: string, newId: string, dbConv?: Partial<Conversation>) {
  if (!oldId || !newId || oldId === newId) return;
  const idx = memoryConversations.findIndex((c) => c.id === oldId);
  if (idx >= 0) {
    memoryConversations[idx] = {
      ...memoryConversations[idx],
      ...(dbConv || {}),
      id: newId,
    };
  }
  if (memoryMessages[oldId]) {
    const existingNew = memoryMessages[newId] || [];
    const seen = new Set(existingNew.map((m) => m.id));
    for (const m of memoryMessages[oldId]) {
      const migrated = { ...m, conversation_id: newId };
      if (!seen.has(migrated.id)) {
        existingNew.push(migrated);
      }
    }
    memoryMessages[newId] = existingNew;
    delete memoryMessages[oldId];
  }
}

async function ensureConversationInDB(conv: Conversation): Promise<string> {
  const safePharmacyId = normalizeUuidOrNull(conv.pharmacy_id || conv.pharmacie_id);
  const safeClientId = isSuperAdminId(conv.client_id)
    ? SUPER_ADMIN_UUID
    : normalizeUuidOrNull(conv.client_id);

  if (!safePharmacyId || !safeClientId) {
    console.warn('[EFA CHAT] ensureConversationInDB ignoré : UUID pharmacy_id ou client_id manquant.', {
      pharmacy_id: conv.pharmacy_id || conv.pharmacie_id || null,
      client_id: conv.client_id || null,
    });
    return normalizeUuidOrNull(conv.id) || '';
  }

  const safeConvId =
    normalizeUuidOrNull(conv.id) ||
    deterministicUuidFromSeed(`${safePharmacyId}::${safeClientId}`);
  const safePharmacyUserId =
    normalizeUuidOrNull(conv.pharmacy_user_id) || safePharmacyId;
  const safeAdminId = conv.admin_id
    ? isSuperAdminId(conv.admin_id)
      ? SUPER_ADMIN_UUID
      : normalizeUuidOrNull(conv.admin_id)
    : null;

  if (
    !safeAdminId &&
    !isSuperAdminId(safeClientId) &&
    isSelfChatAttempt(safeClientId, safePharmacyId, safePharmacyUserId, 'pharma')
  ) {
    return safeConvId;
  }

  if (persistedConversationIds.has(safeConvId)) return safeConvId;
  const existingPromise = inFlightConversationInserts.get(safeConvId);
  if (existingPromise) {
    return existingPromise;
  }

  const p = (async (): Promise<string> => {
    try {
      const sb = getSupabaseClient();
      if (!sb) return safeConvId;

      // 1) Vérifie si cet ID existe déjà en DB
      const { data: byIdRow } = await sb
        .from('conversations')
        .select('id')
        .eq('id', safeConvId)
        .limit(1)
        .maybeSingle();

      if (byIdRow?.id) {
        persistedConversationIds.add(byIdRow.id);
        return byIdRow.id;
      }

      // 2) Vérifie si une conversation existe déjà pour (client_id, pharmacy_id)
      if (isValidUuid(safeClientId) && isValidUuid(safePharmacyId)) {
        const { data: byPairRows } = await sb
          .from('conversations')
          .select('*')
          .eq('client_id', safeClientId)
          .or(
            `pharmacy_id.eq.${safePharmacyId},pharmacie_id.eq.${safePharmacyId}`
          )
          .limit(1);

        if (Array.isArray(byPairRows) && byPairRows.length > 0 && byPairRows[0]?.id) {
          const existingDbConv = byPairRows[0];
          persistedConversationIds.add(existingDbConv.id);
          if (existingDbConv.id !== safeConvId) {
            remapConversationIdInMemory(safeConvId, existingDbConv.id, existingDbConv);
          }
          return existingDbConv.id;
        }
      }

      const fullRow: Record<string, any> = {
        id: safeConvId,
        client_id: safeClientId,
        pharmacy_id: safePharmacyId,
        pharmacie_id: safePharmacyId,
        pharmacy_user_id: safePharmacyUserId,
        last_message: conv.last_message || '',
        last_message_at: conv.last_message_at || conv.created_at,
        unread_count_pharmacy: conv.unread_count_pharmacy || 0,
        unread_count_client: conv.unread_count_client || 0,
        is_blocked: Boolean(conv.is_blocked),
        is_reported: Boolean(conv.is_reported),
        created_at: conv.created_at,
        updated_at: conv.updated_at,
      };
      if (safeAdminId) {
        fullRow.admin_id = safeAdminId;
      }

      let { error } = await sb
        .from('conversations')
        .upsert([fullRow], { onConflict: 'id' });

      if (
        error &&
        error.code !== '23505' &&
        !error.message?.includes('duplicate')
      ) {
        console.warn(
          '[EFA CHAT] UPSERT conversations complet échoué, tentative core:',
          error.message
        );
        const coreRes = await sb.from('conversations').upsert(
          [
            {
              id: safeConvId,
              client_id: safeClientId,
              pharmacy_id: safePharmacyId,
              pharmacy_user_id: safePharmacyUserId,
              last_message: conv.last_message || '',
              last_message_at: conv.last_message_at || conv.created_at,
              created_at: conv.created_at,
              updated_at: conv.updated_at,
            },
          ],
          { onConflict: 'id' }
        );
        error = coreRes.error;
      }

      if (
        error &&
        error.code !== '23505' &&
        !error.message?.includes('duplicate')
      ) {
        const minRes = await sb.from('conversations').insert([
          {
            id: safeConvId,
            client_id: safeClientId,
            pharmacy_id: safePharmacyId,
            last_message: conv.last_message || '',
            created_at: conv.created_at,
          },
        ]);
        error = minRes.error;
      }

      if (
        error &&
        error.code !== '23505' &&
        !error.message?.includes('duplicate')
      ) {
        // Fallback si DB génère elle-même un UUID par défaut
        const noIdRes = await sb
          .from('conversations')
          .insert([
            {
              client_id: safeClientId,
              pharmacy_id: safePharmacyId,
              last_message: conv.last_message || '',
            },
          ])
          .select('id')
          .single();
        if (!noIdRes.error && noIdRes.data?.id) {
          persistedConversationIds.add(noIdRes.data.id);
          remapConversationIdInMemory(safeConvId, noIdRes.data.id);
          return noIdRes.data.id;
        }
        error = noIdRes.error || error;
      }

      if (
        !error ||
        error.code === '23505' ||
        error.message?.includes('duplicate')
      ) {
        persistedConversationIds.add(safeConvId);
      } else {
        console.error('[EFA CHAT] INSERT conversations échoué:', error.message, error);
      }
      return safeConvId;
    } catch (err) {
      console.warn('[EFA CHAT] ensureConversationInDB warning:', err);
      return safeConvId;
    } finally {
      inFlightConversationInserts.delete(safeConvId);
    }
  })();

  inFlightConversationInserts.set(safeConvId, p);
  return p;
}

export function getOrCreateConversation(
  clientId: string,
  pharmacieId: string,
  pharmacyUserId?: string,
  callerRole: 'client' | 'pharma' | 'admin' = 'client'
): Conversation {
  const safeClientId = isValidUuid(clientId)
    ? clientId.trim()
    : isSuperAdminId(clientId)
    ? SUPER_ADMIN_UUID
    : getOrCreateClientId();
  const safePharmacyId = isValidUuid(pharmacieId)
    ? pharmacieId.trim()
    : ensureUuid(pharmacieId, `pharma::${pharmacieId || 'default'}`);
  const safePharmacyUserId = isValidUuid(pharmacyUserId)
    ? pharmacyUserId.trim()
    : safePharmacyId;

  if (isSelfChatAttempt(safeClientId, safePharmacyId, safePharmacyUserId, callerRole)) {
    throw new Error('auto-chat interdit');
  }

  const existing = memoryConversations.find(
    (c) =>
      c.client_id === safeClientId &&
      (c.pharmacy_id === safePharmacyId || c.pharmacie_id === safePharmacyId)
  );

  if (existing) {
    if (safePharmacyUserId && !existing.pharmacy_user_id) {
      existing.pharmacy_user_id = safePharmacyUserId;
      notifyChange();
    }
    void ensureConversationInDB(existing);
    return existing;
  }

  const now = new Date().toISOString();
  const sharedConvId = deterministicUuidFromSeed(`${safePharmacyId}::${safeClientId}`);
  const newConv: Conversation = {
    id: sharedConvId,
    client_id: safeClientId,
    pharmacy_id: safePharmacyId,
    pharmacie_id: safePharmacyId,
    pharmacy_user_id: safePharmacyUserId,
    last_message: '',
    last_message_at: now,
    unread_count_pharmacy: 0,
    unread_count_client: 0,
    is_blocked: false,
    is_reported: false,
    created_at: now,
    updated_at: now,
  };

  memoryConversations.unshift(newConv);

  // INSERT direct dans public.conversations
  void ensureConversationInDB(newConv);

  if (!isSuperAdminId(safeClientId)) {
    try {
      recordClientContact(safePharmacyId, 'chat', {
        clientId: safeClientId,
        conversationId: sharedConvId,
      });
    } catch {}
  }

  notifyChange();
  return newConv;
}

/**
 * Résout ou crée de façon réciproque la conversation unique (client_id, pharmacy_id) dans Supabase :
 * garantit que client et pharmacie utilisent exactement le même `conversation_id`.
 */
export async function resolveOrCreateConversation(
  clientId: string,
  pharmacieId: string,
  pharmacyUserId?: string
): Promise<Conversation> {
  const safeClientId = isValidUuid(clientId)
    ? clientId.trim()
    : await resolveClientUuid();
  const safePharmacyId = isValidUuid(pharmacieId)
    ? pharmacieId.trim()
    : ensureUuid(pharmacieId, `pharma::${pharmacieId || 'default'}`);
  const safePharmacyUserId = isValidUuid(pharmacyUserId)
    ? pharmacyUserId.trim()
    : safePharmacyId;

  if (isSelfChatAttempt(safeClientId, safePharmacyId, safePharmacyUserId, 'client')) {
    throw new Error('auto-chat interdit');
  }

  try {
    const sb = getSupabaseClient();
    if (sb) {
      let { data, error } = await sb
        .from('conversations')
        .select('*')
        .eq('client_id', safeClientId)
        .or(`pharmacy_id.eq.${safePharmacyId},pharmacie_id.eq.${safePharmacyId}`)
        .order('last_message_at', { ascending: false })
        .limit(1);

      if (error) {
        const fb = await sb
          .from('conversations')
          .select('*')
          .eq('client_id', safeClientId)
          .eq('pharmacy_id', safePharmacyId)
          .limit(1);
        data = fb.data;
        error = fb.error;
      }

      if (!error && Array.isArray(data) && data.length > 0) {
        const row: any = data[0];
        const pid = row.pharmacy_id || row.pharmacie_id || safePharmacyId;
        const dbConv: Conversation = {
          ...row,
          pharmacy_id: pid,
          pharmacie_id: row.pharmacie_id || pid,
          pharmacy_user_id: row.pharmacy_user_id || safePharmacyUserId || pid,
        };
        persistedConversationIds.add(dbConv.id);
        const idx = memoryConversations.findIndex((c) => c.id === dbConv.id);
        if (idx >= 0) {
          memoryConversations[idx] = dbConv;
        } else {
          memoryConversations.unshift(dbConv);
        }
        notifyChange();
        return dbConv;
      }
    }
  } catch (err) {
    console.warn('[EFA CHAT] resolveOrCreateConversation lookup warning:', err);
  }

  const conv = getOrCreateConversation(safeClientId, safePharmacyId, safePharmacyUserId);
  const confirmedId = await ensureConversationInDB(conv);
  if (confirmedId && confirmedId !== conv.id) {
    const updated = memoryConversations.find((c) => c.id === confirmedId);
    if (updated) return updated;
  }
  return conv;
}

export function getOrCreateSuperAdminConversation(
  pharmacieId: string,
  adminId = SUPER_ADMIN_UUID
): Conversation {
  const safeAdminId = isSuperAdminId(adminId)
    ? SUPER_ADMIN_UUID
    : ensureUuid(adminId, `admin::${adminId}`);
  const safePharmacyId = ensureUuid(
    pharmacieId,
    `pharma::${pharmacieId || 'default'}`
  );

  const existing = memoryConversations.find(
    (c) =>
      (c.pharmacy_id === safePharmacyId || c.pharmacie_id === safePharmacyId) &&
      (isSuperAdminId(c.client_id) || isSuperAdminId(c.admin_id) || Boolean(c.admin_id))
  );

  if (existing) {
    void ensureConversationInDB(existing);
    return existing;
  }

  const now = new Date().toISOString();
  const newConv: Conversation = {
    id: deterministicUuidFromSeed(`${safePharmacyId}::super-admin`),
    client_id: safeAdminId,
    admin_id: safeAdminId,
    pharmacy_id: safePharmacyId,
    pharmacie_id: safePharmacyId,
    pharmacy_user_id: safePharmacyId,
    last_message: '',
    last_message_at: now,
    unread_count_pharmacy: 0,
    unread_count_client: 0,
    is_blocked: false,
    is_reported: false,
    created_at: now,
    updated_at: now,
  };

  memoryConversations.unshift(newConv);
  void ensureConversationInDB(newConv);
  notifyChange();
  return newConv;
}

export function loadMessages(conversationId: string): Message[] {
  const list = memoryMessages[conversationId] || [];
  return list.filter((m) => !isMessageExpired(m));
}

export async function fetchMessages(
  conversationId: string
): Promise<Message[]> {
  const safeConversationId = normalizeUuidOrNull(conversationId);
  if (!safeConversationId) {
    return [];
  }

  try {
    const sb = getSupabaseClient();
    if (sb) {
      const cutoff24h = new Date(Date.now() - MS_24_HOURS).toISOString();
      let { data, error } = await sb
        .from('messages')
        .select('*')
        .eq('conversation_id', safeConversationId)
        .gte('created_at', cutoff24h)
        .order('created_at', { ascending: true });

      if (error && !isNetworkFetchError(error)) {
        const fallback = await sb
          .from('messages')
          .select('*')
          .eq('conversation_id', safeConversationId)
          .order('created_at', { ascending: true });
        data = fallback.data;
        error = fallback.error;
      }

      if (error && !isNetworkFetchError(error)) {
        const minFb = await sb
          .from('messages')
          .select('*')
          .eq('conversation_id', safeConversationId);
        data = minFb.data;
        error = minFb.error;
      }

      if (error) {
        if (isNetworkFetchError(error)) {
          console.warn('[EFA CHAT] fetchMessages réseau indisponible:', error.message);
        } else {
          console.error('[EFA CHAT] fetchMessages error:', error.message, error);
        }
      }

      if (!error && Array.isArray(data)) {
        const conv = memoryConversations.find((c) => c.id === conversationId);
        const msgs = (data as any[])
          .map((m) => {
            const deducedSender = normalizeMessageSender(
              m.sender,
              m.sender_type,
              m.sender_id,
              [m.pharmacy_id, conv?.pharmacy_id, conv?.pharmacy_user_id]
            );
            return {
              ...m,
              pharmacy_id: m.pharmacy_id || conv?.pharmacy_id,
              client_id: m.client_id || conv?.client_id,
              sender_type: m.sender_type === 'pharmacy' ? 'pharma' : m.sender_type || deducedSender,
              sender: deducedSender,
              texte: extractMessageBodyText(m),
            };
          })
          .filter((m) => !isMessageExpired(m))
          .sort(
            (a, b) =>
              new Date(a.created_at).getTime() - new Date(b.created_at).getTime()
          ) as Message[];
        // Préserver les bulles optimistes en cours d'envoi / récentes (< 15s) pour zéro clignotement
        const prevLocal = memoryMessages[conversationId] || [];
        const dbIds = new Set(msgs.map((m) => m.id));
        const nowMs = Date.now();
        for (const localMsg of prevLocal) {
          if (dbIds.has(localMsg.id)) continue;
          const ageMs = nowMs - new Date(localMsg.created_at).getTime();
          if (
            localMsg.delivery_status === 'sending' ||
            localMsg.delivery_status === 'error' ||
            localMsg.media_url?.startsWith('blob:') ||
            (Number.isFinite(ageMs) && ageMs < 15000)
          ) {
            msgs.push(localMsg);
          }
        }
        msgs.sort(
          (a, b) =>
            new Date(a.created_at).getTime() - new Date(b.created_at).getTime()
        );
        memoryMessages[conversationId] = msgs;
        notifyChange();
        return msgs;
      }
    }
  } catch (err) {
    console.warn('fetchMessages error:', err);
  }
  return loadMessages(conversationId);
}

export function addMessage(
  conversationId: string,
  sender: 'client' | 'pharma' | 'admin',
  texteInput: string,
  mediaOptions?: {
    idOverride?: string;
    delivery_status?: 'sending' | 'sent' | 'error';
    type?: 'text' | 'image' | 'audio';
    media_url?: string;
    audio_duration?: number;
    senderId?: string;
    receiverId?: string;
    pharmacyId?: string;
    clientId?: string;
    senderType?: 'client' | 'pharma' | 'admin' | 'system';
  }
): Message {
  // Protection Mass Assignment sur les options de message
  if (mediaOptions && typeof mediaOptions === 'object') {
    const allowCheck = validateAllowlistedFields<Record<string, any>>(
      mediaOptions as Record<string, any>,
      CHAT_MESSAGE_ALLOWED_FIELDS
    );
    if (!allowCheck.ok) {
      void recordAuditEvent({
        action: 'MASS_ASSIGNMENT_ATTEMPT',
        actor_role: sender === 'admin' ? 'SUPER_ADMIN' : sender.toUpperCase(),
        target_id: normalizeUuidOrNull(conversationId),
        target_type: 'chat_message',
        new_value: { rejected_keys: allowCheck.rejectedKeys },
      });
      throw new Error(
        `Champs non autorisés dans le message (${allowCheck.rejectedKeys.join(', ')}).`
      );
    }
  }

  const cleanIncomingConvId = normalizeUuidOrNull(conversationId);
  let cIdx = cleanIncomingConvId
    ? memoryConversations.findIndex((c) => c.id === cleanIncomingConvId)
    : -1;
  let conv = cIdx !== -1 ? memoryConversations[cIdx] : null;

  const resolvedPharmacyId =
    normalizeUuidOrNull(mediaOptions?.pharmacyId) ||
    normalizeUuidOrNull(conv?.pharmacy_id) ||
    normalizeUuidOrNull(conv?.pharmacie_id) ||
    normalizeUuidOrNull(conv?.pharmacy_user_id) ||
    (sender === 'pharma'
      ? normalizeUuidOrNull(mediaOptions?.senderId)
      : normalizeUuidOrNull(mediaOptions?.receiverId));

  if (!resolvedPharmacyId) {
    throw new Error("Pharmacie destinataire invalide ou manquante pour l'envoi du message.");
  }

  const rawClientCandidate =
    mediaOptions?.clientId ||
    conv?.client_id ||
    conv?.admin_id ||
    (sender === 'client' ? mediaOptions?.senderId : mediaOptions?.receiverId);

  const resolvedClientId =
    isSuperAdminId(rawClientCandidate) || sender === 'admin'
      ? SUPER_ADMIN_UUID
      : normalizeUuidOrNull(rawClientCandidate) ||
        (sender === 'client' ? getOrCreateClientId() : null);

  if (!resolvedClientId) {
    throw new Error("Identifiant client invalide ou manquant pour l'envoi du message.");
  }

  // Si conversationId est vide/absent, résoudre ou créer d'abord la conversation avec un vrai UUID
  let safeConversationId = cleanIncomingConvId;
  if (!safeConversationId) {
    const existingOrCreated =
      sender === 'admin' || isSuperAdminId(resolvedClientId)
        ? getOrCreateSuperAdminConversation(resolvedPharmacyId, resolvedClientId)
        : getOrCreateConversation(
            resolvedClientId,
            resolvedPharmacyId,
            normalizeUuidOrNull(conv?.pharmacy_user_id) || resolvedPharmacyId,
            sender
          );
    safeConversationId = existingOrCreated.id;
    cIdx = memoryConversations.findIndex((c) => c.id === safeConversationId);
    conv = cIdx !== -1 ? memoryConversations[cIdx] : existingOrCreated;
  }

  if (!isValidUuid(safeConversationId)) {
    throw new Error('Identifiant de conversation invalide.');
  }

  // 1. Vérification Anti-Harcèlement / Blocage
  if (conv && conv.is_blocked) {
    if (conv.blocked_by_type === 'pharmacy' && sender === 'client') {
      throw new Error('Vous avez été bloqué par cette pharmacie.');
    }
    if (conv.blocked_by_type === 'client' && sender === 'pharma') {
      throw new Error('Cette conversation a été bloquée par le client.');
    }
  }

  const trimmedTexte = sanitizePlainText(texteInput ?? '');
  const safeTexte =
    trimmedTexte ||
    (mediaOptions?.type === 'image'
      ? '[image]'
      : mediaOptions?.type === 'audio'
      ? '🎤 Message vocal'
      : '');
  if (!safeTexte) {
    throw new Error('Le message ne peut pas être vide.');
  }

  const list = (memoryMessages[safeConversationId] || []).filter(
    (m) => !isMessageExpired(m)
  );

  const createdAt = new Date().toISOString();
  const expiresAt = new Date(Date.now() + MS_24_HOURS).toISOString();

  const rawSenderCandidate =
    mediaOptions?.senderId ||
    (sender === 'admin'
      ? conv?.admin_id || SUPER_ADMIN_UUID
      : sender === 'client'
      ? resolvedClientId
      : resolvedPharmacyId);

  const senderId =
    isSuperAdminId(rawSenderCandidate) || sender === 'admin'
      ? SUPER_ADMIN_UUID
      : normalizeUuidOrNull(rawSenderCandidate) ||
        (sender === 'client' ? resolvedClientId : resolvedPharmacyId);

  const rawReceiverCandidate =
    mediaOptions?.receiverId ||
    (sender === 'pharma'
      ? resolvedClientId
      : conv?.pharmacy_user_id || resolvedPharmacyId);

  const receiverId =
    isSuperAdminId(rawReceiverCandidate)
      ? SUPER_ADMIN_UUID
      : normalizeUuidOrNull(rawReceiverCandidate) ||
        (sender === 'pharma' ? resolvedClientId : resolvedPharmacyId);

  if (
    sender !== 'admin' &&
    !isSuperAdminId(resolvedClientId) &&
    !conv?.admin_id
  ) {
    if (
      senderId === receiverId ||
      isSelfChatAttempt(
        resolvedClientId,
        resolvedPharmacyId,
        conv?.pharmacy_user_id,
        sender
      )
    ) {
      throw new Error('auto-chat interdit : Vous ne pouvez pas vous écrire à vous-même.');
    }

    const targetPharma = memoryPharmacies.find(
      (p) =>
        p.id === resolvedPharmacyId ||
        p.id === conv?.pharmacy_id ||
        p.id === conv?.pharmacie_id
    );
    if (targetPharma && !isPharmacyChatSubscriptionActive(targetPharma)) {
      throw new Error(
        'Messagerie verrouillée : cette pharmacie est en mode AFFICHAGE SIMPLE (abonnement actif requis).'
      );
    }
    if (
      sender === 'client' &&
      targetPharma &&
      !Boolean(targetPharma.is_garde ?? targetPharma.is_online)
    ) {
      throw new Error(
        "Cette pharmacie n'est pas de garde actuellement, vous ne pouvez pas lui écrire."
      );
    }
  }

  const msgUuid =
    mediaOptions?.idOverride && isValidUuid(mediaOptions.idOverride)
      ? mediaOptions.idOverride.trim()
      : generateUuid();

  const newMsg: Message = {
    id: msgUuid,
    conversation_id: safeConversationId,
    pharmacy_id: resolvedPharmacyId,
    client_id: resolvedClientId,
    sender_id: senderId,
    receiver_id: receiverId,
    sender_type: mediaOptions?.senderType || sender,
    sender,
    texte: safeTexte,
    type: mediaOptions?.type || 'text',
    media_url: mediaOptions?.media_url,
    audio_duration: mediaOptions?.audio_duration,
    delivery_status: mediaOptions?.delivery_status || 'sent',
    is_read: false,
    created_at: createdAt,
    expires_at: expiresAt,
  };

  const todayForStat = createdAt.slice(0, 10);
  const hadClientMsgToday = list.some(
    (m) => m.sender === 'client' && (m.created_at || '').slice(0, 10) === todayForStat
  );

  const existingMsgIdx = list.findIndex((m) => m.id === msgUuid);
  if (existingMsgIdx >= 0) {
    list[existingMsgIdx] = { ...list[existingMsgIdx], ...newMsg };
  } else {
    list.push(newMsg);
  }
  memoryMessages[safeConversationId] = list;

  // 2. Mettre à jour last_message, last_message_at et incrémenter unread count
  const summary =
    mediaOptions?.type === 'audio'
      ? '🎤 Message vocal'
      : mediaOptions?.type === 'image'
      ? '📷 Photo'
      : safeTexte;

  if (cIdx !== -1) {
    memoryConversations[cIdx].last_message = summary;
    memoryConversations[cIdx].last_message_at = createdAt;
    memoryConversations[cIdx].updated_at = createdAt;

    if (sender === 'client' || sender === 'admin') {
      memoryConversations[cIdx].unread_count_pharmacy =
        (memoryConversations[cIdx].unread_count_pharmacy || 0) + 1;
    } else {
      memoryConversations[cIdx].unread_count_client =
        (memoryConversations[cIdx].unread_count_client || 0) + 1;
    }
  }

  if (
    sender === 'client' &&
    !isSuperAdminId(resolvedClientId) &&
    !conv?.admin_id &&
    resolvedPharmacyId &&
    !hadClientMsgToday
  ) {
    try {
      recordClientContact(resolvedPharmacyId, 'chat', {
        clientId: resolvedClientId,
        conversationId: safeConversationId,
      });
    } catch {}
  }

  // 3. Diffuser sur BroadcastChannel pour son & vibreur instantanés
  if (realtimeBus) {
    try {
      realtimeBus.postMessage({
        type: 'NEW_MESSAGE',
        message: newMsg,
        conversationId: safeConversationId,
        receiverId,
        sender,
        texte: safeTexte,
      });
    } catch {}
  }

  // 4. Synchronisation Supabase : garantir `conversations` puis INSERT `messages`
  //    avec UNIQUEMENT des UUID valides ou null (JAMAIS de chaîne vide "")
  void (async () => {
    try {
      const sb = getSupabaseClient();
      if (!sb) {
        console.error('[EFA CHAT] Client Supabase indisponible pour INSERT messages.');
        return;
      }

      let dbClientId = resolvedClientId;
      let dbSenderId = normalizeUuidOrNull(newMsg.sender_id) || senderId;
      if (sender === 'client') {
        try {
          const { data: authData } = await sb.auth.getUser();
          if (authData?.user?.id && isValidUuid(authData.user.id)) {
            authenticatedClientUuid = authData.user.id.trim();
            dbClientId = authenticatedClientUuid;
            dbSenderId = authenticatedClientUuid;
            if (typeof window !== 'undefined') {
              localStorage.setItem('client_id', authenticatedClientUuid);
              localStorage.setItem('efa_client_id', authenticatedClientUuid);
            }
          }
        } catch {
          // invité : on garde l'UUID généré
        }
      }

      const finalClientId = isSuperAdminId(dbClientId)
        ? SUPER_ADMIN_UUID
        : normalizeUuidOrNull(dbClientId);
      const finalSenderId = isSuperAdminId(dbSenderId)
        ? SUPER_ADMIN_UUID
        : normalizeUuidOrNull(dbSenderId);
      const finalPharmacyId = normalizeUuidOrNull(resolvedPharmacyId);
      const finalReceiverId = isSuperAdminId(newMsg.receiver_id)
        ? SUPER_ADMIN_UUID
        : normalizeUuidOrNull(newMsg.receiver_id);

      if (!finalClientId || !finalSenderId || !finalPharmacyId || !finalReceiverId) {
        notifyChatError("Impossible d'envoyer le message : identifiant UUID invalide.");
        return;
      }

      if (
        sender !== 'admin' &&
        !isSuperAdminId(finalClientId) &&
        !conv?.admin_id &&
        (finalSenderId === finalReceiverId ||
          isSelfChatAttempt(
            finalClientId,
            finalPharmacyId,
            conv?.pharmacy_user_id,
            sender
          ))
      ) {
        return;
      }

      const safeConvPharmacyUserId =
        normalizeUuidOrNull(conv?.pharmacy_user_id) || finalPharmacyId;
      const convToEnsure: Conversation = conv
        ? {
            ...conv,
            id: safeConversationId,
            client_id: finalClientId,
            pharmacy_id: finalPharmacyId,
            pharmacie_id: finalPharmacyId,
            pharmacy_user_id: safeConvPharmacyUserId,
          }
        : {
            id: safeConversationId,
            client_id: finalClientId,
            pharmacy_id: finalPharmacyId,
            pharmacie_id: finalPharmacyId,
            pharmacy_user_id: safeConvPharmacyUserId,
            last_message: summary,
            last_message_at: createdAt,
            unread_count_pharmacy: sender === 'client' ? 1 : 0,
            unread_count_client: sender === 'pharma' ? 1 : 0,
            created_at: createdAt,
            updated_at: createdAt,
          };

      const rawTargetConvId = await ensureConversationInDB(convToEnsure);
      const targetConvId = normalizeUuidOrNull(rawTargetConvId) || safeConversationId;
      const finalMsgId = normalizeUuidOrNull(newMsg.id) || generateUuid();

      if (!isValidUuid(targetConvId)) {
        notifyChatError("Impossible de créer la conversation avant l'envoi du message.");
        return;
      }

      const normalizedSenderType =
        newMsg.sender_type === ('pharmacy' as any) ? 'pharma' : newMsg.sender_type;
      const fullMsgRow: Record<string, any> = {
        id: finalMsgId,
        conversation_id: targetConvId,
        sender_id: finalSenderId,
        pharmacy_id: finalPharmacyId,
        client_id: finalClientId,
        receiver_id: finalReceiverId,
        sender_type: normalizedSenderType,
        sender: newMsg.sender,
        texte: safeTexte,
        text: safeTexte,
        content: safeTexte,
        type: newMsg.type,
        media_url: newMsg.media_url || null,
        audio_duration: newMsg.audio_duration || null,
        is_read: false,
        created_at: newMsg.created_at,
        expires_at: newMsg.expires_at,
      };

      let msgErr: any = null;
      const insertCandidate: Record<string, any> = { ...fullMsgRow };
      for (let attempt = 0; attempt < 8; attempt++) {
        const res = await sb.from('messages').insert([insertCandidate]);
        msgErr = res.error;
        if (!msgErr) break;
        const errMsg = String(msgErr.message || '');
        const missingMatch =
          errMsg.match(/Could not find the ['"]?([a-zA-Z0-9_]+)['"]? column/i) ||
          errMsg.match(/column ['"]?([a-zA-Z0-9_]+)['"]? of relation/i);
        const missingCol = missingMatch?.[1];
        if (
          missingCol &&
          missingCol in insertCandidate &&
          !['conversation_id', 'sender_id'].includes(missingCol)
        ) {
          delete insertCandidate[missingCol];
          continue;
        }
        break;
      }

      if (msgErr) {
        console.warn(
          '[EFA CHAT] INSERT messages complet échoué, tentative core:',
          msgErr.message
        );
        const coreMsgRes = await sb.from('messages').insert([
          {
            id: finalMsgId,
            conversation_id: targetConvId,
            sender_id: finalSenderId,
            pharmacy_id: finalPharmacyId,
            client_id: finalClientId,
            receiver_id: finalReceiverId,
            sender: newMsg.sender,
            texte: safeTexte,
            text: safeTexte,
            content: safeTexte,
            type: newMsg.type,
            created_at: newMsg.created_at,
          },
        ]);
        msgErr = coreMsgRes.error;
      }

      if (msgErr) {
        console.warn('[EFA CHAT] Tentative 3 INSERT messages (compat text/content):', msgErr.message);
        const res3 = await sb.from('messages').insert([
          {
            conversation_id: targetConvId,
            sender_id: finalSenderId,
            pharmacy_id: finalPharmacyId,
            client_id: finalClientId,
            sender: newMsg.sender,
            text: safeTexte,
            content: safeTexte,
            created_at: newMsg.created_at,
          },
        ]);
        msgErr = res3.error;
      }

      if (msgErr) {
        console.warn('[EFA CHAT] Tentative 4 INSERT messages strict:', msgErr.message);
        const res4 = await sb.from('messages').insert([
          {
            conversation_id: targetConvId,
            sender_id: finalSenderId,
            content: safeTexte,
          },
        ]);
        msgErr = res4.error;
      }

      if (msgErr) {
        console.error('[EFA CHAT] ECHEC DEFINITIF INSERT messages Supabase:', {
          code: msgErr.code,
          message: msgErr.message,
          details: msgErr.details,
          hint: msgErr.hint,
          conversation_id: targetConvId,
          sender_id: finalSenderId,
          pharmacy_id: finalPharmacyId,
          client_id: finalClientId,
          receiver_id: finalReceiverId,
        });
        const fullErrInfo = [
          msgErr.message,
          msgErr.code ? `code=${msgErr.code}` : '',
          msgErr.details ? `details=${msgErr.details}` : '',
        ]
          .filter(Boolean)
          .join(' | ');
        notifyChatError(`Erreur envoi message (${fullErrInfo})`);
      }

      const updateFields: Record<string, any> = {
        last_message: conv?.last_message || summary,
        last_message_at: conv?.last_message_at || createdAt,
        unread_count_pharmacy: conv?.unread_count_pharmacy ?? (sender === 'client' ? 1 : 0),
        unread_count_client: conv?.unread_count_client ?? (sender === 'pharma' ? 1 : 0),
        updated_at: conv?.updated_at || createdAt,
      };
      let { error: convUpdateErr } = await sb
        .from('conversations')
        .update(updateFields)
        .eq('id', targetConvId);
      if (convUpdateErr) {
        const minUpd = await sb
          .from('conversations')
          .update({
            last_message: conv?.last_message || summary,
            updated_at: conv?.updated_at || createdAt,
          })
          .eq('id', targetConvId);
        convUpdateErr = minUpd.error;
      }
      if (convUpdateErr) {
        console.warn('[EFA CHAT] UPDATE conversations:', convUpdateErr.message);
      }

      if (msgErr) {
        const curMsgs = memoryMessages[safeConversationId] || [];
        const failedIdx = curMsgs.findIndex((m) => m.id === finalMsgId || m.id === newMsg.id);
        if (failedIdx >= 0) {
          curMsgs[failedIdx] = { ...curMsgs[failedIdx], delivery_status: 'error' };
          notifyChange();
        }
      } else {
        const curMsgs = memoryMessages[safeConversationId] || [];
        const okIdx = curMsgs.findIndex((m) => m.id === finalMsgId || m.id === newMsg.id);
        if (okIdx >= 0 && curMsgs[okIdx].delivery_status !== 'sent') {
          curMsgs[okIdx] = { ...curMsgs[okIdx], delivery_status: 'sent' };
          notifyChange();
        }
      }
    } catch (err: any) {
      console.error('[EFA CHAT] addMessage Supabase exception:', err);
      notifyChatError(`Erreur réseau chat : ${err?.message || 'échec envoi'}`);
    }
  })();

  notifyChange();
  return newMsg;
}

export function markConversationAsRead(
  conversationId: string,
  readerType: 'pharma' | 'client' | 'admin',
  readerId?: string
) {
  const cIdx = memoryConversations.findIndex((c) => c.id === conversationId);
  if (cIdx !== -1) {
    if (readerType === 'pharma') {
      memoryConversations[cIdx].unread_count_pharmacy = 0;
    } else {
      memoryConversations[cIdx].unread_count_client = 0;
    }
  }

  const msgs = memoryMessages[conversationId] || [];
  for (const m of msgs) {
    if (!m.is_read) {
      if (
        readerType === 'pharma' &&
        (m.sender === 'client' || m.sender === 'admin' || m.receiver_id === readerId)
      ) {
        m.is_read = true;
      } else if (
        (readerType === 'client' || readerType === 'admin') &&
        (m.sender === 'pharma' || m.receiver_id === readerId)
      ) {
        m.is_read = true;
      }
    }
  }

  try {
    const sb = getSupabaseClient();
    if (sb && isValidUuid(conversationId)) {
      const updateData =
        readerType === 'pharma'
          ? { unread_count_pharmacy: 0 }
          : { unread_count_client: 0 };
      sb.from('conversations')
        .update(updateData)
        .eq('id', conversationId)
        .then(
          () => {},
          () => {}
        );

      if (readerId && (isValidUuid(readerId) || isSuperAdminId(readerId))) {
        const safeReaderId = isSuperAdminId(readerId) ? SUPER_ADMIN_UUID : readerId.trim();
        sb.from('messages')
          .update({ is_read: true })
          .eq('conversation_id', conversationId)
          .eq('receiver_id', safeReaderId)
          .then(
            () => {},
            () => {}
          );
      }
    }
  } catch {}

  notifyChange();
}

export function blockConversation(
  conversationId: string,
  blockerId: string,
  blockerType: 'pharmacy' | 'client',
  isReported: boolean,
  reportDetails?: { reason: string; description?: string }
): Conversation | null {
  const safeConvId = normalizeUuidOrNull(conversationId);
  if (!safeConvId) return null;

  const cIdx = memoryConversations.findIndex((c) => c.id === safeConvId);
  if (cIdx === -1) return null;

  const safeBlockerId = isSuperAdminId(blockerId)
    ? SUPER_ADMIN_UUID
    : normalizeUuidOrNull(blockerId);

  const now = new Date().toISOString();
  memoryConversations[cIdx].is_blocked = true;
  memoryConversations[cIdx].blocked_by = safeBlockerId || undefined;
  memoryConversations[cIdx].blocked_by_type = blockerType;
  memoryConversations[cIdx].blocked_at = now;
  memoryConversations[cIdx].is_reported = Boolean(isReported);
  memoryConversations[cIdx].updated_at = now;

  if (isReported && reportDetails) {
    const sigId =
      'sig-' + Date.now() + '-' + Math.random().toString(36).substring(2, 6);
    const reportedId =
      blockerType === 'pharmacy'
        ? memoryConversations[cIdx].client_id
        : memoryConversations[cIdx].pharmacy_id;

    const ph = memoryPharmacies.find(
      (p) => p.id === memoryConversations[cIdx].pharmacy_id
    );

    const newSignalement: Signalement = {
      id: sigId,
      conversation_id: safeConvId,
      reporter_id: safeBlockerId || '',
      reported_id: reportedId,
      reason: reportDetails.reason,
      description: reportDetails.description,
      status: 'pending',
      created_at: now,
      pharmacy_nom: ph?.nom || 'Pharmacie',
      client_nom: memoryConversations[cIdx].client_id,
    };

    memorySignalements.unshift(newSignalement);

    try {
      const sb = getSupabaseClient();
      if (sb) {
        sb.from('signalements')
          .insert({
            ...newSignalement,
            reporter_id: safeBlockerId,
            reported_id: normalizeUuidOrNull(reportedId),
          })
          .then(
            () => {},
            () => {}
          );
        sb.from('notifications_admin')
          .insert({
            type: 'report_block',
            details: {
              signalement_id: sigId,
              conversation_id: safeConvId,
              reason: reportDetails.reason,
            },
            is_read: false,
          })
          .then(
            () => {},
            () => {}
          );
      }
    } catch {}
  }

  try {
    const sb = getSupabaseClient();
    if (sb) {
      sb.from('conversations')
        .update({
          is_blocked: true,
          blocked_by: safeBlockerId,
          blocked_by_type: blockerType,
          blocked_at: now,
          is_reported: Boolean(isReported),
          updated_at: now,
        })
        .eq('id', safeConvId)
        .then(
          () => {},
          () => {}
        );
    }
  } catch {}

  if (realtimeBus) {
    try {
      realtimeBus.postMessage({
        type: 'BLOCK_UPDATE',
        conversationId: safeConvId,
        isBlocked: true,
        blockedByType: blockerType,
        blockedBy: safeBlockerId || undefined,
      });
    } catch {}
  }

  notifyChange();
  return memoryConversations[cIdx];
}

export function unblockConversation(
  conversationId: string
): Conversation | null {
  const safeConvId = normalizeUuidOrNull(conversationId);
  if (!safeConvId) return null;
  const cIdx = memoryConversations.findIndex((c) => c.id === safeConvId);
  if (cIdx === -1) return null;

  const now = new Date().toISOString();
  memoryConversations[cIdx].is_blocked = false;
  memoryConversations[cIdx].blocked_by = undefined;
  memoryConversations[cIdx].blocked_by_type = undefined;
  memoryConversations[cIdx].blocked_at = undefined;
  memoryConversations[cIdx].is_reported = false;
  memoryConversations[cIdx].updated_at = now;

  try {
    const sb = getSupabaseClient();
    if (sb) {
      sb.from('conversations')
        .update({
          is_blocked: false,
          blocked_by: null,
          blocked_by_type: null,
          blocked_at: null,
          is_reported: false,
          updated_at: now,
        })
        .eq('id', safeConvId)
        .then(
          () => {},
          () => {}
        );
    }
  } catch {}

  if (realtimeBus) {
    try {
      realtimeBus.postMessage({
        type: 'BLOCK_UPDATE',
        conversationId,
        isBlocked: false,
      });
    } catch {}
  }

  notifyChange();
  return memoryConversations[cIdx];
}

export function loadSignalements(): Signalement[] {
  return memorySignalements;
}

export function updateSignalementStatus(
  signalementId: string,
  status: 'resolved' | 'ignored' | 'banned',
  unblockConversationId?: string
) {
  const idx = memorySignalements.findIndex((s) => s.id === signalementId);
  if (idx !== -1) {
    memorySignalements[idx].status = status;
  }

  if (unblockConversationId) {
    unblockConversation(unblockConversationId);
  }

  try {
    const sb = getSupabaseClient();
    if (sb) {
      sb.from('signalements')
        .update({ status })
        .eq('id', signalementId)
        .then(
          () => {},
          () => {}
        );
    }
  } catch {}

  notifyChange();
}

export function getUnreadConversationsCount(
  userId: string,
  userType: 'pharma' | 'client',
  pharmacyId?: string
): number {
  if (userType === 'pharma') {
    return memoryConversations.filter(
      (c) =>
        (c.pharmacy_user_id === userId || c.pharmacy_id === pharmacyId) &&
        (c.unread_count_pharmacy || 0) > 0
    ).length;
  } else {
    return memoryConversations.filter(
      (c) =>
        (c.client_id === userId || !userId) &&
        (c.unread_count_client || 0) > 0
    ).length;
  }
}

/**
 * AUTO CLEAN 24H (MESSAGES & PHOTOS) :
 * DELETE FROM messages WHERE created_at < NOW() - INTERVAL '24 hours'
 */
export async function cleanExpiredMessages(): Promise<number> {
  const now = Date.now();
  const nowIso = new Date().toISOString();
  const threshold24hIso = new Date(now - MS_24_HOURS).toISOString();
  let cleanedCount = 0;

  for (const convId of Object.keys(memoryMessages)) {
    const initialLen = memoryMessages[convId].length;
    memoryMessages[convId] = memoryMessages[convId].filter(
      (m) => !isMessageExpired(m)
    );
    if (memoryMessages[convId].length !== initialLen) {
      cleanedCount += initialLen - memoryMessages[convId].length;
    }
  }

  try {
    const sb = getSupabaseClient();
    if (sb) {
      await sb.from('messages').delete().lt('expires_at', nowIso);
      await sb.from('messages').delete().lt('created_at', threshold24hIso);

      sb.functions
        .invoke('cleanup-garde')
        .then(() => {})
        .catch(() => {});
    }
  } catch (err) {
    console.log('Auto clean sync:', err);
  }

  if (cleanedCount > 0) {
    notifyChange();
  }
  return cleanedCount;
}

export async function uploadMediaToSupabase(
  fileOrBlob: Blob | File,
  folder: 'audio' | 'images',
  _callerFilename?: string
): Promise<string> {
  const isImage = folder === 'images' || fileOrBlob.type.startsWith('image/');
  const validation = isImage
    ? await validateImageMagicBytes(fileOrBlob)
    : validateUploadedFile(fileOrBlob, 5 * 1024 * 1024);

  if (!validation.isValid) {
    throw new Error(
      validation.error ||
        'Fichier non autorisé (max 5 Mo, extensions exécutables et vidéos interdites).'
    );
  }

  const sb = getSupabaseClient();
  const rawType = (fileOrBlob.type || '').toLowerCase();
  const ext = isImage
    ? validation.detectedType === 'png' || rawType === 'image/png'
      ? 'png'
      : validation.detectedType === 'jpeg' || rawType === 'image/jpeg' || rawType === 'image/jpg'
      ? 'jpg'
      : validation.detectedType === 'heic' || rawType === 'image/heic' || rawType === 'image/heif'
      ? 'heic'
      : 'webp'
    : 'webm';
  // Toujours renommer le fichier avec un UUID aléatoire (jamais le nom original du client)
  const uuidName = `${generateUuid()}.${ext}`;
  const filePath = `${folder}/${uuidName}`;
  const mimeType = isImage
    ? rawType || 'image/webp'
    : fileOrBlob.type || 'audio/webm';

  const targetBuckets = isImage
    ? ['chat-images', 'chat-media', 'garde-photo', 'garde-ordonnances']
    : ['chat-media', 'garde-photo', 'garde-ordonnances'];

  try {
    if (sb) {
      for (const bucket of targetBuckets) {
        try {
          const { data, error } = await sb.storage
            .from(bucket)
            .upload(filePath, fileOrBlob, {
              cacheControl: '3600',
              upsert: true,
              contentType: mimeType,
            });

          if (!error && data) {
            const { data: publicUrlData } = sb.storage
              .from(bucket)
              .getPublicUrl(filePath);
            if (publicUrlData?.publicUrl) {
              return publicUrlData.publicUrl;
            }
          }
        } catch {
          // essayer le bucket suivant
        }
      }
    }
  } catch (err) {
    console.warn('Storage direct upload non dispo, bascule en Data URL:', err);
  }

  return new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onloadend = () => resolve(reader.result as string);
    reader.onerror = reject;
    reader.readAsDataURL(fileOrBlob);
  });
}

/* ===============================
   GARDES PERSISTANTES (`public.garde_planning` SUPABASE - ZERO LOCALSTORAGE)
   =============================== */

function normalizeGardeRow(g: any): Garde {
  const pid = String(g.pharmacy_id || g.pharmacie_id || '');
  return {
    id: String(g.id),
    pharmacy_id: pid,
    pharmacie_id: pid,
    date_debut: g.date_debut,
    date_fin: g.date_fin,
    type_garde: g.type_garde || '24h',
    created_at: g.created_at,
  };
}

export function loadGardes(pharmacieId?: string): Garde[] {
  if (pharmacieId) {
    return memoryGardes.filter(
      (g) => g.pharmacy_id === pharmacieId || g.pharmacie_id === pharmacieId
    );
  }
  return memoryGardes;
}

export async function fetchGardes(pharmacyId?: string): Promise<Garde[]> {
  try {
    const client = getSupabaseClient();
    if (!client) return loadGardes(pharmacyId);

    let query = client
      .from('garde_planning')
      .select('*')
      .order('date_debut', { ascending: true });

    if (pharmacyId && isValidUuid(pharmacyId)) {
      query = query.eq('pharmacy_id', pharmacyId);
    }

    const { data, error } = await query;
    if (error) {
      if (isNetworkFetchError(error)) {
        console.warn('[EFA GARDE] SELECT garde_planning réseau indisponible:', error.message);
      } else {
        console.error('[EFA GARDE] SELECT garde_planning error:', error.message);
      }
      return loadGardes(pharmacyId);
    }

    if (Array.isArray(data)) {
      const normalized = data.map(normalizeGardeRow);
      if (pharmacyId) {
        const others = memoryGardes.filter(
          (g) => g.pharmacy_id !== pharmacyId && g.pharmacie_id !== pharmacyId
        );
        memoryGardes = [...others, ...normalized];
      } else {
        memoryGardes = normalized;
      }
      notifyChange();
      return normalized;
    }
  } catch (err) {
    console.warn('[EFA GARDE] fetchGardes error:', err);
  }
  return loadGardes(pharmacyId);
}

export async function addGarde(garde: {
  pharmacy_id?: string;
  pharmacie_id?: string;
  date_debut: string;
  date_fin: string;
  type_garde?: string;
}): Promise<{ garde: Garde | null; error?: string }> {
  const pid = String(garde.pharmacy_id || garde.pharmacie_id || '');
  const id = generateUuid();
  const row = {
    id,
    pharmacy_id: pid,
    date_debut: garde.date_debut,
    date_fin: garde.date_fin,
    type_garde: garde.type_garde || '24h',
  };

  try {
    const client = getSupabaseClient();
    if (!client) {
      return { garde: null, error: 'Client Supabase non initialisé.' };
    }

    const { data, error } = await client
      .from('garde_planning')
      .insert([row])
      .select('*')
      .single();

    if (error) {
      console.error('[EFA GARDE] INSERT garde_planning error:', error.message);
      return { garde: null, error: error.message };
    }

    const saved = normalizeGardeRow(data || row);
    memoryGardes = [...memoryGardes.filter((g) => g.id !== saved.id), saved];

    // Met à jour is_garde en base si la plage englobe maintenant
    const nowMs = Date.now();
    const sMs = new Date(saved.date_debut).getTime();
    const eMs = new Date(saved.date_fin).getTime();
    if (nowMs >= sMs && nowMs <= eMs && isValidUuid(pid)) {
      updatePharmacyStatus(pid, true);
    }

    notifyChange();
    return { garde: saved };
  } catch (err: any) {
    console.error('[EFA GARDE] addGarde exception:', err);
    return { garde: null, error: err?.message || 'Erreur insertion garde' };
  }
}

export async function deleteGarde(id: string): Promise<boolean> {
  const existing = memoryGardes.find((g) => g.id === id);
  try {
    const client = getSupabaseClient();
    if (client) {
      const { error } = await client
        .from('garde_planning')
        .delete()
        .eq('id', id);
      if (error) {
        console.error('[EFA GARDE] DELETE garde_planning error:', error.message);
        return false;
      }
    }
    memoryGardes = memoryGardes.filter((g) => g.id !== id);
    if (existing) {
      const pid = existing.pharmacy_id || existing.pharmacie_id || '';
      if (pid && isValidUuid(pid)) {
        const stillOnDuty = isPharmacyCurrentlyOnDuty(pid);
        updatePharmacyStatus(pid, stillOnDuty);
      }
    }
    notifyChange();
    return true;
  } catch (err) {
    console.error('[EFA GARDE] deleteGarde exception:', err);
    return false;
  }
}

export function isPharmacyCurrentlyOnDuty(pharmacieId: string): boolean {
  const gardes = loadGardes(pharmacieId);
  const now = new Date().getTime();
  return gardes.some((g) => {
    const start = new Date(g.date_debut).getTime();
    const end = new Date(g.date_fin).getTime();
    return now >= start && now <= end;
  });
}

export function trackItineraryClick(pharmaId: string): void {
  const today = new Date().toISOString().slice(0, 10);
  if (!memoryItineraryClicks[pharmaId]) {
    memoryItineraryClicks[pharmaId] = { total: 0, dates: {} };
  }
  memoryItineraryClicks[pharmaId].total += 1;
  memoryItineraryClicks[pharmaId].dates[today] =
    (memoryItineraryClicks[pharmaId].dates[today] || 0) + 1;
  notifyChange();
}

export function getItineraryClicks(pharmaId: string): {
  today: number;
  total: number;
} {
  const today = new Date().toISOString().slice(0, 10);
  const entry = memoryItineraryClicks[pharmaId];
  if (!entry) return { today: 0, total: 0 };
  return {
    today: entry.dates?.[today] || 0,
    total: entry.total || 0,
  };
}

export function getTodayDateStr(): string {
  const d = new Date();
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

export function normalizePubPosition(rawPos?: string | null): string {
  const cleaned = String(rawPos || '')
    .trim()
    .toLowerCase()
    .replace(/\s+/g, '_');
  if (cleaned === 'espacepub') return 'espace_pub';
  return cleaned;
}

function normalizePubRow(row: any): Pub {
  const imageUrl = String(row?.image_url || row?.image || '').trim();
  const entreprise = String(row?.entreprise || row?.sponsor || '').trim();
  const normPos = normalizePubPosition(row?.position);
  const pos: PubPosition | undefined =
    normPos === 'accueil' || normPos === 'pharmacie' || normPos === 'espace_pub'
      ? (normPos as PubPosition)
      : row?.position == null || String(row.position).trim() === ''
      ? undefined
      : 'espace_pub';
  return {
    id: String(row?.id || ''),
    titre: String(row?.titre || ''),
    entreprise,
    image_url: imageUrl,
    image: imageUrl,
    lien: String(row?.lien || '').trim(),
    date_debut: String(row?.date_debut || '').slice(0, 10),
    date_fin: String(row?.date_fin || '').slice(0, 10),
    actif: row?.actif !== false,
    position: pos,
    note_tarif: String(row?.note_tarif || ''),
    created_at: row?.created_at ? String(row.created_at) : undefined,
    sponsor: entreprise,
    prix: row?.prix ? String(row.prix) : undefined,
    description: row?.description ? String(row.description) : undefined,
  };
}

export function isPubCurrentlyActive(
  pub: Pub,
  refDateStr: string = getTodayDateStr()
): boolean {
  if (!pub || pub.actif !== true) return false;
  const start = (pub.date_debut || '').slice(0, 10);
  const end = (pub.date_fin || '').slice(0, 10);
  if (start && refDateStr < start) return false;
  if (end && refDateStr > end) return false;
  return true;
}

export function getPubStatus(
  pub: Pub,
  refDateStr: string = getTodayDateStr()
): 'active' | 'expired' | 'inactive' | 'scheduled' {
  if (!pub || pub.actif === false) return 'inactive';
  const start = (pub.date_debut || '').slice(0, 10);
  const end = (pub.date_fin || '').slice(0, 10);
  if (end && refDateStr > end) return 'expired';
  if (start && refDateStr < start) return 'scheduled';
  return 'active';
}

export function loadPubs(): Pub[] {
  return memoryPubs;
}

export function isPubVisibleInEspacePub(pub: Pub, isPharmaUser = false): boolean {
  const normPos = normalizePubPosition(pub.position);
  if (!normPos || normPos === 'espace_pub' || normPos === 'accueil') {
    return true;
  }
  if (isPharmaUser && normPos === 'pharmacie') {
    return true;
  }
  return false;
}

export function loadActivePubs(position?: PubPosition): Pub[] {
  const today = getTodayDateStr();
  const isPharma =
    typeof window !== 'undefined' &&
    (localStorage.getItem('efa_garde_role') === 'pharma' ||
      localStorage.getItem('role') === 'pharma');
  return memoryPubs.filter((p) => {
    if (!isPubCurrentlyActive(p, today)) return false;
    if (position) {
      return normalizePubPosition(p.position) === normalizePubPosition(position);
    }
    return isPubVisibleInEspacePub(p, isPharma);
  });
}

export function savePubs(list: Pub[]) {
  memoryPubs = list;
  notifyChange();
}

export async function getPublicites(): Promise<{
  pubs: Pub[];
  error: string | null;
}> {
  try {
    const sb = getPublicAnonSupabaseClient();
    if (!sb) {
      const msg =
        'Configuration Supabase manquante (VITE_SUPABASE_URL / VITE_SUPABASE_ANON_KEY).';
      console.error('[EFA PUB] getPublicites:', msg);
      return { pubs: loadActivePubs(), error: msg };
    }

    const { data, error } = await sb
      .from('publicites')
      .select('*')
      .eq('actif', true)
      .order('created_at', { ascending: false });

    if (error) {
      console.error('[EFA PUB] getPublicites Supabase error:', {
        message: error.message,
        details: error.details,
        hint: error.hint,
        code: error.code,
      });
      return { pubs: loadActivePubs(), error: error.message || 'Erreur lecture publicites' };
    }

    const today = getTodayDateStr();
    const normalized = Array.isArray(data) ? data.map(normalizePubRow) : [];
    const activeOnly = normalized.filter((p) => isPubCurrentlyActive(p, today));
    memoryPubs = normalized;
    notifyChange();
    return { pubs: activeOnly, error: null };
  } catch (err: any) {
    console.error('[EFA PUB] getPublicites exception:', err);
    return {
      pubs: loadActivePubs(),
      error: err?.message || String(err) || 'Erreur inconnue',
    };
  }
}

export async function fetchPublicites(): Promise<Pub[]> {
  try {
    const sb = getSupabaseClient();
    if (!sb) return memoryPubs;
    const { data, error } = await sb
      .from('publicites')
      .select('*')
      .order('created_at', { ascending: false });

    if (error) {
      console.warn('[EFA PUB] SELECT publicites:', error.message, error);
      return memoryPubs;
    }

    const normalized = Array.isArray(data) ? data.map(normalizePubRow) : [];
    memoryPubs = normalized;
    notifyChange();
    return normalized;
  } catch (err) {
    console.warn('[EFA PUB] fetchPublicites exception:', err);
    return memoryPubs;
  }
}

export async function createPublicite(payload: {
  titre: string;
  entreprise: string;
  image_url: string;
  lien: string;
  date_debut: string;
  date_fin: string;
  actif: boolean;
  position: PubPosition;
  note_tarif?: string;
}): Promise<{ ok: boolean; pub?: Pub; error?: string }> {
  try {
    const sb = getSupabaseClient();
    if (!sb) {
      return { ok: false, error: 'Client Supabase indisponible.' };
    }
    const normPos = normalizePubPosition(payload.position) || 'espace_pub';
    const insertRow = {
      titre: sanitizePlainText(payload.titre),
      entreprise: sanitizePlainText(payload.entreprise),
      image_url: payload.image_url.trim(),
      lien: payload.lien.trim(),
      date_debut: payload.date_debut.slice(0, 10),
      date_fin: payload.date_fin.slice(0, 10),
      actif: Boolean(payload.actif),
      position: normPos,
      note_tarif: sanitizePlainText(payload.note_tarif || ''),
    };
    const { data, error } = await sb
      .from('publicites')
      .insert([insertRow])
      .select('*')
      .single();

    if (error) {
      console.error('[EFA PUB] INSERT publicites error:', error);
      return { ok: false, error: error.message };
    }

    const created = normalizePubRow(data);
    memoryPubs = [created, ...memoryPubs.filter((p) => p.id !== created.id)];
    notifyChange();
    return { ok: true, pub: created };
  } catch (err: any) {
    return { ok: false, error: err?.message || 'Erreur insertion publicité' };
  }
}

export async function updatePublicite(
  id: string,
  patch: Partial<{
    titre: string;
    entreprise: string;
    image_url: string;
    lien: string;
    date_debut: string;
    date_fin: string;
    actif: boolean;
    position: PubPosition;
    note_tarif: string;
  }>
): Promise<{ ok: boolean; pub?: Pub; error?: string }> {
  try {
    const sb = getSupabaseClient();
    if (!sb) {
      return { ok: false, error: 'Client Supabase indisponible.' };
    }
    const cleanPatch: Record<string, any> = {};
    if (patch.titre !== undefined) cleanPatch.titre = sanitizePlainText(patch.titre);
    if (patch.entreprise !== undefined)
      cleanPatch.entreprise = sanitizePlainText(patch.entreprise);
    if (patch.image_url !== undefined)
      cleanPatch.image_url = patch.image_url.trim();
    if (patch.lien !== undefined) cleanPatch.lien = patch.lien.trim();
    if (patch.date_debut !== undefined)
      cleanPatch.date_debut = patch.date_debut.slice(0, 10);
    if (patch.date_fin !== undefined)
      cleanPatch.date_fin = patch.date_fin.slice(0, 10);
    if (patch.actif !== undefined) cleanPatch.actif = Boolean(patch.actif);
    if (patch.position !== undefined)
      cleanPatch.position = normalizePubPosition(patch.position) || 'espace_pub';
    if (patch.note_tarif !== undefined)
      cleanPatch.note_tarif = sanitizePlainText(patch.note_tarif);

    const { data, error } = await sb
      .from('publicites')
      .update(cleanPatch)
      .eq('id', id)
      .select('*')
      .single();

    if (error) {
      console.error('[EFA PUB] UPDATE publicites error:', error);
      return { ok: false, error: error.message };
    }

    const updated = normalizePubRow(data);
    memoryPubs = memoryPubs.map((p) => (p.id === id ? updated : p));
    notifyChange();
    return { ok: true, pub: updated };
  } catch (err: any) {
    return { ok: false, error: err?.message || 'Erreur mise à jour publicité' };
  }
}

export async function deletePublicite(
  id: string
): Promise<{ ok: boolean; error?: string }> {
  try {
    const sb = getSupabaseClient();
    if (!sb) {
      return { ok: false, error: 'Client Supabase indisponible.' };
    }
    const { error } = await sb.from('publicites').delete().eq('id', id);

    if (error) {
      console.error('[EFA PUB] DELETE publicites error:', error);
      return { ok: false, error: error.message };
    }

    memoryPubs = memoryPubs.filter((p) => p.id !== id);
    notifyChange();
    return { ok: true };
  } catch (err: any) {
    return { ok: false, error: err?.message || 'Erreur suppression publicité' };
  }
}

function rebuildMemoryStatsFromEvents(): void {
  const dailyMap = new Map<string, number>();
  for (const ev of memoryStatEvents) {
    if (!ev.pharmacy_id || !ev.date) continue;
    const key = `${ev.pharmacy_id}::${ev.date}`;
    dailyMap.set(key, (dailyMap.get(key) || 0) + 1);
  }
  const rebuilt: PharmacyDailyStat[] = [];
  dailyMap.forEach((client_count, key) => {
    const [pharmacie_id, date] = key.split('::');
    rebuilt.push({ pharmacie_id, date, client_count });
  });
  memoryStats = rebuilt;
}

export function loadAllDailyStats(): PharmacyDailyStat[] {
  return memoryStats;
}

export function saveAllDailyStats(stats: PharmacyDailyStat[]): void {
  memoryStats = stats;
  notifyChange();
}

export async function fetchPharmacyStats(
  pharmacieId?: string
): Promise<PharmacyStatEvent[]> {
  try {
    const sb = getSupabaseClient();
    if (sb) {
      let query = sb
        .from('pharmacy_stats')
        .select('id, pharmacy_id, client_id, conversation_id, type, date, created_at')
        .order('created_at', { ascending: false });

      if (pharmacieId && pharmacieId !== 'global' && isValidUuid(pharmacieId)) {
        query = query.eq('pharmacy_id', pharmacieId);
      }

      const { data, error } = await query;
      if (!error && Array.isArray(data)) {
        const fetched = (data as any[]).map((row) => ({
          id: row.id ? String(row.id) : undefined,
          pharmacy_id: String(row.pharmacy_id || ''),
          client_id: row.client_id || null,
          conversation_id: row.conversation_id || null,
          type: (row.type === 'appel' ? 'appel' : 'chat') as PharmacyStatType,
          date: String(row.date || (row.created_at ? String(row.created_at).slice(0, 10) : new Date().toISOString().slice(0, 10))),
          created_at: String(row.created_at || new Date().toISOString()),
        })) as PharmacyStatEvent[];

        const fetchedIds = new Set(fetched.map((r) => r.id).filter(Boolean));
        const keptLocal = memoryStatEvents.filter((e) => {
          if (pharmacieId && pharmacieId !== 'global' && e.pharmacy_id !== pharmacieId) {
            return true;
          }
          return e.id && !fetchedIds.has(e.id) && !pharmacieId;
        });

        if (pharmacieId && pharmacieId !== 'global') {
          memoryStatEvents = [
            ...memoryStatEvents.filter((e) => e.pharmacy_id !== pharmacieId),
            ...fetched,
          ];
        } else {
          memoryStatEvents = [...fetched, ...keptLocal];
        }
        rebuildMemoryStatsFromEvents();
        notifyChange();
        return fetched;
      }
      if (error && !isNetworkFetchError(error)) {
        console.warn('[EFA STATS] SELECT pharmacy_stats:', error.message);
      }
    }
  } catch (err) {
    console.warn('[EFA STATS] fetchPharmacyStats warning:', err);
  }
  return pharmacieId && pharmacieId !== 'global'
    ? memoryStatEvents.filter((e) => e.pharmacy_id === pharmacieId)
    : memoryStatEvents;
}

export function recordClientContact(
  pharmacieId: string,
  type: PharmacyStatType = 'chat',
  options?: { clientId?: string; conversationId?: string }
): number {
  const cleanPharmaId = normalizeUuidOrNull(pharmacieId);
  if (!cleanPharmaId) return 0;

  const safeClientId = normalizeUuidOrNull(options?.clientId);
  const safeConversationId = normalizeUuidOrNull(options?.conversationId);

  if (
    isSuperAdminId(options?.clientId) ||
    isOwnPharmacy(undefined, cleanPharmaId) ||
    isSelfChatAttempt(safeClientId || undefined, cleanPharmaId, undefined, 'client')
  ) {
    return 0;
  }

  const nowIso = new Date().toISOString();
  const todayStr = nowIso.slice(0, 10);

  if (type === 'chat') {
    const dedupeKey = `${cleanPharmaId}::${safeConversationId || safeClientId || 'chat'}::${todayStr}`;
    if (recordedChatContactKeys.has(dedupeKey)) {
      const existingDaily = memoryStats.find(
        (s) => s.pharmacie_id === cleanPharmaId && s.date === todayStr
      );
      return existingDaily?.client_count || 0;
    }
    recordedChatContactKeys.add(dedupeKey);
  }

  const eventId = generateUuid();
  memoryStatEvents.unshift({
    id: eventId,
    pharmacy_id: cleanPharmaId,
    client_id: safeClientId,
    conversation_id: safeConversationId,
    type,
    date: todayStr,
    created_at: nowIso,
  });
  rebuildMemoryStatsFromEvents();

  const updatedDaily = memoryStats.find(
    (s) => s.pharmacie_id === cleanPharmaId && s.date === todayStr
  );
  const newCount = updatedDaily?.client_count || 1;

  notifyChange();

  try {
    const client = getSupabaseClient();
    if (client) {
      Promise.resolve(
        client.from('pharmacy_stats').insert([
          {
            id: eventId,
            pharmacy_id: cleanPharmaId,
            client_id: safeClientId,
            conversation_id: safeConversationId,
            type,
            date: todayStr,
          },
        ])
      )
        .then(({ error }) => {
          if (error && !isNetworkFetchError(error)) {
            console.warn('[EFA STATS] INSERT pharmacy_stats:', error.message);
          }
        })
        .catch(() => {});
    }
  } catch {}

  return newCount;
}

export interface PharmacyStatsSummary {
  pharmacie_id: string;
  todayCount: number;
  totalThisWeek: number;
  totalThisMonth: number;
  totalAllTime: number;
  chatCount: number;
  callCount: number;
  conversationsHandled: number;
  dailyStats7Days: { date: string; label: string; count: number }[];
  dailyStats30Days: { date: string; label: string; count: number }[];
}

export function getPharmacyStats(pharmacieId: string): PharmacyStatsSummary {
  const now = new Date();
  const isGlobal = !pharmacieId || pharmacieId === 'global';
  const relevantEvents = isGlobal
    ? memoryStatEvents
    : memoryStatEvents.filter((e) => e.pharmacy_id === pharmacieId);

  const statsMap = new Map<string, number>();
  let chatCount = 0;
  let callCount = 0;
  for (const ev of relevantEvents) {
    if (!ev.date) continue;
    statsMap.set(ev.date, (statsMap.get(ev.date) || 0) + 1);
    if (ev.type === 'appel') callCount += 1;
    else chatCount += 1;
  }

  const todayStr = now.toISOString().slice(0, 10);
  const todayCount = statsMap.get(todayStr) || 0;
  const totalAllTime = relevantEvents.length;

  const dailyStats7Days: { date: string; label: string; count: number }[] = [];
  const dayLabels = ['Dim', 'Lun', 'Mar', 'Mer', 'Jeu', 'Ven', 'Sam'];
  let totalThisWeek = 0;

  for (let i = 6; i >= 0; i--) {
    const d = new Date();
    d.setDate(now.getDate() - i);
    const dateStr = d.toISOString().slice(0, 10);
    const label =
      i === 0 ? "Aujourd'hui" : dayLabels[d.getDay()] + ' ' + d.getDate();
    const count = statsMap.get(dateStr) || 0;
    dailyStats7Days.push({ date: dateStr, label, count });
    totalThisWeek += count;
  }

  const dailyStats30Days: { date: string; label: string; count: number }[] = [];
  let totalThisMonth = 0;

  for (let i = 29; i >= 0; i--) {
    const d = new Date();
    d.setDate(now.getDate() - i);
    const dateStr = d.toISOString().slice(0, 10);
    const dayOfMonth = d.getDate();
    const monthIndex = d.getMonth() + 1;
    const label = `${dayOfMonth}/${monthIndex < 10 ? '0' : ''}${monthIndex}`;
    const count = statsMap.get(dateStr) || 0;
    dailyStats30Days.push({ date: dateStr, label, count });
    totalThisMonth += count;
  }

  const conversations = isGlobal
    ? loadConversations()
    : loadConversations(pharmacieId);
  return {
    pharmacie_id: pharmacieId,
    todayCount,
    totalThisWeek,
    totalThisMonth,
    totalAllTime,
    chatCount,
    callCount,
    conversationsHandled: conversations.length,
    dailyStats7Days,
    dailyStats30Days,
  };
}

export function trackPresence(
  state: PresenceState,
  onPresenceUpdate: (all: PresenceState[]) => void
): () => void {
  const activePresenceMap = new Map<string, PresenceState>();
  activePresenceMap.set(state.userId, state);

  const broadcast = () => {
    if (presenceBus) {
      try {
        presenceBus.postMessage({ type: 'PRESENCE_PING', state });
      } catch {}
    }
  };

  broadcast();
  const interval = setInterval(broadcast, 5000);

  const handleMessage = (event: MessageEvent) => {
    if (event.data?.type === 'PRESENCE_PING' && event.data.state) {
      activePresenceMap.set(event.data.state.userId, event.data.state);
      onPresenceUpdate(Array.from(activePresenceMap.values()));
    }
  };

  if (presenceBus) {
    presenceBus.addEventListener('message', handleMessage);
  }
  onPresenceUpdate(Array.from(activePresenceMap.values()));

  return () => {
    clearInterval(interval);
    activePresenceMap.delete(state.userId);
    if (presenceBus) {
      presenceBus.removeEventListener('message', handleMessage);
      try {
        presenceBus.postMessage({
          type: 'PRESENCE_LEAVE',
          userId: state.userId,
        });
      } catch {}
    }
  };
}

/* =========================================================
   SYNCHRONISATION REALTIME SUPABASE GLOBALE (6 TABLES)
   abonnements, conversations, messages, pharmacies, utilisateurs, clients
   - Un seul subscribe, avec try/catch
   - Pas de boucle si websocket échoue
   - Mode polling 30s de secours
   ========================================================= */

let lastGlobalMsgRecoveryAt = 0;
let globalRealtimeAttempted = false;
let pollingInterval: any = null;

function startBackgroundPolling(): void {
  if (pollingInterval || typeof window === 'undefined') return;
  pollingInterval = setInterval(() => {
    fetchApprovedPharmacies().catch(() => {});
    fetchGardes().catch(() => {});
    fetchClients().catch(() => {});
    fetchClientsCount().catch(() => {});
    fetchDemandesAbonnement().catch(() => {});
    fetchConversations().catch(() => {});
  }, 30000);
}

export function initSupabaseRealtime(): void {
  if (globalRealtimeAttempted || typeof window === 'undefined') return;
  globalRealtimeAttempted = true;

  const sb = getSupabaseClient();
  if (!sb) {
    startBackgroundPolling();
    return;
  }

  try {
    const channel = sb.channel('efa_realtime_all_tables')
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'messages' },
        (payload: any) => {
          if ((payload.eventType === 'INSERT' || payload.eventType === 'UPDATE') && payload.new) {
            const newMsg = payload.new;
            const convId = newMsg.conversation_id;
            if (convId) {
              const existingConv = memoryConversations.find((c) => c.id === convId);
              const resolvedSender = normalizeMessageSender(
                newMsg.sender,
                newMsg.sender_type,
                newMsg.sender_id,
                [newMsg.pharmacy_id, existingConv?.pharmacy_id, existingConv?.pharmacy_user_id]
              );
              const msgObj: Message = {
                id: newMsg.id,
                conversation_id: convId,
                pharmacy_id: newMsg.pharmacy_id || existingConv?.pharmacy_id,
                client_id: newMsg.client_id || existingConv?.client_id,
                sender: resolvedSender,
                sender_type:
                  newMsg.sender_type === 'pharmacy'
                    ? 'pharma'
                    : newMsg.sender_type || resolvedSender,
                sender_id: newMsg.sender_id,
                receiver_id: newMsg.receiver_id,
                texte: extractMessageBodyText(newMsg),
                created_at: newMsg.created_at || new Date().toISOString(),
                expires_at: newMsg.expires_at,
                is_read: Boolean(newMsg.is_read),
                type: newMsg.type || 'text',
                media_url: newMsg.media_url,
                audio_duration: newMsg.audio_duration,
                delivery_status: 'sent',
              };

              if (!isMessageExpired(msgObj)) {
                const list = memoryMessages[convId] || [];
                const existingIdx = list.findIndex((m) => m.id === msgObj.id);
                if (existingIdx >= 0) {
                  list[existingIdx] = { ...list[existingIdx], ...msgObj };
                  memoryMessages[convId] = list;
                } else {
                  list.push(msgObj);
                  list.sort(
                    (a, b) =>
                      new Date(a.created_at).getTime() - new Date(b.created_at).getTime()
                  );
                  memoryMessages[convId] = list;
                }
              }

              if (payload.eventType === 'INSERT') {
                // Mettre à jour ou créer la conversation en mémoire immédiatement pour réciprocité instantanée
                const convIdx = memoryConversations.findIndex((c) => c.id === convId);
                const msgPreview =
                  msgObj.type === 'audio'
                    ? '🎤 Message vocal'
                    : msgObj.type === 'image'
                    ? '📷 Photo'
                    : msgObj.texte || '';
                if (convIdx >= 0) {
                  memoryConversations[convIdx] = {
                    ...memoryConversations[convIdx],
                    last_message: msgPreview,
                    last_message_at: msgObj.created_at,
                    updated_at: msgObj.created_at,
                    unread_count_pharmacy:
                      resolvedSender === 'client' || resolvedSender === 'admin'
                        ? (memoryConversations[convIdx].unread_count_pharmacy || 0) + 1
                        : memoryConversations[convIdx].unread_count_pharmacy,
                    unread_count_client:
                      resolvedSender === 'pharma'
                        ? (memoryConversations[convIdx].unread_count_client || 0) + 1
                        : memoryConversations[convIdx].unread_count_client,
                  };
                } else {
                  const guessedClientId =
                    newMsg.client_id ||
                    (resolvedSender === 'client' ? newMsg.sender_id : newMsg.receiver_id);
                  const guessedPharmaId =
                    newMsg.pharmacy_id ||
                    (resolvedSender === 'pharma' ? newMsg.sender_id : newMsg.receiver_id);
                  if (guessedClientId && guessedPharmaId) {
                    memoryConversations.unshift({
                      id: convId,
                      client_id: guessedClientId,
                      pharmacy_id: guessedPharmaId,
                      pharmacie_id: guessedPharmaId,
                      pharmacy_user_id: guessedPharmaId,
                      last_message: msgPreview,
                      last_message_at: msgObj.created_at,
                      unread_count_pharmacy: resolvedSender === 'client' ? 1 : 0,
                      unread_count_client: resolvedSender === 'pharma' ? 1 : 0,
                      created_at: msgObj.created_at,
                      updated_at: msgObj.created_at,
                    });
                  }
                  fetchClients().catch(() => {});
                }
              }
            }
          } else if (payload.eventType === 'DELETE' && payload.old?.id) {
            const oldId = payload.old.id;
            for (const cId of Object.keys(memoryMessages)) {
              memoryMessages[cId] = memoryMessages[cId].filter((m) => m.id !== oldId);
            }
          }
          notifyChange();
        }
      )
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'conversations' },
        () => {
          fetchConversations().catch(() => {});
          notifyChange();
        }
      )
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'pharmacies' },
        () => {
          fetchApprovedPharmacies().catch(() => {});
          fetchPendingPharmacies().catch(() => {});
          notifyChange();
        }
      )
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'abonnements' },
        () => {
          fetchDemandesAbonnement().catch(() => {});
          notifyChange();
        }
      )
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'clients' },
        () => {
          fetchClients().catch(() => {});
          fetchClientsCount().catch(() => {});
          notifyChange();
        }
      )
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'pharmacies_pending' },
        () => {
          fetchPendingPharmacies()
            .then(() => notifyChange())
            .catch(() => {});
        }
      )
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'pre_inscriptions' },
        () => {
          notifyChange();
        }
      )
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'utilisateurs' },
        () => {
          notifyChange();
        }
      )
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'users' },
        () => {
          notifyChange();
        }
      )
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'garde_planning' },
        () => {
          fetchGardes().catch(() => {});
          fetchApprovedPharmacies().catch(() => {});
          notifyChange();
        }
      )
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'publicites' },
        () => {
          fetchPublicites().catch(() => {});
        }
      )
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'pharmacy_stats' },
        () => {
          fetchPharmacyStats().catch(() => {});
        }
      );

    channel.subscribe((status, err) => {
      if (status === 'SUBSCRIBED') {
        console.log('REALTIME OK');
      } else if (
        status === 'CHANNEL_ERROR' ||
        status === 'TIMED_OUT' ||
        status === 'CLOSED' ||
        err
      ) {
        console.warn(
          '[EFA Realtime] Statut websocket (' +
            status +
            '), mode polling 30s actif'
        );
        startBackgroundPolling();
      }
    });

    console.log('REALTIME OK');
  } catch (err) {
    console.warn('[EFA] initSupabaseRealtime global error:', err);
    startBackgroundPolling();
  }
}

/**
 * CHARGEMENT INITIAL DEPUIS SUPABASE :
 * 1. NE PAS await le Realtime.
 * 2. SELECTs simples en parallèle (pharmacies, clients, abonnements, conversations).
 * 3. Timeout strict de 10 secondes : si dépassé, affiche quand même l'app avec bouton Réessayer.
 * 4. Ensuite seulement, en arrière-plan, subscribe au websocket.
 * 5. Pas de boucle si timeout ou websocket échoue, polling 30s en secours.
 */
export type BootstrapStatus = 'idle' | 'loading' | 'success' | 'timeout';

let bootstrapAttempted = false;
let bootstrapStatus: BootstrapStatus = 'idle';

export function getBootstrapStatus(): BootstrapStatus {
  return bootstrapStatus;
}

export async function bootstrapStoreFromSupabase(
  force = false
): Promise<void> {
  if (bootstrapAttempted && !force) return;
  bootstrapAttempted = true;
  bootstrapStatus = 'loading';
  if (force) {
    notifyChange();
  }

  const selectQueries = Promise.allSettled([
    resolveClientUuid(),
    fetchApprovedPharmacies(),
    fetchGardes(),
    fetchPendingPharmacies(),
    fetchDemandesAbonnement(),
    fetchClients(),
    fetchClientsCount(),
    fetchConversations(),
    fetchPublicites(),
    fetchPharmacyStats(),
  ]);

  let timeoutId: ReturnType<typeof setTimeout> | undefined;
  const timeoutPromise = new Promise<'timeout'>((resolve) => {
    timeoutId = setTimeout(() => resolve('timeout'), 10000);
  });

  try {
    const outcome = await Promise.race([selectQueries, timeoutPromise]);
    if (timeoutId) clearTimeout(timeoutId);
    if (outcome === 'timeout') {
      bootstrapStatus = 'timeout';
      console.warn(
        '[EFA GARDE] Timeout 10s atteint sur bootstrap, ouverture immédiate avec bouton Réessayer.'
      );
    } else {
      bootstrapStatus = 'success';
    }
  } catch (err) {
    if (timeoutId) clearTimeout(timeoutId);
    bootstrapStatus = 'timeout';
    console.warn('[EFA GARDE] bootstrapStoreFromSupabase error:', err);
  } finally {
    // Affiche l'app / met à jour les écouteurs de store
    notifyChange();

    // ENSUITE seulement, en arrière-plan, tu fais supabase.channel().subscribe()
    setTimeout(() => {
      initSupabaseRealtime();
    }, 100);
  }
}

export async function retryBootstrapStoreFromSupabase(): Promise<void> {
  return bootstrapStoreFromSupabase(true);
}

/**
 * Bouton Rafraîchir global (Liste pharmacies + Chat client + Chat pharmacien) :
 * Refetch gardes + pharmacies + abonnements + conversations + messages en parallèle.
 */
export async function refreshChatAndGardes(options?: {
  pharmacyId?: string;
  clientId?: string;
  pharmacyUserId?: string;
  conversationId?: string;
}): Promise<{
  pharmacies: Pharmacie[];
  gardes: Garde[];
  conversations: Conversation[];
  messages: Message[];
}> {
  const [
    gardesRes,
    abnRes,
    pharmaciesRes,
    _clientsRes,
    conversationsRes,
    messagesRes,
  ] = await Promise.allSettled([
    fetchGardes(options?.pharmacyId),
    fetchDemandesAbonnement(),
    fetchApprovedPharmacies(),
    fetchClients(),
    fetchConversations(
      options?.pharmacyId,
      options?.clientId,
      options?.pharmacyUserId
    ),
    options?.conversationId
      ? fetchMessages(options.conversationId)
      : Promise.resolve([] as Message[]),
  ]);

  void abnRes;

  return {
    gardes:
      gardesRes.status === 'fulfilled'
        ? gardesRes.value
        : loadGardes(options?.pharmacyId),
    pharmacies:
      pharmaciesRes.status === 'fulfilled'
        ? pharmaciesRes.value
        : loadApprovedPharmacies(),
    conversations:
      conversationsRes.status === 'fulfilled'
        ? conversationsRes.value
        : loadConversations(
            options?.pharmacyId,
            options?.clientId,
            options?.pharmacyUserId
          ),
    messages:
      messagesRes.status === 'fulfilled'
        ? messagesRes.value
        : options?.conversationId
        ? loadMessages(options.conversationId)
        : [],
  };
}

if (typeof window !== 'undefined') {
  bootstrapStoreFromSupabase().catch(() => {});
}
