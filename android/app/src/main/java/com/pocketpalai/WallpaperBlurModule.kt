package com.pocketpal

import android.graphics.Bitmap
import android.graphics.BitmapFactory
import com.facebook.react.bridge.Promise
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.ReactContextBaseJavaModule
import com.facebook.react.bridge.ReactMethod
import java.io.File
import java.io.FileOutputStream

/**
 * 壁纸预模糊缓存（2026-11-15 MIUIX 磨砂挂载卡顿根治）。
 *
 * 背景：MIUIX 磨砂卡片 = ImageBackground(壁纸, blurRadius:40dp)，走 Fresco
 * 的逐卡 CPU 模糊，缓存键逐实例不共享 —— N 张卡 = N 次全图解码+模糊 +
 * N 份全尺寸位图（低内存机被逐出后重算），页面打开/退出因此卡顿。
 *
 * 本模块在换壁纸/冷启动后**后台**把当前壁纸按完全相同的参数
 * （2 轮迭代盒式模糊，radius = blurRadius.dpToPx/2，与 RN 的
 * IterativeBoxBlurPostProcessor 一致）预模糊一次，落盘 PNG；
 * 所有磨砂卡片共享这一张图（blurRadius=0），挂载期 CPU 模糊归零。
 *
 * 调用方（src/services/wallpaperBlur.ts）负责：源标识、参数换算、
 * 就绪通知与回落（模块缺失/失败时卡片走原路径，行为同修复前）。
 */
class WallpaperBlurModule(private val ctx: ReactApplicationContext) :
  ReactContextBaseJavaModule(ctx) {

  override fun getName(): String = "WallpaperBlur"

  /**
   * 后台生成两份预模糊壁纸（2026-11-18 磨砂 GPU 减负）：
   *   · sticker = 静态磨砂贴纸用（FrostedMaterialSurface 的 ImageBackground，
   *     blurRadius 40dp → 60px@3x，2 轮迭代——与旧运行时路径观感一致）
   *   · glass = 真磨砂（LiquidGlassView regular）着色器采样用
   *     （blurRadius 18px 屏幕像素，1/2 屏幕分辨率，上采样后柔度等价）
   * 一次解码、两次模糊、两份 PNG 落盘（文件名带时间戳防 Fresco 陈旧缓存），
   * 旧文件自动清理。resolve 一个 WritableMap: {sticker, glass}。
   *
   * 解码后先 cover 缩放到屏幕尺寸：让卡片按窗口偏移 1:1 采样
   * （真磨砂的静态背板模式按屏幕坐标取子矩形）。
   */
  @ReactMethod
  fun preblur(
    sourceType: String,
    sourceValue: String,
    promise: Promise,
  ) {
    Thread {
      // 2026-11-18：降到后台优先级——预模糊是纯预热，绝不能和冷启动期的
      // UI/渲染/图标解码抢大核（用户实测：预处理恰好多占用时，更多/我的页
      // 的图标解码被饿出可见空白）。
      try {
        android.os.Process.setThreadPriority(
            android.os.Process.THREAD_PRIORITY_BACKGROUND)
      } catch (_: Exception) {
      }
      var bitmap: Bitmap? = null
      var glassSrc: Bitmap? = null
      try {
        bitmap =
            when (sourceType) {
              "resource" ->
                  BitmapFactory.decodeResource(
                      ctx.resources,
                      sourceValue.toInt(),
                  )
              "file" -> BitmapFactory.decodeFile(sourceValue)
              else -> null
            } ?: throw IllegalStateException("wallpaper decode failed: $sourceType")

        // sticker 文件保持**原始分辨率**模糊（卡片的 ImageBackground cover
        // 缩放与旧运行时路径一致，观感逐像素对齐）；glass 文件 cover 缩放到
        // 屏幕尺寸（真磨砂按窗口偏移 1:1 采样，见 LiquidGlassView 静态背板）。
        val dm = ctx.resources.displayMetrics
        val screenW = dm.widthPixels.coerceAtLeast(1)
        val screenH = dm.heightPixels.coerceAtLeast(1)
        val scale =
            maxOf(
                screenW.toFloat() / bitmap.width,
                screenH.toFloat() / bitmap.height,
            )
        glassSrc =
            Bitmap.createScaledBitmap(
                bitmap,
                (bitmap.width * scale + 0.5f).toInt().coerceAtLeast(1),
                (bitmap.height * scale + 0.5f).toInt().coerceAtLeast(1),
                true,
            )

        // 2026-11-21：40dp → 50dp，应「模糊程度加一点」。
        // 2026-11-24：50dp → 65dp，应「静态模糊再加深」（实底档专属观感）。
        // ⚠️ 必须与 JS 侧 FROSTED.glass.card.blurRadius（=65）保持一致：
        // currentKey() 用那个值做缓存键，改这里后旧缓存会自动失效重生成。
        val stickerRadius =
            (65f * dm.density / 2f).toInt().coerceIn(1, 200) // 65dp → px/2（与 RN blurRadius 换算一致）
        val glassRadius = 18.coerceIn(1, 200) // LiquidGlassView regular 的屏幕像素半径

        val stamp = System.currentTimeMillis()
        val outSticker = File(ctx.filesDir, "wallpaper-blur-sticker-$stamp.png")
        val outGlass = File(ctx.filesDir, "wallpaper-blur-glass-$stamp.png")
        ctx.filesDir.listFiles()?.forEach { f ->
          if (f.name.startsWith("wallpaper-blur-") && f.name != outSticker.name &&
              f.name != outGlass.name
          ) {
            f.delete()
          }
        }

        // sticker：原始分辨率、stickerRadius 半径 2 轮（观感 = 旧运行时模糊路径）
        boxBlurInPlace(bitmap, 2, stickerRadius)
        saveBitmap(bitmap, outSticker)
        // glass：屏幕尺寸 18px 半径 2 轮（真磨砂着色器采样用）
        val g = glassSrc ?: throw IllegalStateException("glass bitmap null")
        boxBlurInPlace(g, 2, glassRadius)
        saveBitmap(g, outGlass)

        val map = com.facebook.react.bridge.Arguments.createMap()
        map.putString("sticker", outSticker.absolutePath)
        map.putString("glass", outGlass.absolutePath)
        promise.resolve(map)
      } catch (e: Exception) {
        promise.reject("PREBLUR_FAILED", e.message, e)
      } finally {
        glassSrc?.recycle()
        bitmap?.recycle()
      }
    }.start()
  }

  companion object {
    /** 把模糊结果写成 PNG（独立方法：boxBlurInPlace 只负责像素运算）。 */
    private fun saveBitmap(bitmap: Bitmap, out: File) {
      FileOutputStream(out).use { stream ->
        bitmap.compress(Bitmap.CompressFormat.PNG, 100, stream)
        stream.flush()
      }
    }

    /**
     * 迭代盒式模糊（每轮 = 水平一遍 + 垂直一遍），滑动窗口 O(N)。
     * 边缘用钳位采样（与常见盒式模糊一致），每通道除以固定窗口数。
     */
    fun boxBlurInPlace(bitmap: Bitmap, iterations: Int, radius: Int) {
      val w = bitmap.width
      val h = bitmap.height
      if (w <= 0 || h <= 0) return
      val pixels = IntArray(w * h)
      bitmap.getPixels(pixels, 0, w, 0, 0, w, h)
      val tmp = IntArray(w * h)
      var cur = pixels
      var buf = tmp
      repeat(iterations) {
        horizontalPass(cur, buf, w, h, radius)
        verticalPass(buf, cur, w, h, radius)
      }
      bitmap.setPixels(cur, 0, w, 0, 0, w, h)
    }

    private fun horizontalPass(src: IntArray, dst: IntArray, w: Int, h: Int, r: Int) {
      val window = 2 * r + 1
      for (y in 0 until h) {
        val row = y * w
        var sumA = 0L; var sumR = 0L; var sumG = 0L; var sumB = 0L
        for (k in -r..r) {
          val p = src[row + k.coerceIn(0, w - 1)]
          sumA += (p ushr 24) and 0xFF
          sumR += (p ushr 16) and 0xFF
          sumG += (p ushr 8) and 0xFF
          sumB += p and 0xFF
        }
        for (x in 0 until w) {
          dst[row + x] =
              (((sumA / window) shl 24) or
              ((sumR / window) shl 16) or
              ((sumG / window) shl 8) or
              (sumB / window))
                  .toInt()
          val outP = src[row + (x - r).coerceIn(0, w - 1)]
          val inP = src[row + (x + r + 1).coerceIn(0, w - 1)]
          sumA += ((inP ushr 24) and 0xFF) - ((outP ushr 24) and 0xFF)
          sumR += ((inP ushr 16) and 0xFF) - ((outP ushr 16) and 0xFF)
          sumG += ((inP ushr 8) and 0xFF) - ((outP ushr 8) and 0xFF)
          sumB += (inP and 0xFF) - (outP and 0xFF)
        }
      }
    }

    private fun verticalPass(src: IntArray, dst: IntArray, w: Int, h: Int, r: Int) {
      val window = 2 * r + 1
      for (x in 0 until w) {
        var sumA = 0L; var sumR = 0L; var sumG = 0L; var sumB = 0L
        for (k in -r..r) {
          val p = src[k.coerceIn(0, h - 1) * w + x]
          sumA += (p ushr 24) and 0xFF
          sumR += (p ushr 16) and 0xFF
          sumG += (p ushr 8) and 0xFF
          sumB += p and 0xFF
        }
        for (y in 0 until h) {
          dst[y * w + x] =
              (((sumA / window) shl 24) or
              ((sumR / window) shl 16) or
              ((sumG / window) shl 8) or
              (sumB / window))
                  .toInt()
          val outP = src[(y - r).coerceIn(0, h - 1) * w + x]
          val inP = src[(y + r + 1).coerceIn(0, h - 1) * w + x]
          sumA += ((inP ushr 24) and 0xFF) - ((outP ushr 24) and 0xFF)
          sumR += ((inP ushr 16) and 0xFF) - ((outP ushr 16) and 0xFF)
          sumG += ((inP ushr 8) and 0xFF) - ((outP ushr 8) and 0xFF)
          sumB += (inP and 0xFF) - (outP and 0xFF)
        }
      }
    }
  }
}
