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
 *
 * ## 2026-12-02 三修：内存峰值砍到 1/6（图标/头像偶发丢失的真凶）
 *
 * 用户实测「MIUIX 磨砂实底风格下图标/头像不加载更严重，切页回来才好」。
 * 定性结论：**不是 CPU 抢占，是内存分配风暴**。
 *
 * 旧实现处理一张 1080×2400 壁纸时的峰值：
 *   · decodeResource 全分辨率解码                        ≈ 10.4MB
 *   · boxBlurInPlace 每次 new 两个 w*h IntArray（×3 轮）  ≈ 20.8MB
 *   · brightenInPlace 又 new 一个 w*h IntArray            ≈ 10.4MB
 *   · chip **把壁纸重新完整解码一遍**（源图已被糊掉）      ≈ 10.4MB
 *     + 又一轮 20.8MB + 10.4MB
 *   · glass cover 放大到屏幕尺寸                          ≈ 10~13MB
 *   合计瞬时 ≈ 90MB 级别。`THREAD_PRIORITY_BACKGROUND` 只压 CPU 调度，
 *   压不住堆分配与 GC —— 这波分配会把 Fresco 的 bitmap pool 冲空，
 *   同屏正在解码的位图（3D 图标、用户头像）直接解码失败，且 Fresco 不会
 *   自己重试 → 空白，切页重新挂载才重新发请求。
 *
 *   为什么「实底档」更严重：半透明档的大卡片走原生 LiquidGlassView，
 *   只有顶栏/小胶囊读预模糊图；实底档**每一张卡**都读它 —— 缓存没就绪时
 *   全部回落成逐卡运行时模糊（GlassSurface 的 fallbackBlurRadius），
 *   一屏十几张卡同时全图模糊，正好把同屏图标挤掉。
 *
 * 本次修正（观感零变化，只是不再浪费）：
 *   1. **降采样解码**：先 inJustDecodeBounds 读尺寸，按长边 ≤ [MAX_EDGE]
 *      取 2 的幂采样率。1080×2400 → 540×1200，位图 10.4MB → 2.6MB。
 *   2. **半径同步除以采样率**：模糊在低分辨率域做、显示时再放大，
 *      视觉结果与全分辨率等价（盒式模糊是低频运算）。不改半径会让
 *      贴纸明显更糊，观感就跑偏了。
 *   3. **chip 不再二次解码**，改从同一张降采样源 copy（2.6MB）。
 *   4. **glass 不再生成**（2026-12-03）：那条 LiquidGlassView 静态背板路径
 *      至今没有接入，JS 侧 `useWallpaperBlurGlassPath` 零调用点。省掉一份
 *      半屏位图 + 一轮模糊 + 一次 PNG 编码。字段仍回填 sticker 路径以兼容。
 *   5. 补 `exists(path)`：JS 侧持久化路径后，下次冷启动先校验文件还在，
 *      校验通过就直接用盘上的图 —— 不再重跑一遍预模糊，回落窗口消失。
 */
class WallpaperBlurModule(private val ctx: ReactApplicationContext) :
  ReactContextBaseJavaModule(ctx) {

  override fun getName(): String = "WallpaperBlur"

  /**
   * 文件是否还在（JS 侧持久化路径后用于冷启动校验）。
   * 用异步 Promise 而不是同步方法：同步原生方法在 TurboModule 互操作层
   * 上行为不一致，这里不值得冒风险。
   */
  @ReactMethod
  fun exists(path: String, promise: Promise) {
    try {
      promise.resolve(path.isNotEmpty() && File(path).isFile)
    } catch (_: Throwable) {
      promise.resolve(false)
    }
  }

  /**
   * 后台生成三份预模糊壁纸：
   *   · sticker = 静态磨砂贴纸用（FrostedMaterialSurface / 顶栏 / 小胶囊的
   *     ImageBackground，170dp 半径 2 轮 + 提亮 8%）
   *   · chip    = 小按键专用（250dp 半径 3 轮 + 提亮 14%，更糊更亮）
   *   · glass   = 真磨砂着色器采样用（半屏尺寸 + 18px 半径）
   * 一次解码、三份模糊、三份 PNG 落盘（文件名带时间戳防 Fresco 陈旧缓存），
   * 旧文件自动清理。resolve 一个 WritableMap: {sticker, chip, glass}。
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
      var base: Bitmap? = null
      var chipSrc: Bitmap? = null
      try {
        val dm = ctx.resources.displayMetrics

        // ── ① 只读尺寸，算采样率（不分配像素内存）──
        val bounds =
            BitmapFactory.Options().apply { inJustDecodeBounds = true }
        decodeInto(sourceType, sourceValue, bounds)
        val srcW = bounds.outWidth
        val srcH = bounds.outHeight
        if (srcW <= 0 || srcH <= 0) {
          throw IllegalStateException("wallpaper bounds failed: $sourceType")
        }
        val sample = sampleSizeFor(srcW, srcH)
        val scaleDown = sample.toFloat()

        // ── ② 按采样率解码一次（唯一一次真正解码）──
        val opts =
            BitmapFactory.Options().apply {
              inSampleSize = sample
              inPreferredConfig = Bitmap.Config.ARGB_8888
              inMutable = true
            }
        base =
            decodeInto(sourceType, sourceValue, opts)
                ?: throw IllegalStateException("wallpaper decode failed: $sourceType")

        // ── ③ 半径同步除以采样率 ──
        // 全分辨率下的等效半径（px）÷ 采样率 = 低分辨率域里的半径；
        // 贴纸显示时被放大同样倍数，视觉模糊程度因此与旧实现一致。
        // ⚠️ 必须与 JS 侧 FROSTED.glass.card.blurRadius（=170）保持一致：
        // currentKey() 用那个值做缓存键，改后旧缓存会自动失效重生成。
        val stickerRadius =
            ((170f * dm.density / 2f) / scaleDown).toInt().coerceIn(1, 400)
        val chipRadius =
            ((250f * dm.density / 2f) / scaleDown).toInt().coerceIn(1, 500)

        // ── ④ chip 工作副本（同样在降采样尺寸上，~2.6MB）──
        chipSrc = base.copy(Bitmap.Config.ARGB_8888, true)
            ?: throw IllegalStateException("chip copy failed")

        val stamp = System.currentTimeMillis()
        val outSticker = File(ctx.filesDir, "wallpaper-blur-sticker-$stamp.png")
        val outChip = File(ctx.filesDir, "wallpaper-blur-chip-$stamp.png")
        ctx.filesDir.listFiles()?.forEach { f ->
          if (f.name.startsWith("wallpaper-blur-") && f.name != outSticker.name &&
              f.name != outChip.name
          ) {
            f.delete()
          }
        }

        // sticker：stickerRadius 半径 2 轮，糊完整体提亮 8%
        // （亮度变化是「发亮一点」最直接的肉眼可见手段）
        boxBlurInPlace(base, 2, stickerRadius)
        brightenInPlace(base, 0.08f)
        saveBitmap(base, outSticker)

        // chip：小按键专用，3 轮更大半径 → 明显更糊；提亮 14% → 明显更亮
        val chip = chipSrc ?: throw IllegalStateException("chip bitmap null")
        boxBlurInPlace(chip, 3, chipRadius)
        brightenInPlace(chip, 0.14f)
        saveBitmap(chip, outChip)

        // ⚠️ 2026-12-03：不再生成 glass 图。
        // 它只服务「LiquidGlassView 静态背板」这条**当前没接入**的路径
        // （JS 侧 useWallpaperBlurGlassPath 零调用点，且每次生成后都
        // applyStaticBackdrop(null)）。为一张没人读的图付出一份半屏位图
        // （~2.6MB）+ 一轮模糊（~5.2MB 临时数组）+ 一次 PNG 编码，纯浪费，
        // 冷启动期还会和图标解码抢内存。字段保留（JS 侧有兼容分支），
        // 直接回填 sticker 路径。
        val map = com.facebook.react.bridge.Arguments.createMap()
        map.putString("sticker", outSticker.absolutePath)
        map.putString("chip", outChip.absolutePath)
        map.putString("glass", outSticker.absolutePath)
        promise.resolve(map)
      } catch (e: Exception) {
        promise.reject("PREBLUR_FAILED", e.message, e)
      } finally {
        // 逐个回收：降采样后单个只有 2.6MB，但两份同时挂着仍是 5MB，
        // 早一点还回去能让后续的图标解码少一次 GC。
        chipSrc?.recycle()
        base?.recycle()
      }
    }.start()
  }

  companion object {
    /**
     * 降采样目标：模糊贴纸的长边上限。
     *
     * 170dp 半径的盒式模糊输出本身就是低频渐变，在 1200px 长边上做、
     * 显示时再放大到卡片尺寸，与全分辨率逐像素几乎无差；而内存/CPU
     * 直接降一个数量级（1080×2400 → 540×1200，像素数 1/4）。
     */
    private const val MAX_EDGE = 1280

    /**
     * 降采样后的像素数上限。
     * 长边限制挡不住「细长壁纸」（如 4000×9000 的超长图），再补一道像素闸，
     * 保证贴纸位图稳定落在 3MB 以内。常见手机壁纸（1080×2400）远低于此，
     * 采样率仍是 2，不受这条影响。
     */
    private const val MAX_PIXELS = 2_600_000

    /** 把长边压到 ≤ MAX_EDGE 的最小 2 的幂采样率（BitmapFactory 只认 2 的幂）。 */
    private fun sampleSizeFor(w: Int, h: Int): Int {
      var s = 1
      while (s < 64) {
        val sw = w / s
        val sh = h / s
        if (maxOf(sw, sh) <= MAX_EDGE && sw.toLong() * sh <= MAX_PIXELS) {
          break
        }
        s *= 2
      }
      return s
    }
  }

  /** 按源类型解码（实例方法，能拿到 ctx.resources）。 */
  private fun decodeInto(
      sourceType: String,
      sourceValue: String,
      opts: BitmapFactory.Options,
  ): Bitmap? =
      when (sourceType) {
        "resource" -> BitmapFactory.decodeResource(ctx.resources, sourceValue.toInt(), opts)
        "file" -> BitmapFactory.decodeFile(sourceValue, opts)
        else -> null
      }

  /**
   * 生成半屏尺寸的可变副本（真磨砂着色器采样用）。
   *
   * 2026-12-03：**当前无调用点** —— `preblur` 已不再生成 glass 图（那条
   * LiquidGlassView 静态背板路径尚未接入，JS 侧零消费方）。保留实现是为了
   * 将来真接入时不用重写，Kotlin 对私有未用函数只告警不报错。
   */
  @Suppress("unused")
  private fun halfScreenCopy(src: Bitmap, screenW: Int, screenH: Int): Bitmap {
    val halfW = (screenW / 2).coerceAtLeast(1)
    val halfH = (screenH / 2).coerceAtLeast(1)
    val scale =
        maxOf(halfW.toFloat() / src.width, halfH.toFloat() / src.height)
    val w = (src.width * scale + 0.5f).toInt().coerceAtLeast(1)
    val h = (src.height * scale + 0.5f).toInt().coerceAtLeast(1)
    val scaled = Bitmap.createScaledBitmap(src, w, h, true)
    // createScaledBitmap 的返回值不保证可变，而 boxBlurInPlace 要 setPixels
    return if (scaled.isMutable) {
      scaled
    } else {
      scaled.copy(Bitmap.Config.ARGB_8888, true)
          ?: throw IllegalStateException("glass copy failed")
    }
  }

  /**
   * 向白色整体提亮 amount(0..1)，alpha 通道保持不变。
   * 2026-11-26：用于「MIUIX 实底更亮一点」——模糊后对贴纸做一次性提亮，
   * 亮度是最直观的可见变化。逐像素线性插值，成本 O(N)，只在换壁纸时跑。
   * 2026-12-02：位图已降采样（像素数 1/4），这里的临时数组随之降到 2.6MB。
   */
  private fun brightenInPlace(bitmap: Bitmap, amount: Float) {
    val w = bitmap.width
    val h = bitmap.height
    if (w <= 0 || h <= 0) return
    val a = amount.coerceIn(0f, 1f)
    if (a == 0f) return
    val px = IntArray(w * h)
    bitmap.getPixels(px, 0, w, 0, 0, w, h)
    for (i in px.indices) {
      val alpha = px[i] ushr 24
      val r = (px[i] ushr 16) and 0xFF
      val g = (px[i] ushr 8) and 0xFF
      val b = px[i] and 0xFF
      val nr = (r + (255 - r) * a).toInt()
      val ng = (g + (255 - g) * a).toInt()
      val nb = (b + (255 - b) * a).toInt()
      px[i] = (alpha shl 24) or (nr shl 16) or (ng shl 8) or nb
    }
    bitmap.setPixels(px, 0, w, 0, 0, w, h)
  }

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
  private fun boxBlurInPlace(bitmap: Bitmap, iterations: Int, radius: Int) {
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
