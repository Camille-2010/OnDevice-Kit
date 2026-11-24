import {createClient} from '@supabase/supabase-js';
import {SUPABASE_URL, SUPABASE_ANON_KEY} from '@env';
import AsyncStorage from '@react-native-async-storage/async-storage';

// Check if Supabase is configured
const isSupabaseConfigured = !!(SUPABASE_URL && SUPABASE_ANON_KEY);

// Create Supabase client only if properly configured
export const supabase = isSupabaseConfigured
  ? createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
      auth: {
        storage: AsyncStorage,
        autoRefreshToken: true,
        persistSession: true,
        detectSessionInUrl: false,
      },
    })
  : null;

/**
 * 云端连通性自检。
 *
 * 直接打 GoTrue 的 health 端点，用来把「网络不通（如域名被拦 / 没开 VPN）」
 * 和「key 不对 / 项目没起来」区分开——两者在 fetch 层的报错长得很像。
 *
 * 即使还没配置 anon key 也照样探测：只要能拿到任意 HTTP 状态码，
 * 就证明网络链路是通的（此时 status 通常是 401）。
 */
export const pingSupabase = async (): Promise<{
  configured: boolean;
  ok: boolean;
  status?: number;
  error?: string;
}> => {
  const configured = !!(SUPABASE_URL && SUPABASE_ANON_KEY);
  if (!SUPABASE_URL) {
    return {configured, ok: false, error: 'no_url'};
  }
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 8000);
  try {
    const res = await fetch(`${SUPABASE_URL}/auth/v1/health`, {
      method: 'GET',
      headers: SUPABASE_ANON_KEY
        ? {
            apikey: SUPABASE_ANON_KEY,
            Authorization: `Bearer ${SUPABASE_ANON_KEY}`,
          }
        : {},
      signal: controller.signal,
    });
    return {configured, ok: res.ok, status: res.status};
  } catch (error: any) {
    return {
      configured,
      ok: false,
      error:
        error?.name === 'AbortError'
          ? 'timeout'
          : (error?.message ?? 'fetch_failed'),
    };
  } finally {
    clearTimeout(timer);
  }
};

// Helper function to get auth headers for API requests
export const getAuthHeaders = async () => {
  if (!supabase) {
    console.warn('Supabase not configured - returning empty auth headers');
    return {};
  }

  try {
    const {
      data: {session},
    } = await supabase.auth.getSession();

    return session?.access_token
      ? {Authorization: `Bearer ${session.access_token}`}
      : {};
  } catch (error) {
    console.warn('Failed to get auth headers:', error);
    return {};
  }
};

// Helper function to check if user is authenticated
export const isAuthenticated = async (): Promise<boolean> => {
  if (!supabase) {
    return false;
  }

  try {
    const {
      data: {session},
    } = await supabase.auth.getSession();
    return !!session?.user;
  } catch (error) {
    console.warn('Failed to check authentication:', error);
    return false;
  }
};

// Helper function to get current user
export const getCurrentUser = async () => {
  if (!supabase) {
    return null;
  }

  try {
    const {
      data: {user},
    } = await supabase.auth.getUser();
    return user;
  } catch (error) {
    console.warn('Failed to get current user:', error);
    return null;
  }
};
