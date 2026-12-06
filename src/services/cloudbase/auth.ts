import {requireCloudBase} from './index';
import {
  ensureImageUnderLimit,
  fileSizeBytes,
  readFileAsBytes,
  AVATAR_MAX_BYTES,
} from '../../utils/imageCompress';

/**
 * CloudBase 账号：QQ 邮箱验证码注册 / 登录，外加用户名密码登录。
 *
 * 用的是 @cloudbase/js-sdk v3 的 supabase 风格鉴权 API：
 *   1. `auth.getVerification({email, usage:'email', target:'ANY'})`
 *      —— 发验证码，并用返回的 is_user 区分老用户 / 新用户。
 *   2. 老用户：`auth.verifyOtp({email, token, messageId})` 验证码直接换会话；
 *      新用户：`auth.verify(...)` 换 verification_token →
 *      `auth.signUp({email, password, ...})` 建号并设密码 →
 *      `auth.updateUser({username})` 设登录 ID。
 *   3. 换设备登录：`auth.signInWithPassword({email | username, password})`。
 *   4. 会话由 adapter-rn 的 mmkv 持久化；云端资料用 `updateUser` 扁平参数改。
 *
 * SDK 的 TS 类型停留在旧接口，这里统一 `as any` 走运行时真实 API，
 * 注释里写清形状。
 */

export type CloudUser = {
  uid: string;
  email?: string;
  name?: string;
  picture?: string;
  username?: string;
  /** 个人简介；云端顶层字段名是 user_desc */
  bio?: string;
};

export type CloudResult<T> = {ok: true; data: T} | {ok: false; error: string};

/** 从 SDK 返回的 user 对象里抠出我们关心的字段（形状防御式解析）。 */
function normalizeUser(user: any): CloudUser | null {
  if (!user) {
    return null;
  }
  // CloudBase 有两套用户形状：
  //   · UserInfo（getCurrentUser / getUserInfo）→ uid / name / username / picture 在顶层
  //   · User（getUser / verifyOtp 的 data.user）→ id 是主键，name/username/picture
  //     藏在 user_metadata 里
  // 两套都要认，否则同一个人在登录后和刷新后会读出不同的资料。
  const meta = user.user_metadata ?? user.userMetadata ?? {};
  const rawUid =
    user.uid ?? meta.uid ?? user.sub ?? user.openid ?? user.openId ?? user.id;
  if (rawUid === undefined || rawUid === null || rawUid === '') {
    return null;
  }
  const uid = String(rawUid);
  // 统一 trim：清空某个字段时我们写的是「单个空格」占位（CloudBase 的
  // updateUser 会把 '' 和 null 直接过滤掉，根本传不进去），读回来 trim
  // 一下就还原成空串，语义和「没这个字段」一致。
  const pick = (...vals: any[]): string | undefined => {
    for (const v of vals) {
      const t = String(v ?? '').trim();
      if (t) {
        return t;
      }
    }
    return undefined;
  };
  const rawPicture = pick(
    user.picture,
    user.avatar_url,
    meta.picture,
    user.avatar,
    meta.avatarUrl,
  );
  return {
    uid,
    email: pick(user.email, meta.email),
    // 顶层 nickname 也会落到 name 上
    name: pick(
      user.name,
      user.nickname,
      meta.name,
      user.nickName,
      meta.nickName,
      user.displayName,
    ),
    // 头像：可以是 http(s) 地址，也可以是云存储 fileID（cloud://...）。
    // 其它值（空格占位 / 脏数据）视为「没有头像」。
    picture:
      rawPicture && /^(https?:\/\/|cloud:\/\/)/i.test(rawPicture)
        ? rawPicture
        : undefined,
    username: pick(user.username, meta.username),
    // 简介：顶层字段叫 user_desc，user_metadata 里叫 description / bio
    bio: pick(
      user.user_desc,
      user.bio,
      meta.bio,
      user.description,
      meta.description,
    ),
  };
}

/** 把 SDK 的各种报错形状（throw / {error} / errno+errMsg）压成一个字符串。 */
function pickError(e: any, fallback: string): string {
  if (!e) {
    return fallback;
  }
  if (typeof e === 'string') {
    return translateKnownError(e);
  }
  const err = e.error ?? e;
  return translateKnownError(
    err?.message ??
      err?.errMsg ??
      err?.error_description ??
      err?.msg ??
      e?.code ??
      fallback,
  );
}

/** 服务端已知错误 → 用户能看懂、知道该干嘛的中文提示。 */
function translateKnownError(msg: string): string {
  const m = String(msg);
  if (/provider email not found/i.test(m)) {
    return '云端尚未开启邮箱登录：请在 CloudBase 控制台「认证管理 → 登录方式」开启邮箱登录后重试';
  }
  if (/invalid email/i.test(m)) {
    return '邮箱格式无效';
  }
  if (/frequen|too many|rate limit/i.test(m)) {
    return '发送太频繁，请稍后再试';
  }
  if (/captcha/i.test(m)) {
    return '需要人机验证，请稍后重试';
  }
  return m;
}

/**
 * 给云端调用加**有界超时**——离线/弱网时 SDK 内部可能挂很久才报错，
 * 界面就会「点了没反应」。这里 race 一个定时器，到点立刻给中文提示。
 *
 * App 的原则是**离线 / 未登录零阻碍**：云端动作失败只影响云端本身，
 * 本地功能一律照常；这只约束「等多久给出反馈」，底层请求照常跑完，
 * 不打断网络栈。
 */
const AUTH_NET_TIMEOUT = 8_000;
const SYNC_NET_TIMEOUT = 15_000;
const UPLOAD_NET_TIMEOUT = 25_000;
const NET_SLOW_MSG = '网络不畅或无网络，请检查网络后重试（不影响本机功能使用）';

function withNetTimeout<T>(p: T | Promise<T>, ms: number): Promise<T> {
  // 同上：请求先完成要清掉定时器，避免长驻 timer 累积。
  let timer: ReturnType<typeof setTimeout> | null = null;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(NET_SLOW_MSG)), ms);
  });
  return Promise.race([Promise.resolve(p), timeout]).finally(() => {
    if (timer) {
      clearTimeout(timer);
      timer = null;
    }
  }) as Promise<T>;
}

/**
 * 从 SDK 的登录返回里挖出用户对象。
 *
 * CloudBase 不同版本 / 不同接口（verifyOtp、signInWithPassword、signUp…）
 * 返回的用户所在层级并不一致，常见有这几种：
 *   {data:{user}} / {data:{session:{user}}} / {session:{user}}
 *   {user} / {session} / 直接把 user 摊在顶层
 * 所以按「越具体越优先」的顺序全部试一遍，谁带 uid 谁就是它。
 */
function extractUser(out: any): CloudUser | null {
  const candidates = [
    out?.data?.user,
    out?.data?.session?.user,
    out?.session?.user,
    out?.user,
    out?.data?.session,
    out?.session,
    out?.data,
    out,
  ];
  for (const c of candidates) {
    const u = normalizeUser(c);
    if (u) {
      return u;
    }
  }
  return null;
}

/**
 * 当前登录用户；未登录返回 null。
 *
 * ⚠️ 顺序很重要：**必须 `getCurrentUser` 优先**。
 * `getLoginState()` 返回的 user 是精简版（有 uid，但没有 name / user_desc /
 * picture 这些用户属性），一旦它先命中，normalizeUser 就返回了，
 * 名字和简介会全部丢失（表现为「登录后简介/名字同步不过来」）。
 * `getCurrentUser` / `getUserInfo` 返回的是完整 UserInfo。
 */
export async function getCloudUser(): Promise<CloudUser | null> {
  const cloudbase = await requireCloudBase();
  if (!cloudbase) {
    return null;
  }
  try {
    const auth = (cloudbase as any).auth();
    // getCurrentUser / getUserInfo 返回的是用户对象本身；
    // getLoginState / getUser 返回 {user} 包装。两种都要认。
    for (const getter of [
      'getCurrentUser',
      'getUserInfo',
      'getLoginState',
      'getUser',
    ]) {
      if (typeof auth[getter] !== 'function') {
        continue;
      }
      try {
        const state = await auth[getter]();
        const u =
          normalizeUser(state?.user) ??
          normalizeUser(state?.data?.user) ??
          normalizeUser(state);
        if (u) {
          return u;
        }
      } catch {
        // 这个入口不可用，试下一个
      }
    }
    // 属性式兜底（部分版本直接挂在 auth 上）
    return normalizeUser(auth.currentUser) ?? normalizeUser(auth.user);
  } catch {
    return null;
  }
}

// ---------- 密码 / 用户名规则（与服务端一致：8~32 位，必须含字母和数字） ----------

export function validatePassword(pw: string): string | null {
  if (!pw || pw.length < 8) {
    return '密码至少 8 位';
  }
  if (pw.length > 32) {
    return '密码最多 32 位';
  }
  if (!/[A-Za-z]/.test(pw) || !/\d/.test(pw)) {
    return '密码必须同时包含字母和数字';
  }
  return null;
}

export function validateUsername(u: string): string | null {
  if (!u || u.trim().length < 3) {
    return '用户名至少 3 个字符';
  }
  if (u.trim().length > 20) {
    return '用户名最多 20 个字符';
  }
  if (!/^[A-Za-z0-9_]+$/.test(u.trim())) {
    return '用户名只能包含字母、数字和下划线';
  }
  return null;
}

// ---------- 邮箱验证码：发送 / 登录 / 注册 ----------

export type SendCodeResult = CloudResult<{
  /** 本次验证码的会话 id（verifyOtp / verify 都要用） */
  verificationId: string;
  /** 该邮箱是否已注册（true=老用户走纯登录；false=新用户需补用户名+密码） */
  isUser: boolean;
}>;

/**
 * 发送邮箱验证码（登录/注册一体）。
 * 返回 isUser 让 UI 决定：老用户只要输码；新用户要补用户名+密码一起提交。
 */
export async function sendEmailCode(email: string): Promise<SendCodeResult> {
  const cloudbase = await requireCloudBase();
  if (!cloudbase) {
    return {ok: false, error: 'CloudBase 未配置'};
  }
  try {
    const auth = (cloudbase as any).auth();
    const res = await withNetTimeout(
      auth.getVerification({
        email,
        usage: 'email',
        target: 'ANY',
      }),
      AUTH_NET_TIMEOUT,
    );
    const verificationId = res?.verification_id;
    if (!verificationId) {
      return {ok: false, error: pickError(res, '发送验证码失败')};
    }
    return {
      ok: true,
      data: {verificationId, isUser: res?.is_user === true},
    };
  } catch (e: any) {
    return {ok: false, error: pickError(e, '发送验证码失败')};
  }
}

/** 老用户（邮箱已注册）：验证码直接登录。 */
export async function verifyCodeSignIn(params: {
  email: string;
  code: string;
  verificationId: string;
}): Promise<CloudResult<CloudUser>> {
  const cloudbase = await requireCloudBase();
  if (!cloudbase) {
    return {ok: false, error: 'CloudBase 未配置'};
  }
  try {
    const auth = (cloudbase as any).auth();
    const out = await withNetTimeout(
      auth.verifyOtp({
        email: params.email,
        token: String(params.code),
        messageId: params.verificationId,
      }),
      AUTH_NET_TIMEOUT,
    );
    if (out?.error) {
      return {ok: false, error: pickError(out.error, '验证码校验失败')};
    }
    // 登录成功后本地会话已建立，用户信息可能挂在任意层级；
    // 都取不到就回登录态取当前用户（这是拿「已登录用户」的正规入口）。
    let user = extractUser(out) ?? (await getCloudUser());
    if (!user) {
      // 最后再走一遍 SDK 官方的「验证码登录」流程：
      // signInWithOtp({email}) 返回带 verifyOtp 回调的对象，回调里才真正建立会话。
      try {
        const otp = await withNetTimeout(
          auth.signInWithOtp({email: params.email}),
          AUTH_NET_TIMEOUT,
        );
        const signed = await otp?.data?.verifyOtp?.({
          token: String(params.code),
          messageId: params.verificationId,
        });
        user = extractUser(signed) ?? (await getCloudUser());
      } catch {
        // 这条路也走不通就按失败返回
      }
    }
    return user
      ? {ok: true, data: user}
      : {ok: false, error: '登录成功但未返回用户信息，请重试'};
  } catch (e: any) {
    return {ok: false, error: pickError(e, '验证码校验失败')};
  }
}

/**
 * 新用户注册：一个验证码完成「建号 + 设密码 + 设用户名」。
 * 流程：verify(验证码)→verification_token → signUp(email+password+token) →
 * updateUser(username)。密码规则见 validatePassword，调用前先校验。
 */
export async function verifyCodeRegister(params: {
  email: string;
  code: string;
  verificationId: string;
  username: string;
  password: string;
}): Promise<CloudResult<CloudUser>> {
  const cloudbase = await requireCloudBase();
  if (!cloudbase) {
    return {ok: false, error: 'CloudBase 未配置'};
  }
  try {
    const auth = (cloudbase as any).auth();

    // 1) 验证码 → verification_token
    const v = await withNetTimeout(
      auth.verify({
        verification_id: params.verificationId,
        verification_code: String(params.code),
      }),
      AUTH_NET_TIMEOUT,
    );
    const verificationToken = v?.verification_token;
    if (!verificationToken) {
      return {ok: false, error: pickError(v, '验证码校验失败')};
    }

    // 2) 建号（带密码）
    const up = await withNetTimeout(
      auth.signUp({
        email: params.email,
        password: params.password,
        verification_token: verificationToken,
        verification_code: String(params.code),
      }),
      AUTH_NET_TIMEOUT,
    );
    if (up?.error) {
      return {ok: false, error: pickError(up.error, '注册失败')};
    }

    // 3) 设用户名（有会话后走 updateUser）
    const un = await withNetTimeout(
      auth.updateUser({username: params.username.trim()}),
      AUTH_NET_TIMEOUT,
    );
    if (un?.error) {
      // 账号已建好、密码已设，用户名失败不算致命——返回用户并带提示
      const user = await getCloudUser();
      if (user) {
        return {ok: true, data: user};
      }
      return {ok: false, error: pickError(un.error ?? un, '设置用户名失败')};
    }

    const user = extractUser(un) ?? (await getCloudUser());
    return user
      ? {ok: true, data: user}
      : {ok: false, error: '注册成功但未返回用户信息，请重试'};
  } catch (e: any) {
    return {ok: false, error: pickError(e, '注册失败')};
  }
}

/** 用户名是否已被占用；查询失败返回 null（调用方自行决定放不放行）。 */
export async function isUsernameTaken(
  username: string,
): Promise<boolean | null> {
  const cloudbase = await requireCloudBase();
  if (!cloudbase) {
    return null;
  }
  try {
    const auth = (cloudbase as any).auth();
    const taken = await withNetTimeout(
      auth.isUsernameRegistered(username.trim()),
      AUTH_NET_TIMEOUT,
    );
    return taken === true;
  } catch {
    return null;
  }
}

// ---------- 修改密码（必须先过 QQ 邮箱验证码） ----------

/**
 * 发送改密验证码（走 resetPasswordForEmail：usage=RECOVERY, target=USER）。
 * 成功返回一次性 verify 闭包：verify(验证码, 新密码) 直接换密码，无需旧密码。
 */
export async function sendPasswordResetCode(email: string): Promise<
  CloudResult<{
    verify: (nonce: string, newPassword: string) => Promise<CloudResult<true>>;
  }>
> {
  const cloudbase = await requireCloudBase();
  if (!cloudbase) {
    return {ok: false, error: 'CloudBase 未配置'};
  }
  try {
    const auth = (cloudbase as any).auth();
    const res = await withNetTimeout(
      auth.resetPasswordForEmail(email),
      AUTH_NET_TIMEOUT,
    );
    if (res?.error) {
      return {ok: false, error: pickError(res.error, '发送验证码失败')};
    }
    const updateUser = res?.data?.updateUser;
    if (typeof updateUser !== 'function') {
      return {ok: false, error: 'SDK 返回异常（缺 updateUser）'};
    }
    const verify = async (
      nonce: string,
      newPassword: string,
    ): Promise<CloudResult<true>> => {
      try {
        const out = await withNetTimeout(
          updateUser({nonce: String(nonce), password: newPassword}),
          AUTH_NET_TIMEOUT,
        );
        if (out?.error) {
          return {ok: false, error: pickError(out.error, '修改密码失败')};
        }
        return {ok: true, data: true};
      } catch (e: any) {
        return {ok: false, error: pickError(e, '修改密码失败')};
      }
    };
    return {ok: true, data: {verify}};
  } catch (e: any) {
    return {ok: false, error: pickError(e, '发送验证码失败')};
  }
}

// ---------- 用户名 / 邮箱 + 密码 登录（跨设备） ----------

/**
 * 用「用户名或邮箱 + 密码」登录（其他设备用）。
 * id 含 @ 按邮箱走，否则按用户名走。
 */
export async function signInWithIdAndPassword(params: {
  id: string;
  password: string;
}): Promise<CloudResult<CloudUser>> {
  const cloudbase = await requireCloudBase();
  if (!cloudbase) {
    return {ok: false, error: 'CloudBase 未配置'};
  }
  const id = params.id.trim();
  if (!id || !params.password) {
    return {ok: false, error: '请输入账号和密码'};
  }
  try {
    const auth = (cloudbase as any).auth();
    const payload = id.includes('@')
      ? {email: id, password: params.password}
      : {username: id, password: params.password};
    const out = await withNetTimeout(
      auth.signInWithPassword(payload),
      AUTH_NET_TIMEOUT,
    );
    if (out?.error) {
      return {ok: false, error: pickError(out.error, '登录失败')};
    }
    // 登录成功后本地会话已建立，用户信息可能挂在任意层级；
    // 都取不到就回登录态取当前用户（这是拿「已登录用户」的正规入口）。
    const user = extractUser(out) ?? (await getCloudUser());
    return user
      ? {ok: true, data: user}
      : {ok: false, error: '登录成功但未返回用户信息，请重试'};
  } catch (e: any) {
    return {ok: false, error: pickError(e, '登录失败')};
  }
}

/** 退出云端登录。 */
export async function signOutCloud(): Promise<void> {
  const cloudbase = await requireCloudBase();
  if (!cloudbase) {
    return;
  }
  try {
    await (cloudbase as any).auth().signOut();
  } catch {
    // 退出失败不影响本地状态清理
  }
}

/**
 * 同步资料到云端账号（名字 / 用户名 / 头像 / 简介）。
 *
 * ⚠️ 写入口必须用 `updateUserBasicInfo`，不能用 `updateUser`：
 * 实测（2026-11-03）`updateUser` 只有 `username` 生效，
 * `name` / `picture` / `description` 等字段全部**静默丢弃**（不报错、也不生效）；
 * 而 `updateUserBasicInfo` 的字段映射是：
 *   nickname → 读回的 name
 *   description → 读回的 user_desc
 *   avatar_url → 读回的 picture
 *
 * 清空某字段用「单个空格」占位：CloudBase 会把 '' 和 null 直接过滤掉，
 * 全空时还会报「at least one field」。读取端 normalizeUser 会 trim 掉空格，
 * 还原成「空」。
 */
export async function syncCloudProfile(fields: {
  name?: string;
  username?: string;
  picture?: string;
  bio?: string;
}): Promise<CloudResult<CloudUser>> {
  const cloudbase = await requireCloudBase();
  if (!cloudbase) {
    return {ok: false, error: 'CloudBase 未配置'};
  }
  try {
    const auth = (cloudbase as any).auth();
    // 空串 → 空格占位（SDK 过滤空值）
    const blank = (v: string | undefined) =>
      v === undefined ? undefined : v.trim() === '' ? ' ' : v;

    // 顶层用户属性（nickname / description / avatar_url）
    const basic: Record<string, string> = {};
    if (fields.name !== undefined) {
      basic.nickname = blank(fields.name)!;
    }
    if (fields.bio !== undefined) {
      basic.description = blank(fields.bio)!;
    }
    if (fields.picture !== undefined) {
      basic.avatar_url = blank(fields.picture)!;
    }
    if (Object.keys(basic).length > 0) {
      const basicRes = await withNetTimeout(
        auth.updateUserBasicInfo(basic),
        SYNC_NET_TIMEOUT,
      );
      // SDK 失败时不一定抛错，而是把错误放在返回值里 —— 不检查的话
      // 「改名字/简介/头像失败」会被当成成功（界面显示已同步，实际没上去）。
      if (basicRes?.error) {
        return {ok: false, error: pickError(basicRes.error, '同步资料失败')};
      }
    }

    // username 只能走 updateUser（实测这条是通的）
    if (fields.username !== undefined) {
      const un = await withNetTimeout(
        auth.updateUser({username: blank(fields.username)!}),
        SYNC_NET_TIMEOUT,
      );
      if (un?.error) {
        return {ok: false, error: pickError(un.error, '同步用户名失败')};
      }
    }

    const user = await getCloudUser();
    return user
      ? {ok: true, data: user}
      : {ok: false, error: '同步完成但未返回用户信息'};
  } catch (e: any) {
    return {ok: false, error: pickError(e, '同步资料失败')};
  }
}

/**
 * 头像存储桶名（腾讯云控制台手动创建的桶，权限=公开读）。
 *
 * 旧接口 `cloudbase.uploadFile()` 只能写「环境默认桶」，而这个环境**没有
 * 默认桶**（会报 STORAGE_BUCKET_NOT_FOUND）。新版 `storage.from(bucket)`
 * 才能显式指定桶，所以头像一律走它。
 */
export const AVATAR_BUCKET = 'avatars';

/**
 * 上传头像到云存储，返回**永久公开 URL**（profile.picture 用）和 fileID（删旧文件用）。
 *
 * 防叠放：cloudPath 固定为 `avatar/<uid>/avatar.jpg`（对象存储同路径 PUT =
 * 覆盖），每个用户在云上永远只有一个头像对象；历史上的按时间戳旧文件由
 * profileSync 里的清理逻辑收尾。
 *
 * 因为路径固定，同一个路径的 fileID 也恒定 → 覆盖上传不会产生新的 fileID，
 * 也就不会在云空间里堆出一串没人引用的旧文件。
 *
 * 桶是公开读的，所以 picture 存**公开 URL**而不是临时链接：临时链接会过期，
 * 公开 URL 永久有效，换设备登录时直接就能显示。
 *
 * 体积硬保证：上传前过 ensureImageUnderLimit + 实测字节数，
 * 压不到 200KB 以内就放弃上传，绝不让超限文件上云。
 */
export async function uploadCloudAvatar(
  localPath: string,
  uid: string,
): Promise<CloudResult<{url: string; fileId: string; path: string}>> {
  const cloudbase = await requireCloudBase();
  if (!cloudbase) {
    return {ok: false, error: 'CloudBase 未配置'};
  }
  try {
    const compressed = await ensureImageUnderLimit(localPath);
    if (!compressed) {
      return {ok: false, error: '头像压缩后仍超过 200KB，已放弃上传'};
    }
    // 最后一道硬校验：上传前实测字节数。
    // 压缩逻辑已经保证 ≤200KB，这里再实测一次是防「压缩产物不是预期那个文件」
    // （缓存串了、stat 口径不一致等）的最后一道闸——宁可放弃上传，
    // 也绝不让超限文件上云。
    const bytes = await fileSizeBytes(compressed);
    if (bytes === null) {
      return {ok: false, error: '无法确认头像体积，已放弃上传'};
    }
    if (bytes > AVATAR_MAX_BYTES) {
      return {ok: false, error: '头像压缩后仍超过 200KB，已放弃上传'};
    }
    // 新版 API 传的是「文件内容」，先把本地文件读成字节
    const body = await readFileAsBytes(compressed);
    if (!body) {
      return {ok: false, error: '读取头像文件失败，已放弃上传'};
    }

    const cloudPath = `avatar/${uid}/avatar.jpg`;
    const bucket = (cloudbase as any).storage.from(AVATAR_BUCKET);
    const res = await withNetTimeout(
      bucket.upload(cloudPath, body, {
        contentType: 'image/jpeg',
        upsert: true, // 同路径覆盖，云上永远只有一个头像对象
      }),
      UPLOAD_NET_TIMEOUT,
    );
    if (res?.error) {
      return {ok: false, error: pickError(res.error, '上传头像失败')};
    }
    // ⚠️ 新版 API 返回的 `id` 是对象 UUID（如 e9471280-...），
    // 不是旧版的 `cloud://env.bucket/path` fileID，不能拿去 getTempFileURL。
    // 删除/定位对象一律用**相对路径**（`path`），这是唯一稳定标识。
    const objectId = String(res?.data?.id ?? '');
    const objectPath = String(res?.data?.path ?? cloudPath);

    // 公开桶 → 取永久公开 URL
    let url = res?.data?.fullPath ?? '';
    if (!/^https?:\/\//i.test(url)) {
      const pub = await bucket.getPublicUrl(objectPath);
      url = pub?.data?.publicUrl ?? '';
    }
    if (!url) {
      return {ok: false, error: '上传成功但取回地址失败'};
    }
    return {
      ok: true,
      data: {url, fileId: objectId, path: objectPath},
    };
  } catch (e: any) {
    return {ok: false, error: pickError(e, '上传头像失败')};
  }
}

/**
 * 用 fileID 换一个新的临时访问 URL。
 *
 * 云存储的临时 URL 会过期（几小时到几天不等），只有 fileID（cloud://...）
 * 是永久标识。所以资料里存 fileID，显示时现换临时 URL，
 * 否则换设备拉回来的头像会是一张裂图。
 */
export async function resolveCloudFileUrl(
  fileId: string,
): Promise<string | null> {
  if (!fileId) {
    return null;
  }
  const cloudbase = await requireCloudBase();
  if (!cloudbase) {
    return null;
  }
  try {
    const urlRes = await (cloudbase as any).getTempFileURL({
      fileList: [fileId],
    });
    const entry = Array.isArray(urlRes?.data)
      ? urlRes.data[0]
      : urlRes?.fileList?.[0];
    return entry?.tempFileURL ?? entry?.url ?? entry?.fileURL ?? null;
  } catch {
    return null;
  }
}

/**
 * 删除云存储里的头像对象（静默，失败忽略）。
 *
 * 入参可以是相对路径（`avatar/<uid>/avatar.jpg`）或旧版 `cloud://...` fileID。
 * 新版 API 的 `remove()` 只认桶内相对路径，所以统一归一化成相对路径。
 */
export async function deleteCloudFile(fileIdOrPath: string): Promise<void> {
  if (!fileIdOrPath) {
    return;
  }
  const cloudbase = await requireCloudBase();
  if (!cloudbase) {
    return;
  }
  // cloud://<bucket>/<path> → <path>；本身就是相对路径则原样用
  const relPath = fileIdOrPath.startsWith('cloud://')
    ? fileIdOrPath.slice(fileIdOrPath.indexOf('/') + 1)
    : fileIdOrPath;

  try {
    const bucket = (cloudbase as any).storage?.from?.(AVATAR_BUCKET);
    if (bucket?.remove) {
      // 依次试几种参数形式：不同版本对「相对路径 / bucket 前缀路径」接受度不同
      const candidates = [relPath, `${AVATAR_BUCKET}/${relPath}`];
      for (const p of candidates) {
        try {
          const r = await bucket.remove([p]);
          if (!r?.error) {
            // remove 成功不代表真删了，用 exists 复核一次
            const ex = await bucket.exists?.(relPath);
            if (ex?.data === false) {
              return;
            }
          }
        } catch {
          // 试下一种形式
        }
      }
    }
    // 兜底：旧接口（依赖环境默认桶，多半会失败，但无害）
    await (cloudbase as any).deleteFile?.({fileList: [fileIdOrPath]});
  } catch {
    // 静默：删不掉也只是云存储留一个孤儿文件
  }
}
