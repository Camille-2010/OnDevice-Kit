import { createClient } from '@supabase/supabase-js';
import { SUPABASE_URL, SUPABASE_ANON_KEY } from '@env';
import AsyncStorage from '@react-native-async-storage/async-storage';
const isSupabaseConfigured = undefined as any;
export const supabase = undefined as any;
export const pingSupabase = async (): Promise<{
  configured: boolean;
  ok: boolean;
  status?: number;
  error?: string;
}> => {
  return undefined as any;
};
export const getAuthHeaders = async () => {
  return undefined as any;
};
export const isAuthenticated = async (): Promise<boolean> => {
  return undefined as any;
};
export const getCurrentUser = async () => {
  return undefined as any;
};
