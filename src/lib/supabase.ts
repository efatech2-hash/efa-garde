import { createClient, SupabaseClient } from '@supabase/supabase-js';

function cleanEnvString(val: unknown): string {
  if (typeof val !== 'string') return '';
  return val.trim().replace(/^['"]+|['"]+$/g, '').trim();
}

function cleanSupabaseUrl(val: unknown): string {
  return cleanEnvString(val).replace(/\/+$/, '');
}

function resolveSupabaseConfig(): { url: string; anonKey: string } {
  let url = cleanSupabaseUrl(
    import.meta.env.VITE_SUPABASE_URL ||
      (typeof process !== 'undefined' && process.env?.VITE_SUPABASE_URL) ||
      ''
  );

  let anonKey = cleanEnvString(
    import.meta.env.VITE_SUPABASE_ANON_KEY ||
      import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY ||
      (typeof process !== 'undefined' &&
        (process.env?.VITE_SUPABASE_ANON_KEY ||
          process.env?.VITE_SUPABASE_PUBLISHABLE_KEY)) ||
      ''
  );

  // Si pas dans l'environnement, vérifier localStorage (secours)
  if ((!url || !anonKey) && typeof window !== 'undefined') {
    try {
      const raw = localStorage.getItem('efa_supabase_config_v1');
      if (raw) {
        const parsed = JSON.parse(raw);
        const savedUrl = cleanSupabaseUrl(parsed.url);
        const savedKey = cleanEnvString(parsed.anonKey);
        if (isValidSupabaseCredentials(savedUrl, savedKey)) {
          url = savedUrl;
          anonKey = savedKey;
        }
      }
    } catch {}
  }

  return { url, anonKey };
}

export function isValidSupabaseCredentials(url?: string | null, key?: string | null): boolean {
  const cleanUrl = cleanSupabaseUrl(url);
  const cleanKey = cleanEnvString(key);
  if (!cleanUrl || !cleanKey) return false;
  if (!/^https?:\/\/.+/i.test(cleanUrl)) return false;
  const lowerUrl = cleanUrl.toLowerCase();
  const lowerKey = cleanKey.toLowerCase();
  if (
    lowerUrl.includes('placeholder.supabase.co') ||
    lowerUrl.includes('your-project.supabase.co') ||
    lowerKey.includes('placeholder-anon-key') ||
    lowerKey.includes('your-supabase-anon-key')
  ) {
    return false;
  }
  return true;
}

export function isNetworkFetchError(err: unknown): boolean {
  if (!err) return false;
  const msg = String(
    typeof err === 'string'
      ? err
      : (err as any)?.message || (err as any)?.details || err
  ).toLowerCase();
  return (
    msg.includes('failed to fetch') ||
    msg.includes('networkerror') ||
    msg.includes('network request failed') ||
    msg.includes('load failed') ||
    msg.includes('err_network') ||
    msg.includes('fetch') && msg.includes('typeerror') ||
    msg.includes('abort')
  );
}

const { url: supabaseUrl, anonKey: supabaseKey } = resolveSupabaseConfig();

export const isSupabaseConfigured = isValidSupabaseCredentials(supabaseUrl, supabaseKey);

if (!isSupabaseConfigured) {
  console.warn(
    '[EFA GARDE SUPABASE] Variables VITE_SUPABASE_URL / VITE_SUPABASE_ANON_KEY manquantes ou invalides dans l\'environnement.'
  );
}

export const supabase: SupabaseClient = createClient(
  supabaseUrl || 'https://placeholder.supabase.co',
  supabaseKey || 'placeholder-anon-key',
  {
    auth: {
      persistSession: true,
      autoRefreshToken: true,
    },
    realtime: {
      params: {
        eventsPerSecond: 10,
      },
    },
  }
);

export function getSupabase(): SupabaseClient {
  return supabase;
}

