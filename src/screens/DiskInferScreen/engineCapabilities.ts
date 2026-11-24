/**
 * 内置磁盘引擎的**实测能力清单**（事实记录，非可调开关；换二进制必须重测）。
 *
 * 2026-11-17 更新：新增第二个引擎 libdiskinfer_vision.so（同源 fork 编出的
 * llama-mtmd-cli，带 mtmd 视觉模块 + 磁盘流式 patch），识图能力已真机跑通。
 * Kotlin 层按「本次对话是否带图」自动分流：
 *   · 纯文本 → libdiskinfer.so（llama-completion）
 *   · 带图片 → libdiskinfer_vision.so（llama-mtmd-cli）
 *
 * 两个引擎的 CLI 参数互不兼容（Kotlin 里已分别处理，这里只记能力）：
 *   文本 completion：接受 -cnv / --single-turn / --reasoning / --no-display-prompt
 *   视觉 mtmd-cli  ：接受 --mmproj / --image / --jinja / -sys / 采样；
 *                    不接受 -cnv / --single-turn / --reasoning / --no-display-prompt
 *                    （误传 → error: invalid argument 直接退出）
 *
 * 视觉真机验证（小米12 / 12B Gemma3 Q8_0 + 配套 mmproj f16 / 登月报纸图）：
 *   --jinja + --mmproj + --image + -ub 512 → 正确输出「报纸」✅
 *   两个必须注意：
 *     1) 不能传 --single-turn（mtmd-cli 不认）；
 *     2) Gemma3 图片用非因果注意力，-ub 必须 ≥ 视觉 token 数（实测 512 可），
 *        否则 GGML_ASSERT 崩溃 EXIT=134。Kotlin 已把识图分支的 ubatch 下限抬到 512。
 *
 * 代价：识图极慢（加载 ~26s + 图片编码 ~169s + 生成，一张图约 6 分钟出几个字），
 * 且视觉编码器约 815MB 常驻内存，低端机可能 OOM。属于「能跑通、只适合把玩」。
 *
 * 打包注意：识图必须把 libdiskinfer_vision.so 一起打进 APK，且要在真机验证过
 * 文本/识图两条路都没坏，才算真正可用。当前仅完成代码接入，尚未打包。
 */
export const DISK_ENGINE_VISION = true;
