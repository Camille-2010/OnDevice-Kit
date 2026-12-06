import {isCloudBaseConfigured} from './index';
import {
  syncCloudProfile,
  uploadCloudAvatar,
  deleteCloudFile,
  getCloudUser,
  resolveCloudFileUrl,
} from './auth';
import {userStore} from '../../store';

/**
 * 云端资料的双向合并同步。
 *
 * 语义（早期版本是「本机全量覆盖云端」，会导致老用户换设备登录后，
 * 反而把云端已有的头像/名字/用户名用本机默认值盖掉）：
 *
 *   · 本机资料被用户改过（profileDirty）→ 以本机为准，推到云端
 *   · 本机资料还是原样（没改过）        → 以云端为准，拉回本机
 *   · 云端也是空的（新账号）            → 把本机资料推上去
 *
 * 触发时机（调用方负责）：
 *   1. App 启动（联网即同步，失败静默，下次启动再试）
 *   2. 登录 / 注册成功后
 *
 * 未登录 / 未配置 / 无网络：直接跳过或失败返回 false，调用方无须关心。
 */

/** 与 UserStore 保持一致的默认值，用来判断「云端有没有真实资料」 */
const DEFAULT_NAME = '本地 AI 用户';
const DEFAULT_USERNAME = 'local_user';

/** 头像在桶里的固定相对路径（覆盖语义：同一路径永远只有一个对象） */
const avatarPathOf = (uid: string) => `avatar/${uid}/avatar.jpg`;

/**
 * 探一下远程地址还活着没。
 *
 * 只对**临时签名 URL**（带 sign 参数、会过期）需要探测；
 * 公开 URL（`/object/public/`）永久有效，直接使用，不额外发请求。
 */
const isUrlAlive = async (url: string): Promise<boolean> => {
  try {
    // 10s 超时:这是启动期静默探测,坏网络下不能无限挂起
    // (对照 palshub/supabase.ts 的健康探测同款做法)
    const ac = new AbortController();
    const timer = setTimeout(() => ac.abort(), 10_000);
    let res: Response;
    try {
      res = await fetch(url, {method: 'HEAD', signal: ac.signal});
    } finally {
      clearTimeout(timer);
    }
    if (res?.ok) {
      return true;
    }
    // 405 = 服务端不支持 HEAD，但地址本身有效
    return res?.status === 405;
  } catch {
    return false;
  }
};

/**
 * 从云端拉资料回本机。
 *
 * 头像三种情况：
 *   · 公开 URL（`/object/public/`）→ 永久有效，直接用
 *   · 临时签名 URL（带 sign）→ 可能已过期，先探可达性，不通就当没头像
 *   · 早期存的 `cloud://` fileID → 现换临时 URL
 */
export async function pullCloudProfile(): Promise<{
  ok: boolean;
  hasRealData: boolean;
}> {
  const user = await getCloudUser();
  if (!user) {
    return {ok: false, hasRealData: false};
  }

  const hasRealData =
    (!!user.name && user.name !== DEFAULT_NAME) ||
    (!!user.username && user.username !== DEFAULT_USERNAME) ||
    !!user.picture ||
    !!user.bio;

  let avatarUri: string | undefined;
  const pic = user.picture;
  if (pic && /^https?:\/\//i.test(pic)) {
    const isTempSigned = /[?&]sign=/.test(pic);
    if (!isTempSigned || (await isUrlAlive(pic))) {
      avatarUri = pic;
    }
  } else if (pic?.startsWith('cloud://')) {
    avatarUri = (await resolveCloudFileUrl(pic)) ?? undefined;
  }

  // 本机存的是「本地文件头像」时一定有效，而云端存的 URL 可能是会过期的
  // 临时链接 —— 这时保留本机的，别让一张裂图把用户头像顶掉。
  //
  // 但要区分「已经传过了」和「换了新头像」：本机头像永远是 file://，
  // 若它就是上次成功上传的那个源（cloudAvatarSourceUri），说明云端已是最新，
  // 不能再标脏，否则每次启动都会重传一遍。
  const localIsFile = !!userStore.avatarUri?.startsWith('file://');
  const alreadyUploaded =
    localIsFile && userStore.avatarUri === userStore.cloudAvatarSourceUri;
  if (localIsFile) {
    avatarUri = undefined;
  }

  userStore.applyCloudProfile({
    name: user.name,
    bio: user.bio,
    username: user.username,
    avatarUri,
  });

  if (localIsFile && !alreadyUploaded) {
    // 本机有新头像待上传（覆盖同一路径，不会产生新文件）
    userStore.markProfileDirty();
  } else if (avatarUri && !userStore.cloudAvatarPath) {
    // 云端有头像但本机没记路径 → 补上固定路径，便于以后删除/覆盖
    userStore.setCloudAvatarPath(avatarPathOf(user.uid));
  }

  return {ok: true, hasRealData};
}

/** 把本机资料推到云端（名字 / 用户名 / 简介 / 头像）。 */
export async function pushProfileToCloud(): Promise<boolean> {
  let picture: string | undefined;

  if (userStore.avatarUri?.startsWith('file://')) {
    // 本机自定义头像 → 上传（固定路径覆盖，云上永远只有一个头像对象）
    const up = await uploadCloudAvatar(
      userStore.avatarUri.replace('file://', ''),
      userStore.cloudUid,
    );
    if (up.ok) {
      picture = up.data.url;

      // 清理所有已知的孤儿头像对象，保证这个用户在云空间里只留当前这一个。
      const stale = new Set<string>(userStore.takeCloudAvatarHistory());
      const oldPath = userStore.cloudAvatarPath;
      if (oldPath && oldPath !== up.data.path) {
        stale.add(oldPath);
      }
      stale.delete(up.data.path); // 当前这个不能删

      // 先记新路径，再删旧的：万一删失败，至少不会把当前头像的引用丢掉
      userStore.setCloudAvatarPath(up.data.path);
      // 记下「这个本地文件已经传过」，避免下次启动重复上传
      userStore.setCloudAvatarSourceUri(userStore.avatarUri ?? '');
      stale.forEach(p => void deleteCloudFile(p));
    }
    // 上传失败不阻断名字同步，云端头像保持上一次的
  } else if (userStore.avatarUri?.startsWith('http')) {
    // 来自云端的 URL：不重传，也不清空云端
  } else if (userStore.cloudAvatarPath) {
    // 本机头像被清成默认 → 云端头像字段也清掉 + 删掉云存储对象
    // （清空字段靠「空格占位」实现，见 syncCloudProfile 里的注释）
    const cleared = await syncCloudProfile({picture: ''});
    if (cleared.ok) {
      void deleteCloudFile(userStore.cloudAvatarPath);
      userStore.setCloudAvatarPath('');
    }
    // 不提前 return：名字 / 用户名 / 简介还要继续往下同步
  }

  // 名字 / 用户名：本机还是默认值时**不传**，避免把云端已有的真实资料覆盖成
  // 「本地 AI 用户」/「local_user」（换设备登录时最容易被误伤）。
  //
  // 简介同理：本机为空时不传。否则「换设备后只改了头像」这一次 push 会把
  // 云端已有的简介用空格占位清掉（用户下次登录发现简介没了）。
  // 代价：用户无法通过清空简介来清云端 —— 这个场景极少，且比误删安全。
  const localName = userStore.name.trim();
  const localUsername = userStore.username.trim();
  const localBio = userStore.bio.trim();
  const sync = await syncCloudProfile({
    ...(localName && localName !== DEFAULT_NAME ? {name: localName} : {}),
    ...(localUsername && localUsername !== DEFAULT_USERNAME
      ? {username: localUsername}
      : {}),
    ...(localBio ? {bio: userStore.bio} : {}),
    ...(picture !== undefined ? {picture} : {}),
  });
  if (sync.ok) {
    userStore.markProfileSynced();
  }
  return sync.ok;
}

/**
 * 静默同步云端资料（无任何弹窗/提示）。
 *
 * 登录后调用即可把云端的头像 / 名字 / 用户名 / 简介一次性拉回本机；
 * 本机改过资料时则以本机为准推上去。
 */
export async function syncProfileSilently(): Promise<boolean> {
  if (!isCloudBaseConfigured || !userStore.isCloudLoggedIn) {
    return false;
  }

  // 本机被用户改过 → 以本机为准推云端
  if (userStore.profileDirty) {
    return await pushProfileToCloud();
  }

  // 本机没改过 → 以云端为准拉回来（换设备 / 重装后恢复资料）
  const pulled = await pullCloudProfile();
  if (!pulled.ok) {
    return false;
  }

  // 云端也是空的（新账号）→ 把本机资料推上去
  if (!pulled.hasRealData) {
    return await pushProfileToCloud();
  }
  return true;
}
