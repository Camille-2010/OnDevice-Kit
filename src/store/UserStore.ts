import {makeAutoObservable} from 'mobx';
import AsyncStorage from '@react-native-async-storage/async-storage';
import {makePersistable} from 'mobx-persist-store';

/**
 * 本地账号资料。
 *
 * 现在只存在本机（AsyncStorage），但字段按「以后要登录云端」的形状定义：
 * username / email 是将来绑定云端账号的键，avatarUri 将来可直接指向云端头像。
 * 云同步接入时只需要在这些字段上做同步，不用改 UI。
 */
export interface UserProfile {
  name: string;
  bio: string;
  username: string;
  email: string;
  avatarUri?: string;
}

const DEFAULT_NAME = '本地 AI 用户';
const DEFAULT_USERNAME = 'local_user';

class UserStore {
  name: string = DEFAULT_NAME;
  bio: string = '';
  username: string = DEFAULT_USERNAME;
  email: string = '';
  /**
   * 头像 URI。
   *
   * 必须写成 `= undefined` 而不是 `avatarUri?: string;`：
   * 项目 babel 用 loose class-properties，没有初始值的字段不会成为实例自有属性，
   * `makeAutoObservable` 就收集不到它 → 赋值不触发重渲染、也不被
   * mobx-persist-store 持久化（换完头像各页面都不更新、重启就丢）。
   */
  avatarUri: string | undefined = undefined;
  /** 云端账号 uid（CloudBase 邮箱验证码登录成功后写入；空 = 未登录） */
  cloudUid: string = '';
  /**
   * 当前头像在云存储里的**相对路径**（`avatar/<uid>/avatar.jpg`）。
   *
   * 不用新版 API 返回的 `id`：那是个对象 UUID，不是旧版 `cloud://` fileID，
   * 既不能换 URL 也不能直接定位文件；相对路径才是删除/覆盖的稳定标识。
   */
  cloudAvatarPath: string = '';
  /**
   * 已成功上传到云端的**本地头像源 uri**。
   *
   * 本机头像一直是 `file://`（不会因为上传就变成远程 URL），
   * 没有这个标记的话，每次启动都会误判「本机头像还没同步」→ 反复重传。
   * 只有 avatarUri 变了（用户换了新头像）才需要再传一次。
   */
  cloudAvatarSourceUri: string = '';
  /**
   * 待清理的孤儿头像路径列表。
   *
   * 云端固定路径是覆盖语义，正常只会有一个文件；
   * 但历史遗留（老版本按时间戳命名）或换设备后路径变化会留下孤儿，
   * 记下来下次同步时一并删。
   */
  cloudAvatarHistory: string[] = [];
  /**
   * 本机资料是否被用户改过。
   *
   * 决定同步方向（双向合并的核心判据）：
   *   · true  → 用户在本机改过 → 以本机为准推云端
   *   · false → 本机还是原样   → 以云端为准拉回本机
   * 换设备/重装后本机是默认值，老用户登录就能把云端的头像、名字、
   * 用户名、简介一次性拉回来，而不是拿本地默认值把云端覆盖掉。
   */
  profileDirty: boolean = false;

  constructor() {
    makeAutoObservable(this);

    makePersistable(this, {
      name: 'UserStore',
      properties: [
        'name',
        'bio',
        'username',
        'email',
        'avatarUri',
        'cloudUid',
        'cloudAvatarPath',
        'cloudAvatarSourceUri',
        'cloudAvatarHistory',
        'profileDirty',
      ],
      storage: AsyncStorage,
    });
  }

  get displayName(): string {
    return this.name.trim() || DEFAULT_NAME;
  }

  get initials(): string {
    const n = this.displayName.trim();
    return n ? n.charAt(0).toUpperCase() : 'A';
  }

  get hasCloudAccount(): boolean {
    return !!this.email.trim() || this.username !== DEFAULT_USERNAME;
  }

  /** 是否已登录云端（CloudBase 邮箱验证码会话） */
  get isCloudLoggedIn(): boolean {
    return !!this.cloudUid;
  }

  setName(v: string) {
    this.name = v;
    this.profileDirty = true;
  }

  setBio(v: string) {
    this.bio = v;
    this.profileDirty = true;
  }

  setUsername(v: string) {
    this.username = v.trim();
    this.profileDirty = true;
  }

  setEmail(v: string) {
    // 邮箱来自云端登录身份，不是用户的本地编辑，不置脏
    this.email = v.trim();
  }

  /**
   * 写入「来自云端」的资料（把云端内容搬回本机）。
   *
   * 不置 profileDirty —— 这不是用户的本地编辑。
   * avatarUri 传 undefined 表示「云端没这个字段，本地保持不动」；
   * 传空串表示「云端明确没有头像，清掉本机头像」。
   */
  applyCloudProfile(p: {
    name?: string;
    bio?: string;
    username?: string;
    avatarUri?: string;
  }) {
    if (p.name !== undefined) {
      this.name = p.name;
    }
    if (p.bio !== undefined) {
      this.bio = p.bio;
    }
    if (p.username !== undefined) {
      this.username = p.username.trim();
    }
    if (p.avatarUri !== undefined) {
      this.avatarUri = p.avatarUri || undefined;
    }
    this.profileDirty = false;
  }

  /**
   * 标记「本机内容已与云端一致」。
   * 推送到云端成功后调用，避免每次启动都再推一遍。
   */
  markProfileSynced() {
    this.profileDirty = false;
  }

  /** 标记「本机资料有需要上传云端的内容」 */
  markProfileDirty() {
    this.profileDirty = true;
  }

  /** 记下一个待清理的孤儿头像 fileID */
  addCloudAvatarHistory(fileId: string) {
    if (!fileId || this.cloudAvatarHistory.includes(fileId)) {
      return;
    }
    this.cloudAvatarHistory = [...this.cloudAvatarHistory, fileId];
  }

  /** 取走并清空孤儿列表（清理动作只做一次） */
  takeCloudAvatarHistory(): string[] {
    const list = this.cloudAvatarHistory;
    this.cloudAvatarHistory = [];
    return list;
  }

  /** 本机资料是否还是初始状态（没改过名字/简介/用户名/头像） */ get isProfilePristine(): boolean {
    return (
      (!this.name.trim() || this.name.trim() === DEFAULT_NAME) &&
      !this.bio.trim() &&
      (!this.username.trim() || this.username === DEFAULT_USERNAME) &&
      !this.avatarUri
    );
  }

  setCloudUid(v: string) {
    this.cloudUid = v || '';
  }

  setCloudAvatarPath(v: string) {
    this.cloudAvatarPath = v || '';
  }

  setCloudAvatarSourceUri(v: string) {
    this.cloudAvatarSourceUri = v || '';
  }

  /** 登录成功后一次性写入云端身份 */
  setCloudLogin(user: {uid: string; email?: string}) {
    this.cloudUid = user.uid || '';
    if (user.email) {
      this.email = user.email.trim();
    }
  }

  /** 退出云端登录 */
  clearCloudLogin() {
    this.cloudUid = '';
  }

  setAvatarUri(uri?: string) {
    this.avatarUri = uri;
    this.profileDirty = true;
  }

  /** 恢复默认头像（清除自定义图片） */
  resetAvatar() {
    this.avatarUri = undefined;
    this.profileDirty = true;
  }

  toProfile(): UserProfile {
    return {
      name: this.name,
      bio: this.bio,
      username: this.username,
      email: this.email,
      avatarUri: this.avatarUri,
    };
  }
}

export const userStore = new UserStore();
