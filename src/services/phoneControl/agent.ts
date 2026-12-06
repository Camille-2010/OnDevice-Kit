import {modelDockStore} from '../../store';
import {recordDockKpi} from '../modelDock/kpi';
import * as RNFS from '@dr.pogodin/react-native-fs';
import {
  captureScreen,
  currentPackageName,
  dumpNodes,
  launchApp,
  longPressAt,
  pressBack,
  pressHome,
  screenSize,
  swipeOn,
  tapAt,
  typeText,
} from './index';
import {shizukuTap} from './shizuku';
import {checkShellCommand, resolveUserPath} from './pathGuard';
import {
  wrapUntrusted,
  wrapUntrustedScreen,
} from '../talents/untrustedContent';
import {getLinuxBoxInfo, sandboxExec} from '../linuxBox';

/**
 * 「操作手机」Agent 循环 —— 用户说一句话，手机自动执行到完成。
 *
 * 协议与执行规则**逐行移植自 scripts/probe-autoglm.mjs**（已在本机
 * 小米 12 + 真实 Key 上跑通过闭环），差异只有执行层：
 *   · 探针用 adb shell input —— App 内用无障碍服务（支持中文输入）；
 *   · 探针截屏写临时文件 —— App 内 takeScreenshot 直接回 base64。
 *
 * 每一步：截屏 → AutoGLM（autoglm-phone）→ 解析 <answer> → 执行动作 →
 * 把「做了什么 + 界面有没有反应」写回历史 → 再截屏，直到
 * finish / 超步数 / 连续两步无变化（判定卡死）。
 */

const ENDPOINT = 'https://open.bigmodel.cn/api/paas/v4/chat/completions';
const AUTOGLOM_MODEL = 'autoglm-phone';

/** 常用应用名 → 包名（模型说「打开微信」时用它换算 Launch 目标）。 */
const APP_PACKAGES: Record<string, string> = {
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
function pkgFor(name: string): string {
  const n = String(name || '').trim();
  if (!n) {
    return '';
  }
  if (APP_PACKAGES[n]) {
    return APP_PACKAGES[n];
  }
  if (/^[a-z][a-z0-9_]*(\.[a-z0-9_]+)+$/i.test(n)) {
    return n;
  }
  const clean = n
    .replace(/^(打开|启动|进入|运行)/, '')
    .replace(/(App|应用)$/i, '');
  for (const [label, pkg] of Object.entries(APP_PACKAGES)) {
    if (clean === label) {
      return pkg;
    }
  }
  for (const [label, pkg] of Object.entries(APP_PACKAGES)) {
    if (clean.includes(label) || label.includes(clean)) {
      return pkg;
    }
  }
  return '';
}

/** 官方 system prompt（逐字取自 zai-org/Open-AutoGLM），含日期注入。 */
function buildSystemPrompt(): string {
  const now = new Date();
  const names = [
    '星期日',
    '星期一',
    '星期二',
    '星期三',
    '星期四',
    '星期五',
    '星期六',
  ];
  const pad = (n: number) => String(n).padStart(2, '0');
  const formattedDate = `${now.getFullYear()}年${pad(now.getMonth() + 1)}月${pad(
    now.getDate(),
  )}日 ${names[now.getDay()]}`;

  return (
    `今天的日期是: ${formattedDate}\n` +
    `你是一个智能体分析专家，可以根据操作历史和当前状态图执行一系列操作来完成任务。\n` +
    `你必须严格按照要求输出以下格式：\n<think>{think}</think>\n<answer>{action}</answer>\n\n` +
    `其中：\n- {think} 是对你为什么选择这个操作的简短推理说明。\n` +
    `- {action} 是本次执行的具体操作指令，必须严格遵循下方定义的指令格式。\n\n` +
    `操作指令及其作用如下：\n` +
    `- do(action="Launch", app="xxx")\n` +
    `    Launch是启动目标app的操作，这比通过主屏幕导航更快。此操作完成后，您将自动收到结果状态的截图。\n` +
    `- do(action="Tap", element=[x,y])\n` +
    `    Tap是点击操作，点击屏幕上的特定点。可用此操作点击按钮、选择项目、从主屏幕打开应用程序，或与任何可点击的用户界面元素进行交互。坐标系统从左上角 (0,0) 开始到右下角（999,999)结束。此操作完成后，您将自动收到结果状态的截图。\n` +
    `- do(action="Tap", element=[x,y], message="重要操作")\n` +
    `    基本功能同Tap，点击涉及财产、支付、隐私等敏感按钮时触发。\n` +
    `- do(action="Type", text="xxx")\n` +
    `    Type是输入操作，在当前聚焦的输入框中输入文本。使用此操作前，请确保输入框已被聚焦（先点击它）。输入的文本将像使用键盘输入一样输入。操作完成后，您将自动收到结果状态的截图。\n` +
    `- do(action="Type_Name", text="xxx")\n` +
    `    Type_Name是输入人名的操作，基本功能同Type。\n` +
    `- do(action="Interact")\n` +
    `    Interact是当有多个满足条件的选项时而触发的交互操作，询问用户如何选择。\n` +
    `- do(action="Swipe", start=[x1,y1], end=[x2,y2])\n` +
    `    Swipe是滑动操作，通过从起始坐标拖动到结束坐标来执行滑动手势。可用于滚动内容、在屏幕之间导航、下拉通知栏以及项目栏或进行基于手势的导航。坐标系统从左上角 (0,0) 开始到右下角（999,999)结束。滑动持续时间会自动调整以实现自然的移动。此操作完成后，您将自动收到结果状态的截图。\n` +
    `- do(action="Note", message="True")\n` +
    `    记录当前页面内容以便后续总结。\n` +
    `- do(action="Call_API", instruction="xxx")\n` +
    `    总结或评论当前页面或已记录的内容。\n` +
    `- do(action="Long Press", element=[x,y])\n` +
    `    Long Pres是长按操作，在屏幕上的特定点长按指定时间。可用于触发上下文菜单、选择文本或激活长按交互。坐标系统从左上角 (0,0) 开始到右下角（999,999)结束。此操作完成后，您将自动收到结果状态的屏幕截图。\n` +
    `- do(action="Double Tap", element=[x,y])\n` +
    `    Double Tap在屏幕上的特定点快速连续点按两次。使用此操作可以激活双击交互，如缩放、选择文本或打开项目。坐标系统从左上角 (0,0) 开始到右下角（999,999)结束。此操作完成后，您将自动收到结果状态的屏幕截图。\n` +
    `- do(action="Take_over", message="xxx")\n` +
    `    Take_over是接管操作，表示在登录和验证阶段需要用户协助。\n` +
    `- do(action="Back")\n` +
    `    导航返回到上一个屏幕或关闭当前对话框。相当于按下 Android 的返回按钮。使用此操作可以从更深的屏幕返回、关闭弹出窗口或退出当前上下文。此操作完成后，您将自动收到结果状态的截图。\n` +
    `- do(action="Home")\n` +
    `    Home是回到系统桌面的操作，相当于按下 Android 主屏幕按钮。使用此操作可退出当前应用并返回启动器，或从已知状态启动新任务。此操作完成后，您将自动收到结果状态的截图。\n` +
    `- do(action="Wait", duration="x seconds")\n` +
    `    等待页面加载，x为需要等待多少秒。\n` +
    `- finish(message="xxx")\n` +
    `    finish是结束任务的操作，表示准确完整完成任务，message是终止信息。\n\n` +
    `必须遵循的规则：\n` +
    `1. 在执行任何操作前，先检查当前app是否是目标app，如果不是，先执行 Launch。\n` +
    `2. 如果进入到了无关页面，先执行 Back。如果执行Back后页面没有变化，请点击页面左上角的返回键进行返回，或者右上角的X号关闭。\n` +
    `3. 如果页面未加载出内容，最多连续 Wait 三次，否则执行 Back重新进入。\n` +
    `4. 如果页面显示网络问题，需要重新加载，请点击重新加载。\n` +
    `5. 如果当前页面找不到目标联系人、商品、店铺等信息，可以尝试 Swipe 滑动查找。\n` +
    `6. 遇到价格区间、时间区间等筛选条件，如果没有完全符合的，可以放宽要求。\n` +
    `7. 在做小红书总结类任务时一定要筛选图文笔记。\n` +
    `8. 购物车全选后再点击全选可以把状态设为全不选，在做购物车任务时，如果购物车里已经有商品被选中时，你需要点击全选后再点击取消全选，再去找需要购买或者删除的商品。\n` +
    `9. 在做外卖任务时，如果相应店铺购物车里已经有其他商品你需要先把购物车清空再去购买用户指定的外卖。\n` +
    `10. 在做点外卖任务时，如果用户需要点多个外卖，请尽量在同一店铺进行购买，如果无法找到可以下单，并说明某个商品未找到。\n` +
    `11. 请严格遵循用户意图执行任务，用户的特殊要求可以执行多次搜索，滑动查找。\n` +
    `12. 在选择日期时，如果原滑动方向与预期日期越来越远，请向反方向滑动查找。\n` +
    `13. 执行任务过程中如果有多个可选择的项目栏，请逐个查找每个项目栏，直到完成任务，一定不要在同一项目栏多次查找，从而陷入死循环。\n` +
    `14. 在执行下一步操作前请一定要检查上一步的操作是否生效，如果点击没生效，可能因为app反应较慢，请先稍微等待一下，如果还是不生效请调整一下点击位置重试，如果仍然不生效请跳过这一步继续任务，并在finish message说明点击不生效。\n` +
    `15. 在执行任务中如果遇到滑动不生效的情况，请调整一下起始点位置，增大滑动距离重试，如果还是滑不动，可能是已经滑到底了，请向反方向滑动。\n` +
    `16. 在做游戏任务时如果在战斗页面如果有自动战斗一定要开启自动战斗。\n` +
    `17. 如果没有合适的搜索结果，可能是因为搜索页面不对，请返回到搜索页面的上一级尝试重新搜索，如果尝试三次返回上一级搜索后仍然没有符合要求的结果，执行 finish(message="原因")。\n` +
    `18. 在结束任务前请一定要仔细检查任务是否完整准确的完成，如果出现错选、漏选、多选的情况，请返回之前的步骤进行纠正。\n`
  );
}

/** 解析动作括号内的 key=value 参数（字符串 / 数字数组 / 裸值）。 */
function parseActionArgs(inner: string): Record<string, any> {
  const out: Record<string, any> = {};
  const re = /(\w+)\s*=\s*("([^"]*)"|\[([^\]]*)\]|'([^']*)'|([^\s,)]+))/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(inner))) {
    const k = m[1];
    if (m[3] !== undefined) {
      out[k] = m[3];
    } else if (m[4] !== undefined) {
      out[k] = m[4].split(',').map(s => Number(s.trim()));
    } else if (m[5] !== undefined) {
      out[k] = m[5];
    } else {
      out[k] = m[6];
    }
  }
  return out;
}

/**
 * 从文本里取出 `name( ... )` 括号内的原文。
 * ⚠️ 手写扫描数括号层级（正则在嵌套括号 / 引号内括号处会切错——探针踩过）。
 */
function extractCall(scope: string, name: string): string | null {
  const re = new RegExp(`${name}\\s*\\(`, 'g');
  const m = re.exec(scope);
  if (!m) {
    return null;
  }
  const start = re.lastIndex;
  let depth = 1;
  let quote: string | null = null;
  for (let i = start; i < scope.length; i++) {
    const ch = scope[i];
    if (quote) {
      if (ch === '\\') {
        i++;
        continue;
      }
      if (ch === quote) {
        quote = null;
      }
      continue;
    }
    if (ch === '"' || ch === "'" || ch === '“' || ch === '”') {
      quote = ch === '“' ? '”' : ch;
      continue;
    }
    if (ch === '(') {
      depth++;
    } else if (ch === ')') {
      depth--;
      if (depth === 0) {
        return scope.slice(start, i);
      }
    }
  }
  return null;
}

export interface ParsedAction {
  thinking: string;
  rawAction: string;
  action: string;
  args: Record<string, any>;
  finished: boolean;
  finishedMessage: string;
  format: string;
}

/** 解析 AutoGLM 输出：<think>/<answer>/do(...)/finish(...)，含旧版 JSON 兜底。 */
function parseModelOutput(content: string): ParsedAction {
  const result: ParsedAction = {
    thinking: '',
    rawAction: '',
    action: 'unknown',
    args: {},
    finished: false,
    finishedMessage: '',
    format: 'unknown',
  };
  if (!content) {
    return result;
  }

  const think =
    content.match(/<think>([\s\S]*?)<\/think>/) ||
    content.match(
      /(?:^|\n)\s*think:\s*([\s\S]*?)(?=\n\s*(?:do\(|finish\()|$)/i,
    );
  if (think) {
    result.thinking = think[1].trim();
  }

  const ans = content.match(/<answer>([\s\S]*?)<\/answer>/);
  const scope = ans ? ans[1] : content;
  if (ans) {
    result.format = 'answer-tag';
  } else if (/do\(|finish\(/.test(content)) {
    result.format = 'bare-do';
  } else {
    result.format = 'no-action';
  }

  const finInner = extractCall(scope, 'finish');
  if (finInner !== null) {
    const mm = finInner.match(/message\s*=\s*"([\s\S]*?)"\s*$/);
    result.action = 'finish';
    result.finished = true;
    result.finishedMessage = mm ? mm[1] : finInner.trim();
    result.rawAction = `finish(${finInner})`;
    return result;
  }

  const doInner = extractCall(scope, 'do');
  if (doInner !== null) {
    result.rawAction = `do(${doInner})`;
    const args = parseActionArgs(doInner);
    if (args.action) {
      result.action = args.action;
      delete args.action;
      result.args = args;
    }
    return result;
  }

  if (content.trim().startsWith('{')) {
    try {
      const j = JSON.parse(content.trim());
      if (j.action) {
        result.action = j.action;
        result.args = j;
        result.format = 'legacy-json';
      }
    } catch {
      /* ignore */
    }
  }
  return result;
}

/**
 * 坐标换算：0~999 归一化 / 绝对像素 / bbox 四值，三个坑逐个堵住
 * （bbox 取中心、负值哨兵判无效、绝对像素 clamp 到屏内）。
 */
function resolveCoords(
  arr: number[],
  screen: [number, number],
): {px: [number, number]; mode: string} | null {
  const [W, H] = screen;
  if (!Array.isArray(arr) || arr.length < 2) {
    return null;
  }
  if (arr.some(n => !Number.isFinite(n))) {
    return null;
  }
  if (arr.length >= 4) {
    const [x1, y1, x2, y2] = arr;
    return resolveCoords([(x1 + x2) / 2, (y1 + y2) / 2], screen);
  }
  const [x, y] = arr;
  if (x < 0 || y < 0) {
    return null;
  }
  const clamp = (v: number, max: number) => Math.max(0, Math.min(max, v));
  if (x <= 999 && y <= 999) {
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
 * 滑动安全区收敛 + 时长自适应（左右 6% / 顶 5% / 底 7% 的手势区不进；
 * 约 2px/ms，夹在 300~900ms——低于 300 变 fling，高于 900 变拖拽）。
 */
function planSwipe(
  start: [number, number],
  end: [number, number],
  screen: [number, number],
): {s: [number, number]; e: [number, number]; durationMs: number} {
  const [W, H] = screen;
  const insetX = Math.round(W * 0.06);
  const insetTop = Math.round(H * 0.05);
  const insetBottom = Math.round(H * 0.07);
  const clampPt = ([x, y]: [number, number]): [number, number] => [
    Math.max(insetX, Math.min(W - insetX - 1, x)),
    Math.max(insetTop, Math.min(H - insetBottom - 1, y)),
  ];
  const s = clampPt(start);
  const e = clampPt(end);
  const dist = Math.hypot(e[0] - s[0], e[1] - s[1]);
  const durationMs = Math.max(300, Math.min(900, Math.round(dist / 2)));
  return {s, e, durationMs};
}

const sleep = (ms: number) =>
  new Promise<void>(resolve => setTimeout(resolve, ms));

export type PhoneAgentEvent =
  | {type: 'step'; step: number; text: string; thinking?: string}
  | {type: 'done'; text: string}
  | {type: 'blocked'; text: string}
  | {type: 'error'; text: string};

export interface PhoneAgentResult {
  finished: boolean;
  steps: number;
  message: string;
  /** true = 失败源于网络/接口/模型本身（可用另一家通道重试） */
  infra?: boolean;
}

export interface PhoneAgentOptions {
  maxSteps?: number;
  waitMs?: number;
  /** 每步进度回调（对话页把它画成气泡）。 */
  onEvent: (e: PhoneAgentEvent) => void;
  /** 用户点「停止」时 abort。 */
  signal?: AbortSignal;
}

/**
 * AutoGLM 通道（智谱云，autoglm-phone）。
 * infra=true 的返回表示失败源于网络/接口/模型本身——调用方会自动
 * 切 GUI-Plus（阿里）重试；任务级失败（卡住/到步数/人工接管）不重试。
 */
async function runAutoGLMLoop(
  task: string,
  opts: PhoneAgentOptions,
  apiKey: string,
): Promise<PhoneAgentResult> {
  const size = await screenSize();
  const screen: [number, number] = [size.width, size.height];
  const maxSteps = opts.maxSteps ?? 10;
  const waitMs = opts.waitMs ?? 1500;

  const system = buildSystemPrompt();
  const history: {role: string; content: any}[] = [];
  let prevShot = '';
  let stuckRounds = 0;
  let lastActionKey = '';
  let finished = false;
  let finalMessage = '';
  let stepsDone = 0;

  for (let step = 1; step <= maxSteps; step++) {
    if (opts.signal?.aborted) {
      opts.onEvent({type: 'blocked', text: '已手动停止'});
      break;
    }

    // 1) 截屏（base64 直接进请求，不落盘）
    const shot = await captureScreen();
    prevShot = shot.base64;
    const app = await currentPackageName();

    // 2) 组请求：system + 历史 + （新截图 + 任务与元信息）
    const messages = [
      {role: 'system', content: system},
      ...history,
      {
        role: 'user',
        content: [
          {
            type: 'image_url',
            image_url: {url: `data:image/png;base64,${shot.base64}`},
          },
          {
            type: 'text',
            text: `${task}\n\n${JSON.stringify({
              current_app: app,
              step,
              timestamp: new Date().toISOString(),
            })}`,
          },
        ],
      },
    ];

    // 3) AutoGLM 决策（参数与探针完全一致）
    const ac = new AbortController();
    const onAbort = () => ac.abort();
    opts.signal?.addEventListener('abort', onAbort, {once: true});
    if (opts.signal?.aborted) {
      ac.abort();
    }
    const timer = setTimeout(() => ac.abort(), 180000);
    let json: any = null;
    let netError: string | null = null;
    try {
      const res = await fetch(ENDPOINT, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${apiKey}`,
          Accept: 'application/json',
        },
        body: JSON.stringify({
          model: AUTOGLOM_MODEL,
          messages,
          temperature: 0.0,
          top_p: 0.85,
          frequency_penalty: 0.2,
          max_tokens: 2048,
          stream: false,
        }),
        signal: ac.signal,
      });
      const text = await res.text();
      if (!res.ok) {
        netError = `接口返回 ${res.status}：${text.slice(0, 160)}`;
      } else {
        json = JSON.parse(text);
      }
    } catch (e: any) {
      netError =
        e?.name === 'AbortError'
          ? `请求超时（180 秒）`
          : e?.message || '网络错误';
    } finally {
      clearTimeout(timer);
      opts.signal?.removeEventListener('abort', onAbort);
    }
    if (opts.signal?.aborted) {
      opts.onEvent({type: 'blocked', text: '已手动停止'});
      return {finished: false, steps: stepsDone, message: '已手动停止'};
    }
    if (netError) {
      opts.onEvent({type: 'error', text: netError});
      return {finished: false, steps: stepsDone, message: netError, infra: true};
    }

    const content = json?.choices?.[0]?.message?.content ?? '';
    const parsed = parseModelOutput(content);

    // 4) 分支处理
    if (parsed.finished || parsed.action === 'finish') {
      finished = true;
      stepsDone = step;
      finalMessage = parsed.finishedMessage || '任务完成';
      opts.onEvent({type: 'done', text: finalMessage});
      break;
    }
    if (parsed.action === 'unknown') {
      const msg = `第 ${step} 步没能解析出动作，已停止`;
      opts.onEvent({type: 'error', text: msg});
      return {finished: false, steps: step, message: msg, infra: true};
    }
    if (parsed.action === 'Take_over' || parsed.action === 'Interact') {
      const msg = `第 ${step} 步模型请求人工接管：${
        parsed.args?.message ?? '（登录 / 验证码等）'
      }。请手动完成后重新发起新任务`;
      opts.onEvent({type: 'blocked', text: msg});
      return {finished: false, steps: step, message: msg};
    }

    // 5) 执行动作（与探针 executeAction 同一套映射，执行层换成无障碍）
    const {action, args} = parsed;
    const toPx = (arr: any): [number, number] | null => {
      const r = resolveCoords(arr, screen);
      return r ? r.px : null;
    };
    let desc = '';
    switch (action) {
      case 'Tap': {
        const px = toPx(args.element);
        if (!px) {
          desc = '坐标无效，跳过';
          break;
        }
        const r = await tapAt(px[0], px[1]);
        desc = `点击 ${r.x},${r.y}${r.snapped ? `（吸附：${r.label}）` : ''}`;
        break;
      }
      case 'Long Press': {
        const px = toPx(args.element);
        if (!px) {
          desc = '坐标无效，跳过';
          break;
        }
        await longPressAt(px[0], px[1], 800);
        desc = `长按 ${px[0]},${px[1]}`;
        break;
      }
      case 'Double Tap': {
        const px = toPx(args.element);
        if (!px) {
          desc = '坐标无效，跳过';
          break;
        }
        await tapAt(px[0], px[1], {snap: false});
        await tapAt(px[0], px[1], {snap: false});
        desc = `双击 ${px[0]},${px[1]}`;
        break;
      }
      case 'Swipe': {
        const s0 = toPx(args.start);
        const e0 = toPx(args.end);
        if (!s0 || !e0) {
          desc = '坐标无效，跳过';
          break;
        }
        const plan = planSwipe(s0, e0, screen);
        await swipeOn(
          plan.s[0],
          plan.s[1],
          plan.e[0],
          plan.e[1],
          screen[0],
          screen[1],
        );
        desc = `滑动 ${plan.s[0]},${plan.s[1]} → ${plan.e[0]},${plan.e[1]}（${plan.durationMs}ms）`;
        break;
      }
      case 'Back':
        await pressBack();
        desc = '返回';
        break;
      case 'Home':
        await pressHome();
        desc = '回桌面';
        break;
      case 'Launch': {
        const pkg = pkgFor(String(args.app || ''));
        if (!pkg) {
          desc = `不认识的应用「${args.app ?? ''}」，跳过`;
          break;
        }
        const ok = await launchApp(pkg);
        desc = ok ? `启动 ${pkg}` : `启动 ${pkg} 失败`;
        break;
      }
      case 'Type':
      case 'Type_Name': {
        const t = String(args.text || args.content || '');
        if (!t) {
          desc = '没有要输入的文字，跳过';
          break;
        }
        // 无障碍 SET_TEXT:中文原生支持;500 字上限(LLM06 过度代理——
        // 防止借用户身份发送超长消息,长文可分段)
        const ok = await typeText(t.slice(0, 500));
        desc = ok
          ? `输入「${t.slice(0, 20)}」`
          : '输入失败（找不到聚焦的输入框，请先点击它）';
        break;
      }
      case 'Wait': {
        const secs = Number(
          String(args.duration || '2').replace(/[^\d.]/g, ''),
        );
        const ms = Math.max(
          500,
          Math.min(10000, (Number.isFinite(secs) ? secs : 2) * 1000),
        );
        await sleep(ms);
        desc = `等待 ${Math.round(ms / 1000)} 秒`;
        break;
      }
      case 'Note':
      case 'Call_API': {
        desc = '（记录 / 总结，无需操作）';
        break;
      }
      default:
        desc = `动作 ${action} 不执行`;
    }
    stepsDone = step;
    opts.onEvent({
      type: 'step',
      step,
      text: `第 ${step} 步 · ${desc}`,
      thinking: parsed.thinking,
    });

    // 6) 停一停等转场（探针验证过：固定 sleep 比逐帧比对更正确）
    await sleep(waitMs);

    // 7) 界面变化检测（两次截屏 base64 直接比对）+ 卡死判定
    const shot2 = await captureScreen();
    const changed = shot2.base64 !== prevShot;
    prevShot = shot2.base64;
    stuckRounds = changed ? 0 : stuckRounds + 1;
    if (stuckRounds >= 2) {
      const msg = '连续两步界面毫无变化，判定卡住，已停止';
      opts.onEvent({type: 'error', text: msg});
      return {finished: false, steps: step, message: msg};
    }

    // 同一动作原地重复且界面没动 → 提示模型换做法
    const actionKey = `${action}:${JSON.stringify(
      args.element ?? args.start ?? args.app ?? '',
    )}`;
    const repeatSame = actionKey === lastActionKey && !changed;
    lastActionKey = actionKey;

    // 8) 历史只放文本：模型知道「做过什么 + 界面有没有反应」就够
    history.push({role: 'assistant', content: content.slice(0, 600)});
    history.push({
      role: 'user',
      content:
        `[第 ${step} 步已执行] ${parsed.rawAction} → ${desc}；` +
        `当前前台 App：${app}；` +
        `${changed ? '界面已变化' : '界面没有变化（可能没点中）'}。` +
        (repeatSame
          ? '注意：这一步和上一步完全相同且界面没动，说明这个位置无效，请换坐标或换做法。'
          : '') +
        '请查看新截图给出下一步动作；如果任务已完成，直接输出 finish(message="完成")。',
    });
  }

  if (!finished && stepsDone >= maxSteps) {
    finalMessage = `已执行 ${stepsDone} 步到达上限，任务未标记完成`;
    opts.onEvent({type: 'blocked', text: finalMessage});
  }
  return {finished, steps: stepsDone, message: finalMessage};
}

/** GUI-Plus 的官方 mobile_use 系统提示（手机端，1000x1000 归一化坐标）。 */
function buildGuiPlusSystemPrompt(): string {
  return (
    'You are a phone operation assistant. The screen resolution is 1000x1000. ' +
    'Based on the user task and the current screenshot, output exactly ONE next action.\n' +
    'First output one line starting with "Action: " briefly describing the action (in Chinese), ' +
    'then output exactly one tool call:\n' +
    '<tool_call>\n' +
    '{"name": "mobile_use", "arguments": {"action": "...", ...}}\n' +
    '</tool_call>\n\n' +
    'Available actions:\n' +
    '- {"action": "click", "coordinate": [x, y]} — 点击屏幕上的点\n' +
    '- {"action": "long_press", "coordinate": [x, y]} — 长按\n' +
    '- {"action": "swipe", "coordinate": [x1, y1], "coordinate2": [x2, y2]} — 滑动\n' +
    '- {"action": "type", "text": "..."} — 向当前聚焦的输入框输入文本（需先点击它）\n' +
    '- {"action": "system_button", "button": "Back"} — 按系统返回键（也可 Home）\n' +
    '- {"action": "open", "app": "..."} — 打开指定应用\n' +
    '- {"action": "wait", "time": 2} — 等待页面加载（秒）\n' +
    '- {"action": "answer", "text": "..."} — 用文字回答用户的问题\n' +
    '- {"action": "terminate", "status": "success"} — 任务已完成（status 为 failure 表示无法完成）\n\n' +
    'Rules: 先检查当前应用是否与任务相关，不相关先 open/Back；页面没加载最多 wait 两次就 Back；' +
    '找不到目标内容就滑动查找；上一步没生效先 wait 再调整坐标重试；任务完成立即 terminate。'
  );
}

/**
 * GUI-Plus 通道（阿里百炼，gui-plus-2026-02-26）。
 *
 * 与 AutoGLM 的协议差异：
 *   · 输出：<tool_call>{"name": "mobile_use", "arguments": {...}}</tool_call>
 *   · 坐标：0~1000 归一化
 *   · 会话：x-dashscope-gui-session-id 头（服务端记忆历史），
 *     每步只需发新截图 + 任务
 *   · 中文输入：无障碍 SET_TEXT（与 AutoGLM 通道相同）
 * 前置：调用方已确认通义 Key（qwen-turbo 引擎）存在。
 */
async function runGuiPlusLoop(
  task: string,
  opts: PhoneAgentOptions,
  apiKey: string,
): Promise<PhoneAgentResult> {
  const ws = modelDockStore.guiWorkspaceId.trim();
  const endpoint = ws
    ? `https://${ws}.cn-beijing.maas.aliyuncs.com/compatible-mode/v1/chat/completions`
    : 'https://dashscope.aliyuncs.com/compatible-mode/v1/chat/completions';
  const sessionId = `ondevicekit-${Date.now()}-${Math.random()
    .toString(36)
    .slice(2, 8)}`;

  const size = await screenSize();
  const screen: [number, number] = [size.width, size.height];
  const maxSteps = opts.maxSteps ?? 10;
  const waitMs = opts.waitMs ?? 2000;
  const system = buildGuiPlusSystemPrompt();
  let finished = false;
  let finalMessage = '';
  let stepsDone = 0;
  let stuckRounds = 0;
  let prevShot = '';

  for (let step = 1; step <= maxSteps; step++) {
    if (opts.signal?.aborted) {
      opts.onEvent({type: 'blocked', text: '已手动停止'});
      break;
    }

    // 1) 截屏 + 前台应用
    const shot = await captureScreen();
    prevShot = shot.base64;
    const app = await currentPackageName();

    // 2) 调用（会话头保持历史，每步发新截图 + 任务）
    const ac = new AbortController();
    const onAbort = () => ac.abort();
    opts.signal?.addEventListener('abort', onAbort, {once: true});
    if (opts.signal?.aborted) {
      ac.abort();
    }
    const timer = setTimeout(() => ac.abort(), 180000);
    let content = '';
    let netError: string | null = null;
    try {
      const res = await fetch(endpoint, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${apiKey}`,
          Accept: 'application/json',
          'x-dashscope-gui-session-id': sessionId,
        },
        body: JSON.stringify({
          model: 'gui-plus-2026-02-26',
          messages: [
            {role: 'system', content: system},
            {
              role: 'user',
              content: [
                {
                  type: 'image_url',
                  image_url: {url: `data:image/png;base64,${shot.base64}`},
                },
                {type: 'text', text: `${task}（当前前台应用：${app}）`},
              ],
            },
          ],
          stream: false,
          vl_high_resolution_images: true,
        }),
        signal: ac.signal,
      });
      const text = await res.text();
      if (!res.ok) {
        netError = `接口返回 ${res.status}：${text.slice(0, 160)}`;
      } else {
        const json = JSON.parse(text);
        content = json?.choices?.[0]?.message?.content ?? '';
      }
    } catch (e: any) {
      netError =
        e?.name === 'AbortError'
          ? '请求超时（180 秒）'
          : e?.message || '网络错误';
    } finally {
      clearTimeout(timer);
      opts.signal?.removeEventListener('abort', onAbort);
    }
    if (opts.signal?.aborted) {
      opts.onEvent({type: 'blocked', text: '已手动停止'});
      return {finished: false, steps: stepsDone, message: '已手动停止'};
    }
    if (netError) {
      const msg = `GUI-Plus 通道失败：${netError}`;
      opts.onEvent({type: 'error', text: msg});
      return {finished: false, steps: stepsDone, message: msg, infra: true};
    }

    // 3) 解析：Action 描述行 + <tool_call> mobile_use
    const actionDesc = content.match(/^Action:\s*(.+)$/m)?.[1]?.trim() ?? '';
    const tc = content.match(/<tool_call>([\s\S]*?)<\/tool_call>/);
    let call: any = null;
    if (tc) {
      try {
        call = JSON.parse(tc[1].trim());
      } catch {
        /* 非 JSON 忽略 */
      }
    }
    const name = call?.name ?? '';
    const a = call?.arguments ?? {};

    if (name === 'mobile_use' && a.action === 'terminate') {
      finished = true;
      stepsDone = step;
      finalMessage =
        a.status === 'failure'
          ? `任务未完成：${a.text ?? '模型判定无法完成'}`
          : '任务完成';
      opts.onEvent({type: 'done', text: finalMessage});
      break;
    }
    if (name === 'mobile_use' && a.action === 'answer') {
      finished = true;
      stepsDone = step;
      finalMessage = String(a.text || '（模型已回答）');
      opts.onEvent({type: 'done', text: `回答：${finalMessage}`});
      break;
    }
    if (name === 'mobile_use' && a.action === 'interact') {
      const msg = `模型请求人工选择：${a.text ?? '有多个可选操作'}`;
      opts.onEvent({type: 'blocked', text: msg});
      return {finished: false, steps: step, message: msg};
    }
    if (name !== 'mobile_use') {
      const msg = `第 ${step} 步未能解析出 GUI 动作，已停止`;
      opts.onEvent({type: 'error', text: msg});
      return {finished: false, steps: step, message: msg};
    }

    // 4) 执行（坐标 0~1000 归一化 → 屏幕像素；点击带控件吸附）
    const toPx = (arr: any): [number, number] | null => {
      if (!Array.isArray(arr) || arr.length < 2) {
        return null;
      }
      const x = Math.round((Number(arr[0]) / 1000) * screen[0]);
      const y = Math.round((Number(arr[1]) / 1000) * screen[1]);
      return [
        Math.max(0, Math.min(screen[0] - 1, x)),
        Math.max(0, Math.min(screen[1] - 1, y)),
      ];
    };
    let desc = actionDesc || a.action;
    switch (a.action) {
      case 'click': {
        const px = toPx(a.coordinate);
        if (!px) {
          desc = '坐标无效，跳过';
          break;
        }
        const r = await tapAt(px[0], px[1]);
        desc = `点击 ${r.x},${r.y}${r.snapped ? `（吸附：${r.label}）` : ''}`;
        break;
      }
      case 'long_press': {
        const px = toPx(a.coordinate);
        if (!px) {
          desc = '坐标无效，跳过';
          break;
        }
        await longPressAt(px[0], px[1], 800);
        desc = `长按 ${px[0]},${px[1]}`;
        break;
      }
      case 'swipe': {
        const s0 = toPx(a.coordinate);
        const e0 = toPx(a.coordinate2);
        if (!s0 || !e0) {
          desc = '坐标无效，跳过';
          break;
        }
        const plan = planSwipe(s0, e0, screen);
        await swipeOn(
          plan.s[0],
          plan.s[1],
          plan.e[0],
          plan.e[1],
          screen[0],
          screen[1],
        );
        desc = `滑动 ${plan.s[0]},${plan.s[1]} → ${plan.e[0]},${plan.e[1]}`;
        break;
      }
      case 'type': {
        const t = String(a.text || '');
        if (!t) {
          desc = '没有要输入的文字，跳过';
          break;
        }
        const ok = await typeText(t.slice(0, 500));
        desc = ok
          ? `输入「${t.slice(0, 20)}」`
          : '输入失败（找不到聚焦的输入框，请先点击它）';
        break;
      }
      case 'system_button': {
        const b = String(a.button || 'Back');
        if (b === 'Back') {
          await pressBack();
          desc = '按返回';
        } else if (b === 'Home') {
          await pressHome();
          desc = '回桌面';
        } else {
          desc = `系统按键 ${b} 暂不执行`;
        }
        break;
      }
      case 'open': {
        const pkg = pkgFor(String(a.app || a.text || ''));
        if (!pkg) {
          desc = `不认识的应用「${a.app ?? a.text ?? ''}」，跳过`;
          break;
        }
        const ok = await launchApp(pkg);
        desc = ok ? `启动 ${pkg}` : '启动失败';
        break;
      }
      case 'wait': {
        const secs = Number(a.time) || 2;
        await sleep(Math.max(500, Math.min(10000, secs * 1000)));
        desc = `等待 ${Math.round(secs)} 秒`;
        break;
      }
      case 'answer': {
        const t = String(a.text || '');
        if (t) {
          opts.onEvent({type: 'step', step, text: `💬 ${t.slice(0, 120)}`});
        }
        desc = '模型作答';
        break;
      }
      default:
        desc = `动作 ${a.action} 不执行`;
    }
    stepsDone = step;
    opts.onEvent({
      type: 'step',
      step,
      text: `第 ${step} 步 · ${desc}`,
    });

    await sleep(waitMs);

    // 界面变化检测 + 卡死判定（与 AutoGLM 通道同一机制）
    const shot2 = await captureScreen();
    const changed = shot2.base64 !== prevShot;
    prevShot = shot2.base64;
    stuckRounds = changed ? 0 : stuckRounds + 1;
    if (stuckRounds >= 2) {
      const msg = '连续两步界面毫无变化，判定卡住，已停止';
      opts.onEvent({type: 'error', text: msg});
      return {finished: false, steps: step, message: msg};
    }
  }

  if (!finished && stepsDone >= maxSteps) {
    finalMessage = `已执行 ${stepsDone} 步到达上限，任务未标记完成`;
    opts.onEvent({type: 'blocked', text: finalMessage});
  }
  return {finished, steps: stepsDone, message: finalMessage};
}

/** 解析 dumpNodes 的 bounds 字符串 "[l,t][r,b]" → 中心点。 */
function parseBoundsCenter(bounds: string): [number, number] | null {
  const nums = bounds.match(/-?\d+/g);
  if (!nums || nums.length < 4) {
    return null;
  }
  const [l, t, r, b] = nums.map(Number);
  if (r <= l || b <= t) {
    return null;
  }
  return [Math.round((l + r) / 2), Math.round((t + b) / 2)];
}

/** 节点类型的人话分类（给 LLM 看）。 */
function classifyNode2(
  cls: string,
  editable: boolean,
  scrollable: boolean,
): string {
  if (editable) {
    return '输入框';
  }
  if (cls.includes('Switch')) {
    return '开关';
  }
  if (cls.includes('CheckBox') || cls.includes('Checkbox')) {
    return '复选框';
  }
  if (scrollable) {
    return '滚动区';
  }
  if (/Button|ImageButton/i.test(cls)) {
    return '按钮';
  }
  if (cls.includes('EditText')) {
    return '输入框';
  }
  return '可点击';
}

/** 压缩后的单个可交互元素。 */
interface TreeElement {
  index: number;
  label: string;
  x: number;
  y: number;
  clickable: boolean;
  editable: boolean;
}

/**
 * 把 dumpNodes 的原始 JSON 压缩成带编号的可交互元素清单（LLM 观察文本）。
 *
 * 规则：只留可交互的（可点击/可编辑/可滚动）+ 带文本的说明节点；
 * 零尺寸剔除；按「先y后x」阅读顺序；上限 60 个（超出按交互优先截断）。
 */
export function compressTree(rawJson: string): {
  elements: TreeElement[];
  observation: string;
} {
  let nodes: any[] = [];
  try {
    nodes = JSON.parse(rawJson)?.nodes ?? [];
  } catch {
    return {elements: [], observation: ''};
  }

  const cand: Array<{
    index: number;
    x: number;
    y: number;
    line: string;
    clickable: boolean;
    editable: boolean;
  }> = [];
  for (const n of nodes) {
    const c = parseBoundsCenter(n.bounds ?? '');
    if (!c) {
      continue;
    }
    const [x, y] = c;
    const clickable = !!n.clickable;
    const editable = !!n.editable;
    const scrollable = !!n.scrollable;
    const text = String(n.text ?? '').trim();
    const desc = String(n.desc ?? '').trim();
    const interactive = clickable || editable || scrollable;
    if (!interactive && !text && !desc) {
      continue;
    }
    const kind = editable
      ? '输入框'
      : scrollable
        ? '滚动区'
        : classifyNode2(String(n.cls ?? ''), false, false);
    const label = text || desc || '';
    cand.push({
      index: 0,
      x,
      y,
      clickable,
      editable,
      line: `${kind} | ${label ? `"${label.slice(0, 24)}"` : '(无文字)'}${scrollable ? ' · 可滚动' : ''} | @(${x},${y})`,
    });
  }

  // 阅读顺序：先 y 后 x；交互元素排前、封顶 60 个
  cand.sort((p, q) => p.y - q.y || p.x - q.x);
  const interactiveFirst = cand.filter(e => e.clickable || e.editable);
  const contextNodes = cand.filter(
    e => !e.clickable && !e.editable && e.line.includes('"'),
  );
  const picked = [
    ...interactiveFirst.slice(0, 50),
    ...contextNodes.slice(0, 10),
  ];

  const elements: TreeElement[] = [];
  const lines: string[] = [];
  let idx = 1;
  for (const e of picked) {
    elements.push({
      index: idx,
      label: e.line,
      x: e.x,
      y: e.y,
      clickable: e.clickable,
      editable: e.editable,
    });
    lines.push(`[${idx}] ${e.line}`);
    idx++;
  }
  return {elements, observation: lines.join('\n')};
}

export interface TreeAction {
  action: string;
  element?: number;
  content?: string;
  from?: [number, number];
  to?: [number, number];
  app?: string;
  /** read_file / write_file / list_dir 的目标路径。 */
  path?: string;
  /** finish 动作的完成说明。 */
  result?: string;
}

/**
 * 从模型输出里抠出动作 JSON——模型经常不按规范输出
 * （```json 包裹、前后有说明文字、单引号、尾逗号），逐层兜底。
 */
export function parseTreeAction(content: string): TreeAction | null {
  const tryParse = (t: string): TreeAction | null => {
    const clean = t.trim().replace(/,\s*([}\]])/g, '$1');
    try {
      const j = JSON.parse(clean);
      if (j && typeof j.action === 'string') {
        return j as TreeAction;
      }
    } catch {
      /* 下一个兜底 */
    }
    // 单引号兜底：模型偶尔输出 {'action':'tap'}，换成双引号再试。
    // 只在标准解析失败后走到这里，且限定单行成对引号，
    // 正文里的撇号（don't）走不到这条路径（标准解析已成功）。
    try {
      const j = JSON.parse(clean.replace(/'([^'\n]*?)'/g, '"$1"'));
      if (j && typeof j.action === 'string') {
        return j as TreeAction;
      }
    } catch {
      /* 放弃 */
    }
    return null;
  };
  const direct = tryParse(content);
  if (direct) {
    return direct;
  }
  const fence = content.match(/```(?:json)?\s*([\s\S]*?)```/);
  if (fence) {
    const fenced = tryParse(fence[1]);
    if (fenced) {
      return fenced;
    }
  }
  const start = content.indexOf('{');
  if (start < 0) {
    return null;
  }
  let depth = 0;
  let quote: string | null = null;
  for (let i = start; i < content.length; i++) {
    const ch = content[i];
    if (quote) {
      if (ch === '\\') {
        i++;
        continue;
      }
      if (ch === quote) {
        quote = null;
      }
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
      continue;
    }
    if (ch === '{') {
      depth++;
    } else if (ch === '}') {
      depth--;
      if (depth === 0) {
        return tryParse(content.slice(start, i + 1));
      }
    }
  }
  return null;
}

const sleepMs2 = (ms: number) =>
  new Promise<void>(resolve => setTimeout(resolve, ms));

/**
 * 控件树模式：任务 → 多步「元素清单 → JSON 动作」循环。
 * 大脑 = 对话测试站当前选中的模型（任何对话模型都能用，含免费模型）。
 */
async function runTreeLoop(
  task: string,
  opts: PhoneAgentOptions,
  apiKey: string,
  modelName: string,
  endpoint: string,
): Promise<PhoneAgentResult> {
  const size = await screenSize();
  const screen: [number, number] = [size.width, size.height];
  const maxSteps = opts.maxSteps ?? 10;
  const waitMs = opts.waitMs ?? 1600;
  // Linux 沙箱就绪才给模型 shell 能力（没装就走 RNFS 文件工具，不空许诺）
  const sandboxReady = await getLinuxBoxInfo()
    .then(i => i.ready)
    .catch(() => false);
  let stepsDone = 0;
  let finished = false;
  let finalMessage = '';
  let prevShot = '';
  let stuckRounds = 0;

  const history: {role: string; content: any}[] = [];
  /** 已实际完成的动作摘要（Mobile-Agent-v2 的任务进度记忆，只记成果）。 */
  const progress: string[] = [];
  /** 输出格式跑偏后的纠正重试次数（最多 2 次，不消耗步数）。 */
  let repairsUsed = 0;

  let step = 0;
  while (step < maxSteps) {
    if (opts.signal?.aborted) {
      opts.onEvent({type: 'blocked', text: '已手动停止'});
      break;
    }

    // 1) 读控件树并压缩成元素清单；顺带取当前前台应用（模型定向用）
    const raw = await dumpNodes();
    const {elements, observation} = compressTree(raw);
    if (!observation) {
      const msg = '控件树为空（无障碍服务可能没读到界面），已停止';
      opts.onEvent({type: 'error', text: msg});
      return {finished: false, steps: step, message: msg};
    }
    const curApp = await currentPackageName().catch(() => '');

    // 2) 组请求（纯文本，任何对话模型都能当大脑）
    const progressLine =
      progress.length > 0 ? `【已完成】${progress.slice(-6).join('；')}\n` : '';
    const messages = [
      {
        role: 'system',
        content:
          '你是手机操作助手。根据当前界面的元素清单和任务，输出**下一个动作**的 JSON。\n' +
          '可用动作（只输出 JSON 本体，不要解释、不要代码块包裹）：\n' +
          '{"action":"tap","element":N} — 点击元素 N\n' +
          '{"action":"text","element":N,"content":"要输入的文字"} — 向输入框 N 输入（先自动点聚焦）\n' +
          '{"action":"scroll","content":"down"} — 翻页找目标，content 取 down/up/left/right（down=看下面的内容）。目标元素不在清单里时优先用它\n' +
          '{"action":"swipe","from":[x,y],"to":[x,y]} — 精确滑动（坐标参考元素清单里的 @() 值）\n' +
          '{"action":"back"} — 按返回键\n' +
          '{"action":"home"} — 回桌面\n' +
          '{"action":"open","app":"应用名"} — 启动应用（如"设置"、"微信"）\n' +
          '{"action":"wait","content":2} — 等待若干秒（界面在转场/加载时用）\n' +
          '{"action":"read_file","path":"/绝对路径"} — 读手机文件（结果下一步会告诉你；仅限 Download/Documents/Pictures/DCIM/Movies/Music 等用户目录）\n' +
          '{"action":"write_file","path":"/绝对路径","content":"内容"} — 写文件（同上目录范围）\n' +
          '{"action":"list_dir","path":"/绝对路径"} — 列目录（同上目录范围）\n' +
          (sandboxReady
            ? '{"action":"shell","content":"命令"} — 【沙箱已就绪：文件/查询/统计/搜索/脚本类任务一律优先用 shell】' +
              '在 Linux 沙箱里执行 shell 命令（grep/find/wc 开箱即用；python3 等要先 apk update && apk add --no-cache python3；' +
              '工作目录 /root/home）。可见范围：/sdcard/Download（用户下载）、/system（系统目录，只读）、沙箱自身；' +
              '其他应用私有数据与 /data 不可见——查系统文件用 find /system，查用户文件用 find /sdcard/Download\n'
            : '') +
          '{"action":"finish","result":"完成说明"} — 任务已完成或无法完成\n' +
          '规则：元素必须引用清单里的编号；目标不在当前清单就先 scroll 翻页，翻几页还没有再考虑换路径；' +
          '文件路径用绝对路径；一次只输出一个动作。' +
          (sandboxReady
            ? '【硬性规则】沙箱可用时，查文件/读内容/统计/搜索一律直接用 shell 一条命令完成，' +
              '禁止用 tap 在界面里一步步点着找——太慢且不可靠。' +
              '搜索命令必须防卡：find /system -maxdepth 3 -iname "*关键词*" 2>/dev/null；' +
              '命令超过 30 秒会被强制终止，大范围扫描要分步加 -maxdepth 逐层缩小。'
            : ''),
      },
      ...history,
      {
        role: 'user',
        content:
          (sandboxReady
            ? '【提示】本机 Linux 沙箱已就绪：文件/查询/统计/搜索/脚本类操作一律优先用 shell 动作。\n'
            : '') +
          `【任务】${task}\n${progressLine}【当前应用】${curApp || '未知'}\n` +
          `【当前界面元素（编号可引用）】\n${wrapUntrustedScreen(
            observation,
          )}\n\n` +
          '输出下一步动作的 JSON（动作格式见 system）。',
      },
    ];

    // 3) 调当前对话模型
    const ac = new AbortController();
    const timer = setTimeout(() => ac.abort(), 120000);
    let content = '';
    let netError: string | null = null;
    try {
      const res = await fetch(`${endpoint}/chat/completions`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${apiKey}`,
        },
        body: JSON.stringify({
          model: modelName,
          messages,
          stream: false,
          temperature: 0.1,
        }),
        signal: ac.signal,
      });
      if (!res.ok) {
        const t = await res.text().catch(() => '');
        netError = `接口返回 ${res.status}：${t.slice(0, 120)}`;
      } else {
        const json = await res.json();
        content = json?.choices?.[0]?.message?.content ?? '';
      }
    } catch (e: any) {
      netError =
        e?.name === 'AbortError' ? '请求超时' : e?.message || '网络错误';
    } finally {
      clearTimeout(timer);
    }
    if (netError) {
      const msg = `模型调用失败：${netError}`;
      opts.onEvent({type: 'error', text: msg});
      return {finished: false, steps: stepsDone, message: msg, infra: true};
    }

    const act = parseTreeAction(content);
    if (!act) {
      // 给模型纠正机会（不消耗步数、不计卡死）——树通道的价值在快和省，
      // 一次格式跑偏就整体降级到截屏通道太亏；连续 2 次纠正不过才放弃。
      if (repairsUsed < 2) {
        repairsUsed++;
        history.push({role: 'assistant', content: content.slice(0, 300)});
        history.push({
          role: 'user',
          content:
            '[格式错误] 上面的输出不是合法的动作 JSON。请严格按 system 列出的动作格式，只输出一个动作的 JSON 本体，不要任何其他文字：',
        });
        continue;
      }
      const msg = `模型连续 ${repairsUsed} 次输出无法解析，已停止`;
      opts.onEvent({type: 'error', text: msg});
      return {finished: false, steps: step, message: msg, infra: true};
    }

    // 4) finish → 任务完成
    if (act.action === 'finish') {
      finished = true;
      stepsDone = step;
      finalMessage = String(act.result ?? act.content ?? '任务完成');
      opts.onEvent({type: 'done', text: finalMessage});
      break;
    }

    // 5) 执行动作
    let desc = '';
    // ⚠️ 执行前最后查一次中止:停止落在模型调用期间时,
    // 本步 tap/type 照样落地是审计确认的缺口(2026-11-11)
    if (opts.signal?.aborted) {
      desc = '已手动停止，本步动作未执行';
      break;
    }
    switch (act.action) {
      case 'tap': {
        const el = elements.find(e => e.index === act.element);
        if (!el || !el.clickable) {
          desc = `元素 ${act.element} 不存在或不可点，跳过`;
          break;
        }
        let r = await tapAt(el.x, el.y, {snap: false});
        if (!r.ok) {
          // 无障碍点击失败 → Shizuku 回落（App 风控拦截无障碍时）
          try {
            const shizukuOk = await shizukuTap(el.x, el.y);
            if (shizukuOk) {
              desc = `点击 [${act.element}]（Shizuku）@(${el.x},${el.y})`;
              break;
            }
          } catch {
            /* Shizuku 不可用就走原路径 */
          }
          desc = `点击 [${act.element}] @(${el.x},${el.y})`;
        } else {
          desc = `点击 [${act.element}] ${el.label ? `"${el.label.slice(0, 16)}"` : ''} @(${r.x},${r.y})`;
        }
        break;
      }
      case 'text': {
        const el = elements.find(e => e.index === act.element);
        if (!el || !el.editable) {
          desc = `元素 ${act.element} 不是输入框，跳过`;
          break;
        }
        // 先点聚焦，再无障碍 SET_TEXT 写入（中文原生支持）；500 字上限同前
        await tapAt(el.x, el.y, {snap: false});
        await sleepMs2(400);
        const ok = await typeText(String(act.content ?? '').slice(0, 500));
        desc = ok
          ? `向 [${act.element}] 输入「${String(act.content ?? '').slice(0, 16)}」`
          : '输入失败（目标不是可输入框或已失焦，请改用其他方式）';
        break;
      }
      case 'swipe': {
        const plan = planSwipe(
          act.from ?? [screen[0] / 2, screen[1] * 0.7],
          act.to ?? [screen[0] / 2, screen[1] * 0.3],
          screen,
        );
        await swipeOn(
          plan.s[0],
          plan.s[1],
          plan.e[0],
          plan.e[1],
          screen[0],
          screen[1],
        );
        desc = `滑动 (${plan.s[0]},${plan.s[1]}) → (${plan.e[0]},${plan.e[1]})`;
        break;
      }
      case 'scroll': {
        // 小模型对 from/to 坐标不可靠（AppAgent/Mobile-Agent 的共同结论），
        // 提供语义化翻页：down = 看下面的内容（手指上滑），其余类推。
        const dir = String(act.content ?? 'down')
          .toLowerCase()
          .trim();
        const [W, H] = screen;
        const cx = Math.round(W / 2);
        const cy = Math.round(H / 2);
        const paths: Record<string, [[number, number], [number, number]]> = {
          down: [
            [cx, Math.round(H * 0.7)],
            [cx, Math.round(H * 0.25)],
          ],
          up: [
            [cx, Math.round(H * 0.3)],
            [cx, Math.round(H * 0.75)],
          ],
          left: [
            [Math.round(W * 0.8), cy],
            [Math.round(W * 0.2), cy],
          ],
          right: [
            [Math.round(W * 0.25), cy],
            [Math.round(W * 0.8), cy],
          ],
        };
        const [from, to] = paths[dir] ?? paths.down;
        const plan = planSwipe(from, to, screen);
        await swipeOn(
          plan.s[0],
          plan.s[1],
          plan.e[0],
          plan.e[1],
          screen[0],
          screen[1],
        );
        desc = `翻页(${dir in paths ? dir : 'down'})`;
        break;
      }
      case 'back':
        await pressBack();
        desc = '按返回';
        break;
      case 'home':
        await pressHome();
        desc = '回桌面';
        break;
      case 'open': {
        const pkg = pkgFor(String(act.app ?? act.content ?? ''));
        if (!pkg) {
          desc = `不认识的应用「${act.app ?? act.content ?? ''}」，跳过`;
          break;
        }
        const ok = await launchApp(pkg);
        desc = ok ? `启动 ${pkg}` : '启动失败';
        break;
      }
      case 'wait':
        await sleepMs2(
          Math.max(500, Math.min(8000, Number(act.content) || 2) * 1000),
        );
        desc = '等待';
        break;
      case 'read_file': {
        const target = resolveUserPath(act.path);
        if (!target.ok) {
          desc = `读取被拦截：${target.reason}`;
          break;
        }
        try {
          const c = await RNFS.readFile(target.path, 'utf8');
          desc = wrapUntrusted(`文件内容（前 800 字符）：${c.slice(0, 800) || '（空文件）'}`);
        } catch (e: any) {
          desc = `读取失败：${e?.message ?? e}`;
        }
        break;
      }
      case 'write_file': {
        const target = resolveUserPath(act.path);
        if (!target.ok) {
          desc = `写入被拦截：${target.reason}`;
          break;
        }
        const body = String(act.content ?? '');
        if (body.length > 512 * 1024) {
          desc = `写入被拦截：内容过大（上限 512KB）`;
          break;
        }
        // 防篡改:已存在的文件不允许覆盖(提示模型换文件名),
        // 避免注入修改用户下载目录里的既有文档后再诱导打开
        let existed = false;
        try {
          existed = await RNFS.exists(target.path);
        } catch {
          existed = false;
        }
        if (existed) {
          desc = `写入被拦截：${target.path} 已存在（拒绝覆盖）。可改用新文件名，或让用户手动确认后删除旧文件`;
          break;
        }
        try {
          await RNFS.writeFile(target.path, body, 'utf8');
          desc = `已写入 ${target.path}`;
        } catch (e: any) {
          desc = `写入失败：${e?.message ?? e}`;
        }
        break;
      }
      case 'list_dir': {
        const target = resolveUserPath(act.path ?? RNFS.DownloadDirectoryPath);
        if (!target.ok) {
          desc = `列目录被拦截：${target.reason}`;
          break;
        }
        try {
          const items = await RNFS.readDir(target.path);
          // 文件名同样可能由第三方 App 写入（下载目录），一律按不可信数据处理
          const listing = items
            .slice(0, 30)
            .map(i => `${i.isDirectory() ? '📁' : '📄'} ${i.name}`)
            .join('\n');
          desc = listing
            ? wrapUntrustedScreen(`目录清单：\n${listing}`)
            : '（空目录）';
        } catch (e: any) {
          desc = `列目录失败：${e?.message ?? e}`;
        }
        break;
      }
      case 'shell': {
        if (!sandboxReady) {
          desc = 'Linux 沙箱未安装，请改用 read_file/write_file/list_dir';
          break;
        }
        const guarded = checkShellCommand(act.content);
        if (!guarded.ok) {
          desc = `命令被拦截：${guarded.reason}`;
          break;
        }
        try {
          // 非交互一次性执行；超时 30s 防死循环拖垮任务
          const r = await sandboxExec(String(act.content ?? ''), 30000);
          const out = (r.stdout || r.stderr || '').trim();
          desc =
            (r.timedOut ? '[超时终止] ' : `退出码 ${r.code} `) +
            (out
              ? wrapUntrusted(`输出：${out.slice(0, 1500)}`)
              : r.code === 0
                ? '（执行成功，无输出）'
                : '（失败且无输出——可能是无匹配结果，或路径不在沙箱可见范围：/sdcard/Download、/system、沙箱自身）');
        } catch (e: any) {
          desc = `沙箱执行失败：${e?.message ?? e}`;
        }
        break;
      }
      default:
        desc = `动作 ${act.action} 暂不支持，跳过`;
    }
    stepsDone = step;
    opts.onEvent({type: 'step', step, text: `第 ${step} 步 · ${desc}`});

    // 6) 停一停等转场，再截一次屏做变化检测（卡死判定）
    await sleepMs2(waitMs);
    const shot2 = await captureScreen();
    const changed = shot2.base64 !== prevShot;
    prevShot = shot2.base64;
    stuckRounds = changed ? 0 : stuckRounds + 1;
    if (stuckRounds >= 3) {
      const msg = '连续三步界面毫无变化，判定卡住，已停止';
      opts.onEvent({type: 'error', text: msg});
      return {finished: false, steps: step, message: msg};
    }

    // 7) 历史回写——Mobile-Agent-v2 反思机制的结论：无效动作必须从历史
    // 里剔除（换成一句作废备注），否则模型会被自己失败的尝试带进死循环；
    // 有效动作则并入「已完成」进度记忆。
    if (changed) {
      progress.push(desc);
      history.push({role: 'assistant', content: content.slice(0, 500)});
      history.push({
        role: 'user',
        content: `[第 ${step} 步已执行] ${desc}，界面已变化。下一步动作的 JSON：`,
      });
    } else {
      history.push({
        role: 'assistant',
        content: `（第 ${step} 步尝试，已作废）`,
      });
      history.push({
        role: 'user',
        content:
          `[无效动作] 刚才执行「${desc}」后界面没有变化，该尝试已作废，` +
          '不要重复同样的动作，换一种做法。下一步动作的 JSON：',
      });
    }
    step++;
  }

  if (!finished && stepsDone >= maxSteps) {
    finalMessage = `已执行 ${stepsDone} 步到达上限，任务未标记完成`;
    opts.onEvent({type: 'blocked', text: finalMessage});
  }
  return {finished, steps: stepsDone, message: finalMessage};
}

/**
 * 操控任务入口：AutoGLM 主通道，基础设施失败自动切 GUI-Plus（阿里）。
 * 两个通道的执行规则/事件契约完全一致；不做人工二选一。
 */

/* ═══════════════════════════════════════════════════════════════
 * 通义 UI Agent（GUI-Owl）通道 —— 阿里百炼 UI Agent API。
 * 协议：自定义单步推理（非 OpenAI 格式）。每步发一张截屏 + 任务，
 * 返回 Explanation / Operation / Thought，像素坐标。
 * 截屏必须给公网 URL → 先走百炼临时文件通道（getPolicy + OSS 上传）。
 * Key 复用通义引擎 Key；限时免费。文档：
 * help.aliyun.com/zh/model-studio/ui-agent-api
 * ═══════════════════════════════════════════════════════════════ */

const GUI_OWL_ENDPOINT =
  'https://dashscope.aliyuncs.com/api/v2/apps/gui-owl/gui_agent_server';
const GUI_OWL_MODEL = 'pre-gui_owl_7b';

/** 解析后的单个 GUI-Owl 动作。 */
export interface GuiOwlAction {
  action:
    | 'click'
    | 'swipe'
    | 'type'
    | 'home'
    | 'back'
    | 'open'
    | 'done'
    | 'unknown';
  /** click/swipe/type/open 的参数。 */
  x?: number;
  y?: number;
  x2?: number;
  y2?: number;
  text?: string;
  /** done 时的完成说明（Explanation）。 */
  explanation?: string;
}

/**
 * 解析 GUI-Owl 的 Operation 字符串。
 * 实测样例："Click (144, 248, 144, 248)"、"Swipe (512, 708, 512, 353)"。
 * 全套动作集文档没列全，按常见 GUI-Agent 动作词表逐个兜底，
 * 认不出的标 unknown 让上层报告并继续（而不是整任务失败）。
 */
export function parseGuiOwlOperation(
  operation: string,
  explanation: string,
): GuiOwlAction | null {
  if (!operation || !operation.trim()) {
    return null;
  }
  const op = operation.trim();
  const nums = (body: string) =>
    (body.match(/-?\d+(?:\.\d+)?/g) ?? []).map(Number);

  // Click / Tap (x, y[, x2, y2]) —— 取前两个数当坐标
  let m = op.match(/^(?:Click|Tap)\s*\((.*)\)\s*$/i);
  if (m) {
    const n = nums(m[1]);
    if (n.length >= 2) {
      return {action: 'click', x: n[0], y: n[1], explanation};
    }
  }
  // Swipe / Scroll (x1, y1, x2, y2)
  m = op.match(/^(?:Swipe|Scroll|Drag)\s*\((.*)\)\s*$/i);
  if (m) {
    const n = nums(m[1]);
    if (n.length >= 4) {
      return {
        action: 'swipe',
        x: n[0],
        y: n[1],
        x2: n[2],
        y2: n[3],
        explanation,
      };
    }
    // Scroll 只有方向词时兜底为屏幕中部翻页
    const dir = (m[1] || '').toLowerCase();
    if (dir.includes('down') || dir.includes('up')) {
      return {action: 'swipe', x: -1, y: -1, x2: -1, y2: -1, explanation};
    }
  }
  // Type / Input ("text")
  m = op.match(/^(?:Type|Input|SetText|Set_Text)\s*\((.*)\)\s*$/is);
  if (m) {
    const text = m[1].trim().replace(/^["']|["']$/g, '');
    return {action: 'type', text, explanation};
  }
  // Press (Home / Back / ...)
  m = op.match(/^Press(?:_key)?\s*\(\s*["']?([A-Za-z_]+)["']?\s*\)\s*$/i);
  if (m) {
    const key = m[1].toLowerCase();
    if (key.includes('home')) {
      return {action: 'home', explanation};
    }
    if (key.includes('back')) {
      return {action: 'back', explanation};
    }
  }
  // Open (app)
  m = op.match(
    /^(?:Open|Launch|Open_App|Start)\s*\(\s*["']?([^)'"]+?)["']?\s*\)\s*$/i,
  );
  if (m) {
    return {action: 'open', text: m[1].trim(), explanation};
  }
  // 任务完成：Done / Finished / Terminate / Finished(...)
  if (/^(?:Done|Finish(?:ed)?|Terminate|Complete[d]?)\b/i.test(op)) {
    return {action: 'done', explanation};
  }
  return {action: 'unknown', explanation};
}

/** 百炼临时文件通道：base64 截屏 → OSS 公网临时 URL（约 1 小时有效）。 */
async function uploadShotToBailian(
  base64: string,
  apiKey: string,
): Promise<string> {
  // 1) 拿临时上传凭证
  const polRes = await fetch('https://dashscope.aliyuncs.com/api/v1/uploads', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${apiKey}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({action: 'getPolicy'}),
  });
  if (!polRes.ok) {
    throw new Error(`凭证接口 ${polRes.status}`);
  }
  const polJson = await polRes.json();
  const pol = polJson?.data ?? polJson;
  if (!pol?.upload_host || !pol?.upload_dir) {
    throw new Error('上传凭证结构异常');
  }

  // 2) base64 落临时文件 → FormData 传 OSS（RN 的 FormData 文件字段要 uri）
  const tmp = `${RNFS.CachesDirectoryPath}/owl-shot-${Date.now()}.png`;
  await RNFS.writeFile(tmp, base64, 'base64');
  try {
    const fileName = tmp.split('/').pop() ?? 'screen.png';
    const form = new FormData();
    form.append('OSSAccessKeyId', String(pol.oss_access_key_id ?? ''));
    form.append('Signature', String(pol.signature ?? ''));
    form.append('policy', String(pol.policy ?? ''));
    form.append('x-oss-object-acl', String(pol.x_oss_object_acl ?? 'default'));
    form.append('x-oss-meta-foo', String(pol.x_oss_meta_foo ?? ''));
    form.append('success_action_status', '200');
    form.append('key', `${pol.upload_dir}${fileName}`);
    // 注意：别手动设 Content-Type 头——RN 会自动带 multipart boundary
    const upRes = await fetch(String(pol.upload_host), {
      method: 'POST',
      body: form,
    });
    if (!upRes.ok && upRes.status !== 200 && upRes.status !== 201) {
      throw new Error(`OSS 上传 ${upRes.status}`);
    }
    return `${pol.upload_host}/${pol.upload_dir}${fileName}`;
  } finally {
    await RNFS.unlink(tmp).catch(() => undefined);
  }
}

/**
 * GUI-Owl 视觉循环：截屏 → 传 OSS → 单步推理 → 执行动作 → 下一轮。
 * 服务端用 session_id 串联上下文，客户端不用自己存历史。
 */
async function runGuiOwlLoop(
  task: string,
  opts: PhoneAgentOptions,
  apiKey: string,
): Promise<PhoneAgentResult> {
  const size = await screenSize();
  const screen: [number, number] = [size.width, size.height];
  const maxSteps = opts.maxSteps ?? 10;
  const waitMs = opts.waitMs ?? 1600;
  let stepsDone = 0;
  let finished = false;
  let finalMessage = '';
  let prevShot = '';
  let stuckRounds = 0;
  let sessionId = '';

  for (let step = 1; step <= maxSteps; step++) {
    if (opts.signal?.aborted) {
      opts.onEvent({type: 'blocked', text: '已手动停止'});
      break;
    }

    const shot = await captureScreen();
    // 分辨率保险：截屏尺寸理论上等于屏幕尺寸，不一致就按比例换算
    const scaleX = shot.width > 0 ? screen[0] / shot.width : 1;
    const scaleY = shot.height > 0 ? screen[1] / shot.height : 1;

    let imageUrl: string;
    try {
      imageUrl = await uploadShotToBailian(shot.base64, apiKey);
    } catch (e: any) {
      const msg = `截屏上传失败：${e?.message ?? e}`;
      opts.onEvent({type: 'error', text: msg});
      return {finished: false, steps: stepsDone, message: msg, infra: true};
    }

    const body = {
      app_id: 'gui-owl',
      input: [
        {
          role: 'user',
          content: [
            {
              type: 'data',
              data: {
                messages: [
                  {image: imageUrl},
                  {instruction: task},
                  {session_id: sessionId},
                  {device_type: 'mobile'},
                  {pipeline_type: 'agent'},
                  {model_name: GUI_OWL_MODEL},
                  {thought_language: 'chinese'},
                  {param_list: [{add_info: ''}]},
                ],
              },
            },
          ],
        },
      ],
    };

    let data: any = null;
    let netError: string | null = null;
    try {
      const res = await fetch(GUI_OWL_ENDPOINT, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${apiKey}`,
        },
        body: JSON.stringify(body),
      });
      if (!res.ok) {
        const t = await res.text().catch(() => '');
        netError = `接口返回 ${res.status}：${t.slice(0, 120)}`;
      } else {
        const json = await res.json();
        sessionId = String(json?.session_id ?? sessionId);
        data = json?.output?.[0]?.content?.[0]?.data;
      }
    } catch (e: any) {
      netError = e?.message || '网络错误';
    }
    if (netError) {
      const msg = `GUI-Owl 调用失败：${netError}`;
      opts.onEvent({type: 'error', text: msg});
      return {finished: false, steps: stepsDone, message: msg, infra: true};
    }

    const operation = String(data?.Operation ?? '');
    const explanation = String(data?.Explanation ?? '');
    const act = parseGuiOwlOperation(operation, explanation);
    if (!act) {
      const msg = '模型未返回可执行动作，已停止';
      opts.onEvent({type: 'error', text: msg});
      return {finished: false, steps: step, message: msg, infra: true};
    }
    if (act.action === 'done') {
      finished = true;
      stepsDone = step;
      finalMessage = act.explanation || '任务完成';
      opts.onEvent({type: 'done', text: finalMessage});
      break;
    }

    let desc = '';
    // ⚠️ 同上:执行前中止检查(2026-11-11 审计)
    if (opts.signal?.aborted) {
      desc = '已手动停止，本步动作未执行';
      break;
    }
    switch (act.action) {
      case 'click': {
        const x = Math.round((act.x ?? 0) * scaleX);
        const y = Math.round((act.y ?? 0) * scaleY);
        const r = await tapAt(x, y, {snap: false});
        if (!r.ok) {
          try {
            const ok = await shizukuTap(x, y);
            desc = ok ? `点击（Shizuku）@(${x},${y})` : `点击 @(${x},${y})`;
            break;
          } catch {
            /* 走原路径 */
          }
        }
        desc = `点击 @(${x},${y})`;
        break;
      }
      case 'swipe': {
        // 模型给的是起止像素坐标；-1 兜底为屏幕中部翻页
        const from: [number, number] =
          (act.x ?? -1) >= 0
            ? [act.x ?? 0, act.y ?? 0]
            : [screen[0] / 2, screen[1] * 0.7];
        const to: [number, number] =
          (act.x2 ?? -1) >= 0
            ? [act.x2 ?? 0, act.y2 ?? 0]
            : [screen[0] / 2, screen[1] * 0.25];
        await swipeOn(
          Math.round(from[0] * scaleX),
          Math.round(from[1] * scaleY),
          Math.round(to[0] * scaleX),
          Math.round(to[1] * scaleY),
          screen[0],
          screen[1],
        );
        desc = `滑动 (${from[0]},${from[1]}) → (${to[0]},${to[1]})`;
        break;
      }
      case 'type': {
        const ok = await typeText(String(act.text ?? '').slice(0, 500));
        desc = ok
          ? `输入「${String(act.text ?? '').slice(0, 16)}」`
          : '输入失败';
        break;
      }
      case 'home':
        await pressHome();
        desc = '回桌面';
        break;
      case 'back':
        await pressBack();
        desc = '按返回';
        break;
      case 'open': {
        const pkg = pkgFor(String(act.text ?? ''));
        if (!pkg) {
          desc = `不认识的应用「${act.text ?? ''}」，跳过`;
          break;
        }
        const ok = await launchApp(pkg);
        desc = ok ? `启动 ${pkg}` : '启动失败';
        break;
      }
      default:
        desc = `动作 ${operation.slice(0, 30)} 暂不支持，跳过`;
    }
    stepsDone = step;
    opts.onEvent({
      type: 'step',
      step,
      text: `第 ${step} 步 · ${desc}${explanation ? `（${explanation.slice(0, 40)}）` : ''}`,
    });

    await sleepMs2(waitMs);
    const shot2 = await captureScreen();
    const changed = shot2.base64 !== prevShot;
    prevShot = shot2.base64;
    stuckRounds = changed ? 0 : stuckRounds + 1;
    if (stuckRounds >= 3) {
      const msg = '连续三步界面毫无变化，判定卡住，已停止';
      opts.onEvent({type: 'error', text: msg});
      return {finished: false, steps: step, message: msg};
    }
  }

  if (!finished && stepsDone >= maxSteps) {
    finalMessage = `已执行 ${stepsDone} 步到达上限，任务未标记完成`;
    opts.onEvent({type: 'blocked', text: finalMessage});
  }
  return {finished, steps: stepsDone, message: finalMessage};
}

async function runPhoneTaskInner(
  task: string,
  opts: PhoneAgentOptions,
): Promise<PhoneAgentResult> {
  const block = modelDockStore.phoneControlBlockReason;
  if (block) {
    opts.onEvent({type: 'blocked', text: block});
    return {finished: false, steps: 0, message: block};
  }

  // ── 第 0 层：控件树模式（当前对话模型当大脑，快、省、准）──
  const dock = modelDockStore.resolveActiveRequest();
  const r1 = await runTreeLoop(
    task,
    opts,
    dock.apiKey,
    dock.modelName,
    dock.baseUrl,
  );
  if (r1.finished || !r1.infra) {
    return r1;
  }

  // ── 第 1 层：AutoGLM 视觉通道（需要智谱 Key）──
  const pcEngine = modelDockStore.phoneControlEngine;
  const autoGLMKey = pcEngine ? modelDockStore.getKey(pcEngine.id) : '';
  if (!autoGLMKey) {
    return r1;
  }
  opts.onEvent({
    type: 'step',
    step: 0,
    text: '控件树通道不可用，已切换 AutoGLM 视觉通道重试…',
  });
  const r2 = await runAutoGLMLoop(task, opts, autoGLMKey);
  if (r2.finished || !r2.infra) {
    return r2;
  }
  const qwenKey = modelDockStore.getKey('qwen-turbo');
  if (!qwenKey) {
    return r1;
  }
  // ── 第 2 层：通义 UI Agent（GUI-Owl）——复用通义 Key，限时免费 ──
  opts.onEvent({
    type: 'step',
    step: 0,
    text: 'AutoGLM 通道不可用，已切换通义 UI Agent（GUI-Owl）重试…',
  });
  const r3 = await runGuiOwlLoop(task, opts, qwenKey);
  if (r3.finished || !r3.infra) {
    return r3;
  }
  // ── 第 3 层：GUI-Plus（阿里百炼托管，同 Key）──
  opts.onEvent({
    type: 'step',
    step: 0,
    text: 'GUI-Owl 通道不可用，已切换阿里 GUI-Plus 重试…',
  });
  return await runGuiPlusLoop(task, opts, qwenKey);
}

/**
 * 操控任务的 KPI 包装（2026-11-28）：一次任务 = 一条 KPI（会话级口径）。
 * 门禁拦截 / 密钥缺失这类「一步模型都没调」的提前返回不计入，避免
 * 失败率被没开权限的用户刷高。
 */
export async function runPhoneTask(
  task: string,
  opts: PhoneAgentOptions,
): Promise<PhoneAgentResult> {
  const startedAt = Date.now();
  const dock = modelDockStore.resolveActiveRequest();
  const r = await runPhoneTaskInner(task, opts);
  if (r.steps > 0) {
    recordDockKpi({
      engineId: 'phone-control',
      modelName: dock.modelName,
      source: 'phone',
      ok: r.finished,
      elapsedMs: Date.now() - startedAt,
    });
  }
  return r;
}
