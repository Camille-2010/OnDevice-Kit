import {runInAction} from 'mobx';

import {freshInstallThemeStyle} from '../../utils/deviceThemeDefault';
import {uiStore} from '../UIStore';

jest.mock('../../utils/deviceThemeDefault', () => ({
  freshInstallThemeStyle: jest.fn(),
}));

describe('applyDeviceThemeDefaultOnce（仅第一次安装生效）', () => {
  beforeEach(() => {
    jest.mocked(freshInstallThemeStyle).mockReset();
    runInAction(() => {
      uiStore.deviceThemeDefaultApplied = false;
      uiStore.disclaimerAccepted = false; // 全新安装：还没同意协议
      // 模拟「老用户手动选过液态玻璃」的形态，用来验证已装实例不被覆盖。
      uiStore.themeStyle = 'liquid-glass';
      uiStore.frosted = false; // 故意关掉，验证走 MIUIX 时会被打开
    });
  });

  it('全新安装 + 默认策略 MIUIX → MIUIX 且打开磨砂', () => {
    jest.mocked(freshInstallThemeStyle).mockReturnValue('rounded');
    uiStore.applyDeviceThemeDefaultOnce();
    expect(uiStore.themeStyle).toBe('rounded');
    expect(uiStore.frosted).toBe(true);
    expect(uiStore.deviceThemeDefaultApplied).toBe(true);
    expect(freshInstallThemeStyle).toHaveBeenCalledTimes(1);
  });

  it('策略函数若返回液态玻璃，store 仍照设且不动磨砂（防御性用例）', () => {
    // 2026-11-15 起默认策略恒定返回 rounded；此用例只保证 store 不擅自拦截
    // 将来可能恢复的策略，也不该在液态玻璃下强行打开磨砂。
    jest.mocked(freshInstallThemeStyle).mockReturnValue('liquid-glass');
    uiStore.applyDeviceThemeDefaultOnce();
    expect(uiStore.themeStyle).toBe('liquid-glass');
    expect(uiStore.frosted).toBe(false);
  });

  it('已装实例（已同意协议）完全不改动风格，也不读默认策略', () => {
    runInAction(() => {
      uiStore.disclaimerAccepted = true;
    });
    uiStore.applyDeviceThemeDefaultOnce();
    expect(uiStore.themeStyle).toBe('liquid-glass');
    expect(uiStore.frosted).toBe(false);
    expect(uiStore.deviceThemeDefaultApplied).toBe(true);
    expect(freshInstallThemeStyle).not.toHaveBeenCalled();
  });

  it('只跑一次，之后用户手动改的风格不会被覆盖', () => {
    jest.mocked(freshInstallThemeStyle).mockReturnValue('rounded');
    uiStore.applyDeviceThemeDefaultOnce();
    uiStore.setThemeStyle('standard');
    uiStore.applyDeviceThemeDefaultOnce();
    expect(uiStore.themeStyle).toBe('standard');
    expect(freshInstallThemeStyle).toHaveBeenCalledTimes(1);
  });

  it('出厂默认值迁移同样是 MIUIX + 磨砂', () => {
    runInAction(() => {
      uiStore.uiDefaultsApplied = false;
      uiStore.themeStyle = 'liquid-glass';
      uiStore.frosted = false;
      uiStore.colorScheme = 'dark';
    });
    uiStore.applyUiDefaultsOnce();
    expect(uiStore.themeStyle).toBe('rounded');
    expect(uiStore.frosted).toBe(true);
    expect(uiStore.colorScheme).toBe('light');
    expect(uiStore.uiDefaultsApplied).toBe(true);
  });
});
