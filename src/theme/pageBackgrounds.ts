import type {ImageSourcePropType} from 'react-native';
import {uiStore} from '../store';

/**
 * 页面背景选项（设置 → 外观 → 页面背景）。
 *
 * 全部为图片背景，素材来自桌面「壁纸竖屏/_enhanced」文件夹（共 58 张，
 * 已按手机尺寸 1644×2400 压缩，quality 82）。2026-11-27 追加 8 张
 * （portrait-059~066，q:v=4 压缩），现共 66 张。新增背景图：把图片放进
 * src/assets/home-bg/portrait/ 下并在此追加一项即可。
 */
export type PageBackground = {
  key: string;
  label: string;
  source: ImageSourcePropType;
};

export const PAGE_BACKGROUNDS: PageBackground[] = [
  {
    key: 'wall-001',
    label: '壁纸 1',
    source: require('../assets/home-bg/portrait/portrait-001.jpg'),
  },
  {
    key: 'wall-002',
    label: '壁纸 2',
    source: require('../assets/home-bg/portrait/portrait-002.jpg'),
  },
  {
    key: 'wall-003',
    label: '壁纸 3',
    source: require('../assets/home-bg/portrait/portrait-003.jpg'),
  },
  {
    key: 'wall-004',
    label: '壁纸 4',
    source: require('../assets/home-bg/portrait/portrait-004.jpg'),
  },
  {
    key: 'wall-005',
    label: '壁纸 5',
    source: require('../assets/home-bg/portrait/portrait-005.jpg'),
  },
  {
    key: 'wall-006',
    label: '壁纸 6',
    source: require('../assets/home-bg/portrait/portrait-006.jpg'),
  },
  {
    key: 'wall-007',
    label: '壁纸 7',
    source: require('../assets/home-bg/portrait/portrait-007.jpg'),
  },
  {
    key: 'wall-008',
    label: '壁纸 8',
    source: require('../assets/home-bg/portrait/portrait-008.jpg'),
  },
  {
    key: 'wall-009',
    label: '壁纸 9',
    source: require('../assets/home-bg/portrait/portrait-009.jpg'),
  },
  {
    key: 'wall-010',
    label: '壁纸 10',
    source: require('../assets/home-bg/portrait/portrait-010.jpg'),
  },
  {
    key: 'wall-011',
    label: '壁纸 11',
    source: require('../assets/home-bg/portrait/portrait-011.jpg'),
  },
  {
    key: 'wall-012',
    label: '壁纸 12',
    source: require('../assets/home-bg/portrait/portrait-012.jpg'),
  },
  {
    key: 'wall-013',
    label: '壁纸 13',
    source: require('../assets/home-bg/portrait/portrait-013.jpg'),
  },
  {
    key: 'wall-014',
    label: '壁纸 14',
    source: require('../assets/home-bg/portrait/portrait-014.jpg'),
  },
  {
    key: 'wall-015',
    label: '壁纸 15',
    source: require('../assets/home-bg/portrait/portrait-015.jpg'),
  },
  {
    key: 'wall-016',
    label: '壁纸 16',
    source: require('../assets/home-bg/portrait/portrait-016.jpg'),
  },
  {
    key: 'wall-017',
    label: '壁纸 17',
    source: require('../assets/home-bg/portrait/portrait-017.jpg'),
  },
  {
    key: 'wall-018',
    label: '壁纸 18',
    source: require('../assets/home-bg/portrait/portrait-018.jpg'),
  },
  {
    key: 'wall-019',
    label: '壁纸 19',
    source: require('../assets/home-bg/portrait/portrait-019.jpg'),
  },
  {
    key: 'wall-020',
    label: '壁纸 20',
    source: require('../assets/home-bg/portrait/portrait-020.jpg'),
  },
  {
    key: 'wall-021',
    label: '壁纸 21',
    source: require('../assets/home-bg/portrait/portrait-021.jpg'),
  },
  {
    key: 'wall-022',
    label: '壁纸 22',
    source: require('../assets/home-bg/portrait/portrait-022.jpg'),
  },
  {
    key: 'wall-023',
    label: '壁纸 23',
    source: require('../assets/home-bg/portrait/portrait-023.jpg'),
  },
  {
    key: 'wall-024',
    label: '壁纸 24',
    source: require('../assets/home-bg/portrait/portrait-024.jpg'),
  },
  {
    key: 'wall-025',
    label: '壁纸 25',
    source: require('../assets/home-bg/portrait/portrait-025.jpg'),
  },
  {
    key: 'wall-026',
    label: '壁纸 26',
    source: require('../assets/home-bg/portrait/portrait-026.jpg'),
  },
  {
    key: 'wall-027',
    label: '壁纸 27',
    source: require('../assets/home-bg/portrait/portrait-027.jpg'),
  },
  {
    key: 'wall-028',
    label: '壁纸 28',
    source: require('../assets/home-bg/portrait/portrait-028.jpg'),
  },
  {
    key: 'wall-029',
    label: '壁纸 29',
    source: require('../assets/home-bg/portrait/portrait-029.jpg'),
  },
  {
    key: 'wall-030',
    label: '壁纸 30',
    source: require('../assets/home-bg/portrait/portrait-030.jpg'),
  },
  {
    key: 'wall-031',
    label: '壁纸 31',
    source: require('../assets/home-bg/portrait/portrait-031.jpg'),
  },
  {
    key: 'wall-032',
    label: '壁纸 32',
    source: require('../assets/home-bg/portrait/portrait-032.jpg'),
  },
  {
    key: 'wall-033',
    label: '壁纸 33',
    source: require('../assets/home-bg/portrait/portrait-033.jpg'),
  },
  {
    key: 'wall-034',
    label: '壁纸 34',
    source: require('../assets/home-bg/portrait/portrait-034.jpg'),
  },
  {
    key: 'wall-035',
    label: '壁纸 35',
    source: require('../assets/home-bg/portrait/portrait-035.jpg'),
  },
  {
    key: 'wall-036',
    label: '壁纸 36',
    source: require('../assets/home-bg/portrait/portrait-036.jpg'),
  },
  {
    key: 'wall-037',
    label: '壁纸 37',
    source: require('../assets/home-bg/portrait/portrait-037.jpg'),
  },
  {
    key: 'wall-038',
    label: '壁纸 38',
    source: require('../assets/home-bg/portrait/portrait-038.jpg'),
  },
  {
    key: 'wall-039',
    label: '壁纸 39',
    source: require('../assets/home-bg/portrait/portrait-039.jpg'),
  },
  {
    key: 'wall-040',
    label: '壁纸 40',
    source: require('../assets/home-bg/portrait/portrait-040.jpg'),
  },
  {
    key: 'wall-041',
    label: '壁纸 41',
    source: require('../assets/home-bg/portrait/portrait-041.jpg'),
  },
  {
    key: 'wall-042',
    label: '壁纸 42',
    source: require('../assets/home-bg/portrait/portrait-042.jpg'),
  },
  {
    key: 'wall-043',
    label: '壁纸 43',
    source: require('../assets/home-bg/portrait/portrait-043.jpg'),
  },
  {
    key: 'wall-044',
    label: '壁纸 44',
    source: require('../assets/home-bg/portrait/portrait-044.jpg'),
  },
  {
    key: 'wall-045',
    label: '壁纸 45',
    source: require('../assets/home-bg/portrait/portrait-045.jpg'),
  },
  {
    key: 'wall-046',
    label: '壁纸 46',
    source: require('../assets/home-bg/portrait/portrait-046.jpg'),
  },
  {
    key: 'wall-047',
    label: '壁纸 47',
    source: require('../assets/home-bg/portrait/portrait-047.jpg'),
  },
  {
    key: 'wall-048',
    label: '壁纸 48',
    source: require('../assets/home-bg/portrait/portrait-048.jpg'),
  },
  {
    key: 'wall-049',
    label: '壁纸 49',
    source: require('../assets/home-bg/portrait/portrait-049.jpg'),
  },
  {
    key: 'wall-050',
    label: '壁纸 50',
    source: require('../assets/home-bg/portrait/portrait-050.jpg'),
  },
  {
    key: 'wall-051',
    label: '壁纸 51',
    source: require('../assets/home-bg/portrait/portrait-051.jpg'),
  },
  {
    key: 'wall-052',
    label: '壁纸 52',
    source: require('../assets/home-bg/portrait/portrait-052.jpg'),
  },
  {
    key: 'wall-053',
    label: '壁纸 53',
    source: require('../assets/home-bg/portrait/portrait-053.jpg'),
  },
  {
    key: 'wall-054',
    label: '壁纸 54',
    source: require('../assets/home-bg/portrait/portrait-054.jpg'),
  },
  {
    key: 'wall-055',
    label: '壁纸 55',
    source: require('../assets/home-bg/portrait/portrait-055.jpg'),
  },
  {
    key: 'wall-056',
    label: '壁纸 56',
    source: require('../assets/home-bg/portrait/portrait-056.jpg'),
  },
  {
    key: 'wall-057',
    label: '壁纸 57',
    source: require('../assets/home-bg/portrait/portrait-057.jpg'),
  },
  {
    key: 'wall-058',
    label: '壁纸 58',
    source: require('../assets/home-bg/portrait/portrait-058.jpg'),
  },
  {
    key: 'wall-059',
    label: '壁纸 59',
    source: require('../assets/home-bg/portrait/portrait-059.jpg'),
  },
  {
    key: 'wall-060',
    label: '壁纸 60',
    source: require('../assets/home-bg/portrait/portrait-060.jpg'),
  },
  {
    key: 'wall-061',
    label: '壁纸 61',
    source: require('../assets/home-bg/portrait/portrait-061.jpg'),
  },
  {
    key: 'wall-062',
    label: '壁纸 62',
    source: require('../assets/home-bg/portrait/portrait-062.jpg'),
  },
  {
    key: 'wall-063',
    label: '壁纸 63',
    source: require('../assets/home-bg/portrait/portrait-063.jpg'),
  },
  {
    key: 'wall-064',
    label: '壁纸 64',
    source: require('../assets/home-bg/portrait/portrait-064.jpg'),
  },
  {
    key: 'wall-065',
    label: '壁纸 65',
    source: require('../assets/home-bg/portrait/portrait-065.jpg'),
  },
  {
    key: 'wall-066',
    label: '壁纸 66',
    source: require('../assets/home-bg/portrait/portrait-066.jpg'),
  },
];

/** 安全取当前背景（下标越界/负数都回绕到合法值）。 */
export const getPageBackground = (index: number): PageBackground => {
  const len = PAGE_BACKGROUNDS.length;
  const i = ((index % len) + len) % len;
  return PAGE_BACKGROUNDS[i];
};

/**
 * 当前应显示的页面背景（整个 App 共用同一张）。
 *
 * · 开了「随机背景」→ 用本次启动的种子取图（切页/返回都不变，重启才换）
 * · 关了「随机背景」→ 用用户在设置里选的那一张
 *
 * 首页和各二级页都从这儿取，所以**每个页面背后的壁纸是同一张**，
 * 液态玻璃在任意页面都能折射到背景。
 */
export const getCurrentPageBackground = (): PageBackground => {
  const idx = uiStore.randomHomeBg
    ? Math.floor(uiStore.sessionBgSeed * PAGE_BACKGROUNDS.length)
    : uiStore.homeBgIndex;
  return getPageBackground(idx);
};
