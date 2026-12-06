import { AxiosError } from 'axios';
import { PalsHubError } from './PalsHubService';
import type { PalsHubErrorResponse } from '../../types/palshub';
export interface ErrorInfo {
  type: 'network' | 'auth' | 'rate_limit' | 'validation' | 'server' | 'unknown';
  message: string;
  userMessage: string;
  statusCode?: number;
  retryable: boolean;
  retryAfter?: number;
  details?: unknown;
}
export class PalsHubErrorHandler {
  static handle(error: unknown): ErrorInfo {
    return undefined as any;
  }
  private static handlePalsHubError(error: PalsHubError): ErrorInfo {
    return undefined as any;
  }
  private static handleAxiosError(error: AxiosError<PalsHubErrorResponse>): ErrorInfo {
    return undefined as any;
  }
  private static getErrorTypeFromStatus(statusCode: number): ErrorInfo['type'] {
    return undefined as any;
  }
  private static getUserMessageFromStatus(statusCode: number): string {
    return undefined as any;
  }
  private static isRetryableStatus(statusCode: number): boolean {
    return undefined as any;
  }
  private static extractRetryAfter(details: unknown): number | undefined {
    return undefined as any;
  }
  static shouldTriggerOfflineMode(error: ErrorInfo): boolean {
    return undefined as any;
  }
  static getRetryDelay(error: ErrorInfo, attemptNumber: number): number {
    return undefined as any;
  }
  static formatForUser(error: ErrorInfo): string {
    return undefined as any;
  }
  static requiresAuthentication(error: ErrorInfo): boolean {
    return undefined as any;
  }
  static insufficientPermissions(error: ErrorInfo): boolean {
    return undefined as any;
  }
}
export class RetryHandler {
  static async withRetry<T>(operation: () => Promise<T>, maxAttempts = 3, onError?: (error: ErrorInfo, attempt: number) => void): Promise<T> {
    return undefined as any;
  }
}
