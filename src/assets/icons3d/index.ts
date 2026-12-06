// 14 个 3D 立体图标资源（用户 2026-11-06 / 11-07 分批提供的原图；
// diskinfer 为 11-09 新增：软盘图标，供「更多 → 磁盘推理」专用）。
// 其中 11 个是功能宫格图标，download / modeldock 是两个专用资源，原因相同：
// models 被首页/更多页共用，不能直接替换，故单独加资源专供某一处使用。
//   - download  → 我的 → 下载管理
//   - modeldock → 更多 → 模型扩展坞
// 符号、构图、配色一律保持原图，不做重绘、不上色。
// 源图里的棋盘格透明占位背景、白底、水印、外围环境画布都已抠成真透明；
// 四角一律 alpha=0。
//
// 现状（11-07 全批换完）：
//   - 仅 gallery 仍带 3D 玻璃圆角方板（ⓘ 关于应用）。
//   - 其余 12 个都是无底板自由 3D 符号，直接贴液态玻璃：
//     chat / vision / tts / voice / models / more / imageenhance /
//     settings / asr / imagegen / download / modeldock。
//   - 棋盘格底 + 重投影的图统一用「亮度 + 饱和度」分层：
//     浅中性色(棋盘/水印)全透明、深色或高饱和(符号)实心、
//     中性灰投影压成半透明。more 无投影，中性灰是符号本身，保持实心。
//     ⚠️ 不要先做局部均值平滑（会在符号旁产生暗晕，越调越脏）；
//        也不要用连通域洪泛清投影（会啃掉 more 的浅色圆、chat 气泡内部）。
//   - 贴边的淡灰是原图 3D 投影，属立体感设计，刻意保留。
//     ↑ 仅指 11-07 批次；下面 11-08 换新的 5 张已不含投影。
//
// 11-08 换新 5 张（用户提供「去掉阴影」的白底新版；旧版带灰投影 +
// 棋盘格噪点、边缘发虚，用户反馈「很糊」）：
//   voice / chat / asr / tts / modeldock 重抠。源图白底（含极淡棋盘格）、
//   左上「AI生成」/ 右下「千问」水印。链路：水印角落置白 → 亮度分层软 alpha
//   （银色 asr/modeldock hi/lo=246/240，其余 243/231；sat>=25 的彩色符号强制实心）
//   → bbox 裁切放大到 86% 占比 → **premultiplied alpha** LANCZOS 缩到 256
//   （否则透明区的白会渗进边缘形成白边）→ 删 <60px 孤立碎点。
//   全程不做任何平滑/羽化，保证边缘最锐。结果：白底、水印、投影、棋盘噪点
//   全透明；符号内部镂空也透；四角 alpha=0。
//   旧版备份 Temp/wb_cf/newicons/backup/。
// ⚠️ 渲染端不要加 tintColor：会把渐变 / 金属层次染成单色。
// 备选：工作区 unified-icons/ 里的纯线条渐变版（uniform / colorful）。
export const ICON3D = {
  chat: require('./chat.png'),
  vision: require('./vision.png'),
  asr: require('./asr.png'),
  tts: require('./tts.png'),
  voice: require('./voice.png'),
  models: require('./models.png'),
  settings: require('./settings.png'),
  more: require('./more.png'),
  gallery: require('./gallery.png'),
  imagegen: require('./imagegen.png'),
  imageenhance: require('./imageenhance.png'),
  download: require('./download.png'),
  modeldock: require('./modeldock.png'),
  diskinfer: require('./diskinfer.png'),
  // QQ 机器人两处入口专用（用户提供原图，白色镂空、居中）
  qqbot: require('./qqbot.png'),
} as const;

export type Icon3DName = keyof typeof ICON3D;
