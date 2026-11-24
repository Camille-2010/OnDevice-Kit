/**
 * 首页横幅的时段问候语。
 *
 * 标题按时段变化（夜深了 / 早上好 / 中午好 / 下午好 / 晚上好），
 * 副文案只从**当前时段**这一组里取，所以早上不会冒出「晚自习顺利」之类的话。
 *
 * 轮换规则（由 HomeScreen 驱动）：
 *   横幅每翻一页就取下一句；句子先被洗成一条不重复队列，逐条取完再重新洗牌，
 *   且新一轮的首句会避开上一轮的末句 —— 既不会连着重复同一句，也能保证
 *   这一组里的每句话都会轮到，而不是随机撞运气。
 */

export type GreetPeriodKey =
  | 'night'
  | 'morning'
  | 'noon'
  | 'afternoon'
  | 'evening';

export interface GreetPeriod {
  key: GreetPeriodKey;
  title: string;
  lines: string[];
}

const NIGHT: GreetPeriod = {
  key: 'night',
  title: '夜深了',
  lines: [
    '这么晚还醒着，记得让眼睛也歇一歇。',
    '夜里安静，有什么想说的，我都在。',
    '如果还睡不着，聊两句也许能放松一点。',
    '把灯光调暗一点，对眼睛更友好。',
    '夜深了，慢慢来，不着急。',
    '今天已经够努力了，剩下的明天再说。',
    '夜里的思路常常很清醒，想聊点什么都行。',
    '记得给自己留一杯温水。',
    '赶论文或复习到这么晚，记得中途站起来动一动。',
    '作业写不完可以明天接着写，先让脑子歇一歇。',
    'ddl 再近也不差这半小时睡眠，明天头脑会更清楚。',
    '夜里的自习很安静，但别把身体熬透支了。',
  ],
};

const MORNING: GreetPeriod = {
  key: 'morning',
  title: '早上好',
  lines: [
    '新的一天开始了，先喝口水再出发吧。',
    '早上好，今天想做点什么？',
    '阳光刚好，慢慢醒过来就好。',
    '早餐别省，元气从第一口开始。',
    '今天也按自己的节奏来，不用急着跟上谁。',
    '早上的时间最安静，适合想点正事。',
    '愿今天顺顺利利，遇到的人都好说话。',
    '起床成功，就已经赢了一点。',
    '早八加油，带上课本和水，慢慢来就好。',
    '今天有课的话，出门前再看一眼课表。',
    '早读或背单词，挑最清醒的这会儿挺合适。',
    '新的一天，哪怕只弄懂一道题也是进步。',
  ],
};

const NOON: GreetPeriod = {
  key: 'noon',
  title: '中午好',
  lines: [
    '中午好，记得吃饭，别忙到忘了。',
    '先歇一会儿，吃饱了才有力气干活。',
    '午休十分钟，下午会不一样。',
    '今天中午吃点什么？',
    '忙碌了一上午，该给自己补一补了。',
    '中午好，慢慢吃，别狼吞虎咽。',
    '饭后走两步，比立刻坐下舒服。',
    '忙归忙，饭还是要吃的。',
    '中午去食堂好好吃一顿，下午的课才撑得住。',
    '课间趴十分钟，比硬撑着刷手机管用。',
    '上午的笔记趁热翻一遍，下午会轻松些。',
    '给下午的课留点空，别把时间排太满。',
  ],
};

const AFTERNOON: GreetPeriod = {
  key: 'afternoon',
  title: '下午好',
  lines: [
    '下午好，起来活动一下，别一直坐着。',
    '下午容易犯困，喝口茶提提神。',
    '今天的进度怎么样？',
    '不着急，一件事一件事来。',
    '太阳没那么烈了，适合把最难的那件事干掉。',
    '累了就歇两分钟，效率反而更高。',
    '下午好，有什么我能帮上的？',
    '把今天最重要的那件事做完，就算赢。',
    '下午没课的话，图书馆是个不错的地方。',
    '作业卡住了就先换个科目，别跟一道题较劲太久。',
    '小组作业有进展吗？思路理不清可以跟我聊聊。',
    '连着两节课下来，起来走走再继续。',
  ],
};

const EVENING: GreetPeriod = {
  key: 'evening',
  title: '晚上好',
  lines: [
    '晚上好，今天辛苦了。',
    '忙完了就来歇会儿，剩下的事明天再说。',
    '晚上想吃点什么？',
    '今天有不顺心的事吗？说出来会轻松些。',
    '夜里凉了，记得加件外套。',
    '晚上好，愿你今晚能早点休息。',
    '一天结束了，给自己一点安静的时间。',
    '不管今天怎么样，都已经过去了。',
    '晚自习结束就早点回宿舍，路上注意安全。',
    '考试周别熬太狠，把重点过一遍就够了。',
    '今天的知识点没吃透也没关系，明天再看一遍。',
    '社团、作业、复习排不开时，先挑最要紧的一件。',
  ],
};

/** 按小时取时段问候语（0-23）。 */
export function greetingForHour(hour: number): GreetPeriod {
  if (hour < 6) {
    return NIGHT;
  }
  if (hour < 11) {
    return MORNING;
  }
  if (hour < 14) {
    return NOON;
  }
  if (hour < 18) {
    return AFTERNOON;
  }
  return EVENING;
}

/** 按当前时间取时段问候语。 */
export function currentGreeting(): GreetPeriod {
  return greetingForHour(new Date().getHours());
}

/**
 * 把某时段的句子洗成一条「不重复队列」。
 *
 * Fisher–Yates 洗牌后，再做两件小事：
 *   1. 把最近出现过的几句尽量挪到队列后半段 —— 这样一轮洗完紧接着下一轮，
 *      短期内不会又看到刚看过的句子（纯随机洗牌在换袋处容易撞车）；
 *   2. 首句兜底避开「上一句」，保证连续两次绝不重复。
 * avoidRecent 按显示先后顺序传入，结尾是最近一句。
 *
 * 文案轮换不涉及安全用途，用 Math.random 即可
 * （与密钥加密用的 CSPRNG 是两回事，不要混用）。
 */
export function shuffledGreetingLines(
  lines: string[],
  avoidRecent: string[] = [],
): string[] {
  const pool = [...lines];
  for (let i = pool.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    const tmp = pool[i];
    pool[i] = pool[j];
    pool[j] = tmp;
  }
  if (pool.length < 2 || avoidRecent.length === 0) {
    return pool;
  }

  const recent = new Set(avoidRecent.slice(-6));
  const headEnd = Math.ceil(pool.length / 2);
  // 前半段出现「最近看过的」就和后半段「没看过的」交换
  for (let i = 0; i < headEnd; i++) {
    if (!recent.has(pool[i])) {
      continue;
    }
    for (let j = pool.length - 1; j >= headEnd; j--) {
      if (!recent.has(pool[j])) {
        const tmp = pool[i];
        pool[i] = pool[j];
        pool[j] = tmp;
        break;
      }
    }
  }

  const last = avoidRecent[avoidRecent.length - 1];
  if (pool[0] === last) {
    for (let j = 1; j < pool.length; j++) {
      if (pool[j] !== last) {
        const tmp = pool[0];
        pool[0] = pool[j];
        pool[j] = tmp;
        break;
      }
    }
  }
  return pool;
}
