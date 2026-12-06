import { authService } from './AuthService';
import { getAuthHeaders } from './supabase';
import { clientHeaders, getApiBase } from './apiBase';
import type { PalsQuery, LibraryQuery, TagsQuery, PalsResponse, LibraryResponse, CategoriesResponse, TagsResponse, PalsHubPal, SampleExchangeTurn } from '../../types/palshub';
export class PalsHubError extends Error {
  constructor(message: string, public details?: unknown) {
    super();
  }
}
const REQUEST_TIMEOUT_MS = 15000;
export interface ApiPalResponse {
  id: string;
  title: string;
  description?: string;
  thumbnail_url?: string;
  price_cents: number;
  is_free: boolean;
  creator?: {
    id: string;
    display_name: string;
    avatar_url?: string;
  };
  categories: Array<{
    id: string;
    name: string;
    icon?: string;
  }>;
  tags: Array<{
    id: string;
    name: string;
  }>;
  stats: {
    rating: number | null;
    review_count: number;
  };
  is_owned: boolean;
  created_at: string;
  updated_at?: string;
  system_prompt?: string;
  model_reference?: {
    repo_id: string;
    filename: string;
    author: string;
    downloadUrl: string;
    size: number;
  };
  model_settings?: Record<string, any>;
  approval_status?: 'pending' | 'approved' | 'rejected';
  analytics?: {
    total_sales: number;
    total_revenue_cents: number;
    total_users: number;
    conversion_rate: number;
  };
  protection_level?: 'public' | 'reveal_on_purchase' | 'private';
  purchased_at?: string;
  pact?: {
    version: number;
    talents: Array<{
      name: string;
      required?: boolean;
    }>;
  };
  greeting?: {
    text?: string;
    suggested_prompts?: string[];
  };
  images?: unknown[];
  models?: unknown[];
  store_product_id?: string;
  iap_enabled?: {
    ios?: boolean;
    android?: boolean;
  };
  sample_exchange?: unknown;
}
const parseSampleExchange = (value: unknown): SampleExchangeTurn[] | undefined => {
  return undefined as any;
};
interface ApiPalsResponse {
  pals: ApiPalResponse[];
  pagination: {
    page: number;
    limit: number;
    total: number;
    has_more: boolean;
  };
  filters_applied: Record<string, any>;
}
interface ApiLibraryResponse {
  pals: ApiPalResponse[];
  pagination: {
    page: number;
    limit: number;
    total: number;
    has_more: boolean;
  };
  filters_applied: {
    filter: string;
    sort: string;
  };
}
interface ApiMyPalsResponse {
  pals: ApiPalResponse[];
  pagination: {
    page: number;
    limit: number;
    total: number;
    has_more: boolean;
  };
  filters_applied: {
    protection_level?: string;
    sort: string;
  };
  summary: {
    total_pals: number;
    total_revenue_cents: number;
    total_sales: number;
    average_rating: number | null;
  };
}
class PalsHubApiService {
  private get apiBase() {
    return undefined as any;
  }
  constructor() {}
  private isConfigured(): boolean {
    return undefined as any;
  }
  private async getAuthHeaders(): Promise<Record<string, string>> {
    return undefined as any;
  }
  private async apiRequest<T>(endpoint: string, options: RequestInit = {}): Promise<T> {
    return undefined as any;
  }
  transformApiPal(apiPal: ApiPalResponse): PalsHubPal {
    return undefined as any;
  }
  async getPals(query: PalsQuery = {}): Promise<PalsResponse> {
    return undefined as any;
  }
  async getPal(id: string): Promise<PalsHubPal> {
    return undefined as any;
  }
  async getLibrary(query: LibraryQuery = {}): Promise<LibraryResponse> {
    return undefined as any;
  }
  async getMyPals(query: LibraryQuery = {}): Promise<PalsResponse> {
    return undefined as any;
  }
  async searchPals(query: PalsQuery): Promise<PalsResponse> {
    return undefined as any;
  }
  async getCategories(): Promise<CategoriesResponse> {
    return undefined as any;
  }
  async getTags(query: TagsQuery = {}): Promise<TagsResponse> {
    return undefined as any;
  }
}
export const palsHubApiService = new PalsHubApiService();
