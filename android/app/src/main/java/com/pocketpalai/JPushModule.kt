package com.pocketpal

import android.Manifest
import android.content.Context
import android.content.pm.PackageManager
import android.os.Build
import androidx.core.content.ContextCompat
import cn.jpush.android.api.JPushInterface
import com.facebook.react.bridge.Arguments
import com.facebook.react.bridge.Promise
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.ReadableArray
import com.facebook.react.module.annotations.ReactModule
import com.pocketpal.specs.NativeJPushSpec

@ReactModule(name = NativeJPushSpec.NAME)
class JPushModule(reactContext: ReactApplicationContext) : NativeJPushSpec(reactContext) {

  override fun getName(): String = NativeJPushSpec.NAME

  override fun initialize() {
    try {
      JPushInterface.setDebugMode(BuildConfig.DEBUG)
      JPushInterface.init(reactApplicationContext)
    } catch (_: Throwable) {
      // 极光初始化失败不应影响 JS 启动
    }
  }

  override fun getRegistrationID(promise: Promise) {
    try {
      promise.resolve(JPushInterface.getRegistrationID(reactApplicationContext) ?: "")
    } catch (e: Exception) {
      promise.reject("E_JPUSH", e)
    }
  }

  override fun getInfo(promise: Promise) {
    try {
      val map = Arguments.createMap()
      map.putString("registrationId", JPushInterface.getRegistrationID(reactApplicationContext) ?: "")
      map.putString("appKey", readAppKey())
      map.putString("udid", JPushInterface.getUdid(reactApplicationContext) ?: "")
      promise.resolve(map)
    } catch (e: Exception) {
      promise.reject("E_JPUSH", e)
    }
  }

  override fun setAlias(alias: String, promise: Promise) {
    try {
      JPushInterface.setAlias(reactApplicationContext, nextSequence(), alias)
      promise.resolve(true)
    } catch (e: Exception) {
      promise.reject("E_JPUSH", e)
    }
  }

  override fun deleteAlias(promise: Promise) {
    try {
      JPushInterface.deleteAlias(reactApplicationContext, nextSequence())
      promise.resolve(true)
    } catch (e: Exception) {
      promise.reject("E_JPUSH", e)
    }
  }

  override fun setTags(tags: ReadableArray, promise: Promise) {
    try {
      val set = HashSet<String>()
      for (i in 0 until tags.size()) {
        tags.getString(i)?.let { set.add(it) }
      }
      JPushInterface.setTags(reactApplicationContext, nextSequence(), set)
      promise.resolve(true)
    } catch (e: Exception) {
      promise.reject("E_JPUSH", e)
    }
  }

  override fun clearTags(promise: Promise) {
    try {
      JPushInterface.cleanTags(reactApplicationContext, nextSequence())
      promise.resolve(true)
    } catch (e: Exception) {
      promise.reject("E_JPUSH", e)
    }
  }

  override fun clearAllNotifications() {
    try {
      // 清除极光通知栏里的全部通知（不动 App 其它通知，如下载/保活前台服务）
      JPushInterface.clearAllNotifications(reactApplicationContext)
    } catch (_: Throwable) {
    }
  }

  override fun getLastOpenedNotification(promise: Promise) {
    try {
      val prefs = reactApplicationContext.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
      promise.resolve(prefs.getString(KEY_LAST_OPENED, "") ?: "")
    } catch (e: Exception) {
      promise.reject("E_JPUSH", e)
    }
  }

  override fun clearLastOpenedNotification() {
    try {
      reactApplicationContext.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
        .edit().remove(KEY_LAST_OPENED).apply()
    } catch (_: Throwable) {
    }
  }

  override fun drainArrivedNotifications(promise: Promise) {
    try {
      val prefs = reactApplicationContext.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
      val payload = prefs.getString(KEY_ARRIVED, "[]") ?: "[]"
      prefs.edit().remove(KEY_ARRIVED).apply()
      promise.resolve(payload)
    } catch (e: Exception) {
      promise.reject("E_JPUSH", e)
    }
  }

  override fun requestNotificationPermission(promise: Promise) {
    try {
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
        val activity = currentActivity
        if (activity != null &&
          ContextCompat.checkSelfPermission(activity, Manifest.permission.POST_NOTIFICATIONS) !=
          PackageManager.PERMISSION_GRANTED
        ) {
          activity.requestPermissions(arrayOf(Manifest.permission.POST_NOTIFICATIONS), NOTIFICATION_REQUEST_CODE)
        }
      }
      promise.resolve(true)
    } catch (e: Exception) {
      promise.reject("E_JPUSH", e)
    }
  }

  private fun readAppKey(): String {
    return try {
      val info = reactApplicationContext.packageManager
        .getApplicationInfo(reactApplicationContext.packageName, PackageManager.GET_META_DATA)
      info.metaData?.getString("JPUSH_APPKEY") ?: ""
    } catch (_: Throwable) {
      ""
    }
  }

  private var sequence = 0
  private fun nextSequence(): Int = ++sequence

  companion object {
    const val PREFS = "pocketpal_jpush"
    const val KEY_LAST_OPENED = "last_opened_notification"
    const val KEY_ARRIVED = "arrived_notifications"
    const val KEY_REGISTRATION_ID = "registration_id"
    private const val NOTIFICATION_REQUEST_CODE = 0x5042
  }
}
