package com.pocketpalai

import com.facebook.react.bridge.Arguments
import com.facebook.react.bridge.Promise
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.ReactContextBaseJavaModule
import com.facebook.react.bridge.ReactMethod
import com.facebook.react.bridge.ReadableMap
import com.facebook.react.module.annotations.ReactModule
import android.content.Intent
import android.net.Uri
import android.os.Build
import android.os.Environment
import android.provider.Settings
import java.io.File
import java.io.FileInputStream
import java.nio.file.Files
import java.nio.file.Paths
import java.util.concurrent.ConcurrentHashMap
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
 * 探针实证（2026-11-07 小米 12，docs/linux-sandbox-proot-方案.md）：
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
    /** QQ 机器人专用 Ubuntu rootfs 版本（与 JS 侧下载源同步）。 */
    const val QQ_ROOTFS_VERSION = "ubuntu-24.04.5"
  }

  /**
   * QQ 长驻会话表：sessionId → 进程句柄 + 输出流。
   * 用 ConcurrentHashMap：JS 线程起/停，读取线程写输出，多线程安全。
   */
  private data class Session(
      val process: Process,
      val pid: Int,
      val stdin: java.io.OutputStream,
      val outThread: Thread,
      val errThread: Thread,
      @Volatile var exitCode: Int?,
  )

  private val sessions = ConcurrentHashMap<String, Session>()
  /** startSession 的「检查+占位」必须原子，否则会起两个抢 3001 的孤儿会话。 */
  private val sessionLock = Any()

  override fun getName(): String = NAME

  // ── Android 管理文件权限 ──
  /**
   * Android 11+ 的「允许管理所有文件」是特殊权限，不能用
   * PermissionsAndroid.request 弹运行时框，只能 Settings 页开启。
   * Android 10 及以下没有这个权限，恒认为已满足。
   */
  @ReactMethod
  fun hasManageExternalStoragePermission(promise: Promise) {
    val granted =
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
          Environment.isExternalStorageManager()
        } else {
          true
        }
    promise.resolve(granted)
  }

  /** 拉起系统「所有文件访问」授权页，直接定位到本 App。 */
  @ReactMethod
  fun requestManageExternalStoragePermission(promise: Promise) {
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.R) {
      promise.resolve(true)
      return
    }
    val launched =
        runCatching {
          val intent = Intent(Settings.ACTION_MANAGE_APP_ALL_FILES_ACCESS_PERMISSION)
          intent.data = Uri.parse("package:${reactContext.packageName}")
          intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
          reactContext.startActivity(intent)
        }.isSuccess ||
            runCatching {
              // 少数 ROM 不支持带 package 的 action，退回通用页
              val intent = Intent(Settings.ACTION_MANAGE_ALL_FILES_ACCESS_PERMISSION)
              intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
              reactContext.startActivity(intent)
            }.isSuccess
    promise.resolve(launched)
  }

  private fun nativeDir(): String = reactContext.applicationInfo.nativeLibraryDir

  private fun linuxDir(): File = File(reactContext.filesDir, "linux")

  private fun rootfsDir(): File = File(linuxDir(), "rootfs")

  private fun tmpDir(): File = File(linuxDir(), "tmp")

  private fun homeDir(): File = File(linuxDir(), "home")

  private fun metaFile(): File = File(linuxDir(), "rootfs.meta.json")

  // ── QQ 机器人专用 Ubuntu rootfs（与现有 Alpine 完全隔离）──
  private fun qqLinuxDir(): File = File(reactContext.filesDir, "qqbot")

  private fun qqRootfsDir(): File = File(qqLinuxDir(), "rootfs")

  private fun qqTmpDir(): File = File(qqLinuxDir(), "tmp")

  private fun qqHomeDir(): File = File(qqLinuxDir(), "home")

  private fun qqMetaFile(): File = File(qqLinuxDir(), "rootfs.meta.json")

  /** QQ rootfs 就绪：proot 在位 + Ubuntu 的 /bin/bash 在 + 版本匹配。 */
  private fun isQqReady(): Boolean =
      prootBin().exists() &&
          loaderBin().exists() &&
          File(qqRootfsDir(), "bin/bash").exists() &&
          qqMetaFile().exists()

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
      // ⚠️ 必须 resolve：否则 JS 侧 await 永远挂起，进度 100% 后无"完成"，
      // 用户只能重试 → 重复下载（2026-11-08 实锤的安装失败根因）
      promise.resolve(true)
    }
  }

  /**
   * 解压 QQ 机器人专用 Ubuntu rootfs（tar.gz）。
   * 与 extractRootfs 隔离：独立目录、独立进度事件、写 Ubuntu apt 源而非 Alpine apk 源。
   * 进度通过 DeviceEventEmitter "onQqBoxExtract" 事件报（0~1）。
   */
  @ReactMethod
  fun extractQqRootfs(tarGzPath: String, promise: Promise) {
    runAsync(promise) {
      qqLinuxDir().mkdirs()
      qqTmpDir().mkdirs()
      qqHomeDir().mkdirs()
      val staging = File(qqLinuxDir(), "rootfs.staging")
      staging.deleteRecursively()
      staging.mkdirs()
      val stagingRoot = staging.canonicalFile.path + File.separator
      val total = File(tarGzPath).length().coerceAtLeast(1L)
      var done = 0L
      var lastPct = -1

      TarArchiveInputStream(GzipCompressorInputStream(FileInputStream(tarGzPath))).use { tin ->
        while (true) {
          val e = tin.nextTarEntry ?: break
          val name = e.name.trimStart('.', '/')
          if (name.isEmpty()) continue
          val target = File(staging, name)
          val canonical = target.canonicalFile.path
          // Zip-Slip 防护：条目不许逃出 staging。
          if (!canonical.startsWith(stagingRoot)) continue
          if (e.isDirectory) {
            target.mkdirs()
            // Android 上 tar 解压拿不到属主（chown 被内核禁止），只保留模式位。
            // 若镜像里某个目录是 0555（只读），这里不显式放开，apt/dpkg 后续
            // 就完全写不进去。真机 2026-11-28 的表现是：
            //   dpkg: error: error creating new backup file
            //   '/var/lib/dpkg/status-old': Permission denied
            // 之后 dpkg 永远停在 "was interrupted"，--configure -a 也修不回来。
            target.setWritable(true, false)
            target.setExecutable(true, false)
            continue
          }
          target.parentFile?.mkdirs()
          if (e.isSymbolicLink) {
            val rawLink = e.linkName ?: ""
            val normalized = rawLink.replace('\\', '/')
            val absolute =
                normalized.startsWith("/") ||
                    Regex("^[A-Za-z]:").containsMatchIn(normalized)
            val resolved =
                runCatching {
                  target.parentFile?.let { File(it, normalized).canonicalFile }
                }.getOrNull()
            if (absolute || resolved == null || !resolved.path.startsWith(stagingRoot)) {
              done += e.size.coerceAtLeast(0)
              continue
            }
            var linked = false
            runCatching {
              Files.deleteIfExists(target.toPath())
              Files.createSymbolicLink(target.toPath(), Paths.get(e.linkName))
              linked = true
            }
            if (!linked && e.size in 1 until (64L * 1024 * 1024)) {
              runCatching { tin.copyTo(target.outputStream()) }
            }
          } else {
            target.outputStream().use { out -> tin.copyTo(out) }
            target.setReadable(true, false)
            if ((e.mode and 0x40) != 0) target.setExecutable(true, false)
            if ((e.mode and 0x80) != 0) target.setWritable(true, false)
          }
          done += e.size.coerceAtLeast(0)
          val pct = ((done * 100) / total).toInt()
          if (pct != lastPct && pct % 10 == 0) {
            lastPct = pct
            emitQqExtract(pct / 100.0)
          }
        }
      }
      // DNS：Android 宿主没有 /etc/resolv.conf，写公共 DNS（探针实证）
      File(staging, "etc").mkdirs()
      File(staging, "etc/resolv.conf").writeText(
          "nameserver 223.5.5.5\nnameserver 119.29.29.29\n",
      )
      // Ubuntu apt 源（arm64 用 ubuntu-ports；http 有 GPG 签名校验，安全）。
      // ubuntu-base 精简镜像没装 ca-certificates，https 源握手会失败，故用 http。
      File(staging, "etc/apt/sources.list.d").mkdirs()
      File(staging, "etc/apt/sources.list.d/ubuntu.sources").writeText(
          "Types: deb\n" +
              "URIs: http://mirrors.tuna.tsinghua.edu.cn/ubuntu-ports\n" +
              "Suites: noble noble-updates noble-security\n" +
              "Components: main restricted universe multiverse\n" +
              "Signed-By: /usr/share/keyrings/ubuntu-archive-keyring.gpg\n",
      )
      File(staging, "etc/apt/sources.list").writeText("")
      // 原子换层
      qqRootfsDir().deleteRecursively()
      if (!staging.renameTo(qqRootfsDir())) {
        staging.copyRecursively(qqRootfsDir(), overwrite = true)
        staging.deleteRecursively()
      }
      qqMetaFile().writeText("{\"version\":\"$QQ_ROOTFS_VERSION\"}")
      emitQqExtract(1.0)
      promise.resolve(true)
    }
  }

  /** QQ rootfs 状态与一次性执行。 */
  @ReactMethod
  fun qqRuntimeInfo(promise: Promise) {
    val m = Arguments.createMap()
    m.putBoolean("ready", isQqReady())
    m.putString("version", QQ_ROOTFS_VERSION)
    val mb: Double = if (isQqReady()) dirSizeMb(qqRootfsDir()).toDouble() else -1.0
    m.putDouble("rootfsMb", mb)
    promise.resolve(m)
  }

  @ReactMethod
  fun removeQqRuntime(promise: Promise) {
    runAsync(promise) {
      val stopped =
          synchronized(sessionLock) {
            val results = sessions.keys.toList().map { stopSessionInternal(it) }
            if (results.all { it }) {
              qqLinuxDir().deleteRecursively()
              true
            } else {
              false
            }
          }
      promise.resolve(stopped)
    }
  }

  /** 目录大小（MB，粗算）。 */
  private fun dirSizeMb(dir: File): Long {
    return try {
      var n = 0L
      dir.walkTopDown().forEach { if (it.isFile) n += it.length() }
      n / (1024 * 1024)
    } catch (_: Throwable) {
      -1
    }
  }

  /** 在 QQ Ubuntu 里一次性执行（部署阶段用，非交互；stdin 接 /dev/null）。 */
  @ReactMethod
  fun execQq(cmd: String, timeoutMs: Double, promise: Promise) {
    runAsync(promise) {
      if (!isQqReady()) {
        promise.reject("E_SANDBOX", "QQ 沙箱未就绪（Ubuntu rootfs 未安装）")
        return@runAsync
      }
      qqTmpDir().mkdirs()
      qqHomeDir().mkdirs()
      val pb = buildQqProcess(cmd)
      pb.redirectInput(ProcessBuilder.Redirect.from(File("/dev/null")))
      pb.redirectErrorStream(false)
      val proc = pb.start()
      val outBuf = StringBuilder()
      val errBuf = StringBuilder()
      val outT = drain(proc.inputStream, outBuf)
      val errT = drain(proc.errorStream, errBuf)
      outT.start(); errT.start()
      val finished = proc.waitFor(timeoutMs.toLong(), TimeUnit.MILLISECONDS)
      if (!finished) {
        killTree(pidOf(proc), proc)
        outT.join(2000); errT.join(2000)
        val m = Arguments.createMap()
        m.putInt("code", -1)
        m.putString("stdout", outBuf.toString())
        m.putString("stderr", (errBuf.toString() + "\n[超时已终止]").trim())
        m.putBoolean("timedOut", true)
        promise.resolve(m)
        return@runAsync
      }
      outT.join(2000); errT.join(2000)
      val m = Arguments.createMap()
      m.putInt("code", proc.exitValue())
      m.putString("stdout", outBuf.toString())
      m.putString("stderr", errBuf.toString())
      m.putBoolean("timedOut", false)
      promise.resolve(m)
    }
  }

  /** 构造 QQ Ubuntu 里的 proot 进程（复用现有三件套环境变量）。 */
  private fun buildQqProcess(cmd: String): ProcessBuilder {
    val args = mutableListOf(
        prootBin().path,
        "-r", qqRootfsDir().path,
        "-0", "-w", "/root",
        "-b", "/dev", "-b", "/proc", "-b", "/sys",
        "-b", "${qqHomeDir().absolutePath}:/root/home",
    )
    val bindSdcard = File("/sdcard/Download")
    if (bindSdcard.exists()) {
      args.add("-b"); args.add("/sdcard/Download:/sdcard/Download")
    }
    // Android 宿主**没有 /dev/shm**（实测 `ls /dev/shm` → No such file or directory），
    // 而 `-b /dev` 会把宿主的 /dev 整个盖到容器里，于是容器内也没有 /dev/shm。
    // Linux QQ 是 Qt 应用，Qt 的 QSharedMemory 走 POSIX shm（/dev/shm），
    // 缺了它 QQ 会在初始化完成后静默崩溃——真机 2026-11-29 表现为
    // 「启动约 20 秒后 launcher.sh exit 1，会话无任何输出」。
    // 这里给它一个真实可写的目录，放在后面的 -b 覆盖掉 /dev 里的同名项。
    val shmDir = File(qqTmpDir(), "shm")
    shmDir.mkdirs()
    args.add("-b"); args.add("${shmDir.absolutePath}:/dev/shm")
    args.add("/bin/bash")
    args.add("-c")
    args.add(
        "export PATH=/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin; " +
            "export HOME=/root; " +
            // Ubuntu base 默认 C locale，Linux QQ / NapCat(Python) 处理中文路径、
            // 中文日志会乱码甚至报 locale 错。显式设 UTF-8。
            "export LANG=C.UTF-8 LC_ALL=C.UTF-8; " +
            "cd /root/home 2>/dev/null; $cmd",
    )
    val pb = ProcessBuilder(args)
    val env = pb.environment()
    env["LD_LIBRARY_PATH"] = nativeDir()
    env["PROOT_TMP_DIR"] = qqTmpDir().absolutePath
    // ⚠️ TMPDIR 必须是**容器内**路径。proot 会把容器路径翻译成宿主路径，
    // 但反过来不成立：这里塞宿主绝对路径（/data/user/0/.../qqbot/tmp），
    // 容器内进程拿到的就是它自己看不见的路径，mktemp 直接
    // "No such file or directory"。真机 2026-11-29 因此 xvfb-run 起不来，
    // NapCat 1 秒后 exit 1（日志：mktemp: failed to create directory via
    // template '/data/user/0/com.pocketpalai/files/qqbot/tmp/xvfb-run.XXXXXX'）。
    env["TMPDIR"] = "/tmp"
    env["PROOT_LOADER"] = loaderBin().absolutePath
    env["HOME"] = "/root"
    env["LANG"] = "C.UTF-8"
    env["LC_ALL"] = "C.UTF-8"
    return pb
  }

  /** 读取流到 StringBuilder（截 64KB）。 */
  private fun drain(input: java.io.InputStream, buf: StringBuilder): Thread = Thread {
    input.use { ins ->
      val bytes = ByteArray(4096)
      var total = 0
      while (true) {
        val n = ins.read(bytes)
        if (n < 0) break
        if (total < 65536) {
          buf.append(String(bytes, 0, n, Charsets.UTF_8))
          total += n
        }
      }
    }
  }

  @ReactMethod
  fun removeRuntime(promise: Promise) {
    runAsync(promise) {
      // sessions 表只保存 QQ/Ubuntu 长驻会话；Alpine 沙箱没有长驻会话，
      // 卸载 Alpine 时不能顺手停掉 QQ。
      val removed = linuxDir().deleteRecursively()
      promise.resolve(removed || !linuxDir().exists())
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
      // 同 startSession：TMPDIR 只能是容器内路径，宿主路径容器内不存在
      env["TMPDIR"] = "/tmp"
      env["PROOT_LOADER"] = loaderBin().absolutePath
      env["HOME"] = "/root"
      pb.redirectErrorStream(false)
      // ⚠️ stdin 必须接 /dev/null：grep/tail 等命令没给文件参数时会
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
        killTree(pidOf(proc), proc)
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

  // ── 长驻会话（NapCat / QQ 常驻）──

  /**
   * 起一个长驻会话。stdin 接 PIPE（可写），stdout/stderr 逐行 emit 事件。
   * 会话由原生层持有，App 进程活着它就活着 —— 不用 nohup/tmux 脱离
   * （proot 会话退出会杀全部子进程，必须留前台会话挂住）。
   */
  @ReactMethod
  fun startSession(sessionId: String, cmd: String, promise: Promise) {
    runAsync(promise) {
      if (!isQqReady()) {
        promise.reject("E_SANDBOX", "QQ 沙箱未就绪，无法启动会话")
        return@runAsync
      }
      // 幂等检查与写入必须在同一临界区。原来 containsKey 与 sessions[id]= 分在
      // 两个线程步骤，快速重复 startSession 会起两个 NapCat：后者覆盖表项，
      // 前者成孤儿（无法 stop）且抢同一 3001 端口 → WS 连不上假死。
      synchronized(sessionLock) {
        if (sessions.containsKey(sessionId)) {
          promise.resolve(true) // 已在跑就不重复起
          return@runAsync
        }
        qqTmpDir().mkdirs()
        qqHomeDir().mkdirs()
        try {
          val pb = buildQqProcess(cmd)
          // stdin 必须是 PIPE，才能扫码确认时写 y / 回车
          val proc = pb.start()
          val pid = pidOf(proc)
          val stdin = proc.outputStream
          val outT = streamToEvents(proc.inputStream, sessionId, "stdout")
          val errT = streamToEvents(proc.errorStream, sessionId, "stderr")
          outT.start(); errT.start()
          val session = Session(proc, pid, stdin, outT, errT, null)
          sessions[sessionId] = session
          // 独立线程等退出，回收会话表 + 报退出事件
          Thread {
            val code = try { proc.waitFor() } catch (_: Throwable) { -1 }
            session.exitCode = code
            // 与 start/stop 共用同一把锁：防止「新会话已 start 入表」被旧会话的
            // 退出回调误删（remove(key,value) 虽按值匹配，但锁内操作语义更清晰）。
            synchronized(sessionLock) { sessions.remove(sessionId, session) }
            // 进程退出后关闭 stdin、join 输出线程：否则 fd 泄漏，且末尾几行
            // 日志还没 emit 出来就被回收，用户看到日志"断尾"。
            try { stdin.close() } catch (_: Throwable) {}
            try { outT.join(1000) } catch (_: Throwable) {}
            try { errT.join(1000) } catch (_: Throwable) {}
            emitSessionExit(sessionId, code)
          }.start()
          promise.resolve(true)
        } catch (e: Throwable) {
          promise.reject("E_SESSION", e.message ?: "启动会话失败", e)
        }
      }
    }
  }

  /** 逐行把流内容 emit 成 onQqSessionOutput 事件。 */
  private fun streamToEvents(
      input: java.io.InputStream,
      sessionId: String,
      stream: String,
  ): Thread = Thread {
    try {
      input.bufferedReader(Charsets.UTF_8).use { reader ->
        var line: String?
        while (true) {
          line = reader.readLine() ?: break
          emitSessionOutput(sessionId, stream, line)
        }
      }
    } catch (_: Throwable) {
      /* 会话被停时读线程会异常，忽略 */
    }
  }

  /** 往会话 stdin 写内容（如扫码后的确认回车）。 */
  @ReactMethod
  fun writeStdin(sessionId: String, text: String, promise: Promise) {
    runAsync(promise) {
      val s = sessions[sessionId]
      if (s == null) {
        promise.resolve(false)
        return@runAsync
      }
      try {
        s.stdin.write(text.toByteArray(Charsets.UTF_8))
        s.stdin.flush()
        promise.resolve(true)
      } catch (_: Throwable) {
        promise.resolve(false)
      }
    }
  }

  /** 查会话是否还在跑。 */
  @ReactMethod
  fun querySession(sessionId: String, promise: Promise) {
    val m = Arguments.createMap()
    val s = sessions[sessionId]
    m.putBoolean("running", s != null && s.process.isAlive)
    m.putInt("pid", s?.pid ?: -1)
    promise.resolve(m)
  }

  /** 停会话：SIGKILL 整棵进程树（proot 的 tracee 不杀会变孤儿）。 */
  @ReactMethod
  fun stopSession(sessionId: String, promise: Promise) {
    runAsync(promise) {
      promise.resolve(stopSessionInternal(sessionId))
    }
  }

  private fun stopSessionInternal(sessionId: String): Boolean {
    // 与 startSession 共用锁：避免「正要停旧会话」与「检查后起新会话」交错，
    // 造成新会话起来后旧会话才被 remove 从而漏杀。
    return synchronized(sessionLock) {
      val s = sessions[sessionId] ?: return@synchronized true
      // pid=-1（低版本无 Process.pid()）时必须把进程句柄传进去兜底强杀，
      // 否则 killTree 空转、proot tracee 残留继续占 3001，stopSession 假成功。
      killTree(s.pid, s.process)
      try { s.stdin.close() } catch (_: Throwable) {}
      try { s.process.destroy() } catch (_: Throwable) {}
      val stopped =
          try {
            s.process.waitFor(2, TimeUnit.SECONDS)
            !s.process.isAlive
          } catch (_: InterruptedException) {
            Thread.currentThread().interrupt()
            !s.process.isAlive
          }
      // 停止失败时保留句柄，重试才能继续杀同一进程，不能第二次假成功。
      if (stopped) {
        sessions.remove(sessionId, s)
      }
      stopped
    }
  }

  private fun emitSessionOutput(sessionId: String, stream: String, data: String) {
    try {
      val args = Arguments.createMap()
      args.putString("sessionId", sessionId)
      args.putString("stream", stream)
      args.putString("data", data)
      reactContext
          .getJSModule(
              com.facebook.react.modules.core.DeviceEventManagerModule
                  .RCTDeviceEventEmitter::class.java,
          )
          .emit("onQqSessionOutput", args)
    } catch (_: Throwable) {}
  }

  private fun emitSessionExit(sessionId: String, code: Int) {
    try {
      val args = Arguments.createMap()
      args.putString("sessionId", sessionId)
      args.putInt("exitCode", code)
      reactContext
          .getJSModule(
              com.facebook.react.modules.core.DeviceEventManagerModule
                  .RCTDeviceEventEmitter::class.java,
          )
          .emit("onQqSessionExit", args)
    } catch (_: Throwable) {}
  }

  private fun emitQqExtract(progress: Double) {
    try {
      val args = Arguments.createMap()
      args.putDouble("progress", progress)
      reactContext
          .getJSModule(
              com.facebook.react.modules.core.DeviceEventManagerModule
                  .RCTDeviceEventEmitter::class.java,
          )
          .emit("onQqBoxExtract", args)
    } catch (_: Throwable) {}
  }

  /**
   * 取本次 exec 的 proot 进程 pid。
   * 低版本（minSdk 24）没有 Process.pid() 时返回 -1，由 killTree 用传入的
   * Process 句柄 destroyForcibly 兜底。绝不在这里用 findProotPids().firstOrNull()
   * 猜 pid——多 proot 并发时取的可能是别的会话，killTree 会杀错进程，
   * 目标 NapCat 存活继续占 3001，表现为「stopSession 返回 true 但机器人没停」。
   */
  private fun pidOf(proc: Process): Int {
    return try {
      val m = proc.javaClass.getMethod("pid")
      (m.invoke(proc) as Number).toInt()
    } catch (_: Throwable) {
      -1
    }
  }

  /**
   * SIGKILL 整棵进程树。fallbackProc 用于 pid<=0（低版本无 Process.pid()）时
   * 兜底：至少强杀顶层进程，绝不因拿不到 pid 就直接 return 导致进程泄漏占端口。
   */
  private fun killTree(rootPid: Int, fallbackProc: Process? = null) {
    if (rootPid <= 0) {
      try { fallbackProc?.destroyForcibly() } catch (_: Throwable) {}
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
