package com.pocketpal.download

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.os.Build
import androidx.core.app.NotificationCompat
import com.pocketpal.R

/**
 * 下载通知（前台服务 / user-initiated job 的进度通知共用）。
 *
 * 2026-12-02：去掉 `@RequiresApi(34)`，改用 `NotificationCompat`。
 *
 * 原因：API<34 的下载现在也要跑**前台服务**（见 DownloadWorker），这样切到
 * 后台 / 息屏时不会被系统当普通后台任务掐掉。原来这个类只给 API34+ 的
 * DownloadJobService 用，用的是 `Notification.Builder(context, channelId)`
 * （API26+），在 minSdk 24 上会崩，所以必须先降到兼容构造。
 *
 * 观感零变化：同一个 channel（IMPORTANCE_LOW，静音）、同一个图标、
 * 同样只在百分比变化时刷新。
 */
class DownloadNotifications(private val context: Context) {

    private val launchIntent: PendingIntent? =
        context.packageManager.getLaunchIntentForPackage(context.packageName)?.let {
            PendingIntent.getActivity(context, 0, it, PendingIntent.FLAG_IMMUTABLE)
        }

    init {
        // channel 只有 API26+ 才有；NotificationCompat 在更低版本自动按 priority 处理
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            val manager = context.getSystemService(NotificationManager::class.java)
            if (manager.getNotificationChannel(CHANNEL_ID) == null) {
                manager.createNotificationChannel(
                    NotificationChannel(
                        CHANNEL_ID,
                        context.getString(R.string.download_channel_name),
                        NotificationManager.IMPORTANCE_LOW,
                    )
                )
            }
        }
    }

    fun progress(title: String, percent: Int?): Notification =
        NotificationCompat.Builder(context, CHANNEL_ID)
            .setSmallIcon(android.R.drawable.stat_sys_download)
            .setContentTitle(title)
            .setOngoing(true)
            .setOnlyAlertOnce(true)
            // 进度通知不该响/震：前台服务会长时间挂着，静音避免打扰
            .setSilent(true)
            .setPriority(NotificationCompat.PRIORITY_LOW)
            .setCategory(NotificationCompat.CATEGORY_PROGRESS)
            .setProgress(100, percent ?: 0, percent == null)
            .setContentIntent(launchIntent)
            .build()

    companion object {
        const val CHANNEL_ID = "model_downloads"

        fun percent(downloadedBytes: Long, totalBytes: Long): Int? =
            if (totalBytes > 0) (downloadedBytes * 100 / totalBytes).toInt().coerceIn(0, 100) else null
    }
}
