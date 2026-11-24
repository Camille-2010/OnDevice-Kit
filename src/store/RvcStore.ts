/**
 * 本地音色转换（RVC ONNX）store —— 「机型验证」卡片的状态层。
 *
 * PoC 阶段只有三条能力：模型文件状态/导入（Download 约定名，adb push
 * 即可进机）、机型验证基准（能不能跑 + 分段耗时/RTF）、结果试听。
 * 产品化（变声本地模式、多音色管理、真实源音频转换）在 Stage 2 通过后
 * 再扩展。内存约束：三 session（contentvec fp16/fp32 + fcpe + net_g）
 * 与 GSV 端侧引擎（约 1GB）并存吃紧，UI 层提示先释放 GSV。
 */
import {makeAutoObservable, runInAction} from 'mobx';
import {
  noteIdleSlotActivity,
  registerIdleReleaser,
  scheduleIdleRelease,
} from '../services/modelMemory/idleRelease';
import * as RNFS from '@dr.pogodin/react-native-fs';

import DeviceInfo from 'react-native-device-info';

import {
  ensureRvcDirs,
  importSharedFromDownloads,
  importVoiceFromDownloads,
  scanDownloadVoiceIds,
  downloadSharedModels,
  downloadVoicePackage,
  deleteVoice as deleteVoiceFiles,
  deleteSharedModels as deleteSharedModelFiles,
  listVoices,
  statSharedModel,
  statVoice,
  type RvcFileInfo,
  type RvcVoiceStatus,
} from '../services/rvc/onnx/rvcFiles';
import {
  CONTENTVEC_FP16_FILE,
  CONTENTVEC_FP32_FILE,
  FCPE_FILE,
  rvcModelsDir,
  rvcVoiceNetGPath,
} from '../services/rvc/onnx/rvcLayout';
import {runRvcBenchmark} from '../services/rvc/onnx/rvcBenchmark';
import type {RvcBenchmarkResult} from '../services/rvc/onnx/rvcBenchmark';
import {RvcPipeline} from '../services/rvc/onnx/rvcPipeline';
import type {RvcPipelinePaths} from '../services/rvc/onnx/rvcPipeline';
import {resampleLinear} from '../services/rvc/onnx/resample';
import {
  isCustomVoiceBaseEngine,
  synthesizeTextTo16k,
} from '../services/rvc/onnx/ttsSource';
import {rnOrtAdapter} from '../services/gsv/onnx/rnAdapter';
import {parseWav} from '../services/gptsovits/wav';
import {base64ToBytes} from '../services/audio/wavPlayback';
import {startRecording, stopRecording} from '../services/audio/audioRecorder';
import {pickAudioFile} from '../services/audio/filePicker';
import {playPcmBase64, stopPcmPlayback} from '../services/tts/cloudPlayer';
import {ttsStore} from './TTSStore';
import {floatPcmToInt16, encodeWav16} from '../services/gsv/onnx/wavOut';
import {
  peekVoiceResultTemp,
  saveVoiceResultTemp,
  readVoiceResultWav,
  pcmBytesToFloat32,
  downloadVoiceResultToPublic,
} from '../services/audio/voiceResultCache';
import {notifyVoiceError} from '../utils/voiceErrorNotify';
import {RVC_MIRROR_CONFIGURED} from '../config/urls';
import {registerAutoRelease} from '../services/lifecycle/autoRelease';
import type {RvcDownloadOpts} from '../services/rvc/onnx/rvcFiles';

const bytesToBase64 = (bytes: Uint8Array): string => {
  // Hermes 无 Buffer/btoa：分块手写 base64（与 cloudPlayer 同实现思路）
  const chars =
    'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
  let out = '';
  for (let i = 0; i < bytes.length; i += 3) {
    const b0 = bytes[i];
    const b1 = i + 1 < bytes.length ? bytes[i + 1] : 0;
    const b2 = i + 2 < bytes.length ? bytes[i + 2] : 0;
    out += chars[b0 >> 2];
    out += chars[((b0 & 3) << 4) | (b1 >> 4)];
    out += i + 1 < bytes.length ? chars[((b1 & 15) << 2) | (b2 >> 6)] : '=';
    out += i + 2 < bytes.length ? chars[b2 & 63] : '=';
  }
  return out;
};

/** 默认音色 id（对应镜像 voices/<id>_net_g.onnx） */
const DEFAULT_VOICE_ID = 'f0g40k';

export class RvcStore {
  shared: {
    contentvecFp32: RvcFileInfo;
    contentvecFp16: RvcFileInfo;
    fcpe: RvcFileInfo;
  } | null = null;
  voices: RvcVoiceStatus[] = [];
  deviceRamBytes = 0;
  freeDiskBytes = 0;

  importing = false;
  importMsg = '';
  importError: string | null = null;

  benchmarkRunning = false;
  benchmarkResult: RvcBenchmarkResult | null = null;

  playingResult = false;
  previewError: string | null = null;

  // ── 本地真变声（源音频 → 端侧 RVC → 结果）──
  localSourcePath: string | null = null;
  localSourceName: string | null = null;
  /** 下载端侧变声结果到 Download 目录（2026-11-22 全语音功能接入） */
  downloadingLocalResult = false;
  localRecording = false;
  selectedVoiceId: string | null = null;
  convertingLocal = false;
  localError: string | null = null;
  localHint: string | null = null;
  localResult: Float32Array | null = null;
  localResultRate = 0;
  playingLocal = false;

  // ── 手机端下载（共享模型 / 音色包）──
  downloading = false;
  downloadLabel = '';
  downloadRatio = 0;
  cancelRequested = false;
  private dlJobId: number | null = null;

  // 管线缓存（不参与 MobX 观察）：同一音色重复变声不重复读 500MB 权重
  pipeline: RvcPipeline | null = null;
  pipelineVoiceId: string | null = null;

  constructor() {
    makeAutoObservable(this, {pipeline: false, pipelineVoiceId: false});
    // 参与全局「自动卸载/加载」：后台释放管线（重新使用时按需惰性加载）
    registerAutoRelease({
      key: 'rvc',
      isActive: () => this.pipeline != null && !this.convertingLocal,
      release: () => this.releasePipeline(),
    });
  }

  async init(): Promise<void> {
    await ensureRvcDirs();
    await this.refresh();
  }

  async refresh(): Promise<void> {
    const [contentvecFp32, contentvecFp16, fcpe, voiceIds, ram, disk] =
      await Promise.all([
        statSharedModel(CONTENTVEC_FP32_FILE),
        statSharedModel(CONTENTVEC_FP16_FILE),
        statSharedModel(FCPE_FILE),
        listVoices(),
        DeviceInfo.getTotalMemory(),
        DeviceInfo.getFreeDiskStorage('important'),
      ]);
    const voices = await Promise.all(voiceIds.map(id => statVoice(id)));
    runInAction(() => {
      this.shared = {contentvecFp32, contentvecFp16, fcpe};
      this.voices = voices;
      this.deviceRamBytes = ram;
      this.freeDiskBytes = disk;
    });
  }

  get modelsReady(): boolean {
    if (!this.shared) {
      return false;
    }
    // contentvec 统一 fp32（fp16 实测在图优化阶段卡死/断裂，已废弃）
    return this.shared.contentvecFp32.exists && this.shared.fcpe.exists;
  }

  /** 可用音色（netG + meta 都在）。 */
  get readyVoices(): RvcVoiceStatus[] {
    return this.voices.filter(v => v.netGExists && v.meta);
  }

  get localReady(): boolean {
    return this.modelsReady && this.readyVoices.length > 0;
  }

  get localCanConvert(): boolean {
    return this.localReady && !!this.localSourcePath && !this.convertingLocal;
  }

  /** 是否配置了音色镜像（决定「下载默认音色」按钮是否可用） */
  get mirrorConfigured(): boolean {
    return RVC_MIRROR_CONFIGURED;
  }

  /** 默认音色（f0g40k）是否已完整落盘：已就绪就不再允许二次下载 */
  get defaultVoiceReady(): boolean {
    return this.voices.some(
      v => v.voiceId === DEFAULT_VOICE_ID && v.netGExists && !!v.meta,
    );
  }

  private async runDownload(
    task: (opts: RvcDownloadOpts) => Promise<void>,
  ): Promise<void> {
    if (this.downloading) {
      return;
    }
    runInAction(() => {
      this.downloading = true;
      this.downloadLabel = '准备中…';
      this.downloadRatio = 0;
      this.cancelRequested = false;
      this.importError = null;
      this.importMsg = '';
    });
    try {
      await task({
        onProgress: (label, ratio) =>
          runInAction(() => {
            this.downloadLabel = label;
            this.downloadRatio = ratio;
          }),
        registerJob: id => {
          this.dlJobId = id;
        },
        isCancelled: () => this.cancelRequested,
      });
      runInAction(() => {
        this.importMsg = '下载完成';
      });
      await this.refresh();
    } catch (e) {
      runInAction(() => {
        this.importError = e instanceof Error ? e.message : String(e);
      });
    } finally {
      runInAction(() => {
        this.downloading = false;
        this.dlJobId = null;
        this.cancelRequested = false;
      });
    }
  }

  /** 手机直接下载共享模型（contentvec fp32 + fcpe，约 425MB）。 */
  async downloadShared(): Promise<void> {
    // 已就绪：不重复下载（425MB，重复拉一遍纯浪费）
    if (this.modelsReady) {
      runInAction(() => {
        this.importMsg = '共享模型已就绪，无需重复下载';
      });
      return;
    }
    await this.runDownload(opts => downloadSharedModels(opts));
  }

  /** 从镜像下载一个音色包（需配置 RVC_MIRROR_URL）。 */
  async downloadVoice(voiceId = DEFAULT_VOICE_ID): Promise<void> {
    const st = this.voices.find(v => v.voiceId === voiceId);
    if (st && st.netGExists && st.meta) {
      runInAction(() => {
        this.importMsg = `音色「${voiceId}」已下载，无需重复下载`;
      });
      return;
    }
    await this.runDownload(opts => downloadVoicePackage(voiceId, opts));
  }

  cancelDownload(): void {
    runInAction(() => {
      this.cancelRequested = true;
    });
    if (this.dlJobId != null) {
      RNFS.stopDownload(this.dlJobId);
    }
  }

  /** 机型验证所需的全部文件是否就绪（共享模型 + 至少一个音色）。 */
  get benchmarkReady(): boolean {
    return this.modelsReady && this.voices.some(v => v.netGExists);
  }

  get importHint(): string {
    return `把模型放进 Download（或 Download/OnDeviceKit/）后点导入：contentvec_nomask.onnx（fp32）/ fcpe.onnx / <音色名>_net_g.onnx / <音色名>_meta.json`;
  }

  private contentvecPath(): string {
    return `${rvcModelsDir()}/${CONTENTVEC_FP32_FILE}`;
  }

  async importFromDownloads(): Promise<void> {
    this.importing = true;
    this.importError = null;
    this.importMsg = '';
    try {
      const imported = await importSharedFromDownloads(m => {
        runInAction(() => {
          this.importMsg = m;
        });
      });
      // 既有目录 + Download 里新出现的 <音色>_net_g.onnx 一起导入
      const ids = new Set<string>(await listVoices());
      for (const id of await scanDownloadVoiceIds()) {
        ids.add(id);
      }
      for (const id of ids) {
        try {
          await importVoiceFromDownloads(id, m => {
            runInAction(() => {
              this.importMsg = m;
            });
          });
        } catch {
          // Download 里没有该音色的完整文件：忽略
        }
      }
      runInAction(() => {
        this.importMsg =
          imported.length > 0
            ? `导入完成：${imported.join('、')}`
            : 'Download 里没有可导入的模型文件';
      });
      await this.refresh();
    } catch (e) {
      runInAction(() => {
        this.importError = e instanceof Error ? e.message : String(e);
      });
    } finally {
      runInAction(() => {
        this.importing = false;
      });
    }
  }

  async importVoice(id: string): Promise<void> {
    this.importing = true;
    this.importError = null;
    try {
      await importVoiceFromDownloads(id, m => {
        runInAction(() => {
          this.importMsg = m;
        });
      });
      await this.refresh();
    } catch (e) {
      runInAction(() => {
        this.importError = e instanceof Error ? e.message : String(e);
      });
    } finally {
      runInAction(() => {
        this.importing = false;
      });
    }
  }

  async removeVoice(id: string): Promise<void> {
    await deleteVoiceFiles(id);
    await this.refresh();
  }

  /** 删除共享模型（contentvec + fcpe），让用户能腾出 ~425MB。 */
  async removeShared(): Promise<void> {
    await deleteSharedModelFiles();
    await this.refresh();
  }

  /**
   * 跑「机型验证」基准：加载 → 转换 → 释放，结果（含音频）存
   * benchmarkResult，UI 展示数字并可直接试听。
   */
  async runBenchmark(): Promise<void> {
    if (this.benchmarkRunning) {
      return;
    }
    const voice = this.voices.find(v => v.netGExists);
    if (!voice?.meta || !this.modelsReady) {
      return;
    }
    runInAction(() => {
      this.benchmarkRunning = true;
      this.benchmarkResult = null;
    });
    try {
      const result = await runRvcBenchmark(
        {
          contentvec: this.contentvecPath(),
          f0: `${rvcModelsDir()}/${FCPE_FILE}`,
          netG: rvcVoiceNetGPath(voice.voiceId),
        },
        {
          chunkFrames: voice.meta.chunkFrames,
          hop: voice.meta.hop,
          tgtSr: voice.meta.tgtSr,
          chunkSec: voice.meta.chunkSec,
        },
        voice.meta.chunkSec,
      );
      runInAction(() => {
        this.benchmarkResult = result;
      });
    } catch (e) {
      // 失败要可见:此前只 finally 无 catch,失败静默+unhandled rejection
      // (2026-11-05 审查 P1)。复用 importError 通道,页面已有展示位。
      runInAction(() => {
        this.importError = `机型验证失败：${e instanceof Error ? e.message : String(e)}`;
      });
    } finally {
      runInAction(() => {
        this.benchmarkRunning = false;
      });
    }
  }

  /** 试听最近一次机型验证的转换结果。 */
  async togglePreviewResult(): Promise<void> {
    if (this.playingResult) {
      stopPcmPlayback();
      runInAction(() => {
        this.playingResult = false;
      });
      return;
    }
    const r = this.benchmarkResult;
    if (!r?.audio || !r.sampleRate) {
      return;
    }
    runInAction(() => {
      this.playingResult = true;
      this.previewError = null;
    });
    try {
      const pcm16 = floatPcmToInt16(r.audio);

      console.log(`[RVC] preview: pcm16=${pcm16.length} sr=${r.sampleRate}`);
      await playPcmBase64(
        bytesToBase64(
          new Uint8Array(pcm16.buffer, pcm16.byteOffset, pcm16.byteLength),
        ),
        r.sampleRate,
        1,
      );

      console.log('[RVC] preview: playback finished');
    } catch (e) {
      console.warn('[RVC] preview playback FAILED:', e);
      runInAction(() => {
        this.previewError = `播放失败：${e instanceof Error ? e.message : String(e)}`;
      });
    } finally {
      runInAction(() => {
        this.playingResult = false;
      });
    }
  }

  // ────────── 本地真变声 ──────────

  setLocalSource(path: string, name: string) {
    runInAction(() => {
      this.localSourcePath = path;
      this.localSourceName = name;
      this.localResult = null;
      this.localError = null;
      this.localHint = '源音频已就绪，点「本地变声」开始';
    });
  }

  async beginRecord(): Promise<void> {
    if (this.localRecording) {
      return;
    }
    try {
      await startRecording(16000);
      runInAction(() => {
        this.localRecording = true;
        this.localSourceName = '正在录音…';
      });
    } catch (e) {
      runInAction(() => {
        this.localError = e instanceof Error ? e.message : '录音启动失败';
      });
    }
  }

  async endRecord(): Promise<void> {
    if (!this.localRecording) {
      return;
    }
    try {
      const p = await stopRecording();
      runInAction(() => {
        this.localRecording = false;
        if (p) {
          this.localSourcePath = p;
          this.localSourceName = '手机录音';
          this.localHint = '录音已就绪，点「本地变声」开始';
        }
      });
    } catch (e) {
      runInAction(() => {
        this.localRecording = false;
        this.localError = e instanceof Error ? e.message : '录音失败';
      });
    }
  }

  async pickLocalSource(): Promise<void> {
    const f = await pickAudioFile();
    if (f) {
      this.setLocalSource(f.path, f.name);
    }
  }

  clearLocalSource() {
    runInAction(() => {
      this.localSourcePath = null;
      this.localSourceName = null;
      this.localResult = null;
      this.localHint = null;
    });
  }

  setSelectedVoiceId(id: string) {
    runInAction(() => {
      this.selectedVoiceId = id;
    });
  }

  /** 当前本地变声用的音色（选中的，否则第一个可用的）。 */
  private pickVoice(): RvcVoiceStatus | null {
    const ready = this.readyVoices;
    if (this.selectedVoiceId) {
      const sel = ready.find(v => v.voiceId === this.selectedVoiceId);
      if (sel) {
        return sel;
      }
    }
    return ready[0] ?? null;
  }

  /** 按音色懒加载管线并缓存（同一音色重复变声不重复读 500MB 权重）。 */
  private async ensurePipeline(voice: RvcVoiceStatus): Promise<RvcPipeline> {
    if (this.pipeline && this.pipelineVoiceId === voice.voiceId) {
      return this.pipeline;
    }
    await this.releasePipeline();
    const meta = voice.meta!;
    const paths: RvcPipelinePaths = {
      contentvec: this.contentvecPath(),
      f0: `${rvcModelsDir()}/${FCPE_FILE}`,
      netG: rvcVoiceNetGPath(voice.voiceId),
    };
    const p = await RvcPipeline.create(rnOrtAdapter, paths, {
      chunkFrames: meta.chunkFrames,
      hop: meta.hop,
      tgtSr: meta.tgtSr,
    });
    this.pipeline = p;
    this.pipelineVoiceId = voice.voiceId;
    return p;
  }

  async releasePipeline(): Promise<void> {
    const p = this.pipeline;
    this.pipeline = null;
    this.pipelineVoiceId = null;
    if (p) {
      await p.release();
    }
  }

  /** 读 WAV 文件 → 单声道 16k Float32（只支持 16bit PCM）。 */
  private async loadWav16k(path: string): Promise<Float32Array> {
    const b64 = await RNFS.readFile(path, 'base64');
    const bytes = base64ToBytes(b64);
    const info = parseWav(bytes);
    if (info.bitsPerSample !== 16) {
      throw new Error(
        `只支持 16bit WAV（当前 ${info.bitsPerSample}bit），请先转成 16bit WAV`,
      );
    }
    const ch = info.channels || 1;
    const frames = Math.floor(info.dataLength / (2 * ch));
    const view = new DataView(
      bytes.buffer,
      bytes.byteOffset + info.dataOffset,
      info.dataLength,
    );
    const mono = new Float32Array(frames);
    for (let i = 0; i < frames; i++) {
      let s = 0;
      for (let c = 0; c < ch; c++) {
        s += view.getInt16((i * ch + c) * 2, true);
      }
      mono[i] = s / ch / 32768;
    }
    return resampleLinear(mono, info.sampleRate, 16000);
  }

  /** 本地真变声：源音频 → 端侧 RVC → 结果音频（存 localResult）。 */
  async convertLocal(): Promise<void> {
    if (this.convertingLocal) {
      return;
    }
    if (!this.localSourcePath) {
      runInAction(() => {
        this.localError = '先录一段或选一个源音频';
      });
      notifyVoiceError('变声失败', '先录一段或选一个源音频');
      return;
    }
    if (!this.modelsReady) {
      runInAction(() => {
        this.localError = '共享模型（contentvec/fcpe）未就绪，先去上面导入';
      });
      notifyVoiceError(
        '变声失败',
        '共享模型（contentvec/fcpe）未就绪，先去上面导入',
      );
      return;
    }
    const voice = this.pickVoice();
    if (!voice) {
      runInAction(() => {
        this.localError =
          '还没有可用音色（需要 <音色>_net_g.onnx + meta.json）';
      });
      notifyVoiceError(
        '变声失败',
        '还没有可用音色（需要 <音色>_net_g.onnx + meta.json）',
      );
      return;
    }
    // 2026-11-22 全语音功能接入：同一段源音频 + 同一音色 → 直接复用上一次
    // 的变声结果（不重跑端侧管线，省掉模型加载与推理的时间）
    const cacheKey = `rvc-local|${this.localSourcePath}|${voice.voiceId}`;
    const cachedPath = peekVoiceResultTemp('rvc-local', cacheKey);
    if (cachedPath) {
      try {
        const {bytes, sampleRate} = await readVoiceResultWav(cachedPath);
        const pcm = pcmBytesToFloat32(bytes);
        runInAction(() => {
          this.localResult = pcm;
          this.localResultRate = sampleRate;
          this.localHint = '相同音频与音色，直接复用上一次的变声结果';
          this.localError = null;
        });
        return;
      } catch {
        // 缓存读取失败 → 当未命中，走正常端侧变声
      }
    }
    runInAction(() => {
      this.convertingLocal = true;
      noteIdleSlotActivity('rvc');
      this.localError = null;
      this.localHint = '正在变声…首次要加载模型，可能十几秒';
      this.localResult = null;
    });
    try {
      const wav16k = await this.loadWav16k(this.localSourcePath);
      if (wav16k.length < 1600) {
        throw new Error('源音频太短（至少 0.1 秒）');
      }
      const pipeline = await this.ensurePipeline(voice);
      const r = await pipeline.convert(wav16k);
      runInAction(() => {
        this.localResult = r.audio;
        this.localResultRate = r.sampleRate;
        this.localHint = `变声完成（→ ${voice.voiceId}），点「播放结果」试听`;
      });
      // 2026-11-22 全语音功能接入：结果 WAV 落一份到统一缓存槽
      // （同输入复用 + 下载按钮数据源；换下一条源/音色自动替换）
      const cacheWav = encodeWav16(floatPcmToInt16(r.audio), r.sampleRate);
      await saveVoiceResultTemp('rvc-local', cacheKey, cacheWav).catch(
        () => {},
      );
      // 诊断：结果落盘到外部存储（adb 可拉），供 PC 频谱分析定位听感问题
      try {
        const dir = `${RNFS.ExternalDirectoryPath}/rvc`;
        await RNFS.mkdir(dir).catch(() => {});
        await RNFS.writeFile(
          `${dir}/last_convert.wav`,
          bytesToBase64(cacheWav),
          'base64',
        );
      } catch {
        // 落盘失败不影响变声本身
      }
    } catch (e) {
      runInAction(() => {
        this.localError = e instanceof Error ? e.message : String(e);
      });
      notifyVoiceError('变声失败', e instanceof Error ? e.message : String(e));
    } finally {
      runInAction(() => {
        this.convertingLocal = false;
        scheduleIdleRelease('rvc');
      });
    }
  }

  /**
   * 把上一次端侧变声结果复制到公共 Download 目录（文件管理刷新可见）。
   * 手动下载的副本不在缓存槽里，永不被自动清理。
   */
  async downloadLocalResult(): Promise<void> {
    if (this.downloadingLocalResult) {
      return;
    }
    runInAction(() => {
      this.downloadingLocalResult = true;
      this.localError = null;
    });
    try {
      const dest = await downloadVoiceResultToPublic(
        'rvc-local',
        'OnDeviceKit-变声',
      );
      runInAction(() => {
        this.localHint = dest
          ? `已下载到 Download 目录：${dest.split('/').pop()}`
          : '没有可下载的结果，先完成一次变声';
      });
      if (!dest) {
        notifyVoiceError('下载失败', '没有可下载的结果，先完成一次变声');
      }
    } catch (e) {
      runInAction(() => {
        this.localError = e instanceof Error ? e.message : String(e);
      });
      notifyVoiceError('下载失败', e instanceof Error ? e.message : String(e));
    } finally {
      runInAction(() => {
        this.downloadingLocalResult = false;
      });
    }
  }

  /**
   * 下载上一次「自定义音色生成」结果到公共 Download 目录（生成语音页按钮）。
   * 与 downloadLocalResult 同一套槽位机制，feature 不同（rvc-custom）。
   */
  async downloadCustomResult(): Promise<void> {
    if (this.downloadingLocalResult) {
      return;
    }
    runInAction(() => {
      this.downloadingLocalResult = true;
      this.localError = null;
    });
    try {
      const dest = await downloadVoiceResultToPublic(
        'rvc-custom',
        'OnDeviceKit-音色语音',
      );
      runInAction(() => {
        this.localHint = dest
          ? `已下载到 Download 目录：${dest.split('/').pop()}`
          : '没有可下载的结果，先生成一次';
      });
      if (!dest) {
        notifyVoiceError('下载失败', '没有可下载的结果，先生成一次');
      }
    } catch (e) {
      runInAction(() => {
        this.localError = e instanceof Error ? e.message : String(e);
      });
      notifyVoiceError('下载失败', e instanceof Error ? e.message : String(e));
    } finally {
      runInAction(() => {
        this.downloadingLocalResult = false;
      });
    }
  }

  /**
   * 自定义音色生成（生成语音页 · 本地模式）：
   * 文字 → 神经 TTS 中间语音（16k）→ RVC 换成导入音色 → localResult。
   * 基础音源 = ttsStore.currentVoice（必须是本机神经引擎音色）。
   */
  async generateWithCustomVoice(
    text: string,
    speed: number = 1.0,
  ): Promise<void> {
    if (this.convertingLocal) {
      return;
    }
    if (!text.trim()) {
      runInAction(() => {
        this.localError = '先输入要生成的文字';
      });
      notifyVoiceError('语音生成失败', '先输入要生成的文字');
      return;
    }
    if (!this.modelsReady) {
      runInAction(() => {
        this.localError =
          '共享模型未导入：点上方「从 Download 导入」把 contentvec_nomask.onnx 和 fcpe.onnx 导进来';
      });
      notifyVoiceError(
        '语音生成失败',
        '共享模型未导入：点上方「从 Download 导入」把 contentvec_nomask.onnx 和 fcpe.onnx 导进来',
      );
      return;
    }
    const voice = this.pickVoice();
    if (!voice) {
      runInAction(() => {
        this.localError =
          '还没有可用音色（需要 <音色>_net_g.onnx + meta.json）：把音色包放进 Download 后点「从 Download 导入」';
      });
      notifyVoiceError(
        '语音生成失败',
        '还没有可用音色（需要 <音色>_net_g.onnx + meta.json）：把音色包放进 Download 后点「从 Download 导入」',
      );
      return;
    }
    const baseVoice = ttsStore.currentVoice;
    if (!baseVoice || !isCustomVoiceBaseEngine(baseVoice.engine)) {
      runInAction(() => {
        this.localError =
          '自定义音色生成需要本机神经引擎音色（Kokoro / Supertonic），先在「音色」里换一个';
      });
      notifyVoiceError(
        '语音生成失败',
        '自定义音色生成需要本机神经引擎音色（Kokoro / Supertonic），先在「音色」里换一个',
      );
      return;
    }
    // 2026-11-22 全语音功能接入：同文字+同基础音色+同目标音色+同语速 →
    // 直接复用上一次的生成结果（跳过中间语音合成与 RVC 推理）
    const customKey = `rvc-custom|${text.trim()}|${baseVoice.engine}|${baseVoice.id}|${speed}|${voice.voiceId}`;
    const customCached = peekVoiceResultTemp('rvc-custom', customKey);
    if (customCached) {
      try {
        const {bytes, sampleRate} = await readVoiceResultWav(customCached);
        const pcm = pcmBytesToFloat32(bytes);
        runInAction(() => {
          this.localResult = pcm;
          this.localResultRate = sampleRate;
          this.localHint = '相同文字与音色，直接复用上一次的生成结果';
          this.localError = null;
        });
        return;
      } catch {
        // 缓存读取失败 → 当未命中
      }
    }
    runInAction(() => {
      this.convertingLocal = true;
      noteIdleSlotActivity('rvc');
      this.localError = null;
      this.localHint = `正在用「${voice.voiceId}」生成语音…首次要加载模型，可能十几秒`;
      this.localResult = null;
    });
    try {
      const wav16k = await synthesizeTextTo16k(text, baseVoice, {speed});
      const pipeline = await this.ensurePipeline(voice);
      const r = await pipeline.convert(wav16k);
      runInAction(() => {
        this.localResult = r.audio;
        this.localResultRate = r.sampleRate;
        this.localHint = `生成完成（→ ${voice.voiceId}），点「播放结果」试听`;
      });
      // 2026-11-22 全语音功能接入：生成结果落统一缓存槽（同输入复用 +
      // 下载按钮数据源；换下一条文字/音色自动替换）
      const customWav = encodeWav16(floatPcmToInt16(r.audio), r.sampleRate);
      await saveVoiceResultTemp('rvc-custom', customKey, customWav).catch(
        () => {},
      );
      // 诊断：结果落盘到外部存储（adb 可拉），供 PC 频谱分析
      try {
        const dir = `${RNFS.ExternalDirectoryPath}/rvc`;
        await RNFS.mkdir(dir).catch(() => {});
        await RNFS.writeFile(
          `${dir}/last_generate.wav`,
          bytesToBase64(customWav),
          'base64',
        );
      } catch {
        // 落盘失败不影响生成本身
      }
    } catch (e) {
      runInAction(() => {
        this.localError = e instanceof Error ? e.message : String(e);
      });
      notifyVoiceError(
        '语音生成失败',
        e instanceof Error ? e.message : String(e),
      );
    } finally {
      runInAction(() => {
        this.convertingLocal = false;
        scheduleIdleRelease('rvc');
      });
    }
  }

  /** 试听本地变声结果。 */
  async togglePlayLocal(): Promise<void> {
    if (this.playingLocal) {
      stopPcmPlayback();
      runInAction(() => {
        this.playingLocal = false;
      });
      return;
    }
    const r = this.localResult;
    if (!r || !this.localResultRate) {
      return;
    }
    runInAction(() => {
      this.playingLocal = true;
    });
    try {
      const pcm16 = floatPcmToInt16(r);
      await playPcmBase64(
        bytesToBase64(
          new Uint8Array(pcm16.buffer, pcm16.byteOffset, pcm16.byteLength),
        ),
        this.localResultRate,
        1,
      );
    } catch (e) {
      runInAction(() => {
        this.localError = e instanceof Error ? e.message : String(e);
      });
      notifyVoiceError('播放失败', e instanceof Error ? e.message : String(e));
    } finally {
      runInAction(() => {
        this.playingLocal = false;
      });
    }
  }
}

export const rvcStore = new RvcStore();

/**
 * 把「释放 RVC 管线」注册给统一闲置调度器。
 * 变声/生成中途不释放（会打断正在跑的三 session 推理），只释放空闲态。
 */
registerIdleReleaser('rvc', async () => {
  if (rvcStore.convertingLocal || rvcStore.playingLocal) {
    return false;
  }
  if (!rvcStore.pipeline) {
    return false;
  }
  await rvcStore.releasePipeline();
  return true;
});
