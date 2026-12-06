/**
 * 原生能力探测：老 APK 缺 QQ 方法时要能识别，避免下载几百 MB 后才炸
 * "native().extractQqRootfs is not a function"。
 */

jest.mock('../../../specs/NativePRoot', () => ({
  __esModule: true,
  default: null,
}));

const ALL_METHODS = [
  'extractQqRootfs',
  'execQq',
  'qqRuntimeInfo',
  'startSession',
  'querySession',
  'stopSession',
];

describe('native 原生能力探测', () => {
  beforeEach(() => {
    jest.resetModules();
  });

  it('模块为空时判定不支持', () => {
    jest.isolateModules(() => {
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      const {hasQqNativeSupport} = require('../native');
      expect(hasQqNativeSupport()).toBe(false);
    });
  });

  it('老 APK：只有 Alpine 方法时判定不支持', () => {
    jest.isolateModules(() => {
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      const spec = require('../../../specs/NativePRoot');
      spec.default = {
        isRuntimeReady: jest.fn(),
        extractRootfs: jest.fn(),
        exec: jest.fn(),
      };
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      const {hasQqNativeSupport} = require('../native');
      expect(hasQqNativeSupport()).toBe(false);
    });
  });

  it('缺任意一个 QQ 方法都判定不支持', () => {
    for (const missing of ALL_METHODS) {
      jest.isolateModules(() => {
        // eslint-disable-next-line @typescript-eslint/no-require-imports
        const spec = require('../../../specs/NativePRoot');
        const value: Record<string, jest.Mock> = {};
        for (const k of ALL_METHODS) {
          value[k] = jest.fn();
        }
        delete value[missing];
        spec.default = value;
        // eslint-disable-next-line @typescript-eslint/no-require-imports
        const {hasQqNativeSupport} = require('../native');
        expect(hasQqNativeSupport()).toBe(false);
      });
    }
  });

  it('全部 QQ 方法齐全时判定支持', () => {
    jest.isolateModules(() => {
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      const spec = require('../../../specs/NativePRoot');
      const value: Record<string, jest.Mock> = {};
      for (const k of ALL_METHODS) {
        value[k] = jest.fn();
      }
      spec.default = value;
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      const {hasQqNativeSupport} = require('../native');
      expect(hasQqNativeSupport()).toBe(true);
    });
  });

  it('老模块调用 QQ 方法时报可操作的中文提示', async () => {
    let assertion: Promise<void> | null = null;
    jest.isolateModules(() => {
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      const spec = require('../../../specs/NativePRoot');
      spec.default = {extractRootfs: jest.fn()};
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      const {extractQqRootfs, QQ_NATIVE_OLD_ERROR} = require('../native');
      assertion = expect(extractQqRootfs('/x.tar.gz')).rejects.toThrow(
        QQ_NATIVE_OLD_ERROR,
      );
      expect(QQ_NATIVE_OLD_ERROR).toContain('重新安装最新版 APK');
    });
    await assertion!;
  });
});
