import {makeAutoObservable, runInAction} from 'mobx';
import {makePersistable} from 'mobx-persist-store';
import AsyncStorage from '@react-native-async-storage/async-storage';

import {startRecording, stopRecording} from '../services/audio/audioRecorder';
import {pickAudioFile} from '../services/audio/filePicker';
import {playWavFile} from '../services/audio/wavPlayback';
import {rvcConvert, rvcCheckHealth} from '../services/rvc/rvc';
import {stopPcmPlayback} from '../services/tts/cloudPlayer';
import {
  peekVoiceResultTemp,
  registerVoiceResultFile,
  downloadVoiceResultToPublic,
} from '../services/audio/voiceResultCache';
import {notifyVoiceError} from '../utils/voiceErrorNotify';

/**
 * 音色转换（RVC 变声）状态。
 *
 * 流程：录一段 / 选一个音频 → 连 RVC 变声服务端 → 换成目标音色 → 播放结果。
 * 服务端接口契约见 services/rvc/rvc.ts；配套脚本 `F:\OnDevice Kit\rvc_server.py`。
 */
export class VoiceChangeStore {
  // ── RVC 服务端配置（持久化） ──
  rvcBaseUrl = '';
  modelName = '';
  f0UpKey = 0;
  indexRate = 0.75;
  rmsMixRate = 0.25;
  indexPath = '';

  // ── 源音频（运行态，不持久化） ──
  sourcePath: string | null = null;
  sourceName: string | null = null;

  // ── 运行态 ──
  isRecording = false;
  isConverting = false;
  isPlaying = false;
  error: string | null = null;
  hint: string | null = null;
  resultPath: string | null = null;

  // ── 服务连通性 / 上传进度 ──
  serviceChecking = false;
  serviceOk: boolean | null = null;
  serviceLatency = 0;
  serviceDetail = '';
  uploadPct: number | null = null;
  // 下载变声结果到公共 Download 目录（2026-11-22 全语音功能接入）
  downloadingResult = false;

  constructor() {
    makeAutoObservable(this);
    makePersistable(this, {
      name: 'VoiceChangeStore',
      properties: [
        'rvcBaseUrl',
        'modelName',
        'f0UpKey',
        'indexRate',
        'rmsMixRate',
        'indexPath',
      ],
      storage: AsyncStorage,
    });
  }

  // ── setters ──
  setRvcBaseUrl(v: string) {
    this.rvcBaseUrl = v.trim();
  }
  setModelName(v: string) {
    this.modelName = v.trim();
  }
  setF0UpKey(v: number) {
    this.f0UpKey = Number.isFinite(v) ? Math.round(v) : 0;
  }
  setIndexRate(v: number) {
    this.indexRate = Math.max(0, Math.min(1, Number(v) || 0));
  }
  setRmsMixRate(v: number) {
    this.rmsMixRate = Math.max(0, Math.min(1, Number(v) || 0));
  }
  setIndexPath(v: string) {
    this.indexPath = v.trim();
  }

  get hasSource(): boolean {
    return this.sourcePath != null && this.sourcePath.length > 0;
  }

  /** 探测 RVC 变声服务是否可达。 */
  async checkService(): Promise<void> {
    if (this.serviceChecking) {
      return;
    }
    runInAction(() => {
      this.serviceChecking = true;
      this.serviceOk = null;
      this.serviceDetail = '';
    });
    try {
      const r = await rvcCheckHealth(this.rvcBaseUrl);
      runInAction(() => {
        this.serviceOk = r.ok;
        this.serviceLatency = r.latencyMs;
        this.serviceDetail = r.detail;
      });
    } catch (e: any) {
      runInAction(() => {
        this.serviceOk = false;
        this.serviceDetail = e?.message ?? String(e);
      });
    } finally {
      runInAction(() => {
        this.serviceChecking = false;
      });
    }
  }

  // ── 录音 ──
  async beginRecording(): Promise<void> {
    if (this.isRecording) {
      return;
    }
    runInAction(() => {
      this.error = null;
      this.hint = null;
    });
    try {
      const path = await startRecording(16000);
      runInAction(() => {
        this.isRecording = true;
        this.sourcePath = path;
        this.sourceName = '正在录音…';
      });
    } catch (e: any) {
      runInAction(() => {
        this.error = e?.message ?? '录音启动失败';
      });
    }
  }

  async endRecording(): Promise<void> {
    if (!this.isRecording) {
      return;
    }
    const path = await stopRecording();
    runInAction(() => {
      this.isRecording = false;
      if (path) {
        this.sourcePath = path;
        this.sourceName = '手机录音';
      }
      this.hint = path ? '录音已就绪，可预览或直接变声' : '录音未完成';
    });
  }

  // ── 选文件 ──
  async chooseSourceFile(): Promise<void> {
    runInAction(() => {
      this.error = null;
      this.hint = null;
    });
    const f = await pickAudioFile();
    if (f) {
      runInAction(() => {
        this.sourcePath = f.path;
        this.sourceName = f.name;
        this.hint = '已导入音频，可预览或直接变声';
      });
    }
  }

  clearSource() {
    runInAction(() => {
      this.sourcePath = null;
      this.sourceName = null;
      this.resultPath = null;
      this.hint = null;
    });
  }

  // ── 预览源音频 ──
  async previewSource(): Promise<void> {
    if (!this.sourcePath) {
      return;
    }
    if (this.isPlaying) {
      await this.stopPlayback();
      return;
    }
    try {
      runInAction(() => {
        this.isPlaying = true;
        this.error = null;
      });
      await playWavFile(this.sourcePath);
    } catch (e: any) {
      runInAction(() => {
        this.error = e?.message ?? '预览失败（音频格式可能不支持，试试 WAV）';
      });
      notifyVoiceError(
        '源音频预览失败',
        e?.message ?? '预览失败（音频格式可能不支持，试试 WAV）',
      );
    } finally {
      runInAction(() => {
        this.isPlaying = false;
      });
    }
  }

  // ── RVC 变声 ──
  async convert(): Promise<void> {
    if (this.isConverting) {
      return;
    }
    // 录音还没停止就提交:sourcePath 在录音开始时就被占位,
    // 此时文件是残缺 WAV(头未回填),发出去变声必然失败或出杂音
    if (this.isRecording) {
      runInAction(() => {
        this.error = '正在录音，请先停止录音再变声';
      });
      notifyVoiceError('变声失败', '正在录音，请先停止录音再变声');
      return;
    }
    if (!this.sourcePath) {
      runInAction(() => {
        this.error = '先录一段或选一个源音频';
      });
      notifyVoiceError('变声失败', '先录一段或选一个源音频');
      return;
    }
    runInAction(() => {
      this.error = null;
      this.hint = null;
      this.isConverting = true;
      // 不清零：等 axios 真回调上传进度才显示；RN 端不回调就一直是 null
      this.uploadPct = null;
    });
    // 2026-11-22 全语音功能接入：同一段源音频 + 相同参数 → 直接复用上一次
    // 的变声结果（不再上传/不再让服务端重算）
    const cacheKey = `rvc-cloud|${this.rvcBaseUrl}|${this.sourcePath}|${this.modelName}|${this.f0UpKey}|${this.indexRate}|${this.rmsMixRate}|${this.indexPath}`;
    const cachedPath = peekVoiceResultTemp('rvc-cloud', cacheKey);
    if (cachedPath) {
      // 正在播（比如源音频预览）先停掉，否则 playResult 会走「停止」分支
      if (this.isPlaying) {
        await this.stopPlayback();
      }
      runInAction(() => {
        this.resultPath = cachedPath;
        this.isConverting = false;
        this.hint = '相同音频与参数，直接复用上一次的变声结果';
      });
      await this.playResult();
      return;
    }
    try {
      const outPath = await rvcConvert(
        this.rvcBaseUrl,
        this.sourcePath,
        {
          modelName: this.modelName,
          f0UpKey: this.f0UpKey,
          indexRate: this.indexRate,
          rmsMixRate: this.rmsMixRate,
          indexPath: this.indexPath,
        },
        pct => {
          runInAction(() => {
            this.uploadPct = pct;
          });
        },
      );
      // 结果落一份到统一缓存槽（下一次相同输入直接复用；换下一条源/参数
      // 时上一份自动删除；手动下载的副本在 Download 目录不受影响）
      let finalPath = outPath;
      try {
        finalPath = await registerVoiceResultFile(
          'rvc-cloud',
          cacheKey,
          outPath,
        );
      } catch {
        // 缓存登记失败不拦截主流程：结果仍在原 outPath 可播放
      }
      runInAction(() => {
        this.resultPath = finalPath;
        this.hint = '变声完成，点「播放结果」试听';
      });
    } catch (e: any) {
      runInAction(() => {
        this.error = e?.message ?? '变声失败';
      });
      notifyVoiceError('变声失败', e?.message ?? '变声失败');
    } finally {
      runInAction(() => {
        this.isConverting = false;
        this.uploadPct = null;
      });
    }
  }

  // ── 播放变声结果 ──
  async playResult(): Promise<void> {
    if (!this.resultPath) {
      return;
    }
    if (this.isPlaying) {
      await this.stopPlayback();
      return;
    }
    try {
      runInAction(() => {
        this.isPlaying = true;
        this.error = null;
      });
      await playWavFile(this.resultPath);
    } catch (e: any) {
      runInAction(() => {
        this.error = e?.message ?? '播放失败';
      });
      notifyVoiceError('播放失败', e?.message ?? '播放失败');
    } finally {
      runInAction(() => {
        this.isPlaying = false;
      });
    }
  }

  async stopPlayback(): Promise<void> {
    try {
      await stopPcmPlayback();
    } catch {
      // 忽略
    }
    runInAction(() => {
      this.isPlaying = false;
    });
  }

  /**
   * 把当前变声结果复制到公共 Download 目录（文件管理刷新即可见）。
   * 手动下载的副本不在缓存槽里，永不被自动清理。
   */
  async downloadResult(): Promise<void> {
    if (this.downloadingResult || !this.resultPath) {
      if (!this.resultPath && !this.downloadingResult) {
        runInAction(() => {
          this.hint = '没有可下载的结果，先完成一次变声';
        });
        notifyVoiceError('下载失败', '没有可下载的结果，先完成一次变声');
      }
      return;
    }
    runInAction(() => {
      this.downloadingResult = true;
      this.error = null;
    });
    try {
      const dest = await downloadVoiceResultToPublic(
        'rvc-cloud',
        'OnDeviceKit-变声',
      );
      runInAction(() => {
        this.hint = dest
          ? `已下载到 Download 目录：${dest.split('/').pop()}`
          : '没有可下载的结果，先完成一次变声';
      });
      if (!dest) {
        notifyVoiceError('下载失败', '没有可下载的结果，先完成一次变声');
      }
    } catch (e: any) {
      runInAction(() => {
        this.error = e?.message ?? '下载失败';
      });
      notifyVoiceError('下载失败', e?.message ?? '下载失败');
    } finally {
      runInAction(() => {
        this.downloadingResult = false;
      });
    }
  }
}

export const voiceChangeStore = new VoiceChangeStore();
