import { requireCloudBase } from './index';
import { ensureImageUnderLimit, fileSizeBytes, readFileAsBytes, AVATAR_MAX_BYTES } from '../../utils/imageCompress';
export type CloudUser = {
  uid: string;
  email?: string;
  name?: string;
  picture?: string;
  username?: string;
  bio?: string;
};
export type CloudResult<T> = {
  ok: true;
  data: T;
} | {
  ok: false;
  error: string;
};
function normalizeUser(user: any): CloudUser | null {
  return undefined as any;
}
function pickError(e: any, fallback: string): string {
  return undefined as any;
}
function translateKnownError(msg: string): string {
  return undefined as any;
}
const AUTH_NET_TIMEOUT = 8_000;
const SYNC_NET_TIMEOUT = 15_000;
const UPLOAD_NET_TIMEOUT = 25_000;
const NET_SLOW_MSG = '网络不畅或无网络，请检查网络后重试（不影响本机功能使用）';
function withNetTimeout<T>(p: T | Promise<T>, ms: number): Promise<T> {
  return undefined as any;
}
function extractUser(out: any): CloudUser | null {
  return undefined as any;
}
export async function getCloudUser(): Promise<CloudUser | null> {
  return undefined as any;
}
export function validatePassword(pw: string): string | null {
  return undefined as any;
}
export function validateUsername(u: string): string | null {
  return undefined as any;
}
export type SendCodeResult = CloudResult<{
  verificationId: string;
  isUser: boolean;
}>;
export async function sendEmailCode(email: string): Promise<SendCodeResult> {
  return undefined as any;
}
export async function verifyCodeSignIn(params: {
  email: string;
  code: string;
  verificationId: string;
}): Promise<CloudResult<CloudUser>> {
  return undefined as any;
}
export async function verifyCodeRegister(params: {
  email: string;
  code: string;
  verificationId: string;
  username: string;
  password: string;
}): Promise<CloudResult<CloudUser>> {
  return undefined as any;
}
export async function isUsernameTaken(username: string): Promise<boolean | null> {
  return undefined as any;
}
export async function sendPasswordResetCode(email: string): Promise<CloudResult<{
  verify: (nonce: string, newPassword: string) => Promise<CloudResult<true>>;
}>> {
  return undefined as any;
}
export async function signInWithIdAndPassword(params: {
  id: string;
  password: string;
}): Promise<CloudResult<CloudUser>> {
  return undefined as any;
}
export async function signOutCloud(): Promise<void> {
  return undefined as any;
}
export async function syncCloudProfile(fields: {
  name?: string;
  username?: string;
  picture?: string;
  bio?: string;
}): Promise<CloudResult<CloudUser>> {
  return undefined as any;
}
export const AVATAR_BUCKET = 'avatars';
export async function uploadCloudAvatar(localPath: string, uid: string): Promise<CloudResult<{
  url: string;
  fileId: string;
  path: string;
}>> {
  return undefined as any;
}
export async function resolveCloudFileUrl(fileId: string): Promise<string | null> {
  return undefined as any;
}
export async function deleteCloudFile(fileIdOrPath: string): Promise<void> {
  return undefined as any;
}
