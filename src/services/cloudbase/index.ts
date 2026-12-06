import { TurboModuleRegistry } from 'react-native';
import cloudbaseSDK from '@cloudbase/js-sdk';
import { CLOUDBASE_ENV_ID, CLOUDBASE_REGION, CLOUDBASE_ACCESS_KEY } from '@env';
export const isCloudBaseConfigured = undefined as any;
const hasMmkvNative = (): boolean => {
  return undefined as any;
};
export const CLOUDBASE_DEFAULT_REGION = 'ap-shanghai';
let _cloudbase: any = null;
let _ensuring: Promise<any | null> | null = null;
export async function ensureCloudBase(): Promise<any | null> {
  return undefined as any;
}
export function getCloudBase(): any | null {
  return undefined as any;
}
export async function requireCloudBase(): Promise<any | null> {
  return undefined as any;
}
export type CloudBasePingResult = {
  configured: boolean;
  ok: boolean;
  missing?: string[];
  env?: string;
  region?: string;
  loginState?: 'anonymous' | 'logged_in';
  error?: string;
};
export async function pingCloudBase(): Promise<CloudBasePingResult> {
  return undefined as any;
}
export default getCloudBase;
