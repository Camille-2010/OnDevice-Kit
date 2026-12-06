import {NativeModules, Platform, NativeEventEmitter} from 'react-native';

import * as RNFS from '@dr.pogodin/react-native-fs';

import {basicModel} from '../../../../jest/fixtures/models';

import {DownloadManager, DownloadCancelledError} from '../DownloadManager';
import {__resetDownloadLocks} from '../downloadGuard';
import {ensureNotificationPermission} from '../../../utils/androidPermission';

jest.mock('../../../utils/androidPermission', () => ({
  ensureNotificationPermission: jest.fn().mockResolvedValue(undefined),
}));

// 下载源解析会做一次网络探测（fetch）来选可达镜像；单元测试里没有真实网络，
// 直接返回原链，保持对「下载 URL / 鉴权 token」的既有断言不变。
jest.mock('../downloadSources', () => ({
  resolveDownloadUrl: jest.fn((url: string) => Promise.resolve(url)),
  candidateDownloadUrls: jest.fn((url: string) => [url]),
  modelscopeDownloadUrl: jest.fn(() => null),
}));

jest.mock('react-native', () => {
  // Create a shared mock for DownloadModule inside the factory
  const mockDownloadModule = {
    startDownload: jest.fn(),
    cancelDownload: jest.fn(),
    getActiveDownloads: jest.fn(),
    reattachDownloadObserver: jest.fn(),
    addListener: jest.fn(),
    removeListeners: jest.fn(),
    pauseDownload: jest.fn(),
    resumeDownload: jest.fn(),
    retryDownload: jest.fn(),
    logDownloadDatabase: jest.fn(),
  };

  return {
    NativeModules: {
      DownloadModule: mockDownloadModule,
    },
    NativeEventEmitter: jest.fn(),
    Platform: {
      OS: 'android',
    },
    Appearance: {
      getColorScheme: jest.fn(() => 'light'),
    },
    TurboModuleRegistry: {
      getEnforcing: jest.fn((name: string) => {
        if (name === 'DownloadModule') {
          return mockDownloadModule;
        }
        return null;
      }),
    },
  };
});

describe('DownloadManager', () => {
  let downloadManager: DownloadManager;
  let mockEventEmitter: any;

  beforeEach(() => {
    jest.clearAllMocks();
    // 每个用例独立：清掉全局在途表，避免上一例的未完成 Promise 影响下一例
    __resetDownloadLocks();

    // Setup mock event emitter
    mockEventEmitter = {
      addListener: jest.fn(),
      removeAllListeners: jest.fn(),
    };
    (NativeEventEmitter as jest.Mock).mockReturnValue(mockEventEmitter);

    // Reset platform to Android by default
    (Platform as any).OS = 'android';

    downloadManager = new DownloadManager();
  });

  it('initializes correctly', () => {
    expect(downloadManager).toBeDefined();
    expect(NativeEventEmitter).toHaveBeenCalled();
    expect(mockEventEmitter.addListener).toHaveBeenCalledWith(
      'onDownloadProgress',
      expect.any(Function),
    );
    expect(mockEventEmitter.addListener).toHaveBeenCalledWith(
      'onDownloadComplete',
      expect.any(Function),
    );
    expect(mockEventEmitter.addListener).toHaveBeenCalledWith(
      'onDownloadFailed',
      expect.any(Function),
    );
  });

  it('starts a download on Android', async () => {
    NativeModules.DownloadModule.startDownload.mockResolvedValue({
      downloadId: 'download123',
    });

    const callbacks = {
      onStart: jest.fn(),
      onProgress: jest.fn(),
      onComplete: jest.fn(),
      onError: jest.fn(),
    };

    downloadManager.setCallbacks(callbacks);

    await downloadManager.startDownload(basicModel, '/path/to/model.bin');

    expect(RNFS.mkdir).toHaveBeenCalledWith('/path/to');
    expect(NativeModules.DownloadModule.startDownload).toHaveBeenCalledWith(
      basicModel.downloadUrl,
      expect.objectContaining({
        destination: '/path/to/model.bin',
      }),
    );
    expect(callbacks.onStart).toHaveBeenCalledWith('model-1');
    expect(downloadManager.isDownloading('model-1')).toBe(true);
  });

  it('asks for notification permission before starting on Android', async () => {
    const order: string[] = [];
    (ensureNotificationPermission as jest.Mock).mockImplementation(async () => {
      order.push('permission');
    });
    NativeModules.DownloadModule.startDownload.mockImplementation(async () => {
      order.push('start');
      return {downloadId: 'download123'};
    });

    await downloadManager.startDownload(basicModel, '/path/to/model.bin');

    expect(order).toEqual(['permission', 'start']);
  });

  it('passes the progress Android kept to onError on failure', async () => {
    NativeModules.DownloadModule.startDownload.mockResolvedValue({
      downloadId: 'download123',
    });
    const onError = jest.fn();
    downloadManager.setCallbacks({onError});
    await downloadManager.startDownload(basicModel, '/path/to/model.bin');
    const [, emitFailure] = mockEventEmitter.addListener.mock.calls.find(
      ([name]: [string]) => name === 'onDownloadFailed',
    );

    emitFailure({downloadId: 'download123', error: 'stalled', progress: 40});

    expect(onError).toHaveBeenCalledWith('model-1', expect.any(Error), 40);
    expect(downloadManager.isDownloading('model-1')).toBe(false);
  });

  it('并发 / 快速连点同一个目标文件，只启动一次原生下载', async () => {
    // resolveDownloadUrl 是异步的：旧代码把 isDownloading 检查放在它之前、
    // downloadJobs.set 放在它之后，三次并发都会通过检查 → 三次原生下载
    // 写同一个 destination。现在由 downloadGuard 在同步阶段占位拦住。
    NativeModules.DownloadModule.startDownload.mockResolvedValue({
      downloadId: 'dedup123',
    });

    await Promise.all([
      downloadManager.startDownload(basicModel, '/path/to/model.bin'),
      downloadManager.startDownload(basicModel, '/path/to/model.bin'),
      downloadManager.startDownload(basicModel, '/path/to/model.bin'),
    ]);

    expect(NativeModules.DownloadModule.startDownload).toHaveBeenCalledTimes(1);
    expect(downloadManager.isDownloading('model-1')).toBe(true);
  });

  it('两个不同 model.id 指向同一份文件时也只下一次', async () => {
    NativeModules.DownloadModule.startDownload.mockResolvedValue({
      downloadId: 'dedup456',
    });
    const alias = {...basicModel, id: 'model-alias'};

    await Promise.all([
      downloadManager.startDownload(basicModel, '/path/to/shared.gguf'),
      downloadManager.startDownload(alias, '/path/to/shared.gguf'),
    ]);

    expect(NativeModules.DownloadModule.startDownload).toHaveBeenCalledTimes(1);
  });

  it('starts a download on iOS', async () => {
    (Platform as any).OS = 'ios';

    const mockDownloadResult = {
      jobId: 123,
      promise: Promise.resolve({statusCode: 200}),
    };

    (RNFS.downloadFile as jest.Mock).mockReturnValue(mockDownloadResult);

    const callbacks = {
      onStart: jest.fn(),
      onProgress: jest.fn(),
      onComplete: jest.fn(),
      onError: jest.fn(),
    };

    downloadManager.setCallbacks(callbacks);

    await downloadManager.startDownload(basicModel, '/path/to/model.bin');

    expect(RNFS.mkdir).toHaveBeenCalledWith('/path/to');
    expect(RNFS.downloadFile).toHaveBeenCalledWith(
      expect.objectContaining({
        fromUrl: basicModel.downloadUrl,
        toFile: '/path/to/model.bin',
      }),
    );

    expect(callbacks.onComplete).toHaveBeenCalledWith('model-1');
    expect(downloadManager.isDownloading('model-1')).toBe(false);
  });

  it('cancels a download', async () => {
    // Setup a download first
    NativeModules.DownloadModule.startDownload.mockResolvedValue({
      downloadId: 'download123',
    });

    await downloadManager.startDownload(basicModel, '/path/to/model.bin');
    expect(downloadManager.isDownloading('model-1')).toBe(true);

    // Now cancel it
    await downloadManager.cancelDownload('model-1');

    expect(NativeModules.DownloadModule.cancelDownload).toHaveBeenCalledWith(
      'download123',
    );
    expect(downloadManager.isDownloading('model1')).toBe(false);
  });

  it('syncs with active downloads', async () => {
    NativeModules.DownloadModule.getActiveDownloads.mockResolvedValue([
      {
        id: 'download123',
        url: basicModel.downloadUrl,
        destination: '/path/to/model.bin',
        bytesWritten: 500000,
        totalBytes: 1000000,
        progress: 50,
      },
    ]);

    const callbacks = {
      onStart: jest.fn(),
    };

    downloadManager.setCallbacks(callbacks);

    await downloadManager.syncWithActiveDownloads([basicModel]);

    expect(NativeModules.DownloadModule.getActiveDownloads).toHaveBeenCalled();
    expect(downloadManager.isDownloading('model-1')).toBe(true);
    expect(downloadManager.getDownloadProgress('model-1')).toBe(50);
    expect(callbacks.onStart).toHaveBeenCalledWith('model-1');
  });

  it('handles download progress events', async () => {
    // Setup a download first
    NativeModules.DownloadModule.startDownload.mockResolvedValue({
      downloadId: 'download123',
    });

    const callbacks = {
      onStart: jest.fn(),
      onProgress: jest.fn(),
    };

    downloadManager.setCallbacks(callbacks);

    // Start download and wait for it to complete
    await downloadManager.startDownload(basicModel, '/path/to/model.bin');

    // Verify the download job was created
    expect(downloadManager.isDownloading('model-1')).toBe(true);

    // Get the progress listener directly from the mock
    const progressListener = mockEventEmitter.addListener.mock.calls.find(
      call => call[0] === 'onDownloadProgress',
    )[1];

    // Call the progress listener with a mock event that matches model ID
    progressListener({
      downloadId: 'download123',
      bytesWritten: 500000,
      totalBytes: 1000000,
      progress: 50,
    });

    // Now check if onProgress was called
    expect(callbacks.onProgress).toHaveBeenCalledWith(
      'model-1', // Make sure this matches model ID
      expect.objectContaining({
        bytesDownloaded: 500000,
        bytesTotal: 1000000,
        progress: 50,
      }),
    );
  });

  it('starts and manages a download on iOS', async () => {
    // Set platform to iOS
    (Platform as any).OS = 'ios';

    // Create a new instance for iOS testing
    const iosDownloadManager = new DownloadManager();

    const callbacks = {
      onStart: jest.fn(),
      onProgress: jest.fn(),
      onComplete: jest.fn(),
      onError: jest.fn(),
    };

    iosDownloadManager.setCallbacks(callbacks);

    let beginCallback: any;
    let progressCallback: any;

    const mockDownloadResult = {
      jobId: 456,
      // 用「可控」的 promise：只有测试主动 resolve 时才真正完成下载。
      // 否则新增的「下载源探测」异步跳会让完成回调在断言 isDownloading 之前就触发。
      promise: undefined as unknown as Promise<{statusCode: number}>,
    };
    let resolveDownload: (value: {statusCode: number}) => void = () => {};
    mockDownloadResult.promise = new Promise(res => {
      resolveDownload = res;
    });

    (RNFS.downloadFile as jest.Mock).mockImplementation(options => {
      // Save the callbacks so we can call them manually
      beginCallback = options.begin;
      progressCallback = options.progress;
      return mockDownloadResult;
    });

    // Start the download
    const downloadPromise = iosDownloadManager.startDownload(
      basicModel,
      '/path/to/model.bin',
    );

    // 新增了「下载源探测」这一跳异步（resolveDownloadUrl），先跑完微任务链，
    // 否则假定时器还没推进到真正的 downloadFile 调用。
    await Promise.resolve();
    await Promise.resolve();
    await jest.runAllTimersAsync();

    expect(RNFS.mkdir).toHaveBeenCalledWith('/path/to');

    expect(RNFS.downloadFile).toHaveBeenCalledWith(
      expect.objectContaining({
        fromUrl: basicModel.downloadUrl,
        toFile: '/path/to/model.bin',
        discretionary: false,
      }),
    );

    expect(iosDownloadManager.isDownloading('model-1')).toBe(true);

    // Simulate begin callback
    beginCallback({
      statusCode: 200,
      contentLength: 1000000,
      headers: {},
    });

    expect(callbacks.onStart).toHaveBeenCalledWith('model-1');
    expect(callbacks.onProgress).toHaveBeenCalledWith(
      'model-1',
      expect.objectContaining({
        bytesDownloaded: 0,
        bytesTotal: 1000000,
        progress: 0,
      }),
    );

    // Reset mock to check next call
    callbacks.onProgress.mockClear();

    // Simulate progress callback (50%)
    progressCallback({
      bytesWritten: 500000,
      contentLength: 1000000,
    });

    expect(callbacks.onProgress).toHaveBeenCalledWith(
      'model-1',
      expect.objectContaining({
        bytesDownloaded: 500000,
        bytesTotal: 1000000,
        progress: 50,
      }),
    );

    // Wait for the download promise to resolve
    resolveDownload({statusCode: 200});
    await downloadPromise;

    expect(callbacks.onComplete).toHaveBeenCalledWith('model-1');
    expect(iosDownloadManager.isDownloading('model-1')).toBe(false);
  });

  it('handles download failure on iOS', async () => {
    // Set platform to iOS
    (Platform as any).OS = 'ios';

    const iosDownloadManager = new DownloadManager();

    const callbacks = {
      onStart: jest.fn(),
      onProgress: jest.fn(),
      onComplete: jest.fn(),
      onError: jest.fn(),
    };

    iosDownloadManager.setCallbacks(callbacks);

    const mockDownloadResult = {
      jobId: 789,
      promise: Promise.resolve({statusCode: 404}), // Error status
    };

    (RNFS.downloadFile as jest.Mock).mockReturnValue(mockDownloadResult);

    await expect(
      iosDownloadManager.startDownload(basicModel, '/path/to/model.bin'),
    ).rejects.toThrow('Download failed with status: 404');

    expect(callbacks.onError).toHaveBeenCalledWith(
      'model-1',
      expect.any(Error),
    );

    expect(iosDownloadManager.isDownloading('model-1')).toBe(false);
  });

  it('does not surface an error when an iOS download is cancelled', async () => {
    (Platform as any).OS = 'ios';

    const iosDownloadManager = new DownloadManager();

    const callbacks = {
      onStart: jest.fn(),
      onProgress: jest.fn(),
      onComplete: jest.fn(),
      onError: jest.fn(),
    };

    iosDownloadManager.setCallbacks(callbacks);

    // A cancel aborts the RNFS task, rejecting the download promise.
    let rejectDownload: (reason: Error) => void = () => {};
    const downloadPromise = new Promise((_resolve, reject) => {
      rejectDownload = reject;
    });

    (RNFS.downloadFile as jest.Mock).mockReturnValue({
      jobId: 321,
      promise: downloadPromise,
    });

    const startPromise = iosDownloadManager.startDownload(
      basicModel,
      '/path/to/model.bin',
    );

    // Let the async setup (mkdir, job registration) settle before cancelling.
    await new Promise(resolve => setImmediate(resolve));

    expect(iosDownloadManager.isDownloading('model-1')).toBe(true);

    // User taps Stop, then the aborted task rejects the download promise.
    await iosDownloadManager.cancelDownload('model-1');
    rejectDownload(new Error('Download has been aborted'));

    // The cancel surfaces as a distinct DownloadCancelledError (not a generic
    // failure), so onError is never called and callers can special-case it.
    await expect(startPromise).rejects.toBeInstanceOf(DownloadCancelledError);

    expect(callbacks.onError).not.toHaveBeenCalled();
    expect(iosDownloadManager.isDownloading('model-1')).toBe(false);
  });

  it('still surfaces an error for a genuine iOS download failure', async () => {
    (Platform as any).OS = 'ios';

    const iosDownloadManager = new DownloadManager();

    const callbacks = {
      onStart: jest.fn(),
      onProgress: jest.fn(),
      onComplete: jest.fn(),
      onError: jest.fn(),
    };

    iosDownloadManager.setCallbacks(callbacks);

    (RNFS.downloadFile as jest.Mock).mockReturnValue({
      jobId: 654,
      promise: Promise.reject(new Error('Network connection lost')),
    });

    await expect(
      iosDownloadManager.startDownload(basicModel, '/path/to/model.bin'),
    ).rejects.toThrow('Network connection lost');

    expect(callbacks.onError).toHaveBeenCalledWith(
      'model-1',
      expect.any(Error),
    );
    expect(iosDownloadManager.isDownloading('model-1')).toBe(false);
  });

  it('still surfaces a later genuine failure after the same model was cancelled', async () => {
    (Platform as any).OS = 'ios';

    const iosDownloadManager = new DownloadManager();

    const callbacks = {
      onStart: jest.fn(),
      onProgress: jest.fn(),
      onComplete: jest.fn(),
      onError: jest.fn(),
    };

    iosDownloadManager.setCallbacks(callbacks);

    // First attempt: user cancels mid-download.
    let rejectFirst: (reason: Error) => void = () => {};
    const firstPromise = new Promise((_resolve, reject) => {
      rejectFirst = reject;
    });
    (RNFS.downloadFile as jest.Mock).mockReturnValueOnce({
      jobId: 111,
      promise: firstPromise,
    });

    const firstStart = iosDownloadManager.startDownload(
      basicModel,
      '/path/to/model.bin',
    );
    await new Promise(resolve => setImmediate(resolve));
    await iosDownloadManager.cancelDownload('model-1');
    rejectFirst(new Error('Download has been aborted'));
    await expect(firstStart).rejects.toBeInstanceOf(DownloadCancelledError);
    expect(callbacks.onError).not.toHaveBeenCalled();

    // Second attempt for the SAME model genuinely fails. The cancelled-id
    // marker from the first attempt must not swallow this real failure.
    (RNFS.downloadFile as jest.Mock).mockReturnValueOnce({
      jobId: 222,
      promise: Promise.reject(new Error('Network connection lost')),
    });

    await expect(
      iosDownloadManager.startDownload(basicModel, '/path/to/model.bin'),
    ).rejects.toThrow('Network connection lost');

    expect(callbacks.onError).toHaveBeenCalledWith(
      'model-1',
      expect.any(Error),
    );
    expect(iosDownloadManager.isDownloading('model-1')).toBe(false);
  });

  it('sends the attribution User-Agent on the iOS RNFS download', async () => {
    (Platform as any).OS = 'ios';

    const iosDownloadManager = new DownloadManager();
    iosDownloadManager.setCallbacks({
      onStart: jest.fn(),
      onProgress: jest.fn(),
      onComplete: jest.fn(),
      onError: jest.fn(),
    });

    (RNFS.downloadFile as jest.Mock).mockReturnValue({
      jobId: 999,
      promise: Promise.resolve({statusCode: 200}),
    });

    await iosDownloadManager.startDownload(basicModel, '/path/to/model.bin');

    expect(RNFS.downloadFile).toHaveBeenCalledWith(
      expect.objectContaining({
        headers: expect.objectContaining({
          'User-Agent': 'PocketPal/1.0.0 (ai.pocketpal)',
        }),
      }),
    );
  });

  it('attaches the HF auth token only for a huggingface.co download URL (iOS)', async () => {
    (Platform as any).OS = 'ios';

    const iosDownloadManager = new DownloadManager();
    iosDownloadManager.setCallbacks({
      onStart: jest.fn(),
      onProgress: jest.fn(),
      onComplete: jest.fn(),
      onError: jest.fn(),
    });

    (RNFS.downloadFile as jest.Mock).mockReturnValue({
      jobId: 1001,
      promise: Promise.resolve({statusCode: 200}),
    });

    await iosDownloadManager.startDownload(
      basicModel,
      '/path/to/model.bin',
      'secret-token',
    );

    expect(RNFS.downloadFile).toHaveBeenCalledWith(
      expect.objectContaining({
        headers: expect.objectContaining({
          Authorization: 'Bearer secret-token',
        }),
      }),
    );
  });

  it('does not attach the HF auth token for a non-huggingface.co URL (iOS)', async () => {
    (Platform as any).OS = 'ios';

    const iosDownloadManager = new DownloadManager();
    iosDownloadManager.setCallbacks({
      onStart: jest.fn(),
      onProgress: jest.fn(),
      onComplete: jest.fn(),
      onError: jest.fn(),
    });

    (RNFS.downloadFile as jest.Mock).mockReturnValue({
      jobId: 1002,
      promise: Promise.resolve({statusCode: 200}),
    });

    const offHostModel = {
      ...basicModel,
      id: 'off-host-model',
      // 2026-11-11 起下载目标有可信主机白名单，这里换成一个可信但非
      // huggingface.co 的镜像，才测得到「不转发 token」这一点。
      downloadUrl: 'https://hf-mirror.com/test/test-model-1',
    };

    await iosDownloadManager.startDownload(
      offHostModel,
      '/path/to/model.bin',
      'secret-token',
    );

    const headers = (RNFS.downloadFile as jest.Mock).mock.calls[0][0].headers;
    expect(headers.Authorization).toBeUndefined();
  });

  it('does not forward the HF auth token to the native module for a non-HF URL (Android)', async () => {
    NativeModules.DownloadModule.startDownload.mockResolvedValue({
      downloadId: 'download-off-host',
    });

    const offHostModel = {
      ...basicModel,
      id: 'off-host-model',
      // 同 iOS 用例：换成可信的非 HF 镜像
      downloadUrl: 'https://hf-mirror.com/test/test-model-1',
    };

    await downloadManager.startDownload(
      offHostModel,
      '/path/to/model.bin',
      'secret-token',
    );

    const config = NativeModules.DownloadModule.startDownload.mock.calls[0][1];
    expect(config.authToken).toBeUndefined();
  });

  it('rejects a download whose host is not in the trusted list', async () => {
    const offHostModel = {
      ...basicModel,
      id: 'evil-host-model',
      downloadUrl: 'https://evil.example.com/test/test-model-1',
    };

    await expect(
      downloadManager.startDownload(
        offHostModel,
        '/path/to/model.bin',
        'secret-token',
      ),
    ).rejects.toThrow(/untrusted download host/i);
  });
});
