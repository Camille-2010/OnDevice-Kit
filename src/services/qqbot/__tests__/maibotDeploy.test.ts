import * as RNFS from '@dr.pogodin/react-native-fs';

import {
  ADAPTER_CONFIG_TOML,
  ADAPTER_CONTAINER_PATH,
  ADAPTER_URL,
  ADAPTER_VERSION,
  MAI_INSTANCE_DIR,
  MAI_MODEL_NAME,
  MAI_START_CMD,
  MAI_VENV,
  MAIBOT_VERSION,
  PIP_INDEX_URLS,
  buildAdapterInstalledCommand,
  buildBotConfigToml,
  buildInstallAdapterCommand,
  buildInstallMaiBotCommand,
  buildMaiInstalledCommand,
  buildModelCatalogToml,
  buildWriteModelCatalogCommand,
  buildModelConfigToml,
  buildWriteAdapterConfigCommand,
  buildWriteBotConfigCommand,
  adapterPath,
  adapterPublicPath,
  buildWriteModelConfigCommand,
  isExpectedVersion,
  isAdapterZipUsable,
  isYes,
  maiOverallPercent,
  tomlString,
} from '../maibotDeploy';

jest.mock('@dr.pogodin/react-native-fs', () => ({
  DocumentDirectoryPath: '/data/user/0/test/files',
  DownloadDirectoryPath: '/sdcard/Download',
  stat: jest.fn(),
  read: jest.fn(),
  exists: jest.fn(),
  unlink: jest.fn(),
  mkdir: jest.fn(),
  copyFile: jest.fn(),
  downloadFile: jest.fn(),
}));

describe('maibotDeploy 纯逻辑', () => {
  it('版本锁定在已验证的组合', () => {
    expect(MAIBOT_VERSION).toBe('1.4.8');
    expect(ADAPTER_VERSION).toBe('1.3.3');
    expect(ADAPTER_URL).toContain('Mai-with-u/MaiBot-SnowLuma-Adapter');
    expect(ADAPTER_URL).toContain('v1.3.3');
  });

  it('适配器运行时资源在 App 私有目录，公共 Download 只作导入入口', () => {
    expect(adapterPath()).toContain('/qqbot/home/res/qqbot-snowluma-adapter.zip');
    expect(ADAPTER_CONTAINER_PATH).toBe(
      '/root/home/res/qqbot-snowluma-adapter.zip',
    );
    expect(adapterPublicPath()).toBe(
      '/sdcard/Download/qqbot-snowluma-adapter.zip',
    );
  });

  it('TOML 字符串转义引号与反斜杠，防止注入', () => {
    expect(tomlString('https://api.example.com/v1')).toBe(
      '"https://api.example.com/v1"',
    );
    expect(tomlString('sk-"x"\\y')).toBe('"sk-\\"x\\"\\\\y"');
    expect(tomlString('a\nb')).toBe('"a\\nb"');
  });

  it('bot_config 只写 [bot] 段，不手写 [inner] 版本（1.4.8 由程序维护）', () => {
    const toml = buildBotConfigToml({qqAccount: '123456'});
    expect(toml).toContain('platform = "qq"');
    expect(toml).toContain('qq_account = "123456"');
    expect(toml).toContain('nickname = "麦麦"');
    expect(toml).not.toContain('[inner]');
    expect(toml).not.toContain('version =');
  });

  it('bot_config 自定义昵称生效', () => {
    const toml = buildBotConfigToml({qqAccount: '1', nickname: '小助手'});
    expect(toml).toContain('nickname = "小助手"');
  });

  it('model_catalog 定义 provider + model（1.4.8 写在 host/，不在 model_config）', () => {
    const toml = buildModelCatalogToml({
      baseUrl: 'https://api.example.com/v1',
      apiKey: 'sk-test',
      modelId: 'gpt-4o-mini',
    });
    expect(toml).toContain('[[api_providers]]');
    expect(toml).toContain('base_url = "https://api.example.com/v1"');
    expect(toml).toContain('api_key = "sk-test"');
    expect(toml).toContain('[[models]]');
    expect(toml).toContain('model_identifier = "gpt-4o-mini"');
    expect(toml).toContain(`name = "${MAI_MODEL_NAME}"`);
    expect(toml).not.toContain('[inner]');
    // 写文件命令落到 host/model_catalog.toml
    expect(buildWriteModelCatalogCommand({baseUrl: 'x', apiKey: 'y', modelId: 'z'})).toContain(
      '/host/model_catalog.toml',
    );
  });

  it('model_config 只写任务分配，必填任务指向同一模型，无多模态能力留空', () => {
    const toml = buildModelConfigToml({
      baseUrl: 'https://api.example.com/v1',
      apiKey: 'sk-test',
      modelId: 'gpt-4o-mini',
    });
    // 不再包含 provider/models/inner
    expect(toml).not.toContain('[[api_providers]]');
    expect(toml).not.toContain('[[models]]');
    expect(toml).not.toContain('[inner]');
    // 必填 + 常用任务
    for (const task of [
      'replyer',
      'planner',
      'utils',
      'memory',
      'fast_model',
      'learner',
    ]) {
      expect(toml).toContain(`[model_task_config.${task}]`);
    }
    expect((toml.match(/model_list = \["qqbot-model"\]/g) || []).length).toBe(6);
    // 没有多模态/语音模型：对应任务留空，不误指文字模型
    expect(toml).toMatch(/\[model_task_config\.vlm\][\s\S]*?model_list = \[\]/);
    expect(toml).toMatch(/\[model_task_config\.voice\][\s\S]*?model_list = \[\]/);
  });

  it('写文件命令用 heredoc，不展开 shell 变量', () => {
    const cmd = buildWriteBotConfigCommand({qqAccount: '1'});
    expect(cmd).toContain("<<'QQBOT_BOT_EOF'");
    expect(cmd).toContain('/config/bot_config.toml');
    expect(buildWriteModelConfigCommand({
      baseUrl: 'x',
      apiKey: 'y',
      modelId: 'z',
    })).toContain("<<'QQBOT_MODEL_EOF'");
    expect(buildWriteAdapterConfigCommand()).toContain("<<'QQBOT_ADAPTER_EOF'");
  });

  it('适配器配置必须 [plugin] enabled 并连 NapCat 正向 WS 3001', () => {
    // 缺 enabled=true 适配器永不连接：麦麦起来了但 @ 永远不回。
    expect(ADAPTER_CONFIG_TOML).toContain('[plugin]');
    expect(ADAPTER_CONFIG_TOML).toContain('enabled = true');
    expect(ADAPTER_CONFIG_TOML).toContain('client_type = "auto"');
    expect(ADAPTER_CONFIG_TOML).toContain('server = "127.0.0.1"');
    expect(ADAPTER_CONFIG_TOML).toContain('port = 3001');
    expect(ADAPTER_CONFIG_TOML).toContain('token = ""');
  });

  it('安装 MaiBot 用 apt Python + venv + 国内 pip 源，带源回退', () => {
    const cmd = buildInstallMaiBotCommand();
    expect(cmd).toContain('python3-venv');
    expect(cmd).toContain(`python3 -m venv ${MAI_VENV}`);
    // PyPI 发行名是 MaiBot（与官方 pip install MaiBot==1.4.8 一致）
    expect(cmd).toContain('MaiBot==1.4.8');
    expect(cmd).toContain('pypi.tuna.tsinghua.edu.cn');
    expect(cmd).toContain('mirrors.aliyun.com');
    expect(cmd).toContain(' || ');
    expect(cmd).toContain('for i in 1 2 3');
    // arm64 缺 wheel 时会退回源码编译，必须有编译器
    expect(cmd).toContain('build-essential');
    expect(cmd).toContain('python3-dev');
    // apt update 假成功 hardening
    expect(cmd).toContain('var/lib/apt/lists/*_Packages*');
    expect(cmd).toContain('apt-cache policy python3-venv');
    expect(cmd).toContain('exit 3');
    // 回归护栏 1：镜像 fallback 用真 for 循环，break 必须生效
    expect(cmd).toMatch(/for MIRROR in[^\n]+do[\s\S]*UPDATE_OK=1; break; fi[\s\S]*\ndone/);
    // 回归护栏 2：apt 全失败不能被 sleep 冲成 0，且必须真查 dpkg 包状态
    expect(cmd).toContain('DEPS_OK=1');
    expect(cmd).toContain('test "$DEPS_OK" = 1 || exit 4');
    expect(cmd).toContain("dpkg-query -W -f='${Status}' python3-venv");
    expect(cmd).toContain("dpkg-query -W -f='${Status}' build-essential");
    expect(cmd).not.toContain('python3 -c "import sys; sys.exit(0)"');
    // 真机 2026-11-28：dpkg 半配置状态会让 apt install 反复报 interrupted，
    // MaiBot 是独立安装路径（可能不重跑一体机 deps），必须自己先修复。
    expect(cmd).toContain('dpkg --configure -a');
    expect(cmd).toContain('DEBIAN_FRONTEND=noninteractive');
    expect(cmd.indexOf('dpkg --configure -a')).toBeLessThan(cmd.indexOf('UPDATE_OK=0'));
  });

  it('安装适配器从 App 私有 /root/home/res 解压并装 silk-python', () => {
    const cmd = buildInstallAdapterCommand();
    expect(cmd).toContain('/root/home/res/qqbot-snowluma-adapter.zip');
    expect(cmd).not.toContain('/sdcard/Download');
    expect(cmd).toContain('unzip');
    expect(cmd).toContain(`MaiBot-SnowLuma-Adapter-1.3.3`);
    expect(cmd).toContain(`${MAI_INSTANCE_DIR}/plugins/MaiBot-SnowLuma-Adapter`);
    expect(cmd).toContain('silk-python');
    // 回归护栏：silk-python 必须双源 fallback，且用括号包住——
    // 单源时清华挂掉整份 MaiBot 装不上；裸 `||` 结合顺序错误会让失败被掩盖。
    expect(cmd).toContain(`PIP_INDEX_URL=${PIP_INDEX_URLS[0]}`);
    expect(cmd).toContain(`PIP_INDEX_URL=${PIP_INDEX_URLS[1]}`);
    expect(cmd).toMatch(/\( PIP_INDEX_URL=[^)]+silk-python[^)]*\|\| PIP_INDEX_URL=[^)]+silk-python[^)]*\)/);
  });

  it('启动命令 cd 到实例目录再 run（1.4.8 无 --directory 参数）', () => {
    // 官方文档：在实例目录执行 `maibot run`；传 --directory 会被 argparse 拒绝。
    expect(MAI_START_CMD).toContain(`cd ${MAI_INSTANCE_DIR}`);
    expect(MAI_START_CMD).toContain(`${MAI_VENV}/bin/maibot run`);
    expect(MAI_START_CMD).not.toContain('--directory');
  });

  it('安装探测命令检查可执行文件与插件入口', () => {
    expect(buildMaiInstalledCommand()).toContain('test -x');
    expect(buildAdapterInstalledCommand()).toContain('plugin.py');
  });

  it('版本与 yes/no 判定只看成功输出', () => {
    expect(isExpectedVersion({code: 0, stdout: 'MaiBot 1.4.8', stderr: '', timedOut: false})).toBe(true);
    expect(isExpectedVersion({code: 1, stdout: '1.4.8', stderr: '', timedOut: false})).toBe(false);
    expect(isYes({code: 0, stdout: 'yes\n', stderr: '', timedOut: false})).toBe(true);
    expect(isYes({code: 0, stdout: 'no', stderr: '', timedOut: false})).toBe(false);
  });

  it('半包 / 坏包 zip 不复用：大小不足或魔数不对都判不可用', async () => {
    (RNFS.stat as jest.Mock).mockResolvedValueOnce({size: 50 * 1024});
    expect(await isAdapterZipUsable('/x.zip')).toBe(false);

    (RNFS.stat as jest.Mock).mockResolvedValueOnce({size: 400 * 1024});
    (RNFS.read as jest.Mock).mockResolvedValueOnce('PGh0bWw+'); // HTML 错误页
    expect(await isAdapterZipUsable('/x.zip')).toBe(false);

    (RNFS.stat as jest.Mock).mockResolvedValueOnce({size: 400 * 1024});
    (RNFS.read as jest.Mock).mockResolvedValueOnce('UEsDBB'); // zip 魔数 PK
    expect(await isAdapterZipUsable('/x.zip')).toBe(true);
  });

  it('stat/read 异常时判不可用（触发重下，不误用坏包）', async () => {
    (RNFS.stat as jest.Mock).mockRejectedValueOnce(new Error('gone'));
    expect(await isAdapterZipUsable('/x.zip')).toBe(false);
  });

  it('阶段进度单调递增且封顶', () => {
    expect(maiOverallPercent('idle')).toBe(0);
    expect(maiOverallPercent('download-adapter')).toBeLessThan(
      maiOverallPercent('install-python'),
    );
    expect(maiOverallPercent('install-python')).toBeLessThan(
      maiOverallPercent('install-adapter'),
    );
    expect(maiOverallPercent('done')).toBe(100);
    expect(maiOverallPercent('write-config', 5)).toBeLessThanOrEqual(100);
  });
});
