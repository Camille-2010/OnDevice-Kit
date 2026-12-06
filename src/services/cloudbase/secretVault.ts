import { gcm } from '@noble/ciphers/aes.js';
import { pbkdf2 } from '@noble/hashes/pbkdf2.js';
import { sha256 } from '@noble/hashes/sha2.js';
import { bytesToHex, hexToBytes, utf8ToBytes } from '@noble/hashes/utils.js';
import { requireCloudBase } from './index';
import type { CloudResult } from './auth';
const decodeUtf8 = (bytes: Uint8Array): string => {
  return undefined as any;
};
export const VAULT_BUCKET = 'vault';
const VAULT_VERSION = 1;
const PBKDF2_ITERATIONS = 10_000;
const SALT_BYTES = 16;
const IV_BYTES = 12;
const vaultPathOf = (uid: string) => {
  return undefined as any;
};
function isSafeUid(uid: string): boolean {
  return undefined as any;
}
export { isSafeUid };
const kpiPathOf = (uid: string) => {
  return undefined as any;
};
export async function pushDockKpi(uid: string, json: string): Promise<CloudResult<null>> {
  return undefined as any;
}
export type PullKpiResult = {
  ok: true;
  data: string;
} | {
  ok: false;
  error: string;
  empty?: boolean;
};
export async function pullDockKpi(uid: string): Promise<PullKpiResult> {
  return undefined as any;
}
function randomBytes(n: number): Uint8Array {
  return undefined as any;
}
function deriveKey(uid: string, salt: Uint8Array, iterations: number = PBKDF2_ITERATIONS): Uint8Array {
  return undefined as any;
}
interface VaultPayload {
  v: number;
  n?: number;
  s: string;
  i: string;
  c: string;
}
export function encryptVault(uid: string, keys: Record<string, string>): string {
  return undefined as any;
}
export function decryptVault(uid: string, raw: string): Record<string, string> {
  return undefined as any;
}
export async function pushVault(uid: string, keys: Record<string, string>): Promise<CloudResult<{
  count: number;
}>> {
  return undefined as any;
}
export async function pullVault(uid: string): Promise<CloudResult<Record<string, string>>> {
  return undefined as any;
}
export async function deleteVaultForUser(uid: string): Promise<void> {
  return undefined as any;
}
async function removeVaultObject(cloudbase: any, uid: string): Promise<void> {
  return undefined as any;
}
async function createSignedDownloadUrl(bucket: any, path: string, ttlSeconds: number): Promise<{
  url: string | null;
  error: any;
}> {
  return undefined as any;
}
function pickStorageError(e: any): string {
  return undefined as any;
}
function withTimeout<T>(p: T | Promise<T>, ms: number): Promise<T> {
  return undefined as any;
}
