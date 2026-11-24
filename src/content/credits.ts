/**
 * 「关于 / 致谢」文案集中放在这里。
 *
 * 「页面设计灵感来自 BAVoice」这句需要在设置页「致谢」卡、设置页
 * 「版本与开源」二级页、「关于应用」页都出现，抽成同一份常量，避免
 * 各写一遍、以后改文案时漏掉其中一处。
 * 其中 BAVoice 是可点链接，所以整句按「前缀 / 链接文字 / 后缀」拆开，
 * 由 components/DesignCredit.tsx 拼成带下划线的链接一起渲染。
 * 长句用字符串拼接分行：prettier 按双宽计算中文，整句写成一行会被折行。
 */

/** BAVoice 官网：致谢里链接的跳转目标 */
export const BAVOICE_URL = 'https://bavoice.klicn.com/';

/** 设计灵感致谢句：三段由 DesignCredit 拼起来，中间那段可点 */
export const DESIGN_CREDIT_PREFIX = '整体页面设计灵感来自 ';
export const DESIGN_CREDIT_LINK = 'BAVoice';
export const DESIGN_CREDIT_SUFFIX = '，也在此向它的设计者致以谢意。';

/** 「关于我们 → 致谢」卡的导语 */
export const THANKS_LEAD = '站在这些开源项目的肩膀上';

/** 「致谢」卡正文的前两段（第三段是带链接的 DesignCredit 组件） */
export const THANKS_PARAGRAPHS = [
  'OnDevice Kit 建立在这些开源项目之上：' +
    'llama.cpp 提供本地推理，PocketPal AI 提供应用骨架与交互，' +
    'React Native 与 react-native-paper 构成界面，' +
    'WatermelonDB 负责本地数据，Hugging Face 社区则带来众多开放模型。',
  '感谢长期维护这些项目的作者与贡献者。' +
    '没有他们的开源，这个软件就无法实现。',
];
