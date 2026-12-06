/**
 * QqBotStore 防重复入口护栏：
 * 权限弹窗（await requireStoragePermission）期间连点 downloadOne / deploy，
 * 必须在同步窗口内被 actionStarting 挡住，只触发一次真实下载/部署。
 * 底层 downloadGuard 的 singleflight 只合并「同时到达」的请求；
 * 权限框把两次点击错开到不同时刻，必须靠 store 层的同步占位来兜。
 */
import {qqBotStore} from '../QqBotStore';
import {downloadResource, deployQqRuntime} from '../../services/qqbot/deploy';
import {askStoragePermission} from '../../services/qqbot/storagePermission';

jest.mock('../../services/qqbot/native', () => ({
  hasQqNativeSupport: jest.fn(() => true),
  QQ_NATIVE_OLD_ERROR: 'old apk',
  execQq: jest.fn(),
  startSession: jest.fn(),
  stopSession: jest.fn(),
  querySession: jest.fn(() => Promise.resolve({running: false, pid: -1})),
  onSessionOutput: jest.fn(() => () => {}),
  onSessionExit: jest.fn(() => () => {}),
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
  checkResources: jest.fn(() => Promise.resolve([])),
  deployQqRuntime: jest.fn(() => Promise.resolve()),
  downloadResource: jest.fn(() => Promise.resolve('/res/x')),
  isLoggedIn: jest.fn(),
  qrcodeCopied: jest.fn(),
  qrcodePath: jest.fn(() => '/res/qr.png'),
  buildCopyQrcodeCommand: jest.fn(),
  buildEnvInstalledCommand: jest.fn(() => 'echo yes'),
  buildLoginCheckCommand: jest.fn(),
}));

jest.mock('../../services/qqbot/storagePermission', () => ({
  askStoragePermission: jest.fn(),
  runWhenStoragePermissionGranted: jest.fn(),
}));

jest.mock('../../services/qqbot/maibotDeploy', () => ({
  MAI_SESSION_ID: 'maibot',
  MAI_START_CMD: 'x',
  deployMaiBot: jest.fn(() => Promise.resolve()),
  isMaiDeploying: jest.fn(() => false),
  isYes: jest.fn(),
  buildMaiInstalledCommand: jest.fn(),
  buildAdapterInstalledCommand: jest.fn(),
}));

const reset = () => {
  qqBotStore.actionStarting = false;
  qqBotStore.downloadingKey = null;
  qqBotStore.phase = 'idle';
  qqBotStore.deployPercent = 0;
  qqBotStore.deployMessage = '';
  (downloadResource as jest.Mock).mockClear();
  (deployQqRuntime as jest.Mock).mockClear();
};

describe('QqBotStore 权限弹窗期间的防连点', () => {
  beforeEach(reset);

  it('权限弹窗未返回时连点两次 downloadOne，只触发一次真实下载', async () => {
    // 权限检查挂住，模拟系统授权页停留几十秒的窗口
    let release!: (v: string) => void;
    (askStoragePermission as jest.Mock).mockReturnValue(
      new Promise(r => {
        release = r;
      }),
    );

    const p1 = qqBotStore.downloadOne('rootfs');
    const p2 = qqBotStore.downloadOne('rootfs');
    expect(qqBotStore.actionStarting).toBe(true);
    expect(qqBotStore.isBusy).toBe(true);

    release('granted');
    await Promise.all([p1, p2]);

    expect(downloadResource).toHaveBeenCalledTimes(1);
    expect(qqBotStore.actionStarting).toBe(false);
  });

  it('权限弹窗未返回时连点两次 deploy，只触发一次部署', async () => {
    let release!: (v: string) => void;
    (askStoragePermission as jest.Mock).mockReturnValue(
      new Promise(r => {
        release = r;
      }),
    );

    const p1 = qqBotStore.deploy();
    const p2 = qqBotStore.deploy();
    expect(qqBotStore.actionStarting).toBe(true);

    release('granted');
    await Promise.all([p1, p2]);

    expect(deployQqRuntime).toHaveBeenCalledTimes(1);
    expect(qqBotStore.actionStarting).toBe(false);
  });

  it('权限被取消后 actionStarting 必须释放，不留下永久忙碌态', async () => {
    (askStoragePermission as jest.Mock).mockResolvedValue('denied');
    await qqBotStore.downloadOne('rootfs');
    expect(qqBotStore.actionStarting).toBe(false);
    expect(qqBotStore.isBusy).toBe(false);
    expect(downloadResource).not.toHaveBeenCalled();
  });
});
