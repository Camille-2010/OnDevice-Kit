import {makeAutoObservable, runInAction} from 'mobx';
import {makePersistable} from 'mobx-persist-store';
import AsyncStorage from '@react-native-async-storage/async-storage';

import * as RNFS from '@dr.pogodin/react-native-fs';

import {GSV_MIRROR_BASE, GSV_MIRROR_CONFIGURED} from '../config/urls';
import {notifyVoiceError} from '../utils/voiceErrorNotify';
import {registerAutoRelease} from '../services/lifecycle/autoRelease';
import {
  noteIdleSlotActivity,
  registerIdleReleaser,
  scheduleIdleRelease,
} from '../services/modelMemory/idleRelease';
import {base64ToBytes} from '../services/audio/wavPlayback';
import {
  encodeWav16,
  floatPcmToInt16,
  playPcm32k,
  stopPcmPlayback,
} from '../services/gsv/onnx/wavOut';
import {bytesToBase64} from '../services/tts/cloudPlayer';
import {rnOrtAdapter} from '../services/gsv/onnx/rnAdapter';
import {GsvPipeline, parseGsvPack} from '../services/gsv/onnx/gsvPipeline';
import {parseVocab} from '../services/gsv/onnx/wordpiece';
import {
  BUNDLED_ROLE_CATALOG,
  catalogEntryFor,
  isRoleReady,
  isValidRoleId,
  type RoleModelStatus,
} from '../services/gsv/onnx/roleLayout';
import {buildTables, type G2pwTables} from '../services/gsv/onnx/g2pw';
import {
  deleteRoleCompletely,
  deleteRoleModels,
  deleteSharedBert,
  downloadG2pw,
  downloadRole,
  downloadSharedBert,
  ensureBundledAssets,
  gsvRoleModelPath,
  gsvRolePackDir,
  gsvRootDir,
  gsvSharedBertPath,
  importRoleFromDownloads,
  importSharedBertFromDownloads,
  g2pwModelPathIfPresent,
  listRoleIds,
  statG2pw,
  statRole,
  statSharedBert,
  type GsvFileInfo,
} from '../services/gsv/onnx/gsvFiles';

/**
 * 端侧 GPT-SoVITS（ONNX）多角色引擎 store。
 *
 * 模型分两层：
 *  · 共享 BERT（bert.onnx，1.2GB）—— 所有音色共用，下载/导入一次
 *  · 角色专属（gpt_encoder/gpt_step/sovits，约 400MB/角色）+ 角色包
 *    （几百 KB 预计算特征）—— 每个音色一套
 *
 * 音色三种来源：内置（阿罗娜，角色包随 APK）、服务器下载（填一次地址，
 * 每个角色一键拉全）、Download 目录按约定名导入（USB 拷贝路径）。
 * 当前角色的管线整组加载（约 1GB 内存），切换音色时先释放再加载。
 */
export class GsvOnnxStore {
  // ── 配置（持久化） ──
  baseUrl = '';
  speed = 1;
  lastText = '老师，欢迎回来！今天由阿罗娜来为你导航哦。';
  /** 当前选中的音色（持久化，启动后自动恢复） */
  activeRoleId = 'arona';

  // ── 运行态 ──
  assetsReady = false;
  sharedBert: GsvFileInfo | null = null;
  roleStatuses: RoleModelStatus[] = [];
  loading = false;
  loaded = false;
  /** 当前管线加载的是哪个角色（loaded 时与 activeRoleId 相同） */
  loadedRoleId: string | null = null;
  synthesizing = false;
  progressTokens = 0;
  error: string | null = null;
  logs: string[] = [];
  /** 最近一次合成实测（页面直接读） */
  rtf: {elapsedMs: number; audioMs: number; rtf: number; at: number} | null =
    null;
  /**
   * 端侧合成的临时缓存（2026-11-15 用户要求）：
   *   · hash = 文本+语速的摘要 —— 相同文本同语速 → 直接播放缓存，不重复合成
   *   · tempPath = 应用缓存目录里的临时 WAV（换文本合成下一句时自动删除）
   *   · 手动「下载」把临时 WAV 复制到公共 Download 目录（文件管理可见，
   *     且永不被自动清理）
   */
  ttsCache: {
    hash: string;
    audio: Float32Array;
    sampleRate: number;
    tempPath: string | null;
  } | null = null;
  downloadingTts = false;
  downloadedPath: string | null = null;

  /** G2PW 神经消歧模型状态（共享层，同 bert 一起下载） */
  g2pwInfo: GsvFileInfo | null = null;
  /** G2PW 词典/候选表（运行期从内置资产解析，不持久化） */
  g2pwTables: G2pwTables | null = null;
  /** G2PW 注音→拼音转换表 */
  g2pwBopomofoDict: Map<string, string> | null = null;
  /** 下载任务（共享 BERT 与角色权重共用一条进度槽，一次一个） */
  downloadActive = false;
  downloadLabel = '';
  downloadRatio = 0;

  private pipeline: GsvPipeline | null = null;
  private downloadId = 0;

  constructor() {
    makeAutoObservable(this);
    makePersistable(this, {
      name: 'GsvOnnxStore',
      properties: ['baseUrl', 'speed', 'lastText', 'activeRoleId'],
      storage: AsyncStorage,
    });

    // 参与全局「自动卸载/加载」：后台释放管线，回前台自动恢复
    registerAutoRelease({
      key: 'gsv-onnx',
      isActive: () => this.loaded && !this.synthesizing,
      release: () => this.releasePipeline(),
      reload: async () => {
        await this.loadPipeline().catch(() => false);
      },
    });
  }

  // ── 派生 ──

  get catalog(): typeof BUNDLED_ROLE_CATALOG {
    return BUNDLED_ROLE_CATALOG;
  }

  /** 当前角色的状态（目录还没建时给占位，界面不用判空） */
  get activeStatus(): RoleModelStatus {
    const found = this.roleStatuses.find(r => r.roleId === this.activeRoleId);
    return (
      found ?? {
        roleId: this.activeRoleId,
        source: catalogEntryFor(this.activeRoleId) ? 'bundled' : 'custom',
        hasPack: false,
        packFiles: [],
        modelFiles: [],
        modelBytes: 0,
      }
    );
  }

  get activeReady(): boolean {
    return isRoleReady(this.activeStatus);
  }

  get verdictText(): string {
    if (this.synthesizing) {
      return `合成中 · ${this.progressTokens} tokens`;
    }
    if (this.loading) {
      return '引擎加载中…';
    }
    if (this.loaded) {
      return '引擎已就绪';
    }
    if (!this.assetsReady) {
      return '准备中…';
    }
    if (!this.sharedBert?.exists) {
      return '缺共享 BERT（bert.onnx）';
    }
    if (!this.activeReady) {
      return `「${this.roleLabel(this.activeRoleId)}」模型不齐，先导入/下载`;
    }
    return '就绪，点击合成开始';
  }

  roleLabel(roleId: string): string {
    return catalogEntryFor(roleId)?.label ?? roleId;
  }

  /** 默认镜像是否已随发布配置（.env 的 GSV_MIRROR_URL） */
  get mirrorConfigured(): boolean {
    return GSV_MIRROR_CONFIGURED;
  }

  /**
   * 下载源候选（按优先级）：用户填的自建服务器优先，默认镜像兜底；
   * 都没有时空数组（一键下载不可用，只能走本地导入）。
   */
  get downloadCandidates(): string[] {
    const list: string[] = [];
    if (this.baseUrl.trim()) {
      list.push(this.baseUrl.trim().replace(/\/+$/, ''));
    }
    if (GSV_MIRROR_CONFIGURED) {
      list.push(GSV_MIRROR_BASE);
    }
    return list;
  }

  /** 下载源描述（进度区显示用） */
  get downloadSourceLabel(): string {
    const hasCustom = !!this.baseUrl.trim();
    if (hasCustom && GSV_MIRROR_CONFIGURED) {
      return '自建服务器（镜像兜底）';
    }
    if (hasCustom) {
      return '自建服务器';
    }
    if (GSV_MIRROR_CONFIGURED) {
      return '默认镜像';
    }
    return '未配置下载源';
  }

  log(msg: string): void {
    const ts = new Date().toLocaleTimeString('zh-CN', {hour12: false});
    this.logs = [`[${ts}] ${msg}`, ...this.logs].slice(0, 80);
  }

  setBaseUrl(v: string): void {
    this.baseUrl = v;
  }
  setSpeed(v: number): void {
    this.speed = v;
  }
  setLastText(v: string): void {
    this.lastText = v;
  }

  /** 切换音色：释放旧管线；模型齐就自动加载新的 */
  async selectRole(roleId: string): Promise<void> {
    // 合成/加载进行中禁止切换:会释放正在使用的管线(原生崩溃风险)
    if (this.synthesizing || this.loading || this.loadInFlight) {
      this.error = '合成或加载进行中，请稍后再切换音色';
      return;
    }
    if (!isValidRoleId(roleId)) {
      this.error = `角色名只能用字母 / 数字 / 短横线（会作为文件夹名）：${roleId}`;
      return;
    }
    runInAction(() => {
      this.activeRoleId = roleId;
      this.error = null;
      this.loaded = false;
      this.loadedRoleId = null;
    });
    await this.releasePipeline();
    this.log(`切换音色：${this.roleLabel(roleId)}`);
    const status = this.roleStatuses.find(r => r.roleId === roleId);
    if (status && isRoleReady(status) && this.sharedBert?.exists) {
      await this.loadPipeline();
    } else {
      this.log('该音色模型不齐，导入 / 下载完成后自动加载');
    }
  }

  /** 从内置资产读取 G2PW 词典/候选表（多音字神经消歧用） */
  async loadG2pwTables(): Promise<void> {
    try {
      const [poly, mono, mapJson] = await Promise.all([
        RNFS.readFile(`${gsvRootDir()}/g2pw_polyphonic.txt`, 'utf8'),
        RNFS.readFile(`${gsvRootDir()}/g2pw_monophonic.txt`, 'utf8'),
        RNFS.readFile(`${gsvRootDir()}/g2pw_bopomofo_map.json`, 'utf8'),
      ]);
      this.g2pwTables = buildTables(poly, mono);
      const entries = Object.entries(JSON.parse(mapJson)) as Array<
        [string, string]
      >;
      this.g2pwBopomofoDict = new Map(entries);
    } catch (e) {
      this.log(`G2PW 词典加载失败：${(e as Error).message}`);
    }
  }

  /** 屏幕进入：解包内置资产、刷新所有状态、条件满足就自动加载 */
  async initialize(): Promise<void> {
    try {
      await ensureBundledAssets();
      await this.loadG2pwTables();
      await this.refreshStatuses();
      runInAction(() => {
        this.assetsReady = true;
      });
    } catch (e) {
      runInAction(() => {
        this.error = `初始化失败：${(e as Error).message}`;
      });
    }
    if (this.activeReady && this.sharedBert?.exists) {
      await this.loadPipeline();
    }
  }

  /** 重扫共享 BERT 与所有角色的文件状态 */
  async refreshStatuses(): Promise<void> {
    const bert = await statSharedBert();
    const ids = await listRoleIds();
    const statuses: RoleModelStatus[] = [];
    for (const id of ids) {
      statuses.push(await statRole(id, catalogEntryFor(id) !== undefined));
    }
    // 保证当前角色即使目录还没建也出现在列表里
    if (!statuses.some(r => r.roleId === this.activeRoleId)) {
      statuses.unshift(
        await statRole(
          this.activeRoleId,
          catalogEntryFor(this.activeRoleId) !== undefined,
        ),
      );
    }
    const g2pw = await statG2pw();
    runInAction(() => {
      this.sharedBert = bert;
      this.g2pwInfo = g2pw;
      this.roleStatuses = statuses;
    });
  }

  // ── 管线加载 / 释放 ──

  /** 管线加载进行中标志：重入守卫用(见 loadPipeline 注释)。 */
  private loadInFlight = false;

  /**
   * 重入守卫 + 转发:2GB 级 ONNX 管线加载期间,任何再次触发
   * (下载完成回调 / selectRole / 点合成)都会被拒——并发加载两份
   * 会 OOM / 原生崩溃(2026-11-05 审查 P0)。进行中返回 false,
   * 调用方按「未加载」正常处理,用户稍后重试。
   */
  async loadPipeline(): Promise<boolean> {
    if (this.loadInFlight) {
      return false;
    }
    noteIdleSlotActivity('gsv');
    this.loadInFlight = true;
    try {
      return await this.loadPipelineInner();
    } finally {
      this.loadInFlight = false;
    }
  }

  private async loadPipelineInner(): Promise<boolean> {
    const roleId = this.activeRoleId;
    if (this.pipeline?.isLoaded && this.loadedRoleId === roleId) {
      return true;
    }
    const status = await statRole(
      roleId,
      catalogEntryFor(roleId) !== undefined,
    );
    const bert = await statSharedBert();
    if (!bert.exists) {
      this.error = '共享 BERT（bert.onnx）缺失，先在「共享模型」里下载或导入';
      return false;
    }
    if (!isRoleReady(status)) {
      this.error = `「${this.roleLabel(roleId)}」模型不齐（角色包 ${
        status.hasPack ? '✓' : '✗'
      }，权重 ${status.modelFiles.length}/3），先导入或下载`;
      return false;
    }
    runInAction(() => {
      this.loading = true;
      this.error = null;
    });
    this.log(
      `加载「${this.roleLabel(roleId)}」的 ONNX 模型（约 2GB，首次较慢）…`,
    );
    try {
      const [meta, refBert, promptSemantic, referSpec, vocabText] =
        await Promise.all([
          RNFS.readFile(`${gsvRolePackDir(roleId)}/meta.json`, 'utf8'),
          RNFS.readFile(`${gsvRolePackDir(roleId)}/ref_bert.bin`, 'base64'),
          RNFS.readFile(
            `${gsvRolePackDir(roleId)}/prompt_semantic.bin`,
            'base64',
          ),
          RNFS.readFile(`${gsvRolePackDir(roleId)}/refer_spec.bin`, 'base64'),
          RNFS.readFile(`${gsvRootDir()}/bert-vocab.txt`, 'utf8'),
        ]);
      const pack = parseGsvPack({
        meta,
        refBert: base64ToBytes(refBert),
        promptSemantic: base64ToBytes(promptSemantic),
        referSpec: base64ToBytes(referSpec),
      });
      const g2pwPath = await g2pwModelPathIfPresent();
      const pipeline = new GsvPipeline(
        rnOrtAdapter,
        {
          bert: gsvSharedBertPath(),
          gptEncoder: gsvRoleModelPath(roleId, 'gpt_encoder.onnx'),
          gptStep: gsvRoleModelPath(roleId, 'gpt_step.onnx'),
          sovits: gsvRoleModelPath(roleId, 'sovits.onnx'),
          g2pw: g2pwPath,
        },
        pack,
        parseVocab(vocabText),
        this.g2pwTables ?? undefined,
        this.g2pwBopomofoDict ?? undefined,
      );
      const t0 = Date.now();
      await pipeline.load();
      await this.pipeline?.release();
      this.pipeline = pipeline;
      runInAction(() => {
        this.loading = false;
        this.loaded = true;
        this.loadedRoleId = roleId;
      });
      scheduleIdleRelease('gsv');
      this.log(
        `「${this.roleLabel(roleId)}」模型加载完成（${((Date.now() - t0) / 1000).toFixed(1)}s）`,
      );
      return true;
    } catch (e) {
      runInAction(() => {
        this.loading = false;
        this.loaded = false;
        this.loadedRoleId = null;
        this.error = `模型加载失败：${(e as Error).message}`;
      });
      notifyVoiceError('模型加载失败', (e as Error).message);
      this.log(`加载失败：${(e as Error).message}`);
      return false;
    }
  }

  async releasePipeline(): Promise<void> {
    noteIdleSlotActivity('gsv');
    await this.pipeline?.release();
    this.pipeline = null;
    runInAction(() => {
      this.loaded = false;
      this.loadedRoleId = null;
    });
  }

  // ── 合成 ──

  async synthesize(): Promise<void> {
    if (this.synthesizing) {
      return;
    }
    if (!this.pipeline?.isLoaded || this.loadedRoleId !== this.activeRoleId) {
      const ok = await this.loadPipeline();
      if (!ok) {
        return;
      }
    }
    stopPcmPlayback();
    runInAction(() => {
      this.synthesizing = true;
      this.progressTokens = 0;
      this.error = null;
    });
    noteIdleSlotActivity('gsv');
    const text = this.lastText;
    // 相同文本 + 相同语速 → 直接播放上一次的合成结果（不重复合成）
    const hash = ttsCacheHash(text, this.speed, this.activeRoleId);
    if (this.ttsCache && this.ttsCache.hash === hash) {
      this.log('相同文本，直接播放上一次的合成结果');
      playPcm32k(this.ttsCache.audio);
      runInAction(() => {
        this.error = null;
        // ⚠️ 命中路径提前 return 跳过了下方 try/finally，synthesizing 必须
        // 在这里复位，否则「合成中」会永远卡住
        this.synthesizing = false;
      });
      scheduleIdleRelease('gsv');
      return;
    }
    // 换了文本/语速 → 上一轮临时 WAV 自动删除（手动下载到公共目录的不受影响）
    if (this.ttsCache?.tempPath) {
      RNFS.unlink(this.ttsCache.tempPath).catch(() => {});
      this.ttsCache = null;
    }
    this.log(`合成：${text.slice(0, 24)}${text.length > 24 ? '…' : ''}`);
    try {
      const result = await this.pipeline!.synthesize(text, {
        // 客观测速：同句 2.28s vs 官方原声 2.04s，语速已持平（略慢），
        // 不再需要减速；用户要调快慢时改 store.speed 即可
        speed: this.speed,
        onProgress: tokens =>
          runInAction(() => {
            this.progressTokens = tokens;
          }),
      });
      const audioMs = (result.audio.length / result.sampleRate) * 1000;
      const rtf = result.elapsedMs / audioMs;
      // 临时保存 WAV（应用缓存目录）：同文本复用 + 下载按钮的数据源
      const tempPath = await writeTtsCacheFile(
        result.audio,
        result.sampleRate,
        hash,
      );
      playPcm32k(result.audio);
      runInAction(() => {
        this.synthesizing = false;
        this.ttsCache = {
          hash,
          audio: result.audio,
          sampleRate: result.sampleRate,
          tempPath,
        };
        this.rtf = {
          elapsedMs: result.elapsedMs,
          audioMs,
          rtf,
          at: Date.now(),
        };
      });
      scheduleIdleRelease('gsv');
      this.log(
        `完成：${(audioMs / 1000).toFixed(1)}s 音频 / ${result.tokens} tokens / RTF ${rtf.toFixed(2)}`,
      );
    } catch (e) {
      runInAction(() => {
        this.synthesizing = false;
        this.error = (e as Error).message;
      });
      notifyVoiceError('语音合成失败', (e as Error).message);
      scheduleIdleRelease('gsv');
      this.log(`合成失败：${(e as Error).message}`);
    }
  }

  // ── 语音下载（把临时 WAV 复制到公共 Download 目录，文件管理可见） ──

  /**
   * 下载上一次合成的语音（2026-11-15 用户要求）：复制临时 WAV 到公共
   * Download 目录（文件管理刷新即可见）。手动下载的副本不会被自动清理
   * （自动清理只针对应用缓存目录里的临时文件）。
   */
  async downloadTts(): Promise<void> {
    if (this.downloadingTts) {
      return;
    }
    if (!this.ttsCache) {
      runInAction(() => {
        this.error = '还没有可下载的合成结果';
      });
      notifyVoiceError('下载失败', '还没有可下载的合成结果，先合成一次');
      return;
    }
    runInAction(() => {
      this.downloadingTts = true;
      this.error = null;
    });
    try {
      // 临时文件丢失（系统清缓存）就从内存音频现写一份
      let src = this.ttsCache.tempPath;
      if (!src || !(await RNFS.exists(src))) {
        src = await writeTtsCacheFile(
          this.ttsCache.audio,
          this.ttsCache.sampleRate,
          this.ttsCache.hash,
        );
        this.ttsCache.tempPath = src;
      }
      const d = new Date();
      const p2 = (n: number) => String(n).padStart(2, '0');
      const stamp = `${d.getFullYear()}${p2(d.getMonth() + 1)}${p2(d.getDate())}-${p2(d.getHours())}${p2(d.getMinutes())}${p2(d.getSeconds())}`;
      const dest = `${RNFS.DownloadDirectoryPath}/OnDeviceKit-语音-${stamp}.wav`;
      await RNFS.copyFile(src, dest);
      runInAction(() => {
        this.downloadedPath = dest;
      });
      this.log(`语音已下载：${dest}`);
    } catch (e) {
      runInAction(() => {
        this.error = `下载失败：${(e as Error).message}`;
      });
      notifyVoiceError('语音下载失败', (e as Error).message);
      this.log(`下载失败：${(e as Error).message}`);
    } finally {
      runInAction(() => {
        this.downloadingTts = false;
      });
    }
  }

  // ── 下载（共享 BERT + 角色权重，一条进度槽） ──

  async downloadEverythingFor(roleId: string): Promise<void> {
    if (this.downloadActive) {
      return;
    }
    if (this.downloadCandidates.length === 0) {
      this.error =
        '没有可用的下载源：发布版应内置默认镜像（GSV_MIRROR_URL），或在「共享模型」卡里填自建服务器地址';
      return;
    }
    // 已有 BERT + 该角色角色包 + 3 个权重 → 不再重复下载（几百 MB，重复拉没意义）
    const st = this.roleStatuses.find(r => r.roleId === roleId);
    if (this.sharedBert?.exists && st?.hasPack && st.modelFiles.length >= 3) {
      runInAction(() => {
        this.error = null;
      });
      this.log(`「${this.roleLabel(roleId)}」模型已就绪，跳过重复下载`);
      return;
    }
    const id = ++this.downloadId;
    runInAction(() => {
      this.downloadActive = true;
      this.downloadLabel = '准备下载…';
      this.downloadRatio = 0;
      this.error = null;
    });
    this.log(
      `开始下载「${this.roleLabel(roleId)}」所需模型（源：${this.downloadCandidates.length} 个）…`,
    );
    try {
      const bert = await statSharedBert();
      if (!bert.exists) {
        runInAction(() => {
          this.downloadLabel = 'bert.onnx（共享 BERT，1.2GB）';
        });
        await downloadSharedBert(
          this.downloadCandidates,
          (w, t) =>
            id === this.downloadId &&
            runInAction(() => {
              this.downloadRatio = t > 0 ? w / t : 0;
            }),
          () => id !== this.downloadId,
        );
        this.log('共享 BERT 下载完成');
      }
      // G2PW 消歧模型（可选增强，152MB）不并入一键下载：
      // 由「共享模型」卡的单独按钮下载，已存在则自动跳过
      runInAction(() => {
        this.downloadLabel = `${this.roleLabel(roleId)} · 角色包 + 3 个权重`;
      });
      await downloadRole(
        this.downloadCandidates,
        roleId,
        (file, w, t) =>
          id === this.downloadId &&
          runInAction(() => {
            this.downloadLabel = `${roleId} · ${file}`;
            this.downloadRatio = t > 0 ? w / t : 0;
          }),
        () => id !== this.downloadId,
      );
      await this.refreshStatuses();
      runInAction(() => {
        this.downloadActive = false;
      });
      this.log('模型下载完成');
      if (roleId === this.activeRoleId) {
        await this.loadPipeline();
      }
    } catch (e) {
      runInAction(() => {
        this.downloadActive = false;
        this.error = `下载失败：${(e as Error).message}`;
      });
      this.log(`下载失败：${(e as Error).message}`);
    }
  }

  /** 只下载共享 BERT（不带任何角色权重，省下角色那 ~400MB）。 */
  async downloadSharedBertOnly(): Promise<void> {
    if (this.downloadActive) {
      return;
    }
    if (this.downloadCandidates.length === 0) {
      this.error =
        '没有可用的下载源：发布版应内置默认镜像（GSV_MIRROR_URL），或在「共享模型」卡里填自建服务器地址';
      return;
    }
    if (this.sharedBert?.exists) {
      this.log('共享 BERT 已就绪，无需重复下载');
      return;
    }
    const id = ++this.downloadId;
    runInAction(() => {
      this.downloadActive = true;
      this.downloadLabel = 'bert.onnx（共享 BERT，1.2GB）';
      this.downloadRatio = 0;
      this.error = null;
    });
    try {
      await downloadSharedBert(
        this.downloadCandidates,
        (w, t) =>
          id === this.downloadId &&
          runInAction(() => {
            this.downloadRatio = t > 0 ? w / t : 0;
          }),
        () => id !== this.downloadId,
      );
      await this.refreshStatuses();
      runInAction(() => {
        this.downloadActive = false;
      });
      this.log('共享 BERT 下载完成');
    } catch (e) {
      runInAction(() => {
        this.downloadActive = false;
        this.error = `下载失败：${(e as Error).message}`;
      });
      this.log(`下载失败：${(e as Error).message}`);
    }
  }

  /** 只下载 G2PW 消歧模型（152MB，可选增强）。幂等：已就绪则提示，不重复下载。 */
  async downloadG2pwOnly(): Promise<void> {
    if (this.downloadActive) {
      return;
    }
    if (this.downloadCandidates.length === 0) {
      this.error =
        '没有可用的下载源：发布版应内置默认镜像（GSV_MIRROR_URL），或在「共享模型」卡里填自建服务器地址';
      return;
    }
    if (this.g2pwInfo?.exists) {
      this.log('G2PW 消歧模型已就绪，无需重复下载');
      return;
    }
    const id = ++this.downloadId;
    runInAction(() => {
      this.downloadActive = true;
      this.downloadLabel = 'g2pw_int8.onnx（多音字消歧，152MB）';
      this.downloadRatio = 0;
      this.error = null;
    });
    try {
      await downloadG2pw(
        this.downloadCandidates,
        (w, t) =>
          id === this.downloadId &&
          runInAction(() => {
            this.downloadRatio = t > 0 ? w / t : 0;
          }),
        () => id !== this.downloadId,
      );
      await this.refreshStatuses();
      runInAction(() => {
        this.downloadActive = false;
      });
      this.log('G2PW 消歧模型下载完成');
      if (this.loaded) {
        await this.loadPipeline();
      }
    } catch (e) {
      runInAction(() => {
        this.downloadActive = false;
        this.error = `下载失败：${(e as Error).message}`;
      });
      this.log(`下载失败：${(e as Error).message}`);
    }
  }

  /** 删除共享 BERT（1.2GB），角色权重保留。 */
  async removeSharedBert(): Promise<void> {
    if (this.loaded) {
      await this.releasePipeline();
    }
    await deleteSharedBert();
    await this.refreshStatuses();
    this.log('已删除共享 BERT');
  }

  cancelDownload(): void {
    this.downloadId++;
    runInAction(() => {
      this.downloadActive = false;
    });
    this.log('已请求取消下载');
  }

  // ── 导入 ──

  /** 从 Download 目录导入共享 BERT（约定名 bert.onnx） */
  async importBertFromDownloads(): Promise<void> {
    try {
      const ok = await importSharedBertFromDownloads(msg => this.log(msg));
      if (ok) {
        this.log('共享 BERT 导入完成');
      } else {
        this.error = 'Download 里没找到 bert.onnx（USB 拷过去后重试）';
      }
      await this.refreshStatuses();
    } catch (e) {
      runInAction(() => {
        this.error = `导入失败：${(e as Error).message}`;
      });
    }
  }

  /** 从 Download 目录按「<角色>_文件名」约定导入一个角色 */
  async importRoleFromDownloadsById(roleId: string): Promise<void> {
    if (!isValidRoleId(roleId)) {
      this.error = '角色名只能用字母 / 数字 / 短横线（会作为文件夹名）';
      return;
    }
    try {
      const files = await importRoleFromDownloads(roleId, msg => this.log(msg));
      await this.refreshStatuses();
      this.log(`导入「${this.roleLabel(roleId)}」：${files.join('、')}`);
      if (roleId === this.activeRoleId) {
        await this.loadPipeline();
      }
    } catch (e) {
      runInAction(() => {
        this.error = `导入失败：${(e as Error).message}`;
      });
      this.log(`导入失败：${(e as Error).message}`);
    }
  }

  // ── 删除 ──

  async removeRoleModels(roleId: string): Promise<void> {
    // 合成/加载进行中禁止删除:管线正读着这些文件,删了就是原生崩溃
    if (this.synthesizing || this.loading || this.loadInFlight) {
      this.error = '合成或加载进行中，请稍后再删除';
      return;
    }
    if (this.loadedRoleId === roleId) {
      await this.releasePipeline();
    }
    await deleteRoleModels(roleId);
    await this.refreshStatuses();
    this.log(`已删除「${this.roleLabel(roleId)}」的权重（角色包保留）`);
  }

  async removeRoleCompletely(roleId: string): Promise<void> {
    // 同 removeRoleModels:合成/加载中禁止删除
    if (this.synthesizing || this.loading || this.loadInFlight) {
      this.error = '合成或加载进行中，请稍后再删除';
      return;
    }
    if (this.loadedRoleId === roleId) {
      await this.releasePipeline();
    }
    try {
      await deleteRoleCompletely(roleId);
      if (this.activeRoleId === roleId) {
        await this.selectRole('arona');
      }
      await this.refreshStatuses();
      this.log(`已删除角色「${this.roleLabel(roleId)}」`);
    } catch (e) {
      runInAction(() => {
        this.error = (e as Error).message;
      });
    }
  }
}

export const gsvOnnxStore = new GsvOnnxStore();

/**
 * 把「释放 GSV 管线」注册给统一闲置调度器。
 * 合成 / 加载中途不释放（会打断正在跑的 onnx 会话），只释放空闲态。
 */
registerIdleReleaser('gsv', async () => {
  if (gsvOnnxStore.synthesizing || gsvOnnxStore.loading) {
    return false;
  }
  if (!gsvOnnxStore.loaded) {
    return false;
  }
  await gsvOnnxStore.releasePipeline();
  return true;
});

// ── 端侧合成临时缓存辅助（2026-11-15） ──

/** 角色+文本+语速的短摘要（相同 → 直接复用上一次合成）。 */
function ttsCacheHash(text: string, speed: number, roleId: string): string {
  let h = 5381;
  for (let i = 0; i < roleId.length; i++) {
    h = (h * 33) ^ roleId.charCodeAt(i);
  }
  for (let i = 0; i < text.length; i++) {
    h = (h * 33) ^ text.charCodeAt(i);
  }
  return `${(h >>> 0).toString(36)}-s${speed.toFixed(2)}`;
}

/** 把端侧合成的 Float32 音频写成临时 WAV（应用缓存目录），返回绝对路径。 */
async function writeTtsCacheFile(
  audio: Float32Array,
  sampleRate: number,
  hash: string,
): Promise<string> {
  const dir = `${RNFS.CachesDirectoryPath}/gsv-tts`;
  await RNFS.mkdir(dir).catch(() => {});
  const path = `${dir}/tts-${hash}.wav`;
  const wav = encodeWav16(floatPcmToInt16(audio), sampleRate);
  const b64 = bytesToBase64(
    new Uint8Array(wav.buffer, wav.byteOffset, wav.length),
  );
  await RNFS.writeFile(path, b64, 'base64');
  return path;
}
