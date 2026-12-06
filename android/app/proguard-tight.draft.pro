# ═══════════════════════════════════════════════════════════════════════════
# 【草稿 · 未启用】自研代码混淆收紧方案（2026-12-05）
#
# ⚠️ 这个文件没有被 build.gradle 引用，不参与任何构建。启用步骤见文末。
#
# 背景：proguard-rules.pro 里两条整包 keep 让自研原生代码在正式包里
# 不混淆也不裁剪 —— 反编译后 PRoot、Shizuku、保活、下载、无障碍的实现
# 基本可读：
#   -keep class com.pocketpalai.** { *; }      （第 25 行）
#   -keep class com.pocketpal.** { *; }        （第 90 行）
#
# 静态核查（2026-12-05）自研代码里「运行时按名字找类/方法」的全部位置：
#   · 反射：无（没有 Class.forName / getDeclaredMethod / Gson 解析自研类）
#   · JNI 回调：仅 1 处 —— jni/src/sd_mnn_jni.cpp 用 GetMethodID 找
#     `onProgress(int)`；预编译 .so 里没有任何 com.pocketpal* 字符串
#   · native 方法：HardwareInfoModule / SdMnnJni（JNI 按符号名绑定）
#   · 系统按类名拉起的 Service / Activity / Receiver / Provider：AGP 依据
#     清单自动 keep，不需要手写规则
#
# 所以理论上可以只保下面这些。但「理论上可以」不等于「正式包不坏」：
# proguard-rules.pro 里每一行宽 keep 都是某次 release 真机上坏掉之后补的
# （液态玻璃失效、Shizuku 恒 false、模块变 undefined……）。R8 的破坏只在
# release 运行时暴露，必须打包 + 真机回归后才能启用。
# ═══════════════════════════════════════════════════════════════════════════

# ① native 方法：类名 + 方法名不能动（JNI 按 Java_包名_类名_方法名 绑定）
-keepclasseswithmembernames,includedescriptorclasses class com.pocketpalai.** { native <methods>; }
-keepclasseswithmembernames,includedescriptorclasses class com.pocketpal.** { native <methods>; }

# ② C++ 回调：sd_mnn_jni.cpp 用 GetMethodID(sink, "onProgress", "(I)V")
-keepclassmembers class com.pocketpalai.** {
    void onProgress(int);
}

# ③ codegen 生成的 TurboModule 规范类（com.pocketpal.specs）：按名字/字段访问
-keep class com.pocketpal.specs.** { *; }

# ④ React Native 模块本体已由 proguard-rules.pro 的通用规则兜住
#    （`* extends ReactContextBaseJavaModule { *; }` 与 `@ReactMethod` 成员）。
#    下一步若要连模块内部也混淆，把那条通用规则换成：
#      -keep public class * extends com.facebook.react.bridge.ReactContextBaseJavaModule
#      -keepclassmembers class * {
#          @com.facebook.react.bridge.ReactMethod <methods>;
#          @com.facebook.react.bridge.ReactModuleIsMn <methods>;
#      }
#    这一步风险最高（涉及全部三方模块），单独回归。

# ═══════════════════════════════════════════════════════════════════════════
# 启用步骤（每一步都不能省）
#   1. 把上面 ①②③ 追加到 proguard-rules.pro，删除第 25、90 行两条整包 keep；
#   2. 打 prodRelease 包，确认构建通过；
#   3. 用 mapping.txt 抽查 com.pocketpalai.proot / shizuku / keepalive 的类名
#      确实已被混淆（否则等于没改）；
#   4. 真机回归（小米 12 + 荣耀）：
#        冷启动 / 液态玻璃卡片 / 顶栏 / Tab 条
#        下载一个模型并恢复下载
#        保活通知出现与消失（退后台 / 回前台）
#        本地出图（SD，含进度回调 onProgress）
#        QQ 机器人：PRoot 执行命令、Shizuku 检测
#        推送到达、无障碍开关、截图/录屏入口
#   5. 任一项异常 → 回滚这两条 keep，把现象记到 AI_HANDOFF.md。
# ═══════════════════════════════════════════════════════════════════════════
