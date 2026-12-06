package com.pocketpal

/**
 * 进程内 MNN SD 推理桥（libsdmnnjni.so）。
 *
 * 为什么进程内而不是子进程：MNN 的 OpenCL 后端需要 dlopen("libOpenCL.so")
 * 并加载 Mali 驱动（/vendor/lib64/egl/libGLES_mali.so）。从 App fork+exec
 * 的子进程落在 linker default namespace，该 namespace 的 permitted paths
 * 不含 /vendor/lib64/egl —— 驱动加载必然失败，clGetPlatformIDs=-1001，
 * OpenCL 永远起不来（真机 MT6983/Mali-G710 探针实证）。App 主进程
 * （zygote classloader namespace，vendor 公共库机制完整）没有这个限制。
 *
 * C++ 侧实现见 src/main/jni/src/sd_mnn_jni.cpp；错误码约定也在那边。
 */
object SdMnnJni {

    interface ProgressSink {
        fun onProgress(pct: Int)
    }

    /** so 是否就位（e2e/正式包都随 APK 打包；缺失只可能是构建配置被破坏）。 */
    val available: Boolean by lazy {
        try {
            System.loadLibrary("sdmnnjni")
            true
        } catch (t: Throwable) {
            false
        }
    }

    /**
     * OpenCL 可用性前置探测。返回以 "OK" 开头 = 平台枚举成功（附平台数）；
     * 否则返回失败描述（dlopen/dlsym/getPlatform 的具体错误）。
     */
    external fun probeOpenCL(): String

    /**
     * 阻塞直至推理完成。返回 0 = 成功（outPath 已写盘），负数 = 错误码
     * （-10 BUSY / -20 createDiffusion 失败 / -21 load 失败 / -22 run 失败 /
     * -30, -31 异常）。进度经 [sink] 回调（同一线程）。
     */
    external fun generate(
        modelDir: String,
        outPath: String,
        prompt: String,
        steps: Int,
        seed: Int,
        useGpu: Boolean,
        sink: ProgressSink?,
    ): Int
}
