package com.pocketpal

import android.content.ComponentName
import android.content.Intent
import android.graphics.Bitmap
import android.os.Build
import android.provider.Settings
import android.util.Base64
import com.facebook.react.bridge.Arguments
import com.facebook.react.bridge.Promise
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.module.annotations.ReactModule
import com.pocketpal.phonecontrol.PhoneControlService
import com.pocketpal.specs.NativePhoneControlSpec
import java.io.ByteArrayOutputStream

/**
 * 「操作手机」TurboModule。
 *
 * 只做一件事：把 JS 调用转发给 [PhoneControlService]。
 * 服务的生命周期由系统管（用户在设置里开关），模块本身可以被多次创建，
 * 所以这里**不持有服务引用**，每次调用都实时 `peek()`。
 *
 * ⚠️ 所有可能阻塞的调用（截图 / 手势）都放到独立线程：
 *    TurboModule 方法默认跑在原生模块队列上，同步等 3~4 秒会把该队列堵死，
 *    其它模块（包括 UI 相关的）会跟着排队，表现为整屏卡顿。
 */
@ReactModule(name = NativePhoneControlSpec.NAME)
class PhoneControlModule(reactContext: ReactApplicationContext) :
  NativePhoneControlSpec(reactContext) {

  override fun getName(): String = NativePhoneControlSpec.NAME

  /** 取服务，没开就直接 reject（错误码固定，JS 侧按码分支）。 */
  private fun requireService(promise: Promise): PhoneControlService? {
    val s = PhoneControlService.peek()
    if (s == null) {
      promise.reject(
        "E_NOT_ENABLED",
        "无障碍服务未开启，请到「系统设置 → 无障碍」启用操作手机服务",
      )
      return null
    }
    return s
  }

  private fun runAsync(promise: Promise, block: () -> Unit) {
    Thread {
      try {
        block()
      } catch (e: Throwable) {
        try {
          promise.reject("E_PHONE_CONTROL", e.message ?: "执行失败", e)
        } catch (_: Throwable) {
          // promise 已经被 resolve 过时再 reject 会抛，忽略
        }
      }
    }.start()
  }

  override fun isAccessibilityEnabled(promise: Promise) {
    try {
      val running = PhoneControlService.isRunning()
      val enabled = running ||
        PhoneControlService.isEnabledInSettings(reactApplicationContext)
      promise.resolve(enabled)
    } catch (e: Throwable) {
      promise.resolve(false)
    }
  }

  override fun openAccessibilitySettings(promise: Promise) {
    try {
      val intent = Intent(Settings.ACTION_ACCESSIBILITY_SETTINGS)
      intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
      // Android 7+（API 24+）：带上 fragment 参数，无障碍设置页会
      // 直接定位并高亮本服务的开关——不用让用户在长列表里自己找。
      // 低版本/不支持时系统会忽略该 extra，行为与旧行为一致。
      val component =
        ComponentName(reactApplicationContext, PhoneControlService::class.java)
      val fragmentArg = component.flattenToString()
      // Settings.EXTRA_FRAGMENT_ARG_KEY 在 compileSdk 33+ 已被移除，用字面量替代。
      // 标准深链结构：:settings:show_fragment_args 是一个 Bundle，
      // 其中 :settings:fragment_args_key 指向目标无障碍服务的 ComponentName。
      val fragmentBundle = android.os.Bundle().apply {
        putString(":settings:fragment_args_key", fragmentArg)
      }
      intent.putExtra(":settings:fragment_args_key", fragmentArg)
      intent.putExtra(":settings:show_fragment_args", fragmentBundle)
      reactApplicationContext.startActivity(intent)
      promise.resolve(true)
    } catch (e: Throwable) {
      try {
        val fallback = Intent(Settings.ACTION_SETTINGS)
        fallback.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
        reactApplicationContext.startActivity(fallback)
        promise.resolve(true)
      } catch (t: Throwable) {
        promise.reject("E_SETTINGS", t.message ?: "打不开系统设置", t)
      }
    }
  }

  override fun takeScreenshot(promise: Promise) {
    val s = requireService(promise) ?: return
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.R) {
      promise.reject("E_UNSUPPORTED", "系统版本低于 Android 11，无法使用无障碍截图")
      return
    }
    runAsync(promise) {
      val bmp = s.screenshotBlocking()
        ?: throw IllegalStateException("截图失败：系统拒绝或超时")
      // bitmap 回收挪进 finally:此前 compress/encode 抛异常时整屏
      // Bitmap(8~30MB)泄漏(2026-11-11 审计 P3)
      try {
        val bos = ByteArrayOutputStream(bmp.width * bmp.height / 3)
        bmp.compress(Bitmap.CompressFormat.PNG, 100, bos)
        val bytes = bos.toByteArray()
        promise.resolve(Base64.encodeToString(bytes, Base64.NO_WRAP))
      } finally {
        bmp.recycle()
      }
    }
  }

  override fun screenSize(promise: Promise) {
    val s = PhoneControlService.peek()
    if (s == null) {
      promise.reject("E_NOT_ENABLED", "无障碍服务未开启")
      return
    }
    try {
      val (w, h) = s.screenSize()
      val map = Arguments.createMap()
      map.putInt("width", w)
      map.putInt("height", h)
      promise.resolve(map)
    } catch (e: Throwable) {
      promise.reject("E_SIZE", e.message ?: "读取屏幕尺寸失败", e)
    }
  }

  override fun tap(x: Double, y: Double, promise: Promise) {
    val s = requireService(promise) ?: return
    runAsync(promise) { promise.resolve(s.tap(x.toFloat(), y.toFloat())) }
  }

  override fun swipe(
    x1: Double,
    y1: Double,
    x2: Double,
    y2: Double,
    durationMs: Double,
    promise: Promise,
  ) {
    val s = requireService(promise) ?: return
    runAsync(promise) {
      val d = durationMs.toLong().coerceIn(80L, 4000L)
      promise.resolve(
        s.swipe(x1.toFloat(), y1.toFloat(), x2.toFloat(), y2.toFloat(), d),
      )
    }
  }

  override fun longPress(x: Double, y: Double, durationMs: Double, promise: Promise) {
    val s = requireService(promise) ?: return
    runAsync(promise) {
      val d = durationMs.toLong().coerceIn(500L, 5000L)
      promise.resolve(s.longPress(x.toFloat(), y.toFloat(), d))
    }
  }

  override fun back(promise: Promise) {
    val s = requireService(promise) ?: return
    runAsync(promise) { promise.resolve(s.back()) }
  }

  override fun home(promise: Promise) {
    val s = requireService(promise) ?: return
    runAsync(promise) { promise.resolve(s.home()) }
  }

  override fun launchApp(packageName: String, promise: Promise) {
    val s = requireService(promise) ?: return
    runAsync(promise) { promise.resolve(s.launchApp(packageName)) }
  }

  override fun currentPackageName(promise: Promise) {
    val s = PhoneControlService.peek()
    if (s == null) {
      promise.resolve("")
      return
    }
    try {
      promise.resolve(s.currentPackage())
    } catch (e: Throwable) {
      promise.resolve("")
    }
  }

  override fun snapToClickable(x: Double, y: Double, promise: Promise) {
    val s = requireService(promise) ?: return
    try {
      val (nx, ny, label) = s.snapToClickable(x.toInt(), y.toInt())
      val map = Arguments.createMap()
      map.putInt("x", nx)
      map.putInt("y", ny)
      map.putBoolean("snapped", label != null)
      map.putString("label", label ?: "")
      promise.resolve(map)
    } catch (e: Throwable) {
      promise.reject("E_SNAP", e.message ?: "吸附失败", e)
    }
  }

  override fun typeText(text: String, promise: Promise) {
    val s = requireService(promise) ?: return
    runAsync(promise) { promise.resolve(s.typeText(text)) }
  }

  override fun performNodeAction(
    index: Double,
    action: String,
    text: String?,
    promise: Promise,
  ) {
    val s = requireService(promise) ?: return
    runAsync(promise) {
      val (ok, cx, cy) = s.performNodeAction(index.toInt(), action, text)
      val map = Arguments.createMap()
      map.putBoolean("ok", ok)
      map.putInt("x", cx)
      map.putInt("y", cy)
      promise.resolve(map)
    }
  }

  override fun dumpNodes(promise: Promise) {
    val s = requireService(promise) ?: return
    runAsync(promise) { promise.resolve(s.dumpNodes()) }
  }
}
