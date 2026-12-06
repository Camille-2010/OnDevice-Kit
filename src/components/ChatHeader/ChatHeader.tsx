import React from 'react';
import {Platform, StyleSheet, View} from 'react-native';
import {observer} from 'mobx-react';

import {createStyles} from './styles';
import {GlassSurface} from '../GlassSurface';
import {frostedMode, miuixMaterialMode} from '../../theme/frosted';
import {HeaderRight} from '../HeaderRight';
import {ChatHeaderTitle} from '../ChatHeaderTitle';
import {
  useSafeAreaFrame,
  useSafeAreaInsets,
} from 'react-native-safe-area-context';
import {getDefaultHeaderHeight} from '@react-navigation/elements';
import {useTheme} from '../../hooks';
import {chatSessionStore} from '../../store';
import {HeaderLeft} from '../HeaderLeft';

export const ChatHeader: React.FC = observer(() => {
  const theme = useTheme();

  const insets = useSafeAreaInsets();
  const layout = useSafeAreaFrame();

  // On models with Dynamic Island the status bar height is smaller than the safe area top inset.
  // https://github.com/react-navigation/react-navigation/blob/e4815c538536ddccf4207b87bf3e2f1603dedd84/packages/elements/src/Header/Header.tsx#L52
  // NOTE: in v7, this is fixed and getDefaultHeaderHeight returns the correct height.

  const hasDynamicIsland = Platform.OS === 'ios' && insets.top > 50;
  const statusBarHeight = hasDynamicIsland ? insets.top - 5 : insets.top;

  const headerHeight = getDefaultHeaderHeight(layout, false, statusBarHeight);

  const styles = createStyles({theme, insets, headerHeight});

  const headerStyle = chatSessionStore?.shouldShowHeaderDivider
    ? styles.headerWithDivider
    : styles.headerWithoutDivider;

  // 2026-11-26 顶栏统一：MIUIX 磨砂（实底/半透明）下，这一处原本是独立的
  // 纯色 View（写死 theme.colors.background），和主页 / 二级页 / 对话页顶栏
  // 不是一家 —— 就是「有的页面顶栏还是纯白」的漏网之一。改为与其它顶栏
  // 同源的 GlassSurface staticFrost 垫层（同材质、同几何），背景让给垫层。
  // 显式 radii 全 0：保持这里原本的直角外观（不带下圆角），观感零变化。
  const unifiedFrost = miuixMaterialMode() && frostedMode();
  return (
    <View
      testID="header-view"
      style={[
        styles.container,
        headerStyle,
        unifiedFrost ? {backgroundColor: 'transparent'} : null,
      ]}>
      {unifiedFrost ? (
        <View pointerEvents="none" style={StyleSheet.absoluteFill}>
          <GlassSurface
            staticFrost
            style={StyleSheet.absoluteFill}
            radii={{tl: 0, tr: 0, bl: 0, br: 0}}
            backdrop="wallpaper"
          />
        </View>
      ) : null}
      <View style={styles.leftSection}>
        <HeaderLeft />
        <ChatHeaderTitle />
      </View>
      <HeaderRight />
    </View>
  );
});
