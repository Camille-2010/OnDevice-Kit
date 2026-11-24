# Linux 沙箱（PRoot）方案 —— OnDevice Kit

> 2026-11-07 订稿，**P0-P4 已实施**（探针真机通过 + 全链路代码落地 + Kotlin 编译过）。
> 剩余：APK 装机后 UI 走一遍安装→Agent shell 任务即算端到端闭环。
> 探针工作区在 /probe-proot/（已 gitignore，含 Termux proot 5.1.107 + Alpine 3.21.9）。

## 实施纪要（2026-11-07）

- **探针实测（小米 12）**：proot+Alpine 全链路通过——apk update 5564 包、
  python3 安装运行、urllib 出访成功。探针摸出的 4 个坑都进了实现：
  DNS 要自己写 /etc/resolv.conf、guest PATH 要显式 export、
  PROOT_LOADER 环境变量必须指 loader、loader 是独立二进制。
- **W^X 落地**：libproot.so / libproot_loader.so / libtalloc.so /
  libandroid-shmem.so 四件套走 jniLibs（+1.5MB），merge 验证全部入包。
- **libtalloc.so.2 坑**：AGP native merge 丢弃非 lib*.so 命名 →
  对 proot 二进制做 ELF DT_NEEDED 等长补丁（libtalloc.so.2 →
  libtalloc.so\0\0\0），库改名 libtalloc.so，真机复验通过。
- **代码落点**：PRootModule.kt/PRootPackage.kt（一次性 exec + 进程树
  SIGKILL + commons-compress 解包）、NativePRoot.ts、
  src/services/linuxBox（双镜像+SHA-256）、agent.ts 的 shell 动作
  （未装回落 RNFS 工具）、ModelDockScreen 沙箱子卡。
- 顺带修复：ShizukuModule 的 `catalystInstance.emitDeviceEvent` 是
  RN 0.82 不存在的 API（从未编译成功过），改为 RCTDeviceEventEmitter。

## 0. 一句话结论

**可行，免 root，中等工程量。** 用 PRoot 在 App 私有目录里跑一个 Alpine Linux
用户态环境，给「操作手机 Agent」提供完整 shell（grep/find/python3），给会玩的
用户一个可选的 Linux 环境。DSHBox 已用同架构在 targetSdk 36 上跑通。

## 1. 原理

PRoot = 用户态 chroot + mount --bind + 假 root，基于 `ptrace` 拦截子进程系统
调用做路径翻译。不需要任何特权。把 rootfs 解压到 App 私有目录，PRoot 把它
映射为 guest 的 `/`，里面的 `apk`/`python3` 以为自己在真 Linux 里。

**边界（必须诚实）**：PRoot 不是安全沙箱——guest 进程实际以 App 的 uid 运行，
能摸到的就是 App 本来就能摸到的。它给的是**生态**（apt/apk、python、完整
GNU 工具链），不是权限隔离。

## 2. 关键技术决策

### 2.1 W^X 绕法（targetSdk ≥ 29 的硬门槛）★

Android 10+ 禁止 exec App data 目录里的文件。解压到 `filesDir` 的 rootfs 里的
二进制**不能直接跑**。绕法（proot 官方 issue #292 确认、DSHBox 实证）：

- **proot 本体**伪装成 `libproot.so` 放 `jniLibs/arm64-v8a/` → 打包时被解压到
  `nativeLibraryDir`（系统唯一允许 exec 的 App 目录），直接 exec
- **rootfs 里的二进制**（/bin/sh、python3）不需要绕——exec 主体是
  nativeLibraryDir 里的 proot 进程，ptrace 代为加载，天然绕过
- 我们已有先例：sd-cli 就是 jniLibs 分发的，路已验证

注意：proot 用 `LD_PRELOAD` 无关（我们不是 Termux 环境），但启动时清一下
环境变量更稳。

### 2.2 proot 二进制来源

- **Termux 官方包**（termux-packages 仓库，aarch64，GPL-2+）直接取编译产物，
  不自己编译
- 许可证：GPL 二进制随 APK 分发 = mere aggregation，不传染整个 App，但需在
  「关于/第三方声明」里提供 proot 源码获取方式（DSHBox 同样做法，GPL v3 全项目）

### 2.3 rootfs 选型：Alpine minirootfs

| 候选 | 体积 | 生态 | 决定 |
|---|---|---|---|
| **Alpine minirootfs** | ~3MB 压缩 / 10MB 解压 | busybox + apk（可 apk add python3 等） | ✅ 首选 |
| Debian 13 slim | ~30MB+ | 最全 | 备选层（DSHBox 用的它，兼容性最好） |

- **不内置进 APK**（APK 刚瘦身 47MB，不能再加）——首次使用时下载解压
- 下载源：Alpine 官方 CDN + 国内镜像（mirrors.aliyun.com/alpine、
  mirrors.tuna.tsinghua.edu.cn/alpine）双源容灾，同 superres 模型分发模式
- SHA-256 校验（对齐 superres 的已验分发链路）

### 2.4 绑定规划（proot -b）

```
libproot.so -r <filesDir>/linux/rootfs -0 -w /root \
  -b /dev -b /proc -b /sys \
  -b /sdcard/Download:/sdcard/Download \
  -b <filesDir>/linux/home:/root/home
  /bin/sh -c "<cmd>"
```

- `-0` 假 root（apk 需要）
- 工作目录 `/root/home` 持久化在 App 私有目录，卸载即清
- 只暴露 Download 只读式共享（可按需收紧）；**不暴露**其他 App 数据

## 3. 分层架构（学 DSHBox）

| 层 | 内容 | 位置 |
|---|---|---|
| android-side | libproot.so（jniLibs） | APK 内置，~1MB |
| base | Alpine rootfs tar.gz | 首次下载到 `filesDir/linux/` |
| 会话层 | PRootModule.kt + JS 封装 | 自研 |

每层带 SHA-256 哨兵，启动校验，损坏可识别、可重装（DSHBox 验证过的做法）。

## 4. 实现清单

### P1 原生层（~200 行 Kotlin）
- `PRootModule.kt`（TurboModule）：
  - `ensureRuntime()`：下载 rootfs（双镜像）→ SHA-256 → 解包 → 哨兵落盘，
    进度事件流
  - `exec(sessionId, cmd, cwd, timeoutMs)`：ProcessBuilder 起
    `[nativeLibraryDir/libproot.so ...] /bin/sh -c cmd`，stdout/stderr 合流转
    事件，超时杀进程树（按 /proc 枚举子进程，学 DSHBox）
  - `writeStdin(sessionId, text)` / `killSession` / `isReady`
- `PRootPackage.kt` 注册

### P2 JS 层（~150 行 TS）
- `src/services/linuxBox/index.ts`：状态机（未装→下载中→就绪→运行中）、
  会话管理、事件订阅
- `src/specs/NativePRoot.ts` TurboModule spec

### P3 Agent 接入（小）
- 树模式 system prompt 加 `{"action":"shell","content":"grep -r xxx /root/home"}`
- 执行分支：沙箱就绪 → `exec`（输出截 4KB、超时 30s、非交互）；未就绪 →
  自动回落现有 RNFS read_file/write_file/list_dir
- **无障碍/操控能力不变**——沙箱只增强文件/计算，跟 UI 操控是两条线

### P4 UI（小白零负担）
- ModelDockScreen 操作手机卡片下加「Linux 沙箱」子卡（仿 Shizuku 子卡）：
  状态行 + 安装（带进度）/ 卸载按钮 + 一句定位说明
- 定位话术：「给会玩的用户：完整 Linux 命令行，Agent 的文件/脚本能力更强」

### P5（可选，远期）终端页
- Termux terminal-emulator/terminal-view（Apache-2.0，DSHBox 同款 v0.118）
  做真终端 UI。P1-P4 不依赖它。

## 3.5 接其他云端 Agent（DSHBox 模式的核心价值）

DSHBox 的本质 = **云端 Agent 服务的本地壳**：本地 Linux 沙箱跑官方 CLI，
CLI 连云端 API。我们照此可接任何云端 Agent 服务：

| 云端服务 | 接法 | 前提 |
|---|---|---|
| DeepSeek Harness（DSH） | npm 装 DSH，WebView 开 127.0.0.1:3080 | 同 DSHBox |
| Gemini CLI / Qwen Code 等 | `npm i -g` 官方 CLI，Key 注入环境变量 | Node 18+（Alpine 加 nodejs 层） |
| 各家 OpenAI 兼容 API | 沙箱内 curl/python 直接调 | 沙箱有完整网络 |
| Aider / 开源编码 Agent | pip/npm 装，走已有扩展坞 Key | 同上 |

- **Key 复用扩展坞**：现有 modelDockStore 的 Key（钥匙串保管）以环境变量
  注入沙箱会话，不落沙箱文件系统，会话结束即清
- **网络无额外限制**：沙箱内流量与 App 同源（不走代理），国内直连问题与
  App 现状一致
- **arm64 兼容性注意**：选 Node/Python 系的 CLI（纯 JS/解释执行，稳）；
  需预编译原生扩展的工具先在 P0 探针验证
- **分期**：P1-P4 交付后此层按需加——每接一个云端 = 加一个「层」
  （tar 包 + SHA-256，学 DSHBox 分层），不动已有层

## 5. 安全与边界

1. Agent 的 shell 动作以 App uid 运行 = 与现有 RNFS 工具同级风险，无提权
2. shell 输出截断 + 超时 + 非交互（防死循环拖垮 Agent 循环）
3. 不暴露隐私路径默认绑定；`-b` 清单写死在代码里，模型不能自选挂载
4. rootfs 下载走 SHA-256 已验链路；哨兵损坏自动引导重装

## 6. 体积影响

- APK：+~1MB（libproot.so），rootfs 不内置
- 运行时：10MB（Alpine）+ 用户自装包

## 7. 实施顺序与验证

| 阶段 | 内容 | 验证标准 |
|---|---|---|
| P0 探针（半天） | adb 手动 push libproot.so + rootfs 到小米 12，手跑 exec 链 | `uname -a` 出 Alpine、`apk add python3 && python3 -c print` 成功 |
| P1-P2 | 原生模块 + JS 封装 | 无 rootfs 时优雅报错；下载断点重试；tsc/lint/单测绿 |
| P3 | Agent shell 动作 | 树模式「统计 Download 里 txt 数量」类任务走 shell 成功 |
| P4 | UI 子卡 | 荣耀低配机安装→就绪全流程可走 |

## 参考资料

- [DSHBox（GitHub）](https://github.com/WSK-build/DSHBox)——同架构完整实证：单 APK 内嵌
  Debian+Node+PRoot，targetSdk 36 免 root，分层装配+SHA-256，进程树 SIGKILL，
  Termux 终端库接入
- [proot issue #292](https://github.com/termux/proot/issues/292)——W^X 正解：
  proot 编译为 .so 从 nativeLibraryDir 加载执行
- [Termux PRoot Wiki](https://wiki.termux.com/wiki/PRoot)——手动 rootfs 挂载参数
- [termux/proot-distro](https://github.com/termux/proot-distro)——rootfs 管理参考
- [PRoot 官方](https://proot-me.github.io/)——ptrace 原理
- [Android 应用沙盒文档](https://source.android.com/docs/security/app-sandbox?hl=zh-cn)——
  权限边界依据
