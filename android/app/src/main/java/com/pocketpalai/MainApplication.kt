package com.pocketpal

import android.app.Application
import android.content.ComponentCallbacks2
import android.system.Os
import com.facebook.drawee.backends.pipeline.Fresco
import com.facebook.react.PackageList
import com.facebook.react.ReactApplication
import com.facebook.react.ReactHost
import com.facebook.react.ReactNativeHost
import com.facebook.react.ReactPackage
import com.facebook.react.defaults.DefaultNewArchitectureEntryPoint.load
import com.facebook.react.defaults.DefaultReactHost.getDefaultReactHost
import com.facebook.react.defaults.DefaultReactNativeHost
import com.facebook.react.soloader.OpenSourceMergedSoMapping
import com.facebook.soloader.SoLoader
import com.pocketpal.KeepAwakePackage
import com.pocketpal.HardwareInfoPackage
import com.pocketpal.AudioRecorderPackage
import com.pocketpal.download.DownloadPackage
import com.pocketpal.keepalive.KeepAlivePackage
import com.pocketpal.JPushPackage
import com.pocketpalai.PRootPackage
import com.pocketpalai.ShizukuPackage
import com.pocketpalai.DiskInferPackage
import cn.jpush.android.api.JPushInterface

/**
 * 界面是否可见（由 MainActivity 在 onStart / onStop 维护）。
 *
 * 为什么需要它（2026-12-02）：部分 ROM（HyperOS / ColorOS / EMUI 等）在
 * App **仍然在前台**时也会发 TRIM_MEMORY_BACKGROUND(40) 这类「后台级别」
 * 回调。原来只判断 `level >= TRIM_MEMORY_UI_HIDDEN(20)`，于是前台也会走到
 * clearMemoryCaches()，把「刚解码好、还没画上屏」的位图清掉 —— Image 拿到
 * 空 drawable 且不会自己重试，表现为「冷启动偶尔整页图标/头像全空，
 * 切到别的页面再回来又好了」。现在只有界面真的不可见时才清。
 */
@Volatile
var appUiVisible: Boolean = false

/**
 * 清掉 Fresco 图片内存缓存（解码位图 + 编码缓存，几十 MB 级）。
 * 只在退到后台（UI_HIDDEN 之后，或没有可见界面时）由 onTrimMemory 调用；
 * 前台运行**永不触发**。缓存纯按需重建：回前台后图片重新解码即可，无功能影响。
 */
fun clearFrescoMemoryCaches() {
  // 前台直接跳过：宁可多占一点内存，也不能把正在用的位图清掉。
  if (appUiVisible) return
  try {
    if (Fresco.hasBeenInitialized()) {
      Fresco.getImagePipeline().clearMemoryCaches()
    }
  } catch (_: Throwable) {
    // Fresco 未初始化 / 版本差异 —— 静默跳过，绝不能影响正常流程
  }
}

class MainApplication : Application(), ReactApplication {

  override val reactNativeHost: ReactNativeHost =
      object : DefaultReactNativeHost(this) {
        override fun getPackages(): List<ReactPackage> =
            PackageList(this).packages.apply {
              // Packages that cannot be autolinked yet can be added manually here, for example:
              // add(MyReactNativePackage())
              add(KeepAwakePackage())
              add(HardwareInfoPackage())
              add(AudioRecorderPackage())
              add(ContentUriPackage())
              add(DownloadPackage())
              add(ShizukuPackage())
              add(SdGenPackage())
              add(KeepAlivePackage())
              add(JPushPackage())
              add(PhoneControlPackage())
              add(PRootPackage())
              add(DiskInferPackage())
              // 磨砂壁纸预模糊缓存（2026-11-15，见 WallpaperBlurModule.kt）
              add(WallpaperBlurPackage())
            }

        override fun getJSMainModuleName(): String = "index"

        // Independent of BuildConfig.DEBUG: releaseE2e is `debuggable=true`
        // for `adb run-as` but must still load the baked bundle, not from
        // a locally-running Metro server.
        override fun getUseDeveloperSupport(): Boolean = BuildConfig.USE_DEV_SUPPORT

        /**
         * ⚠️ 2026-10-20：dev 模式必须返回 null，否则热重载永远不工作。
         *
         * ReactNativeHost 的**默认实现**返回 "index.android.bundle"：
         * ```java
         * protected @Nullable String getBundleAssetName() {
         *   return "index.android.bundle";
         * }
         * ```
         * 而 prodDebug APK 的 assets 里确实打进了这个 bundle
         * （assembleProdDebug 会执行 bundle 任务），于是 App 直接读
         * assets，**根本不连 Metro** —— 表现就是 Metro 一直打印
         *   "No apps connected. Sending \"reload\" ... failed"
         * 但 App 界面其实好好的（用的是 assets 里的旧 bundle）。
         *
         * RN 注释原文：If this is null, and no file path is specified
         * for the bundle, the app will only work with
         * getUseDeveloperSupport enabled and will **always try to load
         * the JS bundle from Metro**.
         *
         * 所以：
         *   USE_DEV_SUPPORT = true  → null → 强制连 Metro → 可热重载
         *   USE_DEV_SUPPORT = false → "index.android.bundle" → 读 assets
         */
        override fun getBundleAssetName(): String? =
          if (BuildConfig.USE_DEV_SUPPORT) null else "index.android.bundle"

        override val isNewArchEnabled: Boolean = BuildConfig.IS_NEW_ARCHITECTURE_ENABLED
        override val isHermesEnabled: Boolean = BuildConfig.IS_HERMES_ENABLED
      }

  override val reactHost: ReactHost
    get() = getDefaultReactHost(applicationContext, reactNativeHost)

  override fun onCreate() {
    super.onCreate()
    // Enable Adreno large buffer support on Qualcomm A7X/A8X GPUs.
    // The OpenCL backend in llama.rn self-gates on GPU family and the
    // cl_qcom_large_buffer extension — this is a no-op on non-Adreno devices.
    // Must be set before SoLoader.init so the native library picks it up.
    // See: https://github.com/ggml-org/llama.cpp/pull/20997
    Os.setenv("GGML_OPENCL_ADRENO_USE_LARGE_BUFFER", "1", true)
    SoLoader.init(this, OpenSourceMergedSoMapping)
    if (BuildConfig.IS_NEW_ARCHITECTURE_ENABLED) {
      // If you opted-in for the New Architecture, we load the native entry point for this app.
      load()
    }

    // 极光推送初始化：AppKey 由 manifestPlaceholders(JPUSH_APPKEY) 注入
    JPushInterface.setDebugMode(BuildConfig.DEBUG)
    JPushInterface.init(this)
  }

  /** 后台 / 系统吃紧时释放图片内存缓存（Activity 销毁后也依然生效）。 */
  override fun onTrimMemory(level: Int) {
    super.onTrimMemory(level)
    if (level >= ComponentCallbacks2.TRIM_MEMORY_UI_HIDDEN) {
      clearFrescoMemoryCaches()
    }
  }
}
