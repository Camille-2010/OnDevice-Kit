import {makeAutoObservable, runInAction} from 'mobx';
import {makePersistable} from 'mobx-persist-store';
import AsyncStorage from '@react-native-async-storage/async-storage';

import {
  BUILTIN_ENGINES,
  DEFAULT_ENGINE_ID,
  EngineModel,
  EngineSpec,
  findEngine,
  findPhoneControlModel,
  PHONE_CONTROL_MODELS,
  PhoneControlModel,
} from '../services/modelDock/registry';
import {
  clearEngineKey,
  readAllEngineKeys,
  readEngineKey,
  writeEngineKey,
} from '../services/modelDock/storage';
import {isCloudBaseConfigured} from '../services/cloudbase';
import {getCloudUser, type CloudUser} from '../services/cloudbase/auth';
import {pullVault, pushVault} from '../services/cloudbase/secretVault';
import {userStore} from './UserStore';

/**
 * 无密钥时抛出的错误文案（BYOK 拦截提示，需求明确指定的措辞）。
 */
export const MODEL_DOCK_KEY_MISSING_ERROR =
  '请先在设置中配置当前模型的 API Key';

/**
 * 云端备份上传的串行链（模块级，不参与 MobX 观察）。
 * 保证多次保存触发的同步按顺序执行，避免旧快照后到覆盖新值。
 */
let vaultSyncChain: Promise<void> = Promise.resolve();

/**
 * 模型扩展坞（Model Dock）—— 多引擎动态路由 + BYOK + 上下文记忆的中枢。
 *
 * 一、多引擎路由：`currentModelId` 记录当前选中的模型；`resolveActiveRequest()`
 *     据此返回对应厂家的 baseUrl / modelName / apiKey，供请求层发往正确地址。
 * 二、BYOK：每个引擎的 API Key 独立存本地 react-native-mmkv（见 storage.ts）。
 *     每次请求前读一次，读不到 → 抛 MODEL_DOCK_KEY_MISSING_ERROR 拦截请求。
 * 三、上下文记忆：切换 currentModel 不碰任何聊天消息；请求时把完整历史一起
 *     发过去（由 useChatSession 组装 messages），新模型接着上文继续对话。
 *
 * 密钥只存 mmkv、不进 MobX 持久化（AsyncStorage 只持久化 enabled /
 * currentModelId 两个非敏感字段），避免明文落盘到普通 KV。
 */
class ModelDockStore {
  /**
   * 扩展坞是否接管**主聊天**的请求。
   *
   * 界面上不再放在扩展坞首页（那个位置让给「操作手机」了），
   * 开关搬到「多引擎路由」页顶部，语义不变：
   *   false → 主聊天继续用本地 / 云端 API 模型；true → 按 currentModel 走。
   * 「扩展坞对话」（DockChatScreen）有自己的发送链路，不受这个开关影响。
   */
  enabled = false;
  /** 当前选中的模型 id（对应 registry 里的引擎 id）。 */
  currentModelId: string = DEFAULT_ENGINE_ID;
  /**
   * 本次会话最近一次实际发请求用的模型 id（不持久化）。
   * 用于在对话里检测「用户切换了模型」——切换时插一条系统提示
   * 「已切换到 XX，上下文接续」，并把历史按新模型预算压缩。
   */
  lastSentModelId: string | null = null;
  /**
   * 每个厂家（引擎）下用户选中的模型名。切换厂家时自动落到
   * 该厂家上次选中的模型（或默认第一个）。持久化——用户的选择被记住。
   */
  modelChoice: Record<string, string> = {};
  /**
   * 阿里百炼 Workspace ID（GUI-Plus 操控通道用）：百炼控制台里
   * 业务空间的 ID，填进专用端点才能调 gui-plus。选填——不填则
   * 先试 DashScope 标准端点。持久化。
   */
  guiWorkspaceId: string = '';

  setGuiWorkspaceId(v: string) {
    this.guiWorkspaceId = v.trim();
  }
  /**
   * 每个厂家（引擎）下用户设置的「思考深度」预算（token）。
   * 仅对该厂家旗下带 `thinkingBudget` 配置的模型有意义；未设置时回落到模型默认值。
   * 持久化——用户的深度偏好被记住。
   */
  thinkingBudget: Record<string, number> = {};
  /**
   * 每个厂家（引擎）下用户设置的「思考强度」档位（low / medium / high 等）。
   * 仅对该厂家旗下带 `reasoningEffort` 配置的模型有意义；未设置时回落到模型默认值。
   * 持久化——用户的强度偏好被记住。
   */
  reasoningEffort: Record<string, string> = {};
  /* ───────────── 操作手机（GUI 操控） ─────────────
   * 三重门禁，缺一不可：
   *   1. phoneControlEnabled      —— 用户主动开启的总闸
   *   2. phoneControlPolicyAccepted —— 已阅读并同意免责声明（首次开启时弹窗）
   *   3. 无障碍权限 + 对应厂家的 API Key（运行时检测，不持久化）
   * 关闭 1 即刻停止一切截屏与点击；2 记住用户已同意，下次不再重复弹。
   */
  /** 操作手机总开关（持久化）。 */
  phoneControlEnabled = false;
  /** 是否已同意免责声明（持久化）。 */
  phoneControlPolicyAccepted = false;
  /** 选定用于操控手机的模型（持久化）；目前只有 autoglm-phone。 */
  phoneControlModelName = 'autoglm-phone';
  /**
   * 无障碍权限是否就绪（**不持久化**，每次启动由界面查询后回写）。
   *
   * 为什么必须放进内存状态：MIUI 在应用被强杀后会**回收无障碍授权**
   * （实测 `am force-stop` 后 `enabled_accessibility_services` 直接被清空）。
   * 若只看开关，会出现「开关开着但一执行就报未授权」的错觉，
   * 所以门禁要读这份实时状态。
   */
  phoneControlAccessibilityReady = false;
  /**
   * 密钥的内存镜像，仅用于 UI 显示「已配置/未配置」与回填输入框。
   * 真实存储在 mmkv；这里不持久化。
   */
  private keyCache: Record<string, string> = {};
  private keyCacheUid: string | null = null;
  /**
   * 密钥变更代数：每次保存 / 清除自增。
   *
   * 用途：密钥页与「多引擎路由」页都支持填写 API Key，两处必须**实时双向同步**。
   * `getKey` 会优先读 `keyCache`（本会话写过的才有），从没写过时直接读 mmkv，
   * 这条路径本身没有可观察依赖；界面只要在渲染期读一下本字段，就能在任意一处
   * 保存/清除后立刻重渲染，把最新的密钥/绑定状态同步过去。
   */
  keyRevision = 0;

  /* ───────────── 云端密钥备份（vault） ─────────────
   * 两处入口（设置 →「AI 服务」页 / 「多引擎路由」页）各有一个「自动云端保存」
   * 开关，**两个状态互相独立、互不联动**（用户要求）。
   * 但云端只有一份备份，所以最终是否上传取「两处都开」：
   * 任一处关掉就不再上传，保证「关掉开关 = 只存本机」这句话在两处都成立。
   * vaultStatus / vaultMessage：仅内存，用于卡片上的状态提示。
   */
  cloudKeySaveEnabled = true; // 「AI 服务」页卡片
  cloudKeySaveEnabledEngines = true; // 「多引擎路由」页卡片
  vaultStatus: 'idle' | 'syncing' | 'ok' | 'error' = 'idle';
  vaultMessage = '';

  constructor() {
    makeAutoObservable<ModelDockStore, 'keyCache' | 'keyCacheUid'>(this, {
      keyCache: false,
      keyCacheUid: false,
    });
    makePersistable(this, {
      name: 'ModelDockStore',
      properties: [
        'enabled',
        'currentModelId',
        'modelChoice',
        'guiWorkspaceId',
        'thinkingBudget',
        'reasoningEffort',
        'phoneControlEnabled',
        'phoneControlPolicyAccepted',
        'phoneControlModelName',
        'cloudKeySaveEnabled',
        'cloudKeySaveEnabledEngines',
      ],
      storage: AsyncStorage,
    });
  }

  /** 两处开关都开 = 真正会上传；任一处关闭则只存本机。 */
  get vaultSyncEnabled(): boolean {
    return this.cloudKeySaveEnabled && this.cloudKeySaveEnabledEngines;
  }

  /** 内置引擎列表（只读）。 */
  get engines(): EngineSpec[] {
    return BUILTIN_ENGINES;
  }

  /** 当前选中的引擎规格。 */
  get currentModel(): EngineSpec | undefined {
    return findEngine(this.currentModelId);
  }

  /** 扩展坞是否「在接管聊天请求」：启用且已选模型。 */
  get active(): boolean {
    return this.enabled && !!this.currentModel;
  }

  setEnabled(v: boolean) {
    this.enabled = v;
  }

  /* ───────────── 操作手机 ───────────── */

  /** 全部可用于操控手机的模型（界面用来标注「只有哪些模型可以」）。 */
  get phoneControlModels(): PhoneControlModel[] {
    return PHONE_CONTROL_MODELS;
  }

  /** 当前选定的操控模型规格。 */
  get phoneControlModel(): PhoneControlModel | undefined {
    return findPhoneControlModel(this.phoneControlModelName);
  }

  /** 操控模型所属的引擎（复用它的 baseUrl 与 API Key）。 */
  get phoneControlEngine(): EngineSpec | undefined {
    const m = this.phoneControlModel;
    return m ? findEngine(m.engineId) : undefined;
  }

  /**
   * 操控指令的放行判定。**所有操作手机的入口都必须先问它**。
   * 返回 null = 可用；否则返回给用户看的原因（中文、可直接展示）。
   */
  get phoneControlBlockReason(): string | null {
    if (!this.phoneControlEnabled) {
      return '操作手机尚未开启，请先在模型扩展坞里打开开关';
    }
    if (!this.phoneControlPolicyAccepted) {
      return '尚未确认免责声明，请重新开启开关并阅读提示';
    }
    if (!this.phoneControlAccessibilityReady) {
      return '无障碍权限未开启，请到「系统设置 → 无障碍」启用操作手机服务';
    }
    const model = this.phoneControlModel;
    const engine = this.phoneControlEngine;
    if (!model || !engine) {
      return '当前版本没有可用的手机操控模型';
    }
    // 读 keyRevision，让密钥页保存/清除后这里能重新求值
    void this.keyRevision;
    // 三层通道的鉴权要求：
    //   · 树模式（第 1 层）→ 当前对话模型的 Key（任意厂家都行）
    //   · AutoGLM / GUI-Plus（第 2/3 层）→ 智谱 / 通义 Key
    // 任一可用即放行——树模式用当前引擎的 Key 就够了。
    const dockKey = this.getKey(this.currentModelId);
    if (dockKey) {
      return null;
    }
    if (!this.getKey(engine.id)) {
      return `请先为「${engine.vendor}」配置 API Key，${model.label} 需要它鉴权`;
    }
    return null;
  }

  /** 是否可以执行操控指令。 */
  get canUsePhoneControl(): boolean {
    return this.phoneControlBlockReason === null;
  }

  /** 打开 / 关闭操作手机总闸。关闭时只在内存与持久化里落一个 false。 */
  setPhoneControlEnabled(v: boolean) {
    this.phoneControlEnabled = v;
  }

  /** 记录「用户已阅读并同意免责声明」。 */
  acceptPhoneControlPolicy() {
    this.phoneControlPolicyAccepted = true;
  }

  /** 回写无障碍权限的实时状态（由界面查询后调用）。 */
  setPhoneControlAccessibilityReady(ready: boolean) {
    this.phoneControlAccessibilityReady = ready;
  }

  /** 切换操控模型（目前只有一项，留好扩展位）。 */
  setPhoneControlModel(modelName: string) {
    if (findPhoneControlModel(modelName)) {
      this.phoneControlModelName = modelName;
    }
  }

  /**
   * 解析「操控手机」请求的接入点。
   *
   * ⚠️ 与 `resolveActiveRequest()` **刻意分开**：聊天用的是用户当前选中的
   * 模型，操控必须固定走 GUI 专用模型（autoglm-phone），两者不能混。
   * 未通过门禁时抛错，错误文案可直接展示。
   */
  resolvePhoneControlRequest(): {
    baseUrl: string;
    modelName: string;
    modelLabel: string;
    vendor: string;
    apiKey: string;
    /** 单步动作的历史预算（字符）：历史只留文本，别把截图塞进来。 */
    historyBudgetChars: number;
  } {
    const blocked = this.phoneControlBlockReason;
    if (blocked) {
      throw new Error(blocked);
    }
    const model = this.phoneControlModel!;
    const engine = this.phoneControlEngine!;
    return {
      baseUrl: engine.baseUrl.replace(/\/+$/, ''),
      modelName: model.modelName,
      modelLabel: model.label,
      vendor: model.vendor,
      apiKey: this.getKey(engine.id),
      historyBudgetChars: 6000,
    };
  }

  setCurrentModel(id: string) {
    if (findEngine(id)) {
      this.currentModelId = id;
    }
  }

  /** 某厂家下用户选中的模型（没选过 = 该厂家的默认第一个）。 */
  getSelectedModel(engineId: string): EngineModel | undefined {
    const engine = findEngine(engineId);
    if (!engine) {
      return undefined;
    }
    const chosen = this.modelChoice[engineId];
    return engine.models.find(m => m.modelName === chosen) ?? engine.models[0];
  }

  /** 在某厂家下选中一个模型（校验该厂家确实提供它）。 */
  selectModel(engineId: string, modelName: string) {
    const engine = findEngine(engineId);
    if (!engine) {
      return;
    }
    if (engine.models.some(m => m.modelName === modelName)) {
      runInAction(() => {
        this.modelChoice[engineId] = modelName;
      });
    }
  }

  /**
   * 取某厂家当前模型的「思考深度」预算（token）。
   * 仅当当前选中的模型带 `thinkingBudget` 配置时才有意义；否则返回 undefined。
   * 用户未手动设置时回落到模型配置的 default。
   */
  getThinkingBudget(engineId: string): number | undefined {
    const selected = this.getSelectedModel(engineId);
    const cfg = selected?.thinkingBudget;
    if (!cfg) {
      return undefined;
    }
    return this.thinkingBudget[engineId] ?? cfg.default;
  }

  /** 设置某厂家的思考深度预算（按模型配置的 min/max/step 夹紧）。 */
  setThinkingBudget(engineId: string, value: number) {
    const selected = this.getSelectedModel(engineId);
    const cfg = selected?.thinkingBudget;
    if (!cfg) {
      return;
    }
    const clamped = Math.max(cfg.min, Math.min(cfg.max, value));
    runInAction(() => {
      this.thinkingBudget[engineId] = clamped;
    });
  }

  /**
   * 取某厂家当前模型的「思考强度」档位（字符串）。
   * 仅当当前选中的模型带 `reasoningEffort` 配置时才有意义；否则返回 undefined。
   * 用户未手动设置时回落到模型配置的 default。
   */
  getReasoningEffort(engineId: string): string | undefined {
    const selected = this.getSelectedModel(engineId);
    const cfg = selected?.reasoningEffort;
    if (!cfg) {
      return undefined;
    }
    return this.reasoningEffort[engineId] ?? cfg.default;
  }

  /** 设置某厂家的思考强度档位（仅接受模型配置里的合法 options）。 */
  setReasoningEffort(engineId: string, value: string) {
    const selected = this.getSelectedModel(engineId);
    const cfg = selected?.reasoningEffort;
    if (!cfg || !cfg.options.includes(value)) {
      return;
    }
    runInAction(() => {
      this.reasoningEffort[engineId] = value;
    });
  }

  /** 读某引擎的 API Key（内存镜像优先，回退 mmkv）。
   *  ⚠️ 这里**不写缓存**：getKey 会在 observer 的 render 里被 hasKey 调用，
   *  渲染期改 observable 会触发 MobX 警告/重渲染。缓存只在 saveKey/clearKey
   *  （用户动作）里写，读不到时直接读 mmkv（同步、很快）。 */
  getKey(engineId: string): string {
    const uid = this.ensureKeyScope();
    if (engineId in this.keyCache) {
      return this.keyCache[engineId];
    }
    return readEngineKey(engineId, uid);
  }

  private ensureKeyScope(): string {
    const uid = userStore.cloudUid;
    if (this.keyCacheUid !== uid) {
      this.keyCache = {};
      this.keyCacheUid = uid;
    }
    return uid;
  }

  /** 该引擎是否已配置密钥。 */
  hasKey(engineId: string): boolean {
    return this.getKey(engineId).length > 0;
  }

  /**
   * 保存某引擎的 API Key（写 mmkv + 更新内存镜像），并按开关自动同步云端。
   *
   * 登录门禁（用户要求）：未登录云端账号一律拒绝写入并返回 false。
   * 放在 store 层而不是只放按钮上，是为了让「任何调用方」都绕不过去；
   * 密钥与云端账号绑定，换手机用同一账号登录后才能取回。
   */
  saveKey(engineId: string, key: string): boolean {
    if (!userStore.isCloudLoggedIn) {
      return false;
    }
    const k = key.trim();
    const uid = this.ensureKeyScope();
    writeEngineKey(engineId, k, uid);
    runInAction(() => {
      this.keyCache[engineId] = k;
      // 通知两处界面（多引擎路由 / 密钥管理）同步刷新
      this.keyRevision += 1;
    });
    // 开启了自动云端保存：把最新密钥加密同步到 vault（未登录/未配置会静默跳过）
    void this.syncVaultToCloud();
    return true;
  }

  /** 清除某引擎的 API Key（并同步云端，把该密钥从备份里移除）。 */
  clearKey(engineId: string) {
    const uid = this.ensureKeyScope();
    clearEngineKey(engineId, uid);
    runInAction(() => {
      this.keyCache[engineId] = '';
      this.keyRevision += 1;
    });
    void this.syncVaultToCloud();
  }

  /* ───────────── 云端密钥备份（vault）操作 ───────────── */

  /** 切换「AI 服务」页卡片上的开关。开启时立刻把现有全部密钥推一次。 */
  setCloudKeySaveEnabled(v: boolean) {
    this.cloudKeySaveEnabled = v;
    if (v && this.vaultSyncEnabled) {
      void this.syncVaultToCloud();
    }
  }

  /** 切换「多引擎路由」页卡片上的开关（与上面那个互相独立）。 */
  setCloudKeySaveEnabledEngines(v: boolean) {
    this.cloudKeySaveEnabledEngines = v;
    if (v && this.vaultSyncEnabled) {
      void this.syncVaultToCloud();
    }
  }

  /**
   * 把本机全部密钥加密同步到云端。
   * 门禁：两处开关都开 + CloudBase 已配置 + 已登录；任一不满足直接静默返回，
   * 绝不影响本地保存（本地永远先落盘）。
   *
   * ⚠️ 串行化：保存/清除会连续触发多次同步，若并发上传，网络乱序可能让
   * 「较早的快照」最后落盘，把云端备份覆盖成旧值。这里用一条链把每次同步
   * 排队，后一次必然读到最新密钥表、且后写。
   */
  async syncVaultToCloud(): Promise<void> {
    const run = async () => {
      try {
        if (!this.vaultSyncEnabled || !isCloudBaseConfigured) {
          return;
        }
        // 显式标注类型：`let user = null` 会被推断成 null 字面量类型，
        // 后面赋值 CloudUser 就报 TS2322（tsc 全量才看得到）
        let user: CloudUser | null = null;
        try {
          user = await getCloudUser();
        } catch {
          user = null;
        }
        if (!user) {
          // 本地记录着 uid（界面显示已登录）但云端会话已失效：不能静默跳过，
          // 否则用户以为备份成功、实际什么都没传。
          if (userStore.isCloudLoggedIn) {
            runInAction(() => {
              this.vaultStatus = 'error';
              this.vaultMessage = '登录状态已过期，请重新登录后再备份';
            });
          }
          return; // 未登录：不打扰，密钥只留本机
        }
        if (!userStore.isCloudLoggedIn || user.uid !== userStore.cloudUid) {
          runInAction(() => {
            this.vaultStatus = 'error';
            this.vaultMessage = '云端账号与本地密钥账号不一致，已停止备份';
          });
          return;
        }
        const keys = await readAllEngineKeys(user.uid);
        if (userStore.cloudUid !== user.uid) {
          return;
        }
        runInAction(() => {
          this.vaultStatus = 'syncing';
        });
        const r = await pushVault(user.uid, keys);
        if (userStore.cloudUid !== user.uid) {
          return;
        }
        runInAction(() => {
          if (r.ok) {
            this.vaultStatus = 'ok';
            this.vaultMessage =
              r.data.count > 0
                ? `已加密备份 ${r.data.count} 个密钥到云端`
                : '已清空云端备份';
          } else {
            this.vaultStatus = 'error';
            this.vaultMessage = r.error;
          }
        });
      } catch (e: any) {
        // 兜底：任何意外都不能变成未捕获异常（开发态会直接红屏）
        runInAction(() => {
          this.vaultStatus = 'error';
          this.vaultMessage = e?.message ?? '云端同步失败';
        });
      }
    };
    // 排队：上一次失败也要继续跑下一次
    vaultSyncChain = vaultSyncChain.then(run, run);
    return vaultSyncChain;
  }

  /** 一键从云端恢复备份到本机（返回结果供界面提示）。 */
  async restoreVaultFromCloud(): Promise<{ok: boolean; message: string}> {
    if (!isCloudBaseConfigured) {
      return {ok: false, message: '云端未配置'};
    }
    let user: CloudUser | null = null;
    try {
      user = await getCloudUser();
    } catch {
      user = null;
    }
    if (!user) {
      return {ok: false, message: '请先在「我的 → 个人资料」登录云端账号'};
    }
    if (!userStore.isCloudLoggedIn || user.uid !== userStore.cloudUid) {
      return {ok: false, message: '云端账号与本地登录状态不一致，请重新登录'};
    }
    const uid = this.ensureKeyScope();
    runInAction(() => {
      this.vaultStatus = 'syncing';
      this.vaultMessage = '正在获取云端备份…';
    });
    const r = await pullVault(user.uid);
    if (userStore.cloudUid !== user.uid) {
      return {ok: false, message: '登录账号已切换，请重新恢复'};
    }
    if (!r.ok) {
      runInAction(() => {
        this.vaultStatus = 'error';
        this.vaultMessage = r.error;
      });
      return {ok: false, message: r.error};
    }
    const entries = Object.entries(r.data).filter(([, v]) => !!v);
    if (entries.length === 0) {
      runInAction(() => {
        this.vaultStatus = 'ok';
        this.vaultMessage = '云端备份为空';
      });
      return {ok: false, message: '云端备份为空'};
    }
    // 写回本机 Keychain（直接用底层写入，避免再次触发自动同步，造成回环）
    for (const [engineId, key] of entries) {
      writeEngineKey(engineId, key, uid);
    }
    runInAction(() => {
      for (const [engineId, key] of entries) {
        this.keyCache[engineId] = key;
      }
      this.keyRevision += 1;
      this.vaultStatus = 'ok';
      this.vaultMessage = `已从云端恢复 ${entries.length} 个密钥`;
    });
    return {ok: true, message: `已从云端恢复 ${entries.length} 个密钥`};
  }

  /**
   * 请求前解析「当前模型」的接入点。
   *
   * 「当前模型」= 当前厂家（currentModelId）+ 用户在该厂家下选中的模型
   * （modelChoice，没选过 = 默认第一个）。每次调用都去 mmkv 读 API Key：
   *   · 无 key → 抛 MODEL_DOCK_KEY_MISSING_ERROR，上层据此拦截并提示。
   *   · 有 key → 返回接入点与该模型的能力/预算，请求层发出。
   */
  resolveActiveRequest(): {
    baseUrl: string;
    modelName: string;
    modelLabel: string;
    apiKey: string;
    historyBudgetChars: number;
    vision: boolean;
    thinking: boolean;
    /** 当前模型的思考深度预算（token）；不支持时为 undefined。 */
    thinkingBudget: number | undefined;
    /** 当前模型的思考强度档位（reasoning_effort 字符串）；不支持时为 undefined。 */
    reasoningEffort: string | undefined;
  } {
    const engine = this.currentModel;
    if (!engine) {
      throw new Error('未选择模型，请在模型扩展坞中选择一个模型');
    }
    const apiKey = this.getKey(engine.id);
    if (!apiKey) {
      throw new Error(MODEL_DOCK_KEY_MISSING_ERROR);
    }
    const selected = this.getSelectedModel(engine.id) ?? engine.models[0];
    const tbConfig = selected.thinkingBudget;
    const thinkingBudget =
      tbConfig !== undefined
        ? (this.thinkingBudget[engine.id] ?? tbConfig.default)
        : undefined;
    const reConfig = selected.reasoningEffort;
    const reasoningEffort =
      reConfig !== undefined
        ? (this.reasoningEffort[engine.id] ?? reConfig.default)
        : undefined;
    return {
      baseUrl: engine.baseUrl.replace(/\/+$/, ''),
      modelName: selected.modelName,
      modelLabel: selected.label,
      apiKey,
      historyBudgetChars:
        selected.historyBudgetChars ?? engine.historyBudgetChars,
      vision: !!selected.vision,
      thinking: !!selected.thinking,
      // 仅当当前模型支持可调思考深度时才有值；请求层据此注入
      // enable_thinking + thinking_budget（DashScope / 阿里云 QwQ 专用）。
      thinkingBudget,
      // 仅当当前模型支持思考强度档位时才有值；请求层据此注入
      // reasoning_effort（Groq 等 OpenAI 兼容接口的字符串档位）。
      reasoningEffort,
    };
  }
}

export const modelDockStore = new ModelDockStore();
