# QQ 机器人双页面方案（共用底座 + 双大脑）

> 状态：**P0–P4-B + 页面 A（完整版）代码均已完成并验证**（2026-11-27）。
> JS 部署服务 `services/qqbot/deploy.ts`、`maibotDeploy.ts`、QqBotStore 启停编排与双大脑互斥、
> 一体机页与完整版页的部署/扫码/配置 UI 全部落地；qqbot 单测 72/72 + tsc 零错误 + Metro 200 通过。
> 2026-11-27 修复 targetSdk 36 分区存储 EACCES：运行时资源、QQ deb、NapCat/适配器 zip、
> 二维码全部迁到 App 私有 `filesDir/qqbot/home`，公共 Download 只作手动导入入口。
> 2026-11-27 下载前权限守卫：单个资源下载 / 一键部署 / MaiBot 部署都会先弹系统确认框，
> 确认后跳系统「允许管理所有文件」授权页；用户返回且权限生效后自动续跑原操作。
> Android 11+ 的特殊权限只能走系统设置页，不能用 `PermissionsAndroid.request` 直接弹运行时框。
> 权限守卫新增了原生方法（PRootModule），**需重新打包 APK**；之前的路径修复本身只改 JS。
> 尚未真机安装 APK / 扫码（需用户真人操作）。关键结论：NapCat 是 LD_PRELOAD hook QQ + xvfb、
> 自带 WS:3001，**一体机不需要 Python/MaiBot**，省掉 2.2GB；完整版才在容器内装
> Python 3.12 + MaiBot 1.4.8 + 官方适配器 v1.3.3（约 300MB，运行时下载不进 APK）。
> 下方「分步实施」表中页面 A 的二期标注已过时，以本段状态为准。
> 目标：更多页里放**两个入口**——
> ① 保留现有「NapCat 环境 / 麦麦 MaiBot」页面（完整数字生命线）
> ② 新建「一体机」页面（QQ 消息 → App 自己的模型）
> 结论：**可行，且比单做一体机更合理**，因为两页共用同一套底座。

---

## 0. 先纠正一个容易踩的逻辑坑

**这两个页面不是"两个 QQ 机器人"，是"同一个 QQ 连接的两种大脑"。**

必须共享的东西（全局唯一，装一次/起一次）：
- Ubuntu rootfs + Linux QQ + NapCat（协议端）→ 一个实例
- QQ 登录态（`~/.config/QQ`）→ 扫一次码，两页都能用
- OneBot WS `127.0.0.1:3001` → 一个端口

如果两页各自启动 NapCat，会**抢登录态、抢端口、重复回消息**。
所以正确模型是：底层一个 QQ 连接，上层两个"大脑模式"**二选一激活**。

---

## 1. 架构

```
                    ┌─────────────────────────────────┐
                    │  共用底座（装一次，常驻）         │
                    │  Ubuntu + Linux QQ + NapCat      │
                    │  扫码登录 → OneBot WS :3001      │
                    └──────────────┬──────────────────┘
                                   │ 一条消息进来，只有一个大脑消费
                   ┌───────────────┴───────────────┐
                   ▼                               ▼
        ┌────────────────────┐        ┌────────────────────────┐
        │ 模式 A：完整版       │        │ 模式 B：一体机          │
        │ 麦麦 MaiBot          │        │ App 自己的模型          │
        │ SnowLuma 适配器      │        │ modelStore.engine       │
        │ Python/uv（重）      │        │ 本机 llama.rn / 你的API  │
        │ → 人格/记忆/主动发言  │        │ → 直接文字问答           │
        └────────────────────┘        └────────────────────────┘
             页面 A（保留现状）               页面 B（新建）
```

**关键点**：两个大脑互斥，同一时刻只跑一个。切换大脑 = 改消息消费方，不重启 QQ 连接。

---

## 2. 两个页面的定位

### 页面 A｜「NapCat 环境 / 麦麦 MaiBot」（保留）
- 就是现在的 `QqBotScreen`，两个分段合并在一页，结构不动。
- 定位：**完整数字生命**——要人格、记忆、主动发言、插件的用户走这里。
- 大脑层：MaiBot + SnowLuma 适配器（Python/uv，体积重）。
- 本轮**只保留 UI + 结构**，真功能优先级低于页面 B。

### 页面 B｜「QQ 机器人（一体机）」（新建）
- 定位：**轻量、开箱即用**——QQ 消息用 App 已有模型回答。
- 结构：连接状态 → 扫码登录 → **模型选择（本机/API）** → 日志。
- 大脑层：直接调 `modelStore.engine`，零额外体积。
- API Key 复用 `modelDockStore` 已配置的，不用重复填。
- 本轮**真功能优先做这一页**。

### 更多页入口
```
{ key:'qqbot',        title:'QQ 机器人',        desc:'本机模型 · 自有 API（一体机）' }
{ key:'qqbotFull',    title:'QQ 机器人·完整版',  desc:'NapCat 环境 · 麦麦数字生命' }
```
两个 key，两个路由，两页共用同一套底座服务。

---

## 3. 必须解决的冲突点（可行性核心）

| 冲突 | 解法 |
|---|---|
| NapCat 双实例抢登录态/端口 | 全局单例，页面只做"视图"，启停走同一个服务 |
| 两个大脑同时消费消息 → 重复回复 | 一个"当前激活大脑"开关，互斥；切模式时先停旧大脑 |
| 登录态两页不同步 | 统一从 `~/.config/QQ` 读，扫码状态走全局 store |
| 本机模型被主聊天和 QQ 同时用 | 串行队列；本机忙碌时提示切 API |
| App 后台收消息受限 | 前台服务保活（先修 MIUI keepalive 崩溃） |

---

## 4. 可行性判断

**可行。** 理由：
1. 底座是一次性成本，两页共用，边际成本只有"大脑层"。
2. 页面 B 的大脑层零新增依赖（`modelStore.engine` 现成）。
3. 页面 A 的大脑层有真机跑通的先例（qqbot-termux），照搬即可。
4. 唯一的架构难点是"双大脑互斥"，用全局激活开关即可解决，不需要改底座。

**代价**（诚实）：
- 底座仍是 Ubuntu + Linux QQ + 桌面库，几百 MB 量级，运行时下载。
- 非官方协议端有封号风险，必须小号 + 启动前确认。
- 页面 A 在容器内叠加 Python 3.12 + MaiBot 1.4.8 + 官方适配器 v1.3.3，
  依赖约 300MB 运行时下载，不进 APK；pip 走清华/阿里源，全部有 arm64 wheel。

---

## 5. 分步实施

| 阶段 | 内容 | 验收 |
|---|---|---|
| P0 | PRoot 底座换 Ubuntu 24.04 arm64 | `cat /etc/os-release` 返回 Ubuntu |
| P1 | 原生长驻会话 API（start/stop/stdin + 事件流） | 会话可收输出/写 stdin/精确停止 |
| P2 | 装 Linux QQ + NapCat，起 OneBot :3001 | QQ 进程在、3001 监听 |
| P3 | 扫码登录（二维码在 App 内显示） | 扫码成功，重启免扫 |
| **P4-B** | **页面 B：桥接 + 模型选择 + 互斥开关** | **发「在吗」→ 用所选模型回复** |
| **P4-A** | **页面 A：MaiBot + 官方适配器 + 配置写入 + 互斥** | **麦麦接管 WS:3001 后能回复** |
| P5 | 保活 + 串行队列 | 锁屏 30 分钟仍收发 |

**验收核心：P4-B 通过 = 一体机真能用；P4-A 通过 = 完整版真能用。**

---

## 6. 风险

| 风险 | 缓解 |
|---|---|
| 封号 | 非官方协议端，强制小号 + 启动前确认 |
| 体积 | runtime 运行时下载不进 APK；完整版依赖约 300MB |
| 版本兼容 | MaiBot 锁 1.4.8 + 官方适配器 v1.3.3；配置 `[inner] version` 是格式版本会自动迁移 |
| 双大脑冲突 | `activeBrain` 全局激活开关：启动方抢占，另一方断开 |
| 本机模型争抢 | 串行队列 + 可切 API |
| 后台受限 | 前台服务 + 白名单引导 |

---

## 7. 下一步

P0 → P4-B → P4-A 代码均已完成。下一步需要用户真人操作：
安装含新原生代码的 APK → 一体机页「一键安装环境」→ 扫码登录 →
完整版页填模型接口 → 安装 MaiBot → 启动麦麦 → 群聊实收发。

---

## 8. 深度链路审查修复记录（2026-11-27）

对下载/部署、原生容器、消息桥接、WS 客户端、状态层做了全链路并行审查，
修复以下会导致「部署失败 / 假死 / 循环刷屏」的真实 bug：

| 环节 | Bug | 修复 |
|---|---|---|
| onebot.ts | 机器人自己发的消息未过滤，`all` 策略群聊无限自问自答刷屏 | 新增 `isSelfMessage()`，`shouldReply` 首道闸过滤 `sub_type=sent/self_message` 和 `userId===selfId` |
| onebot.ts | 回复用裸字符串，模型输出含 `[1,2]`/`[CQ:at]` 被当 CQ 码解析 | `buildSendMsg` 改用 array text 段 |
| onebot.ts | `connect()` 不清旧 retryTimer → 幽灵重连、双客户端抢 3001 | connect 开头清 timer + stopHeartbeat；`doConnect` 覆盖前先 disconnect 旧 client |
| onebot.ts | TCP 半开时显示已连接但收不到消息；onerror 为终态时永不重连 | 心跳加 ack 检测（连续 4 拍无回包判假死重连）；onerror 也排重连 |
| bridge.ts | 自有 API fetch 无超时，网络黑洞让全局串行队列永久阻塞 | AbortController 30s 超时，失败走兜底回复并继续队列 |
| deploy.ts / maibotDeploy.ts | apt 镜像 fallback 的 `break` 被摊平成裸语句无效，每块都删前一块索引 → 只剩最后镜像；最后一个失败时 `UPDATE_OK` 仍为 1 | 改成真 `for MIRROR in ...; do ... break; done` |
| maibotDeploy.ts | apt 三次全失败退出码来自末尾 `sleep 3`=0；`python3 -c import sys` 只证明基础 python 在 | 改 dpkg-query 真查包状态 + `DEPS_OK` 显式 exit；pip 双源用括号+`exit 6` 闭合优先级 |
| QqBotStore.ts | 二维码轮询无上限，NapCat hook 失败时永久卡 waiting-qr；`await RNFS.exists` 后无代号校验会回写失效二维码 | 加 300 轮（10 分钟）超时 + exists 后二次校验代号 |
| PRootModule.kt | startSession 检查+写入非原子，并发起两个抢 3001 的孤儿会话 | `synchronized(sessionLock)` 原子幂等，退出线程同锁回收 |
| PRootModule.kt | `pidOf` 用 `firstOrNull` 猜 pid 会杀错进程；pid≤0 直接 return 泄漏进程占端口 | 去掉猜测兜底返回 -1；`killTree` 加 `fallbackProc.destroyForcibly()`，所有调用点传入 proc |
| PRootModule.kt | Ubuntu base 默认 C locale，中文路径/日志乱码 | 容器 env 补 `LANG/LC_ALL=C.UTF-8` |

验证：qqbot 单测 84/84、`tsc --noEmit` 0 错误、Metro bundle 200（56MB）、Kotlin `compileProdDebugKotlin` 通过。
注：本轮改了 Kotlin，**必须重打包 APK**；仅热重载 JS 不生效。

### 8.1 第三轮细腻复查（同日深夜）

第二轮的修复本身做完后，又从「测试有效性 / 双大脑状态机全路径 / 边界与真机环境」
三个角度复查，追加修复：

| 问题 | 后果 | 修复 |
|---|---|---|
| `connect()` 切换大脑只置 activeBrain 不设 pendingBrain（注释写的 brainLock 根本不存在） | stopMai await 窗口再点一次→两个大脑同时消费 3001 | 切换全程 `pendingBrain='app'` 占位，拒绝重入；doConnect 要求 pending 为空；成功/异常都清占位 |
| `refreshMaiSession` 用 `isConnected` 判大脑归属 | app 在 connecting/重连等待期 isConnected=false，被误抢回→重连成功后双消费 | 改判 `activeBrain==='app' \|\| client!==null` 即让位 |
| `stopBot` 无条件清 activeBrain | MaiBot 持有时停 NapCat 会清掉大脑权，重启后 app 与 mai 双消费 | 仅 `activeBrain==='app'` 才清 |
| `startMai` 成功后不复核大脑权 | 极端竞态下留下无人消费的 MaiBot 会话 | 成前复核，若已被切走则 stopMai 让位 |
| JS 整体重载后原生会话仍在、client=null，refreshSession 只改 phase | UI 显示"运行中"却收不到消息 | 校准 running 后自动 `connect()`（MaiBot 持有时不抢） |
| 本机 `engine.completion` 无超时 | 引擎挂起让全局串行队列永久死锁，只能重启 App | `Promise.race` 180s 超时跳过 |
| send_msg 的 ack（retcode≠0）被丢弃 | NapCat 拒发时 App 记"成功"，用户收不到且无提示 | onmessage 识别 `qb-` echo 的失败 ack 并记 error 日志 |
| 用户超长消息日志不截断 | 放大 AsyncStorage 写风暴 | 日志 `slice(0,300)` |
| 测试有效性：自消息过滤/API 超时/本机超时/大脑竞态零覆盖 | 修复回归时测试全绿抓不到 | 新增 `bridgeGuards.test.ts`（5 例）、`onebotClient.test.ts` 补 ack/心跳包断言 |

验证：qqbot 单测 **91/91**（10 套）、`tsc --noEmit` 0 错误。本轮只改 JS/测试，未动 Kotlin；
但第一轮改过 Kotlin，仍需重打包 APK 才能拿到原生修复。
