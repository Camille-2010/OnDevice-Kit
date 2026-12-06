/**
 * 两个 QQ 功能「登录之后」的链路护栏（跳过扫码本身）。
 *
 * 目标：即使不真的扫码，也要确保登录态一旦就绪，两个大脑都能正确接管
 * WS:3001 并且互斥——这是「一体机本地模型回答」和「麦麦数字生命」能否
 * 正常跑下来的关键。任何一处回归都会导致：连不上、双消费、切换后残留。
 */
import {qqBotStore} from '../QqBotStore';
import {stopSession, startSession} from '../../services/qqbot/native';

jest.mock('@dr.pogodin/react-native-fs', () => ({
  exists: jest.fn(() => Promise.resolve(true)),
  copyFile: jest.fn(() => Promise.resolve()),
  stat: jest.fn(() => Promise.resolve({size: 2000})),
  hash: jest.fn(() => Promise.resolve('abc')),
  unlink: jest.fn(() => Promise.resolve()),
  CachesDirectoryPath: '/cache',
  DocumentDirectoryPath: '/doc',
  DownloadDirectoryPath: '/download',
  PicturesDirectoryPath: '/pictures',
}));

jest.mock('../../store/ModelStore', () => ({
  modelStore: {engine: {completion: jest.fn()}, activeModel: {name: 'test'}},
}));
jest.mock('../../store/ModelDockStore', () => ({
  modelDockStore: {
    resolveActiveRequest: jest.fn(() => ({
      baseUrl: 'https://x', modelName: 'm', apiKey: 'k',
    })),
    currentModelId: 'x',
  },
}));

const mockConnect = jest.fn();
const mockDisconnect = jest.fn();
const mockHandle = jest.fn();
const mockClearContext = jest.fn();
const mockSetConfig = jest.fn();

jest.mock('../../services/qqbot/native', () => ({
  hasQqNativeSupport: jest.fn(() => true),
  QQ_NATIVE_OLD_ERROR: 'old apk',
  execQq: jest.fn(() => Promise.resolve({code: 0, stdout: 'yes', stderr: ''})),
  startSession: jest.fn(() => Promise.resolve()),
  stopSession: jest.fn(() => Promise.resolve(true)),
  querySession: jest.fn(() => Promise.resolve({running: true, pid: 1})),
  onSessionOutput: jest.fn(() => () => {}),
  onSessionExit: jest.fn(() => () => {}),
  getQqRuntimeInfo: jest.fn(() => Promise.resolve({ready: true})),
  hasManageExternalStoragePermission: jest.fn(() => Promise.resolve(true)),
  requestManageExternalStoragePermission: jest.fn(() => Promise.resolve(true)),
}));

jest.mock('../../services/qqbot/maiKeychain', () => ({
  preloadMaiKey: jest.fn(() => Promise.resolve('')),
  readMaiKey: jest.fn(() => ''),
  writeMaiKey: jest.fn(),
}));

jest.mock('../../services/qqbot/deploy', () => ({
  DEFAULT_QQBOT_WS: 'ws://127.0.0.1:3001',
  DeployError: class extends Error {},
  NAPCAT_SESSION_ID: 'napcat-qq',
  NAPCAT_START_CMD: 'x',
  checkResources: jest.fn(() => Promise.resolve([
    {key: 'rootfs', ready: true, label: 'r', note: '', canAutoDownload: true},
    {key: 'qqDeb', ready: true, label: 'q', note: '', canAutoDownload: true},
    {key: 'napcatPack', ready: true, label: 'n', note: '', canAutoDownload: true},
  ])),
  deployQqRuntime: jest.fn(() => Promise.resolve()),
  downloadResource: jest.fn(() => Promise.resolve('/res/x')),
  isLoggedIn: jest.fn(() => true),
  qrcodeCopied: jest.fn(() => false),
  qrcodePath: jest.fn(() => '/res/qr.png'),
  QQBOT_HOME_DIR: '/res/home',
  buildCopyQrcodeCommand: jest.fn(() => 'cp'),
  buildEnvInstalledCommand: jest.fn(() => 'echo yes'),
  buildLoginCheckCommand: jest.fn(() => 'check'),
  buildLauncherScriptCommand: jest.fn(() => 'true'),
  buildLoadNapcatCommand: jest.fn(() => 'true'),
  buildStartDiagnoseCommand: jest.fn(() => 'true'),
}));

jest.mock('../../services/qqbot/maibotDeploy', () => ({
  MAI_SESSION_ID: 'maibot',
  MAI_START_CMD: 'x',
  deployMaiBot: jest.fn(() => Promise.resolve()),
  isMaiDeploying: jest.fn(() => false),
  isYes: jest.fn(() => true),
  buildMaiInstalledCommand: jest.fn(() => 'yes'),
  buildAdapterInstalledCommand: jest.fn(() => 'yes'),
}));

jest.mock('../../services/qqbot/onebot', () => ({
  OneBotClient: jest.fn().mockImplementation((_url: string, cb: any) => ({
    // 真实客户端 connect 后会回调 onStatus('connecting')，幂等判断靠它。
    connect: () => {
      mockConnect();
      cb?.onStatus?.('connecting');
    },
    disconnect: mockDisconnect,
    isConnected: true,
    sendMessage: jest.fn(() => 'id'),
  })),
}));

jest.mock('../../services/qqbot/bridge', () => ({
  QqBridge: jest.fn().mockImplementation(() => ({
    handle: mockHandle,
    clearContext: mockClearContext,
    setConfig: mockSetConfig,
  })),
}));

const reset = () => {
  mockConnect.mockClear();
  mockDisconnect.mockClear();
  mockHandle.mockClear();
  mockConnect.mockClear();
  mockDisconnect.mockClear();
  qqBotStore.actionStarting = false;
  qqBotStore.downloadingKey = null;
  qqBotStore.phase = 'idle';
  (qqBotStore as any).pendingBrain = null;
  qqBotStore.activeBrain = 'none';
  qqBotStore.status = 'closed';
  qqBotStore.maiPhase = 'idle';
  qqBotStore.qrPath = null;
  (qqBotStore as any).client = null;
  (qqBotStore as any).bridge = null;
};

describe('两个 QQ 功能登录后的链路（跳过扫码）', () => {
  beforeEach(reset);

  it('一体机大脑：finishStart 后建立 WS 连接，不再显示二维码', () => {
    qqBotStore.qrPath = '/res/qr.png';
    (qqBotStore as any).finishStart();

    expect(qqBotStore.phase).toBe('running');
    expect(qqBotStore.qrPath).toBeNull();
    expect(qqBotStore.activeBrain).toBe('app');
    expect(mockConnect).toHaveBeenCalledTimes(1);
  });

  it('一体机大脑：连接幂等，重复 connect 不建第二个客户端', () => {
    qqBotStore.connect();
    qqBotStore.connect();
    expect(mockConnect).toHaveBeenCalledTimes(1);
  });

  it('切换到麦麦：先断开一体机连接，再由麦麦接管大脑权', async () => {
    qqBotStore.connect();
    expect(qqBotStore.activeBrain).toBe('app');
    expect(mockDisconnect).not.toHaveBeenCalled();

    await qqBotStore.startMai();

    // startMai 第一步就 disconnect() 一体机 client，避免双消费 3001
    expect(mockDisconnect).toHaveBeenCalled();
    expect(qqBotStore.activeBrain).toBe('maibot');
    expect(qqBotStore.maiPhase).toBe('running');
    expect(startSession).toHaveBeenCalled();
  });

  it('停止麦麦后大脑权释放，不会残留占用 3001', async () => {
    await qqBotStore.startMai();
    expect(qqBotStore.activeBrain).toBe('maibot');

    await qqBotStore.stopMai();

    expect(qqBotStore.activeBrain).toBe('none');
    expect(qqBotStore.maiPhase).toBe('ready');
    expect(stopSession).toHaveBeenCalled();
  });

  it('停止麦麦失败时保留大脑权，不误报已停止', async () => {
    await qqBotStore.startMai();
    (stopSession as jest.Mock).mockRejectedValueOnce(new Error('kill failed'));

    await expect(qqBotStore.stopMai()).resolves.toBe(false);

    expect(qqBotStore.activeBrain).toBe('maibot');
    expect(qqBotStore.maiPhase).toBe('ready');
  });

  it('切回一体机时若麦麦停止失败，不建立第二个 WS 连接', async () => {
    await qqBotStore.startMai();
    mockConnect.mockClear();
    (stopSession as jest.Mock).mockRejectedValueOnce(new Error('kill failed'));

    qqBotStore.connect();
    await new Promise(resolve => setImmediate(resolve));

    expect(mockConnect).not.toHaveBeenCalled();
    expect(qqBotStore.activeBrain).toBe('maibot');
    expect((qqBotStore as any).pendingBrain).toBeNull();
  });

  it('原生返回未停止时同样保留麦麦大脑权', async () => {
    await qqBotStore.startMai();
    (stopSession as jest.Mock).mockResolvedValueOnce(false);

    await expect(qqBotStore.stopMai()).resolves.toBe(false);

    expect(qqBotStore.activeBrain).toBe('maibot');
    expect(qqBotStore.maiPhase).toBe('ready');
  });

  it('NapCat 未停止时不进入 idle，也不释放一体机大脑权', async () => {
    qqBotStore.connect();
    (stopSession as jest.Mock).mockResolvedValueOnce(false);

    await qqBotStore.stopBot();

    expect(qqBotStore.phase).toBe('error');
    expect(qqBotStore.activeBrain).toBe('app');
  });
});

describe('一键自检：卡在哪步就报哪步', () => {
  beforeEach(reset);

  it('全部正常 → 7步全通过', async () => {
    qqBotStore.status = 'open';
    await qqBotStore.runDiagnostics();

    expect(qqBotStore.diagSteps).toHaveLength(7);
    expect(qqBotStore.diagSteps.every(s => s.ok)).toBe(true);
    expect(qqBotStore.diagRunning).toBe(false);
  });

  it('环境资源缺失 → 后续步骤标「跳过」，不误报别的错', async () => {
    const {checkResources} = require('../../services/qqbot/deploy');
    (checkResources as jest.Mock).mockResolvedValueOnce([
      {key: 'rootfs', ready: false, label: 'Ubuntu rootfs', note: '', canAutoDownload: true},
    ]);
    await qqBotStore.runDiagnostics();

    const res = qqBotStore.diagSteps.find(s => s.key === 'resources')!;
    expect(res.ok).toBe(false);
    expect(res.detail).toContain('Ubuntu rootfs');
    // 前置失败后，安装/会话/登录等都标跳过
    const inst = qqBotStore.diagSteps.find(s => s.key === 'installed')!;
    expect(inst.detail).toContain('跳过');
  });

  it('未登录 → 登录步明确指向扫码，WS/大脑标跳过', async () => {
    const {isLoggedIn} = require('../../services/qqbot/deploy');
    (isLoggedIn as jest.Mock).mockReturnValueOnce(false);
    await qqBotStore.runDiagnostics();

    const login = qqBotStore.diagSteps.find(s => s.key === 'login')!;
    expect(login.ok).toBe(false);
    expect(login.detail).toContain('没登录');
    expect(login.detail).toContain('另一台设备');
    const ws = qqBotStore.diagSteps.find(s => s.key === 'ws')!;
    expect(ws.detail).toContain('跳过');
  });
});
