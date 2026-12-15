/**
 * EFA GARDE - MODULE SÉCURITÉ & VALIDATION FORTERESSE
 * 1. Sanitization XSS (DOMPurify plain text + escapeHtml Leaflet + Anti-Injection)
 * 2. Protection Mass Assignment (Allowlists strictes Pharmacie / Client)
 * 3. Protection Open Redirect (Allowlist routes internes)
 * 4. Validation stricte des données métier (Prix, Quantités, Coordonnées, Contacts)
 * 5. Validation MIME & Magic Bytes réels des fichiers uploadés
 * 6. Rate Limiting anti brute-force
 */

import DOMPurify from 'dompurify';

// 1. SANITIZATION XSS & ANTI-INJECTION
export function sanitizeInput(input: string | unknown): string {
  if (typeof input !== 'string') return '';
  return input
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#x27;')
    .replace(/\//g, '&#x2F;')
    .replace(/javascript:/gi, '')
    .replace(/data:text\/html/gi, '')
    .replace(/onload=/gi, '')
    .replace(/onerror=/gi, '')
    .replace(/onclick=/gi, '')
    .trim();
}

/**
 * Supprime toutes les balises HTML/scripts dangereux tout en conservant
 * les accents, apostrophes, sauts de ligne et emojis intacts pour affichage texte React.
 */
export function sanitizePlainText(input: unknown): string {
  if (typeof input !== 'string') return '';

  // Retrait préalable des blocs script/style/iframe avec leur contenu
  let cleaned = input
    .replace(/<script\b[^<]*(?:(?!<\/script>)<[^<]*)*<\/script>/gi, '')
    .replace(/<style\b[^<]*(?:(?!<\/style>)<[^<]*)*<\/style>/gi, '')
    .replace(/<iframe\b[^<]*(?:(?!<\/iframe>)<[^<]*)*<\/iframe>/gi, '');

  // DOMPurify côté navigateur : suppression de toutes balises et attributs HTML
  if (typeof window !== 'undefined' && typeof DOMPurify?.sanitize === 'function') {
    cleaned = DOMPurify.sanitize(cleaned, {
      ALLOWED_TAGS: [],
      ALLOWED_ATTR: [],
      KEEP_CONTENT: true,
    });
    // DOMPurify encode les esperluettes littérales (&) en &amp; : on restaure uniquement &amp; sans jamais décoder < ou >
    cleaned = cleaned.replace(/&amp;/g, '&');
  } else {
    cleaned = cleaned.replace(/<[^>]*>/g, '');
  }

  return cleaned
    .replace(/javascript\s*:/gi, '')
    .replace(/vbscript\s*:/gi, '')
    .replace(/data\s*:\s*text\/html/gi, '')
    .replace(/on(?:load|error|click|mouseover|focus|mouseenter|submit)\s*=/gi, '')
    .trim();
}

/**
 * Nettoie une chaîne pour stockage/affichage texte sécurisé (retire balises HTML & vecteurs XSS)
 */
export function stripHtml(input: string): string {
  return sanitizePlainText(input);
}

/**
 * Échappe uniquement les caractères HTML dangereux pour insertion sûre dans du HTML (ex: Leaflet divIcon)
 */
export function escapeHtml(input: unknown): string {
  if (typeof input !== 'string') return '';
  return input
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#x27;');
}

// 1B. PROTECTION MASS ASSIGNMENT : ALLOWLISTS STRICTES
export const PHARMACY_SELF_UPDATE_FIELDS = new Set<string>([
  'nom',
  'tel',
  'phone',
  'adresse',
  'quartier',
  'horaires',
  'description',
  'photo_url',
]);

export const CLIENT_SELF_FIELDS = new Set<string>([
  'nom',
  'telephone',
  'numero',
  'numero_whatsapp',
  'email',
]);

export const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function normalizeUuidOrNull(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  if (!trimmed || !UUID_REGEX.test(trimmed)) return null;
  return trimmed;
}

export const CHAT_MESSAGE_ALLOWED_FIELDS = new Set<string>([
  'conversation_id',
  'conversationId',
  'pharmacy_id',
  'pharmacyId',
  'client_id',
  'clientId',
  'sender_id',
  'senderId',
  'receiver_id',
  'receiverId',
  'sender_type',
  'senderType',
  'sender',
  'texte',
  'type',
  'media_url',
  'audio_duration',
  'idOverride',
  'delivery_status',
]);

export const ADMIN_VALIDATE_PHARMACY_FIELDS = new Set<string>([
  'status',
  'validated_at',
  'updated_at',
]);

export const PHARMACY_FORBIDDEN_PRIVILEGE_FIELDS = new Set<string>([
  'id',
  'user_id',
  'owner_user_id',
  'subscription_status',
  'subscription_plan',
  'subscription_start_at',
  'subscription_end_at',
  'subscription_end',
  'subscription_end_date',
  'subscription_days_left',
  'is_star',
  'is_premium',
  'etoile_doree',
  'is_always_visible',
  'is_active',
  'is_pending',
  'is_verified',
  'is_registered',
  'is_admin',
  'role',
  'plan',
  'prix',
  'badge',
  'position',
  'created_at',
]);

export interface AllowlistCheckResult<T extends Record<string, any>> {
  ok: boolean;
  sanitized: Partial<T>;
  rejectedKeys: string[];
  hasPrivilegeAttempt: boolean;
}

export function validateAllowlistedFields<T extends Record<string, any>>(
  rawPayload: Record<string, any>,
  allowedFields: ReadonlySet<string>
): AllowlistCheckResult<T> {
  const sanitized: Record<string, any> = {};
  const rejectedKeys: string[] = [];
  let hasPrivilegeAttempt = false;

  if (!rawPayload || typeof rawPayload !== 'object' || Array.isArray(rawPayload)) {
    return { ok: false, sanitized: {}, rejectedKeys: ['__invalid_payload__'], hasPrivilegeAttempt: false };
  }

  for (const [key, value] of Object.entries(rawPayload)) {
    if (value === undefined) continue;
    if (allowedFields.has(key) && !PHARMACY_FORBIDDEN_PRIVILEGE_FIELDS.has(key)) {
      sanitized[key] = typeof value === 'string' ? sanitizePlainText(value) : value;
    } else {
      rejectedKeys.push(key);
      if (PHARMACY_FORBIDDEN_PRIVILEGE_FIELDS.has(key)) {
        hasPrivilegeAttempt = true;
      }
    }
  }

  return {
    ok: rejectedKeys.length === 0,
    sanitized: sanitized as Partial<T>,
    rejectedKeys,
    hasPrivilegeAttempt,
  };
}

// 1C. PROTECTION OPEN REDIRECT : ALLOWLIST ROUTES INTERNES
const ALLOWED_REDIRECT_EXACT_ROUTES = new Set<string>([
  '/',
  '/map',
  '/client',
  '/home',
  '/carte',
  '/pharma/dashboard',
  '/dashboard',
  '/dashboard-pharma',
  '/inbox',
  '/abonnement',
  '/abonnements',
  '/profil',
  '/statistiques',
  '/pharma/stats',
  '/stats',
  '/qr',
  '/pub',
  '/super-admin',
  '/super/admin',
  '/efa-admin',
]);

export function sanitizeInternalRedirect(
  rawUrl?: string | null,
  fallback: string = '/map'
): string {
  if (!rawUrl || typeof rawUrl !== 'string') return fallback;

  let candidate = rawUrl.trim();
  try {
    candidate = decodeURIComponent(candidate).trim();
  } catch {
    return fallback;
  }

  // Bloque toute URL externe, protocole ou double-slash
  if (
    !candidate ||
    candidate.startsWith('//') ||
    candidate.startsWith('/\\') ||
    candidate.includes('\\') ||
    /^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(candidate)
  ) {
    return fallback;
  }

  // Supporte les routes hash éventuelles (#/pharma/dashboard -> /pharma/dashboard)
  if (candidate.startsWith('#/')) {
    candidate = candidate.slice(1);
  }

  if (!candidate.startsWith('/')) {
    return fallback;
  }

  const basePath = candidate.split('?')[0].split('#')[0];
  if (
    ALLOWED_REDIRECT_EXACT_ROUTES.has(basePath) ||
    /^\/chat\/[a-zA-Z0-9_-]{4,80}$/.test(basePath)
  ) {
    return candidate;
  }

  return fallback;
}

/**
 * Extrait et valide un paramètre `?next=` ou `?redirect=` de la barre d'adresse.
 */
export function getSafeNextRouteFromLocation(defaultRoute: string = '/map'): string | null {
  if (typeof window === 'undefined') return null;
  try {
    const searchParams = new URLSearchParams(window.location.search || '');
    const hashRaw = window.location.hash || '';
    const hashQueryIdx = hashRaw.indexOf('?');
    const hashParams =
      hashQueryIdx !== -1 ? new URLSearchParams(hashRaw.slice(hashQueryIdx + 1)) : null;

    const rawNext =
      searchParams.get('next') ||
      searchParams.get('redirect') ||
      hashParams?.get('next') ||
      hashParams?.get('redirect');

    if (!rawNext) return null;
    return sanitizeInternalRedirect(rawNext, defaultRoute);
  } catch {
    return null;
  }
}

/**
 * Hachage salé côté client via WebCrypto SHA-256 (format: sha256$<saltHex>$<hashHex>)
 */
export async function hashPasswordClient(plain: string): Promise<string> {
  const clean = plain.trim();
  if (!clean) return '';
  if (typeof crypto === 'undefined' || !crypto.subtle) {
    return clean;
  }
  const saltBytes = new Uint8Array(16);
  crypto.getRandomValues(saltBytes);
  const saltHex = Array.from(saltBytes)
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
  const data = new TextEncoder().encode(`${saltHex}:${clean}`);
  const digest = await crypto.subtle.digest('SHA-256', data);
  const hashHex = Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
  return `sha256$${saltHex}$${hashHex}`;
}

/**
 * Vérifie un mot de passe contre un hash salé sha256$... OU une valeur existante en base (rétrocompatibilité)
 */
export async function verifyPasswordClient(
  plain: string,
  stored?: string | null
): Promise<boolean> {
  if (!plain || !stored) return false;
  const clean = plain.trim();
  if (stored.startsWith('sha256$')) {
    const parts = stored.split('$');
    if (parts.length !== 3) return false;
    const [, saltHex, expectedHex] = parts;
    if (!saltHex || !expectedHex || typeof crypto === 'undefined' || !crypto.subtle) {
      return false;
    }
    const data = new TextEncoder().encode(`${saltHex}:${clean}`);
    const digest = await crypto.subtle.digest('SHA-256', data);
    const actualHex = Array.from(new Uint8Array(digest))
      .map((b) => b.toString(16).padStart(2, '0'))
      .join('');
    if (actualHex.length !== expectedHex.length) return false;
    let diff = 0;
    for (let i = 0; i < actualHex.length; i++) {
      diff |= actualHex.charCodeAt(i) ^ expectedHex.charCodeAt(i);
    }
    return diff === 0;
  }
  return stored.trim() === clean;
}

// 2. VALIDATION STRICTE DES DONNÉES MÉTIER (PRIX, QUANTITÉS, CONTACTS)
export interface ValidationResult {
  isValid: boolean;
  error?: string;
}

export function validatePrice(amount: number | unknown): ValidationResult {
  const num = Number(amount);
  if (isNaN(num) || !isFinite(num)) {
    return { isValid: false, error: 'Montant invalide.' };
  }
  if (num < 0) {
    return { isValid: false, error: 'Le montant ne peut pas être négatif.' };
  }
  if (num > 50000000) {
    return { isValid: false, error: 'Montant supérieur au plafond autorisé (50.000.000 FCFA).' };
  }
  return { isValid: true };
}

export function validateQuantity(quantity: number | unknown): ValidationResult {
  const num = Number(quantity);
  if (!Number.isInteger(num)) {
    return { isValid: false, error: 'La quantité doit être un nombre entier.' };
  }
  if (num <= 0) {
    return { isValid: false, error: 'La quantité doit être strictement positive.' };
  }
  if (num > 100000) {
    return { isValid: false, error: 'Quantité excessive (max 100.000).' };
  }
  return { isValid: true };
}

export function validateEmail(email: string): boolean {
  if (!email || typeof email !== 'string') return false;
  const emailRegex = /^[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}$/;
  return emailRegex.test(email.trim());
}

export function validatePhone(phone: string): boolean {
  if (!phone || typeof phone !== 'string') return false;
  const digits = phone.replace(/[^0-9]/g, '');
  return digits.length >= 8 && digits.length <= 15;
}

export function validateCoordinates(lat: number, lng: number): boolean {
  return (
    typeof lat === 'number' &&
    typeof lng === 'number' &&
    !isNaN(lat) &&
    !isNaN(lng) &&
    lat >= -90 &&
    lat <= 90 &&
    lng >= -180 &&
    lng <= 180
  );
}

// 3. SÉCURITÉ DES FICHIERS & VALIDATION MIME + MAGIC BYTES RÉELS
const FORBIDDEN_EXTENSIONS = [
  '.exe', '.bat', '.sh', '.cmd', '.php', '.phtml', '.js', '.mjs',
  '.html', '.htm', '.vbs', '.py', '.rb', '.jar', '.com', '.scr',
  '.msi', '.apk', '.bin', '.dll', '.so', '.dylib', '.svg'
];

const ALLOWED_MIME_TYPES = new Set([
  'image/jpeg',
  'image/jpg',
  'image/png',
  'image/webp',
  'image/heic',
  'image/heif',
  'audio/webm',
  'audio/ogg',
  'audio/mp4',
  'audio/mpeg',
]);

export interface FileValidationResult {
  isValid: boolean;
  detectedType?: 'jpeg' | 'png' | 'webp' | 'heic';
  error?: string;
}

export function validateUploadedFile(
  file: File | Blob,
  maxSizeBytes: number = 5 * 1024 * 1024 // 5 Mo max (5242880 bytes)
): FileValidationResult {
  const mime = (file.type || '').toLowerCase().trim();
  if (mime.startsWith('video/')) {
    return {
      isValid: false,
      error: 'Vidéos non autorisées, envoyez uniquement une photo.',
    };
  }

  // 1. Taille
  if (file.size > maxSizeBytes) {
    const maxMb = Math.round(maxSizeBytes / (1024 * 1024));
    return {
      isValid: false,
      error:
        maxMb === 5
          ? 'Image trop lourde, choisissez une photo de moins de 5 Mo.'
          : `Fichier trop volumineux. La taille maximale est de ${maxMb} Mo.`,
    };
  }
  if (file.size === 0) {
    return { isValid: false, error: 'Fichier vide non autorisé.' };
  }

  // 2. Type MIME
  if (mime && !ALLOWED_MIME_TYPES.has(mime)) {
    return {
      isValid: false,
      error: `Type de fichier non autorisé (${file.type}). Formats acceptés : JPEG, PNG, WebP, HEIC.`,
    };
  }

  // 3. Extension si c'est un File
  if ('name' in file && typeof file.name === 'string') {
    const lowerName = file.name.toLowerCase();
    for (const ext of FORBIDDEN_EXTENSIONS) {
      if (lowerName.endsWith(ext) || lowerName.includes(ext + '.')) {
        return {
          isValid: false,
          error: `Extension interdite détectée (${ext}). Upload bloqué pour des raisons de sécurité.`,
        };
      }
    }
  }

  return { isValid: true };
}

/**
 * Inspecte les premiers octets binaires réels (Magic Bytes) du fichier image
 * afin de bloquer tout faux fichier renommé (ex: script.js ou virus.exe renommé en photo.jpg).
 */
export async function validateImageMagicBytes(
  file: Blob | File
): Promise<FileValidationResult> {
  const baseCheck = validateUploadedFile(file, 5 * 1024 * 1024);
  if (!baseCheck.isValid) {
    return baseCheck;
  }

  try {
    const slice = file.slice(0, 16);
    const buffer = await slice.arrayBuffer();
    const bytes = new Uint8Array(buffer);

    if (bytes.length < 4) {
      return {
        isValid: false,
        error: 'Fichier image corrompu ou signature invalide.',
      };
    }

    // JPEG : FF D8 FF
    if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
      return { isValid: true, detectedType: 'jpeg' };
    }

    // PNG : 89 50 4E 47 0D 0A 1A 0A
    if (
      bytes.length >= 8 &&
      bytes[0] === 0x89 &&
      bytes[1] === 0x50 &&
      bytes[2] === 0x4e &&
      bytes[3] === 0x47 &&
      bytes[4] === 0x0d &&
      bytes[5] === 0x0a &&
      bytes[6] === 0x1a &&
      bytes[7] === 0x0a
    ) {
      return { isValid: true, detectedType: 'png' };
    }

    // WebP : RIFF....WEBP
    if (
      bytes.length >= 12 &&
      bytes[0] === 0x52 &&
      bytes[1] === 0x49 &&
      bytes[2] === 0x46 &&
      bytes[3] === 0x46 &&
      bytes[8] === 0x57 &&
      bytes[9] === 0x45 &&
      bytes[10] === 0x42 &&
      bytes[11] === 0x50
    ) {
      return { isValid: true, detectedType: 'webp' };
    }

    // HEIC / HEIF : ISO BMFF 'ftyp' aux octets 4..7 puis marque HEIC/HEIF
    if (
      bytes.length >= 12 &&
      bytes[4] === 0x66 &&
      bytes[5] === 0x74 &&
      bytes[6] === 0x79 &&
      bytes[7] === 0x70
    ) {
      const brand = String.fromCharCode(bytes[8], bytes[9], bytes[10], bytes[11]).toLowerCase();
      if (['heic', 'heix', 'hevc', 'hevx', 'mif1', 'msf1', 'heif'].includes(brand)) {
        return { isValid: true, detectedType: 'heic' };
      }
    }

    return {
      isValid: false,
      error:
        'Contenu du fichier invalide : les octets réels ne correspondent pas à une image JPEG, PNG, WebP ou HEIC.',
    };
  } catch {
    return {
      isValid: false,
      error: 'Impossible de vérifier la signature binaire du fichier image.',
    };
  }
}

// 4. RATE LIMITING ANTI-BRUTE FORCE (Client & Edge)
interface RateLimitBucket {
  attempts: number;
  firstAttemptTime: number;
  blockedUntil?: number;
}

const rateLimitStore = new Map<string, RateLimitBucket>();

export function checkRateLimit(
  key: string,
  maxAttempts: number = 5,
  windowMs: number = 60 * 1000, // 1 minute
  blockDurationMs: number = 5 * 60 * 1000 // 5 minutes de blocage en cas d'abus
): { allowed: boolean; remainingAttempts: number; retryAfterSeconds: number } {
  const now = Date.now();
  const bucket = rateLimitStore.get(key) || {
    attempts: 0,
    firstAttemptTime: now,
  };

  if (bucket.blockedUntil && bucket.blockedUntil > now) {
    const retryAfterSeconds = Math.ceil((bucket.blockedUntil - now) / 1000);
    return { allowed: false, remainingAttempts: 0, retryAfterSeconds };
  }

  if (now - bucket.firstAttemptTime > windowMs) {
    bucket.attempts = 1;
    bucket.firstAttemptTime = now;
    bucket.blockedUntil = undefined;
    rateLimitStore.set(key, bucket);
    return { allowed: true, remainingAttempts: maxAttempts - 1, retryAfterSeconds: 0 };
  }

  bucket.attempts += 1;

  if (bucket.attempts > maxAttempts) {
    bucket.blockedUntil = now + blockDurationMs;
    rateLimitStore.set(key, bucket);
    const retryAfterSeconds = Math.ceil(blockDurationMs / 1000);
    return { allowed: false, remainingAttempts: 0, retryAfterSeconds };
  }

  rateLimitStore.set(key, bucket);
  return {
    allowed: true,
    remainingAttempts: maxAttempts - bucket.attempts,
    retryAfterSeconds: 0,
  };
}

export function resetRateLimit(key: string): void {
  rateLimitStore.delete(key);
}
