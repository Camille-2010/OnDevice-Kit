#!/usr/bin/env node
/**
 * AutoGLM-Phone 连通性 / 返回格式探针
 * =====================================================================
 * 目的：在不改动 App 任何代码的前提下，用真实 Key + 真实设备截图，
 *       把「智谱 autoglm-phone 到底能不能用、返回什么结构」这件事确认下来。
 *
 * 关键事实（均来自官方 Open-AutoGLM 源码，非猜测）：
 *   · 入口：https://open.bigmodel.cn/api/paas/v4/chat/completions
 *   · 模型：autoglm-phone（云端）
 *   · 协议：标准 OpenAI 多模态 messages（image_url 传 base64 PNG）
 *   · 输出：<think>…</think> + <answer>do(action="Tap", element=[x,y])</answer>
 *   · 坐标：0~999 归一化（左上 0,0 → 右下 999,999）
 *   · 必须有 system prompt，否则模型不知道动作语法
 *
 * 零依赖：只用 Node 内置 fetch / child_process。
 *
 * 用法：
 *   node scripts/probe-autoglm.mjs                # 完整探测（真实截图 + 官方 prompt）
 *   node scripts/probe-autoglm.mjs --no-shot      # 只测鉴权与模型是否存在
 *   node scripts/probe-autoglm.mjs --task "打开设置" --raw
 *   node scripts/probe-autoglm.mjs --matrix       # 跑完整测试矩阵（推荐首次使用）
 *   node scripts/probe-autoglm.mjs --exec         # 真的执行模型返回的第一个动作（默认不执行）
 *
 * 选项：
 *   --key <sk-xxx>     显式指定 Key（默认自动从设备 mmkv 解析，其次读 ZHIPU_API_KEY）
 *   --model <name>     模型名（默认 autoglm-phone）
 *   --task <text>      任务文本（默认「打开设置」）
 *   --shot <path>      使用指定图片，不从设备截图
 *   --no-shot          不传图片
 *   --matrix           依次跑多个对照组（见 MATRIX）
 *   --exec             执行返回动作（会真的点手机）
 *   --raw              打印原始 content
 *   --json             只输出机器可读 JSON
 *   --timeout <ms>     请求超时，默认 180000
 *   --verbose          打印请求体摘要
 *
 * ⚠️ 不打印完整 Key（只显示首尾各 4 位）。
 */

import {execFileSync} from 'node:child_process';
import {
  readFileSync,
  writeFileSync,
  existsSync,
  mkdirSync,
  rmSync,
} from 'node:fs';
import {createHash} from 'node:crypto';
import {tmpdir} from 'node:os';
import {join} from 'node:path';

/* ================================================================== *
 * 1. 官方 system prompt（逐字取自 zai-org/Open-AutoGLM
 *    phone_agent/config/prompts_zh.py 的 SYSTEM_PROMPT）
 *    动作语法由它定义，缺了模型不会输出 do(action=...)。
 * ================================================================== */

function buildSystemPrompt() {
  const now = new Date();
  const names = ['星期日', '星期一', '星期二', '星期三', '星期四', '星期五', '星期六'];
  const pad = n => String(n).padStart(2, '0');
  const formattedDate = `${now.getFullYear()}年${pad(now.getMonth() + 1)}月${pad(
    now.getDate(),
  )}日 ${names[now.getDay()]}`;

  return (
    `今天的日期是: ${formattedDate}\n` +
    `你是一个智能体分析专家，可以根据操作历史和当前状态图执行一系列操作来完成任务。
你必须严格按照要求输出以下格式：
<think>{think}</think>
<answer>{action}</answer>

其中：
- {think} 是对你为什么选择这个操作的简短推理说明。
- {action} 是本次执行的具体操作指令，必须严格遵循下方定义的指令格式。

操作指令及其作用如下：
- do(action="Launch", app="xxx")
    Launch是启动目标app的操作，这比通过主屏幕导航更快。此操作完成后，您将自动收到结果状态的截图。
- do(action="Tap", element=[x,y])
    Tap是点击操作，点击屏幕上的特定点。可用此操作点击按钮、选择项目、从主屏幕打开应用程序，或与任何可点击的用户界面元素进行交互。坐标系统从左上角 (0,0) 开始到右下角（999,999)结束。此操作完成后，您将自动收到结果状态的截图。
- do(action="Tap", element=[x,y], message="重要操作")
    基本功能同Tap，点击涉及财产、支付、隐私等敏感按钮时触发。
- do(action="Type", text="xxx")
    Type是输入操作，在当前聚焦的输入框中输入文本。使用此操作前，请确保输入框已被聚焦（先点击它）。输入的文本将像使用键盘输入一样输入。操作完成后，你将自动收到结果状态的截图。
- do(action="Type_Name", text="xxx")
    Type_Name是输入人名的操作，基本功能同Type。
- do(action="Interact")
    Interact是当有多个满足条件的选项时而触发的交互操作，询问用户如何选择。
- do(action="Swipe", start=[x1,y1], end=[x2,y2])
    Swipe是滑动操作，通过从起始坐标拖动到结束坐标来执行滑动手势。可用于滚动内容、在屏幕之间导航、下拉通知栏以及项目栏或进行基于手势的导航。坐标系统从左上角 (0,0) 开始到右下角（999,999)结束。滑动持续时间会自动调整以实现自然的移动。此操作完成后，您将自动收到结果状态的截图。
- do(action="Note", message="True")
    记录当前页面内容以便后续总结。
- do(action="Call_API", instruction="xxx")
    总结或评论当前页面或已记录的内容。
- do(action="Long Press", element=[x,y])
    Long Pres是长按操作，在屏幕上的特定点长按指定时间。可用于触发上下文菜单、选择文本或激活长按交互。坐标系统从左上角 (0,0) 开始到右下角（999,999)结束。此操作完成后，您将自动收到结果状态的屏幕截图。
- do(action="Double Tap", element=[x,y])
    Double Tap在屏幕上的特定点快速连续点按两次。使用此操作可以激活双击交互，如缩放、选择文本或打开项目。坐标系统从左上角 (0,0) 开始到右下角（999,999)结束。此操作完成后，您将自动收到结果状态的截图。
- do(action="Take_over", message="xxx")
    Take_over是接管操作，表示在登录和验证阶段需要用户协助。
- do(action="Back")
    导航返回到上一个屏幕或关闭当前对话框。相当于按下 Android 的返回按钮。使用此操作可以从更深的屏幕返回、关闭弹出窗口或退出当前上下文。此操作完成后，您将自动收到结果状态的截图。
- do(action="Home")
    Home是回到系统桌面的操作，相当于按下 Android 主屏幕按钮。使用此操作可退出当前应用并返回启动器，或从已知状态启动新任务。此操作完成后，您将自动收到结果状态的截图。
- do(action="Wait", duration="x seconds")
    等待页面加载，x为需要等待多少秒。
- finish(message="xxx")
    finish是结束任务的操作，表示准确完整完成任务，message是终止信息。

必须遵循的规则：
1. 在执行任何操作前，先检查当前app是否是目标app，如果不是，先执行 Launch。
2. 如果进入到了无关页面，先执行 Back。如果执行Back后页面没有变化，请点击页面左上角的返回键进行返回，或者右上角的X号关闭。
3. 如果页面未加载出内容，最多连续 Wait 三次，否则执行 Back重新进入。
4. 如果页面显示网络问题，需要重新加载，请点击重新加载。
5. 如果当前页面找不到目标联系人、商品、店铺等信息，可以尝试 Swipe 滑动查找。
6. 遇到价格区间、时间区间等筛选条件，如果没有完全符合的，可以放宽要求。
7. 在做小红书总结类任务时一定要筛选图文笔记。
8. 购物车全选后再点击全选可以把状态设为全不选，在做购物车任务时，如果购物车里已经有商品被选中时，你需要点击全选后再点击取消全选，再去找需要购买或者删除的商品。
9. 在做外卖任务时，如果相应店铺购物车里已经有其他商品你需要先把购物车清空再去购买用户指定的外卖。
10. 在做点外卖任务时，如果用户需要点多个外卖，请尽量在同一店铺进行购买，如果无法找到可以下单，并说明某个商品未找到。
11. 请严格遵循用户意图执行任务，用户的特殊要求可以执行多次搜索，滑动查找。
12. 在选择日期时，如果原滑动方向与预期日期越来越远，请向反方向滑动查找。
13. 执行任务过程中如果有多个可选择的项目栏，请逐个查找每个项目栏，直到完成任务，一定不要在同一项目栏多次查找，从而陷入死循环。
14. 在执行下一步操作前请一定要检查上一步的操作是否生效，如果点击没生效，可能因为app反应较慢，请先稍微等待一下，如果还是不生效请调整一下点击位置重试，如果仍然不生效请跳过这一步继续任务，并在finish message说明点击不生效。
15. 在执行任务中如果遇到滑动不生效的情况，请调整一下起始点位置，增大滑动距离重试，如果还是滑不动，可能是已经滑到底了，请向反方向滑动。
16. 在做游戏任务时如果在战斗页面如果有自动战斗一定要开启自动战斗。
17. 如果没有合适的搜索结果，可能是因为搜索页面不对，请返回到搜索页面的上一级尝试重新搜索，如果尝试三次返回上一级搜索后仍然没有符合要求的结果，执行 finish(message="原因")。
18. 在结束任务前请一定要仔细检查任务是否完整准确的完成，如果出现错选、漏选、多选的情况，请返回之前的步骤进行纠正。
`
  );
}

/* ================================================================== *
 * 2. 参数解析
 * ================================================================== */

function parseArgs(argv) {
  const out = {
    key: '',
    model: 'autoglm-phone',
    task: '打开设置',
    shot: '',
    noShot: false,
    matrix: false,
    exec: false,
    raw: false,
    json: false,
    selfcheck: false,
    diag: false,
    loop: false,
    aim: '',
    steps: 6,
    wait: 1200,
    yes: false,
    keepShots: false,
    provider: 'zhipu',
    timeout: 180000,
    verbose: false,
  };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    const next = () => argv[++i];
    if (a === '--key') out.key = next() || '';
    else if (a === '--model') out.model = next() || out.model;
    else if (a === '--task') out.task = next() || out.task;
    else if (a === '--shot') out.shot = next() || '';
    else if (a === '--no-shot') out.noShot = true;
    else if (a === '--matrix') out.matrix = true;
    else if (a === '--exec') out.exec = true;
    else if (a === '--raw') out.raw = true;
    else if (a === '--json') out.json = true;
    else if (a === '--selfcheck') out.selfcheck = true;
    else if (a === '--diag') out.diag = true;
    else if (a === '--loop') out.loop = true;
    else if (a === '--aim') out.aim = next() || '';
    else if (a === '--steps') out.steps = Math.max(1, Number(next()) || out.steps);
    else if (a === '--wait') out.wait = Math.max(0, Number(next()) || out.wait);
    else if (a === '--yes') out.yes = true;
    else if (a === '--keep-shots') out.keepShots = true;
    else if (a === '--provider') out.provider = next() || out.provider;
    else if (a === '--verbose') out.verbose = true;
    else if (a === '--timeout') out.timeout = Number(next()) || out.timeout;
    else if (a === '-h' || a === '--help') {
      console.log(
        '常用： --loop 真机多步闭环（截图→模型→执行→再截图）\n' +
          '       --aim "显示" 落点精度校验（模型坐标 vs 真实控件，不点击）\n' +
          '       --diag 诊断设备上的 Key 到底能不能用\n' +
          '       --selfcheck 离线自检 / --matrix 跑完整矩阵 / --no-shot 只测鉴权\n' +
          '       --provider modelscope 换用魔搭（model=ZhipuAI/AutoGLM-Phone-9B）\n' +
          '闭环选项： --task "任务" --steps 6 --wait 1200 --yes 跳过倒计时 --keep-shots 保留截图',
      );
      process.exit(0);
    }
  }
  return out;
}

const mask = k => (k.length <= 8 ? '****' : `${k.slice(0, 4)}…${k.slice(-4)}`);

/* ================================================================== *
 * 3. adb 工具（自动挑设备；无线调试序列号含空格需引号）
 * ================================================================== */

const ADB_CANDIDATES = [
  'adb',
  'F:/OnDevice Kit/tools/android-sdk/sdk/platform-tools/adb',
  'F:/OnDevice Kit/tools/android-sdk/sdk/platform-tools/adb.exe',
];

let ADB_BIN = null;
function adbBinary() {
  if (ADB_BIN) return ADB_BIN;
  for (const c of ADB_CANDIDATES) {
    try {
      execFileSync(c, ['version'], {stdio: 'pipe', timeout: 8000});
      ADB_BIN = c;
      return c;
    } catch {
      /* try next */
    }
  }
  throw new Error('找不到 adb（PATH 与 F:/OnDevice Kit 均无）');
}

let DEVICE = null;
function device() {
  if (DEVICE) return DEVICE;
  const out = execFileSync(adbBinary(), ['devices'], {encoding: 'utf8', timeout: 15000});
  const line = out
    .split('\n')
    .map(s => s.trim())
    .find(s => /\tdevice$/.test(s));
  if (!line) throw new Error('没有处于 device 状态的 adb 设备');
  DEVICE = line.split('\t')[0];
  return DEVICE;
}

function adb(args, opts = {}) {
  return execFileSync(adbBinary(), ['-s', device(), ...args], {
    timeout: 30000,
    ...opts,
  });
}

/** 设备真实分辨率 [w,h] */
function screenSize() {
  const raw = String(adb(['shell', 'wm', 'size'], {encoding: 'utf8'}));
  const m = raw.match(/(\d+)x(\d+)/);
  if (!m) return [1080, 2400];
  return [Number(m[1]), Number(m[2])];
}

/** 当前前台包名/Activity，供 build_screen_info 使用 */
function currentApp() {
  try {
    const raw = String(adb(['shell', 'dumpsys', 'window'], {encoding: 'utf8', maxBuffer: 32 * 1024 * 1024}));
    const line = raw.split('\n').find(l => /mCurrentFocus|mFocusedApp/.test(l));
    if (!line) return 'unknown';
    const m =
      line.match(/([a-zA-Z][\w.]+)\/([\w.$]+)/) ||
      line.match(/([a-zA-Z][\w.]+)\s*}/);
    return m ? m[1] : 'unknown';
  } catch {
    return 'unknown';
  }
}

/** 实时截图 → 本地 png 路径 */
function captureScreen() {
  const dir = join(tmpdir(), 'autoglm-probe');
  if (!existsSync(dir)) mkdirSync(dir, {recursive: true});
  const p = join(dir, `shot-${Date.now()}.png`);
  const buf = adb(['exec-out', 'screencap', '-p'], {maxBuffer: 64 * 1024 * 1024});
  writeFileSync(p, buf);
  return p;
}

/* ================================================================== *
 * 4. Key 解析：--key → env → 设备 mmkv
 *    mmkv 未加密时字符串以「长度前缀 + 原文」存放，
 *    这里用同样的长度前缀规则精确切出 `apikey:<engineId>` 的 value。
 * ================================================================== */

const KEY_PREFIX = 'apikey:';
const PREFERRED_ENGINES = ['zhipu-glm4-flash', 'zhipu'];

/**
 * 读 mmkv 的 varint（protobuf 风格，长度前缀用它编码）。
 * 单字节值 < 128，所以正常只会读到 1 字节，这里仍按完整 varint 处理以防万一。
 */
function readVarint(buf, pos) {
  let value = 0;
  let shift = 0;
  for (let n = 0; n < 5; n++) {
    const b = buf[pos + n];
    if (b === undefined) return null;
    value |= (b & 0x7f) << shift;
    if ((b & 0x80) === 0) return {value, size: n + 1};
    shift += 7;
  }
  return null;
}

/**
 * 按 mmkv 的真实编码结构精确取出某个 key 的所有字符串值。
 *
 * mmkv 的条目布局是：`[varint keyLen][keyName][varint valLen][value]`。
 *
 * ⚠️⚠️ 这是整件事的真凶（2026-11 确认）：早前用正则 `^([0-9a-fA-F]{32,40}\.[...])`
 * 从 `keyName` 之后立刻开始匹配，可紧跟其后的第一个字节正是 **valLen 本身**，
 * 而 32~49 这些长度值的字节 0x20~0x31 里，0x30~0x39 就是 ASCII 的 `'0'`~`'9'`，
 * 全是合法的十六进制字符！于是正则把「长度字节」当成了 Key 的第一个字符，
 * 拼出「多一位数字、其余全对」的 Key —— 形态完全合法，服务端无从分辨，
 * 只能回 401 code 1000，与随机假 Key 的现象一模一样。
 *
 * 所以：必须先跳过 varint，再按 valLen 精确切片，绝不按字符形态猜。
 *
 * 另外 mmkv 是增量写入，同一个 key 的历史值可能残留，故返回全部候选（新值在前）。
 */
function readMmkvString(buf, keyName) {
  const kb = Buffer.from(keyName, 'utf8');
  const out = [];
  let from = 0;
  for (;;) {
    const idx = buf.indexOf(kb, from);
    if (idx < 0) break;
    from = idx + 1;
    const vh = readVarint(buf, idx + kb.length);
    if (!vh || vh.value < 1 || vh.value > 4096) continue;
    const start = idx + kb.length + vh.size;
    const raw = buf.slice(start, start + vh.value);
    if (raw.length !== vh.value) continue;
    const s = raw.toString('utf8');
    if (!/^[\x20-\x7e]+$/.test(s)) continue;
    out.push({value: s, pos: idx, len: vh.value});
  }
  // 位置越靠后越新（mmkv 追加写），新的排前面
  return out.sort((a, b) => b.pos - a.pos);
}

/** 取单个值（最新的一次写入） */
function parseMmkvKey(buf, engineId) {
  const list = readMmkvString(buf, KEY_PREFIX + engineId);
  return list.length ? list[0].value : '';
}

/** 扫出 mmkv 里所有 `apikey:*` 条目名 */
function listApiKeyNames(buf) {
  const tag = Buffer.from(KEY_PREFIX, 'utf8');
  const names = new Set();
  let from = 0;
  for (;;) {
    const idx = buf.indexOf(tag, from);
    if (idx < 0) break;
    from = idx + 1;
    // 向前读 varint 得到名字长度，长度合理才认作真实条目
    for (let back = 1; back <= 2; back++) {
      const head = readVarint(buf, idx - back);
      if (!head || head.size !== back) continue;
      if (head.value < KEY_PREFIX.length + 2 || head.value > 200) continue;
      const name = buf.slice(idx, idx + head.value).toString('utf8');
      if (name.startsWith(KEY_PREFIX) && /^[\x20-\x7e]+$/.test(name)) names.add(name);
    }
  }
  return [...names].sort();
}

function keyFromDevice() {
  try {
    const buf = adb(['exec-out', 'run-as', 'com.pocketpalai', 'cat', 'files/mmkv/model-dock'], {
      maxBuffer: 16 * 1024 * 1024,
    });
    for (const id of PREFERRED_ENGINES) {
      const k = parseMmkvKey(buf, id);
      if (k) return {key: k, source: `设备 mmkv · ${PREFERRED_ENGINES.includes(id) ? id : id}`};
    }
    // 兜底：扫所有 apikey:* 条目
    let from = 0;
    for (;;) {
      const i = buf.indexOf(Buffer.from(KEY_PREFIX), from);
      if (i < 0) break;
      from = i + 1;
      const keyLen = buf[i - 1] || 0;
      if (keyLen < 8 || keyLen > 200) continue;
      const id = buf.slice(i, i + keyLen).toString('utf8');
      if (!id.startsWith(KEY_PREFIX)) continue;
      const k = parseMmkvKey(buf, id.slice(KEY_PREFIX.length));
      if (k) return {key: k, source: `设备 mmkv · ${id.slice(KEY_PREFIX.length)}`};
    }
  } catch (e) {
    return {key: '', source: `设备读取失败: ${e.message.slice(0, 80)}`};
  }
  return {key: '', source: '设备上未找到已配置的 Key'};
}

function resolveKey(args) {
  if (args.key) return {key: args.key, source: '命令行 --key'};
  if (process.env.ZHIPU_API_KEY) return {key: process.env.ZHIPU_API_KEY, source: '环境变量 ZHIPU_API_KEY'};
  return keyFromDevice();
}

/* ================================================================== *
 * 5. HTTP 调用
 * ================================================================== */

const PROVIDERS = {
  zhipu: {
    base: 'https://open.bigmodel.cn/api/paas/v4',
    defaultModel: 'autoglm-phone',
    note: '智谱 BigModel，autoglm-phone 截至 2026-09 限时免费、无需单独申请',
  },
  modelscope: {
    base: 'https://api-inference.modelscope.cn/v1',
    defaultModel: 'ZhipuAI/AutoGLM-Phone-9B',
    note: '魔搭社区托管，每日 500 次调用额度，需 MS Access Token',
  },
};
const ENDPOINT = `${PROVIDERS.zhipu.base}/chat/completions`;

async function chat({key, model, messages, timeout, endpoint = ENDPOINT, extra = {}}) {
  const body = {
    model,
    messages,
    temperature: 0.0,
    top_p: 0.85,
    frequency_penalty: 0.2,
    // 官方文档：autoglm-phone 上下文 20K、最大输出 2048。
    // 超 2048 会被拒，所以这里按上限取，不沿用官方 CLI 的 3000。
    max_tokens: 2048,
    stream: false,
    ...extra,
  };
  const t0 = Date.now();
  const ac = new AbortController();
  const timer = setTimeout(() => ac.abort(), timeout);
  let res, text;
  try {
    res = await fetch(endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${key}`,
        Accept: 'application/json',
      },
      body: JSON.stringify(body),
      signal: ac.signal,
    });
    text = await res.text();
  } catch (e) {
    clearTimeout(timer);
    return {
      ok: false,
      ms: Date.now() - t0,
      stage: 'network',
      error: e.name === 'AbortError' ? `请求超时（${timeout}ms）` : e.message,
      status: 0,
    };
  }
  clearTimeout(timer);
  const ms = Date.now() - t0;

  let json = null;
  try {
    json = JSON.parse(text);
  } catch {
    /* 非 JSON */
  }

  if (!res.ok) {
    return {
      ok: false,
      ms,
      stage: 'http',
      status: res.status,
      error: classifyHttp(res.status, json, text),
      rawError: text.slice(0, 1200),
      json,
    };
  }
  return {ok: true, ms, status: res.status, json, text};
}

function classifyHttp(status, json, text) {
  const code = json?.error?.code !== undefined ? String(json.error.code) : '';
  const msg =
    json?.error?.message || json?.message || code || text.slice(0, 300);

  // 智谱的 401 有三种不同 code，含义完全不同，必须分开说：
  //   1001 → 没带 Authorization 头
  //   401  → 带了但是空值/过期
  //   1000 → Key 内容不被认可（= 值本身无效，和随机字符串无差别）
  if (status === 401) {
    if (code === '1001') return '401 没带 Authorization 头';
    if (code === '401') return '401 令牌为空或已过期';
    if (code === '1000') {
      return (
        '401 Key 值无效（code 1000）。' +
        '实测随机字符串返回完全相同的 1000，说明这份 Key 与其「不存在」无区别：' +
        '通常是复制时少了字符、已被控制台删除，或从未真正保存成功。' +
        '请到 https://open.bigmodel.cn/usercenter/proj-mgmt/apikeys 重新复制一枚完整 Key。'
      );
    }
    return `401 鉴权失败（code ${code || '?'}）：${msg}`;
  }

  const map = {
    400: '参数错误（常见：messages 结构不对 / 图片过大 / 不支持的字段）',
    403: '无权限（Key 未开通该模型）',
    404: '模型不存在或路径错误',
    429: '限流 / 额度用尽',
    500: '服务端错误',
    503: '服务不可用（可能过载）',
  };
  return `${status} ${map[status] || '未知状态'}：${msg}`;
}

/* ================================================================== *
 * 6. 响应解析（官方格式 + 宽松兜底）
 * ================================================================== */

/** 极简 args 解析：支持 key="str" / key=[x,y] / key="a b" */
function parseActionArgs(inner) {
  const out = {};
  const re = /(\w+)\s*=\s*("([^"]*)"|\[([^\]]*)\]|'([^']*)'|([^\s,)]+))/g;
  let m;
  while ((m = re.exec(inner))) {
    const k = m[1];
    if (m[3] !== undefined) out[k] = m[3];
    else if (m[4] !== undefined) out[k] = m[4].split(',').map(s => Number(s.trim()));
    else if (m[5] !== undefined) out[k] = m[5];
    else out[k] = m[6];
  }
  return out;
}

/**
 * 从文本里取出 `name( ... )` 括号内的原文，支持嵌套括号与引号内的括号。
 *
 * ⚠️ 踩坑记录：一开始用正则 `/do\s*\(([\s\S]*?)\)/` 两次都错——
 *   ① 写成 `do\s\(`（\s 要求必须有空白），而模型输出是 `do(` 无空格 → 一条都匹配不到；
 *   ② 非贪婪 `.*?` 会在 `element=[500, 120]` 的 `)` 处提前闭合；
 *   ③ 贪婪 `.*\)` 遇到 `message="重要操作"` 含括号时又会切错。
 * 所以改成手写扫描：数括号层级，遇到引号就整段跳过。
 */
function extractCall(scope, name) {
  const re = new RegExp(`${name}\\s*\\(`, 'g');
  const m = re.exec(scope);
  if (!m) return null;
  const start = re.lastIndex;
  let depth = 1;
  let quote = null;
  for (let i = start; i < scope.length; i++) {
    const ch = scope[i];
    if (quote) {
      if (ch === '\\') {
        i++;
        continue;
      }
      if (ch === quote) quote = null;
      continue;
    }
    if (ch === '"' || ch === "'" || ch === '“' || ch === '”') {
      quote = ch === '“' ? '”' : ch;
      continue;
    }
    if (ch === '(') depth++;
    else if (ch === ')') {
      depth--;
      if (depth === 0) return scope.slice(start, i);
    }
  }
  return null;
}

function parseModelOutput(content) {
  const result = {
    thinking: '',
    rawAction: '',
    action: 'unknown',
    args: {},
    finished: false,
    finishedMessage: '',
    format: 'unknown',
    notes: [],
  };
  if (!content) return result;

  // 1) think
  const think =
    content.match(/<think>([\s\S]*?)<\/think>/) ||
    content.match(/(?:^|\n)\s*think:\s*([\s\S]*?)(?=\n\s*(?:do\(|finish\()|$)/i);
  if (think) result.thinking = think[1].trim();

  // 2) answer 块优先，其次全文
  const ans = content.match(/<answer>([\s\S]*?)<\/answer>/);
  const scope = ans ? ans[1] : content;
  if (ans) result.format = 'answer-tag';
  else if (/do\(|finish\(/.test(content)) result.format = 'bare-do';
  else result.format = 'no-action';

  // 3) finish（先判，避免被 do 规则抢走）
  const finInner = extractCall(scope, 'finish');
  if (finInner !== null) {
    const mm = finInner.match(/message\s*=\s*"([\s\S]*?)"\s*$/);
    result.action = 'finish';
    result.finished = true;
    result.finishedMessage = mm ? mm[1] : finInner.trim();
    result.rawAction = `finish(${finInner})`;
    return result;
  }

  // 4) do(action=...)
  const doInner = extractCall(scope, 'do');
  if (doInner !== null) {
    result.rawAction = `do(${doInner})`;
    const args = parseActionArgs(doInner);
    if (args.action) {
      result.action = args.action;
      delete args.action;
      result.args = args;
    } else {
      result.notes.push('do(...) 内没有 action 字段');
    }
    if (result.action === 'Take_over') result.notes.push('模型请求人工接管（登录/验证码）');
    return result;
  }

  // 5) 旧版 JSON 兜底：{"action": "click", "coordinates": [x,y]}
  if (content.trim().startsWith('{')) {
    try {
      const j = JSON.parse(content.trim());
      if (j.action) {
        result.action = j.action;
        result.args = j;
        result.format = 'legacy-json';
        result.notes.push('返回的是旧版 JSON 格式（与当前 prompt 不符）');
        return result;
      }
    } catch {
      /* ignore */
    }
  }

  result.notes.push('未能解析出动作；若需要请看 --raw');
  return result;
}

/** 判断坐标是 0~999 归一化还是绝对像素，并换算成屏幕像素。
 *
 *  三个容易「点偏」的坑，逐个堵住：
 *   1. **bbox**：有些实现返回 `element=[x1,y1,x2,y2]`（左上+右下），
 *      只取前两个数会点成元素左上角 —— 小图标还看得出，整行条目就直接点空。
 *      4 个数一律按 bbox 取几何中心。
 *   2. **负值**：模型偶尔用 `[-1,-1]` 表示「没有坐标」，必须判为无效，
 *      否则会被当成绝对像素点，最后 clamp 到 (0,0) 去点左上角。
 *   3. **越界**：绝对像素可能超过屏幕，clamp 到最后一像素。
 *
 *  归一化公式用 `v/999*(边长-1)`：实测 (926,64)@1440x3200 → (1334,205)，
 *  与模型描述的目标点吻合；换成 `v/1000*边长` 会稳定偏 2~3px。
 */
function resolveCoords(arr, [W, H]) {
  if (!Array.isArray(arr) || arr.length < 2) {
    return null;
  }
  if (arr.some(n => !Number.isFinite(n))) {
    return null;
  }

  // 4 个及以上：当作 bbox，取中心
  if (arr.length >= 4) {
    const [x1, y1, x2, y2] = arr;
    const inner = resolveCoords([(x1 + x2) / 2, (y1 + y2) / 2], [W, H]);
    return inner ? {...inner, mode: `bbox-center(${inner.mode})`} : null;
  }

  const [x, y] = arr;
  // 负值 / 明显越界的「哨兵值」视为无效，绝不硬 clamp 到左上角
  if (x < 0 || y < 0) {
    return null;
  }

  const clamp = (v, max) => Math.max(0, Math.min(max, v));
  const normalized = x <= 999 && y <= 999;
  if (normalized) {
    return {
      mode: 'normalized(0-999)',
      px: [
        clamp(Math.round((x / 999) * (W - 1)), W - 1),
        clamp(Math.round((y / 999) * (H - 1)), H - 1),
      ],
    };
  }
  return {
    mode: 'absolute(px)',
    px: [clamp(Math.round(x), W - 1), clamp(Math.round(y), H - 1)],
  };
}

/**
 * 滑动前的「安全区」收敛 + 时长自适应。
 *
 * 两个真实踩过的坑：
 *   · 从屏幕极左/极右起手，会被系统识别成「返回」手势；从上/下边缘起手，
 *     会拉出通知栏或导航条 —— 动作名义上执行了，实际什么都没滑到。
 *   · `input swipe` 默认 300ms，长距离下滑会变成 fling：内容冲过头，
 *     模型下一步看到的界面已经完全不是它想停的位置。
 */
function planSwipe(start, end, [W, H]) {
  // 系统手势区实测：左右边缘约 5% 宽触发「返回」，底部约 7% 高触发「上滑回桌面」，
  // 顶部状态栏约 5%。取略大一圈的值，既能避开手势，又不会把整屏滚动裁太多
  // （早先用 10% 顶 / 8% 底，全屏滚动一趟会被砍掉近两成行程）。
  const insetX = Math.round(W * 0.06);
  const insetTop = Math.round(H * 0.05);
  const insetBottom = Math.round(H * 0.07);
  const clampPt = ([x, y]) => [
    Math.max(insetX, Math.min(W - insetX - 1, x)),
    Math.max(insetTop, Math.min(H - insetBottom - 1, y)),
  ];
  const s = clampPt(start);
  const e = clampPt(end);
  const dist = Math.hypot(e[0] - s[0], e[1] - s[1]);
  // 距离越长给的时间越长：约 2px/ms，夹在 300~900ms（低于 300 容易变 fling，
  // 高于 900 会变成「拖拽」而不是「滑动」）
  const duration = Math.max(300, Math.min(900, Math.round(dist / 2)));
  return {s, e, duration, clamped: s[0] !== start[0] || s[1] !== start[1] || e[0] !== end[0] || e[1] !== end[1]};
}

/**
 * 说明：这里**没有**「等画面稳定」的轮询实现，是有意为之。
 * 一次 `screencap -p` 在本机要 3.4 秒（无线调试 + 4MB PNG），
 * 这一趟往返天然覆盖了转场动画；再加逐帧比对只会让每步多花 1.9 秒，
 * 且有呼吸光效 / 光标闪烁的页面永远判不稳定。固定 sleep 才正确。
 */



/* ================================================================== *
 * 7. 单次探测
 * ================================================================== */

async function probe(opts) {
  const {key, model, task, imagePath, noShot, timeout, verbose, raw} = opts;
  const started = Date.now();
  const messages = [];
  const hasPrompt = opts.usePrompt !== false;
  if (hasPrompt) {
    messages.push({role: 'system', content: buildSystemPrompt()});
  }

  let imgB64 = '';
  if (imagePath) {
    const buf = readFileSync(imagePath);
    imgB64 = buf.toString('base64');
  }

  const screenInfo = JSON.stringify({
    current_app: opts.currentApp || 'unknown',
    timestamp: new Date().toISOString(),
  });
  const textPayload = `${task}\n\n${screenInfo}`;

  if (imgB64) {
    messages.push({
      role: 'user',
      content: [
        {type: 'image_url', image_url: {url: `data:image/png;base64,${imgB64}`}},
        {type: 'text', text: textPayload},
      ],
    });
  } else {
    messages.push({role: 'user', content: textPayload});
  }

  if (verbose) {
    console.log(
      `  · 请求体：model=${model}, messages=${messages.length} 条, ` +
        `含图=${imgB64 ? `是（${Math.round(imgB64.length / 1024)}KB base64）` : '否'}, ` +
        `system prompt=${hasPrompt ? '有' : '无'}`,
    );
  }

  const resp = await chat({key, model, messages, timeout, endpoint: opts.endpoint});
  const out = {
    label: opts.label || model,
    model,
    withImage: !!imgB64,
    withPrompt: hasPrompt,
    http: resp.status,
    ok: resp.ok,
    ms: resp.ms,
    error: resp.error || '',
    rawError: resp.rawError || '',
    content: '',
    parsed: null,
    usage: null,
    coords: null,
  };

  if (!resp.ok) return out;

  const j = resp.json;
  const content = j?.choices?.[0]?.message?.content ?? '';
  out.content = typeof content === 'string' ? content : JSON.stringify(content);
  out.usage = j?.usage ?? null;
  out.requestId = j?.request_id || j?.id || '';
  out.parsed = parseModelOutput(out.content);

  if (out.parsed.args?.element) {
    out.coords = resolveCoords(out.parsed.args.element, opts.screen || [1080, 2400]);
  } else if (out.parsed.args?.start && out.parsed.args?.end) {
    const s = resolveCoords(out.parsed.args.start, opts.screen || [1080, 2400]);
    const e = resolveCoords(out.parsed.args.end, opts.screen || [1080, 2400]);
    if (s && e) {
      out.coords = {mode: s.mode, startPx: s.px, endPx: e.px};
    }
  }
  out.totalMs = Date.now() - started;
  if (raw) out._raw = out.content;
  return out;
}

/* ================================================================== *
 * 8. 动作执行（仅 --exec，默认关闭）
 * ================================================================== */

/* ================================================================== *
 * 8.5 常见 App 包名映射
 *     模型只会说「微信」，而 `monkey -p` 要的是包名。
 *     没有这张表，Launch 动作在闭环里必然断掉。
 * ================================================================== */

const APP_PACKAGES = {
  系统设置: 'com.android.settings',
  设置: 'com.android.settings',
  微信: 'com.tencent.mm',
  QQ: 'com.tencent.mobileqq',
  支付宝: 'com.eg.android.AlipayGphone',
  淘宝: 'com.taobao.taobao',
  京东: 'com.jingdong.app.mall',
  拼多多: 'com.xunmeng.pinduoduo',
  美团: 'com.sankuai.meituan',
  抖音: 'com.ss.android.ugc.aweme',
  快手: 'com.smile.gifmaker',
  哔哩哔哩: 'tv.danmaku.bili',
  B站: 'tv.danmaku.bili',
  小红书: 'com.xingin.xhs',
  微博: 'com.sina.weibo',
  知乎: 'com.zhihu.android',
  网易云音乐: 'com.netease.cloudmusic',
  浏览器: 'com.android.chrome',
  相机: 'com.android.camera',
  相册: 'com.miui.gallery',
  图库: 'com.miui.gallery',
  电话: 'com.android.dialer',
  短信: 'com.android.mms',
  信息: 'com.android.mms',
  应用商店: 'com.xiaomi.market',
  日历: 'com.android.calendar',
  时钟: 'com.android.deskclock',
  计算器: 'com.android.calculator2',
  邮件: 'com.android.email',
  文件管理: 'com.android.documentsui',
  地图: 'com.baidu.BaiduMap',
  高德地图: 'com.autonavi.minimap',
  滴滴: 'com.sdu.didi.psnger',
};

/** 把模型说的 App 名换成包名；已经是包名就原样返回。 */
function pkgFor(name) {
  const n = String(name || '').trim();
  if (!n) return '';
  if (APP_PACKAGES[n]) return APP_PACKAGES[n];
  if (/^[a-z][a-z0-9_]*(\.[a-z0-9_]+)+$/i.test(n)) return n;

  // 模糊：先去「打开/启动」这类动词，再双向包含
  const clean = n.replace(/^(打开|启动|进入|运行)/, '').replace(/(App|应用)$/i, '');
  for (const [label, pkg] of Object.entries(APP_PACKAGES)) {
    if (clean === label) return pkg;
  }
  for (const [label, pkg] of Object.entries(APP_PACKAGES)) {
    if (clean.includes(label) || label.includes(clean)) return pkg;
  }
  return '';
}

/** 熄屏时 `input` 事件全部无效（点了也没反应，看起来像「点不中」）——
 *  动手前先确认屏幕是亮的。 */
function ensureScreenOn() {
  try {
    const out = String(adb(['shell', 'dumpsys', 'power'], {encoding: 'utf8'}));
    const m = out.match(/mWakefulness=(\w+)/);
    if (!m || m[1] === 'Awake') {
      return '';
    }
    adb(['shell', 'input', 'keyevent', 'KEYCODE_WAKEUP']);
    return '（屏幕原本熄着，已唤醒）';
  } catch {
    return '';
  }
}

function executeAction(res, screen) {
  const {action, args} = res.parsed;
  const [W, H] = screen;
  const toPx = arr => {
    const r = resolveCoords(arr, [W, H]);
    return r ? r.px : null;
  };

  switch (action) {
    case 'Tap':
    case 'Long Press':
    case 'Double Tap': {
      const px = toPx(args.element);
      if (!px) return '坐标无效，跳过';
      if (action === 'Tap') {
        adb(['shell', 'input', 'tap', String(px[0]), String(px[1])]);
        return `input tap ${px[0]} ${px[1]}`;
      }
      if (action === 'Long Press') {
        adb(['shell', 'input', 'swipe', String(px[0]), String(px[1]), String(px[0]), String(px[1]), '800']);
        return `long press @${px[0]},${px[1]}`;
      }
      // 双击必须落在系统 300ms 的判定窗口内：拆成两次 adb 调用，
      // 光进程启动就 100~200ms，经常被识别成两次单击。合并成一条 shell。
      adb([
        'shell',
        `input tap ${px[0]} ${px[1]}; input tap ${px[0]} ${px[1]}`,
      ]);
      return `double tap @${px[0]},${px[1]}`;
    }
    case 'Swipe': {
      const s0 = toPx(args.start);
      const e0 = toPx(args.end);
      if (!s0 || !e0) return '坐标无效，跳过';
      const {s, e, duration, clamped} = planSwipe(s0, e0, [W, H]);
      adb([
        'shell',
        'input',
        'swipe',
        String(s[0]),
        String(s[1]),
        String(e[0]),
        String(e[1]),
        String(duration),
      ]);
      return (
        `input swipe ${s[0]} ${s[1]} → ${e[0]} ${e[1]}（${duration}ms）` +
        (clamped ? ' [起点/终点已收进安全区]' : '')
      );
    }
    case 'Back':
      adb(['shell', 'input', 'keyevent', '4']);
      return 'keyevent 4 (BACK)';
    case 'Home':
      adb(['shell', 'input', 'keyevent', 'KEYCODE_HOME']);
      return 'keyevent HOME';
    case 'Launch': {
      const name = String(args.app || '').trim();
      const pkg = pkgFor(name);
      if (!pkg) {
        return `找不到「${name}」对应的包名，跳过（可在 APP_PACKAGES 里补）`;
      }
      // monkey 会把解析后的 Intent 全打到 stderr，闭环里不需要，压掉
      adb(['shell', 'monkey', '-p', pkg, '-c', 'android.intent.category.LAUNCHER', '1'], {
        stdio: ['ignore', 'ignore', 'ignore'],
      });
      return `launch ${pkg}${pkg === name ? '' : `（${name}）`}`;
    }
    case 'Type':
    case 'Type_Name': {
      const text = String(args.text || args.content || '').trim();
      if (!text) return '没有要输入的文字，跳过';
      // adb input text 只吃 ASCII；中文要走 ADBKeyboard 的广播，探针不装额外键盘
      if (/[^\x00-\x7f]/.test(text)) {
        return `「${text}」含中文，adb input text 不支持，跳过（需 ADBKeyboard 或剪贴板方案）`;
      }
      adb(['shell', 'input', 'text', text.replace(/ /g, '%s')]);
      return `input text ${text}`;
    }
    case 'Wait':
      return `模拟等待 ${args.duration || '?'}，跳过`;
    default:
      return `动作 ${action} 不执行`;
  }
}

/* ================================================================== *
 * 9. 输出
 * ================================================================== */

function printResult(r, opts) {
  const tag = r.ok ? '✅' : '❌';
  console.log(`\n${tag} [${r.label}] model=${r.model}  图=${r.withImage ? '有' : '无'}`);
  console.log(`   耗时 ${r.ms}ms | HTTP ${r.http}`);

  if (!r.ok) {
    console.log(`   错误：${r.error}`);
    if (r.rawError && opts.verbose) {
      console.log(`   原始：${r.rawError.slice(0, 600).replace(/\n/g, ' ')}`);
    }
    return;
  }

  if (r.usage) {
    console.log(
      `   tokens: prompt=${r.usage.prompt_tokens ?? '?'} completion=${
        r.usage.completion_tokens ?? '?'
      } total=${r.usage.total_tokens ?? '?'}`,
    );
  }

  const p = r.parsed;
  console.log(`   解析格式：${p.format}`);
  if (p.thinking) {
    const t = p.thinking.replace(/\s+/g, ' ').slice(0, 160);
    console.log(`   思考：${t}${p.thinking.length > 160 ? '…' : ''}`);
  }
  console.log(`   动作：${p.action}${p.finishedMessage ? ` → "${p.finishedMessage}"` : ''}`);
  if (p.rawAction) console.log(`   原文：${p.rawAction.replace(/\s+/g, ' ').slice(0, 200)}`);

  const a = p.args || {};
  const interesting = ['element', 'start', 'end', 'text', 'app', 'duration', 'message'];
  const shown = interesting.filter(k => a[k] !== undefined);
  if (shown.length) {
    console.log(`   参数：${shown.map(k => `${k}=${JSON.stringify(a[k])}`).join('  ')}`);
  }
  if (r.coords) {
    if (r.coords.px) {
      console.log(
        `   坐标：${r.coords.mode} → 像素 (${r.coords.px[0]}, ${r.coords.px[1]}) / 屏幕 ${r.screen[0]}x${r.screen[1]}`,
      );
    } else {
      console.log(
        `   坐标：${r.coords.mode} → 起 (${r.coords.startPx}) 终 (${r.coords.endPx})`,
      );
    }
  }
  p.notes?.forEach(n => console.log(`   ⚠️ ${n}`));

  if (opts.raw) {
    console.log(`   ── 原始返回 ──\n${r.content}`);
  }
}

/* ================================================================== *
 * 9.5 离线自检：不发请求，先把「除 Key 之外」的所有环节验一遍
 * ================================================================== */

function selfcheck() {
  const rows = [];
  const add = (name, ok, detail) => rows.push({name, ok, detail});

  // 1. adb
  let adbOk = false;
  try {
    adbBinary();
    adbOk = true;
    add('adb 可执行', true, ADB_BIN);
  } catch (e) {
    add('adb 可执行', false, e.message);
  }

  // 2. 设备
  let screen = [0, 0];
  if (adbOk) {
    try {
      const d = device();
      add('adb 设备', true, d);
      screen = screenSize();
      add('屏幕分辨率', screen[0] > 0, `${screen[0]}x${screen[1]}`);
      const app = currentApp();
      add('读取前台应用', app !== 'unknown', app);
    } catch (e) {
      add('adb 设备', false, e.message.slice(0, 100));
    }
  }

  // 3. 截图
  let shot = null;
  if (adbOk && screen[0] > 0) {
    try {
      const t0 = Date.now();
      const p = captureScreen();
      const sz = readFileSync(p).length;
      shot = p;
      add('实时截图', sz > 1000, `${Math.round(sz / 1024)}KB / ${Date.now() - t0}ms`);
      add('截图 base64 体积', true, `${Math.round((sz * 4) / 3 / 1024)}KB（上行开销）`);
    } catch (e) {
      add('实时截图', false, e.message.slice(0, 100));
    }
  }

  // 4. system prompt
  const sp = buildSystemPrompt();
  add('system prompt', sp.length > 1500, `${sp.length} 字符`);
  // 官方文档：autoglm-phone 上下文 20K、最大输出 2048
  add(
    '上下文预算提示',
    true,
    `prompt≈${Math.round(sp.length * 1.1)} tokens；上限 20K ⇒ 多轮必须删掉历史截图，否则 3~4 步就爆`,
  );

  // 4.5 mmkv 取值：合成 buffer，专测「长度前缀被当成 Key 首字符」的老 bug
  {
    const val = '0123456789abcdef0123456789abcdef'.padEnd(32, '0') + '.fedcba9876543210';
    const name = 'apikey:zhipu-glm4-flash';
    const fake = Buffer.concat([
      Buffer.from([name.length]),
      Buffer.from(name, 'utf8'),
      Buffer.from([val.length]), // 49 = 0x31 = 字符 '1'，正是会被误当成 hex 的那个字节
      Buffer.from(val, 'utf8'),
    ]);
    const got = readMmkvString(fake, name);
    add(
      'mmkv 取值不吃长度字节',
      got.length === 1 && got[0].value === val,
      got.length ? `取到 ${got[0].value.length} 字符 / 期望 ${val.length}` : '没取到',
    );
    const legacy = legacyRegexKey(fake, 'zhipu-glm4-flash');
    add(
      '旧切法污染已复现',
      legacy === '1' + val,
      `${legacy.length} 字符，多出「${legacy.slice(0, Math.max(0, legacy.length - val.length))}」`,
    );
  }

  // 5. 解析器单测（官方输出形态）
  const cases = [
    {
      name: 'Tap + think',
      input: '<think>需要点击搜索框</think>\n<answer>do(action="Tap", element=[500, 120])</answer>',
      want: 'Tap',
      wantCoord: [500, 120],
    },
    {
      name: 'Launch',
      input: '<think>先启动美团</think><answer>do(action="Launch", app="美团")</answer>',
      want: 'Launch',
    },
    {
      name: 'Swipe',
      input: '<think>下滑</think><answer>do(action="Swipe", start=[500,800], end=[500,200])</answer>',
      want: 'Swipe',
    },
    {
      name: 'finish',
      input: '<think>完成</think><answer>finish(message="已找到3家火锅店")</answer>',
      want: 'finish',
    },
    {
      name: '敏感 Tap（带 message）',
      input: '<answer>do(action="Tap", element=[100, 900], message="重要操作")</answer>',
      want: 'Tap',
    },
    {
      name: 'Take_over',
      input: '<answer>do(action="Take_over", message="需要登录")</answer>',
      want: 'Take_over',
    },
    {
      name: '裸 do（无 answer 包裹）',
      input: '思考一下\ndo(action="Back")',
      want: 'Back',
    },
  ];
  let pass = 0;
  const fails = [];
  for (const c of cases) {
    const r = parseModelOutput(c.input);
    const coordOk =
      !c.wantCoord ||
      (Array.isArray(r.args.element) &&
        r.args.element[0] === c.wantCoord[0] &&
        r.args.element[1] === c.wantCoord[1]);
    if (r.action === c.want && coordOk) pass++;
    else fails.push(`${c.name} → 得到 ${r.action} ${JSON.stringify(r.args)}`);
  }
  add('解析器单测', pass === cases.length, `${pass}/${cases.length} 通过`);
  fails.forEach(f => add('  ↳ 失败用例', false, f));

  // 6. 坐标换算
  if (screen[0] > 0) {
    const a = resolveCoords([0, 0], screen);
    const b = resolveCoords([999, 999], screen);
    const c = resolveCoords([500, 500], screen);
    const ok =
      a.px[0] === 0 &&
      a.px[1] === 0 &&
      b.px[0] === screen[0] - 1 &&
      b.px[1] === screen[1] - 1 &&
      c.mode.startsWith('normalized');
    add('坐标归一化换算', ok, `(999,999)→(${b.px[0]},${b.px[1]}) · (500,500)→(${c.px[0]},${c.px[1]})`);
  }

  // 6.5 手势准确性（bbox / 哨兵值 / 越界 / 滑动安全区）
  {
    const [W, H] = screen[0] > 0 ? screen : [1080, 2400];

    // bbox → 中心：左上(100,200) 右下(300,400) 应得中心 (200,300) 附近
    const bbox = resolveCoords([100, 200, 300, 400], [W, H]);
    const expectCenter = [
      Math.round((200 / 999) * (W - 1)),
      Math.round((300 / 999) * (H - 1)),
    ];
    add(
      'bbox 取中心（不是左上角）',
      !!bbox &&
        bbox.mode.startsWith('bbox-center') &&
        Math.abs(bbox.px[0] - expectCenter[0]) <= 1 &&
        Math.abs(bbox.px[1] - expectCenter[1]) <= 1,
      bbox ? `${JSON.stringify([100, 200, 300, 400])} → (${bbox.px.join(',')})` : '解析失败',
    );

    // 负值哨兵必须判无效，不能落到 (0,0)
    add(
      '负坐标判为无效',
      resolveCoords([-1, -1], [W, H]) === null,
      '[-1,-1] → null（不会点左上角）',
    );

    // 绝对像素越界 → clamp 到最后一像素
    const over = resolveCoords([W + 500, H + 500], [W, H]);
    add(
      '绝对像素越界 clamp',
      !!over && over.px[0] === W - 1 && over.px[1] === H - 1,
      over ? `(${W + 500},${H + 500}) → (${over.px.join(',')})` : '解析失败',
    );

    // 滑动：贴边起手要收进安全区
    const sw = planSwipe([0, H - 1], [W - 1, 0], [W, H]);
    const inSafe =
      sw.s[0] >= Math.round(W * 0.06) - 1 &&
      sw.s[1] <= H - Math.round(H * 0.07) &&
      sw.e[0] <= W - Math.round(W * 0.06) &&
      sw.e[1] >= Math.round(H * 0.05) - 1;
    add(
      '滑动安全区收敛',
      inSafe && sw.clamped,
      `(0,${H - 1})→(${W - 1},0) 收成 (${sw.s.join(',')})→(${sw.e.join(',')})`,
    );

    // 滑动时长：必须在 300~900，且长距离比短距离更慢
    const longSw = planSwipe([W / 2, H * 0.8], [W / 2, H * 0.2], [W, H]);
    const shortSw = planSwipe([W / 2, H * 0.6], [W / 2, H * 0.5], [W, H]);
    add(
      '滑动时长自适应',
      longSw.duration >= 300 &&
        longSw.duration <= 900 &&
        shortSw.duration >= 300 &&
        longSw.duration > shortSw.duration,
      `长滑 ${longSw.duration}ms > 短滑 ${shortSw.duration}ms（均在 300~900）`,
    );
  }

  // 7. 输出
  console.log('════════ 离线自检（不发请求）════════');
  let bad = 0;
  for (const r of rows) {
    if (!r.ok) bad++;
    console.log(`${r.ok ? '✅' : '❌'} ${r.name.padEnd(22, ' ')} ${r.detail}`);
  }
  console.log(`\n结果：${rows.length - bad}/${rows.length} 通过`);
  if (shot) console.log(`截图样本：${shot}`);
  return bad === 0;
}

/* ================================================================== *
 * 10. 主流程
 * ================================================================== */

/* ================================================================== *
 * 9.5 诊断模式（--diag）：设备上这份 Key 究竟能不能用
 *     存在的意义：现象是「同一个 Key 在别处能正常对话，探针却 401 code 1000」，
 *     说明大概率不是 Key 无效，而是**我们读出来的字节不对**。
 *     这里把每种切法得到的候选值全部拿去做真实鉴权，用结果说话。
 * ================================================================== */

function mmkvBuffer() {
  return adb(['exec-out', 'run-as', 'com.pocketpalai', 'cat', 'files/mmkv/model-dock'], {
    maxBuffer: 16 * 1024 * 1024,
  });
}

/** 修复前的切法，保留仅作对照，用来证明差异 */
function legacyRegexKey(buf, engineId) {
  const kb = Buffer.from(KEY_PREFIX + engineId, 'utf8');
  const idx = buf.indexOf(kb);
  if (idx < 0) return '';
  const tail = buf.slice(idx + kb.length, idx + kb.length + 256).toString('latin1');
  const m = tail.match(/^([0-9a-fA-F]{32,40}\.[A-Za-z0-9]{12,24})/);
  return m ? m[1] : '';
}

async function pingKey(key, model, timeout) {
  const r = await chat({
    key,
    model,
    timeout,
    messages: [{role: 'user', content: 'hi'}],
    extra: {max_tokens: 8},
  });
  if (r.ok) {
    return {
      ok: true,
      ms: r.ms,
      reply: String(r.json?.choices?.[0]?.message?.content ?? '').trim().slice(0, 16),
    };
  }
  return {ok: false, ms: r.ms, status: r.status, error: r.error, raw: r.rawError};
}

const pad = (s, n) => {
  const str = String(s);
  // 中文按 2 列算
  const w = [...str].reduce((acc, ch) => acc + (ch.charCodeAt(0) > 0x2e80 ? 2 : 1), 0);
  return str + ' '.repeat(Math.max(0, n - w));
};

async function diag(args) {
  console.log('════════ Key 诊断 ════════');

  if (args.key) {
    console.log(`⚠️ 你传了 --key，诊断会自动跳过设备读取，直接用它。`);
    const r = await pingKey(args.key, 'glm-4-flash', 30000);
    console.log(`  ${mask(args.key)}（${args.key.length} 字符） → ${r.ok ? `✅ 有效，${r.ms}ms` : `❌ ${r.error}`}`);
    if (r.ok) {
      console.log('\n▶ 接下来测 autoglm-phone（含截图能力）…');
      const a = await pingKey(args.key, 'autoglm-phone', 60000);
      console.log(`  ${a.ok ? `✅ 可用，${a.ms}ms，回复：${a.reply}` : `❌ ${a.error}`}`);
    }
    return;
  }

  let buf;
  try {
    buf = mmkvBuffer();
  } catch (e) {
    console.error(`❌ 读不到 mmkv：${e.message.slice(0, 120)}`);
    console.error('   请确认手机已连接、App 已安装过 com.pocketpalai。');
    return;
  }

  const names = listApiKeyNames(buf);
  console.log(`mmkv: ${(buf.length / 1024).toFixed(1)}KB，找到 ${names.length} 个 apikey 条目\n`);

  if (!names.length) {
    console.error('❌ 一个 apikey 条目都没找到 —— Key 可能根本没落到 mmkv（App 里保存失败？）');
    console.error('   可到 App「模型扩展坞 → 多引擎路由 → 智谱」重新粘贴保存后重试。');
    return;
  }

  // 1. 收集所有候选
  const probes = [];
  for (const name of names) {
    const engineId = name.slice(KEY_PREFIX.length);
    const seen = new Set();
    const exact = readMmkvString(buf, name);
    exact.forEach((c, i) => {
      if (seen.has(c.value)) return;
      seen.add(c.value);
      probes.push({
        name,
        engineId,
        value: c.value,
        how: i === 0 ? 'varint精确' : `varint精确·历史值${i}`,
      });
    });
    const legacy = legacyRegexKey(buf, engineId);
    if (legacy && !seen.has(legacy)) {
      seen.add(legacy);
      probes.push({name, engineId, value: legacy, how: '旧正则对照'});
    }
  }

  // 2. 逐个实测（只测智谱条目，别的厂家打到智谱端点没有意义）
  console.log(
    pad('条目', 26) + pad('切法', 18) + pad('长度', 6) + pad('形态', 22) + '鉴权实测',
  );
  console.log('─'.repeat(96));

  const rows = [];
  for (const p of probes) {
    const isZhipu = /zhipu|glm|bigmodel/i.test(p.engineId);
    const shape = `${p.value.slice(0, 3)}…${p.value.slice(-3)}`;
    let cell;
    if (!isZhipu) {
      cell = '· 非智谱条目，跳过';
      rows.push({...p, ok: null});
    } else {
      const r = await pingKey(p.value, 'glm-4-flash', 30000);
      rows.push({...p, ok: r.ok, result: r});
      cell = r.ok ? `✅ 有效 ${r.ms}ms` : `❌ ${r.status || 'net'} ${String(r.error).slice(0, 26)}`;
    }
    console.log(
      pad(p.engineId.slice(0, 24), 26) +
        pad(p.how, 18) +
        pad(String(p.value.length), 6) +
        pad(`${shape}(${p.value.length})`, 22) +
        cell,
    );
  }

  // 3. 结论
  const good = rows.filter(r => r.ok === true);
  console.log('\n════════ 结论 ════════');
  if (good.length) {
    const best = good[0];
    console.log(`✅ 有 ${good.length} 份 Key 实测可用：`);
    for (const g of good) console.log(`   · ${g.engineId} / ${g.how} / ${mask(g.value)}`);
    console.log(`\n→ 探针后续会优先使用「${best.engineId}」上「${best.how}」切出来的值。`);

    const legacyRow = rows.find(r => r.how === '旧正则对照' && r.engineId === best.engineId);
    if (legacyRow && legacyRow.ok === false) {
      const l = legacyRow.value;
      const t = best.value;
      console.log(
        `\n⚠️ 根因确认：「旧正则」切出的 Key 多/少了字符 —— ` +
          `旧 ${l.length} 字符 vs 正确 ${t.length} 字符。` +
          `多出来的必然是 mmkv 的长度前缀字节（0x30~0x39 = 字符 '0'~'9'，恰好是合法 hex）。`,
      );
      if (l.length > t.length && l.endsWith(t)) console.log(`   旧值 = 前置多余字符「${l.slice(0, l.length - t.length)}」 + 正确值`);
      else if (t.length > l.length) console.log(`   旧值缺尾 ${t.length - l.length} 字符`);
    }

    // 4. 用有效 Key 打 autoglm-phone
    console.log('\n▶ 用这份有效 Key 测 autoglm-phone …');
    for (const model of ['autoglm-phone', 'autoglm-phone-9b']) {
      const a = await pingKey(best.value, model, 90000);
      console.log(
        `  ${pad(model, 20)} ${a.ok ? `✅ 可用 ${a.ms}ms（回复：${a.reply || '空'}）` : `❌ ${a.status || 'net'} ${String(a.error).slice(0, 90)}`}`,
      );
      if (a.ok) break;
    }
  } else {
    const zhipuRows = rows.filter(r => r.ok === false);
    if (!zhipuRows.length) {
      console.log('⚠️ 设备上没有智谱条目可测（Key 可能配在别的 engineId 上）。');
    } else {
      console.log('❌ 所有切法都鉴权失败 —— 这次是真的 Key 有问题，不是读取问题。');
      console.log('   请到 https://open.bigmodel.cn/usercenter/proj-mgmt/apikeys 重新复制完整 Key，');
      console.log('   然后在 App「模型扩展坞 → 多引擎路由 → 智谱」粘贴保存，或直接：');
      console.log('   node scripts/probe-autoglm.mjs --diag --key sk-xxxx');
    }
    console.log(
      '\n提示：如果你在 App 里能正常对话，但这里全 401，请把 App 里那份 Key 用 --key 传进来对照，' +
        '可立刻分辨是「Key 本身」还是「设备落盘值」的问题。',
    );
  }
}

const sleep = ms => new Promise(r => setTimeout(r, ms));

const shotDigest = p =>
  createHash('md5').update(readFileSync(p)).digest('hex').slice(0, 10);

/**
 * 多步闭环：截图 → 模型 → 执行 → 再截图 → 循环。
 *
 * ⚠️ 上下文纪律（这是能不能跑起来的关键）：autoglm-phone 只有 20K 上下文，
 *    一张 1440x3200 的截图就吃掉约 4000 token。所以**历史里只放文本**
 *    （模型上一步说了什么、执行结果如何、界面变没变），图片只保留当前这一步。
 *    不这么做，第 3 步就会超窗。
 */
async function runLoop(args) {
  const screen = screenSize();
  const maxSteps = args.steps;
  const waitMs = args.wait;
  const model = args.model || 'autoglm-phone';
  const endpoint = args.endpoint;
  const key = args.key;
  const keepShots = args.keepShots;

  console.log('════════ AutoGLM 手机操控闭环 ════════');
  console.log(`任务   : ${args.task}`);
  console.log(`屏幕   : ${screen[0]}x${screen[1]}`);
  console.log(`上限   : ${maxSteps} 步 · 每步等待 ${waitMs}ms`);
  console.log(`模型   : ${model}`);
  console.log('⚠️  接下来会真实操作这台手机（点击/滑动/启动 App）。');

  if (!args.yes) {
    console.log('   3 秒后开始，要取消请按 Ctrl+C …');
    await sleep(3000);
  }

  const history = [];
  const timeline = [];
  let prevDigest = '';
  let stuckRounds = 0;
  let lastActionKey = '';
  let finished = false;

  for (let step = 1; step <= maxSteps; step++) {
    const woke = ensureScreenOn();
    if (woke) {
      console.log(`  ${woke}`);
    }
    const shot = captureScreen();
    const before = shotDigest(shot);
    const app = currentApp();
    const imgB64 = readFileSync(shot).toString('base64');

    const messages = [
      {role: 'system', content: buildSystemPrompt()},
      ...history,
      {
        role: 'user',
        content: [
          {type: 'image_url', image_url: {url: `data:image/png;base64,${imgB64}`}},
          {
            type: 'text',
            text: `${args.task}\n\n${JSON.stringify({
              current_app: app,
              step,
              timestamp: new Date().toISOString(),
            })}`,
          },
        ],
      },
    ];

    const t0 = Date.now();
    const resp = await chat({key, model, messages, timeout: args.timeout, endpoint});

    if (!resp.ok) {
      console.log(`\n[Step ${step}] ❌ 请求失败（${resp.ms}ms）：${resp.error}`);
      timeline.push({step, ok: false, error: resp.error});
      break;
    }

    const content = resp.json?.choices?.[0]?.message?.content ?? '';
    const parsed = parseModelOutput(content);
    const usage = resp.json?.usage || {};

    console.log(
      `\n[Step ${step}] ${resp.ms}ms · tokens ${usage.total_tokens ?? '?'}（prompt ${
        usage.prompt_tokens ?? '?'
      }）· app=${app}`,
    );
    if (parsed.thinking) {
      console.log(`  思考：${parsed.thinking.replace(/\s+/g, ' ').slice(0, 140)}`);
    }
    console.log(`  动作：${parsed.rawAction || '（无）'}`);

    if (parsed.finished || parsed.action === 'finish') {
      console.log(`  ✅ 任务结束：${parsed.finishedMessage || '（无说明）'}`);
      timeline.push({step, ok: true, action: 'finish', message: parsed.finishedMessage});
      finished = true;
      break;
    }

    if (parsed.action === 'unknown') {
      console.log('  ⛔ 没解析出动作，停止（可用 --raw 看模型到底回了什么）');
      timeline.push({step, ok: false, action: 'unknown'});
      break;
    }

    if (parsed.action === 'Take_over') {
      console.log('  ⛔ 模型要求人工接管（登录 / 验证码），停止');
      timeline.push({step, ok: false, action: 'Take_over'});
      break;
    }

    const desc = executeAction({parsed}, screen);
    console.log(`  执行：${desc}`);

    // ⚠️ 这里**刻意不做逐帧稳定检测**：一次 `screencap -p` 在本机要 3.4 秒
    // （无线调试 + 4MB PNG），这一趟往返天然覆盖了转场动画。
    // 再叠加「连续两帧一致」的轮询，实测每步反而多花 1.9 秒，而且页面里
    // 有呼吸光效 / 光标闪烁时永远判不稳定。固定等 waitMs 已是正确做法。
    await sleep(waitMs);
    const shot2 = captureScreen();
    const after = shotDigest(shot2);
    const afterApp = currentApp();
    const changed = after !== before;
    console.log(`  画面：${changed ? '已变化' : '没有变化'} · 前台 ${afterApp}`);

    timeline.push({
      step,
      ok: true,
      action: parsed.action,
      raw: parsed.rawAction,
      desc,
      changed,
      ms: resp.ms,
      tokens: usage.total_tokens,
    });

    // 动作没生效 → 连续两轮就认为卡死，避免白烧额度
    stuckRounds = changed ? 0 : stuckRounds + 1;
    if (stuckRounds >= 2) {
      console.log('  ⛔ 连续两步界面毫无变化，判定卡住，停止');
      break;
    }

    // 同一个动作原地重复（通常是把坐标算偏了、点空）→ 明确提示换做法
    const actionKey = `${parsed.action}:${JSON.stringify(
      parsed.args?.element ?? parsed.args?.start ?? parsed.args?.app ?? '',
    )}`;
    const repeatSame = actionKey === lastActionKey && !changed;
    lastActionKey = actionKey;

    // 历史只放文本：模型知道「做过什么 + 界面有没有反应 + 现在在哪」就够
    history.push({role: 'assistant', content: content.slice(0, 600)});
    history.push({
      role: 'user',
      content:
        `[第 ${step} 步已执行] ${parsed.rawAction} → ${desc}；` +
        `当前前台 App：${afterApp}；` +
        `${changed ? '界面已变化' : '界面没有变化（可能没点中）'}。` +
        (repeatSame
          ? '注意：这一步和上一步的动作完全相同、界面也没动，说明这个位置无效，请换坐标或换一种做法。'
          : '') +
        '请查看新截图给出下一步动作；如果任务已经完成，直接输出 finish(message="完成")。',
    });

    if (!keepShots) {
      for (const p of [shot, shot2]) {
        try {
          rmSync(p, {force: true});
        } catch {
          /* 忽略 */
        }
      }
    }
  }

  // 收尾统计
  const done = timeline.filter(t => t.ok);
  const avg = done.length
    ? Math.round(done.reduce((s, t) => s + (t.ms || 0), 0) / done.length)
    : 0;
  const totalTok = timeline.reduce((s, t) => s + (t.tokens || 0), 0);

  console.log('\n════════ 闭环结果 ════════');
  console.log(`执行 ${timeline.length} 步 · 成功解析 ${done.length} 步 · 结束方式：${
    finished ? '任务完成' : timeline.length >= maxSteps ? '到达步数上限' : '中断'
  }`);
  console.log(`平均单步：${avg}ms · 累计 tokens：${totalTok}`);
  const changes = timeline.filter(t => t.changed).length;
  console.log(`动作生效（界面变化）：${changes}/${done.length}`);
  return {timeline, finished};
}

const MATRIX = [
  // 对照组：验证 Key 本身有效、网络通
  {label: 'A. 鉴权对照 (glm-4-flash)', model: 'glm-4-flash', usePrompt: false, noShot: true, task: '你好，只回复 OK'},
  // 目标模型存在性
  {label: 'B. autoglm-phone 无图', model: 'autoglm-phone', usePrompt: true, noShot: true},
  // 主实验
  {label: 'C. autoglm-phone + 真实截图', model: 'autoglm-phone', usePrompt: true, noShot: false},
  // 备选模型名
  {label: 'D. autoglm-phone-9b 备用名', model: 'autoglm-phone-9b', usePrompt: true, noShot: true},
];

/**
 * 读当前界面的控件树（uiautomator dump）。
 * 只用来**校验落点**，不参与决策 —— dump 有 1~2s 开销，
 * 且 Flutter / Compose 自绘控件在树里可能不可见，不能当作唯一依据。
 *
 * 保留父子关系：设置页一行往往由「可点击的整行容器 + 里面一小段文字」组成，
 * 拿文字节点量偏差会得出「偏了 300px」的错误结论（模型点的其实是整行中心）。
 */
function dumpUiTree() {
  try {
    adb(['shell', 'uiautomator', 'dump', '/sdcard/window_dump.xml'], {
      stdio: ['ignore', 'ignore', 'ignore'],
      timeout: 20000,
    });
    const xml = String(
      adb(['exec-out', 'cat', '/sdcard/window_dump.xml'], {
        encoding: 'utf8',
        maxBuffer: 8 * 1024 * 1024,
      }),
    );
    const root = {attrs: {}, children: [], parent: null};
    const stack = [root];
    const re = /<(\/?)node\b([^>]*?)(\/?)>/g;
    let m;
    while ((m = re.exec(xml))) {
      const closing = m[1] === '/';
      const selfClose = m[3] === '/';
      if (closing) {
        if (stack.length > 1) {
          stack.pop();
        }
        continue;
      }
      const attrs = {};
      for (const a of m[2].matchAll(/([\w-]+)="([^"]*)"/g)) {
        attrs[a[1]] = a[2];
      }
      const node = {attrs, children: [], parent: stack[stack.length - 1]};
      stack[stack.length - 1].children.push(node);
      if (!selfClose) {
        stack.push(node);
      }
    }
    return root;
  } catch {
    return null;
  }
}

/** 树 → 扁平数组（带 parent），附 bounds 解析。 */
function flattenUi(root) {
  const out = [];
  const walk = n => {
    const b = String(n.attrs?.bounds || '').match(
      /\[(-?\d+),(-?\d+)\]\[(-?\d+),(-?\d+)\]/,
    );
    if (b) {
      out.push({
        node: n,
        left: Number(b[1]),
        top: Number(b[2]),
        right: Number(b[3]),
        bottom: Number(b[4]),
        clickable: n.attrs?.clickable === 'true',
        text: n.attrs?.text || '',
        desc: n.attrs?.['content-desc'] || '',
      });
    }
    (n.children || []).forEach(walk);
  };
  (root.children || []).forEach(walk);
  return out;
}

/** 从某节点往上找最近的可点击祖先（整行容器）。 */
function clickableBoxOf(entry) {
  let n = entry.node;
  while (n && n.attrs) {
    if (n.attrs.clickable === 'true') {
      const b = String(n.attrs.bounds || '').match(
        /\[(-?\d+),(-?\d+)\]\[(-?\d+),(-?\d+)\]/,
      );
      if (b) {
        return {
          left: Number(b[1]),
          top: Number(b[2]),
          right: Number(b[3]),
          bottom: Number(b[4]),
          clickable: true,
          lifted: n !== entry.node,
        };
      }
    }
    n = n.parent;
  }
  return {
    left: entry.left,
    top: entry.top,
    right: entry.right,
    bottom: entry.bottom,
    clickable: false,
    lifted: false,
  };
}

/**
 * 落点精度校验（`--aim "显示"`）：让模型点某个目标，**不执行**，
 * 而是把它给的坐标和 uiautomator 里的真实控件边框对比，算出偏差。
 *
 * 这是回答「手势到底准不准」最直接的方式：不算玄学，直接量像素差。
 */
async function runAimCheck(args, key, endpoint) {
  const target = args.aim;
  const screen = screenSize();
  const shot = captureScreen();
  // 诊断模式默认不保留截图；分支多，统一放到进程退出时清
  if (!args.keepShots) {
    process.once('exit', () => {
      try {
        rmSync(shot, {force: true});
      } catch {
        /* ignore */
      }
    });
  }
  const imgB64 = readFileSync(shot).toString('base64');

  console.log('════════ 落点精度校验 ════════');
  console.log(`目标   : ${target}`);
  console.log(`屏幕   : ${screen[0]}x${screen[1]}`);

  const resp = await chat({
    key,
    model: args.model,
    timeout: args.timeout,
    endpoint,
    messages: [
      {role: 'system', content: buildSystemPrompt()},
      {
        role: 'user',
        content: [
          {
            type: 'image_url',
            image_url: {url: `data:image/png;base64,${imgB64}`},
          },
          {
            type: 'text',
            text:
              `点击屏幕上文字为「${target}」的那一项。` +
              '只输出一个 Tap 动作，不要 finish，不要做任何其他操作。\n\n' +
              JSON.stringify({current_app: currentApp()}),
          },
        ],
      },
    ],
  });

  if (!resp.ok) {
    console.log(`❌ 请求失败（${resp.ms}ms）：${resp.error}`);
    return;
  }

  const content = resp.json?.choices?.[0]?.message?.content ?? '';
  const parsed = parseModelOutput(content);
  console.log(`模型   : ${parsed.rawAction || '（无动作）'}`);

  const coord = parsed.args?.element
    ? resolveCoords(parsed.args.element, screen)
    : null;
  if (parsed.action !== 'Tap') {
    console.log(
      `⚠️ 模型没有给出点击，而是「${parsed.action}」——通常说明目标不在当前视野。`,
    );
    console.log('   请先把页面滚到能看到该目标，再运行 --aim。');
    return;
  }
  if (!coord) {
    console.log('❌ 没有可用的坐标，无法校验');
    return;
  }
  console.log(`换算   : ${coord.mode} → 像素 (${coord.px[0]}, ${coord.px[1]})`);

  const tree = dumpUiTree();
  const nodes = tree ? flattenUi(tree) : [];
  if (!nodes.length) {
    console.log('⚠️ uiautomator 取不到控件树，本次无法量偏差（坐标本身仍可用）');
    return;
  }

  const norm = s => String(s || '').replace(/\s+/g, '');
  const want = norm(target);
  const usable = nodes.filter(n => n.right > n.left && n.bottom > n.top);
  // 先找完全相等的，再退到「包含」——避免「显示」误命中「显示大小」
  const exact = usable.filter(
    n => norm(n.text) === want || norm(n.desc) === want,
  );
  const loose = usable.filter(
    n => norm(n.text).includes(want) || norm(n.desc).includes(want),
  );
  const pool = exact.length ? exact : loose;
  pool.sort(
    (a, b) =>
      (a.right - a.left) * (a.bottom - a.top) -
      (b.right - b.left) * (b.bottom - b.top),
  );

  if (!pool.length) {
    console.log(
      `⚠️ 控件树里没有文字含「${target}」的节点（可能是自绘控件），无法量偏差`,
    );
    return;
  }

  // 用「可点击的整行容器」作为判定基准；找不到才退回文字节点本身
  const box = clickableBoxOf(pool[0]);
  const cx = Math.round((box.left + box.right) / 2);
  const cy = Math.round((box.top + box.bottom) / 2);
  const [px, py] = coord.px;
  const inside =
    px >= box.left && px <= box.right && py >= box.top && py <= box.bottom;
  const dx = px - cx;
  const dy = py - cy;
  const dist = Math.round(Math.hypot(dx, dy));

  console.log(
    `真实控件: [${box.left},${box.top}][${box.right},${box.bottom}] · 中心 (${cx},${cy}) · ${
      box.clickable ? '可点击' : '不可点击'
    }${box.lifted ? '（基准取的是可点击父容器）' : ''}`,
  );
  console.log(`偏差   : Δx=${dx} Δy=${dy} · 直线距离 ${dist}px`);
  console.log(
    `结论   : ${inside ? '✅ 命中目标' : '❌ 落在目标之外'}（${
      inside ? '在框内' : '在框外'
    }）`,
  );
  const short = Math.min(box.right - box.left, box.bottom - box.top);
  console.log(
    `余量   : 控件短边 ${short}px；偏差 ${dist}px ≈ 短边的 ${Math.round(
      (dist / Math.max(short, 1)) * 100,
    )}%`,
  );
}

async function main() {
  const args = parseArgs(process.argv.slice(2));

  if (args.selfcheck) {
    const ok = selfcheck();
    process.exit(ok ? 0 : 1);
  }

  if (args.diag) {
    await diag(args);
    return;
  }

  const prov = PROVIDERS[args.provider] || PROVIDERS.zhipu;
  const endpoint = `${prov.base}/chat/completions`;
  if (args.provider !== 'zhipu') {
    // 换 provider 时模型名跟着换（魔搭用 ZhipuAI/AutoGLM-Phone-9B）
    args.model = args.model === 'autoglm-phone' ? prov.defaultModel : args.model;
  }
  args.endpoint = endpoint;

  const {key, source} = resolveKey(args);
  if (!key) {
    console.error(`❌ 拿不到 API Key（${source}）`);
    console.error('   用 --key sk-xxx 传入，或先导出 ZHIPU_API_KEY');
    process.exit(2);
  }

  if (args.aim) {
    console.log(`Key : ${mask(key)}（${source}）`);
    await runAimCheck(args, key, endpoint);
    return;
  }

  if (args.loop) {
    console.log(`Key : ${mask(key)}（${source}）`);
    await runLoop({...args, key, endpoint});
    return;
  }

  const screen = screenSize();
  let shotPath = args.shot;
  let app = 'unknown';

  let note = args.noShot ? '不传图' : '实时截图';
  if (!args.noShot && !shotPath) {
    try {
      shotPath = captureScreen();
      app = currentApp();
    } catch (e) {
      console.warn(`⚠️ 截图失败（${e.message.slice(0, 80)}），本次改为不传图`);
      args.noShot = true;
      note = '截图失败→降级不传图';
    }
  }

  if (!args.json) {
    console.log('════════ AutoGLM-Phone 探针 ════════');
    console.log(`Key    : ${mask(key)}（来源：${source}）`);
    console.log(`入口   : ${endpoint}`);
    console.log(`屏幕   : ${screen[0]}x${screen[1]}`);
    console.log(`前台   : ${app}`);
    console.log(`截图   : ${shotPath || '—'}（${note}）`);
    console.log(`任务   : ${args.task}`);
  }

  const base = {
    key,
    endpoint,
    task: args.task,
    timeout: args.timeout,
    verbose: args.verbose,
    raw: args.raw,
    screen,
    currentApp: app,
  };

  const results = [];
  if (args.matrix) {
    for (const caseSpec of MATRIX) {
      const useShot = caseSpec.noShot ? '' : shotPath;
      const r = await probe({
        ...base,
        label: caseSpec.label,
        model: caseSpec.model,
        usePrompt: caseSpec.usePrompt,
        imagePath: useShot || '',
        noShot: !useShot,
      });
      r.screen = screen;
      results.push(r);
      if (!args.json) printResult(r, args);
      // 鉴权都失败就不用继续烧时间了
      if (caseSpec.model === 'glm-4-flash' && !r.ok) {
        if (!args.json) console.log('\n⛔ 对照组鉴权失败，后续用例无意义，提前结束。');
        break;
      }
    }
  } else {
    const r = await probe({
      ...base,
      label: 'single',
      model: args.model,
      usePrompt: true,
      imagePath: args.noShot ? '' : shotPath,
      noShot: args.noShot,
    });
    r.screen = screen;
    results.push(r);
    if (!args.json) printResult(r, args);
  }

  // --exec：只对最后一个成功且有动作的结果执行
  if (args.exec) {
    const cand = [...results].reverse().find(r => r.ok && r.parsed && r.parsed.action !== 'unknown');
    if (cand) {
      console.log(`\n▶ 执行动作（--exec）：${cand.parsed.action}`);
      try {
        console.log(`  ${executeAction(cand, screen)}`);
      } catch (e) {
        console.log(`  执行失败：${e.message.slice(0, 120)}`);
      }
    } else {
      console.log('\n（--exec 未执行：没有可用的动作）');
    }
  }

  // 结论
  if (!args.json) {
    const okCases = results.filter(r => r.ok);
    const modelOk = okCases.filter(r => r.model.startsWith('autoglm'));
    console.log('\n════════ 结论 ════════');
    console.log(`成功请求：${okCases.length}/${results.length}`);
    if (modelOk.length) {
      const r = modelOk[modelOk.length - 1];
      console.log(`autoglm 可用：是（${r.model}）`);
      if (r.parsed.format === 'answer-tag') console.log('返回格式：<think>/<answer> 包裹 ✅ 与官方 prompt 匹配');
      else console.log(`返回格式：${r.parsed.format}（与官方 prompt 不完全一致，需适配）`);
      if (r.coords) console.log(`坐标体系：${r.coords.mode}`);
    } else {
      console.log('autoglm 可用：否（见上方错误）');
    }
  } else {
    console.log(JSON.stringify(results.map(r => ({...r, content: args.raw ? r.content : undefined})), null, 2));
  }
}

main().catch(e => {
  console.error('探针异常：', e?.stack || e?.message || e);
  process.exit(1);
});
