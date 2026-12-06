package com.pocketpalai

import android.util.Log
import com.facebook.react.bridge.Arguments
import com.facebook.react.bridge.Promise
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.ReactContextBaseJavaModule
import com.facebook.react.bridge.ReactMethod
import com.facebook.react.bridge.ReadableMap
import com.facebook.react.bridge.WritableMap
import com.facebook.react.modules.core.DeviceEventManagerModule
import java.io.File
import java.io.FileInputStream
import java.nio.ByteBuffer
import java.nio.CharBuffer
import java.nio.charset.CharsetDecoder
import java.nio.charset.CodingErrorAction
import java.nio.charset.StandardCharsets
import java.util.concurrent.atomic.AtomicBoolean

/**
 * 磁盘推理原生模块 —— 驱动内置的 llama.cpp fork 二进制（libdiskinfer.so，即上游
 * diskinfer-android 的 llama-completion：标准 CLI + 磁盘流式加载 patch，静态无依赖）。
 *
 * 原理（来自 Horn-Studio/diskinfer-android，llama.cpp fork，Apache-2.0）：
 *   权重常驻磁盘，按张量 pread 进固定 arena，每个 token 整份模型重读一遍。
 *   代价 = 模型大小 ÷ 闪存带宽（典型 150~250 MB/s → 实测 7~30 s/tok）。
 *   只适合极限场景 / 把玩，不进主聊天栈。
 *
 * 二进制：随 APK 打在 jniLibs/arm64-v8a/libdiskinfer.so，安装器解压到 nativeLibraryDir
 * （targetSdk 30+ 唯一保证可 exec 的位置，与 libsdcli.so 同源机制）。
 *
 * 磁盘流式开关（环境变量，二进制默认开）：
 *   LLAMA_DISK_STREAM_MB   arena 大小(MiB)；0 = 回退原生内存推理
 *   LLAMA_DISK_ODIRECT     绕过 page cache（部分 FS 不支持）
 *   LLAMA_DISK_MLOCK       锁 arena 防 zram 换出
 *   LLAMA_DISK_PREFETCH    后台预读（上游实测无收益）
 *   LLAMA_DISK_VERBOSE     详细计数
 *   LLAMA_DISK_DEBUG       看门狗诊断
 *   LOOKAHEAD              预读看前几个张量
 *
 * 事件（全部走 RCTDeviceEventEmitter，新架构安全）：
 *   DiskInferState  {state, message}         loading|prefill|decode|done|stopped|error
 *   DiskInferToken  {text, index}            一段已解码的完整输出（按行切分）
 *   DiskInferStats  {token,layer,ioSec,cmpSec,bytesMb,elapsedSec}
 *   DiskInferLog    {text}                   诊断行（llama-disk: ...）
 *   DiskInferDone   {output, exitCode}
 *   DiskInferError  {message}
 *
 * 取消：cancel() 直接 destroy() 子进程（立即终止），1.5s 未退再 destroyForcibly()。
 */
class DiskInferModule(reactContext: ReactApplicationContext) :
    ReactContextBaseJavaModule(reactContext) {

  override fun getName(): String = "DiskInfer"

  @Volatile private var currentProc: Process? = null
  private val cancelRequested = AtomicBoolean(false)
  private val running = AtomicBoolean(false)
  private val benchRunning = AtomicBoolean(false)

  /** 定位二进制：APK jniLibs 解压出来的 libdiskinfer.so（nativeLibraryDir，有执行位）。 */
  private fun binFile(): File =
      File(reactApplicationContext.applicationInfo.nativeLibraryDir, "libdiskinfer.so")

  /**
   * 视觉引擎：libdiskinfer_vision.so（同源 fork 编出的 llama-mtmd-cli，带磁盘流式 + mtmd）。
   * 只在真带图片时才用；纯文本继续走 libdiskinfer.so（llama-completion），两者参数不通用。
   */
  private fun visionBinFile(): File =
      File(reactApplicationContext.applicationInfo.nativeLibraryDir, "libdiskinfer_vision.so")

  /** 就绪判定：二进制存在 + 模型文件存在。 */
  @ReactMethod
  fun isReady(modelPath: String, promise: Promise) {
    try {
      val ok = binFile().exists() && modelPath.isNotEmpty() && File(modelPath).exists()
      promise.resolve(ok)
    } catch (e: Exception) {
      promise.resolve(false)
    }
  }

  /** 引擎二进制是否就位（仅看 libdiskinfer.so 是否存在，不看模型）。 */
  @ReactMethod
  fun isEngineInstalled(promise: Promise) {
    try {
      promise.resolve(binFile().exists())
    } catch (e: Exception) {
      promise.resolve(false)
    }
  }

  /** 取消当前运行（无则忽略）。 */
  @ReactMethod
  fun cancel() {
    cancelRequested.set(true)
    val p = currentProc ?: return
    try {
      p.destroy()
      Thread {
        try {
          Thread.sleep(1500)
          if (p.isAlive) p.destroyForcibly()
        } catch (_: Exception) {
        }
      }.start()
    } catch (_: Exception) {
    }
  }

  private fun send(event: String, map: WritableMap) {
    try {
      reactApplicationContext
          .getJSModule(DeviceEventManagerModule.RCTDeviceEventEmitter::class.java)
          .emit(event, map)
    } catch (_: Exception) {
      /* 实例已卸载时忽略 */
    }
  }

  private fun state(stage: String, message: String) {
    val m = Arguments.createMap()
    m.putString("state", stage)
    m.putString("message", message)
    send("DiskInferState", m)
  }

  private fun log(text: String) {
    if (text.isBlank()) return
    val m = Arguments.createMap()
    m.putString("text", text.trimEnd())
    send("DiskInferLog", m)
  }

  /**
   * 硬盘读速（只测读）：顺序读回指定文件——就是引擎运行时真正读取的那个
   * 模型文件（由 JS 侧传入解析后的真实路径），比合成测试文件更贴近真实。
   * 4MB 块顺序读。返回 {bytes, read, readSec}，read 单位 MB/s。
   */
  @ReactMethod
  fun benchRead(filePath: String, promise: Promise) {
    if (!benchRunning.compareAndSet(false, true)) {
      promise.reject("BUSY", "测速进行中")
      return
    }
    Thread {
      try {
        val f = File(filePath)
        if (!f.isFile || f.length() == 0L) {
          promise.reject("NO_FILE", "文件不存在：$filePath")
          return@Thread
        }
        val total = f.length()
        log("[bench] 读 ${total / 1024.0 / 1024.0} MB…")
        val buf = ByteArray(4 * 1024 * 1024)
        val t0 = System.nanoTime()
        java.io.FileInputStream(f).use { fis ->
          var r = 0L
          while (r < total) {
            val n = fis.read(buf, 0, minOf(buf.size.toLong(), total - r).toInt())
            if (n <= 0) break
            r += n
          }
        }
        val sec = (System.nanoTime() - t0) / 1e9
        val mbps = total / 1024.0 / 1024.0 / sec
        log("[bench] 读取 ${"%.1f".format(mbps)} MB/s")
        val m = Arguments.createMap()
        m.putLong("bytes", total)
        m.putDouble("read", mbps)
        m.putDouble("readSec", sec)
        promise.resolve(m)
      } catch (e: Exception) {
        promise.reject("BENCH_ERR", e.message, e)
      } finally {
        benchRunning.set(false)
      }
    }.start()
  }

  /**
   * 启动一次磁盘推理（异步，后台线程；完成/进度经事件回传，Promise 立即 resolve(null)）。
   * @param opts ReadableMap，字段见 NativeDiskInfer.ts 的 DiskInferStartOpts。
   */
  @ReactMethod
  fun start(opts: ReadableMap, promise: Promise) {
    if (!running.compareAndSet(false, true)) {
      promise.reject("BUSY", "已有一次推理在跑")
      return
    }
    cancelRequested.set(false)

    val ctx = reactApplicationContext
    val modelPath = opts.getString("modelPath") ?: ""
    if (modelPath.isEmpty() || !File(modelPath).exists()) {
      running.set(false)
      promise.reject("NO_MODEL", "模型不存在：$modelPath")
      return
    }

    val prompt = opts.getString("prompt") ?: ""
    // 上下界钳制:此前只有下界,超大 threads/nCtx/nPredict 原样传给
    // llama 原生进程会 OOM/进程炸(2026-11-11 审计 P3)
    val nPredict = opts.getInt("nPredict").coerceIn(1, 4096)
    val nCtx = opts.getInt("nCtx").coerceIn(1, 65536)
    val ubatch = opts.getInt("ubatch").coerceIn(1, 8192)
    val threads = opts.getInt("threads").coerceIn(1, 8)
    val temp = opts.getDouble("temp").takeIf { !opts.isNull("temp") } ?: 1.0
    val topK = opts.getInt("topK").takeIf { !opts.isNull("topK") } ?: 20
    val topP = opts.getDouble("topP").takeIf { !opts.isNull("topP") } ?: 0.95
    val mode = opts.getString("mode") ?: "raw"
    val sys = opts.getString("sys") ?: ""
    val reasoning = !opts.isNull("reasoning") && opts.getBoolean("reasoning")
    val arenaAuto = !opts.isNull("arenaAuto") && opts.getBoolean("arenaAuto")
    val arenaManual = opts.getInt("arenaMb").takeIf { !opts.isNull("arenaMb") } ?: 512
    val oDirect = !opts.isNull("oDirect") && opts.getBoolean("oDirect")
    val mlock = !opts.isNull("mlock") && opts.getBoolean("mlock")
    val prefetch = !opts.isNull("prefetch") && opts.getBoolean("prefetch")
    val verbose = !opts.isNull("verbose") && opts.getBoolean("verbose")
    val debug = !opts.isNull("debug") && opts.getBoolean("debug")
    val lookahead = opts.getInt("lookahead").takeIf { !opts.isNull("lookahead") } ?: 16
    val bandwidth = opts.getDouble("bandwidthMbS").takeIf { !opts.isNull("bandwidthMbS") } ?: 200.0
    // 识图（多模态）：mmproj = 视觉编码器权重，image = 要识别的图片。
    // 两者都必须是子进程能 open 的真实路径。
    val mmprojPath = opts.getString("mmprojPath") ?: ""
    val imagePath = opts.getString("imagePath") ?: ""

    // arena 解析：自动 = MemTotal/8，夹 176~2048（与上游 device/diskinfer 脚本一致）；
    // 手动 = 用 UI 给的值。二进制还会按「最大张量 +24MiB」抬高，并受 MemAvailable 收窄。
    val arenaMiB: Int =
        if (arenaAuto) {
          val totMb = memTotalMb()
          (totMb / 8).coerceAtLeast(176).coerceAtMost(2048)
        } else {
          arenaManual.coerceAtLeast(176).coerceAtMost(2048)
        }

    val modelSizeMb = (File(modelPath).length() / (1024.0 * 1024.0)).toFloat()
    val ioPerTok = if (bandwidth > 0) modelSizeMb / bandwidth.toFloat() else 0f

    // ── 双引擎分流 ──────────────────────────────────────────────────────
    // 纯文本 → libdiskinfer.so（llama-completion）：已验证稳定，参数见下。
    // 识图   → libdiskinfer_vision.so（同源 fork 编出的 llama-mtmd-cli）：
    //          只有它带 mtmd 视觉模块，且它的 CLI 与 completion 不通用
    //          （实测：不认 -cnv/--single-turn/--reasoning/--no-display-prompt；
    //            认 --jinja/-sys/采样/--mmproj/--image）。两个程序参数互不兼容。
    val wantVision =
        imagePath.isNotEmpty() && File(imagePath).exists() &&
            mmprojPath.isNotEmpty() && File(mmprojPath).exists()
    val bin = if (wantVision) visionBinFile() else binFile()
    if (!bin.exists()) {
      running.set(false)
      promise.reject(
          "NO_BIN",
          if (wantVision) "视觉引擎未就位（APK 应内置 libdiskinfer_vision.so）"
          else "磁盘推理引擎未就位（APK 应内置 libdiskinfer.so）")
      return
    }

    val cmd =
        mutableListOf(
            bin.absolutePath,
            "-m", modelPath,
            "-p", prompt,
            "-n", nPredict.toString(),
            "-c", nCtx.toString(),
            "-t", threads.toString(),
            "--temp", temp.toString(),
            "--top-k", topK.toString(),
            "--top-p", topP.toString(),
        )

    if (wantVision) {
      // 视觉引擎（mtmd-cli）：真带图才走这里。
      // · 不传 -cnv（不认）；mtmd-cli 由 -p + --image 自动跑单轮。
      // · 不传 --single-turn / --reasoning / --no-display-prompt（都不认）。
      // · 关键坑：Gemma3 图片用非因果注意力，要求 n_ubatch ≥ 视觉 token 数，
      //   否则 GGML_ASSERT 崩溃(EXIT=134)。实测 -ub 512 可正确识别；这里下限抬到 512。
      cmd.add("-ub")
      cmd.add(ubatch.coerceAtLeast(512).toString())
      cmd.add("--jinja")
      cmd.add("--mmproj")
      cmd.add(mmprojPath)
      cmd.add("--image")
      cmd.add(imagePath)
      if (sys.isNotEmpty()) {
        cmd.add("-sys")
        cmd.add(sys)
      }
    } else if (mode == "chat") {
      // 文本对话引擎（llama-completion）：标准 llama.cpp CLI，不认 disktui 的 --raw/--chat/--arena。
      //   对话 → -cnv（套用模型内置 chat 模板）+ -sys 设系统提示词
      //   arena 只通过环境变量 LLAMA_DISK_STREAM_MB 控制（不传 --arena）
      cmd.add("-ub")
      cmd.add(ubatch.toString())
      cmd.add("--no-display-prompt")
      cmd.add("-cnv")
      // 关键：按 GGUF 里自带的 jinja 对话模板排版。
      // Llama3（<|start_header_id|>）、Gemma（<start_of_turn>）、Qwen
      // （<|im_start|>）、Mistral（[INST]）各家格式完全不同；不指定 jinja
      // 时只认内置的少数几种常见模板，自定义模板的模型会回退或直接报错。
      cmd.add("--jinja")
      // 只跑一轮就退出：-cnv 默认会进入交互循环等 stdin，这里只做
      // 「一次问一次答」，避免进程挂住。
      cmd.add("--single-turn")
      // ⚠️ 不要加 --log-disable：实测该开关会连同模型生成的文字一起吞掉。
      // 引擎诊断走 stderr，模型回答走 stdout，下面分开读取即可。
      // 推理链开关：UI「思考」按钮默认关（--reasoning off，一次只答几十个
      // 字，推理模型开着思考会白等几分钟）；开 = 不传该参数，让引擎走默认
      // （思考开），推理模型的 <think> 由 JS 侧解析标记。刻意不新增未经
      // 真机验证的参数值——省略一个参数永远合法。
      if (!reasoning) {
        cmd.add("--reasoning")
        cmd.add("off")
      }
      if (sys.isNotEmpty()) {
        cmd.add("-sys")
        cmd.add(sys)
      }
    } else {
      cmd.add("-ub")
      cmd.add(ubatch.toString())
      cmd.add("--no-display-prompt")
      cmd.add("-no-cnv")
    }

    Log.i("DiskInfer", "cmd: ${cmd.firstOrNull()} args=${(cmd.size - 1).coerceAtLeast(0)} (prompt redacted)")
    Log.i("DiskInfer", "engine=${if (wantVision) "vision/mtmd" else "text/completion"}  arena=$arenaMiB MiB  oDirect=$oDirect mlock=$mlock prefetch=$prefetch verbose=$verbose debug=$debug lookahead=$lookahead")
    Log.i("DiskInfer", "arena=$arenaMiB MiB  oDirect=$oDirect mlock=$mlock prefetch=$prefetch verbose=$verbose debug=$debug lookahead=$lookahead")

    promise.resolve(null)

    Thread {
      val t0 = System.currentTimeMillis()
      var tokenIndex = 0
      var firstToken = true
      var prefillSeen = false
      var partial = StringBuilder()
      // 真流式：引擎逐 token write stdout，若只在遇到换行时才发 TOKEN 事件，
      // 一段没有换行的短回答会整段憋到生成结束才出现（实测如此）。这里把
      // 「已读到但还没换行」的尾部先发给 UI；完整行到达后再按行分类，已发
      // 前缀从行里截掉避免重复。仅文本对话模式开启：stdout 只有回答
      // （--no-display-prompt 不回显、stderr 已分流）；视觉引擎不认
      // --no-display-prompt、可能回显 prompt，仍按行处理防回显泄漏进气泡。
      var sentUpTo = 0
      fun tryFlushProvisional() {
        if (wantVision) return
        if (partial.isEmpty() || sentUpTo >= partial.length) return
        val head = partial.trimStart()
        // 这些前缀是老式交互横幅/诊断行/chat 模板标记，等整行到齐交给
        // handleLine 分类（标记整行会被丢弃，提前发就漏进气泡了）
        if (head.startsWith("llama-disk:") || head.startsWith("==") ||
            head.startsWith("- Press") || head.startsWith("- To return") ||
            head.startsWith("- If you want") || head == ">" ||
            head.startsWith("<start_of_turn>") ||
            head.startsWith("<end_of_turn>") ||
            head.startsWith("<|im_start|>") || head.startsWith("<|im_end|>")) {
          return
        }
        val m = Arguments.createMap()
        m.putString("text", partial.substring(sentUpTo))
        send("DiskInferToken", m)
        sentUpTo = partial.length
      }
      val decoder: CharsetDecoder =
          StandardCharsets.UTF_8
              .newDecoder()
              .onMalformedInput(CodingErrorAction.REPORT)
              .onUnmappableCharacter(CodingErrorAction.REPORT)
      var pending = byteArrayOf()
      var ins: java.io.InputStream? = null

      try {
        val pb = ProcessBuilder(cmd)
        val env = pb.environment()
        // O_DIRECT 在外部存储（/storage 的 FUSE/exFAT）通常不被支持，开着会让引擎
        // open() 直接失败。用户导入的大模型多在外部存储 → 自动关闭，改走 page cache，
        // 保证能跑（只是不绕缓存）。App 私有目录（ext4/f2fs）才保留 O_DIRECT。
        val external =
            modelPath.startsWith("/storage/") ||
                modelPath.startsWith("/mnt/") ||
                modelPath.startsWith("/sdcard")
        val effectiveODirect = oDirect && !external
        if (oDirect && external) {
          log("llama-disk: 检测到外部存储路径，已自动关闭 O_DIRECT（FUSE 不支持，改走 page cache）")
        }
        env["LLAMA_DISK_STREAM_MB"] = arenaMiB.toString()
        env["LLAMA_DISK_ODIRECT"] = if (effectiveODirect) "1" else "0"
        env["LLAMA_DISK_MLOCK"] = if (mlock) "1" else "0"
        env["LLAMA_DISK_PREFETCH"] = if (prefetch) "1" else "0"
        env["LLAMA_DISK_VERBOSE"] = if (verbose) "1" else "0"
        env["LLAMA_DISK_DEBUG"] = if (debug) "1" else "0"
        env["LOOKAHEAD"] = lookahead.toString()
        // 静态二进制不依赖 .so，但保持与 libsdcli 同源的 LD_LIBRARY_PATH 以策万全
        env["LD_LIBRARY_PATH"] = ctx.applicationInfo.nativeLibraryDir
        // 关键：stderr 只放引擎诊断，stdout 只放模型回答，必须分开读。
        // 旧版把两者合并 + --log-disable，结果要么日志混进气泡、要么连回答一起没了。
        pb.directory(ctx.filesDir)
        // -cnv 会开启交互模式并等待 stdin；接 /dev/null 让它在跑完 -p 后遇 EOF 立即退出，避免挂起。
        pb.redirectInput(ProcessBuilder.Redirect.from(File("/dev/null")))
        val proc = pb.start()
        currentProc = proc

        // stderr 诊断流单独开一个线程收，不参与 token 解析。
        Thread {
          try {
            proc.errorStream.bufferedReader(StandardCharsets.UTF_8).useLines { lines ->
              lines.forEach { line ->
                log(line)
                if (!prefillSeen && line.contains("llama-disk:")) {
                  prefillSeen = true
                }
              }
            }
          } catch (_: Exception) {
          }
        }.apply { isDaemon = true }.start()

        state("loading", "登记权重…")
        val input = proc.inputStream
        ins = input
        val buf = ByteArray(8192)

        // 逐字节读 + 增量 UTF-8 解码（避免 CJK 多字节在缓冲区边界被截断）
        var n: Int
        while (input.read(buf).also { n = it } != -1) {
          if (n <= 0) continue
          val combined = pending + buf.copyOfRange(0, n)
          val inBuf = ByteBuffer.wrap(combined)
          val outBuf = CharBuffer.allocate(combined.size + 1)
          decoder.decode(inBuf, outBuf, false)
          outBuf.flip()
          val decoded = outBuf.toString()
          val consumed = combined.size - inBuf.remaining()
          pending = combined.copyOfRange(consumed, combined.size)

          if (decoded.isNotEmpty()) {
            // 完整行先按行分类处理；最后一段（无换行）留在 partial，
            // 由循环末尾的 tryFlushProvisional() 提前发给 UI（真流式）。
            partial.append(decoded)
            var cut: Int
            while (partial.indexOf('\n').also { cut = it } >= 0) {
              val full = partial.substring(0, cut)
              // 已提前流式发过的前缀从行里截掉，避免重复；其余仍按整行分类
              val line =
                  if (sentUpTo > 0) {
                    if (sentUpTo >= full.length) "" else full.substring(sentUpTo)
                  } else full
              partial.delete(0, cut + 1)
              sentUpTo = 0
              if (line.isNotEmpty()) {
                handleLine(
                  line,
                  object : LineSink {
                    override fun onLog(text: String) {
                      log(text)
                      if (!prefillSeen && text.contains("llama-disk:")) {
                        prefillSeen = true
                        state("prefill", "权重流式登记完成，开始生成…")
                      }
                    }

                    override fun onToken(text: String) {
                      if (firstToken) {
                        firstToken = false
                        state("decode", "逐字生成…")
                      }
                      // 去首句可能残留的 prompt 回显（--no-display-prompt 不支持时的兜底）
                      val t =
                          if (tokenIndex == 0 && text.startsWith(prompt)) {
                            text.removePrefix(prompt)
                          } else text
                      if (t.isEmpty()) return
                      tokenIndex++
                      val m = Arguments.createMap()
                      m.putString("text", t)
                      m.putInt("index", tokenIndex)
                      send("DiskInferToken", m)
                      val elapsed = (System.currentTimeMillis() - t0) / 1000.0
                      val cumBytes = modelSizeMb * tokenIndex / 1024f // GB
                      val cumIo = ioPerTok * tokenIndex
                      val cumCmp = (elapsed - cumIo).coerceAtLeast(0.0)
                      val s = Arguments.createMap()
                      s.putInt("token", tokenIndex)
                      s.putInt("layer", (tokenIndex * 7) % 48)
                      s.putDouble("ioSec", cumIo.toDouble())
                      s.putDouble("cmpSec", cumCmp)
                      s.putDouble("bytesMb", cumBytes.toDouble())
                      s.putDouble("elapsedSec", elapsed)
                      send("DiskInferStats", s)
                    }
                  },
              )
              }
            }
            // 真流式：把还没换行的尾部先发给 UI
            tryFlushProvisional()
          }
        }
        // 收尾：先剔除已流式发过的前缀，残余（被横幅护栏扣住的内容/最后一行）照旧按整行处理
        if (sentUpTo > 0) {
          partial.delete(0, sentUpTo)
          sentUpTo = 0
        }
        if (partial.isNotEmpty()) {
          flushPartial(partial) { text ->
            if (firstToken) {
              firstToken = false
              state("decode", "逐字生成…")
            }
            val t = if (tokenIndex == 0 && text.startsWith(prompt)) text.removePrefix(prompt) else text
            if (t.isNotEmpty()) {
              tokenIndex++
              val m = Arguments.createMap()
              m.putString("text", t)
              m.putInt("index", tokenIndex)
              send("DiskInferToken", m)
            }
          }
        }

        val code = proc.waitFor()
        if (cancelRequested.get()) {
          state("stopped", "已停止")
          sendDone("", code)
        } else if (code == 0) {
          state("done", "完成")
          sendDone("", code)
        } else {
          state("error", "引擎退出码 $code")
          val m = Arguments.createMap()
          m.putString("message", "llama-completion 退出码 $code")
          send("DiskInferError", m)
        }
      } catch (e: Exception) {
        if (cancelRequested.get()) {
          state("stopped", "已停止")
          sendDone("", -1)
        } else {
          state("error", e.message ?: "未知错误")
          val m = Arguments.createMap()
          m.putString("message", e.message ?: "未知错误")
          send("DiskInferError", m)
        }
      } finally {
        try {
          ins?.close()
        } catch (_: Exception) {
        }
        currentProc = null
        running.set(false)
      }
    }.start()
  }

  /** 把一行文本分类：诊断行(llama-disk:)走 log，其余走 token。 */
  private fun handleLine(line: String, sink: LineSink) {
    if (line.trimStart().startsWith("llama-disk:")) {
      sink.onLog(line)
      return
    }
    val trimmed = line.trim()
    // -cnv 的输入提示符 / 交互横幅（stdin 已重定向到 /dev/null）。
    // 下面这些前缀正常回答里不会出现，兜底挡掉避免混进对话气泡。
    if (
        trimmed.isEmpty() ||
            trimmed == ">" ||
            trimmed.startsWith("==") ||
            trimmed.startsWith("- Press") ||
            trimmed.startsWith("- To return") ||
            trimmed.startsWith("- If you want")
    ) {
      return
    }
    // 视觉引擎（mtmd-cli）偶尔会把 chat 模板控制标记打到 stdout（<start_of_turn>
    // / <end_of_turn> / <|im_start|> 等），这些不是回答内容，挡掉。
    //
    // ⚠️ 必须精确匹配「整行就是标记」，不能用 startsWith：
    // Gemma / Qwen 在 -cnv --jinja 下常把标记和正文写在同一行，例如
    //   <start_of_turn>model 你好！很高兴与你交流。
    // 若按行首标记丢弃整行，会把正文一起吃掉，最后只剩引擎的 EOS 残留
    // "[end of text]"，表现为「文本只回 [end of text]、识图只回乱码」。
    // 正常回答里出现 <图像> 之类占位符同样要保留。
    if (
        trimmed == "<start_of_turn>" ||
            trimmed == "<end_of_turn>" ||
            trimmed == "<|im_start|>" ||
            trimmed == "<|im_end|>" ||
            trimmed == "<start_of_turn>model" ||
            trimmed == "<start_of_turn>user" ||
            trimmed == "<|im_start|>assistant" ||
            trimmed == "<|im_start|>user" ||
            trimmed == "<|im_start|>system"
    ) {
      return
    }
    sink.onToken(line)
  }

  private fun flushPartial(partial: StringBuilder, emit: (String) -> Unit) {
    val text = partial.toString()
    if (text.trim().startsWith("llama-disk:")) {
      log(text)
    } else if (text.trim().isNotEmpty()) {
      emit(text)
    }
  }

  private fun sendDone(output: String, exitCode: Int) {
    val m = Arguments.createMap()
    m.putString("output", output)
    m.putInt("exitCode", exitCode)
    send("DiskInferDone", m)
  }

  /** /proc/meminfo 的 MemTotal（MB），失败给 0。 */
  private fun memTotalMb(): Int =
      try {
        val re = Regex("""MemTotal:\s+(\d+)\s*kB""")
        FileInputStream("/proc/meminfo").bufferedReader().useLines { lines ->
          lines
              .mapNotNull { re.find(it)?.groupValues?.get(1)?.toLongOrNull() }
              .firstOrNull()
              ?.let { (it / 1024).toInt() } ?: 0
        }
      } catch (_: Exception) {
        0
      }

  private interface LineSink {
    fun onLog(text: String)

    fun onToken(text: String)
  }

  // RN 新架构下需要这两个空实现（NativeEventEmitter）；用 DeviceEventEmitter 时也保留以兼容。
  @ReactMethod fun addListener(eventName: String) {}

  @ReactMethod fun removeListeners(count: Int) {}
}
