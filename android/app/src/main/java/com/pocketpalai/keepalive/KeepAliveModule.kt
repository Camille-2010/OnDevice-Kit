package com.pocketpal.keepalive

import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.LifecycleEventListener
import com.facebook.react.module.annotations.ReactModule
import com.pocketpal.specs.NativeKeepAliveSpec

/**
 * 后台保活的 JS 桥。
 *
 * ⚠️ 2026-11-05 修复 MIUI 闪退（ForegroundServiceDidNotStartInTimeException）：
 *
 * 旧链路：JS 在收到 AppState=background 之后才 startForegroundService ——
 * 此时进程已进后台，MIUI 冻结/延迟进程导致服务到不了 onStartCommand，
 * 系统按「FGS 未及时启动」杀进程；START_STICKY 复活后再炸，形成循环。
 *
 * 新链路：
 *  1. JS 通过 [setWanted] 声明「需要保活」（当前没加载模型 = true），
 *     这只是改一个标志，不碰系统服务；
 *  2. 真正的 startForegroundService 由 [lifecycleListener] 的 **onHostPause**
 *     触发 —— Activity 仍在前台时启动 FGS 在所有 ROM（含 MIUI）都合法，
 *     且用户按 Home/切后台必先经过 onHostPause，时机刚好赶在冻结之前；
 *  3. stop() 清标志并停服务；回到前台 JS 仍会调 stop（语义不变）。
 */
@ReactModule(name = NativeKeepAliveSpec.NAME)
class KeepAliveModule(reactContext: ReactApplicationContext) :
    NativeKeepAliveSpec(reactContext) {

  private val lifecycleListener =
      object : LifecycleEventListener {
        override fun onHostResume() {}

        override fun onHostPause() {
          // Activity 仍在前台的最后一刻：此刻启动前台服务在所有 ROM 都合法
          if (KeepAliveService.wanted && !KeepAliveService.running) {
            KeepAliveService.start(reactApplicationContext)
          }
        }

        override fun onHostDestroy() {}
      }

  init {
    reactContext.addLifecycleEventListener(lifecycleListener)
  }

  override fun invalidate() {
    reactApplicationContext.removeLifecycleEventListener(lifecycleListener)
    super.invalidate()
  }

  /**
   * JS 侧评估「是否需要保活」（如：App 在前台且没有加载模型）。
   * 只置标志，不启动服务——服务在 onHostPause 时按标志拉起。
   */
  override fun setWanted(want: Boolean) {
    KeepAliveService.wanted = want
    if (!want && KeepAliveService.running) {
      // 期望变了（比如刚加载了模型）：立即停掉已无必要的保活
      KeepAliveService.stop(reactApplicationContext)
    }
  }

  /** 兼容旧语义：立即启动（同时置 wanted，供后台分支兜底调用）。 */
  override fun start() {
    KeepAliveService.wanted = true
    // 此时进程可能已在后台（旧调用点语义），MIUI 上这一步可能被拦——
    // 但 wanted 已置位，若错过窗口，下一次 onHostPause 会补上；
    // 非 MIUI ROM 上这里直接成功，行为与旧版一致。
    if (!KeepAliveService.running) {
      KeepAliveService.start(reactApplicationContext)
    }
  }

  override fun stop() {
    KeepAliveService.wanted = false
    KeepAliveService.stop(reactApplicationContext)
  }
}
