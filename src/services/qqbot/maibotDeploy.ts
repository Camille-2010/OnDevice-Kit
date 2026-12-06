/**
 * QQ 机器人「完整版」—— MaiBot 部署服务。
 *
 * 复用一体机已经跑通的底座（Ubuntu + Linux QQ + NapCat），在容器里再装：
 *   Python 3.12（Ubuntu 24.04 自带）+ venv + MaiBot 1.4.8 + SnowLuma 适配器 v1.3.3
 * 让 MaiBot 通过 OneBot v11 正向 WS 连 NapCat:3001，替用户自己的 API 回答 QQ 消息。
 *
 * ## 版本来源（2026-11-26 实测，别随手改）
 *
 * - MaiBot：PyPI 最新 1.4.8，官方 GitHub release 也是 v1.4.8，二者一致。
 * - 适配器：官方仓库 v1.3.3 的 manifest 声明 host_application 1.4.4~1.4.99，
 *   正好覆盖 MaiBot 1.4.8；而 qqbot-termux 离线包里那个 v1.1.13 只支持到 1.3.99，
 *   配 1.4.8 会崩，所以必须从官方仓库单独下载 v1.3.3，不能用离线包内的旧适配器。
 * - 配置里的 `[inner] version`（bot_config 8.x / model_config 1.17.x）是**配置格式
 *   版本**，不是程序版本。MaiBot 1.4.8 声明 8.16.37 / 1.17.30，加载旧配置时
 *   会自动升级。因此从零写配置时直接用当前版本号即可，不存在「版本不匹配」。
 *
 * ## 为什么不把运行时塞进 APK
 *
 * Python/venv/pip 依赖在手机上安装（约 300MB），适配器 zip 只有 380KB，
 * Ubuntu rootfs 与 QQ deb 由一体机底座负责。APK 体积不变。
 *
 * ## 与一体机互斥
 *
 * NapCat 的 WS:3001 同一时刻只能被一个大脑消费。互斥判定放在 QqBotStore，
 * 本文件只负责「装 / 起 / 停」MaiBot 长驻会话，不碰 OneBotClient。
 */

import * as RNFS from '@dr.pogodin/react-native-fs';

import {withDownloadLock} from '../downloads/downloadGuard';
import {getOneBotToken} from './onebotToken';
import {execQq, type QqExecResult} from './native';

// ───────────────────────────── 版本与路径 ─────────────────────────────

export const MAIBOT_VERSION = '1.4.8';
export const ADAPTER_VERSION = '1.3.3';

/** 官方适配器源码 zip（380KB，无 release asset，用 codeload 标签包）。 */
export const ADAPTER_URL =
  'https://codeload.github.com/Mai-with-u/MaiBot-SnowLuma-Adapter/zip/refs/tags/v' +
  ADAPTER_VERSION;

/** 实例目录：config / plugins / data / logs 都在这里。 */
export const MAI_INSTANCE_DIR = '/opt/maibot-instance';
export const MAI_VENV = '/opt/maibot-venv';
/** 长驻会话 id，和 NapCat 的 'napcat-qq' 分开。 */
export const MAI_SESSION_ID = 'maibot';
/** 容器内 MaiBot 日志（长驻会话输出也会进 onSessionOutput）。 */
export const MAI_LOG_PATH = `${MAI_INSTANCE_DIR}/logs/maibot.log`;

/** PyPI 国内源：清华 / 阿里依次尝试。 */
export const PIP_INDEX_URLS = [
  'https://pypi.tuna.tsinghua.edu.cn/simple',
  'https://mirrors.aliyun.com/pypi/simple/',
];

/**
 * App 私有 QQ 目录（与 PRootModule.kt 的 filesDir/qqbot/home 同一个物理目录）。
 * 公共 Download 在 targetSdk 36 下不能被 native/容器直读，只保留为手动导入入口。
 */
const QQBOT_DIR = `${RNFS.DocumentDirectoryPath}/qqbot`;
const QQBOT_HOME_DIR = `${QQBOT_DIR}/home`;
const QQBOT_RES_DIR = `${QQBOT_HOME_DIR}/res`;
const QQBOT_CONTAINER_RES_DIR = '/root/home/res';

/** 运行时 zip 路径（私有目录）。 */
export function adapterPath(): string {
  return `${QQBOT_RES_DIR}/qqbot-snowluma-adapter.zip`;
}

/** 公共 Download 仅作为手动导入入口，复制成功后改用 adapterPath()。 */
export function adapterPublicPath(): string {
  return `${RNFS.DownloadDirectoryPath}/qqbot-snowluma-adapter.zip`;
}

/** 适配器 zip 在容器内的路径（由 /root/home bind 过来）。 */
export const ADAPTER_CONTAINER_PATH = `${QQBOT_CONTAINER_RES_DIR}/qqbot-snowluma-adapter.zip`;

/** 确保私有资源目录存在。 */
async function ensureAdapterDir(): Promise<void> {
  for (const dir of [QQBOT_DIR, QQBOT_HOME_DIR, QQBOT_RES_DIR]) {
    try {
      await RNFS.mkdir(dir);
    } catch {
      /* 已存在 */
    }
  }
}

/** 把用户放进公共 Download 的 zip 复制到私有目录；失败则走自动下载。 */
async function importPublicAdapter(): Promise<boolean> {
  const src = adapterPublicPath();
  const dst = adapterPath();
  if (!(await isAdapterZipUsable(src))) {
    return false;
  }
  try {
    await ensureAdapterDir();
    await RNFS.copyFile(src, dst);
    return await isAdapterZipUsable(dst);
  } catch {
    return false;
  }
}

// ───────────────────────────── 配置生成（纯函数） ─────────────────────────────

/** 转义 TOML 基本字符串：反斜杠、双引号与控制字符。 */
export function tomlString(value: string): string {
  const escaped = String(value ?? '')
    .replace(/\\/g, '\\\\')
    .replace(/"/g, '\\"')
    .replace(/\r/g, '\\r')
    .replace(/\n/g, '\\n')
    .replace(/\t/g, '\\t');
  return `"${escaped}"`;
}

/**
 * 历史版本号常量，仅保留给旧测试/外部引用；1.4.8 起**不再写入配置文件**。
 * 官方文档明确：`[inner]` 段由程序自动维护，不要手写。
 */
export const BOT_CONFIG_VERSION = '8.16.37';
export const MODEL_CONFIG_VERSION = '1.17.30';

export interface MaiBotBotConfigInput {
  qqAccount: string;
  nickname?: string;
}

/**
 * bot_config.toml：只写 `[bot]` 段。
 * 2026-11-28 对照官方文档修正：
 *  - `[inner]` 版本号由程序自动管理，手写会干扰升级/校验，已移除；
 *  - `qq_account` 必须与适配器实际登录号完全一致，否则麦麦会把自己的消息当别人的。
 */
export function buildBotConfigToml(input: MaiBotBotConfigInput): string {
  const nickname = (input.nickname || '麦麦').trim() || '麦麦';
  return [
    '[bot]',
    'platform = "qq"',
    `qq_account = ${tomlString(input.qqAccount.trim())}`,
    `nickname = ${tomlString(nickname)}`,
    '',
  ].join('\n');
}

export interface MaiBotModelConfigInput {
  baseUrl: string;
  apiKey: string;
  modelId: string;
  /** 对外显示的模型名，供各任务引用。默认固定值，避免用户填特殊字符。 */
  modelName?: string;
}

/** 对外固定模型名：各 task 的 model_list 都指它，避免用户输入污染 TOML。 */
export const MAI_MODEL_NAME = 'qqbot-model';
export const MAI_PROVIDER_NAME = 'QQBotAPI';

/**
 * host/model_catalog.toml：工作区共享的服务商与模型定义。
 *
 * 2026-11-28 对照官方文档修正的关键点：MaiBot 1.4.x 把
 * `[[api_providers]]` / `[[models]]` 放在**工作区的 host/model_catalog.toml**，
 * 而不是每个 Bot 的 config/model_config.toml。之前写错文件会导致启动后
 * 找不到任何可用模型，表现为「麦麦能启动但永远不回复」。
 */
export function buildModelCatalogToml(input: MaiBotModelConfigInput): string {
  const base = input.baseUrl.trim();
  const key = input.apiKey.trim();
  const modelId = input.modelId.trim();
  return [
    '[[api_providers]]',
    `name = "${MAI_PROVIDER_NAME}"`,
    `base_url = ${tomlString(base)}`,
    `api_key = ${tomlString(key)}`,
    'client_type = "openai"',
    'auth_type = "bearer"',
    'model_list_endpoint = "/models"',
    'reasoning_parse_mode = "auto"',
    '',
    '[[models]]',
    'model_type = "llm"',
    `model_identifier = ${tomlString(modelId)}`,
    `name = "${MAI_MODEL_NAME}"`,
    `api_provider = "${MAI_PROVIDER_NAME}"`,
    'send_temperature = true',
    'force_stream_mode = false',
    'visual = false',
    '',
  ].join('\n');
}

/**
 * config/model_config.toml：只写**任务分配**（`[model_task_config.*]`）。
 * 服务商/模型定义在 host/model_catalog.toml；这里把必填任务（replyer/planner/utils）
 * 与常用任务指向同一个 LLM 模型。没有多模态/嵌入/语音模型，对应任务留空，
 * 调用方跳过该能力，不影响纯文字聊天。
 */
export function buildModelConfigToml(_input?: MaiBotModelConfigInput): string {
  const task = (
    name: string,
    maxTokens: number,
    temperature: number,
    timeout: number,
    modelList = `["${MAI_MODEL_NAME}"]`,
  ) =>
    [
      `[model_task_config.${name}]`,
      `model_list = ${modelList}`,
      `max_tokens = ${maxTokens}`,
      `temperature = ${temperature}`,
      'selection_strategy = "random"',
      `hard_timeout = ${timeout}.0`,
      '',
    ].join('\n');

  return [
    task('replyer', 8192, 1.0, 240),
    task('planner', 16384, 0.7, 180),
    task('utils', 8192, 0.5, 120),
    task('memory', 8192, 0.3, 240),
    task('fast_model', 8192, 0.3, 120),
    task('learner', 8192, 0.7, 120),
    // 没有对应能力的模型：留空（不自动回退，调用方跳过）
    task('vlm', 4096, 0.7, 240, '[]'),
    task('voice', 4096, 0.7, 120, '[]'),
  ].join('\n');
}

/**
 * OneBot 适配器（仓库名 MaiBot-SnowLuma-Adapter）的 config.toml。
 *
 * 2026-11-28 对照官方文档修正的关键点：
 *  1. **必须有 `[plugin] enabled = true`**——没有它适配器永不建立连接，
 *     表现就是「麦麦进程起来了、日志也正常，但群里 @ 永远不回复」。
 *     之前只写了 [client] 段，正是这个坑。
 *  2. `config_version` 与官方模板一致（"2.8.0"），不要乱改；
 *  3. `client_type = "auto"` 连接后自动识别 NapCat，比固定 napcat 更稳；
 *  4. 心跳/重连/超时按官方默认值显式写出，避免依赖隐式默认。
 * 其余 [chat_abilities]/[filters]/[notice]/[debug]/[mute] 段用程序默认值。
 */
export const ADAPTER_CONFIG_TOML = [
  '[plugin]',
  'enabled = true',
  'qq_face_parse_mode = "description"',
  'enable_text_face_conversion = false',
  'enable_text_at_conversion = false',
  'config_version = "2.8.0"',
  '',
  '[client]',
  'client_type = "auto"',
  'server = "127.0.0.1"',
  'port = 3001',
  'token = ""',
  'heartbeat_interval = 30.0',
  'reconnect_delay_sec = 5.0',
  'action_timeout_sec = 30.0',
  'connection_id = ""',
  '',
].join('\n');

/** 用 heredoc 写文件，避免引号/反斜杠转义问题。 */
export function buildWriteFileCommand(
  path: string,
  content: string,
  tag: string,
): string {
  return `cat > ${path} <<'${tag}'\n${content}\n${tag}`;
}

export function buildWriteBotConfigCommand(
  input: MaiBotBotConfigInput,
): string {
  return buildWriteFileCommand(
    `${MAI_INSTANCE_DIR}/config/bot_config.toml`,
    buildBotConfigToml(input),
    'QQBOT_BOT_EOF',
  );
}

export function buildWriteModelConfigCommand(
  input: MaiBotModelConfigInput,
): string {
  return buildWriteFileCommand(
    `${MAI_INSTANCE_DIR}/config/model_config.toml`,
    buildModelConfigToml(input),
    'QQBOT_MODEL_EOF',
  );
}

/** 写工作区共享模型目录 host/model_catalog.toml（provider + models）。 */
export function buildWriteModelCatalogCommand(
  input: MaiBotModelConfigInput,
): string {
  return buildWriteFileCommand(
    `${MAI_INSTANCE_DIR}/host/model_catalog.toml`,
    buildModelCatalogToml(input),
    'QQBOT_CATALOG_EOF',
  );
}

/**
 * @param token NapCat WS 的 access_token（2026-12-05 安全加固）。空串 = 模板原样。
 */
export function buildWriteAdapterConfigCommand(token: string = ''): string {
  const safeToken = /^[0-9a-f]{32,64}$/.test(token) ? token : '';
  const content = safeToken
    ? ADAPTER_CONFIG_TOML.replace('token = ""', `token = "${safeToken}"`)
    : ADAPTER_CONFIG_TOML;
  return buildWriteFileCommand(
    `${MAI_INSTANCE_DIR}/plugins/MaiBot-SnowLuma-Adapter/config.toml`,
    content,
    'QQBOT_ADAPTER_EOF',
  );
}

/**
 * 启动麦麦前，把 NapCat 当前的 access_token 同步进适配器配置（2026-12-05）。
 *
 * 场景：老用户已经部署过 MaiBot（config.toml 里 token 是空串）。升级后启动
 * 底座时 onebot11.json 被重写、NapCat 开始校验 token —— 这份旧配置不更新的话
 * 麦麦会被 NapCat 拒绝、连不上。只改 `token = ...` 这一行，其余配置原样保留
 * （适配器自己迁移过的字段不会被整份模板覆盖）。文件不存在时 `|| true` 不阻断。
 */
export function buildSyncAdapterTokenCommand(token: string = ''): string {
  const safeToken = /^[0-9a-f]{32,64}$/.test(token) ? token : '';
  if (!safeToken) {
    return 'true';
  }
  return (
    `sed -i 's/^token[[:space:]]*=.*$/token = "${safeToken}"/' ` +
    `${MAI_INSTANCE_DIR}/plugins/MaiBot-SnowLuma-Adapter/config.toml || true`
  );
}

// ───────────────────────────── 安装命令构造（纯函数） ─────────────────────────────

const APT =
  'apt-get -o Acquire::http::Timeout=20 -o Acquire::Retries=4 -o Acquire::ForceIPv4=true';

/**
 * 容器里禁止服务自启（chroot/proot 装包的经典坑，与 deploy.ts 同源）。
 *
 * PRoot 没有 systemd，包 postinst 的 `invoke-rc.d xxx start` 必然失败，
 * dpkg 会以 code 2 中断并留下 half-configured 状态；之后所有批次都只会
 * 重复报 "dpkg was interrupted"，真正的首错被盖掉。
 * 真机 2026-11-28：一体机第 1/4 批（ca-certificates/xvfb…）正是这样挂的。
 */
const POLICY_RCD =
  'printf "#!/bin/sh\\nexit 101\\n" > /usr/sbin/policy-rc.d 2>/dev/null; ' +
  'chmod +x /usr/sbin/policy-rc.d 2>/dev/null || true';

/**
 * apt 前的 dpkg 状态修复（2026-11-28 真机实锤，与 deploy.ts 同源）。
 * rootfs 持久化，上次部署被中断会留下 dpkg 半配置状态，
 * 之后 apt-get install 一律报 "dpkg was interrupted" 并重试同一个错。
 * 先 --configure -a 修复，再用 noninteractive 避免 debconf 卡住。
 */
const DPKG_PREPARE = [
  'export DEBIAN_FRONTEND=noninteractive',
  POLICY_RCD,
  // dpkg 数据库可写性兜底（2026-11-28 真机实锤，与 deploy.ts 同源）：
  // rootfs 里 /var/lib/dpkg 若丢了 owner 写位，dpkg 连 status-old 都创建不了。
  'mkdir -p /var/lib/dpkg/info /var/lib/dpkg/updates /var/lib/apt/lists/partial /var/cache/apt/archives/partial',
  'chmod -R a+rwX /var/lib/dpkg /var/lib/apt /var/cache/apt /etc/apt 2>/dev/null || true',
  'dpkg --configure -a >/dev/null 2>&1 || true',
].join('\n');

/** arm64 apt 镜像候选，与一体机 deploy.ts 一致。 */
export const APT_MIRRORS = [
  'http://mirrors.tuna.tsinghua.edu.cn/ubuntu-ports',
  'http://mirrors.aliyun.com/ubuntu-ports',
  'http://mirrors.ustc.edu.cn/ubuntu-ports',
  'http://ports.ubuntu.com/ubuntu-ports',
];

/**
 * 装 Python + venv + MaiBot。
 * Ubuntu 24.04 自带 Python 3.12，满足 MaiBot >=3.12，省掉 uv 下载解释器的 GitHub 依赖。
 * pip 走清华源，失败自动换阿里源。
 */
export function buildInstallMaiBotCommand(): string {
  // PyPI 上的发行名是 `MaiBot`（PEP 503 规范化后与小写等价，但这里与官方
  // 文档 `pip install MaiBot==1.4.8` 保持一致，避免个别镜像大小写敏感）。
  const pipInstall = (index: string) =>
    `PIP_INDEX_URL=${index} ${MAI_VENV}/bin/pip install --disable-pip-version-check MaiBot==${MAIBOT_VERSION}`;
  const pipChain = `${pipInstall(PIP_INDEX_URLS[0])} || ${pipInstall(PIP_INDEX_URLS[1])}`;
  // 与 deploy.ts 同源 hardening：
  // 1) apt update 退出码会假成功，必须真查索引；
  // 2) 镜像 fallback 用真 for 循环，break 生效，不误删已下好的索引；
  // 3) 安装重试全失败要显式 exit 1，不能被末尾 sleep 的 0 冲掉；
  // 4) 验证必须查 dpkg 包状态，不能只 `python3 -c import sys`（基础镜像自带
  //    python3，venv/build-essential 没装上也会"通过"）。
  const installPkgs =
    'python3 python3-venv python3-pip python3-dev build-essential unzip ca-certificates';
  const mirrorLoop = [
    `UPDATE_OK=0; for MIRROR in ${APT_MIRRORS.join(' ')}; do`,
    `  mkdir -p /etc/apt/sources.list.d`,
    `  printf "Types: deb\\nURIs: $MIRROR\\nSuites: noble noble-updates noble-security\\nComponents: main restricted universe multiverse\\nSigned-By: /usr/share/keyrings/ubuntu-archive-keyring.gpg\\n" > /etc/apt/sources.list.d/ubuntu.sources`,
    `  rm -f /etc/apt/sources.list`,
    `  rm -rf /var/lib/apt/lists/*`,
    `  ${APT} update >/dev/null 2>&1`,
    `  if ls /var/lib/apt/lists/*_Packages* >/dev/null 2>&1 && apt-cache policy python3-venv 2>/dev/null | grep -q 'Candidate: [0-9]'; then UPDATE_OK=1; break; fi`,
    `done`,
  ].join('\n');
  const verifyInstall = [
    // 重试前先自愈 dpkg：第一批失败后 dpkg 已中断，不修的话第 2、3 次
    // 只会重复 "dpkg was interrupted"，真正的首错永远看不到。
    `DEPS_OK=0; for i in 1 2 3; do ${APT} install -y --no-install-recommends ${installPkgs} && { DEPS_OK=1; break; }; chmod -R a+rwX /var/lib/dpkg 2>/dev/null || true; dpkg --configure -a >/dev/null 2>&1 || true; ${APT} install -y -f >/dev/null 2>&1 || true; sleep 3; done`,
    `test "$DEPS_OK" = 1 || exit 4`,
    `dpkg-query -W -f='\${Status}' python3-venv 2>/dev/null | grep -q '^install ok installed$' || exit 4`,
    `dpkg-query -W -f='\${Status}' build-essential 2>/dev/null | grep -q '^install ok installed$' || exit 4`,
  ].join('\n');
  // 各段用换行独立排列、每段自己管失败码。不要用 ' && ' 串 pipChain——
  // `venv && PIP1 || PIP2` 的结合顺序会让 venv 失败后仍去跑 PIP2（此时 pip
  // 路径还不存在），且双 pip 全失败也可能被判成功。括号+显式 exit 闭合。
  return [
    DPKG_PREPARE,
    mirrorLoop,
    'test "$UPDATE_OK" = 1 || { echo "所有 apt 镜像都拿不到包索引"; exit 3; }',
    verifyInstall,
    `python3 -m venv ${MAI_VENV} || exit 5`,
    `( ${pipChain} ) || exit 6`,
  ].join('\n');
}

/**
 * 装适配器：从 App 私有 /root/home/res 的 zip 解到 plugins 目录。
 * zip 顶层是 MaiBot-SnowLuma-Adapter-1.3.3/，解压后改名到固定目录。
 * silk-python 是适配器 manifest 声明的 Python 依赖，一并装上。
 */
export function buildInstallAdapterCommand(): string {
  // silk-python 与主体 MaiBot 一样走「清华→阿里」双源 fallback。
  // 之前只写清华一个源，源挂了这一步就失败、整份 MaiBot 装不上；
  // 括号保证两源全失败时这段返回非 0，被外层 run() 捕获报错，
  // 不会被前面 mkdir/unzip/mv 的成功掩盖（`&&` 链只看最后一段）。
  const silkInstall = (index: string) =>
    `PIP_INDEX_URL=${index} ${MAI_VENV}/bin/pip install --disable-pip-version-check 'silk-python>=0.2.8'`;
  const silkChain = `( ${silkInstall(PIP_INDEX_URLS[0])} || ${silkInstall(PIP_INDEX_URLS[1])} )`;
  return [
    `mkdir -p ${MAI_INSTANCE_DIR}/plugins`,
    `rm -rf ${MAI_INSTANCE_DIR}/plugins/MaiBot-SnowLuma-Adapter`,
    'rm -rf /tmp/qqbot-adapter && mkdir -p /tmp/qqbot-adapter',
    `unzip -q -o ${ADAPTER_CONTAINER_PATH} -d /tmp/qqbot-adapter`,
    `mv /tmp/qqbot-adapter/MaiBot-SnowLuma-Adapter-${ADAPTER_VERSION} ${MAI_INSTANCE_DIR}/plugins/MaiBot-SnowLuma-Adapter`,
    silkChain,
  ].join(' && ');
}

/** 初始化实例目录（config/data/logs/temp/plugins/host）。 */
export function buildInitInstanceCommand(): string {
  return [
    `mkdir -p ${MAI_INSTANCE_DIR}/config ${MAI_INSTANCE_DIR}/data ${MAI_INSTANCE_DIR}/logs ${MAI_INSTANCE_DIR}/temp ${MAI_INSTANCE_DIR}/plugins ${MAI_INSTANCE_DIR}/host`,
  ].join(' && ');
}

/**
 * 跑一次官方 `maibot init` 生成完整默认配置与目录结构（2026-11-28 对照文档补）。
 * 我们随后会用最小配置覆盖 bot_config / model_config 的必要字段，其余字段
 * 交给 init 生成的默认值，避免手写配置缺文件导致启动即报错。
 * `|| true`：老版本若没有 init 子命令也不阻断——手写配置仍能兜底。
 * `< /dev/null`：万一 init 里有交互提问，让它立刻读到 EOF 退出（走 || true），
 * 而不是在无人值守的容器里干等 2 分钟超时、把整份部署判失败。
 */
export function buildMaiInitCommand(): string {
  return (
    `cd ${MAI_INSTANCE_DIR} && ` +
    `${MAI_VENV}/bin/maibot init </dev/null >/dev/null 2>&1 || true`
  );
}

/**
 * 启动 MaiBot 长驻会话。
 *
 * 2026-11-28 对照官方文档（docs.maibot.chat/manual）修正：MaiBot 1.4.8 的
 * 启动方式就是「在实例目录执行 maibot run」，**没有 --directory 参数**。
 * 之前写成 `maibot run --directory <dir>`，1.4.8 的 argparse 会直接报
 * "unrecognized arguments" 退出，表现为「点启动麦麦立刻失败」。
 * 这里改成显式 cd 到实例目录再 run，与官方用法一致。
 */
export const MAI_START_CMD = `cd ${MAI_INSTANCE_DIR} && ${MAI_VENV}/bin/maibot run`;

/** 版本探测命令：确认装的是 1.4.8。 */
export const MAI_VERSION_CMD = `${MAI_VENV}/bin/maibot --version`;

/** 判断版本输出是否含期望版本（纯函数）。 */
export function isExpectedVersion(
  result: QqExecResult,
  version = MAIBOT_VERSION,
): boolean {
  return result.code === 0 && result.stdout.includes(version);
}

/** 判断 MaiBot 是否已安装（本机有 maibot 可执行文件）。 */
export function buildMaiInstalledCommand(): string {
  return `test -x ${MAI_VENV}/bin/maibot && echo yes || echo no`;
}

/** 判断适配器是否已装到实例目录。 */
export function buildAdapterInstalledCommand(): string {
  return `test -f ${MAI_INSTANCE_DIR}/plugins/MaiBot-SnowLuma-Adapter/plugin.py && echo yes || echo no`;
}

/** 通用：yes/no 输出判定。 */
export function isYes(result: QqExecResult): boolean {
  return result.code === 0 && /(^|\s)yes(\s|$)/.test(result.stdout);
}

// ───────────────────────────── 下载适配器 ─────────────────────────────

/** 适配器 zip 最小可信大小（实测约 380KB）。 */
export const ADAPTER_MIN_BYTES = 200 * 1024;

/**
 * 判断已落的 zip 是否可复用：大小够 + zip 魔数 'PK'（base64 前缀 'UEsD'）。
 * 该 RNFS.read 只支持 ascii/base64/utf8，故用 base64 读头 3 字节。
 */
export async function isAdapterZipUsable(path: string): Promise<boolean> {
  try {
    const st = await RNFS.stat(path);
    if (Number((st as {size?: number} | undefined)?.size) < ADAPTER_MIN_BYTES) {
      return false;
    }
    const head = await RNFS.read(path, 3, 0, 'base64');
    return String(head).startsWith('UEsD');
  } catch {
    return false;
  }
}

/** 下载适配器 zip 到 App 私有资源目录；已有完整文件直接复用。带 singleflight。 */
export async function downloadAdapter(
  onTick?: (ratio: number) => void,
): Promise<string> {
  const path = adapterPath();
  return withDownloadLock('qqbot-adapter', async () => {
    await ensureAdapterDir();
    // 不能只看 exists：上次下载中断留下的半包会被当成好包，
    // 部署时才在 unzip 阶段失败。查大小 + zip 魔数（PK）。
    let usable = await isAdapterZipUsable(path);
    if (!usable && (await importPublicAdapter())) {
      usable = await isAdapterZipUsable(path);
    }
    if (usable) {
      onTick?.(1);
      return path;
    }
    try {
      await RNFS.unlink(path);
    } catch {
      /* 本就不存在 */
    }
    const task = RNFS.downloadFile({
      fromUrl: ADAPTER_URL,
      toFile: path,
      connectionTimeout: 20000,
      readTimeout: 120000,
      progressDivider: 10,
      begin: () => onTick?.(0),
      progress: res => {
        const total = Number(res.contentLength) || 0;
        const written = Number(res.bytesWritten) || 0;
        onTick?.(total > 0 ? Math.min(1, written / total) : 0);
      },
    });
    const res = await task.promise;
    const status = Number(res.statusCode) || 0;
    const written = Number(res.bytesWritten) || 0;
    if (
      status >= 400 ||
      written < ADAPTER_MIN_BYTES ||
      !(await isAdapterZipUsable(path))
    ) {
      // 坏包清掉，下次不复用
      try {
        await RNFS.unlink(path);
      } catch {
        /* 本就不存在 */
      }
      throw new Error(
        `下载适配器失败（HTTP ${status}，${written} 字节，或内容不是有效 zip）`,
      );
    }
    onTick?.(1);
    return path;
  });
}

// ───────────────────────────── 部署编排 ─────────────────────────────

export type MaiDeployPhase =
  | 'idle'
  | 'download-adapter'
  | 'install-python'
  | 'install-adapter'
  | 'write-config'
  | 'done'
  | 'error';

export interface MaiDeployState {
  phase: MaiDeployPhase;
  percent: number;
  message: string;
}

const PHASE_WEIGHTS: Record<MaiDeployPhase, number> = {
  idle: 0,
  'download-adapter': 5,
  'install-python': 65,
  'install-adapter': 85,
  'write-config': 95,
  done: 100,
  error: 0,
};

/** 阶段 + 阶段内 0~1 → 总进度（纯函数）。 */
export function maiOverallPercent(phase: MaiDeployPhase, within = 0): number {
  const start = PHASE_WEIGHTS[phase] ?? 0;
  const span = 100 - start;
  return Math.min(
    100,
    Math.round(start + span * Math.max(0, Math.min(1, within))),
  );
}

export interface MaiDeployOptions {
  /** QQ 号：用于 bot_config 兜底身份，适配器连上后会自动上报真实账号 */
  qqAccount: string;
  baseUrl: string;
  apiKey: string;
  modelId: string;
  nickname?: string;
  onState?: (s: MaiDeployState) => void;
  shouldCancel?: () => boolean;
}

/** 整体 singleflight：连点「安装 MaiBot」不会跑两遍 pip。 */
let maiDeployInFlight: Promise<void> | null = null;

export const isMaiDeploying = (): boolean => maiDeployInFlight !== null;

export function deployMaiBot(opts: MaiDeployOptions): Promise<void> {
  if (maiDeployInFlight) {
    maiDeployInFlight.catch(() => undefined);
    return maiDeployInFlight;
  }
  const task = doDeployMaiBot(opts);
  maiDeployInFlight = task;
  const release = () => {
    if (maiDeployInFlight === task) {
      maiDeployInFlight = null;
    }
  };
  task.then(release, release);
  return task;
}

/** 执行一条命令，失败抛带阶段的错误。 */
async function run(
  phase: MaiDeployPhase,
  cmd: string,
  timeoutMs: number,
  label: string,
): Promise<QqExecResult> {
  const res = await execQq(cmd, timeoutMs);
  if (res.timedOut) {
    throw new Error(`${label}超时，可稍后重试`);
  }
  if (res.code !== 0) {
    const tail = (res.stderr || res.stdout).slice(-400);
    throw new Error(`${label}失败：${tail}`);
  }
  return res;
}

async function doDeployMaiBot(opts: MaiDeployOptions): Promise<void> {
  const say = (phase: MaiDeployPhase, message: string, within = 0) =>
    opts.onState?.({phase, percent: maiOverallPercent(phase, within), message});
  const guard = () => {
    if (opts.shouldCancel?.()) {
      throw new Error('已取消部署');
    }
  };

  // 1. 适配器 zip（380KB）
  say('download-adapter', '下载 QQ 适配器…');
  guard();
  let adapterReady = await isAdapterZipUsable(adapterPath());
  if (!adapterReady && (await importPublicAdapter())) {
    adapterReady = await isAdapterZipUsable(adapterPath());
  }
  if (!adapterReady) {
    await downloadAdapter(r =>
      say('download-adapter', `下载 QQ 适配器 ${Math.round(r * 100)}%`, r),
    );
  }

  // 2. Python + MaiBot（最耗时，pip 拉约 300MB）
  guard();
  say('install-python', '安装 Python 与 MaiBot（约 10–20 分钟）…', 0.02);
  await run(
    'install-python',
    buildInstallMaiBotCommand(),
    30 * 60 * 1000,
    '安装 MaiBot',
  );

  // 3. 实例初始化 + 适配器 + silk-python
  guard();
  say('install-adapter', '安装 QQ 适配器…');
  await run(
    'install-adapter',
    buildInitInstanceCommand(),
    30 * 1000,
    '初始化实例目录',
  );
  // 生成完整默认配置（失败不阻断，手写配置兜底）
  await run(
    'install-adapter',
    buildMaiInitCommand(),
    2 * 60 * 1000,
    '生成默认配置',
  );
  await run(
    'install-adapter',
    buildInstallAdapterCommand(),
    5 * 60 * 1000,
    '安装适配器',
  );

  // 4. 写配置
  guard();
  say('write-config', '写入模型与 QQ 配置…');
  const cmd = [
    buildWriteBotConfigCommand({
      qqAccount: opts.qqAccount,
      nickname: opts.nickname,
    }),
    // 服务商/模型定义写工作区共享的 host/model_catalog.toml（1.4.8 架构）
    buildWriteModelCatalogCommand({
      baseUrl: opts.baseUrl,
      apiKey: opts.apiKey,
      modelId: opts.modelId,
    }),
    // 每个 Bot 的 model_config.toml 只写任务分配
    buildWriteModelConfigCommand({
      baseUrl: opts.baseUrl,
      apiKey: opts.apiKey,
      modelId: opts.modelId,
    }),
    buildWriteAdapterConfigCommand(getOneBotToken()),
  ].join(' && ');
  await run('write-config', cmd, 30 * 1000, '写入配置');

  say('done', 'MaiBot 已就绪，可以启动了');
}
