import * as React from 'react';
import {
  AppState,
  Image,
  StyleProp,
  ImageStyle,
  StyleSheet,
  View,
} from 'react-native';
import {observer} from 'mobx-react';

import {AppIcon} from '../AppIcon';
import {userStore} from '../../store';

/**
 * 当前用户头像（我的页 / 个人资料页共用）。
 *
 * 2026-11-25：头像有时只剩一块纯黄底盘，是因为 avatarUri 指向的 file://
 * 临时文件被系统清掉后 <Image> 加载失败，又没有任何回退 —— 空白图片盖在
 * 黄色底盘上，看起来就是「头像不显示」。这里用 onError 监听加载失败，
 * 自动回退到 spark 图标；uri 变化时重置错误态，保证换头像后重新尝试加载。
 *
 * 2026-12-02：**回退之后继续后台重试**。
 *
 * 原来一失败就永久停在 spark 上，于是「冷启动时头像没加载出来」会一直
 * 是兜底图标 —— 用户实测「打开应用头像不加载，切到别的页面再回来又好了」。
 * 后者的原理就是重新挂载 = 重新发一次请求，说明那次失败是**瞬时**的
 * （低内存 / ROM 抢内存时 Fresco 静默丢请求，见 Icon3D.tsx 文件头）。
 *
 * 现在的行为：
 *   失败 → 立刻回退 spark（不留空白黄圈）→ 隔一小段（指数退避）换 key 重建
 *   Image 再试一次 → 成功就自动换成真头像；最多 MAX_RETRY 次，都失败才
 *   彻底放弃、一直用 spark。
 * 正常情况第一次就成功，重试逻辑完全不参与，观感零变化。
 *
 * 2026-12-02 二次：重试次数 2→4 且改为指数退避（约 5.2 秒），并补「回到
 * 前台再试一次」。原因同 Icon3D.tsx 文件头：磨砂实底档冷启动的内存压力
 * 窗口能持续 5 秒以上，原来约 3 秒就放弃，只能等用户切页重新挂载。
 */
const MAX_RETRY = 6;
const RETRY_DELAY_MS = 400;
const RETRY_DELAY_MAX_MS = 3000;

const retryDelayFor = (attempt: number): number =>
  Math.min(RETRY_DELAY_MS * Math.pow(2, attempt), RETRY_DELAY_MAX_MS);

export const UserAvatar: React.FC<{
  size: number;
  imgStyle: StyleProp<ImageStyle>;
}> = observer(({size, imgStyle}) => {
  const uri = userStore.avatarUri;

  /** 第几次尝试：作为 key 变化 → Image 重新挂载 → 重新发请求 */
  const [attempt, setAttempt] = React.useState(0);
  /** 本次尝试失败了：先回退 spark，避免露出空白的黄色底盘 */
  const [failed, setFailed] = React.useState(false);
  /** 重试用尽，这个 uri 真的加载不出来，不再发请求 */
  const [gaveUp, setGaveUp] = React.useState(false);
  const retryTimer = React.useRef<ReturnType<typeof setTimeout> | null>(null);

  // uri 变了（用户换了新头像）→ 一切从头开始
  React.useEffect(() => {
    setAttempt(0);
    setFailed(false);
    setGaveUp(false);
    if (retryTimer.current) {
      clearTimeout(retryTimer.current);
      retryTimer.current = null;
    }
  }, [uri]);

  // 卸载时清掉在途的重试定时器
  React.useEffect(
    () => () => {
      if (retryTimer.current) {
        clearTimeout(retryTimer.current);
      }
    },
    [],
  );

  const handleError = () => {
    // 先回退，任何情况下都不让用户看到空白的黄色底盘
    setFailed(true);
    if (attempt >= MAX_RETRY) {
      setGaveUp(true);
      return;
    }
    if (retryTimer.current) {
      return;
    }
    retryTimer.current = setTimeout(() => {
      retryTimer.current = null;
      // 只换 key 重建 Image 重试；**先不回退 spark** ——
      // 要等新一次 onLoad 真正成功才收起兜底，否则重试期间又会露出空白黄圈。
      setAttempt(a => a + 1);
    }, retryDelayFor(attempt));
  };

  /**
   * 回到前台再试一次（2026-12-02）：只在「重试用尽、已经彻底放弃」时补。
   * 此时说明冷启动那波内存压力已经过去，重新挂载一次通常就能加载成功，
   * 不必再让用户手动切页。
   */
  React.useEffect(() => {
    const sub = AppState.addEventListener('change', state => {
      if (state === 'active' && gaveUp) {
        setGaveUp(false);
        setAttempt(a => a + 1);
      }
    });
    return () => sub.remove();
  }, [gaveUp]);

  if (uri && !gaveUp) {
    return (
      <>
        {/* 底层兜底：重试期间一直显示它，真头像 onLoad 后才收起。
            ⚠️ 必须绝对定位：父级（styles.avatar）是 76×76 的 flex 居中容器，
            同级再塞一个图标会把 70×70 的头像挤出去。 */}
        {failed ? (
          <View
            pointerEvents="none"
            style={[StyleSheet.absoluteFill, styles.fallbackCenter]}>
            <AppIcon name="spark" size={size} color="#7A5B00" />
          </View>
        ) : null}
        <Image
          key={`${uri}-${attempt}`}
          source={{uri}}
          style={imgStyle}
          onLoad={() => setFailed(false)}
          onError={handleError}
        />
      </>
    );
  }
  return <AppIcon name="spark" size={size} color="#7A5B00" />;
});

const styles = StyleSheet.create({
  fallbackCenter: {alignItems: 'center', justifyContent: 'center'},
});
