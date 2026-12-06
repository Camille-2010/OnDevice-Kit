package com.pocketpal.download

import android.app.Notification
import android.content.Context
import android.content.pm.ServiceInfo
import android.os.Build
import android.util.Log
import androidx.work.BackoffPolicy
import androidx.work.Constraints
import androidx.work.CoroutineWorker
import androidx.work.ForegroundInfo
import androidx.work.NetworkType
import androidx.work.OneTimeWorkRequest
import androidx.work.OneTimeWorkRequestBuilder
import androidx.work.WorkRequest
import androidx.work.WorkerParameters
import androidx.work.workDataOf
import com.pocketpal.R
import kotlinx.coroutines.channels.Channel
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.launch
import java.io.File
import java.util.concurrent.TimeUnit

/**
 * 下载执行体（WorkManager 路径，主要用于 API<34）。
 *
 * ## 2026-12-02：改成**前台服务**跑，下载不再因为切后台/退出页面而停
 *
 * 问题：原来这里是普通 `CoroutineWorker` —— 没有前台服务、没有通知。
 * 一旦 App 退到后台（或用户离开下载页），进程就失去前台身份，系统会把这个
 * worker 当普通后台任务掐掉 / 推迟，大模型下载动辄几百 MB，表现就是
 * 「退出去就不下了」。
 *
 * 现在在 `doWork()` 一进来就 `setForeground(...)`：
 *   · 前台服务把进程钉住，切后台、息屏都继续跑；
 *   · 顺带把进度通知亮出来（与 API34+ 的 user-initiated job 观感一致）；
 *   · 只有用户主动取消（`DownloadController.cancel`）或删除才会
 *     `cancelRunners` 真正停下 —— 这正是需求要的「除了手动关闭和删除」。
 *
 * ⚠️ `setForeground` 必须尽早调用：Android 12+ 不允许**从后台**启动前台服务，
 * 而 worker 通常在用户点下载后立刻就开始跑（此时 App 仍在前台），抢在这个
 * 窗口里立起前台服务是合法的。调用失败时用 runCatching 兜住，退化为原来的
 * 普通 worker 行为，绝不让下载本身失败。
 */
class DownloadWorker @JvmOverloads constructor(
    context: Context,
    params: WorkerParameters,
    private val engine: DownloadEngine = DownloadEngine.get(context),
    private val runs: DownloadRuns = DownloadRuns.process,
) : CoroutineWorker(context, params) {

    override suspend fun doWork(): Result = coroutineScope {
        val downloadId = inputData.getString(KEY_DOWNLOAD_ID)
            ?: return@coroutineScope Result.failure()
        val progressInterval = inputData.getLong(KEY_PROGRESS_INTERVAL, DEFAULT_PROGRESS_INTERVAL)
        Log.d(TAG, "Running download $downloadId (attempt $runAttemptCount)")

        val notifications = DownloadNotifications(applicationContext)
        val row = DownloadDatabase.getInstance(applicationContext).downloadDao().getDownload(downloadId)
        val title = row?.destination?.let { File(it).name }
            ?: applicationContext.getString(R.string.download_channel_name)
        // 通知 id 跟 DownloadJobService 保持一致：多个下载各自一条，互不覆盖
        val notificationId = downloadId.hashCode()

        var posted: Pair<String, Int?>? = null
        suspend fun publish(downloaded: Long, total: Long) {
            val shown = title to DownloadNotifications.percent(downloaded, total)
            if (shown == posted) {
                return
            }
            posted = shown
            runCatching {
                setForeground(foregroundInfo(notificationId, notifications.progress(shown.first, shown.second)))
            }.onFailure {
                // 极少数情况（后台被限制启动前台服务 / 通知被禁用）→ 退化为普通 worker
                Log.w(TAG, "setForeground failed for $downloadId, falling back to plain worker", it)
            }
        }

        // 第一件事就是立前台服务，别等下载跑起来
        publish(row?.downloadedBytes ?: 0L, row?.totalBytes ?: 0L)

        /**
         * 进度回调跑在 engine 的 IO 线程、不是 suspend 函数，不能直接调
         * setForeground。用 CONFLATED channel 转交给本协程：进度只关心最新值，
         * 积压时丢掉中间的即可（不会拖慢下载）。
         */
        val progress = Channel<Pair<Long, Long>>(Channel.CONFLATED)
        val pump = launch {
            for ((done, total) in progress) {
                publish(done, total)
            }
        }

        val signal = runs.register(downloadId)
        try {
            when (engine.run(downloadId, signal, progressInterval) { done, total ->
                progress.trySend(done to total)
            }) {
                DownloadEngine.Outcome.RESCHEDULE -> Result.retry()
                DownloadEngine.Outcome.DONE -> Result.success()
            }
        } finally {
            progress.close()
            pump.cancel()
            runs.unregister(downloadId, signal)
        }
    }

    private fun foregroundInfo(notificationId: Int, notification: Notification): ForegroundInfo =
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            // API29+ 才支持指定前台服务类型；dataSync 与清单里的声明一致
            ForegroundInfo(
                notificationId,
                notification,
                ServiceInfo.FOREGROUND_SERVICE_TYPE_DATA_SYNC,
            )
        } else {
            ForegroundInfo(notificationId, notification)
        }

    companion object {
        private const val TAG = "DownloadWorker"
        const val KEY_DOWNLOAD_ID = "download_id"
        const val KEY_PROGRESS_INTERVAL = "progress_interval"
        const val DEFAULT_PROGRESS_INTERVAL = 1000L // 1 second default

        fun createWorkRequest(downloadId: String, progressInterval: Long = DEFAULT_PROGRESS_INTERVAL): OneTimeWorkRequest {
            Log.d(TAG, "Creating work request for download ID: $downloadId with progress interval: $progressInterval ms")
            val constraints = Constraints.Builder()
                .setRequiredNetworkType(NetworkType.CONNECTED)
                .build()

            return OneTimeWorkRequestBuilder<DownloadWorker>()
                .setConstraints(constraints)
                .setInputData(
                    workDataOf(
                        KEY_DOWNLOAD_ID to downloadId,
                        KEY_PROGRESS_INTERVAL to progressInterval
                    )
                )
                .setBackoffCriteria(
                    BackoffPolicy.EXPONENTIAL,
                    WorkRequest.MIN_BACKOFF_MILLIS,
                    TimeUnit.MILLISECONDS
                )
                .build()
        }
    }
}
