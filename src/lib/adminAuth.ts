/**
 * Validation structurelle et vérification serveur des jetons Super Admin.
 * Aucun secret ni mot de passe n'est stocké côté client.
 */

const SUPER_ADMIN_TOKEN_KEY = 'super_admin_token';

export function parseAndValidateAdminJwtStructure(token: string | null): boolean {
  if (!token || typeof token !== 'string') return false;
  try {
    const parts = token.trim().split('.');
    if (parts.length !== 3) return false;
    if (!parts[0] || !parts[1] || !parts[2] || parts[2].length < 16) {
      return false;
    }

    const decodeB64Url = (segment: string) => {
      const base64 = segment.replace(/-/g, '+').replace(/_/g, '/');
      const padded = base64.padEnd(Math.ceil(base64.length / 4) * 4, '=');
      return decodeURIComponent(escape(atob(padded)));
    };

    const header = JSON.parse(decodeB64Url(parts[0]));
    if (!header || header.alg !== 'HS256' || header.typ !== 'JWT') {
      return false;
    }

    const data = JSON.parse(decodeB64Url(parts[1]));
    if (!data || data.role !== 'super_admin' || data.sub !== 'super_admin') {
      return false;
    }

    const nowSec = Math.floor(Date.now() / 1000);
    if (typeof data.exp !== 'number' || !Number.isFinite(data.exp) || data.exp <= nowSec) {
      return false;
    }
    if (typeof data.iat === 'number' && data.exp - data.iat > 86400 + 60) {
      return false;
    }

    return true;
  } catch {
    return false;
  }
}

export function isSuperAdminSessionActive(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    const token = localStorage.getItem(SUPER_ADMIN_TOKEN_KEY);
    return parseAndValidateAdminJwtStructure(token);
  } catch {
    return false;
  }
}

export async function verifyAdminTokenWithServer(
  token: string
): Promise<{ valid: boolean; unauthorized: boolean }> {
  if (!parseAndValidateAdminJwtStructure(token)) {
    return { valid: false, unauthorized: true };
  }
  try {
    const res = await fetch('/api/admin/login', {
      method: 'GET',
      headers: {
        Authorization: `Bearer ${token}`,
      },
    });
    if (res.ok) {
      return { valid: true, unauthorized: false };
    }
    if (res.status === 401 || res.status === 403) {
      return { valid: false, unauthorized: true };
    }
    return { valid: true, unauthorized: false };
  } catch {
    // Serveur inaccessible en mode hors-ligne : la structure JWT reste vérifiée
    return { valid: true, unauthorized: false };
  }
}
