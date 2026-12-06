package com.pocketpal

import android.content.ContentValues
import android.content.Intent
import android.net.Uri
import android.os.Build
import android.os.Environment
import android.os.ParcelFileDescriptor
import android.provider.MediaStore
import android.provider.OpenableColumns
import android.provider.Settings
import android.system.Os
import com.facebook.react.bridge.Promise
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.module.annotations.ReactModule
import com.pocketpal.specs.NativeContentUriSpec
import java.io.File
import java.io.FileNotFoundException
import java.io.FileOutputStream

/**
 * content:// → 文件描述符桥接。
 *
 * 让「直接引用外部模型文件」成为可能：用户在文件管理器选中的 .gguf 拿到的是
 * `content://` 虚拟 URI，llama.cpp 不认；但它由某个 provider 支撑，内核层面
 * 本来就是一个可读、可 mmap 的文件描述符。这里用 ContentResolver 打开只读
 * fd，把 `/proc/self/fd/<fd>` 交给 llama.cpp —— 全程零拷贝，不占 App 存储。
 *
 * fd 的生命周期由这里的 PFD 缓存表兜住：只有持久的 ParcelFileDescriptor
 * 存在，fd 才不会被关闭，`/proc/self/fd/N` 才有效。
 */
@ReactModule(name = NativeContentUriSpec.NAME)
class ContentUriModule(reactContext: ReactApplicationContext) :
    NativeContentUriSpec(reactContext) {

  /** uri -> 已打开的只读 PFD。必须持有，否则 fd 关闭后路径失效。 */
  private val handles = HashMap<String, ParcelFileDescriptor>()

  private fun resolver() = reactApplicationContext.contentResolver

  override fun getName(): String = NativeContentUriSpec.NAME

  override fun openFd(uri: String, promise: Promise) {
    synchronized(handles) {
      handles[uri]?.let {
        promise.resolve(it.fd)
        return
      }
    }
    try {
      val pfd =
          resolver()
              .openFileDescriptor(Uri.parse(uri), "r")
              ?: throw FileNotFoundException("openFileDescriptor returned null: $uri")
      // 失败时不要留下半开的句柄
      val dup =
          try {
            pfd
          } catch (e: Throwable) {
            try {
              pfd.close()
            } catch (_: Throwable) {
            }
            throw e
          }
      synchronized(handles) { handles[uri] = dup }
      promise.resolve(dup.fd)
    } catch (e: Throwable) {
      promise.reject("E_OPEN_URI", "无法打开 $uri: ${e.message}", e)
    }
  }

  override fun queryName(uri: String, promise: Promise) {
    try {
      val cursor =
          resolver().query(Uri.parse(uri), arrayOf(OpenableColumns.DISPLAY_NAME), null, null, null)
      cursor?.use {
        if (it.moveToFirst()) {
          val idx = it.getColumnIndex(OpenableColumns.DISPLAY_NAME)
          if (idx >= 0) {
            val name = it.getString(idx)
            promise.resolve(name ?: "")
            return
          }
        }
      }
      promise.resolve("")
    } catch (e: Throwable) {
      promise.reject("E_QUERY_NAME", e.message, e)
    }
  }

  override fun querySize(uri: String, promise: Promise) {
    try {
      val cursor =
          resolver().query(Uri.parse(uri), arrayOf(OpenableColumns.SIZE), null, null, null)
      cursor?.use {
        if (it.moveToFirst()) {
          val idx = it.getColumnIndex(OpenableColumns.SIZE)
          if (idx >= 0 && !it.isNull(idx)) {
            promise.resolve(it.getLong(idx))
            return
          }
        }
      }
      promise.resolve(0)
    } catch (e: Throwable) {
      promise.reject("E_QUERY_SIZE", e.message, e)
    }
  }

  /**
   * 直接引用外部模型的零拷贝正解：All Files Access 授权后，把 content:// fd
   * readlink 成底层真实路径（如 /storage/3937-3132/model.gguf，含 USB OTG 卷），
   * llama.cpp 直接 open + mmap —— 不经过 /proc/self/fd 的二次 open，
   * 也就不会触发 Android 13+ scoped storage 的 EACCES。
   *
   * 路径跨重启稳定，比 fd 路径更可靠。没有授权或路径不可读时返回空串，
   * 调用方回落到 fd 方案 / 复制方案。
   */
  override fun resolveRealPath(uri: String, promise: Promise) {
    try {
      val pfd =
          resolver()
              .openFileDescriptor(Uri.parse(uri), "r")
              ?: throw FileNotFoundException("openFileDescriptor returned null: $uri")
      val path =
          try {
            Os.readlink("/proc/self/fd/${pfd.fd}")
          } finally {
            try {
              pfd.close()
            } catch (_: Throwable) {}
          }
      // /proc/ 开头的 readlink 结果（管道/memfd 等）不是普通文件，交出去也没用
      if (path.isEmpty() || path.startsWith("/proc/")) {
        promise.resolve("")
        return
      }
      // App 进程直接能读 → 返回原路径
      if (File(path).canRead()) {
        promise.resolve(path)
        return
      }
      // 2026-11-12 修复 Android 10 兼容:readlink 在部分 Android 10 设备上
      // 返回底层路径 /data/media/{userId}/…（FUSE 挂载之前的真实路径），
      // App 进程对它没有直接读权限 → canRead() = false。
      // 映射为 FUSE 挂载路径 /storage/emulated/{userId}/… 后即可读。
      val mediaMapped = path.replaceFirst(
          "^/data/media/(\\d+)/".toRegex(), "/storage/emulated/$1/")
      if (mediaMapped != path && File(mediaMapped).canRead()) {
        promise.resolve(mediaMapped)
        return
      }
      // 两条路径都不可读——仍返回映射后的路径：子进程与 App 同 UID，
      // FUSE 视图在子进程的 mount namespace 中同样可达
      promise.resolve(mediaMapped.ifEmpty { path })
    } catch (e: Throwable) {
      promise.reject("E_RESOLVE_PATH", "解析真实路径失败 $uri: ${e.message}", e)
    }
  }

  /** 是否已拥有「所有文件访问」权限（Android 11+；以下版本恒 true）。 */
  override fun isAllFilesAccessGranted(promise: Promise) {
    promise.resolve(
        if (android.os.Build.VERSION.SDK_INT >= android.os.Build.VERSION_CODES.R) {
          Environment.isExternalStorageManager()
        } else {
          true
        })
  }

  /**
   * 把 content:// 文件复制到应用可写的真实路径（2026-11-15 磁盘推理挂载用，
   * 见 NativeContentUri.ts 的 spec 注释）：无「所有文件访问」权限时，
   * SAF 导入的模型子进程读不到（/proc/self/fd 只在本进程有效）——
   * 复制成真实文件后子进程才能 open。后台线程流式 1MiB 分块拷贝。
   */
  override fun copyContentUriToFile(uri: String, destPath: String, promise: Promise) {
    Thread {
      var pfd: ParcelFileDescriptor? = null
      var ins: java.io.InputStream? = null
      var fos: FileOutputStream? = null
      val dest = File(destPath)
      try {
        pfd =
            resolver().openFileDescriptor(Uri.parse(uri), "r")
                ?: throw FileNotFoundException("openFileDescriptor returned null: $uri")
        dest.parentFile?.mkdirs()
        ins = ParcelFileDescriptor.AutoCloseInputStream(pfd)
        fos = FileOutputStream(dest)
        val buf = ByteArray(1 shl 20)
        var n: Int
        while (ins.read(buf).also { n = it } != -1) {
          fos.write(buf, 0, n)
        }
        fos.flush()
        fos.fd.sync()
        promise.resolve(dest.absolutePath)
      } catch (e: Throwable) {
        try {
          dest.delete()
        } catch (_: Exception) {
        }
        promise.reject("E_COPY_TO_FILE", "复制失败 $uri: ${e.message}", e)
      } finally {
        try {
          ins?.close()
        } catch (_: Exception) {
        }
        try {
          fos?.close()
        } catch (_: Exception) {
        }
      }
    }.start()
  }

  /**
   * 跳转系统「所有文件访问」授权页。用户勾选回来后，再调
   * isAllFilesAccessGranted / resolveRealPath 生效。这里无法得知勾选结果，
   * 由 JS 侧在 onResume 后重新探测。
   */
  override fun requestAllFilesAccess(promise: Promise) {
    try {
      val ctx = reactApplicationContext
      val intent =
          Intent(
                  Settings.ACTION_MANAGE_APP_ALL_FILES_ACCESS_PERMISSION,
                  Uri.parse("package:${ctx.packageName}"))
              .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
      ctx.startActivity(intent)
      promise.resolve(true)
    } catch (e: Throwable) {
      try {
        // 部分 ROM 不认带 package uri 的精确跳转，退到全局授权页
        val fallback =
            Intent(Settings.ACTION_MANAGE_ALL_FILES_ACCESS_PERMISSION)
                .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
        reactApplicationContext.startActivity(fallback)
        promise.resolve(true)
      } catch (e2: Throwable) {
        promise.reject("E_REQUEST_AFA", e2.message, e2)
      }
    }
  }

  /**
   * 把本地图片写入系统相册（MediaStore），返回 content:// URI。
   *
   * Android 10+ 用 RELATIVE_PATH 直接进 Pictures/OnDeviceKit，自己插入的媒体
   * 不需要任何存储权限，也不依赖「所有文件访问」；写入后置 IS_PENDING=0 才
   * 让相册可见。10 以下退化成直接 insert + 拷贝（仍由 MediaStore 建条目）。
   */
  override fun saveImageToGallery(path: String, promise: Promise) {
    try {
      val file = File(path)
      if (!file.exists() || file.length() == 0L) {
        promise.reject("E_NOT_FOUND", "图片不存在或为空：$path")
        return
      }
      // 按扩展名选 MIME：二维码是 PNG，写死 image/jpeg 会让相册元数据与实际
      // 字节不符（部分机型缩略图解析异常）。默认仍 jpeg，兼容原有 jpg 调用方。
      val mime =
          if (file.name.endsWith(".png", ignoreCase = true)) "image/png" else "image/jpeg"
      val values =
          ContentValues().apply {
            put(MediaStore.Images.Media.DISPLAY_NAME, file.name)
            put(MediaStore.Images.Media.MIME_TYPE, mime)
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
              put(MediaStore.Images.Media.RELATIVE_PATH, "Pictures/OnDeviceKit")
              put(MediaStore.Images.Media.IS_PENDING, 1)
            }
          }
      val res = resolver()
      val uri =
          res.insert(MediaStore.Images.Media.EXTERNAL_CONTENT_URI, values)
              ?: throw IllegalStateException("MediaStore insert 返回 null")
      res.openOutputStream(uri)?.use { out -> file.inputStream().use { it.copyTo(out) } }
          ?: throw IllegalStateException("无法打开 MediaStore 输出流")
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
        val done = ContentValues().apply { put(MediaStore.Images.Media.IS_PENDING, 0) }
        res.update(uri, done, null, null)
      }
      promise.resolve(uri.toString())
    } catch (e: Throwable) {
      promise.reject("E_SAVE_GALLERY", e.message, e)
    }
  }

  override fun releaseFd(uri: String, promise: Promise) {
    val pfd = synchronized(handles) { handles.remove(uri) }
    promise.resolve(closeQuietly(pfd))
  }

  override fun releaseAll(promise: Promise) {
    val all = synchronized(handles) { handles.values.toList().also { handles.clear() } }
    var anyClosed = false
    all.forEach { if (closeQuietly(it)) anyClosed = true }
    promise.resolve(anyClosed)
  }

  private fun closeQuietly(pfd: ParcelFileDescriptor?): Boolean {
    if (pfd == null) return false
    return try {
      pfd.close()
      true
    } catch (_: Throwable) {
      false
    }
  }
}