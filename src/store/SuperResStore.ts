import {makeAutoObservable} from 'mobx';
import {SR_MODELS, type SRModel} from '../services/superRes/models';
import {
  isSRModelDownloaded,
  deleteSRModel,
  preloadModel,
} from '../services/superRes/superResService';

export type SRState = 'idle' | 'downloading' | 'ready' | 'error';

/**
 * 图像增强（超分）模型全局状态。
 *
 * 之前 superResService 只提供「按需下载」的 ensureModel，没有任何全局状态，
 * 导致首页「类型分布」只能数目录里的 10 个（永远是 10），「下载管理」页也
 * 完全没有超分模型的入口。这个 store 把每个模型的
 * idle / downloading / ready / error 与下载进度（0..1）做成可观察的，
 * 首页数量与下载管理页都能实时反映「真正已下到本机的模型」。
 */
class SuperResStore {
  /** 每个模型的当前状态 */
  states: Record<string, SRState> = {};
  /** 每个模型的下载进度（0..1） */
  progress: Record<string, number> = {};
  /** 失败时的错误信息 */
  errorMsg: Record<string, string> = {};

  constructor() {
    for (const m of SR_MODELS) {
      this.states[m.id] = 'idle';
      this.progress[m.id] = 0;
      this.errorMsg[m.id] = '';
    }
    makeAutoObservable(this, {}, {autoBind: true});
  }

  /** 启动时扫描本机 superres 目录，把已下载且完整的标为 ready。 */
  async init(): Promise<void> {
    await Promise.all(
      SR_MODELS.map(async m => {
        try {
          const ok = await isSRModelDownloaded(m);
          this.states[m.id] = ok ? 'ready' : 'idle';
        } catch {
          this.states[m.id] = 'idle';
        }
      }),
    );
  }

  /** 触发下载（若已在下载中则忽略）。进度实时写入 progress。 */
  async ensure(id: string): Promise<void> {
    const m = SR_MODELS.find(x => x.id === id);
    if (!m) {
      return;
    }
    if (this.states[id] === 'downloading') {
      return;
    }
    this.states[id] = 'downloading';
    this.progress[id] = 0;
    this.errorMsg[id] = '';
    try {
      // 走 preloadModel：与推理路径共用同一把按文件路径的锁，
      // 避免两个 id 共用一个 .onnx 时并发下载互相截断。
      await preloadModel(m, (f: number) => {
        this.progress[id] = f;
      });
      this.states[id] = 'ready';
      this.progress[id] = 1;
    } catch (e) {
      this.states[id] = 'error';
      this.errorMsg[id] = e instanceof Error ? e.message : String(e);
    }
  }

  /** 删除本地文件（下载中或已下载都算），回到 idle。 */
  async remove(id: string): Promise<void> {
    const m = SR_MODELS.find(x => x.id === id);
    if (!m) {
      return;
    }
    try {
      await deleteSRModel(m);
    } catch {
      // 删除失败也当作已移除，避免卡在错误态
    }
    this.states[id] = 'idle';
    this.progress[id] = 0;
    this.errorMsg[id] = '';
  }

  /** 已下载（ready）的模型数量 —— 首页「类型分布」与「可用模型」用。 */
  get downloadedCount(): number {
    return SR_MODELS.filter(m => this.states[m.id] === 'ready').length;
  }

  /** 已下载模型占用的总字节数。 */
  get downloadedSize(): number {
    return SR_MODELS.filter(m => this.states[m.id] === 'ready').reduce(
      (sum, m) => sum + (m.size || 0),
      0,
    );
  }

  stateOf(id: string): SRState {
    return this.states[id] ?? 'idle';
  }

  progressOf(id: string): number {
    return this.progress[id] ?? 0;
  }

  private model(id: string): SRModel | undefined {
    return SR_MODELS.find(x => x.id === id);
  }

  sizeOf(id: string): number {
    return this.model(id)?.size || 0;
  }

  labelOf(id: string): string {
    return this.model(id)?.label || id;
  }
}

export const superResStore = new SuperResStore();
