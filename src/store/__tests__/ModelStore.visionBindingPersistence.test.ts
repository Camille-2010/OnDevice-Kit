/**
 * 回归：普通对话模型手动绑定的 mmproj 不能因为「重启 / 重读 GGUF 头 /
 * 缓存被清理」而丢失。
 *
 * 历史 bug：fetchAndPersistGGUFMetadata 读到一个不含 vision 的
 * general.architecture（纯文本 LLM 外接 mmproj 是合法用法），就无条件把
 * defaultProjectionModel 清成 undefined；loadMissingGGUFMetadata 又在
 * !ggufMetadata 时提前 return true 绕过了「已绑定豁免」，于是每次启动
 * 后台重读一遍头，绑定就没了。
 */
jest.unmock('../../store');

import {loadLlamaModelInfo} from 'llama.rn';
import * as RNFS from '@dr.pogodin/react-native-fs';

import {Model, ModelOrigin, ModelType} from '../../utils/types';
import {createModel} from '../../../jest/fixtures/models';
import {modelStore} from '..';

jest.mock('../../services/downloads', () => ({
  DownloadCancelledError: class extends Error {},
  downloadManager: {
    isDownloading: jest.fn().mockReturnValue(false),
    startDownload: jest.fn(),
    cancelDownload: jest.fn(),
    setCallbacks: jest.fn(),
    syncWithActiveDownloads: jest.fn().mockResolvedValue(undefined),
  },
}));
jest.mock('../../services/deviceRules/rules', () => ({
  fetchRules: jest.fn().mockResolvedValue(null),
}));
jest.mock('../../services/deviceRules/signals', () => ({
  readDeviceSignals: jest
    .fn()
    .mockResolvedValue({ramBytes: 8 * 1e9, socModel: 'SM8850'}),
}));

const PLAIN_LLM_HEADER = {
  // 纯文本 LLM：architecture 不含 vl / vision
  'general.architecture': 'llama',
  'llama.block_count': 32,
  'llama.embedding_length': 4096,
  'llama.attention.head_count': 32,
  'llama.attention.head_count_kv': 8,
  'llama.vocab_size': 32000,
};

const makeBoundMain = (overrides: Partial<Model> = {}): Model =>
  createModel({
    id: 'llm-1',
    name: 'my-chat-model.gguf',
    filename: 'my-chat-model.gguf',
    origin: ModelOrigin.LOCAL,
    isLocal: true,
    isDownloaded: true,
    fullPath: '/path/to/documents/models/local/my-chat-model.gguf',
    supportsMultimodal: true,
    visionEnabled: true,
    defaultProjectionModel: 'proj-1',
    compatibleProjectionModels: ['proj-1'],
    ...overrides,
  }) as Model;

const makeProjection = (overrides: Partial<Model> = {}): Model =>
  createModel({
    id: 'proj-1',
    name: 'mmproj-model.gguf',
    filename: 'mmproj-model.gguf',
    origin: ModelOrigin.LOCAL,
    isLocal: true,
    isDownloaded: true,
    modelType: ModelType.PROJECTION,
    supportsMultimodal: true,
    ...overrides,
  }) as Model;

describe('视觉模型绑定在重启/重读元数据后保持', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    (RNFS as any).__resetMockState?.();
    (RNFS.exists as jest.Mock).mockResolvedValue(true);
    (loadLlamaModelInfo as jest.Mock).mockReset();
  });

  it('读到纯文本 architecture 时保留用户绑定与视觉能力', async () => {
    const main = makeBoundMain();
    modelStore.models = [main, makeProjection()];
    (loadLlamaModelInfo as jest.Mock).mockResolvedValue(PLAIN_LLM_HEADER);

    await modelStore.fetchAndPersistGGUFMetadata(main);

    expect(main.ggufMetadata?.architecture).toBe('llama');
    expect(main.defaultProjectionModel).toBe('proj-1');
    expect(main.compatibleProjectionModels).toEqual(['proj-1']);
    expect(main.supportsMultimodal).toBe(true);
    expect(main.visionEnabled).toBe(true);
  });

  it('未绑定的纯文本模型仍然会被校正成非视觉（原行为不回退）', async () => {
    const main = makeBoundMain({
      supportsMultimodal: true,
      visionEnabled: true,
      defaultProjectionModel: undefined,
      compatibleProjectionModels: undefined,
    });
    modelStore.models = [main];
    (loadLlamaModelInfo as jest.Mock).mockResolvedValue(PLAIN_LLM_HEADER);

    await modelStore.fetchAndPersistGGUFMetadata(main);

    expect(main.supportsMultimodal).toBe(false);
    expect(main.defaultProjectionModel).toBeUndefined();
  });

  it('启动后台补读：已绑定且已有元数据不再重读，缺元数据的允许补读且绑定不丢', async () => {
    // 已绑定 + 已有元数据：纯文本 arch 与 supportsMultimodal 永远「对不上」，
    // 不豁免就会每次启动都重读一遍 GGUF 头。
    const boundWithMeta = makeBoundMain({
      ggufMetadata: {architecture: 'llama'} as any,
    });
    // 已绑定 + 缺元数据：必须允许补读一次（上下文长度/内存估算依赖它），
    // 但补读过程绝不能把绑定清掉。
    const boundMissingMeta = makeBoundMain({
      id: 'llm-3',
      filename: 'third-chat-model.gguf',
      fullPath: '/path/to/documents/models/local/third-chat-model.gguf',
      ggufMetadata: undefined,
    });
    const unbound = makeBoundMain({
      id: 'llm-2',
      filename: 'other-chat-model.gguf',
      fullPath: '/path/to/documents/models/local/other-chat-model.gguf',
      ggufMetadata: undefined,
      supportsMultimodal: false,
      defaultProjectionModel: undefined,
      compatibleProjectionModels: undefined,
    });
    modelStore.models = [boundWithMeta, boundMissingMeta, unbound];
    (loadLlamaModelInfo as jest.Mock).mockResolvedValue(PLAIN_LLM_HEADER);

    (modelStore as any).loadMissingGGUFMetadata();
    // 后台循环是异步的，等它把队列跑完（两个模型串行读头）
    await new Promise(r => setTimeout(r, 60));

    const calledPaths = (loadLlamaModelInfo as jest.Mock).mock.calls.map(
      ([p]: [string]) => p,
    );
    expect(calledPaths).not.toContain(boundWithMeta.fullPath);
    expect(calledPaths).toContain(boundMissingMeta.fullPath);
    expect(calledPaths).toContain(unbound.fullPath);
    // 从 store 里读：models 是 observable 数组，元素可能已被 MobX 代理，
    // 直接断言外部变量会漏掉写在代理上的更新。
    const after = modelStore.models.find(m => m.id === 'llm-3');
    // 补读成功后元数据补齐、绑定仍在（历史 bug 就是这里被清空）
    expect(after?.ggufMetadata?.architecture).toBe('llama');
    expect(after?.defaultProjectionModel).toBe('proj-1');
    expect(after?.supportsMultimodal).toBe(true);
  });

  it('文件缺失时保留「已被绑定」的 mmproj 记录，不让绑定变成悬空 id', () => {
    const main = makeBoundMain();
    const proj = makeProjection({isDownloaded: false});
    modelStore.models = [main, proj];

    modelStore.removeInvalidLocalModels();

    expect(modelStore.models.find(m => m.id === 'proj-1')).toBeDefined();
  });

  it('把历史上落在 cache 的本地模型迁到持久目录', async () => {
    const cachePath = '/data/user/0/com.pocketpalai/cache/mmproj-123.gguf';
    const proj = makeProjection({fullPath: cachePath});
    modelStore.models = [proj];
    (RNFS.exists as jest.Mock).mockImplementation((p: string) =>
      Promise.resolve(p === cachePath),
    );
    (RNFS.stat as jest.Mock).mockResolvedValue({size: 4096});

    await (modelStore as any).persistCachedLocalModels();

    expect(RNFS.copyFile).toHaveBeenCalledWith(
      cachePath,
      expect.stringContaining('/models/local/'),
    );
    // 断言读 store 里的可观察对象（数组元素是 MobX 代理）
    expect(
      modelStore.models.find(m => m.id === 'proj-1')?.fullPath,
    ).toContain('/models/local/');
  });
});
