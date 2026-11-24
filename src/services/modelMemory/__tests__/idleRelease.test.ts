/**
 * 闲置释放调度器的行为约束。
 *
 * 这些用例存在的意义：这段逻辑一旦错，表现是「模型用到一半被收走」或者
 * 「设置成不释放却照样释放」，两种都很难在真机上复现定位。
 */
import {
  getIdleMinutes,
  noteIdleSlotActivity,
  registerIdleReleaser,
  releaseAllSlotsNow,
  releaseSlotNow,
  scheduleIdleRelease,
  setIdleMinutes,
} from '../idleRelease';

describe('idleRelease', () => {
  beforeEach(() => {
    jest.useFakeTimers();
    setIdleMinutes('tts', 0);
    setIdleMinutes('rvc', 0);
    setIdleMinutes('gsv', 0);
    setIdleMinutes('superres', 0);
  });

  afterEach(() => {
    jest.useRealTimers();
    jest.restoreAllMocks();
  });

  it('设置为 0 时不排队任何释放', () => {
    const release = jest.fn();
    registerIdleReleaser('tts', release);
    setIdleMinutes('tts', 0);

    scheduleIdleRelease('tts');
    jest.advanceTimersByTime(60 * 60 * 1000);

    expect(release).not.toHaveBeenCalled();
  });

  it('到点后释放一次，并且只释放一次', async () => {
    const release = jest.fn();
    registerIdleReleaser('tts', release);
    setIdleMinutes('tts', 5);

    scheduleIdleRelease('tts');
    jest.advanceTimersByTime(4 * 60 * 1000);
    expect(release).not.toHaveBeenCalled();

    jest.advanceTimersByTime(60 * 1000);
    // 释放调用在 then 里，先让 microtask 队列跑完
    await Promise.resolve();
    expect(release).toHaveBeenCalledTimes(1);

    // 再往后走很久也不该重复释放（计时器已经自己清掉了）
    jest.advanceTimersByTime(60 * 60 * 1000);
    expect(release).toHaveBeenCalledTimes(1);
  });

  it('重复 schedule 是重置，不是叠加', async () => {
    const release = jest.fn();
    registerIdleReleaser('tts', release);
    setIdleMinutes('tts', 5);

    scheduleIdleRelease('tts');
    jest.advanceTimersByTime(4 * 60 * 1000);
    // 中途又用了一次 → 重新计时
    scheduleIdleRelease('tts');
    jest.advanceTimersByTime(4 * 60 * 1000);
    expect(release).not.toHaveBeenCalled();

    jest.advanceTimersByTime(60 * 1000);
    await Promise.resolve();
    expect(release).toHaveBeenCalledTimes(1);
  });

  it('noteIdleSlotActivity 会取消已排队的释放', () => {
    const release = jest.fn();
    registerIdleReleaser('tts', release);
    setIdleMinutes('tts', 1);

    scheduleIdleRelease('tts');
    noteIdleSlotActivity('tts');
    jest.advanceTimersByTime(10 * 60 * 1000);

    expect(release).not.toHaveBeenCalled();
  });

  it('排队之后把设置改回 0，到点也不会释放', () => {
    const release = jest.fn();
    registerIdleReleaser('tts', release);
    setIdleMinutes('tts', 1);

    scheduleIdleRelease('tts');
    setIdleMinutes('tts', 0);
    jest.advanceTimersByTime(10 * 60 * 1000);

    expect(release).not.toHaveBeenCalled();
  });

  it('释放器抛错不会变成未处理拒绝', async () => {
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => {});
    registerIdleReleaser('tts', () => {
      throw new Error('boom');
    });
    setIdleMinutes('tts', 1);

    scheduleIdleRelease('tts');
    jest.advanceTimersByTime(60 * 1000);
    // 让 microtask 队列跑一遍（释放调用在 then 里）
    await Promise.resolve();
    await Promise.resolve();

    expect(warn).toHaveBeenCalled();
  });

  it('releaseSlotNow 忽略计时直接释放，并如实返回是否释放了', async () => {
    const release = jest.fn().mockResolvedValue(true);
    registerIdleReleaser('rvc', release);
    setIdleMinutes('rvc', 0);

    await expect(releaseSlotNow('rvc')).resolves.toBe(true);
    expect(release).toHaveBeenCalledTimes(1);

    // 释放器明确返回 false（例如正在转换中）→ 不算释放
    registerIdleReleaser('rvc', jest.fn().mockResolvedValue(false));
    await expect(releaseSlotNow('rvc')).resolves.toBe(false);
  });

  it('getIdleMinutes 与设置值一致，非法值归一成 0', () => {
    setIdleMinutes('gsv', 5);
    expect(getIdleMinutes('gsv')).toBe(5);
    setIdleMinutes('gsv', Number.NaN);
    expect(getIdleMinutes('gsv')).toBe(0);
    setIdleMinutes('gsv', -3);
    expect(getIdleMinutes('gsv')).toBe(0);
  });

  it('releaseAllSlotsNow 只汇报真正释放了的槽位', async () => {
    registerIdleReleaser('tts', jest.fn().mockResolvedValue(false));
    registerIdleReleaser('rvc', jest.fn().mockResolvedValue(true));
    registerIdleReleaser('gsv', jest.fn().mockResolvedValue(false));
    registerIdleReleaser('superres', jest.fn().mockResolvedValue(true));

    await expect(releaseAllSlotsNow()).resolves.toEqual(['rvc', 'superres']);
  });
});
