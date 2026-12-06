package com.pocketpal.keepalive

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.os.Build
import android.os.IBinder
import androidx.core.app.NotificationCompat
import androidx.core.app.ServiceCompat
import com.pocketpal.R

/**
 * 轻量保活前台服务。
 *
 * 设计克制：
 *  · 只有「App 在后台 + 没有加载任何模型」时才启动；
 *  · 通知渠道 IMPORTANCE_MIN、无声无振动、不显示角标；
 *  · 回到前台立即 stop，不做定时唤醒/双进程等激进手段。
 *
 * ⚠️ 2026-11-05 修复 MIUI 闪退（ForegroundServiceDidNotStartInTimeException）：
 *  旧链路在 JS 收到 AppState=background 之后才 startForegroundService ——
 *  MIUI 对后台进程的 FGS 启动近乎全禁，进程被冻结导致服务永远到不了
 *  onStartCommand → 系统杀进程；START_STICKY 又在后台把服务复活 → 循环闪退。
 *  新链路：JS 只设置 [wanted] 标志（要保活），真正的 startForegroundService
 *  由 KeepAliveModule 的 onHostPause（Activity 还在前台的最后一刻）触发——
 *  前台启动 FGS 在所有 ROM（含 MIUI）都合法。详见 KeepAliveModule。
 */
class KeepAliveService : Service() {

  override fun onBind(intent: Intent?): IBinder? = null

  override fun onCreate() {
    super.onCreate()
    ensureChannel()
    running = true
  }

  override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
    try {
      // targetSdk 34+ 要求显式声明 FGS 类型（AndroidManifest 已声明 dataSync）
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE) {
        startForeground(
            NOTIF_ID,
            buildNotification(),
            ServiceInfo.FOREGROUND_SERVICE_TYPE_DATA_SYNC,
        )
      } else {
        startForeground(NOTIF_ID, buildNotification())
      }
    } catch (e: Exception) {
      // startForeground 也可能被系统拒绝（极少数 ROM 在冻结进程上直接抛）。
      // 不 catch 的话服务崩溃会把整个进程带走；这里安静地放弃保活。
      android.util.Log.w(
        "KeepAliveService",
        "startForeground failed: ${e.javaClass.simpleName}",
      )
      stopSelf()
      return START_NOT_STICKY
    }
    // START_NOT_STICKY：服务被系统回收后不再自动复活（后台自动复活路径
    // 正是 MIUI 闪退循环的放大器）；需要时回前台会重新评估并再次启动。
    return START_NOT_STICKY
  }

  override fun onDestroy() {
    ServiceCompat.stopForeground(this, ServiceCompat.STOP_FOREGROUND_REMOVE)
    running = false
    super.onDestroy()
  }

  /**
   * Android 15（API 35）起，`dataSync` 型前台服务有 6 小时 / 24 小时的累计
   * 上限。超时后系统会回调这里，应用必须尽快 stopSelf()，否则会被判 ANR
   * 直接崩掉（`RemoteServiceException: Timeout executing service`）。
   *
   * 保活本来就是「尽力而为」：已经挂了这么久说明用户长时间没回来，主动
   * 停掉比崩掉好。用户回到前台一切照常，下次退后台重新评估再拉起。
   */
  override fun onTimeout(startId: Int) {
    stopSelf()
  }

  private fun ensureChannel() {
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) {
      return
    }
    val nm = getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
    if (nm.getNotificationChannel(CHANNEL_ID) != null) {
      return
    }
    val channel =
        NotificationChannel(CHANNEL_ID, "后台保持", NotificationManager.IMPORTANCE_MIN).apply {
          setShowBadge(false)
          enableLights(false)
          enableVibration(false)
          setSound(null, null)
        }
    nm.createNotificationChannel(channel)
  }

  private fun buildNotification(): Notification {
    val builder =
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
          NotificationCompat.Builder(this, CHANNEL_ID)
        } else {
          NotificationCompat.Builder(this)
        }
    return builder
        .setContentTitle("OnDevice Kit 在后台待命")
        .setContentText("防止切到其他应用后被系统回收，回到前台自动停止")
        .setSmallIcon(R.drawable.ic_stat_keepalive)
        .setPriority(NotificationCompat.PRIORITY_MIN)
        .setOngoing(true)
        .setSilent(true)
        .build()
  }

  companion object {
    private const val CHANNEL_ID = "ondevice_keepalive"
    private const val NOTIF_ID = 0x4B41

    /**
     * JS 侧「需要保活」标志：前台期间由 setWanted 评估（当前没有加载模型
     * = true），onHostPause 时原生据此决定是否拉起服务。
     * @Volatile：JS 线程写、主线程读。
     */
    @Volatile var wanted: Boolean = false

    /** 服务当前是否在运行（onCreate/onDestroy 维护），避免重复 startForegroundService。 */
    @Volatile var running: Boolean = false

    fun start(ctx: Context) {
      if (running) {
        return
      }
      // ⚠️ 先占位再发请求（2026-12-05）：`running` 原来在 onCreate 才置 true，
      // 而冷启动 / 转场时主线程很忙，onCreate 会被推迟 —— 期间再来的
      // onHostPause 会重复 startForegroundService。真机事件日志实测到同一
      // 服务 400ms 内被启动两次，随后出现
      // ForegroundServiceDidNotStartInTimeException 闪退。
      running = true
      val intent = Intent(ctx, KeepAliveService::class.java)
      try {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
          ctx.startForegroundService(intent)
        } else {
          // Android 10 及更早：部分 Honor ROM 在前台服务延迟创建时会直接以
          // RemoteServiceException 杀进程，且异常发生在系统侧，调用方无法捕获。
          // 先用普通 Service 启动，再由 onStartCommand 提升为前台服务；最坏
          // 情况只是保活失败，不再把整个 App 带崩。
          ctx.startService(intent)
        }
      } catch (e: Exception) {
        // ⚠️ Android 12+ 从后台启动前台服务会抛
        // ForegroundServiceStartNotAllowedException（MIUI 上还可能直接
        // IllegalStateException）。这个调用点本来就是「尽力而为」的兜底：
        // 失败绝不能崩 App —— wanted 标志已置位，下一次 onHostPause
        // （Activity 仍在前台的最后一刻）会合法地把服务拉起来。
        running = false
        android.util.Log.w(
          "KeepAliveService",
          "startForegroundService rejected: ${e.javaClass.simpleName}",
        )
      }
    }

    fun stop(ctx: Context) {
      // 请求已撤回：无论服务是否真的走到过 onCreate，都允许下次重新启动。
      running = false
      try {
        ctx.stopService(Intent(ctx, KeepAliveService::class.java))
      } catch (e: Exception) {
        android.util.Log.w("KeepAliveService", "stopService failed: ${e.javaClass.simpleName}")
      }
    }
  }
}
