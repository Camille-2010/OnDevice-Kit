import {Dimensions, StyleSheet} from 'react-native';

import {Theme} from '../../utils/types';

const dialogHeight = Dimensions.get('window').height * 0.65;

export const createStyles = (theme: Theme, scrollableBorderShown?: boolean) =>
  StyleSheet.create({
    dialog: {
      //maxHeight: '90%',
      backgroundColor: theme.colors.background,
      borderRadius: 15,
      margin: 0,
      padding: 0,
      width: '92%',
      // 平板：弹窗不拉满全宽
      maxWidth: 560,
      alignSelf: 'center',
      // 投影改为只落在下方：关掉 Paper 默认的四周 elevation，用向下偏移的 boxShadow
      elevation: 0,
      boxShadow: '0 8px 20px rgba(0, 0, 0, 0.22)',
    },
    dialogTitle: {
      fontSize: 18,
      fontWeight: 'bold',
      // 标题默认 marginTop 16 视觉上偏贴顶（正文自带行高余量，下方留白显得更大），
      // 顶到 38 让标题与顶部边框距离更舒适、上下留白视觉均等
      marginTop: 38,
      // 标题居中：标题通常很短，左对齐时右侧大片留白、看着「贴边不居中」
      textAlign: 'center',
      paddingHorizontal: 24,
    },
    dialogContent: {
      maxHeight: dialogHeight,
      // 24 → 32：正文左右留白再多一点，避免文字贴边
      paddingHorizontal: 32,
      borderTopWidth: scrollableBorderShown ? 1 : 0,
      borderBottomWidth: scrollableBorderShown ? 1 : 0,
      backgroundColor: theme.colors.background,
    },
    dialogActionButton: {
      minWidth: 70,
    },
    actionsContainer: {
      flexDirection: 'row',
      justifyContent: 'space-around',
      paddingHorizontal: 20,
      paddingTop: 4,
      paddingBottom: 18,
    },
    // 液态玻璃模式：面板实底与内容底色让给垫在下面的磨砂 SurfaceCard。
    // 圆角加大到 24（与其它玻璃弹窗一致），玻璃垫层同角。
    dialogGlass: {
      backgroundColor: 'transparent',
      borderRadius: 24,
      overflow: 'hidden',
    },
    glassFill: {
      ...StyleSheet.absoluteFillObject,
      borderRadius: 24,
    },
  });
