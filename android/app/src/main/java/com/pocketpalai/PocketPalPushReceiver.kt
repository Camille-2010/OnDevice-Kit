package com.pocketpal

import android.content.Context
import cn.jpush.android.api.NotificationMessage
import cn.jpush.android.service.JPushMessageReceiver
import org.json.JSONArray
import org.json.JSONObject

/**
 * 极光推送回调接收器。
 * - onRegister：记录 registrationId（供 JS 侧/排障读取）
 * - onNotifyMessageArrived：每条到达的通知（无论用户是否点击）都追加进
 *   「到达缓冲」，JS 侧启动/回前台时 drain 走，供应用内消息页展示
 * - onNotifyMessageOpened：记录用户点击的通知，JS 侧读取并消费
 *
 * 到达缓冲按 msgId 去重、上限 50 条（新的顶掉旧的），避免无限膨胀。
 * 注意：需在 AndroidManifest.xml 注册，intent-filter 为
 *   cn.jpush.android.intent.RECEIVE_MESSAGE + category=${applicationId}
 */
class PocketPalPushReceiver : JPushMessageReceiver() {

  override fun onRegister(context: Context?, registrationId: String?) {
    super.onRegister(context, registrationId)
    if (context != null && !registrationId.isNullOrEmpty()) {
      context.getSharedPreferences(JPushModule.PREFS, Context.MODE_PRIVATE)
        .edit()
        .putString(JPushModule.KEY_REGISTRATION_ID, registrationId)
        .apply()
    }
  }

  override fun onNotifyMessageArrived(context: Context?, message: NotificationMessage?) {
    super.onNotifyMessageArrived(context, message)
    if (context == null || message == null) {
      return
    }
    try {
      val prefs = context.getSharedPreferences(JPushModule.PREFS, Context.MODE_PRIVATE)
      val arr = try {
        JSONArray(prefs.getString(JPushModule.KEY_ARRIVED, "[]") ?: "[]")
      } catch (_: Throwable) {
        JSONArray()
      }
      val payload = JSONObject().apply {
        put("title", message.notificationTitle ?: "")
        put("content", message.notificationContent ?: "")
        put("extras", message.notificationExtras ?: "")
        put("notificationId", message.notificationId)
        put("msgId", message.msgId ?: "")
        put("receivedAt", System.currentTimeMillis())
      }
      // 按 msgId 去重：先移除旧的同 id 条目
      val msgId = payload.optString("msgId")
      val deduped = JSONArray()
      for (i in 0 until arr.length()) {
        val item = arr.optJSONObject(i) ?: continue
        if (item.optString("msgId") != msgId) {
          deduped.put(item)
        }
      }
      deduped.put(payload)
      // 上限 50 条：只留最新的
      val trimmed = JSONArray()
      val from = maxOf(0, deduped.length() - MAX_ARRIVED)
      for (i in from until deduped.length()) {
        trimmed.put(deduped.get(i))
      }
      prefs.edit().putString(JPushModule.KEY_ARRIVED, trimmed.toString()).apply()
    } catch (_: Throwable) {
    }
  }

  override fun onNotifyMessageOpened(context: Context?, message: NotificationMessage?) {
    super.onNotifyMessageOpened(context, message)
    if (context == null || message == null) {
      return
    }
    val payload = try {
      JSONObject().apply {
        put("title", message.notificationTitle ?: "")
        put("content", message.notificationContent ?: "")
        put("extras", message.notificationExtras ?: "")
        put("notificationId", message.notificationId)
        put("msgId", message.msgId ?: "")
      }.toString()
    } catch (_: Throwable) {
      ""
    }
    context.getSharedPreferences(JPushModule.PREFS, Context.MODE_PRIVATE)
      .edit()
      .putString(JPushModule.KEY_LAST_OPENED, payload)
      .apply()
  }

  private companion object {
    const val MAX_ARRIVED = 50
  }
}
