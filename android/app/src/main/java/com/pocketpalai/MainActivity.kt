package com.pocketpal

import com.facebook.react.ReactActivity
import com.facebook.react.ReactActivityDelegate
import com.facebook.react.defaults.DefaultNewArchitectureEntryPoint.fabricEnabled
import com.facebook.react.defaults.DefaultReactActivityDelegate
import com.facebook.react.uimanager.DisplayMetricsHolder
import androidx.core.view.WindowCompat   // for edge-to-edge pre API 35
import android.os.Build
import android.view.WindowManager
import android.content.ComponentCallbacks2
import android.content.Intent
import android.content.res.Configuration
import android.os.Bundle
import java.io.File
import org.json.JSONObject

class MainActivity : ReactActivity() {

  /**
   * Returns the name of the main component registered from JavaScript. This is used to schedule
   * rendering of the component.
   */
  override fun getMainComponentName(): String = "PocketPal"

  /**
   * Returns the instance of the [ReactActivityDelegate]. We use [DefaultReactActivityDelegate]
   * which allows you to enable New Architecture with a single boolean flags [fabricEnabled]
   */
  override fun createReactActivityDelegate(): ReactActivityDelegate =
      DefaultReactActivityDelegate(this, mainComponentName, fabricEnabled)

  override fun onCreate(savedInstanceState: Bundle?) {
      // 启动窗口主题必须在 super.onCreate（setContentView）前定型。
      // 读取 JS 侧持久化的「App 实际主题」（filesDir/boot-theme.json，见
      // src/services/bootTheme.ts）并切换 AppTheme.Light/Dark —— 开屏窗口
      // 跟随 App 主题而不是系统主题：系统深色 + App 浅色时不再黑屏闪一下，
      // 且「图标 + 应用名」从第一帧就在屏上（windowBackground 启动图）。
      applyBootTheme()

      // Prevent react-native-screens from restoring fragments after process death
      // This fixes the "Screen fragments should never be restored" crash
      // See: https://github.com/software-mansion/react-native-screens/issues/17
      // and https://github.com/software-mansion/react-native-screens?tab=readme-ov-file#android
      super.onCreate(null)

      fixExternalDisplayDensity()

      WindowCompat.enableEdgeToEdge(window)  // enable E2E pre-Android 15
      // 底部系统导航栏完全透明：让内容（壁纸/卡片）透到底部手势条下面、
      // 像液态玻璃一样显示，而不是被系统那层对比度蒙版压暗/遮住。
      // 需要 API 29+（Q）。三键导航时按钮对比度会略降，手势导航无影响。
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
        window.isNavigationBarContrastEnforced = false
      }
      // 挖孔/刘海屏（华为居中药丸常见）：内容延伸进挖孔区，横屏时两侧
      // 挖孔区域也可用；状态栏内容由 SafeArea insets 自行避让。
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
        window.attributes = window.attributes.apply {
          layoutInDisplayCutoutMode =
            WindowManager.LayoutParams.LAYOUT_IN_DISPLAY_CUTOUT_MODE_SHORT_EDGES
        }
      }
  }

  /**
   * 按持久化的 App 主题选择冷启动窗口样式。
   *
   * JS 侧（src/services/bootTheme.ts）在主题变化/回系统切换时，把
   * uiStore.effectiveColorScheme 写进 filesDir/boot-theme.json：
   *   {"dark": true|false}
   * 这里读它 setTheme；读不到（首次安装/文件损坏）保持基座主题 = 浅色，
   * 与出厂默认一致。任何异常都静默回落，绝不能阻塞启动。
   */
  private fun applyBootTheme() {
      try {
          val f = File(filesDir, "boot-theme.json")
          if (f.exists()) {
              val dark = JSONObject(f.readText()).optBoolean("dark", false)
              setTheme(if (dark) R.style.AppTheme_Dark else R.style.AppTheme_Light)
          }
      } catch (_: Exception) {
          // 解析失败/IO 异常 → 默认浅色启动图
      }
  }

  override fun onConfigurationChanged(newConfig: Configuration) {
      super.onConfigurationChanged(newConfig)
      fixExternalDisplayDensity()
  }

  /**
   * 维护「界面是否可见」，供 clearFrescoMemoryCaches() 判断。
   *
   * ⚠️ 不能只靠 onTrimMemory 的 level 判断：部分 ROM 在前台也会发
   * TRIM_MEMORY_BACKGROUND(40)，那样会把正在用的位图清掉 → 冷启动偶尔
   * 整页位图图标/头像变空白。见 MainApplication.appUiVisible 的说明。
   */
  override fun onStart() {
      super.onStart()
      appUiVisible = true
  }

  override fun onStop() {
      appUiVisible = false
      super.onStop()
  }

  /**
   * App 退到后台（UI_HIDDEN = 界面已完全不可见）那一刻清掉 Fresco
   * 图片内存缓存，降低后台常驻内存；前台 RUNNING_* 级别（5/10/15）
   * 一律不响应，避免使用中突然清缓存导致图片闪烁重解码。
   * 实现见 MainApplication.kt 的 clearFrescoMemoryCaches()（同包顶层函数）。
   */
  override fun onTrimMemory(level: Int) {
      super.onTrimMemory(level)
      if (level >= ComponentCallbacks2.TRIM_MEMORY_UI_HIDDEN) {
          clearFrescoMemoryCaches()
      }
  }

  /**
   * Forward warm-launch deep-link intents to React Native. Under
   * launchMode="singleTask" the OS reuses this activity instance, so without
   * setIntent(intent) RN's Linking 'url' event never fires for the hub/run
   * deep link.
   */
  override fun onNewIntent(intent: Intent) {
      super.onNewIntent(intent)
      setIntent(intent)
  }

  /**
   * Fix display density for external displays (Samsung DeX, Pixel Desktop Mode).
   *
   * RN's DisplayMetricsHolder.initDisplayMetrics() sets screenDisplayMetrics via
   * wm.defaultDisplay.getRealMetrics(), which always reads from the phone display
   * (e.g. 420dpi). PixelUtil uses screenDisplayMetrics for all dp-to-px conversions,
   * causing everything to render ~4x too large on a lower-density external monitor.
   *
   * windowDisplayMetrics (from Application context) has the correct density, so we
   * copy it over. This runs in onCreate and onConfigurationChanged because RN
   * re-initializes metrics on orientation/resize changes.
   */
  private fun fixExternalDisplayDensity() {
      try {
          val screenMetrics = DisplayMetricsHolder.getScreenDisplayMetrics()
          val windowMetrics = DisplayMetricsHolder.getWindowDisplayMetrics()
          if (screenMetrics.densityDpi != windowMetrics.densityDpi) {
              screenMetrics.densityDpi = windowMetrics.densityDpi
              screenMetrics.density = windowMetrics.density
              screenMetrics.scaledDensity = windowMetrics.scaledDensity
          }
      } catch (_: Exception) {
          // DisplayMetricsHolder not yet initialized — normal on phone display
      }
  }
}
