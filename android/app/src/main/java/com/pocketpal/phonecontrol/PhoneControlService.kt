package com.pocketpal.phonecontrol

import android.accessibilityservice.AccessibilityService
import android.accessibilityservice.GestureDescription
import android.content.ComponentName
import android.content.Context
import android.graphics.Bitmap
import android.graphics.Path
import android.graphics.Rect
import android.os.Build
import android.provider.Settings
import android.util.DisplayMetrics
import android.view.Display
import android.view.WindowManager
import android.view.accessibility.AccessibilityEvent
import android.view.accessibility.AccessibilityNodeInfo
import androidx.annotation.RequiresApi
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicBoolean
import java.util.concurrent.atomic.AtomicInteger
import java.util.concurrent.atomic.AtomicReference

/**
 * 「操作手机」无障碍服务。
 *
 * 一个服务同时承担三件事，不需要 Shizuku、不需要连着电脑、不需要录屏授权：
 *   1. 截屏   —— `takeScreenshot()`（Android 11 / API 30 起）
 *   2. 手势   —— `dispatchGesture()`：点按 / 长按 / 滑动
 *   3. 控件树 —— `rootInActiveWindow`，用来把模型给的坐标「吸附」到真实控件中心
 *
 * 设计取舍：
 *   · 所有阻塞等待（截屏/手势结果）都放在**调用线程**上等，绝不 post 到主线程再等，
 *     否则主线程被 latch 卡住会直接 ANR。RN 的 TurboModule 方法跑在原生模块队列，
 *     正是合适的调用线程。
 *   · `takeScreenshot` 的回调 executor 用 mainExecutor：Android 要求回调线程，
 *     主线程此时并没有被阻塞，不会死锁。
 */
class PhoneControlService : AccessibilityService() {

  companion object {
    @Volatile
    private var instance: PhoneControlService? = null

    /** 服务是否已经连上（连上 = 可以截图和派发手势）。 */
    fun peek(): PhoneControlService? = instance

    fun isRunning(): Boolean = instance != null

    /**
     * 系统设置里是否勾选了本服务。
     *
     * 与 `isRunning()` 的区别：用户刚在设置里打开、系统还没来得及 bind 服务时，
     * 这里是 true 而 `isRunning()` 还是 false。两者取或更贴近「用户以为开启了」。
     */
    fun isEnabledInSettings(context: Context): Boolean {
      val expected =
        ComponentName(context, PhoneControlService::class.java).flattenToString()
      val raw = try {
        Settings.Secure.getString(
          context.contentResolver,
          Settings.Secure.ENABLED_ACCESSIBILITY_SERVICES,
        )
      } catch (_: Throwable) {
        null
      } ?: return false
      return raw.split(':').any { it.equals(expected, ignoreCase = true) }
    }
  }

  /** 最近一次窗口变化的包名（比 rootInActiveWindow 更及时）。 */
  private var lastPackage: String = ""

  override fun onServiceConnected() {
    super.onServiceConnected()
    instance = this
  }

  override fun onDestroy() {
    if (instance === this) {
      instance = null
    }
    super.onDestroy()
  }

  override fun onAccessibilityEvent(event: AccessibilityEvent?) {
    val pkg = event?.packageName?.toString()
    if (!pkg.isNullOrEmpty()) {
      lastPackage = pkg
    }
  }

  override fun onInterrupt() = Unit

  fun currentPackage(): String =
    lastPackage.ifEmpty { rootInActiveWindow?.packageName?.toString() ?: "" }

  /** 屏幕真实像素（含状态栏/导航栏，与截图一致）。 */
  fun screenSize(): Pair<Int, Int> {
    val wm = getSystemService(WINDOW_SERVICE) as WindowManager
    return if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
      val b = wm.currentWindowMetrics.bounds
      b.width() to b.height()
    } else {
      val dm = DisplayMetrics()
      @Suppress("DEPRECATION")
      wm.defaultDisplay.getRealMetrics(dm)
      dm.widthPixels to dm.heightPixels
    }
  }

  /* ───────────────────────── 截图 ───────────────────────── */

  /**
   * 截全屏并同步等待结果（最多 timeoutMs）。失败返回 null。
   *
   * ⚠️ 返回的是 ARGB_8888 的**软件位图**：`wrapHardwareBuffer` 拿到的是硬件位图，
   * 直接 `compress` 在部分机型上会抛 "Software rendering doesn't support hardware bitmaps"，
   * 必须 copy 一份到软件位图。
   */
  @RequiresApi(Build.VERSION_CODES.R)
  fun screenshotBlocking(timeoutMs: Long = 6000): Bitmap? {
    val latch = CountDownLatch(1)
    val out = AtomicReference<Bitmap?>(null)
    val err = AtomicInteger(0)
    takeScreenshot(
      Display.DEFAULT_DISPLAY,
      mainExecutor,
      object : TakeScreenshotCallback {
        override fun onSuccess(result: ScreenshotResult) {
          try {
            val hw = result.hardwareBuffer
            val bmp = Bitmap.wrapHardwareBuffer(hw, result.colorSpace)
            if (bmp != null) {
              out.set(bmp.copy(Bitmap.Config.ARGB_8888, false))
            }
            hw.close()
          } catch (t: Throwable) {
            err.set(-2)
          } finally {
            latch.countDown()
          }
        }

        override fun onFailure(errorCode: Int) {
          err.set(errorCode)
          latch.countDown()
        }
      },
    )
    return if (latch.await(timeoutMs, TimeUnit.MILLISECONDS)) out.get() else null
  }

  /* ───────────────────────── 手势 ───────────────────────── */

  private fun dispatch(gesture: GestureDescription, timeoutMs: Long = 4000): Boolean {
    val latch = CountDownLatch(1)
    val ok = AtomicBoolean(false)
    val dispatched = dispatchGesture(
      gesture,
      object : GestureResultCallback() {
        override fun onCompleted(gestureDescription: GestureDescription?) {
          ok.set(true)
          latch.countDown()
        }

        override fun onCancelled(gestureDescription: GestureDescription?) {
          ok.set(false)
          latch.countDown()
        }
      },
      null,
    )
    if (!dispatched) {
      return false
    }
    // 手势没走完（比如被打断）也要能返回，否则 JS 侧会一直挂着
    latch.await(timeoutMs, TimeUnit.MILLISECONDS)
    return ok.get()
  }

  fun tap(x: Float, y: Float): Boolean {
    val path = Path().apply { moveTo(x, y) }
    // 60ms：短于系统长按阈值（500ms），又比 1ms 更接近真实手指
    val stroke = GestureDescription.StrokeDescription(path, 0, 60)
    return dispatch(GestureDescription.Builder().addStroke(stroke).build())
  }

  fun longPress(x: Float, y: Float, durationMs: Long): Boolean {
    val path = Path().apply { moveTo(x, y) }
    val stroke = GestureDescription.StrokeDescription(path, 0, durationMs)
    return dispatch(GestureDescription.Builder().addStroke(stroke).build())
  }

  fun swipe(x1: Float, y1: Float, x2: Float, y2: Float, durationMs: Long): Boolean {
    val path = Path().apply {
      moveTo(x1, y1)
      lineTo(x2, y2)
    }
    val stroke = GestureDescription.StrokeDescription(path, 0, durationMs)
    return dispatch(GestureDescription.Builder().addStroke(stroke).build())
  }

  fun back(): Boolean = performGlobalAction(GLOBAL_ACTION_BACK)

  fun home(): Boolean = performGlobalAction(GLOBAL_ACTION_HOME)

  /* ───────────────────────── 应用启动 ───────────────────────── */

  fun launchApp(packageName: String): Boolean {
    return try {
      val intent = packageManager.getLaunchIntentForPackage(packageName) ?: return false
      intent.addFlags(
        android.content.Intent.FLAG_ACTIVITY_NEW_TASK or
          android.content.Intent.FLAG_ACTIVITY_RESET_TASK_IF_NEEDED,
      )
      startActivity(intent)
      true
    } catch (_: Throwable) {
      false
    }
  }

  /* ───────────────────────── 控件树 ───────────────────────── */

  /**
   * 把坐标吸附到附近可点击控件的中心。
   *
   * 为什么值得做：模型输出是 0~999 的视觉估计，实测单点偏差 0~13px；
   * 小图标（复选框、开关）往往只有 60~90px 宽，13px 就可能点到边缘外。
   * 有了控件树，直接对到控件中心，命中率从「大概率」变成「几乎必然」。
   *
   * @return Triple(吸附后 x, 吸附后 y, 是否发生了吸附)
   */
  fun snapToClickable(
    x: Int,
    y: Int,
    radiusPx: Int = 160,
  ): Triple<Int, Int, String?> {
    val root = rootInActiveWindow ?: return Triple(x, y, null)

    var best: AccessibilityNodeInfo? = null
    var bestDist = Double.MAX_VALUE
    var visited = 0

    // 广度优先，限制节点数与深度（有的页面树非常深，遍历会卡住）
    val queue = ArrayDeque<Pair<AccessibilityNodeInfo, Int>>()
    queue.add(root to 0)
    while (queue.isNotEmpty() && visited < 1500) {
      val (node, depth) = queue.removeFirst()
      visited++
      if (depth > 40) continue

      if (node.isClickable && node.isVisibleToUser) {
        val r = Rect()
        node.getBoundsInScreen(r)
        if (r.width() > 0 && r.height() > 0) {
          val d = Math.hypot(
            (r.exactCenterX() - x).toDouble(),
            (r.exactCenterY() - y).toDouble(),
          )
          if (d < bestDist) {
            bestDist = d
            best = node
          }
        }
      }
      for (i in 0 until node.childCount) {
        val child = node.getChild(i) ?: continue
        queue.add(child to (depth + 1))
      }
    }

    val n = best
    if (n == null || bestDist > radiusPx) {
      return Triple(x, y, null)
    }
    val r = Rect()
    n.getBoundsInScreen(r)
    val label = (n.text ?: n.contentDescription)?.toString()?.take(24) ?: ""
    return Triple(r.centerX(), r.centerY(), label)
  }

  /* ───────────────────────── 文字输入 ───────────────────────── */

  /**
   * 向当前聚焦的输入框写入文本（无障碍 SET_TEXT，中文原生支持）。
   *
   * AutoGLM 的 Type 动作约定「先 Tap 输入框聚焦，再 Type」——聚焦节点用
   * findFocus(FOCUS_INPUT) 拿；拿不到（模型没先点输入框）就退化为 BFS 找
   * 第一个可编辑节点。比探针的 adb input text 强：中文原生支持。
   */
  fun typeText(text: String): Boolean {
    val root = rootInActiveWindow ?: return false
    val target = root.findFocus(AccessibilityNodeInfo.FOCUS_INPUT)
      ?: findEditableNode(root, 0)
      ?: return false
    val bundle = android.os.Bundle().apply {
      putCharSequence(
        AccessibilityNodeInfo.ACTION_ARGUMENT_SET_TEXT_CHARSEQUENCE,
        text,
      )
    }
    return target.performAction(AccessibilityNodeInfo.ACTION_SET_TEXT, bundle)
  }

  private fun findEditableNode(
    node: AccessibilityNodeInfo,
    depth: Int,
  ): AccessibilityNodeInfo? {
    if (depth > 20) {
      return null
    }
    if (node.isEditable && node.isVisibleToUser) {
      return node
    }
    for (i in 0 until node.childCount) {
      val child = node.getChild(i) ?: continue
      findEditableNode(child, depth + 1)?.let { return it }
    }
    return null
  }

  /** 导出控件树（JSON），仅供诊断排查。 */
  fun dumpNodes(maxNodes: Int = 600): String {
    val root = rootInActiveWindow ?: return "{\"nodes\":[]}"
    val arr = org.json.JSONArray()
    val queue = ArrayDeque<Pair<AccessibilityNodeInfo, Int>>()
    queue.add(root to 0)
    var visited = 0
    while (queue.isNotEmpty() && visited < maxNodes) {
      val (node, depth) = queue.removeFirst()
      visited++
      if (depth > 40) continue
      val r = Rect()
      node.getBoundsInScreen(r)
      val o = org.json.JSONObject()
      o.put("text", (node.text ?: "").toString())
      o.put("desc", (node.contentDescription ?: "").toString())
      o.put("cls", (node.className ?: "").toString())
      o.put("clickable", node.isClickable)
      o.put("scrollable", node.isScrollable)
      o.put("editable", node.isEditable)
      o.put("bounds", "[${r.left},${r.top}][${r.right},${r.bottom}]")
      arr.put(o)
      for (i in 0 until node.childCount) {
        val child = node.getChild(i) ?: continue
        queue.add(child to (depth + 1))
      }
    }
    return org.json.JSONObject().put("nodes", arr).toString()
  }

  /* ───────────────────────── 按节点直接执行 ───────────────────────── */

  /**
   * 与 dumpNodes 完全相同的 BFS 遍历（同上限/同顺序），把第 index 个
   * 可交互节点收集出来。控件树没变时顺序是确定性的——agent 的
   * 「元素编号」在两步之间保持有效。
   */
  private fun enumerateInteractive(maxNodes: Int = 1500): List<AccessibilityNodeInfo> {
    val root = rootInActiveWindow ?: return emptyList()
    val out = ArrayList<AccessibilityNodeInfo>()
    val queue = ArrayDeque<Pair<AccessibilityNodeInfo, Int>>()
    queue.add(root to 0)
    var visited = 0
    while (queue.isNotEmpty() && visited < maxNodes) {
      val (node, depth) = queue.removeFirst()
      visited++
      if (depth > 40) continue
      val clickable = node.isClickable
      val editable = node.isEditable
      val scrollable = node.isScrollable
      if (clickable || editable || scrollable) {
        out.add(node)
      }
      for (i in 0 until node.childCount) {
        val child = node.getChild(i) ?: continue
        queue.add(child to (depth + 1))
      }
    }
    return out
  }

  /**
   * 按元素编号直接执行动作——**不走坐标**，语义级操作：
   *   click → ACTION_CLICK（比坐标点击可靠：不受遮挡/动画影响）
   *   settext → ACTION_SET_TEXT（中文原生支持）
   *   scrollforward/scrollbackward → ACTION_SCROLL_*
   *
   * 返回 Triple(是否成功, 中心x, 中心y)：失败时调用方回落到坐标点击
   * （用 dumpNodes 记录的中心）。
   */
  fun performNodeAction(
    index: Int,
    action: String,
    text: String?,
  ): Triple<Boolean, Int, Int> {
    val nodes = enumerateInteractive()
    val n = nodes.getOrNull(index)
      ?: return Triple(false, 0, 0)
    val r = Rect()
    n.getBoundsInScreen(r)
    val cx = r.exactCenterX().toInt()
    val cy = r.exactCenterY().toInt()
    val bundle = android.os.Bundle().apply {
      putCharSequence(
        AccessibilityNodeInfo.ACTION_ARGUMENT_SET_TEXT_CHARSEQUENCE,
        text ?: "",
      )
    }
    val ok = when (action) {
      "click" -> n.performAction(AccessibilityNodeInfo.ACTION_CLICK)
      "settext" -> n.performAction(AccessibilityNodeInfo.ACTION_SET_TEXT, bundle)
      "focus" -> n.performAction(AccessibilityNodeInfo.ACTION_FOCUS)
      "scrollforward" -> n.performAction(AccessibilityNodeInfo.ACTION_SCROLL_FORWARD)
      "scrollbackward" -> n.performAction(AccessibilityNodeInfo.ACTION_SCROLL_BACKWARD)
      "longclick" -> n.performAction(AccessibilityNodeInfo.ACTION_LONG_CLICK)
      else -> false
    }
    return Triple(ok, cx, cy)
  }
}
