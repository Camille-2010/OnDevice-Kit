package com.pocketpalai

import android.content.Intent
import com.facebook.react.bridge.Promise
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.ReactContextBaseJavaModule
import com.facebook.react.bridge.ReactMethod
import com.facebook.react.module.annotations.ReactModule
import rikka.shizuku.Shizuku
import moe.shizuku.server.IShizukuService

/**
 * Shizuku 通道：通过 shell 级权限执行 `input tap/swipe`，
 * 绕过无障碍服务的 App 风控检测（银行/支付类 App 会拦截无障碍）。
 *
 * 激活链路（一次性）：
 *   1. 用户安装 Shizuku Manager（Play 商店 / GitHub）
 *   2. Android 11+：Shizuku Manager 里「无线调试」启动（免电脑）
 *   3. 本 App 检测 Shizuku 运行中 → 请求 API_V23 权限 → 之后 shell 命令直接走 Shizuku
 *
 * 定位：第 4 层高级通道（无障碍被 App 风控拦截时的兜底），不是主通路。
 * 文字输入不走 Shizuku（input text 不支持中文）——无障碍 SET_TEXT 原生支持中文。
 */
@ReactModule(name = ShizukuModule.NAME)
class ShizukuModule(private val reactContext: ReactApplicationContext) :
    ReactContextBaseJavaModule(reactContext) {

  companion object {
    const val NAME = "Shizuku"
    /** 授权结果的回调码。 */
    const val REQUEST_CODE = 6543
  }

  override fun getName(): String = NAME

  // 监听授权结果:保存引用,模块销毁时移除——否则 RN reload 重建模块后
  // 重复注册、事件重复 emit(2026-11-11 审计 P3)
  private val permissionListener =
      Shizuku.OnRequestPermissionResultListener { requestCode, grantResult ->
        if (requestCode == REQUEST_CODE) {
          val args = com.facebook.react.bridge.Arguments.createMap()
          args.putBoolean("granted", grantResult == 0)
          args.putInt("requestCode", requestCode)
          // RN 0.82 新架构：走 RCTDeviceEventEmitter（catalystInstance 没有
          // emitDeviceEvent，旧写法编译都过不了）
          reactContext
              .getJSModule(
                  com.facebook.react.modules.core.DeviceEventManagerModule
                      .RCTDeviceEventEmitter::class.java,
              )
              .emit("onShizukuPermissionResult", args)
        }
      }

  init {
    // 监听授权结果：用户在 Shizuku Manager 弹窗里点「允许」后触发。
    // 之前没有这个监听——requestPermission 弹了框但结果没人接，
    // JS 侧不知道授权成功还是失败（体验断点）。
    Shizuku.addRequestPermissionResultListener(permissionListener)
  }

  override fun invalidate() {
    Shizuku.removeRequestPermissionResultListener(permissionListener)
    super.invalidate()
  }

  /** Shizuku 是否在运行（binder 存活 + 密钥已授权）。 */
  private fun isReady(): Boolean {
    return try {
      Shizuku.pingBinder() && Shizuku.checkSelfPermission() == 0
    } catch (_: Throwable) {
      false
    }
  }

  /** 以 shell 权限执行一条命令，返回 exit code。
   *
   * ⚠️ 2026-11-06：Shizuku 13.x 把 `Shizuku.newProcess(...)` 改成了 **private**
   * （v12 时代它是 public 的便捷包装）。13.x 对外公开的入口在 AIDL 层：
   * `IShizukuService.newProcess(cmd, env, dir) -> IRemoteProcess`，
   * 语义与旧包装完全一致（进程以 shell 权限运行）。
   */
  private fun shellExec(cmd: String): Int {
    val binder = Shizuku.getBinder() ?: return -1
    val service = IShizukuService.Stub.asInterface(binder)
    val remote = service.newProcess(arrayOf("sh", "-c", cmd), null, null)
    return remote.waitFor()
  }

  @ReactMethod
  fun isShizukuRunning(promise: Promise) {
    try {
      promise.resolve(Shizuku.pingBinder())
    } catch (e: Throwable) {
      promise.resolve(false)
    }
  }

  @ReactMethod
  fun isShizukuPermissionGranted(promise: Promise) {
    promise.resolve(isReady())
  }

  @ReactMethod
  fun requestShizukuPermission(promise: Promise) {
    try {
      Shizuku.requestPermission(REQUEST_CODE)
      promise.resolve(true)
    } catch (e: Throwable) {
      promise.reject("E_SHIZUKU_PERM", e.message ?: "权限请求失败", e)
    }
  }

  @ReactMethod
  fun shizukuTap(x: Double, y: Double, promise: Promise) {
    if (!isReady()) {
      promise.reject("E_SHIZUKU", "Shizuku 未运行或未授权")
      return
    }
    runAsync(promise) {
      val code = shellExec("input tap ${x.toInt()} ${y.toInt()}")
      promise.resolve(code == 0)
    }
  }

  @ReactMethod
  fun shizukuSwipe(
    x1: Double, y1: Double, x2: Double, y2: Double, durationMs: Double,
    promise: Promise,
  ) {
    if (!isReady()) {
      promise.reject("E_SHIZUKU", "Shizuku 未运行或未授权")
      return
    }
    runAsync(promise) {
      val cmd =
        "input swipe ${x1.toInt()} ${y1.toInt()} ${x2.toInt()} ${y2.toInt()} ${durationMs.toInt()}"
      promise.resolve(shellExec(cmd) == 0)
    }
  }

  private fun runAsync(promise: Promise, block: () -> Unit) {
    Thread {
      try {
        block()
      } catch (e: Throwable) {
        try {
          promise.reject("E_SHIZUKU", e.message ?: "执行失败", e)
        } catch (_: Throwable) {
          /* promise 已经 resolve 过，忽略 */
        }
      }
    }.start()
  }
}
