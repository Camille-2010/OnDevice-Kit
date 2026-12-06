/**
 * QQ 机器人（一体机）状态中枢。
 *
 * 持有四样东西：
 *  1. 配置（持久化）—— WS 地址、大脑模式、群回复策略、系统提示词
 *  2. 运行时状态（不持久化）—— 连接状态、日志
 *  3. 客户端实例 —— OneBotClient + QqBridge（连起来）
 *  4. 手机端底座 —— 部署 / NapCat 会话 / 扫码登录（一体机自有底座）
 *
 * 分层关系（重要，别混）：
 *  - 「部署」= 装 Ubuntu + QQ + NapCat 到 App 私有目录（deployQqRuntime）
 *  - 「底座」= 起 NapCat 长驻会话，让它监听本机 WS:3001（startBot）
 *  - 「连接」= App 的 OneBotClient 连上 WS:3001 收发消息（connect，原有逻辑）
 *  三者依次进行：部署 → 启动底座 → 连接。任一步失败都不影响其它页。
 *
 * 为什么不把连接/运行态持久化：App 重启后 socket 和子进程一定没了，持久化一个
 * 「已连接」只会骗人；地址/模式这些用户设置才需要记住。
 */

import {makeAutoObservable, runInAction} from 'mobx';
import {makePersistable} from 'mobx-persist-store';
import AsyncStorage from '@react-native-async-storage/async-storage';
import * as RNFS from '@dr.pogodin/react-native-fs';

import {
  OneBotClient,
  type GroupReplyPolicy,
  type OneBotMessageEvent,
} from '../services/qqbot/onebot';
import {
  QqBridge,
  type BridgeLog,
  type BrainMode,
} from '../services/qqbot/bridge';
// 一键自检要判断「大脑是否可用」，直接引具体模块避免经 store/index 循环依赖。
import {modelStore} from './ModelStore';
import {modelDockStore} from './ModelDockStore';
import {
  NAPCAT_SESSION_ID,
  NAPCAT_START_CMD,
  ONEBOT_CONFIG,
  DeployError,
  buildCopyQrcodeCommand,
  buildEnvInstalledCommand,
  buildLoginCheckCommand,
  buildLauncherScriptCommand,
  buildLoadNapcatCommand,
  buildStartDiagnoseCommand,
  checkResources,
  deployQqRuntime,
  downloadResource,
  isLoggedIn,
  qrcodeCopied,
  qrcodePath,
  QQBOT_HOME_DIR,
} from '../services/qqbot/deploy';
import {
  QQ_NATIVE_OLD_ERROR,
  execQq,
  getQqRuntimeInfo,
  hasQqNativeSupport,
  onSessionExit,
  onSessionOutput,
  querySession,
  startSession,
  stopSession,
} from '../services/qqbot/native';
import {
  MAI_SESSION_ID,
  MAI_START_CMD,
  buildAdapterInstalledCommand,
  buildSyncAdapterTokenCommand,
  buildMaiInstalledCommand,
  deployMaiBot,
  isMaiDeploying,
  isYes,
} from '../services/qqbot/maibotDeploy';
import {preloadMaiKey, writeMaiKey} from '../services/qqbot/maiKeychain';
import {
  buildOneBotTokenConfigCommand,
  getOneBotToken,
} from '../services/qqbot/onebotToken';
import {
  askStoragePermission,
  runWhenStoragePermissionGranted,
} from '../services/qqbot/storagePermission';

export type ConnectionStatus =
  | 'idle'
  | 'connecting'
  | 'open'
  | 'closed'
  | 'error';

/** 当前消费 WS:3001 的大脑。同一时刻只能有一个，避免双重回复。 */
export type ActiveBrain = 'none' | 'app' | 'maibot';

/** 完整版 MaiBot 的启停阶段。 */
export type MaiBotPhase =
  | 'idle'
  | 'deploying'
  | 'ready'
  | 'starting'
  | 'running'
  | 'stopping'
  | 'error';

/** 手机底座的运行态（和 WS 连接态分开）。 */
export type BotPhase =
  | 'idle'
  | 'checking'
  | 'deploying'
  | 'deployed'
  | 'starting'
  | 'waiting-qr'
  | 'logging-in'
  | 'running'
  | 'stopping'
  | 'error';

export const DEFAULT_QQBOT_WS = 'ws://127.0.0.1:3001';
/** 日志保留上限：超出后自动删除最旧的（两个大脑各一份）。 */
const MAX_LOGS = 500;
/**
 * 扫码等待上限：10 分钟（按墙上时钟，不再按 tick 数 —— 改轮询间隔不会意外改变超时）。
 * 没有它时，若 NapCat hook 失败（不产二维码、3001 永不监听、会话又没退出），
 * 轮询会无限空转、界面永久卡在 waiting-qr，用户除了杀 App 无路可走。
 */
const QR_WAIT_MS = 10 * 60 * 1000;
/** 二维码抓取间隔：1s。每轮一次 proot execQq，有在途守卫防堆叠。 */
const QR_POLL_MS = 1000;
/**
 * 登录态探测间隔：5s，独立计时器 + 独立在途守卫。
 * 原来它和二维码抓取串行、共用 inFlight；checkLogin 最长 15s，
 * 期间所有二维码 tick 全被跳过，用户看到「码过期了好几秒才换」。
 */
const QR_LOGIN_POLL_MS = 5000;
/** NapCat 会话日志里值得每条都记的关键行（登录 / 连接 / 错误）。 */
const SESSION_IMPORTANT_LOG =
  /二维码|扫码|登录|Login|已连接|3001|error|Error|失败|Exception|NapCat|WebUi|WebUI|Cannot find|ENOENT|ERR_/i;

/** 部署阶段 → 中文步骤名，用来把报错说清「是哪一步」。 */
const PHASE_LABEL: Record<string, string> = {
  check: '检查资源',
  'download-rootfs': '下载 Ubuntu 系统',
  'download-qq': '下载 QQ',
  'install-rootfs': '解压 Ubuntu 系统',
  'install-deps': '安装系统依赖',
  'install-qq': '安装 QQ',
  'install-napcat': '安装 NapCat',
  'download-adapter': '下载麦麦适配器',
  'install-python': '安装 Python',
  'install-adapter': '安装麦麦适配器',
  'write-config': '写入配置',
};

const RESOURCE_LABEL: Record<string, string> = {
  rootfs: '下载 Ubuntu 系统',
  qqDeb: '下载 QQ',
  napcatPack: '下载 NapCat',
};

/** 统一错误文案：带上步骤名，避免只甩一句裸英文/异常对象。 */
function formatError(err: unknown, fallbackStep = '操作'): string {
  if (err instanceof DeployError) {
    const step = PHASE_LABEL[err.phase] ?? fallbackStep;
    return `${step}失败：${err.message}`;
  }
  const raw = err instanceof Error ? err.message : String(err);
  return raw ? `${fallbackStep}失败：${raw}` : `${fallbackStep}失败，请重试`;
}

/** 一键自检单步结果：ok=通过，step=环节名，detail=通过说明或卡住原因。 */
export interface QqDiagStep {
  key: string;
  step: string;
  ok: boolean;
  detail: string;
}

class QqBotStore {
  // ── 配置（持久化）──
  wsUrl: string = DEFAULT_QQBOT_WS;
  brain: BrainMode = 'local';
  groupPolicy: GroupReplyPolicy = 'at-only';
  systemPrompt: string = '你是一个 QQ 群里的智能助手，用简洁、友好的中文回答。';
  /** 拟人化节奏开关：随机延迟 + 同会话最小间隔，避免机械秒回。 */
  humanizeEnabled = true;

  // ── 运行时 ──
  status: ConnectionStatus = 'idle';
  /** 一体机日志（持久化，上限 MAX_LOGS 条，超出自动丢最旧的）。 */
  logs: BridgeLog[] = [];
  private client: OneBotClient | null = null;
  private bridge: QqBridge | null = null;

  // ── 手机底座（不持久化）──
  phase: BotPhase = 'idle';
  deployPercent = 0;
  deployMessage = '';
  /** 资源就绪状态，页面进入时 refreshResources() 填充 */
  resources: Awaited<ReturnType<typeof checkResources>> = [];
  /** 二维码图片路径（App 私有 home，RNFS 可直接显示） */
  qrPath: string | null = null;
  /** 防连点：正在进行的「下载单个资源」key，UI 据此禁用所有下载按钮 */
  downloadingKey: string | null = null;
  /**
   * 同步意图锁：在 await 权限弹窗之前置位，堵住「弹权限框期间连点」的窗口。
   * 没有它时 downloadingKey / phase 要等权限返回才置位，期间第二次点击照样
   * 通过 isBusy 检查，导致重复下载/部署（底层 singleflight 只能合并同时到达
   * 的请求，权限框把两次请求错开到不同时刻，就合并不上了）。
   */
  actionStarting = false;
  /** 原生模块是否齐全。老 APK 缺 QQ 方法时置 false，页面直接提示重装。 */
  nativeReady = hasQqNativeSupport();

  // ── 完整版 MaiBot（与一体机共用底座，大脑互斥）──
  /** 谁在消费 NapCat WS:3001：'app'=一体机，'maibot'=完整版 */
  activeBrain: ActiveBrain = 'none';
  /**
   * 正在切换到的目标大脑。在 await 的异步窗口里提前占位，
   * 防止二维码轮询回调 / refreshSession 抢先把 activeBrain 改回去。
   */
  private pendingBrain: ActiveBrain | null = null;
  /** 完整版配置（非敏感项持久化，API Key 走 Keychain） */
  maiQqAccount = '';
  maiBaseUrl = '';
  maiModelId = '';
  maiNickname = '麦麦';
  /** API Key 内存镜像，来自 Keychain，永不持久化到 AsyncStorage */
  maiApiKey = '';
  /** 完整版部署/运行阶段 */
  maiPhase: MaiBotPhase = 'idle';
  maiDeployPercent = 0;
  maiDeployMessage = '';
  /** 完整版日志：与一体机日志分开，页面按分段显示 */
  maiLogs: BridgeLog[] = [];
  private maiUnsubOutput: (() => void) | null = null;
  private maiUnsubExit: (() => void) | null = null;

  private qrTimer: ReturnType<typeof setInterval> | null = null;
  private qrLoginTimer: ReturnType<typeof setInterval> | null = null;
  private qrGeneration = 0;
  private qrPollingInFlight = false;
  private qrLoginInFlight = false;
  /** 本轮扫码开始时刻，10 分钟超时按墙上时钟算，与轮询间隔解耦。 */
  private qrWaitStartedAt = 0;
  private sessionLogTick = 0;
  /**
   * 会话输出环形缓冲：只保留最近若干行，NapCat 异常退出时一次性打出来。
   * 平时不显示（NapCat 每秒几十行会刷屏），但退出瞬间这是唯一能定位原因的东西。
   */
  private sessionTail: string[] = [];
  /** 当前展示的二维码文件（带时间戳的新文件），换图时要删掉旧的。 */
  private lastQrFile: string | null = null;
  /** 二维码内容的指纹（size+md5），用来判断容器那边是否真的刷新了。 */
  private lastQrStamp = '';
  /** 当前二维码生成时刻（界面显示「更新于 HH:mm:ss」，便于识别是否已刷新）。 */
  qrUpdatedAt = 0;
  /** 一键自检结果（逐环节），UI 直接渲染；空数组 = 还没跑过。 */
  diagSteps: QqDiagStep[] = [];
  /** 自检进行中（每一步有 execQq，可能耗时几秒）。 */
  diagRunning = false;
  private unsubOutput: (() => void) | null = null;
  private unsubExit: (() => void) | null = null;
  /**
   * startBot 的 singleflight：自动补齐部署要 await getQqRuntimeInfo / execQq，
   * 这期间 phase 还没进 starting，连点两次会并行跑两套「检查+启动」。
   * 复用同一个 Promise，第二次点击直接拿到同一结果，不重复探测/启动。
   */
  private startBotTask: Promise<void> | null = null;
  /**
   * 启动代数。stopBot 会 +1：doStartBot 在几处 await（原生探测最长 15s、
   * 部署十几分钟）之后要重新核对代数，若已变说明用户中途点了停止，
   * 必须原地放弃，否则「点了停止反而把 NapCat 拉起来」。
   */
  private startGeneration = 0;

  constructor() {
    makeAutoObservable(this, {
      client: false,
      bridge: false,
      qrTimer: false,
      qrLoginTimer: false,
      qrGeneration: false,
      qrPollingInFlight: false,
      qrLoginInFlight: false,
      qrWaitStartedAt: false,
      sessionLogTick: false,
      sessionTail: false,
      lastQrFile: false,
      lastQrStamp: false,
      pendingBrain: false,
      unsubOutput: false,
      unsubExit: false,
      startBotTask: false,
      startGeneration: false,
      maiUnsubOutput: false,
      maiUnsubExit: false,
    } as never);
    // 设置项不进 MobX 持久化（AsyncStorage 只存非敏感配置）。
    makePersistable(this, {
      name: 'QqBotStore',
      properties: [
        'wsUrl',
        'brain',
        'groupPolicy',
        'systemPrompt',
        'humanizeEnabled',
        'maiQqAccount',
        'maiBaseUrl',
        'maiModelId',
        'maiNickname',
        // 日志长期保留到储存里，上限 MAX_LOGS 条，超出自动丢最旧的。
        'logs',
        'maiLogs',
      ],
      storage: AsyncStorage,
    });
    // API Key 只从 Keychain 读，绝不在 AsyncStorage 留明文。
    void preloadMaiKey().then(key => {
      runInAction(() => {
        this.maiApiKey = key;
      });
    });
  }

  // ─────────────── 配置 ───────────────

  setWsUrl(url: string): void {
    this.wsUrl = url.trim() || DEFAULT_QQBOT_WS;
    this.client?.setUrl(this.wsUrl);
  }

  setBrain(brain: BrainMode): void {
    this.brain = brain;
    this.bridge?.setConfig({brain});
    this.appendLog(
      'info',
      brain === 'local' ? '已切换：本机模型' : '已切换：自己的 API',
    );
  }

  setGroupPolicy(policy: GroupReplyPolicy): void {
    this.groupPolicy = policy;
    this.bridge?.setConfig({groupPolicy: policy});
  }

  setSystemPrompt(prompt: string): void {
    this.systemPrompt = prompt;
    this.bridge?.setConfig({systemPrompt: prompt});
  }

  setHumanizeEnabled(enabled: boolean): void {
    this.humanizeEnabled = enabled;
    this.applyHumanizeConfig();
    this.appendLog(
      'info',
      enabled ? '已开启拟人化回复节奏' : '已关闭拟人化回复节奏',
    );
  }

  /** 把拟人化开关换算成桥接层配置（关 = 全部置 0）。 */
  private applyHumanizeConfig(): void {
    this.bridge?.setConfig(
      this.humanizeEnabled
        ? {replyDelayMin: 800, replyDelayMax: 2200, minIntervalMs: 1500}
        : {replyDelayMin: 0, replyDelayMax: 0, minIntervalMs: 0},
    );
  }

  clearLogs(): void {
    this.logs = [];
  }

  /** 导出日志为纯文本（按时间正序，最新在最后）。 */
  logsAsText(which: 'lite' | 'mai'): string {
    const logs = which === 'mai' ? this.maiLogs : this.logs;
    const title =
      which === 'mai'
        ? 'QQ 机器人 · 麦麦 MaiBot 日志'
        : 'QQ 机器人 · 一体机日志';
    const now = new Date().toLocaleString('zh-CN', {hour12: false});
    const lines = logs.map(l => {
      const t = new Date(l.at).toLocaleString('zh-CN', {hour12: false});
      return `[${t}] [${l.level.toUpperCase()}] ${l.text}`;
    });
    return [
      title,
      `导出时间：${now}`,
      `共 ${logs.length} 条`,
      '',
      ...lines,
    ].join('\n');
  }

  get isConnected(): boolean {
    return this.client?.isConnected ?? false;
  }

  // ─────────────── 原有 OneBot 连接 ───────────────

  /** 连接（幂等）：已连着就不重复建。启动一体机会抢占 WS:3001 的大脑权。 */
  connect(): void {
    // 任何切换进行中都不重入：否则 stopMai 的 await 窗口里再点一次，
    // activeBrain 已被置 app，会绕过切换直接建 client，两个大脑同时消费 3001。
    if (this.pendingBrain !== null) {
      this.appendLog('warn', '大脑切换进行中，请稍候');
      return;
    }
    if (this.activeBrain === 'maibot') {
      this.appendLog('warn', '已切换到一体机大脑，正在停止麦麦 MaiBot');
      // 同步占位：下面 stopMai() 是 await，期间任何回调/点击都不能改大脑权。
      runInAction(() => {
        this.pendingBrain = 'app';
        this.activeBrain = 'app';
      });
      // 必须先等 MaiBot 会话真正停掉再连 WS，否则旧大脑在异步窗口里
      // 仍占着 3001、两个大脑同时消费消息。
      void this.stopMai()
        .then(stopped => {
          if (this.pendingBrain !== 'app') {
            return;
          }
          runInAction(() => {
            this.pendingBrain = null;
            if (!stopped) {
              this.activeBrain = 'maibot';
            }
          });
          if (stopped) {
            this.doConnect();
          } else {
            this.appendLog(
              'error',
              'MaiBot 尚未停止，已取消切换，避免两个大脑同时连接',
            );
          }
        })
        .catch(err => {
          this.appendLog('error', `切换大脑失败：${(err as Error).message}`);
          runInAction(() => {
            this.pendingBrain = null;
            this.activeBrain = 'maibot';
          });
        });
      return;
    }
    this.doConnect();
  }

  /** 真正建 WS 客户端（调用方须已处理好大脑切换）。 */
  private doConnect(): void {
    if (this.pendingBrain !== null) {
      return;
    }
    runInAction(() => {
      this.activeBrain = 'app';
    });
    if (
      this.client &&
      (this.status === 'open' || this.status === 'connecting')
    ) {
      return;
    }
    // 状态是 closed/error 但 client 对象还在时，先彻底断开旧实例：
    // 它可能还挂着 retryTimer，不 disconnect 会在新连接建好后幽灵重连，
    // 出现两个客户端同时消费 3001、状态被旧实例回调写乱。
    if (this.client) {
      this.client.disconnect();
      this.client = null;
    }
    this.ensureBridge();
    this.bridge?.clearContext();
    this.client = new OneBotClient(
      this.wsUrl,
      {
        onMessage: ev => this.onMessage(ev),
        onStatus: status => this.onStatus(status),
        onLog: line => this.appendLog('info', line),
      },
      undefined,
      getOneBotToken(),
    );
    this.client.connect();
  }

  /**
   * 断开 WS。`silent` 用于内部自动断开（停止底座、会话退出）——
   * 那些场景已经有更准确的日志，再打一行「已手动断开」会误导用户。
   */
  disconnect(silent = false): void {
    this.client?.disconnect();
    this.client = null;
    if (!silent) {
      this.appendLog('warn', '已手动断开');
    }
  }

  private ensureBridge(): void {
    if (this.bridge) {
      return;
    }
    this.bridge = new QqBridge(
      (target, text) => this.client?.sendMessage(target, text) ?? null,
      log => runInAction(() => this.appendLog(log.level, log.text)),
    );
    this.bridge.setConfig({
      brain: this.brain,
      groupPolicy: this.groupPolicy,
      systemPrompt: this.systemPrompt,
      replyDelayMin: this.humanizeEnabled ? 800 : 0,
      replyDelayMax: this.humanizeEnabled ? 2200 : 0,
      minIntervalMs: this.humanizeEnabled ? 1500 : 0,
    });
  }

  private onMessage(event: OneBotMessageEvent): void {
    this.bridge?.handle(event);
  }

  private onStatus(status: ConnectionStatus): void {
    runInAction(() => {
      this.status = status;
    });
  }

  // ─────────────── 手机底座：资源 / 部署 / 启停 ───────────────

  /** 进入页面时调用：扫描下载目录里三个资源是否就绪。 */
  async refreshResources(): Promise<void> {
    try {
      const list = await checkResources();
      runInAction(() => {
        this.resources = list;
      });
    } catch (err) {
      this.appendLog('error', `检查资源失败：${(err as Error).message}`);
    }
  }

  /**
   * 部署/启动前的原生能力守卫。老 APK 缺 QQ 方法时立即失败，
   * 不让它下完几百 MB 资源才在解压时抛 "not a function"。
   */
  private checkNativeReady(): boolean {
    const ready = hasQqNativeSupport();
    runInAction(() => {
      this.nativeReady = ready;
    });
    if (!ready) {
      this.appendLog('error', QQ_NATIVE_OLD_ERROR);
    }
    return ready;
  }

  /**
   * 下载前统一权限守卫。Android 11+ 走系统 Alert + 系统授权页，
   * 用户返回且权限生效后自动续跑 action；取消则不跑。
   */
  private async requireStoragePermission(
    action: () => void,
    which: 'lite' | 'mai' = 'lite',
  ): Promise<boolean> {
    const log = (text: string) =>
      which === 'mai'
        ? this.appendMaiLog('warn', text)
        : this.appendLog('warn', text);
    const result = await askStoragePermission();
    if (result === 'granted') {
      return true;
    }
    if (result === 'will-request') {
      runWhenStoragePermissionGranted(action);
      log('已打开系统授权页，请开启「允许管理所有文件」后返回，下载会自动继续');
    } else {
      log('已取消管理文件权限，下载未开始');
    }
    return false;
  }

  /**
   * 是否处于忙碌（下载/部署/启停/等待扫码），UI 用它禁用操作按钮。
   * waiting-qr / logging-in 也算忙碌：这阶段底座会话已在跑，重新部署或
   * 再起一个大脑都会把正在登录的 QQ 弄乱。
   */
  get isBusy(): boolean {
    return (
      this.actionStarting ||
      this.downloadingKey !== null ||
      this.phase === 'deploying' ||
      this.phase === 'starting' ||
      this.phase === 'waiting-qr' ||
      this.phase === 'logging-in' ||
      this.phase === 'stopping'
    );
  }

  /** 下载单个资源（页面上的「下载」按钮）。带防连点守卫。 */
  async downloadOne(key: 'rootfs' | 'qqDeb' | 'napcatPack'): Promise<void> {
    if (this.isBusy) {
      this.appendLog('warn', '已有任务在进行，请稍候');
      return;
    }
    // 同步占位：权限弹窗可能持续几十秒，期间不能再进一个下载。
    runInAction(() => {
      this.actionStarting = true;
    });
    try {
      if (
        !(await this.requireStoragePermission(() => {
          void this.downloadOne(key);
        }))
      ) {
        return;
      }
      // 记住下载前的阶段：下载只是搬文件，不该改变「环境已装好 / 正在运行」。
      // 以前一律写回 idle，导致运行中补下资源后界面变「未启动」、
      // 已部署环境变「一键安装环境」。
      const prevPhase = this.phase;
      runInAction(() => {
        this.downloadingKey = key;
        this.phase = 'deploying';
        this.deployMessage = '正在下载资源…';
        this.deployPercent = 0;
      });
      try {
        await downloadResource(key, tick => {
          runInAction(() => {
            this.deployPercent = Math.round(tick.ratio * 100);
            this.deployMessage = `下载中 ${Math.round(tick.ratio * 100)}%`;
          });
        });
        this.appendLog('ok', '资源下载完成');
        await this.refreshResources();
        runInAction(() => {
          this.downloadingKey = null;
          this.phase =
            prevPhase === 'running' || prevPhase === 'deployed'
              ? prevPhase
              : 'idle';
          this.deployPercent = 0;
          this.deployMessage = '';
        });
      } catch (err) {
        const label = RESOURCE_LABEL[key];
        this.appendLog('error', formatError(err, label));
        runInAction(() => {
          this.downloadingKey = null;
          // 底座还在跑就别把状态打成 error：会话本身是好的，
          // 只是这次补下资源失败，界面照旧显示「运行中」更贴近事实。
          this.phase = prevPhase === 'running' ? 'running' : 'error';
          this.deployMessage = formatError(err, label);
        });
      }
    } finally {
      runInAction(() => {
        this.actionStarting = false;
      });
    }
  }

  /** 一键部署：资源 → rootfs → 依赖 → QQ → NapCat。带防连点守卫。 */
  async deploy(): Promise<boolean> {
    if (!this.checkNativeReady()) {
      return false;
    }
    // 底座正在跑时不许重装：apt 会替换 QQ 的可执行文件，正在登录的会话会当场
    // 崩掉；而且 phase 一旦被改成 deploying，界面就再也反映不出它其实还在跑。
    if (this.phase === 'running') {
      this.appendLog(
        'warn',
        '机器人正在运行，请先点「停止机器人」再重新安装环境',
      );
      return false;
    }
    if (this.isBusy) {
      this.appendLog('warn', '已有任务在进行，请稍候');
      return false;
    }
    runInAction(() => {
      this.actionStarting = true;
    });
    try {
      if (
        !(await this.requireStoragePermission(() => {
          void this.deploy();
        }))
      ) {
        return false;
      }
      runInAction(() => {
        this.phase = 'deploying';
        this.deployPercent = 0;
        this.deployMessage = '准备环境…';
      });
      try {
        await deployQqRuntime({
          onState: s => {
            runInAction(() => {
              this.deployPercent = s.percent;
              this.deployMessage = s.message;
            });
          },
          // 部署过程的 apt/dpkg 原始输出直接进「运行日志」：
          // 失败时用户能看到到底是哪个包、哪一行报错，而不是只有一句
          // 「第 1/4 批失败」。
          onLog: line => this.appendLog('info', line),
        });
        this.appendLog('ok', '环境部署完成');
        await this.refreshResources();
        runInAction(() => {
          this.phase = 'deployed';
          this.deployPercent = 100;
          this.deployMessage = '环境就绪';
        });
        return true;
      } catch (err) {
        const msg = formatError(err, '环境部署');
        this.appendLog('error', msg);
        runInAction(() => {
          this.phase = 'error';
          this.deployMessage = msg;
        });
        return false;
      }
    } finally {
      runInAction(() => {
        this.actionStarting = false;
      });
    }
  }

  /**
   * 启动机器人：起 NapCat 长驻会话 → 等登录 → 连 WS。
   * 二维码阶段由轮询把容器内图片拷到 App 私有 home，供页面显示。
   */
  async startBot(): Promise<void> {
    // singleflight：自动补齐部署要 await 原生探测，这期间 phase 还没进 starting，
    // 连点两次会并行跑两套「检查 + 启动」。复用同一个 Promise 直接返回。
    if (this.startBotTask) {
      return this.startBotTask;
    }
    const task = this.doStartBot();
    this.startBotTask = task;
    const release = () => {
      if (this.startBotTask === task) {
        this.startBotTask = null;
      }
    };
    task.then(release, release);
    return task;
  }

  /** startBot 的实际实现（由 startBot 加 singleflight 保护）。 */
  private async doStartBot(): Promise<void> {
    if (!this.checkNativeReady()) {
      return;
    }
    const gen = this.startGeneration;
    // 幂等：启动中 / 等待扫码 / 已运行都不能再起一次。
    // waiting-qr / logging-in 阶段再点会重启 NapCat 会话、二维码刷新，
    // 用户扫到一半就失效——历史上这里漏判导致过"扫了没反应"。
    if (
      this.phase === 'starting' ||
      this.phase === 'waiting-qr' ||
      this.phase === 'logging-in' ||
      this.phase === 'running' ||
      this.isBusy
    ) {
      return;
    }
    // 每次启动都从干净日志开始。日志上限 500 条，而上一轮失败留下的诊断输出
    // 动辄上百行，会把本轮「会话已启动 / 退出码」这几行关键信息直接挤掉
    // （真机 2026-11-29 就是这样只看到旧自检、看不到 exit code）。
    runInAction(() => {
      this.logs = [];
      this.sessionTail = [];
      this.sessionLogTick = 0;
    });
    // 资源已就绪但环境还没装（用户从没点过「安装环境」）：自动补齐再启动。
    // 这样 UI 上资源行只在「没下载/损坏」时才给下载按钮，装好后不再显示重复的
    // 「安装环境」按钮——点「启动机器人」时按需自愈，避免用户困惑与重复操作。
    //
    // 注意不能只看 rootfs.ready：上次部署若在装依赖/装 QQ 中途失败，
    // rootfs 是好的但 QQ 没装上，直接起 launcher.sh 会「找不到 QQ」秒退。
    // 必须再查 QQ + NapCat + 配置三件套，缺任一才真部署。
    // 注意：running 已在上面的幂等检查里 return，走到这里 phase 必非 running。
    let rootfsReady = false;
    try {
      rootfsReady = (await getQqRuntimeInfo()).ready;
    } catch {
      rootfsReady = false;
    }
    let envInstalled = false;
    if (rootfsReady) {
      try {
        envInstalled = isYes(
          await execQq(buildEnvInstalledCommand(), 15 * 1000),
        );
      } catch {
        envInstalled = false;
      }
    }
    if (!rootfsReady || !envInstalled) {
      const ok = await this.deploy();
      if (!ok) {
        return;
      }
    } else {
      runInAction(() => {
        // rootfs + QQ + NapCat 都已装好但 phase 是 idle/deployed（热重载/重启后）：
        // 校准为 deployed，让下面照常启动，不重复解压/装依赖。
        if (this.phase === 'idle' || this.phase === 'error') {
          this.phase = 'deployed';
        }
      });
    }
    // 部署/探测期间用户可能已点「停止」：代数变了就原地放弃。
    if (gen !== this.startGeneration) {
      this.appendLog('warn', '启动已取消（用户停止）');
      return;
    }
    runInAction(() => {
      this.phase = 'starting';
      this.deployMessage = '启动 NapCat…';
    });
    // 老环境升级：注入脚本（loadNapCat.js）和 launcher.sh 都后加过关键修复
    // （import 的 try/catch、单实例残留清理、行缓冲 tee），
    // 但 buildEnvInstalledCommand 只看文件在不在，已部署环境不会重装，
    // 于是老脚本会一直沿用（表现为 QQ 静默退出、且看不到任何报错）。
    // 每次启动前重写一次，幂等、毫秒级。
    // 2026-12-05：顺带把 onebot11.json 也重写一次 —— 给 WS 服务端补上本机
    // access_token（老环境部署时 token 是空的，本机任意应用都能连上 3001）。
    try {
      await execQq(
        `${buildLoadNapcatCommand()} && ${buildLauncherScriptCommand()} && ` +
          buildOneBotTokenConfigCommand(JSON.stringify(ONEBOT_CONFIG)),
        20 * 1000,
      );
    } catch {
      this.appendLog('warn', '刷新启动脚本失败，沿用现有脚本');
    }
    this.sessionTail = [];
    this.attachSessionEvents();
    try {
      await startSession(NAPCAT_SESSION_ID, NAPCAT_START_CMD);
      // 会话起来后复核代数：停止请求若发生在 startSession 的 await 里，
      // 不能留下一个没人管理的 NapCat（它会占着 3001 与 QQ 登录态）。
      if (gen !== this.startGeneration) {
        this.appendLog('warn', '启动已取消，正在关闭刚起的 NapCat 会话');
        this.detachSessionEvents();
        try {
          if (!(await stopSession(NAPCAT_SESSION_ID))) {
            this.appendLog('error', 'NapCat 会话仍在运行，可能继续占用 3001');
          }
        } catch (err) {
          this.appendLog('error', `关闭 NapCat 失败：${(err as Error).message}`);
        }
        return;
      }
      this.appendLog('ok', 'NapCat 会话已启动');
      // 先探一次登录态。
      // 注意：首次探测失败**不等于**登录失败——NapCat + Linux QQ 冷启动
      // 通常要 10~30 秒，第一拍 15 秒超时很常见。以前这里直接判 error，
      // 界面随即变成「一键安装环境」，用户一点就是十几分钟的重装，
      // 而实际上环境完全正常、只是还没起来。
      // 现在一律退回 waiting-qr，交给二维码轮询继续探（轮询内失败只记日志）。
      const login = await this.checkLogin();
      if (login === 'error') {
        this.appendLog('warn', '首次登录状态探测失败，继续等待（会自动重试）');
      }
      runInAction(() => {
        this.phase = login === 'yes' ? 'running' : 'waiting-qr';
      });
      if (login === 'yes') {
        this.finishStart();
      } else {
        this.startQrPolling();
      }
    } catch (err) {
      this.appendLog('error', `启动失败：${(err as Error).message}`);
      runInAction(() => {
        this.phase = 'error';
      });
    }
  }

  /** 停机器人：停会话 + 断开 WS + 清定时器。 */
  async stopBot(): Promise<void> {
    runInAction(() => {
      this.phase = 'stopping';
      // 取消进行中的大脑切换：否则 connect() 里 stopMai().then() 会在停止完成后
      // 仍 doConnect()，把 WS 建到一个已经停掉的 NapCat 上，然后无限重连。
      this.pendingBrain = null;
      // 作废在途的 startBot：它可能在原生探测 / startSession 的 await 里，
      // 不做废就会在用户点完停止之后把 NapCat 又拉起来。
      this.startGeneration += 1;
    });
    this.stopQrPolling();
    this.detachSessionEvents();
    let stopped = false;
    try {
      stopped = await stopSession(NAPCAT_SESSION_ID);
      if (!stopped) {
        throw new Error('会话进程仍在运行');
      }
      this.appendLog('warn', 'NapCat 已停止');
    } catch (err) {
      this.appendLog('error', `停止失败：${(err as Error).message}`);
    }
    this.disconnect(true);
    runInAction(() => {
      this.qrPath = null;
      if (stopped) {
        this.phase = 'idle';
        // 只有大脑权确实在 app 手里才释放。MaiBot 持有时在完整版页点
        // 「停止 NapCat」不该把 mai 的大脑权清掉——否则重启 NapCat 后
        // finishStart 会建 app client，与仍在跑的 MaiBot 双消费 3001。
        if (this.activeBrain === 'app') {
          this.activeBrain = 'none';
        }
      } else {
        this.phase = 'error';
      }
    });
    // 停止 ≠ 卸载：环境仍然装在本机。不校准的话 phase 停在 idle，
    // 两个页面都会把「已装好的环境」显示成「一键安装环境」，
    // 用户一点就重跑十几分钟 apt/dpkg（真实踩过）。
    await this.calibrateEnvInstalled();
  }

  /**
   * 探测「QQ + NapCat + 配置」三件套是否已装好，是则把 phase 校准为 deployed。
   * 只在 phase 仍是 idle 时改，绝不覆盖 starting/running/error 等真实状态。
   */
  private async calibrateEnvInstalled(): Promise<void> {
    if (this.phase !== 'idle') {
      return;
    }
    try {
      if (isYes(await execQq(buildEnvInstalledCommand(), 15 * 1000))) {
        runInAction(() => {
          if (this.phase === 'idle') {
            this.phase = 'deployed';
          }
        });
      }
    } catch {
      // 沙箱未就绪 / 老安装包：保持 idle，让用户点安装
    }
  }

  /**
   * 一键自检：按顺序跑一遍完整工作流，每一步卡住都给明确原因。
   *
   * 用户在界面点一个按钮，就能看到「哪一步没过、该怎么办」，
   * 而不是对着「未连接」猜测是没装环境、没启动、没登录还是没配模型。
   * 步骤顺序 = 真实依赖顺序，前面的步骤失败时后面标注「跳过」。
   */
  async runDiagnostics(): Promise<void> {
    if (this.diagRunning) {
      return;
    }
    runInAction(() => {
      this.diagRunning = true;
      this.diagSteps = [];
    });
    const add = (step: QqDiagStep) => {
      runInAction(() => {
        this.diagSteps.push(step);
      });
    };
    let blocked = false;
    const skip = (key: string, step: string, prev: string) =>
      add({key, step, ok: false, detail: `跳过：前置环节「${prev}」未通过`});

    // ① 原生模块（安装包版本）
    const nativeOk = hasQqNativeSupport();
    add({
      key: 'native',
      step: '安装包原生模块',
      ok: nativeOk,
      detail: nativeOk
        ? '正常'
        : '当前 APK 版本过旧，不含 QQ 机器人原生代码。请重新安装最新版 APK（热更新不会更新原生模块）',
    });
    if (!nativeOk) {
      blocked = true;
    }

    // ② 资源包是否下载齐（300MB 三件套）
    if (blocked) {
      skip('resources', '环境资源包', '安装包原生模块');
    } else {
      try {
        const list = await checkResources();
        const missing = list.filter(r => !r.ready);
        add({
          key: 'resources',
          step: '环境资源包',
          ok: missing.length === 0,
          detail:
            missing.length === 0
              ? `已就绪（${list.length} 项）`
              : `缺少：${missing.map(r => r.label).join('、')}。到「运行环境」下载，或把资源放进手机「下载」目录自动导入`,
        });
        if (missing.length) {
          blocked = true;
        }
      } catch (err) {
        add({
          key: 'resources',
          step: '环境资源包',
          ok: false,
          detail: `检查失败：${(err as Error).message}`,
        });
        blocked = true;
      }
    }

    // ③ 环境是否真正装好（不只是下载了资源）
    if (blocked) {
      skip('installed', 'Linux QQ + NapCat 安装', '环境资源包');
    } else {
      try {
        const rt = await getQqRuntimeInfo();
        const env = await execQq(buildEnvInstalledCommand(), 15 * 1000);
        const ok = rt.ready && env.code === 0 && isYes(env);
        add({
          key: 'installed',
          step: 'Linux QQ + NapCat 安装',
          ok,
          detail: ok
            ? '已安装'
            : '资源下了但环境没装好。点「启动机器人」会自动补齐安装；若反复失败，到「运行环境」点「重试安装环境」',
        });
        if (!ok) {
          blocked = true;
        }
      } catch (err) {
        add({
          key: 'installed',
          step: 'Linux QQ + NapCat 安装',
          ok: false,
          detail: `检查失败：${(err as Error).message}`,
        });
        blocked = true;
      }
    }

    // ④ NapCat 会话是否在跑
    if (blocked) {
      skip('session', 'NapCat 会话', 'Linux QQ + NapCat 安装');
    } else {
      try {
        const s = await querySession(NAPCAT_SESSION_ID);
        add({
          key: 'session',
          step: 'NapCat 会话',
          ok: s.running,
          detail: s.running
            ? `运行中（PID ${s.pid}）`
            : '会话没在跑。点「启动机器人」拉起 NapCat；若启动后立即退出，展开运行日志看 NapCat 的报错',
        });
        if (!s.running) {
          blocked = true;
        }
      } catch (err) {
        add({
          key: 'session',
          step: 'NapCat 会话',
          ok: false,
          detail: `检查失败：${(err as Error).message}`,
        });
        blocked = true;
      }
    }

    // ⑤ QQ 登录态（3001 端口）——这一步没过 = 扫码环节
    if (blocked) {
      skip('login', 'QQ 登录态', 'NapCat 会话');
    } else {
      const login = await this.checkLogin();
      add({
        key: 'login',
        step: 'QQ 登录态',
        ok: login === 'yes',
        detail:
          login === 'yes'
            ? '已登录，3001 正常'
            : login === 'no'
              ? '还没登录。拿另一台设备的 QQ 扫屏幕上的码，本机扫不了'
              : '没查到登录状态，NapCat 可能在重启或端口被占。点「我已扫码，检查登录」再试一次',
      });
      if (login !== 'yes') {
        blocked = true;
      }
    }

    // ⑥ WS 连接（登录后才可能连上）
    if (blocked) {
      skip('ws', 'WebSocket 连接', 'QQ 登录态');
    } else {
      const ok = this.status === 'open';
      add({
        key: 'ws',
        step: 'WebSocket 连接',
        ok,
        detail: ok
          ? '已连接 NapCat（ws://127.0.0.1:3001）'
          : `当前状态 ${this.status}。到「连接设置」点「重新连接」；若一直连不上，检查 WS 地址是否被改过`,
      });
      if (!ok) {
        blocked = true;
      }
    }

    // ⑦ 大脑可用（本机模型 / 自己的 API）
    if (blocked) {
      skip('brain', '回复大脑', 'WebSocket 连接');
    } else {
      let ok = false;
      let detail = '';
      if (this.brain === 'local') {
        ok = !!modelStore.engine;
        detail = ok
          ? `本机模型已加载：${modelStore.activeModel?.name ?? '已就绪'}`
          : '本机模型未加载。到「回复模型」选一个已下载的模型点选加载，或切到「自己的 API」';
      } else {
        try {
          modelDockStore.resolveActiveRequest();
          ok = true;
          detail = '自己的 API 已配置';
        } catch (err) {
          detail = `自己的 API 不可用：${(err as Error).message}。到「多引擎路由」配置密钥`;
        }
      }
      add({key: 'brain', step: '回复大脑', ok, detail});
    }

    runInAction(() => {
      this.diagRunning = false;
    });
  }

  /** 手动刷新登录态（用户说「已扫码」时点）。 */
  async refreshLogin(): Promise<void> {
    try {
      const login = await this.checkLogin();
      if (login === 'yes') {
        this.stopQrPolling();
        this.appendLog('ok', '登录成功，正在连接机器人');
        this.finishStart();
      } else if (login === 'no') {
        this.appendLog('warn', '还没登录。拿另一台设备的 QQ 扫一下码');
      } else {
        this.appendLog(
          'error',
          '登录状态检查失败，请确认 NapCat 仍在运行后重试',
        );
      }
    } catch (err) {
      this.appendLog('error', `刷新登录状态失败：${(err as Error).message}`);
    }
  }

  /** 查询会话是否还在跑（进页面时校准 UI）。 */
  async refreshSession(): Promise<void> {
    try {
      const s = await querySession(NAPCAT_SESSION_ID);
      let needReconnect = false;
      runInAction(() => {
        if (s.running) {
          // 只校准"空闲"状态：会话在跑说明底座已起。
          // 不能覆盖 waiting-qr / starting —— 那会误把"已登录"，
          // 跳过二维码直接 connect()，首次登录永远连不上。
          if (this.phase === 'idle' || this.phase === 'deployed') {
            this.phase = 'running';
            // JS 曾整体重载（开发热更新 / 进程恢复）：原生会话还在跑，但
            // client 随 JS 一起没了。只把 phase 改 running 会让 UI 显示"运行中"
            // 却收不到消息。这里自动补建连接（MaiBot 持有时不抢）。
            if (this.activeBrain !== 'maibot' && this.client === null) {
              needReconnect = true;
            }
          }
        } else if (
          this.phase === 'running' ||
          this.phase === 'waiting-qr' ||
          this.phase === 'logging-in'
        ) {
          // 会话确实没了：清掉扫码态，回到空闲，让用户可以重新启动。
          this.phase = 'idle';
          this.qrPath = null;
          this.stopQrPolling();
          this.disconnect(true);
          this.appendLog('warn', 'NapCat 会话已退出（可能被系统回收）');
        }
      });
      if (needReconnect) {
        this.appendLog('info', '会话仍在运行，自动恢复 QQ 连接');
        this.connect();
      }
      // 会话没跑但环境其实已装好（热重载 / App 重启后 phase 丢成 idle）：
      // 校准为 deployed，避免 UI 把「已装好的环境」显示成「一键安装环境」，
      // 诱导用户重跑十几分钟的 apt/dpkg。
      if (!s.running) {
        await this.calibrateEnvInstalled();
      }
    } catch {
      // 老安装包没有会话 API，忽略
    }
  }

  /**
   * 登录态检查：区分「已登录 / 未登录 / 检查失败」。
   * 检查失败不能当成没登录，否则会一直卡在扫码界面。
   */
  private async checkLogin(): Promise<'yes' | 'no' | 'error'> {
    let res;
    try {
      res = await execQq(buildLoginCheckCommand(), 15 * 1000);
    } catch (err) {
      this.appendLog('error', `检查登录状态失败：${(err as Error).message}`);
      return 'error';
    }
    if (res.timedOut || res.code !== 0) {
      this.appendLog(
        'error',
        `检查登录状态失败（${res.timedOut ? '超时' : `退出码 ${res.code}`}）：` +
          `${res.stderr.slice(0, 160) || '无错误信息'}`,
      );
      return 'error';
    }
    return isLoggedIn(res) ? 'yes' : 'no';
  }

  private finishStart(): void {
    // 若正在切到 MaiBot，扫码回调不能反过来把大脑抢回一体机。
    if (this.pendingBrain === 'maibot' || this.activeBrain === 'maibot') {
      this.appendLog('warn', '麦麦已接管，忽略一体机的登录回调');
      return;
    }
    runInAction(() => {
      this.phase = 'running';
      this.qrPath = null;
    });
    this.connect();
  }

  /**
   * 二维码抓取与登录探测拆成两条独立计时器：
   * - 抓码每 QR_POLL_MS 一次，启动后**立刻**先抓一帧（原 setInterval 首拍白等 2s）；
   * - 登录探测每 QR_LOGIN_POLL_MS 一次，独立在途守卫。
   *
   * 为什么拆开：原来两者串行在同一轮、共用一个 qrPollingInFlight。checkLogin
   * 走 proot execQq、最长 15s，这期间所有抓码 tick 全被跳过——真机上就是
   * 「码已经过期了，还要等好几秒才刷新」。拆开后慢探测不再挡住换码。
   */
  private startQrPolling(): void {
    this.stopQrPolling();
    const gen = ++this.qrGeneration;
    this.qrWaitStartedAt = Date.now();

    // 立刻抓首帧：页面已经切到 waiting-qr、二维码框已显示，不能再等一个 tick。
    void this.pollQrOnce(gen);
    this.qrTimer = setInterval(() => {
      void this.pollQrOnce(gen);
    }, QR_POLL_MS);
    // startBot 里已经探过一次登录态；这里隔 5s 再探，避开冷启动期 proot 并发。
    this.qrLoginTimer = setInterval(() => {
      void this.pollLoginOnce(gen);
    }, QR_LOGIN_POLL_MS);
  }

  /** 只抓二维码：拷容器图 → 内容指纹去重 → 换带时间戳文件名绕开 Image 缓存。 */
  private async pollQrOnce(gen: number): Promise<void> {
    if (this.qrPollingInFlight || gen !== this.qrGeneration) {
      return;
    }
    this.qrPollingInFlight = true;
    try {
      const copied = await execQq(buildCopyQrcodeCommand(), 10 * 1000);
      if (gen !== this.qrGeneration) {
        return;
      }
      if (qrcodeCopied(copied)) {
        // qrcodeCopied 已校验 stdout 的 yes+size>500，目标文件必然存在，
        // 省掉一次 RNFS.exists 原生往返。
        // ⚠️ 不能用 `${path}?t=${Date.now()}` 防缓存：file:// URI 带 ?t= 会 404，
        // 只剩白框（真机 2026-11-29 踩过）。必须换文件名，细节见 stageQrFile。
        const shown = await this.stageQrFile(qrcodePath());
        if (shown && gen === this.qrGeneration) {
          runInAction(() => {
            this.qrPath = shown;
          });
        }
      }
    } catch {
      // 单轮失败忽略，继续轮询
    } finally {
      this.qrPollingInFlight = false;
    }
    this.checkQrTimeout(gen);
  }

  /** 只探登录态：失败只记日志；成功才停轮询、接 WS。 */
  private async pollLoginOnce(gen: number): Promise<void> {
    if (this.qrLoginInFlight || gen !== this.qrGeneration) {
      return;
    }
    this.qrLoginInFlight = true;
    try {
      if ((await this.checkLogin()) === 'yes' && gen === this.qrGeneration) {
        this.stopQrPolling();
        this.appendLog('ok', '扫码登录成功');
        this.finishStart();
      }
    } catch {
      // 单轮失败忽略，继续轮询
    } finally {
      this.qrLoginInFlight = false;
    }
  }

  /** 10 分钟没等到登录：停会话、回到「环境就绪」，别让用户误点十几分钟重装。 */
  private checkQrTimeout(gen: number): void {
    if (
      gen !== this.qrGeneration ||
      Date.now() - this.qrWaitStartedAt < QR_WAIT_MS
    ) {
      return;
    }
    this.stopQrPolling();
    this.appendLog(
      'error',
      '等待扫码超时（10 分钟）：没有检测到登录。请确认 Linux QQ 已启动、' +
        'NapCat 正常监听 3001，然后重新点「启动机器人」。',
    );
    // 不能把 phase 打成 error：那会让两个页面都显示「一键安装环境」，
    // 用户一点就是十几分钟的重装，而环境其实是好的。
    // 正确做法是停掉可能已经卡死的 NapCat 会话，回到「环境就绪」，
    // 让主按钮变成「启动 NapCat」，重试是一次干净的重新启动。
    // 大脑权在麦麦手里时绝不这么做——那会把麦麦一起杀掉。
    if (this.activeBrain !== 'maibot') {
      void this.stopBot();
    }
  }

  /**
   * 把刚拷进来的二维码另存成带时间戳的文件，返回给 Image 用的真实路径。
   *
   * 为什么绕这一下：容器每轮把二维码覆盖写到同一个 `qqbot-qr.png`，
   * 路径不变 → RN 的 Image 会一直用第一次加载的缓存（表现为「二维码不刷新」）；
   * 而在 URI 后面挂 `?t=` 又会让 file:// 解析失败（表现为「白色方框」）。
   * 复制成新文件名是唯一两全的做法。
   *
   * ⚠️ 指纹必须用**内容 MD5**，不能用 size-mtime：容器每 2 秒 cp 一次，
   * 哪怕 NapCat 没重新生成二维码，cp 也会刷新目标文件的 mtime，
   * 用 mtime 当指纹就会每 2 秒换一个新文件 → Image 反复重新加载 →
   * 界面上二维码一直闪烁，而且扫码时图正好在切换，QQ 一律判「二维码已过期」。
   * 真机 2026-11-29 实测：用户反馈 1 分钟内扫码仍过期 + 二维码一直闪。
   */
  private async stageQrFile(src: string): Promise<string | null> {
    try {
      const st = await RNFS.stat(src);
      if (!st.size || st.size < 500) {
        return null;
      }
      // 二维码 PNG 只有几 KB，每 2 秒算一次 MD5 开销可忽略；
      // 不能用字节数代替——刷新前后的二维码字节数可能恰好相同，会漏检。
      const hash = await RNFS.hash(src, 'md5');
      const stamp = `${st.size}-${hash}`;
      if (this.lastQrStamp === stamp && this.lastQrFile) {
        return this.lastQrFile;
      }
      const now = Date.now();
      const dest = `${QQBOT_HOME_DIR}/qr-${now}.png`;
      await RNFS.copyFile(src, dest);
      const prev = this.lastQrFile;
      this.lastQrFile = dest;
      this.lastQrStamp = stamp;
      // 内容真变了才更新时间戳：这是界面判断「NapCat 已自动换新码」的依据。
      runInAction(() => {
        this.qrUpdatedAt = now;
      });
      if (prev && prev !== dest) {
        await RNFS.unlink(prev).catch(() => {});
      }
      return dest;
    } catch {
      return null;
    }
  }

  private stopQrPolling(): void {
    if (this.qrTimer) {
      clearInterval(this.qrTimer);
      this.qrTimer = null;
    }
    if (this.qrLoginTimer) {
      clearInterval(this.qrLoginTimer);
      this.qrLoginTimer = null;
    }
    // 递增代号：让在途的异步回调（copy qr / check login）失效，
    // 防止 stopBot 后旧回调 finishStart() 把已停的连接复活。
    this.qrGeneration += 1;
  }

  private attachSessionEvents(): void {
    this.detachSessionEvents();
    this.unsubOutput = onSessionOutput(e => {
      if (e.sessionId !== NAPCAT_SESSION_ID) {
        return;
      }
      const line = e.data.trim();
      if (!line) {
        return;
      }
      // 环形缓冲：NapCat 异常退出时这是唯一能看到真实报错的地方。
      this.sessionTail.push(line.slice(0, 300));
      if (this.sessionTail.length > 40) {
        this.sessionTail.splice(0, this.sessionTail.length - 40);
      }
      // NapCat 控制台日志每秒可刷几十行，逐行 appendLog 会触发 MobX
      // 频繁重渲染、低端机有 ANR 风险。只记关键行 + 低频采样。
      if (
        SESSION_IMPORTANT_LOG.test(line) ||
        ++this.sessionLogTick % 20 === 0
      ) {
        this.appendLog('info', line.slice(0, 300));
      }
    });
    this.unsubExit = onSessionExit(e => {
      if (e.sessionId !== NAPCAT_SESSION_ID) {
        return;
      }
      this.stopQrPolling();
      this.disconnect(true);
      this.appendLog('warn', `NapCat 退出（code ${e.exitCode}）`);
      // 非正常退出才铺开现场：正常停止（用户点「停止」）不该刷一屏诊断。
      if (e.exitCode !== 0) {
        if (this.sessionTail.length) {
          this.appendLog('info', '会话最后输出：');
          for (const l of this.sessionTail) {
            this.appendLog('info', l);
          }
          this.sessionTail = [];
        }
        // 会话本身没输出时（静默退出）再补一次容器内自检：
        // ldd 缺失库 / /dev/shm / 实跑 launcher 抓退出瞬间的报错。
        // 只在失败后跑，正常启动零开销。
        void this.diagnoseStartFailure();
      }
      runInAction(() => {
        this.phase = 'idle';
        this.qrPath = null;
      });
      // 会话退出 ≠ 环境被卸载：再探一次，装好就把 phase 校准回 deployed，
      // 免得用户看到「一键安装环境」又白装一遍。
      void this.calibrateEnvInstalled();
    });
  }

  /**
   * NapCat 异常退出后的容器内自检。
   * 会话 stdout/stderr 常常什么都没有（xvfb-run / QQ 静默退出），
   * 这里补 ldd 缺失库、/dev/shm 状态、以及实跑 launcher 抓到的报错。
   */
  private async diagnoseStartFailure(): Promise<void> {
    try {
      // 四层验证要实跑 40+40+30 秒，加上容器启动开销，180 秒会拦腰截断。
      const diag = await execQq(buildStartDiagnoseCommand(), 300 * 1000);
      const text = String(diag.stdout || '').trim();
      if (!text) {
        return;
      }
      this.appendLog('info', '启动失败诊断：');
      for (const line of text.split('\n')) {
        if (line.trim()) {
          this.appendLog('info', line.slice(0, 300));
        }
      }
    } catch {
      this.appendLog('warn', '启动失败诊断执行失败');
    }
  }

  private detachSessionEvents(): void {
    this.unsubOutput?.();
    this.unsubOutput = null;
    this.unsubExit?.();
    this.unsubExit = null;
  }

  // ─────────────── 完整版 MaiBot（共用底座，大脑互斥）───────────────

  /** 设置完整版配置。API Key 单独走 Keychain，不进 AsyncStorage。 */
  setMaiConfig(
    patch: Partial<{
      qqAccount: string;
      baseUrl: string;
      modelId: string;
      nickname: string;
      apiKey: string;
    }>,
  ): void {
    runInAction(() => {
      if (patch.qqAccount !== undefined) {
        this.maiQqAccount = patch.qqAccount.trim();
      }
      if (patch.baseUrl !== undefined) {
        this.maiBaseUrl = patch.baseUrl.trim();
      }
      if (patch.modelId !== undefined) {
        this.maiModelId = patch.modelId.trim();
      }
      if (patch.nickname !== undefined) {
        this.maiNickname = patch.nickname.trim() || '麦麦';
      }
      if (patch.apiKey !== undefined) {
        this.maiApiKey = patch.apiKey.trim();
        writeMaiKey(this.maiApiKey);
      }
    });
  }

  /** 配置是否齐全（启动前必须填好）。 */
  get maiConfigReady(): boolean {
    return Boolean(
      this.maiQqAccount.trim() &&
        this.maiBaseUrl.trim() &&
        this.maiModelId.trim() &&
        this.maiApiKey.trim(),
    );
  }

  /** 完整版是否忙碌。 */
  get isMaiBusy(): boolean {
    return (
      this.maiPhase === 'deploying' ||
      this.maiPhase === 'starting' ||
      this.maiPhase === 'stopping' ||
      isMaiDeploying()
    );
  }

  /** 一键部署 MaiBot：适配器 → Python → pip → 配置。带 singleflight 守卫。 */
  async deployMai(): Promise<boolean> {
    if (!this.checkNativeReady()) {
      return false;
    }
    if (this.isMaiBusy || this.isBusy) {
      this.appendMaiLog('warn', '已有任务在进行，请稍候');
      return false;
    }
    if (!this.maiConfigReady) {
      this.appendMaiLog('warn', '请先填写 QQ 号、接口地址、模型 ID 和密钥');
      return false;
    }
    runInAction(() => {
      this.actionStarting = true;
    });
    try {
      if (
        !(await this.requireStoragePermission(() => {
          void this.deployMai();
        }, 'mai'))
      ) {
        return false;
      }
      runInAction(() => {
        this.maiPhase = 'deploying';
        this.maiDeployPercent = 0;
        this.maiDeployMessage = '准备 MaiBot…';
      });
      try {
        await deployMaiBot({
          qqAccount: this.maiQqAccount,
          baseUrl: this.maiBaseUrl,
          apiKey: this.maiApiKey,
          modelId: this.maiModelId,
          nickname: this.maiNickname,
          onState: s => {
            runInAction(() => {
              this.maiDeployPercent = s.percent;
              this.maiDeployMessage = s.message;
            });
          },
        });
        this.appendMaiLog('ok', 'MaiBot 部署完成');
        runInAction(() => {
          this.maiPhase = 'ready';
          this.maiDeployPercent = 100;
          this.maiDeployMessage = 'MaiBot 已就绪';
        });
        return true;
      } catch (err) {
        const msg = formatError(err, 'MaiBot 部署');
        this.appendMaiLog('error', msg);
        runInAction(() => {
          this.maiPhase = 'error';
          this.maiDeployMessage = msg;
        });
        return false;
      }
    } finally {
      runInAction(() => {
        this.actionStarting = false;
      });
    }
  }

  /** 启动 MaiBot：抢占 WS:3001 → 起长驻会话。 */
  async startMai(): Promise<void> {
    if (!this.checkNativeReady()) {
      return;
    }
    if (this.isMaiBusy || this.isBusy) {
      this.appendMaiLog('warn', '已有任务在进行，请稍候');
      return;
    }
    // 互斥：先断开一体机的 OneBotClient，避免两个大脑同时消费消息。
    if (this.activeBrain === 'app' || this.isConnected) {
      this.appendMaiLog('info', '麦麦接管：断开一体机连接');
      this.disconnect();
    }
    // 同步占位：下面两次 execQq + startSession 都是 await，
    // 期间二维码轮询若检测到登录会调 connect()，没有这个占位就会抢回大脑权。
    runInAction(() => {
      this.pendingBrain = 'maibot';
      this.activeBrain = 'maibot';
      this.maiPhase = 'starting';
    });
    this.attachMaiSessionEvents();
    /**
     * 是否已确认「MaiBot + 适配器都装好」。
     * 决定失败后回到 ready（按钮显示「启动麦麦」，可重试）还是 error
     * （按钮显示「一键安装 MaiBot」）。搞错会让用户为了一次启动失败
     * 白等十几分钟重装。
     */
    let installedOk = false;
    try {
      // 顺序很重要：先查「装没装」（便宜，且决定失败后按钮文案），再查底座。
      // 反过来的话，NapCat 没起时抛错时还不知道装没装，只能一律标 error，
      // 界面就会显示「一键安装 MaiBot」——用户一点就是重装整份依赖。
      const installed = await execQq(buildMaiInstalledCommand(), 15 * 1000);
      const adapter = await execQq(buildAdapterInstalledCommand(), 15 * 1000);
      if (installed.timedOut || adapter.timedOut) {
        throw new Error('检查安装状态超时，请稍后重试');
      }
      if (installed.code !== 0 || adapter.code !== 0) {
        throw new Error(
          `检查安装状态失败：${(adapter.stderr || installed.stderr).slice(0, 160)}`,
        );
      }
      if (!isYes(installed) || !isYes(adapter)) {
        throw new Error('MaiBot 或适配器未安装，请先点「一键安装 MaiBot」');
      }
      installedOk = true;
      // 底座前置条件：MaiBot 是 OneBot 客户端，必须有一个已登录的 NapCat
      // 在 3001 上等它。NapCat 会话没起时直接启动只会让麦麦连不上、空转，
      // 所以先明确拦住并给出可操作提示，而不是让它「启动了却没反应」。
      const napcat = await querySession(NAPCAT_SESSION_ID);
      if (!napcat.running) {
        throw new Error(
          'NapCat 底座未启动：请先在「NapCat 环境」分段完成安装、启动并扫码登录，再启动麦麦',
        );
      }
      // 2026-12-05：启动前把 NapCat 的 access_token 同步进适配器配置。
      // startBot 已经给 onebot11.json 补了 token，老环境的麦麦配置不更新的话
      // 会被 NapCat 拒绝。失败不阻断（try/catch 也兜住单测里该导出被 mock 掉的情况）。
      try {
        await execQq(buildSyncAdapterTokenCommand(getOneBotToken()), 10 * 1000);
      } catch {
        // 同步失败：沿用适配器现有配置
      }
      await startSession(MAI_SESSION_ID, MAI_START_CMD);
      // 会话起来后复核大脑权仍属自己。若 await 期间被别的路径改走（异常竞态），
      // 不能只留一个没人消费的 MaiBot 会话——停掉它，让位给真正的大脑。
      if (this.pendingBrain !== 'maibot' || this.activeBrain !== 'maibot') {
        this.appendMaiLog(
          'warn',
          '启动期间大脑权已切换，停止刚启动的 MaiBot 让位',
        );
        void this.stopMai();
        return;
      }
      this.appendMaiLog('ok', 'MaiBot 已启动，正在连接 NapCat…');
      runInAction(() => {
        this.pendingBrain = null;
        this.maiPhase = 'running';
      });
    } catch (err) {
      const msg = (err as Error).message;
      this.appendMaiLog('error', `启动失败：${msg}`);
      runInAction(() => {
        this.pendingBrain = null;
        // 装好了、只是这次没起来（如 NapCat 没登录）：回到 ready，
        // 按钮继续显示「启动麦麦」——绝不诱导用户重装十几分钟依赖。
        this.maiPhase = installedOk ? 'ready' : 'error';
        this.activeBrain = 'none';
      });
    }
  }

  /** 停止 MaiBot：停会话；只有停止成功才释放大脑权。 */
  async stopMai(): Promise<boolean> {
    runInAction(() => {
      this.maiPhase = 'stopping';
    });
    this.detachMaiSessionEvents();
    let stopped = false;
    try {
      const nativeStopped = await stopSession(MAI_SESSION_ID);
      if (!nativeStopped) {
        throw new Error('会话进程仍在运行');
      }
      this.appendMaiLog('warn', 'MaiBot 已停止');
      stopped = true;
    } catch (err) {
      this.appendMaiLog('error', `停止失败：${(err as Error).message}`);
    }
    runInAction(() => {
      this.maiPhase = 'ready';
      // 只有仍由麦麦持有时才释放；若 connect() 已抢占为 'app'，别覆盖回去。
      if (stopped && this.activeBrain === 'maibot') {
        this.activeBrain = 'none';
      }
    });
    return stopped;
  }

  /** 清空完整版日志。 */
  clearMaiLogs(): void {
    runInAction(() => {
      this.maiLogs = [];
    });
  }

  /** 进页面时校准 MaiBot 会话是否还在跑。 */
  async refreshMaiSession(): Promise<void> {
    try {
      const s = await querySession(MAI_SESSION_ID);
      runInAction(() => {
        // 切换进行中不要会写状态，否则会把刚抢占的大脑权改回去
        if (this.pendingBrain !== null) {
          return;
        }
        if (!s.running && this.maiPhase === 'running') {
          this.appendMaiLog('warn', 'MaiBot 会话已退出（可能被系统回收）');
          this.maiPhase = 'ready';
          if (this.activeBrain === 'maibot') {
            this.activeBrain = 'none';
          }
        } else if (s.running && this.maiPhase !== 'running') {
          // 会话在跑但大脑权已归 app：别抢回来造成双消费。
          // 不能只看 isConnected——app 可能正处于 connecting/自动重连等待期，
          // 此刻 isConnected=false 但 client 仍持有大脑权，抢过来后重连一成功
          // 就两个大脑同时消费 3001。
          if (this.activeBrain === 'app' || this.client !== null) {
            return;
          }
          this.maiPhase = 'running';
          this.activeBrain = 'maibot';
        }
      });
      // 会话没跑、阶段还是 idle/error（热重载 / App 重启 / 上次启动失败）：
      // 探一次装没装，装好就校准为 ready。否则界面把「已安装」显示成
      // 「一键安装 MaiBot」，用户一点就白重装十几分钟。
      if (!s.running) {
        await this.calibrateMaiInstalled();
      }
    } catch {
      // 老安装包没有会话 API，忽略
    }
  }

  /** 探测 MaiBot + 适配器是否已装好，是则把 idle/error 校准为 ready。 */
  private async calibrateMaiInstalled(): Promise<void> {
    if (this.maiPhase !== 'idle' && this.maiPhase !== 'error') {
      return;
    }
    try {
      const installed = await execQq(buildMaiInstalledCommand(), 15 * 1000);
      const adapter = await execQq(buildAdapterInstalledCommand(), 15 * 1000);
      if (isYes(installed) && isYes(adapter)) {
        runInAction(() => {
          if (this.maiPhase === 'idle' || this.maiPhase === 'error') {
            this.maiPhase = 'ready';
          }
        });
      }
    } catch {
      // 沙箱未就绪 / 老安装包：保持原状，让用户点安装
    }
  }

  private attachMaiSessionEvents(): void {
    this.detachMaiSessionEvents();
    this.maiUnsubOutput = onSessionOutput(e => {
      if (e.sessionId !== MAI_SESSION_ID) {
        return;
      }
      const line = e.data.trim();
      if (!line) {
        return;
      }
      // 只记关键行 + 采样，避免 MaiBot 刷屏导致 MobX 重渲染 + AsyncStorage 写风暴。
      const lower = line.toLowerCase();
      const key =
        line.includes('二维码') ||
        line.includes('qrcode') ||
        line.includes('登录') ||
        line.includes('login') ||
        line.includes('3001') ||
        lower.includes('error') ||
        lower.includes('traceback') ||
        lower.includes('failed');
      if (!key && ++this.sessionLogTick % 20 !== 0) {
        return;
      }
      this.appendMaiLog('info', line.slice(0, 300));
    });
    this.maiUnsubExit = onSessionExit(e => {
      if (e.sessionId !== MAI_SESSION_ID) {
        return;
      }
      this.appendMaiLog('warn', `MaiBot 退出（code ${e.exitCode}）`);
      runInAction(() => {
        this.maiPhase = 'ready';
        // 只有仍由麦麦持有时才释放；app 已接管则别抢回。
        if (this.activeBrain === 'maibot' && !this.pendingBrain) {
          this.activeBrain = 'none';
        }
      });
    });
  }

  private detachMaiSessionEvents(): void {
    this.maiUnsubOutput?.();
    this.maiUnsubOutput = null;
    this.maiUnsubExit?.();
    this.maiUnsubExit = null;
  }

  private appendMaiLog(level: BridgeLog['level'], text: string): void {
    const log: BridgeLog = {at: Date.now(), level, text};
    runInAction(() => {
      this.maiLogs = [...this.maiLogs, log].slice(-MAX_LOGS);
    });
  }

  private appendLog(level: BridgeLog['level'], text: string): void {
    const log: BridgeLog = {at: Date.now(), level, text};
    runInAction(() => {
      this.logs = [...this.logs, log].slice(-MAX_LOGS);
    });
  }
}

export const qqBotStore = new QqBotStore();
