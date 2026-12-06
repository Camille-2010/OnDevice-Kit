import React from 'react';
import {
  Image,
  ImageSourcePropType,
  LayoutChangeEvent,
  StyleProp,
  useWindowDimensions,
  View,
  ViewStyle,
} from 'react-native';

/**
 * 使用说明里的真机截图。
 *
 * ⚠️ 不要用 `aspectRatio` + `width:'100%'`：在 SurfaceCard 的嵌套 flex +
 * `overflow:'hidden'` 里，Yoga 会把长图的高度算错，容器只剩半截，截图被裁。
 * 这里改为**显式 width / height**：
 *   1. `Image.resolveAssetSource` 同步拿到打包图的真实宽高比；
 *   2. `onLayout` 量出容器实际宽度；
 *   3. height = width × (图高/图宽)，配合 `contain` 完整显示、不变形、不裁切。
 * 首帧用屏宽做一次估算，避免 onLayout 前闪一下空框；量到真实宽度后再校正。
 */
const GuideShot: React.FC<{
  source: ImageSourcePropType;
  wrapStyle: StyleProp<ViewStyle>;
}> = ({source, wrapStyle}) => {
  const {width: screenWidth} = useWindowDimensions();
  const [boxWidth, setBoxWidth] = React.useState(0);

  const dims = Image.resolveAssetSource(source);
  const ratio =
    dims && dims.width > 0 && dims.height > 0
      ? dims.height / dims.width
      : 1422 / 640;

  // 详情页 content paddingHorizontal 16*2 + block paddingHorizontal 15*2
  const fallbackWidth = Math.max(1, screenWidth - 32 - 30);
  const w = boxWidth > 0 ? boxWidth : fallbackWidth;
  const h = Math.round(w * ratio);

  const onLayout = (e: LayoutChangeEvent) => {
    const next = e.nativeEvent.layout.width;
    if (next > 0 && Math.abs(next - boxWidth) > 0.5) {
      setBoxWidth(next);
    }
  };

  return (
    // 容器也显式给高度：双保险，避免 overflow:'hidden' 在 Android 上把长图裁掉
    <View style={[wrapStyle, {height: h}]} onLayout={onLayout}>
      <Image
        source={source}
        resizeMode="contain"
        style={{width: w, height: h}}
      />
    </View>
  );
};

export default GuideShot;
