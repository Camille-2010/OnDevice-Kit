/**
 * OneBot 本机 WebSocket 的 access_token（2026-12-05 安全加固）。
 *
 * 背景：NapCat 的正向 WS 监听在 127.0.0.1:3001，PRoot 不做网络隔离，
 * 回环地址是整台手机共享的 —— 配置里 token 又是空串，等于手机上任何
 * 有 INTERNET 权限的应用都能连上来，以用户的 QQ 身份收发消息。
 *
 * 做法：每台设备生成一个随机 token，三处同时使用：
 *   ① NapCat 服务端 onebot11.json 的 websocketServers[].token；
 *   ② App 自己的 OneBotClient（连接时带 `?access_token=`）；
 *   ③ MaiBot 适配器的 config.toml `token`。
 * 三处都从同一个持久化值取，用户无感知、界面上没有任何变化。
 *
 * 兼容：服务端 token 为空（老环境）时 NapCat 不校验客户端 token，
 * 所以客户端「总是带上」不会连不上老环境；老环境在下次启动机器人时
 * 会被重写配置（见 QqBotStore.startBot），之后转为强制校验。
 *
 * ⚠️ 本模块不 import deploy.ts / maibotDeploy.ts：那两个模块被多个 store
 * 单测 jest.mock 掉了，反向依赖会让 mock 里的缺失导出在运行时变成
 * undefined。这里只接收配置内容作为参数。
 */
import {MMKV} from 'react-native-mmkv';

const TOKEN_MMKV_ID = 'qqbot-onebot-token';
const TOKEN_KEY = 'access_token';
const TOKEN_BYTES = 24;

/** NapCat 的 onebot11.json 在容器内的路径（与 deploy.ts 的 buildWriteConfigCommand 一致）。 */
export const ONEBOT_CONFIG_CONTAINER_PATH =
  '/opt/napcat-install/napcat/config/onebot11.json';

let mmkv: MMKV | null = null;

function getMmkv(): MMKV | null {
  if (mmkv) {
    return mmkv;
  }
  try {
    mmkv = new MMKV({id: TOKEN_MMKV_ID});
    return mmkv;
  } catch {
    // 无原生模块（单测/极端环境）：退回模块级内存态，重启后换一个 token。
    return null;
  }
}

function isHexToken(v: unknown): v is string {
  return typeof v === 'string' && /^[0-9a-f]{32,64}$/.test(v);
}

function generateToken(): string {
  const bytes = new Uint8Array(TOKEN_BYTES);
  const g: any = globalThis as any;
  if (g?.crypto?.getRandomValues) {
    g.crypto.getRandomValues(bytes);
  } else {
    // 正式包在 index.js 顶层注入了 react-native-get-random-values，走不到这里；
    // 留兜底只为不让「启动机器人」在缺 CSPRNG 的环境里直接失败。
    for (let i = 0; i < bytes.length; i++) {
      bytes[i] = Math.floor(Math.random() * 256);
    }
  }
  return Array.from(bytes, b => b.toString(16).padStart(2, '0')).join('');
}

/** 当前设备的 OneBot access_token（首次调用时生成并持久化）。 */
export function getOneBotToken(): string {
  let cached: string | undefined;
  try {
    cached = getMmkv()?.getString(TOKEN_KEY);
  } catch {
    cached = undefined;
  }
  if (isHexToken(cached)) {
    return cached;
  }
  const token = generateToken();
  try {
    getMmkv()?.set(TOKEN_KEY, token);
  } catch {
    // 存不下来就只在本次进程内有效
  }
  return token;
}

/**
 * 给 onebot11.json 配置对象里的每个 WS 服务端填上 token（返回新对象，不改入参）。
 * 已经填了 token 的条目原样保留。
 */
export function withOneBotTokenConfig<T extends object>(config: T, token: string): T {
  const copy = JSON.parse(JSON.stringify(config)) as T;
  const servers = (copy as any)?.network?.websocketServers;
  if (Array.isArray(servers)) {
    for (const s of servers) {
      if (s && typeof s === 'object' && !s.token) {
        s.token = token;
      }
    }
  }
  return copy;
}

/**
 * 「重写 onebot11.json（带 token）」的 shell 命令，幂等。
 * 启动机器人前执行一次，让老环境也拿到 token。
 * 入参不是合法的配置 JSON 时返回空操作命令 `true` —— 调用方把它接在
 * `a && b && 本命令` 的末尾，单测里 deploy 模块被 mock、常量缺失也不会炸。
 */
export function buildOneBotTokenConfigCommand(baseConfigJson?: string): string {
  if (typeof baseConfigJson !== 'string' || baseConfigJson[0] !== '{') {
    return 'true';
  }
  let cfg: unknown;
  try {
    cfg = JSON.parse(baseConfigJson);
  } catch {
    return 'true';
  }
  if (!cfg || typeof cfg !== 'object') {
    return 'true';
  }
  const json = JSON.stringify(withOneBotTokenConfig(cfg as object, getOneBotToken()));
  // token 只会是十六进制，JSON 里不会出现结束标记，heredoc 安全。
  return `cat > ${ONEBOT_CONFIG_CONTAINER_PATH} <<'QQBOT_EOF'\n${json}\nQQBOT_EOF`;
}
