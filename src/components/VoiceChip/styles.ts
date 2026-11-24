import {StyleSheet} from 'react-native';

import {Theme} from '../../utils/types';

// Split-pill：左半 = 播放/停止最近一条 AI 回复，右半 = 打开音色弹窗。
// 两半始终可见（不再折叠），否则用户会找不到切换音色的入口。
// 播放是主操作：给它更大的热区 + 淡强调底色，右半保持中性灰，
// 一眼分清「哪半是播放、哪半是切换音色」，也减少误触。
const CHIP_HEIGHT = 40;
const SPEAKER_WIDTH = 50;
const SECONDARY_WIDTH = 34;

export const createStyles = (theme: Theme) =>
  StyleSheet.create({
    pillContainer: {
      flexDirection: 'row',
      alignItems: 'center',
      height: CHIP_HEIGHT,
      borderRadius: CHIP_HEIGHT / 2,
      backgroundColor: theme.colors.surfaceVariant,
      overflow: 'hidden',
    },
    pillSpeakerHalf: {
      width: SPEAKER_WIDTH,
      height: CHIP_HEIGHT,
      backgroundColor: theme.colors.secondaryContainer,
      alignItems: 'center',
      justifyContent: 'center',
    },
    /** 没有 AI 内容可播时整块变淡，配合 disabled 表达「现在点不了」 */
    disabledHalf: {
      opacity: 0.45,
    },
    pillRightSide: {
      flexDirection: 'row',
      alignItems: 'center',
      height: CHIP_HEIGHT,
    },
    pillDivider: {
      width: 1,
      height: 22,
      backgroundColor: theme.colors.outline,
      opacity: 0.45,
    },
    pillSecondaryHalf: {
      width: SECONDARY_WIDTH,
      height: CHIP_HEIGHT,
      alignItems: 'center',
      justifyContent: 'center',
    },
  });
