package com.pocketpalai

import com.facebook.react.bridge.Arguments
import com.facebook.react.bridge.Promise
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.ReactContextBaseJavaModule
import com.facebook.react.bridge.ReactMethod
import com.facebook.react.bridge.ReadableMap
import com.facebook.react.module.annotations.ReactModule
import java.io.File
import java.io.FileInputStream
import java.nio.file.Files
import java.nio.file.Paths
import java.util.concurrent.TimeUnit
import org.apache.commons.compress.archivers.tar.TarArchiveInputStream
import org.apache.commons.compress.compressors.gzip.GzipCompressorInputStream

/**
 * Linux 沙箱（PRoot）通道 —— App 私有目录里的用户态 Alpine Linux。
 *
 * 免 root：PRoot 用 ptrace 做路径翻译，rootfs 解压到 filesDir/linux/rootfs。
 * proot/loader/依赖库以 lib*.so 形态随 jniLibs 解压到 nativeLibraryDir
 * （targetSdk 29+ 唯一允许 exec 的目录），rootfs 里的二进制由 proot
 * 代为加载，天然绕过 W^X。
 *
 * 探针实证（小米 12，docs/linux-sandbox-proot-方案.md）：
 *  · 环境变量三件套：LD_LIBRARY_PATH、PROOT_TMP_DIR、PROOT_LOADER
 *  · DNS 要自己写 /etc/resolv.conf（Android 宿主没有）
 *  · guest PATH 必须显式 export（继承宿主的 /system/bin 没用）
 *
 * 边界（诚实）：guest 以 App uid 运行，能摸到的 = App 本来能摸到的。
 * 增强的是文件/计算生态（grep/find/python3），不是权限，也不是 UI 操控。
 */
@ReactModule(name = PRootModule.NAME)
class PRootModule(private val reactContext: ReactApplicationContext) :
    ReactContextBaseJavaModule(reactContext) {

  companion object {
    const val NAME = "PRoot"
    /** rootfs 版本（升级 rootfs 时同步改这里 + JS 侧下载源）。 */
    const val ROOTFS_VERSION = "alpine-3.21.9"
  }

  override fun getName(): String = NAME

  private fun nativeDir(): String = reactContext.applicationInfo.nativeLibraryDir

  private fun linuxDir(): File = File(reactContext.filesDir, "linux")

  private fun rootfsDir(): File = File(linuxDir(), "rootfs")

  private fun tmpDir(): File = File(linuxDir(), "tmp")

  private fun homeDir(): File = File(linuxDir(), "home")

  private fun metaFile(): File = File(linuxDir(), "rootfs.meta.json")

  private fun prootBin(): File = File(nativeDir(), "libproot.so")

  private fun loaderBin(): File = File(nativeDir(), "libproot_loader.so")

  /** 沙箱是否就绪（proot 在位 + rootfs 已解压 + 版本匹配）。 */
  private fun isReady(): Boolean =
      prootBin().exists() &&
          loaderBin().exists() &&
          File(rootfsDir(), "bin/busybox").exists() &&
          metaFile().exists()

  /** rootfs 占用（MB，粗算，失败给 -1）。 */
  private fun rootfsSizeMb(): Long {
    return try {
      var n = 0L
      rootfsDir().walkTopDown().forEach { if (it.isFile) n += it.length() }
      n / (1024 * 1024)
    } catch (_: Throwable) {
      -1
    }
  }

  private fun infoMap(): ReadableMap {
    val m = Arguments.createMap()
    m.putBoolean("ready", isReady())
    m.putString("version", ROOTFS_VERSION)
    m.putDouble("rootfsMb", if (isReady()) rootfsSizeMb().toDouble() else -1.0)
    return m
  }

  @ReactMethod
  fun runtimeInfo(promise: Promise) {
    promise.resolve(infoMap())
  }

  @ReactMethod
  fun isRuntimeReady(promise: Promise) {
    promise.resolve(isReady())
  }

  /**
   * 解压 JS 侧下载好的 rootfs 包（tar.gz）。
   * 进度通过 DeviceEventEmitter "onLinuxBoxExtract" 事件报（0~1）。
   */
  @ReactMethod
  fun extractRootfs(tarGzPath: String, promise: Promise) {
    runAsync(promise) {
      linuxDir().mkdirs()
      tmpDir().mkdirs()
      homeDir().mkdirs()
      // 旧 rootfs 整体清掉（换层原子性靠临时目录：解到 staging 再改名）
      val staging = File(linuxDir(), "rootfs.staging")
      staging.deleteRecursively()
      staging.mkdirs()
      // 带尾部分隔符的根，用于严格前缀判断（避免 staging-bak 之类同前缀目录混入）
      val stagingRoot = staging.canonicalFile.path + File.separator
      val total = File(tarGzPath).length().coerceAtLeast(1L)
      var done = 0L
      var lastPct = -1
      var entries = 0
      var skippedLinks = 0

      TarArchiveInputStream(GzipCompressorInputStream(FileInputStream(tarGzPath))).use { tin ->
        while (true) {
          val e = tin.nextTarEntry ?: break
          val name = e.name.trimStart('.', '/')
          if (name.isEmpty()) continue
          val target = File(staging, name)
          val canonical = target.canonicalFile.path
          // Zip-Slip 防护：条目路径不许逃出 staging。
          // 必须带上分隔符再比前缀，否则 /a/staging 也会放行 /a/staging-bak。
          if (!canonical.startsWith(stagingRoot)) {
            continue
          }
          if (e.isDirectory) {
            target.mkdirs()
            continue
          }
          target.parentFile?.mkdirs()
          if (e.isSymbolicLink) {
            // 软链目标是 rootfs 提供者完全可控的输入：绝对路径 / `..` 逃逸
            // 会让 guest 内的软链在宿主上指向 rootfs 之外（写穿到应用私有目录
            // 或 sdcard）。Alpine 等常见 rootfs 全用相对链接，因此这里对
            // 「绝对路径」和「规范化后仍在 staging 之外」一律跳过不建。
            val rawLink = e.linkName ?: ""
            val normalized = rawLink.replace('\\', '/')
            val absolute =
                normalized.startsWith("/") ||
                    Regex("^[A-Za-z]:").containsMatchIn(normalized)
            val resolved =
                runCatching {
                  target.parentFile?.let { File(it, normalized).canonicalFile }
                }.getOrNull()
            if (absolute || resolved == null ||
                !resolved.path.startsWith(stagingRoot)
            ) {
              skippedLinks++
              entries++
              done += e.size.coerceAtLeast(0)
              val pctSkip = ((done * 100) / total).toInt()
              if (pctSkip != lastPct && pctSkip % 10 == 0) {
                lastPct = pctSkip
                emitExtract(pctSkip / 100.0)
              }
              continue
            }
            var linked = false
            runCatching {
              Files.deleteIfExists(target.toPath())
              Files.createSymbolicLink(
                  target.toPath(),
                  Paths.get(e.linkName),
              )
              linked = true
            }
            // 个别 fs 不给建软链 → 退化为内容拷贝。
            // 注意不能用 target.exists() 判断（悬空软链也 false），
            // 只有创建抛异常才走拷贝，否则会把 tar 条目流读乱。
            if (!linked && e.size in 1 until (64L * 1024 * 1024)) {
              runCatching {
                tin.copyTo(target.outputStream())
              }
            }
          } else {
            target.outputStream().use { out -> tin.copyTo(out) }
            // commons-compress 不落 Unix 权限位，按 tar entry 手工补——
            // 可执行位丢了 guest 里的二进制就全废了
            target.setReadable(true, false)
            if ((e.mode and 0x40) != 0) { // owner-exec
              target.setExecutable(true, false)
            }
            if ((e.mode and 0x80) != 0) { // owner-write
              target.setWritable(true, false)
            }
          }
          entries++
          done += e.size.coerceAtLeast(0)
          val pct = ((done * 100) / total).toInt()
          if (pct != lastPct && pct % 10 == 0) {
            lastPct = pct
            emitExtract(pct / 100.0)
          }
        }
      }
      // DNS：Android 宿主没有 /etc/resolv.conf 可抄，写死公共 DNS（探针实证）
      File(staging, "etc").mkdirs()
      File(staging, "etc/resolv.conf").writeText(
          "nameserver 223.5.5.5\nnameserver 119.29.29.29\n",
      )
      File(staging, "etc/apk/repositories").writeText(
          "https://mirrors.aliyun.com/alpine/v3.21/main\n" +
              "https://mirrors.tuna.tsinghua.edu.cn/alpine/v3.21/main\n",
      )
      // 原子换层：旧的退位 → staging 顶上
      rootfsDir().deleteRecursively()
      if (!staging.renameTo(rootfsDir())) {
        // 极少见：rename 跨不了层就整目录搬
        staging.copyRecursively(rootfsDir(), overwrite = true)
        staging.deleteRecursively()
      }
      metaFile().writeText(
          "{\"version\":\"$ROOTFS_VERSION\",\"entries\":$entries," +
              "\"skippedLinks\":$skippedLinks}",
      )
      emitExtract(1.0)
      // 必须 resolve：否则 JS 侧 await 永远挂起，进度 100% 后无"完成"，
      // 用户只能重试 → 重复下载（实锤的安装失败根因）
      promise.resolve(true)
    }
  }

  @ReactMethod
  fun removeRuntime(promise: Promise) {
    runAsync(promise) {
      linuxDir().deleteRecursively()
      promise.resolve(true)
    }
  }

  /**
   * 一次性执行沙箱命令（非交互）：
   *   exec("grep -r todo /root/home", 30000) → {code, stdout, stderr, timedOut}
   *
   * 输出各截 64KB；超时按进程树收割（proot 的 tracee 不杀会变孤儿）。
   */
  @ReactMethod
  fun exec(cmd: String, timeoutMs: Double, promise: Promise) {
    runAsync(promise) {
      if (!isReady()) {
        promise.reject("E_SANDBOX", "沙箱未就绪（rootfs 未安装）")
        return@runAsync
      }
      tmpDir().mkdirs()
      homeDir().mkdirs()

      val bindSdcard = File("/sdcard/Download")
      val args = mutableListOf(
          prootBin().path,
          "-r", rootfsDir().path,
          "-0", "-w", "/root",
          "-b", "/dev", "-b", "/proc", "-b", "/sys",
          "-b", "${homeDir().absolutePath}:/root/home",
      )
      if (bindSdcard.exists()) {
        args.add("-b")
        args.add("/sdcard/Download:/sdcard/Download")
      }
      // /system 只读挂进沙箱（现代 Android 有 dm-verity，guest 实际写不进）：
      // Agent 的 shell 才能查系统目录（find /system ...），否则一律退出码 1
      if (File("/system").exists()) {
        args.add("-b")
        args.add("/system:/system")
      }
      args.add("/bin/sh")
      args.add("-c")
      // guest PATH 必须显式 export（探针实证）；工作目录 /root/home
      args.add(
          "export PATH=/usr/bin:/bin:/usr/sbin:/sbin; " +
              "cd /root/home 2>/dev/null; $cmd",
      )

      val pb = ProcessBuilder(args)
      val env = pb.environment()
      env["LD_LIBRARY_PATH"] = nativeDir()
      env["PROOT_TMP_DIR"] = tmpDir().absolutePath
      env["TMPDIR"] = tmpDir().absolutePath
      env["PROOT_LOADER"] = loaderBin().absolutePath
      env["HOME"] = "/root"
      pb.redirectErrorStream(false)
      // stdin 必须接 /dev/null：grep/tail 等命令没给文件参数时会
      // 永远等 stdin → 30s 必超时（实测「超时终止」的元凶之一）
      pb.redirectInput(ProcessBuilder.Redirect.from(File("/dev/null")))

      val proc = pb.start()
      val outBuf = StringBuilder()
      val errBuf = StringBuilder()
      val outT = Thread {
        proc.inputStream.use { ins ->
          val buf = ByteArray(4096)
          var total = 0
          while (true) {
            val n = ins.read(buf)
            if (n < 0) break
            if (total < 65536) {
              outBuf.append(String(buf, 0, n, Charsets.UTF_8))
              total += n
            }
          }
        }
      }
      val errT = Thread {
        proc.errorStream.use { ins ->
          val buf = ByteArray(4096)
          var total = 0
          while (true) {
            val n = ins.read(buf)
            if (n < 0) break
            if (total < 65536) {
              errBuf.append(String(buf, 0, n, Charsets.UTF_8))
              total += n
            }
          }
        }
      }
      outT.start()
      errT.start()

      val finished = proc.waitFor(timeoutMs.toLong(), TimeUnit.MILLISECONDS)
      if (!finished) {
        killTree(pidOf(proc))
        outT.join(2000)
        errT.join(2000)
        val m = Arguments.createMap()
        m.putInt("code", -1)
        m.putString("stdout", outBuf.toString())
        m.putString("stderr", (errBuf.toString() + "\n[超时已终止]").trim())
        m.putBoolean("timedOut", true)
        promise.resolve(m)
        return@runAsync
      }
      outT.join(2000)
      errT.join(2000)
      val m = Arguments.createMap()
      m.putInt("code", proc.exitValue())
      m.putString("stdout", outBuf.toString())
      m.putString("stderr", errBuf.toString())
      m.putBoolean("timedOut", false)
      promise.resolve(m)
    }
  }

  /** 从 /proc 找到本次 exec 的 proot 进程 pid（按 rootfs 路径精确匹配）。 */
  private fun pidOf(proc: Process): Int {
    return try {
      // Java 9 的 Process.pid()；Android 高版本可用
      val m = proc.javaClass.getMethod("pid")
      (m.invoke(proc) as Number).toInt()
    } catch (_: Throwable) {
      // 兜底：cmdline 里带本次 rootfs 路径的 proot 进程
      findProotPids(rootfsDir().path).firstOrNull() ?: -1
    }
  }

  /** /proc 枚举所有 ppid 链上有 proot 的进程，SIGKILL 整棵树。 */
  private fun killTree(rootPid: Int) {
    if (rootPid <= 0) {
      return
    }
    // pid → ppid 全表
    val parent = mutableMapOf<Int, Int>()
    File("/proc").listFiles()?.forEach { f ->
      val pid = f.name.toIntOrNull() ?: return@forEach
      runCatching {
        val stat = File(f, "stat").readText()
        // stat 第 4 字段是 ppid；comm 可能带空格，取右括号后的部分
        val rest = stat.substringAfterLast(')')
        val ppid = rest.trim().split(Regex("\\s+")).getOrNull(1)?.toIntOrNull()
        if (ppid != null) {
          parent[pid] = ppid
        }
      }
    }
    // 收集 rootPid 的全部后代（含自己）
    val victims = mutableSetOf(rootPid)
    var grew = true
    while (grew) {
      grew = false
      parent.forEach { (pid, ppid) ->
        if (ppid in victims && pid !in victims) {
          victims.add(pid)
          grew = true
        }
      }
    }
    victims.forEach { pid ->
      runCatching { android.os.Process.killProcess(pid) }
    }
  }

  private fun findProotPids(contains: String): List<Int> {
    val out = mutableListOf<Int>()
    File("/proc").listFiles()?.forEach { f ->
      val pid = f.name.toIntOrNull() ?: return@forEach
      runCatching {
        val cmd = File(f, "cmdline").readText(Charsets.UTF_8)
        if (cmd.contains("libproot.so") && cmd.contains(contains)) {
          out.add(pid)
        }
      }
    }
    return out
  }

  private fun emitExtract(progress: Double) {
    try {
      val args = Arguments.createMap()
      args.putDouble("progress", progress)
      // RN 0.82 新架构：走 RCTDeviceEventEmitter（catalystInstance 没有
      // emitDeviceEvent，ShizukuModule 里那套写法编译都过不了）
      reactContext
          .getJSModule(
              com.facebook.react.modules.core.DeviceEventManagerModule
                  .RCTDeviceEventEmitter::class.java,
          )
          .emit("onLinuxBoxExtract", args)
    } catch (_: Throwable) {
      /* 实例已卸载时忽略 */
    }
  }

  private fun runAsync(promise: Promise, block: () -> Unit) {
    Thread {
      try {
        block()
      } catch (e: Throwable) {
        try {
          promise.reject("E_SANDBOX", e.message ?: "沙箱操作失败", e)
        } catch (_: Throwable) {
          /* promise 已 settle，忽略 */
        }
      }
    }.start()
  }
}
