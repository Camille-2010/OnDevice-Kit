import { isCloudBaseConfigured } from './index';
import { syncCloudProfile, uploadCloudAvatar, deleteCloudFile, getCloudUser, resolveCloudFileUrl } from './auth';
import { userStore } from '../../store';
const DEFAULT_NAME = '本地 AI 用户';
const DEFAULT_USERNAME = 'local_user';
const avatarPathOf = (uid: string) => {
  return undefined as any;
};
const isUrlAlive = async (url: string): Promise<boolean> => {
  return undefined as any;
};
export async function pullCloudProfile(): Promise<{
  ok: boolean;
  hasRealData: boolean;
}> {
  return undefined as any;
}
export async function pushProfileToCloud(): Promise<boolean> {
  return undefined as any;
}
export async function syncProfileSilently(): Promise<boolean> {
  return undefined as any;
}
