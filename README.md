# OnDevice Kit

Android 端侧 AI 工具箱。七种能力默认在本地推理，同时均支持云端模式——本地离线可用，云端按需增强，随时切换。

---

## 一、能力

- **对话** — 本地运行 GGUF 大模型，流式输出、多轮上下文、工具调用；也可接云端 OpenAI 兼容 API。本地完全离线，云端模型更大更强，按场景切换。
- **图像识别** — 拍照或选图后识别内容、描述画面、就图问答；本地多模态推理或云端视觉 API 两种模式。
- **文生图** — 输入提示词生成图片，可调步数、尺寸、采样器、种子，实时采样进度、可随时取消；本机端侧推理或云端 A1111 兼容服务。
- **语音合成** — 文字转语音，多音色可选，可为对话自动配音；本地神经引擎或云端 TTS。
- **语音克隆** — 用少量样本克隆目标音色并合成语音；本地端侧推理或云端克隆服务。
- **音色转换** — 把一段语音转换成目标音色，实现角色配音；本地或云端。
- **图像超分 / 增强** — 超分放大、去噪、锐化、色彩增强、人像柔化；本地 ONNX 推理或云端增强服务。

每一项都遵循同一套「本地 / 云端」双模式：本地保证离线与隐私，云端在算力或效果上补强。

---

## 二、技术架构（四层）

- **应用层** — React Native（Fabric）+ MobX 状态管理 + WatermelonDB 持久化；`AgentRunner` 驱动每轮对话的流式 token、工具调用与结果回灌。
- **桥接层** — `llama.rn` 经 JSI 直连 llama.cpp；`onnxruntime-react-native` 承载视觉 / 语音 / 超分 / 克隆；自研 `SdGenModule` 以子进程方式驱动 stable-diffusion.cpp。
- **推理层** — llama.cpp（GGUF 大 / 视觉）、ONNX Runtime（语音 / 超分 / 克隆 / 转换）、stable-diffusion.cpp（文生图）；云端侧统一走标准 HTTP API。
- **硬件层** — CPU 兜底、GPU（Android OpenCL / Adreno）、NPU；后端缺失时按可用性降级。

---

## 三、关键实现（工程细节）

- **设备档位判定** — 规则引擎按 CPU / GPU / 内存分类为 low / mid / high / flagship，驱动模型推荐、GPU 层数与文生图量化档位。
- **模型下载管线** — 统一走断点续传管理器；国内优先镜像，失败回退源站；权重带精确字节校验，网络不可用时回退 APK 内置资源。
- **文生图量化选型** — 按档位自动选择「省内存 / 高质量」两档量化，低端机优先省内存，高端机优先画质。
- **视觉编码器固定 CPU** — 多模态投影层强制 CPU，规避部分机型 GPU 前向不返回导致的卡死。
- **流式与看门狗** — 首 token / 静默超时分级看门狗；带图任务单独放宽并设上限，避免无限等待。
- **双模式路由** — 本地与云端共用一套能力接口，按设置或可用性切换，UI 与调用方无感。

---

## 四、技术栈

- **框架** — React Native `0.82.1` · React `19.1.1`（New Architecture / Fabric）
- **语言** — TypeScript `5.0.4`
- **状态 / 持久化** — MobX 6 · WatermelonDB · AsyncStorage · Keychain
- **推理** — `llama.rn`（llama.cpp）· `onnxruntime-react-native` · `react-native-speech` · stable-diffusion.cpp
- **工具链** — Yarn 1 · ESLint · Prettier · Jest · Husky + Commitlint

---

## 五、原生模块（Android / Kotlin）

`android/app/src/main/java/`：

- `SdGenModule` / `DiskInferModule` — 文生图、磁盘推理子进程。
- `PRootModule` / `ShizukuModule` — Linux 沙箱、免 root 系统能力。
- `JPushModule` / `PocketPalPushReceiver` — 推送。
- `AudioRecorderModule` / `ContentUriModule` — 录音采集、安全读取 Content URI。
- `HardwareInfoModule` / `KeepAwakeModule` — 设备档位探测、推理期间常亮。
- `download/` / `keepalive/` — 断点续传、MIUI 保活前台服务。
- `com/pocketpal/PhoneControlModule` — 无障碍手机操控。

---

## 六、构建

- 安装依赖：`yarn install`（本仓锁 `yarn@1.22.22`；Windows/npm 遇 peer 冲突用 `npm install --legacy-peer-deps`）
- 启动 Metro：`yarn start`
- 运行到设备：`yarn android`
- 发布包：`cd android && ./gradlew assembleProdRelease --no-daemon`
- 产物：`android/app/build/outputs/apk/prod/release/app-prod-release.apk`

环境配置（`.env`、`android/keystore.properties`）见 `DEV_NOTES.md`；`android/app/google-services.json` 为占位文件，Firebase 功能需替换。

质量门禁：`yarn lint` · `yarn typecheck`（需 8GB 堆）· `yarn test`。当前测试与类型检查状态见 `DEV_NOTES.md`。

改过 `package.json`、原生模块或 `android/` 配置后必须重新构建；Release 包不连 Metro。

---

## 七、许可

在 PocketPal AI（MIT）基础上二次开发，继承 MIT 许可。致谢：llama.cpp、llama.rn、ONNX Runtime、react-native-speech、stable-diffusion.cpp、Iconoir。
