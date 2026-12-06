/**
 * OneBot access_token（2026-12-05 安全加固）单测：URL 拼接 / 配置注入 / 启动前重写命令。
 */
import {withOneBotToken, redactOneBotToken} from '../onebot';
import {
  buildOneBotTokenConfigCommand,
  withOneBotTokenConfig,
} from '../onebotToken';
import {buildSyncAdapterTokenCommand} from '../maibotDeploy';

const TOKEN = 'a'.repeat(48);

describe('OneBot access_token', () => {
  it('把 token 作为查询参数带上，且不重复带', () => {
    expect(withOneBotToken('ws://127.0.0.1:3001', TOKEN)).toBe(
      `ws://127.0.0.1:3001?access_token=${TOKEN}`,
    );
    expect(withOneBotToken('ws://10.0.0.2:3001?x=1', TOKEN)).toBe(
      `ws://10.0.0.2:3001?x=1&access_token=${TOKEN}`,
    );
    // 用户自填的地址已带 token → 原样返回；空 token → 原样返回
    expect(withOneBotToken('ws://h:1?access_token=mine', TOKEN)).toBe(
      'ws://h:1?access_token=mine',
    );
    expect(withOneBotToken('ws://h:1', '')).toBe('ws://h:1');
  });

  it('日志脱敏会去掉 access_token', () => {
    expect(redactOneBotToken(`ws://127.0.0.1:3001?access_token=${TOKEN}`)).toBe(
      'ws://127.0.0.1:3001',
    );
    expect(redactOneBotToken(`ws://h:1?a=1&access_token=${TOKEN}&b=2`)).toBe(
      'ws://h:1?a=1&b=2',
    );
  });

  it('给配置里每个 WS 服务端填 token，不改入参、不覆盖已有 token', () => {
    const base = {
      network: {
        websocketServers: [
          {name: 'a', token: ''},
          {name: 'b', token: 'keep'},
          {name: 'c'},
        ],
      },
    };
    const out = withOneBotTokenConfig(base, TOKEN);
    expect(out.network.websocketServers[0].token).toBe(TOKEN);
    expect(out.network.websocketServers[1].token).toBe('keep');
    expect(out.network.websocketServers[2].token).toBe(TOKEN);
    expect(base.network.websocketServers[0].token).toBe('');
  });

  it('启动前重写命令：合法配置 → heredoc 写文件且带 token', () => {
    const cmd = buildOneBotTokenConfigCommand(
      JSON.stringify({network: {websocketServers: [{name: 'ws-local', token: ''}]}}),
    );
    expect(cmd).toContain("cat > /opt/napcat-install/napcat/config/onebot11.json <<'QQBOT_EOF'");
    const json = JSON.parse(cmd.split('\n')[1]);
    expect(json.network.websocketServers[0].token).toMatch(/^[0-9a-f]{48}$/);
  });

  it('入参缺失/非法时是空操作命令（deploy 被 mock 的单测环境）', () => {
    expect(buildOneBotTokenConfigCommand()).toBe('true');
    expect(buildOneBotTokenConfigCommand(undefined)).toBe('true');
    expect(buildOneBotTokenConfigCommand('not json')).toBe('true');
    expect(buildOneBotTokenConfigCommand('[1]')).toBe('true');
  });
});

describe('MaiBot 适配器 token 同步命令', () => {
  it('只改 token 一行，其余配置保留', () => {
    const cmd = buildSyncAdapterTokenCommand(TOKEN);
    expect(cmd).toContain('sed -i');
    expect(cmd).toContain(`token = "${TOKEN}"`);
    expect(cmd).toContain('/opt/maibot-instance/plugins/MaiBot-SnowLuma-Adapter/config.toml');
    expect(cmd.endsWith('|| true')).toBe(true);
  });

  it('非法 token → 空操作命令', () => {
    expect(buildSyncAdapterTokenCommand('"; rm -rf /')).toBe('true');
    expect(buildSyncAdapterTokenCommand('')).toBe('true');
  });
});
