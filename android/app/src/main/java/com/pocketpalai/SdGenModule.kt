package com.pocketpal

import com.facebook.react.bridge.Arguments
import com.facebook.react.bridge.Promise
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.ReactContextBaseJavaModule
import com.facebook.react.bridge.ReactMethod
import java.io.File
import java.util.concurrent.atomic.AtomicBoolean

/**
 * 端侧（手机本地）图像生成原生模块 —— 调用内置的 stable-diffusion.cpp 可执行文件。
 *
 * 二进制（libsdcli.so，OpenCL 构建）随 APK 打在 jniLibs/arm64-v8a 里，安装器解压到
 * nativeLibraryDir —— 这是 targetSdk 30+ 上唯一保证可 exec 的位置（App 可写目录
 * filesDir 会被 W^X 策略拦掉）。后端由 auto-fit 自动选：有 OpenCL GPU（Mali/Adreno）
 * 就走 GPU，没有自动回退 CPU。实测某骁龙8+机型（Mali-G710）：256×256/4 步 ≈ 73s；
 * 纯 CPU 256×256/4 步 ≈ 110s。512×512 会按像素数线性变慢。
 *
 * 进度：运行期把 sd-cli 的采样进度解析成事件 `SdGenProgress` 推给 JS（DeviceEventEmitter）。
 *   形如 { stage, step, total, sPerIt, etaSec, message }
 *   stage ∈ loading | encoding | sampling | decoding | done | cancelled
 * 取消：cancel() 会 kill 掉当前子进程，generate 的 Promise 以 code=CANCELLED reject。
 *
 * 模型：由 JS 传入（App 私有目录 sd-models/ 下的 GGUF，经下载或文件导入落到那里）。
 * 输出写到 <app filesDir>/sd_out.png，返回 data URI。
 */
class SdGenModule(reactContext: ReactApplicationContext) :
    ReactContextBaseJavaModule(reactContext) {

  override fun getName(): String = "SdGen"

  @Volatile private var currentProc: Process? = null
  private val cancelRequested = AtomicBoolean(false)
  // 防重入闸门：必须在 JS 线程同步判定，不能依赖 currentProc（它是子线程
  // 起进程后才赋值的，快速连点会在赋值前双双通过检查，起两个 sd-cli）。
  private val running = AtomicBoolean(false)

  /**
   * 定位 sd-cli 可执行文件。
   * 首选：APK jniLibs 解压出来的 libsdcli.so（nativeLibraryDir 有执行位）；
   * 兜底：老的手动放进 filesDir 的 sd-cli（Android 10+ 通常 exec 不了，仅为兼容保留）。
   * 都没有 → null。
   */
  private fun binFile(): File? =
      File(reactApplicationContext.applicationInfo.nativeLibraryDir, "libsdcli.so")
          .takeIf { it.exists() }
          ?: File(reactApplicationContext.filesDir, "sd-cli").takeIf { it.exists() }

  /** 是否就绪：sd-cli 可执行文件存在，且模型文件存在。 */
  @ReactMethod
  fun isReady(modelPath: String, promise: Promise) {
    try {
      val ok = binFile() != null && File(modelPath).exists()
      promise.resolve(ok)
    } catch (e: Exception) {
      promise.resolve(false)
    }
  }

  /** 取消当前正在跑的生成（若无则忽略）。 */
  @ReactMethod
  fun cancel() {
    cancelRequested.set(true)
    val p = currentProc ?: return
    try {
      p.destroy()
      // 兜底：1.5s 后仍未退出则强杀，避免用户卡在「取消」上
      Thread {
        try {
          Thread.sleep(1500)
          if (p.isAlive) {
            p.destroyForcibly()
          }
        } catch (_: Exception) {
        }
      }.start()
    } catch (_: Exception) {
    }
  }

  private fun emitProgress(map: com.facebook.react.bridge.WritableMap) {
    try {
      reactApplicationContext.emitDeviceEvent("SdGenProgress", map)
    } catch (_: Exception) {
    }
  }

  private fun emit(
      stage: String,
      message: String,
      step: Int = -1,
      total: Int = -1,
      sPerIt: Double = 0.0,
      etaSec: Int = -1,
  ) {
    val m = Arguments.createMap()
    m.putString("stage", stage)
    m.putString("message", message)
    if (step >= 0) m.putInt("step", step)
    if (total >= 0) m.putInt("total", total)
    if (sPerIt > 0.0) m.putDouble("sPerIt", sPerIt)
    if (etaSec >= 0) m.putInt("etaSec", etaSec)
    emitProgress(m)
  }

  /**
   * 生成一张图（阻塞，跑在后台线程）。
   * @param modelPath 模型绝对路径（App 私有目录下的 GGUF）
   * @param prompt    正向提示词
   * @param steps     采样步数（越少越快）
   * @param threads   线程数（建议 6~8；GPU 路径影响不大）
   * @param backend   后端：gpu（默认，auto-fit 自动挑 OpenCL GPU，无则回退 CPU）/ cpu（强制纯 CPU）
   * @param negative  负向提示词（空串 = 不传 -n）
   * @param cfgScale  CFG 引导系数（典型 5~9）
   * @param seed      种子；<0 = 每次随机（sd.cpp 语义：-1 = random）
   * @param sampler   采样器名（"auto" = 不传，用模型默认 euler_a；其余如 euler/dpm++2m/lcm）
   * @param initImagePath 图生图/局部重绘的原图路径（空串 = 纯文生图）；分辨率不一致时 sd.cpp 拉伸到 -W×-H
   * @param maskPath      局部重绘蒙版 PNG（白 = 重画区，黑 = 保留）；空串 = 整图 img2img
   * @param strength      重绘强度 0~1（仅 img2img/局部重绘生效）
   * 成功 resolve 输出图片 data URI；取消 reject(CANCELLED)；失败 reject（带日志尾部）。
   */
  @ReactMethod
  fun generate(
      modelPath: String,
      prompt: String,
      steps: Int,
      threads: Int,
      width: Int,
      height: Int,
      backend: String,
      negative: String,
      cfgScale: Double,
      seed: Int,
      sampler: String,
      initImagePath: String,
      maskPath: String,
      strength: Double,
      promise: Promise,
  ) {
    if (!running.compareAndSet(false, true)) {
      promise.reject("BUSY", "已有一次生成在跑")
      return
    }
    cancelRequested.set(false)
    Thread {
      try {
        val ctx = reactApplicationContext
        val bin = binFile()
        if (bin == null) {
          promise.reject(
              "NO_BIN",
              "sd-cli 未就位（APK 应内置 libsdcli.so，且 filesDir/sd-cli 也不存在）",
          )
          return@Thread
        }
        if (!File(modelPath).exists()) {
          promise.reject("NO_MODEL", "模型不存在：$modelPath")
          return@Thread
        }
        val out = File(ctx.filesDir, "sd_out.png")
        if (out.exists()) out.delete()

        emit("loading", "加载模型…")
        // sd-cli（OpenCL 构建）后端选择：
        //   默认（gpu）→ 不传 --backend，让 auto-fit 自动挑（有 OpenCL GPU 走 GPU，
        //     没有自动回退 CPU）。⚠️ 不要传 -vulkan：这是 OpenCL 构建的二进制，
        //     -vulkan 是未知参数，直接报错。
        //   cpu → 显式全 CPU，作为 GPU 兼容性问题时的逃生门。
        val cmd = mutableListOf(
            bin.absolutePath,
            "-m", modelPath,
            "-p", prompt,
            "-o", out.absolutePath,
            "-W", width.toString(),
            "-H", height.toString(),
            "--steps", steps.toString(),
            "-t", threads.toString(),
        )
        if (backend.equals("cpu", ignoreCase = true)) {
          cmd.add("--backend")
          cmd.add("diffusion=CPU,te=CPU,vae=CPU")
        }
        // 注：曾尝试 GPU 模式下强制 vae/te 走 CPU（--vae-on-cpu/--clip-on-cpu）
        // 来解决「出图发糊」——实测同参数下 VAE-CPU 与 VAE-GPU 的拉普拉斯方差
        // 完全一致（155 vs 156），GPU VAE 解码精度没有问题，该方案已撤。
        // 调试留痕：完整命令打进 logcat（出问题时可 adb logcat -s SdGen 回溯）
        android.util.Log.i("SdGen", "sd-cli cmd: ${cmd.joinToString(" ")}")
        // 精细参数：负向提示词 / CFG / 种子 / 采样器
        if (negative.isNotEmpty()) {
          cmd.add("-n")
          cmd.add(negative)
        }
        cmd.add("--cfg-scale")
        cmd.add(cfgScale.toString())
        if (seed >= 0) {
          cmd.add("-s")
          cmd.add(seed.toString())
        } else {
          cmd.add("-s")
          cmd.add("-1")  // sd.cpp 语义：seed < 0 = 每次随机
        }
        if (!sampler.equals("auto", ignoreCase = true)) {
          cmd.add("--sampling-method")
          cmd.add(sampler)
        }
        // 图生图 / 局部重绘：-i 原图 + --strength；--mask 蒙版（白=重画区）
        if (initImagePath.isNotEmpty()) {
          cmd.add("-i")
          cmd.add(initImagePath)
          cmd.add("--strength")
          cmd.add(strength.toString())
        }
        if (maskPath.isNotEmpty()) {
          cmd.add("--mask")
          cmd.add(maskPath)
        }
        val pb = ProcessBuilder(cmd)
        pb.redirectErrorStream(true)
        pb.directory(ctx.filesDir)
        // 子进程的动态库解析：libomp.so 随 jniLibs 在 nativeLibraryDir，
        // libOpenCL.so 在设备 /vendor/lib64。filesDir 兜底给老式手动装法。
        pb.environment()["LD_LIBRARY_PATH"] =
            listOf(
                reactApplicationContext.applicationInfo.nativeLibraryDir,
                ctx.filesDir.absolutePath,
                "/vendor/lib64",
                "/system/lib64",
            ).joinToString(":")
        val proc = pb.start()
        currentProc = proc

        val sb = StringBuilder()
        val sampleRe = Regex("""\|\s*(\d+)/(\d+)\s*-\s*([\d.]+)s/it""")
        val etaRe = Regex("""ETA\s+(\d+):(\d+)""")
        var lastEmitAt = 0L
        var stage = "loading"

        // ⚠️ sd-cli 的采样进度条用 \r 在同一行内反复刷新（整段采样只有一个
        // \n），forEachLine 只按 \n 分行会让进度在采样结束时一次性到达。
        // 这里把每行再按 \r 拆开，逐段解析，进度条才能流式推进。
        proc.inputStream.bufferedReader().forEachLine { raw ->
          for (line in raw.split('\r')) {
            if (sb.length < 8000) sb.append(line).append('\n')
            // 阶段切换
            val newStage = when {
              line.contains("loading model") -> "loading"
              line.contains("get_learned_condition") -> "encoding"
              line.contains("generating image") -> "sampling"
              line.contains("decoding") -> "decoding"
              else -> null
            }
            if (newStage != null && newStage != stage) {
              stage = newStage
              val msg = when (stage) {
                "encoding" -> "编码提示词…"
                "sampling" -> "采样中…"
                "decoding" -> "解码图像…"
                else -> "加载模型…"
              }
              emit(stage, msg)
            }
            // 采样进度
            val mm = sampleRe.find(line)
            if (mm != null) {
              val step = mm.groupValues[1].toIntOrNull() ?: -1
              val total = mm.groupValues[2].toIntOrNull() ?: -1
              val sPerIt = mm.groupValues[3].toDoubleOrNull() ?: 0.0
              var etaSec = -1
              val em = etaRe.find(line)
              if (em != null) {
                val mn = em.groupValues[1].toIntOrNull() ?: 0
                val ss = em.groupValues[2].toIntOrNull() ?: 0
                etaSec = mn * 60 + ss
              }
              val now = System.currentTimeMillis()
              if (now - lastEmitAt > 180 || (total > 0 && step >= total)) {
                lastEmitAt = now
                val msg = if (total > 0) "采样 $step/$total" else "采样中…"
                emit("sampling", msg, step, total, sPerIt, etaSec)
              }
            }
          }
        }

        val code = proc.waitFor()

        // 成功优先于取消：用户在出图完成的同一瞬间点了取消，好图不该丢。
        if (code == 0 && out.exists() && out.length() > 0) {
          val b64 = android.util.Base64.encodeToString(out.readBytes(), android.util.Base64.NO_WRAP)
          emit("done", "完成", steps, steps)
          promise.resolve("data:image/png;base64,$b64")
        } else if (cancelRequested.get()) {
          emit("cancelled", "已取消")
          promise.reject("CANCELLED", "已取消")
        } else {
          val tail = sb.toString().takeLast(1800)
          emit("done", "失败")
          promise.reject("SD_FAIL", "sd-cli 退出码 $code\n$tail")
        }
      } catch (e: Exception) {
        if (cancelRequested.get()) {
          promise.reject("CANCELLED", "已取消")
        } else {
          promise.reject("SD_ERR", e.message ?: "未知错误", e)
        }
      } finally {
        currentProc = null
        running.set(false)
      }
    }.start()
  }

  /**
   * 来源图预处理（图生图 / 局部重绘用）：按 EXIF 摆正 → 中心裁剪到目标宽高比 →
   * 缩放到 targetW×targetH → 写 PNG。
   * 为什么必须预处理：sd-cli 会把 init 图直接拉伸到 -W×-H，非等比照片会被压扁；
   * 这里按 A1111 的 crop-and-resize 惯例先裁好，出图才不失真。
   * @param srcPath  原始来源图路径
   * @param outPath  处理结果 PNG 绝对路径（覆盖旧文件）
   * @param targetW/H  出图尺寸（与 -W/-H 一致）
   */
  @ReactMethod
  fun prepareInitImage(srcPath: String, outPath: String, targetW: Int, targetH: Int, promise: Promise) {
    Thread {
      var bmp: android.graphics.Bitmap? = null
      try {
        // 1) 解码 + 按 EXIF 摆正（相机照片常带旋转标记）
        //    ⚠️ 必须先读边界再按需采样：动辄 4000万~1亿像素的手机原图直接
        //    decodeFile 就是 ARGB_8888 全量展开（1 亿像素 ≈ 400MB），
        //    低端机当场 OOM 被系统杀掉（2026-11-11 审计 P2）。出图只需要
        //    targetW×targetH，用不着原图精度。
        val bounds = android.graphics.BitmapFactory.Options().apply {
          inJustDecodeBounds = true
        }
        android.graphics.BitmapFactory.decodeFile(srcPath, bounds)
        val srcW = bounds.outWidth
        val srcH = bounds.outHeight
        if (srcW <= 0 || srcH <= 0) {
          throw IllegalArgumentException("无法解码图片：$srcPath")
        }
        // 目标最长边 = 出图尺寸的 2 倍（留裁切余量），并硬顶 4096，
        // 既够清晰又保证内存可控。
        val longestTarget =
            minOf(
                maxOf(srcW, srcH),
                maxOf(maxOf(targetW, targetH).coerceAtLeast(512) * 2, 1200)
                    .coerceAtMost(4096),
            )
        var sample = 1
        while (maxOf(srcW, srcH) / (sample * 2) >= longestTarget) {
          sample *= 2
        }
        val decodeOpts = android.graphics.BitmapFactory.Options().apply {
          inSampleSize = sample
          // 显式声明格式，避免不同 ROM 默认格式差异导致的额外内存
          inPreferredConfig = android.graphics.Bitmap.Config.ARGB_8888
        }
        bmp = android.graphics.BitmapFactory.decodeFile(srcPath, decodeOpts)
            ?: throw IllegalArgumentException("无法解码图片：$srcPath")
        val orientation = androidx.exifinterface.media.ExifInterface(srcPath)
            .getAttributeInt(
                androidx.exifinterface.media.ExifInterface.TAG_ORIENTATION, 1)
        val rotated = when (orientation) {
          3 -> rotateBmp(bmp, 180f)
          6 -> rotateBmp(bmp, 90f)
          8 -> rotateBmp(bmp, 270f)
          else -> bmp
        }
        if (rotated !== bmp) bmp.recycle()
        bmp = rotated

        // 2) 中心裁剪到目标宽高比（不拉伸变形），再缩放到 targetW×targetH。
        //    sd-cli 会把 init 图直接拉伸到 -W×-H，这里预先裁好，出图才不失真。
        val dstAspect = targetW.toFloat() / targetH.toFloat()
        val srcAspect = bmp.width.toFloat() / bmp.height.toFloat()
        val sx: Int
        val sy: Int
        val sw: Int
        val sh: Int
        if (srcAspect > dstAspect) {
          // 来源更宽 → 裁左右
          sw = (bmp.height * dstAspect).toInt().coerceAtMost(bmp.width)
          sh = bmp.height
          sx = (bmp.width - sw) / 2
          sy = 0
        } else {
          // 来源更高 → 裁上下
          sw = bmp.width
          sh = (bmp.width / dstAspect).toInt().coerceAtMost(bmp.height)
          sx = 0
          sy = (bmp.height - sh) / 2
        }
        val cropped = android.graphics.Bitmap.createBitmap(bmp, sx, sy, sw, sh)
        val out = android.graphics.Bitmap.createScaledBitmap(
            cropped, targetW, targetH, true)
        if (out !== cropped) cropped.recycle()

        // 3) 写 PNG（覆盖旧文件）
        val dst = File(outPath)
        dst.parentFile?.mkdirs()
        if (dst.exists()) dst.delete()
        java.io.FileOutputStream(dst).use { fos ->
          out.compress(android.graphics.Bitmap.CompressFormat.PNG, 100, fos)
        }
        out.recycle()
        promise.resolve(outPath)
      } catch (e: Exception) {
        promise.reject("PREP_ERR", e.message ?: "预处理来源图失败", e)
      } finally {
        bmp?.recycle()
      }
    }.start()
  }

  private fun rotateBmp(bmp: android.graphics.Bitmap, deg: Float): android.graphics.Bitmap {
    val m = android.graphics.Matrix()
    m.postRotate(deg)
    return android.graphics.Bitmap.createBitmap(bmp, 0, 0, bmp.width, bmp.height, m, true)
  }

  /**
   * 把蒙版笔画数据画成 PNG（局部重绘用）。
   * 白 = 重画区、黑 = 保留区（sd.cpp --mask 语义：mask=1 的区域被重绘）。
   * @param width/height  生成尺寸（蒙版要和 -W/-H 一致）
   * @param strokesJson   笔画数组：[{"size":40,"points":[{"x":12,"y":30},...]}]，
   *                      坐标为「生成尺寸」像素空间（JS 侧负责从显示坐标换算）
   * @param outPath       输出 PNG 绝对路径（App 私有目录）
   */
  @ReactMethod
  fun makeMask(width: Int, height: Int, strokesJson: String, outPath: String, promise: Promise) {
    Thread {
      var bmp: android.graphics.Bitmap? = null
      try {
        // 尺寸钳制:width/height 来自 JS 无上界时,createBitmap 抛的
        // OutOfMemoryError 是 Error,不会被 catch(Exception) 捕获 → 崩溃
        // (2026-11-11 审计 P2)。钳到常规出图尺寸上限。
        val w = width.coerceIn(16, 4096)
        val h = height.coerceIn(16, 4096)
        val arr = org.json.JSONArray(strokesJson)
        val scaleW = w.toFloat() / width.coerceAtLeast(1).toFloat()
        val scaleH = h.toFloat() / height.coerceAtLeast(1).toFloat()
        val bmp2 = android.graphics.Bitmap.createBitmap(
            w, h, android.graphics.Bitmap.Config.ARGB_8888)
        bmp = bmp2
        val canvas = android.graphics.Canvas(bmp2)
        canvas.drawColor(android.graphics.Color.BLACK)
        val paint = android.graphics.Paint().apply {
          color = android.graphics.Color.WHITE
          style = android.graphics.Paint.Style.STROKE
          strokeCap = android.graphics.Paint.Cap.ROUND
          strokeJoin = android.graphics.Paint.Join.ROUND
          isAntiAlias = true
        }
        for (i in 0 until arr.length()) {
          val st = arr.getJSONObject(i)
          val pts = st.getJSONArray("points")
          paint.strokeWidth = st.optDouble("size", 40.0).toFloat() * scaleW
          val path = android.graphics.Path()
          var firstX = 0f
          var firstY = 0f
          for (j in 0 until pts.length()) {
            val pt = pts.getJSONObject(j)
            val x = pt.getDouble("x").toFloat() * scaleW
            val y = pt.getDouble("y").toFloat() * scaleH
            if (j == 0) {
              path.moveTo(x, y)
              firstX = x
              firstY = y
            } else {
              path.lineTo(x, y)
            }
          }
          if (pts.length() == 1) {
            // 单点 = 圆点（笔刷直径）
            canvas.drawCircle(firstX, firstY, paint.strokeWidth / 2f, paint)
          } else {
            canvas.drawPath(path, paint)
          }
        }
        val out = File(outPath)
        out.parentFile?.mkdirs()
        // FileOutputStream 用 use{} 自动关闭(此前泄漏 fd)
        java.io.FileOutputStream(out).use { fos ->
          bmp2.compress(android.graphics.Bitmap.CompressFormat.PNG, 100, fos)
        }
        promise.resolve(outPath)
      } catch (e: Exception) {
        promise.reject("MASK_ERR", e.message ?: "生成蒙版失败", e)
      } finally {
        // 异常路径也回收 bitmap(此前只在成功路径 recycle)
        bmp?.recycle()
      }
    }.start()
  }

  // ── MNN 引擎（Local Dream 同款架构：MNN CPU/OpenCL 管线，独立于 sd-cli）──
  //
  // 模型目录（files/sd-mnn-models/sd15-opencl/）需包含官方 taobao-mnn 包的文件：
  //   text_encoder.mnn(+.weight) unet.mnn(+.weight) vae_decoder.mnn(+.weight)
  //   tokenizer.mtok vocab.json merges.txt alphas.txt
  // tokenizer.mtok 由 App assets（mnn/tokenizer.mtok）在首次使用时拷入。
  // 输出固定 512×512 JPG（MNN SD1.5 管线内置尺寸）；diffusion 在 GPU(CPU) 上
  // 的计算后端由 useGpu 决定（3=OpenCL / 0=CPU）。

  private fun mnnModelFiles() =
      listOf("text_encoder.mnn", "text_encoder.mnn.weight", "unet.mnn", "unet.mnn.weight",
          "vae_decoder.mnn", "vae_decoder.mnn.weight", "vocab.json",
          "merges.txt", "alphas.txt")

  private fun mnnRequiredFiles() = mnnModelFiles() + "tokenizer.mtok"

  private fun copyMnnTokenizerAsset(modelDir: File) {
    val dst = File(modelDir, "tokenizer.mtok")
    if (dst.exists() && dst.length() > 0) {
      return
    }
    reactApplicationContext.assets.open("mnn/tokenizer.mtok").use { input ->
      java.io.FileOutputStream(dst).use { output -> input.copyTo(output) }
    }
  }

  /** MNN 引擎是否就绪：JNI 已加载 + 模型文件齐全（tokenizer 首次生成时复制）。 */
  @ReactMethod
  fun isMnnReady(modelDir: String, promise: Promise) {
    try {
      val dir = File(modelDir)
      val ok = SdMnnJni.available && dir.isDirectory &&
          mnnModelFiles().all { File(dir, it).exists() }
      promise.resolve(ok)
    } catch (e: Exception) {
      promise.resolve(false)
    }
  }

  /**
   * MNN 引擎生成一张图（512×512 JPG，阻塞，后台线程）。
   * @param modelDir 模型目录（含官方 MNN 包的全套文件）
   * @param prompt   正向提示词（MNN 管线不支持负向提示词与 CFG 调节）
   * @param steps    采样步数（官方管线建议 10）
   * @param seed     种子；<0 = 随机
   * @param useGpu   true = OpenCL 后端（快），false = CPU
   * 成功 resolve 图片 data URI；取消 reject(CANCELLED)；失败 reject（带日志尾部）。
   */
  @ReactMethod
  fun generateMnn(
      modelDir: String,
      prompt: String,
      steps: Int,
      seed: Int,
      useGpu: Boolean,
      promise: Promise,
  ) {
    if (!running.compareAndSet(false, true)) {
      promise.reject("BUSY", "已有一次生成在跑")
      return
    }
    cancelRequested.set(false)
    Thread {
      try {
        val ctx = reactApplicationContext
        if (!SdMnnJni.available) {
          promise.reject("NO_JNI", "进程内 MNN 引擎未就位（APK 应内置 libsdmnnjni.so）")
          return@Thread
        }
        val dir = File(modelDir)
        copyMnnTokenizerAsset(dir)
        val missing = mnnRequiredFiles().filter { !File(dir, it).exists() }
        if (missing.isNotEmpty()) {
          promise.reject("NO_MODEL", "MNN 模型目录缺文件：${missing.joinToString()}")
          return@Thread
        }
        val out = File(ctx.filesDir, "sd_out.jpg")
        if (out.exists()) out.delete()

        // OpenCL 前置探测：失败直接报错，不静默回退 CPU——MNN 的 CPU 后端
        // 没有 GroupNorm 实现（上游未实现），SD1.5 的 unet 在 CPU 上必然
        // 失败，回退只是白等一轮（真机实证）。
        //
        // ⚠️ probe 必须在主线程跑：shim（libOpenCL.so）首次加载要初始化
        // framework 私有库（libutils），在普通 JNI 工作线程上首触会与主线程
        // 死锁（真机实证：非确定性 futex 挂起）。改为主线程同步完成首次
        // dlopen + 平台枚举，一次性成本，之后 generate 在工作线程安全。
        val probeRef = java.util.concurrent.atomic.AtomicReference<String?>(null)
        val probeLatch = java.util.concurrent.CountDownLatch(1)
        android.os.Handler(android.os.Looper.getMainLooper()).post {
            try {
                probeRef.set(SdMnnJni.probeOpenCL())
            } catch (t: Throwable) {
                probeRef.set("probe EX: $t")
            } finally {
                probeLatch.countDown()
            }
        }
        probeLatch.await(90, java.util.concurrent.TimeUnit.SECONDS)
        val probe = probeRef.get() ?: "probe 超时（主线程 90 秒未完成枚举）"
        android.util.Log.i("SdGen", "mnn opencl probe: $probe")
        if (useGpu && !probe.startsWith("OK")) {
          emit("done", "失败")
          promise.reject(
              "SD_FAIL",
              "MNN GPU 不可用：$probe\n（OpenCL 初始化失败；此引擎没有可用的 CPU 回退）",
          )
          return@Thread
        }

        emit("loading", "加载模型…")
        val sink = object : SdMnnJni.ProgressSink {
          override fun onProgress(pct: Int) {
            android.util.Log.d("SdGen", "mnn: Progress: $pct%")
            emit("sampling", "生成中 $pct%", pct, 100)
          }
        }
        val code = SdMnnJni.generate(
            dir.absolutePath,
            out.absolutePath,
            prompt,
            steps,
            seed,
            useGpu,
            sink,
        )
        if (cancelRequested.get()) {
          emit("cancelled", "已取消")
          promise.reject("CANCELLED", "已取消")
        } else if (code == 0 && out.exists() && out.length() > 0) {
          val b64 = android.util.Base64.encodeToString(out.readBytes(), android.util.Base64.NO_WRAP)
          emit("done", "完成", 100, 100)
          promise.resolve("data:image/jpeg;base64,$b64")
        } else {
          emit("done", "失败")
          promise.reject(
              "SD_FAIL",
              "MNN 进程内推理失败（code=$code，详见 logcat -s SdMnn）",
          )
        }
      } catch (e: Exception) {
        if (cancelRequested.get()) {
          promise.reject("CANCELLED", "已取消")
        } else {
          promise.reject("SD_ERR", e.message ?: "未知错误", e)
        }
      } finally {
        running.set(false)
      }
    }.start()
  }

  // RN 原生事件模块在 NativeEventEmitter 下需要这两个空实现；用 DeviceEventEmitter 时也保留以兼容。
  @ReactMethod fun addListener(eventName: String) {}
  @ReactMethod fun removeListeners(count: Int) {}
}
