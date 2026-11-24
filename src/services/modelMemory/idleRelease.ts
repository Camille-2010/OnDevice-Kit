/**
 * 本地模型「闲置自动释放」调度。
 *
 * 为什么需要：这个 App 里除了对话模型（llama.cpp，已经在模型加载页管着），
 * 还有几套**常驻型**的本地推理资源，用完不会自己走：
 *   - 语音合成引擎（Kokoro / Supertonic / Kitten）：原生层全局单例，
 *     只有切引擎或显式 release 才释放，一个中英双语音色包 300~700MB；
 *   - 音色转换（RVC）/ 语音克隆（GSV）：管线在第一次转换后一直缓存，
 *     三四个 onnx 会话加起来 500MB~1.2GB；
 *   - 图像增强（WebView + onnxruntime）：每个超分模型的 InferenceSession
 *     在 sessionCache 里常驻，直到手动删模型才会释放。
 *
 * 这些资源「下次再用要重新读盘」，所以不能一律用完即释放——这里做成
 * **可配置的闲置计时**：最后一次使用后再等 N 分钟没人用才释放。
 *
 * 设计约束（踩过的坑）：
 * - 每个 slot 只允许一个计时器，重复 schedule 必须重置而不是叠加；
 * - 释放器由各自的 owner 注册（避免这个文件反向依赖 store / 原生模块，
 *   否则会形成循环引用，或者在没有原生模块的测试环境里 import 就崩）；
 * - 计时器回调里跑的是可能 reject 的异步操作，必须 catch 掉，否则
 *   Hermes 会把未处理拒绝当成错误弹到界面上。
 */
export type IdleSlot = 'tts' | 'rvc' | 'gsv' | 'superres';

/** 返回 true 表示「确实释放了」（用于「立即释放」的反馈文案）。 */
export type IdleReleaser = () => Promise<boolean | void> | boolean | void;

interface SlotState {
  /** 0 = 永不释放 */
  minutes: number;
  timer: ReturnType<typeof setTimeout> | null;
  releaser: IdleReleaser | null;
}

const slots: Record<IdleSlot, SlotState> = {
  tts: {minutes: 0, timer: null, releaser: null},
  rvc: {minutes: 0, timer: null, releaser: null},
  gsv: {minutes: 0, timer: null, releaser: null},
  superres: {minutes: 0, timer: null, releaser: null},
};

const ALL_SLOTS: IdleSlot[] = ['tts', 'rvc', 'gsv', 'superres'];

function clearSlotTimer(slot: IdleSlot) {
  const s = slots[slot];
  if (s.timer !== null) {
    clearTimeout(s.timer);
    s.timer = null;
  }
}

/** 由各 owner 在模块初始化时注册一次。重复注册以最后一次为准。 */
export function registerIdleReleaser(slot: IdleSlot, releaser: IdleReleaser) {
  slots[slot].releaser = releaser;
}

/** 设置闲置分钟数；<= 0 表示关闭（并顺手取消已排队的释放）。 */
export function setIdleMinutes(slot: IdleSlot, minutes: number) {
  const m = Number.isFinite(minutes) && minutes > 0 ? minutes : 0;
  slots[slot].minutes = m;
  if (m === 0) {
    clearSlotTimer(slot);
  }
}

export function getIdleMinutes(slot: IdleSlot): number {
  return slots[slot].minutes;
}

/**
 * 标记「刚刚用过」：取消可能已排队的释放。
 * 每一条使用路径开始时都要调，否则上一次的计时器会在使用中途把模型收走。
 */
export function noteIdleSlotActivity(slot: IdleSlot) {
  clearSlotTimer(slot);
}

/** 标记「用完了」：按当前设置排一次释放。关闭状态 / 未注册释放器时是 no-op。 */
export function scheduleIdleRelease(slot: IdleSlot) {
  const s = slots[slot];
  clearSlotTimer(slot);
  if (s.minutes <= 0 || !s.releaser) {
    return;
  }
  s.timer = setTimeout(() => {
    s.timer = null;
    // 到点了再确认一次：排上队之后用户可能又关了开关
    if (s.minutes <= 0 || !s.releaser) {
      return;
    }
    Promise.resolve()
      .then(() => s.releaser!())
      .catch(err => {
        console.warn(`[idleRelease] release ${slot} failed:`, err);
      });
  }, s.minutes * 60_000);
}

/** 立即释放某个 slot（忽略计时设置）；返回是否真的释放了。 */
export async function releaseSlotNow(slot: IdleSlot): Promise<boolean> {
  clearSlotTimer(slot);
  const releaser = slots[slot].releaser;
  if (!releaser) {
    return false;
  }
  try {
    const released = await releaser();
    return released !== false;
  } catch (err) {
    console.warn(`[idleRelease] release ${slot} failed:`, err);
    return false;
  }
}

/** 立即释放全部本地模型资源，返回真正释放成功的 slot 列表。 */
export async function releaseAllSlotsNow(): Promise<IdleSlot[]> {
  const done: IdleSlot[] = [];
  for (const slot of ALL_SLOTS) {
    // eslint-disable-next-line no-await-in-loop
    if (await releaseSlotNow(slot)) {
      done.push(slot);
    }
  }
  return done;
}
