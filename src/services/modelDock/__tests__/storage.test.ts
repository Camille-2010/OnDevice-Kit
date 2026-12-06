const mockKeychain = new Map<string, string>();

jest.mock('react-native-keychain', () => ({
  getGenericPassword: jest.fn(async ({service}: {service: string}) => {
    const password = mockKeychain.get(service);
    return password === undefined ? false : {service, username: 'keys', password};
  }),
  setGenericPassword: jest.fn(
    async (_username: string, password: string, {service}: {service: string}) => {
      mockKeychain.set(service, password);
      return true;
    },
  ),
  resetGenericPassword: jest.fn(async ({service}: {service: string}) => {
    return mockKeychain.delete(service);
  }),
}));

jest.mock('react-native-mmkv', () => ({
  MMKV: jest.fn().mockImplementation(() => ({
    getAllKeys: () => [],
    getString: () => undefined,
    delete: jest.fn(),
  })),
}));

import * as Keychain from 'react-native-keychain';
import {
  readAllEngineKeys,
  readEngineKey,
  writeEngineKey,
} from '../storage';

describe('Model Dock 密钥账号隔离', () => {
  beforeEach(() => {
    mockKeychain.clear();
    jest.clearAllMocks();
  });
  it('不同云端账号不能读到彼此本地密钥', async () => {
    writeEngineKey('engine-a', 'secret-a', 'uid-a');
    expect(await readAllEngineKeys('uid-a')).toEqual({'engine-a': 'secret-a'});

    expect(await readAllEngineKeys('uid-b')).toEqual({});
    expect(readEngineKey('engine-a', 'uid-b')).toBe('');

    writeEngineKey('engine-b', 'secret-b', 'uid-b');
    expect(await readAllEngineKeys('uid-b')).toEqual({'engine-b': 'secret-b'});
    expect(await readAllEngineKeys('uid-a')).toEqual({'engine-a': 'secret-a'});
  });

  it('退出登录后不暴露上一个账号的密钥', async () => {
    writeEngineKey('engine-a', 'secret-a', 'uid-a');
    await readAllEngineKeys('uid-a');

    expect(await readAllEngineKeys('')).toEqual({});
    expect(readEngineKey('engine-a', '')).toBe('');
  });

  it('新账号条目持久化失败时保留旧全局密钥', async () => {
    mockKeychain.set('model-dock-keys', JSON.stringify({'engine-a': 'legacy'}));
    (Keychain.setGenericPassword as jest.Mock).mockRejectedValueOnce(
      new Error('keychain write failed'),
    );
    let storage: typeof import('../storage');
    jest.isolateModules(() => {
      storage = require('../storage');
    });

    await storage!.readAllEngineKeys('uid-a');

    expect(Keychain.resetGenericPassword).not.toHaveBeenCalled();
    expect(mockKeychain.get('model-dock-keys')).toBe(
      JSON.stringify({'engine-a': 'legacy'}),
    );
  });

  it('预加载期间清除密钥不会被旧值重新填回', async () => {
    let resolveGet!: (value: any) => void;
    (Keychain.getGenericPassword as jest.Mock).mockImplementationOnce(
      () =>
        new Promise(resolve => {
          resolveGet = resolve;
        }),
    );
    let storage: typeof import('../storage');
    jest.isolateModules(() => {
      storage = require('../storage');
    });

    expect(storage!.readEngineKey('engine-a', 'uid-race')).toBe('');
    storage!.writeEngineKey('engine-a', '', 'uid-race');
    resolveGet({
      service: 'model-dock-keys:uid-race',
      username: 'keys',
      password: JSON.stringify({'engine-a': 'old-secret'}),
    });

    await expect(storage!.readAllEngineKeys('uid-race')).resolves.toEqual({});
  });
});
