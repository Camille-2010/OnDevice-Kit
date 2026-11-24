import {ImageSourcePropType} from 'react-native';

/**
 * 使用说明 · 每张卡片对应的真机截图。
 *
 * 图源为用户在「F:/pp/素材」提供的真机截图，已按卡片号压成 640 宽 JPEG 放进
 * src/assets/guide/。详情页按 card.n 取这里的图，没有的卡片（如 21 排错、
 * 22 磁盘推理）就不显示图片区。
 *
 * 2026-11-13 全量校对：34 张图逐张过目，g09_2/g09_3（图像增强页）此前错挂
 * 在卡片 09（模型扩展坞）下，已更名为 g12_2/g12_3 归位到卡片 12；g20_1 与
 * g03_1 是同一张「我的」页截图，从卡片 20 摘掉（文件保留，未引用不进包）。
 *
 * 新增卡片时，把图放进 assets/guide/ 再在这里加一行即可。
 */
export const GUIDE_SHOTS: Record<string, ImageSourcePropType[]> = {
  '01': [require('../assets/guide/g01_1.jpg')],
  '02': [
    require('../assets/guide/g02_1.jpg'),
    require('../assets/guide/g02_2.jpg'),
  ],
  '03': [require('../assets/guide/g03_1.jpg')],
  '04': [
    require('../assets/guide/g04_1.jpg'),
    require('../assets/guide/g04_2.jpg'),
  ],
  '05': [
    require('../assets/guide/g05_1.jpg'),
    require('../assets/guide/g05_2.jpg'),
  ],
  '06': [
    require('../assets/guide/g06_1.jpg'),
    require('../assets/guide/g06_2.jpg'),
  ],
  '07': [require('../assets/guide/g07_1.jpg')],
  '08': [
    require('../assets/guide/g08_1.jpg'),
    require('../assets/guide/g08_2.jpg'),
  ],
  '09': [require('../assets/guide/g09_1.jpg')],
  '10': [
    require('../assets/guide/g10_1.jpg'),
    require('../assets/guide/g10_2.jpg'),
  ],
  '11': [
    require('../assets/guide/g11_1.jpg'),
    require('../assets/guide/g11_2.jpg'),
  ],
  '12': [
    require('../assets/guide/g12_1.jpg'),
    require('../assets/guide/g12_2.jpg'),
    require('../assets/guide/g12_3.jpg'),
  ],
  '13': [require('../assets/guide/g13_1.jpg')],
  '14': [require('../assets/guide/g14_1.jpg')],
  '15': [
    require('../assets/guide/g15_1.jpg'),
    require('../assets/guide/g15_2.jpg'),
  ],
  '16': [
    require('../assets/guide/g16_1.jpg'),
    require('../assets/guide/g16_2.jpg'),
  ],
  '17': [require('../assets/guide/g17_1.jpg')],
  '18': [require('../assets/guide/g18_1.jpg')],
  '19': [
    require('../assets/guide/g19_1.jpg'),
    require('../assets/guide/g19_2.jpg'),
  ],
  '20': [
    require('../assets/guide/g20_2.jpg'),
    require('../assets/guide/g20_3.jpg'),
  ],
};
