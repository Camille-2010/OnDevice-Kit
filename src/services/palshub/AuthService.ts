import { makeAutoObservable, runInAction } from 'mobx';
import { makePersistable } from 'mobx-persist-store';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { supabase, pingSupabase } from './supabase';
import { setJPushAlias, deleteJPushAlias } from '../push/jpush';
import { SUPABASE_URL, SUPABASE_ANON_KEY, APP_URL, GOOGLE_IOS_CLIENT_ID, GOOGLE_WEB_CLIENT_ID } from '@env';
import type { User, Session } from '@supabase/supabase-js';
import { GoogleSignin, statusCodes } from '@react-native-google-signin/google-signin';
export interface Profile {
  id: string;
  email?: string;
  full_name?: string;
  username?: string;
  avatar_url?: string;
  provider_user_id?: string;
  provider_profile_url?: string;
  provider?: string;
  created_at?: string;
  updated_at?: string;
}
export interface AuthState {
  user: User | null;
  profile: Profile | null;
  session: Session | null;
  isLoading: boolean;
  isAuthenticated: boolean;
  error: string | null;
}
class AuthService {
  user: User | null = null;
  profile: Profile | null = null;
  session: Session | null = null;
  isLoading: boolean = false;
  isAuthenticated: boolean = false;
  error: string | null = null;
  constructor() {}
  private isSupabaseConfigured(): boolean {
    return undefined as any;
  }
  private initAuthListener() {
    return undefined as any;
  }
  private async checkExistingSession() {
    return undefined as any;
  }
  private async loadUserProfile(userId: string) {
    return undefined as any;
  }
  private configureGoogleSignIn() {
    return undefined as any;
  }
  async signInWithGoogle() {
    return undefined as any;
  }
  async signInWithEmail(email: string, password: string): Promise<boolean> {
    return undefined as any;
  }
  async signUpWithEmail(email: string, password: string, fullName?: string): Promise<boolean> {
    return undefined as any;
  }
  async signOut() {
    return undefined as any;
  }
  async resetPassword(email: string): Promise<boolean> {
    return undefined as any;
  }
  async updateProfile(updates: Partial<Profile>) {
    return undefined as any;
  }
  clearError() {
    return undefined as any;
  }
  get authState(): AuthState {
    return undefined as any;
  }
}
export const authService = new AuthService();
