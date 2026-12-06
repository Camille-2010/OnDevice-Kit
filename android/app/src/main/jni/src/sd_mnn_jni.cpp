// 磁盘/图像生成 · 进程内 MNN SD 推理桥（libsdmnnjni.so）。
//
// 为什么进程内而不是子进程：MNN 的 OpenCL 后端需要 dlopen("libOpenCL.so")
// （vendor 公共库）并进一步加载 Mali 驱动（/vendor/lib64/egl/ 下的
// libGLES_mali.so）。从 App fork+exec 出来的子进程落在 linker 的
// default namespace，该 namespace 的 permitted paths 不含
// /vendor/lib64/egl —— 驱动加载必然失败（"not accessible for the
// namespace (default)"，真机 MT6983/Mali-G710 探针实证），clGetPlatformIDs
// 返回 -1001，OpenCL 永远起不来。而 App 主进程（zygote 的 classloader
// namespace，vendor 公共库机制完整）dlopen libOpenCL.so 是云音乐等大量
// App 验证过的成功路径。
//
// 依赖：单体 libMNN.so（jniLibs，CMake 里以 IMPORTED 引入），其中导出
// MNN::DIFFUSION::Diffusion::createDiffusion / load / run（符号已验证）。
//
// 线程模型：Kotlin 侧在工作线程调用 generate（阻塞至完成）；进度回调
// 经同一 JNI 线程同步回调 ProgressSink.onProgress。取消语义：v1 不中断
// 原生计算（Diffusion API 无取消入口），JS「停止」置位 cancelRequested
// 后 Kotlin 在 run 返回时按 CANCELLED 处理。
#include <jni.h>
#include <dlfcn.h>
#include <android/log.h>

#include <atomic>
#include <string>
#include <exception>
#include <cstdlib>

#include <MNN/expr/Expr.hpp>
#include "diffusion/stable_diffusion.hpp"

#define LOG_TAG "SdMnn"
#define ALOGI(...) __android_log_print(ANDROID_LOG_INFO, LOG_TAG, __VA_ARGS__)
#define ALOGE(...) __android_log_print(ANDROID_LOG_ERROR, LOG_TAG, __VA_ARGS__)

using namespace MNN::DIFFUSION;

namespace {
std::atomic<bool> g_busy(false);

// 错误码约定（与 Kotlin 侧文档同步）：
//   0   成功（outPath 已写盘）
//   -10 BUSY（已有一次原生推理在跑）
//   -20 createDiffusion 失败
//   -21 load() 失败
//   -22 run() 失败
//   -30 C++ 异常
jstring makeString(JNIEnv* env, const std::string& s) {
  return env->NewStringUTF(s.c_str());
}
}  // namespace

extern "C" JNIEXPORT jstring JNICALL
Java_com_pocketpal_SdMnnJni_probeOpenCL(JNIEnv* env, jobject /*thiz*/) {
  std::string report;
  // 让 MNN 静态编译的 Khronos ICD loader 直接用 MTK shim（libOpenCL.so 导出
  // clIcdGetPlatformIDsKHR，是合法 ICD 实现），跳过它自带的驱动路径枚举——
  // 那个枚举会去 dlopen /system/lib64/egl/libGLES_mali.so 等固定路径，
  // 在 App 的 linker namespace 里必然失败（-1001）。shim 在本进程已实测
  // 枚举成功（clGetPlatformIDs=0 num=1）。App 子进程/独立二进制走不通，
  // 这是进程内方案的第二个关键理由。
  //
  // ⚠️ setenv 必须在 dlopen 之后：shim 的静态初始化会读这个 env 并尝试
  // 递归加载自己，先设后加载 = probe 直接挂死（真机实证）。
  dlerror();
  void* h = dlopen("libOpenCL.so", RTLD_NOW | RTLD_LOCAL);
  if (h == nullptr) {
    const char* e = dlerror();
    report = std::string("dlopen FAIL: ") + (e ? e : "unknown");
    ALOGE("%s", report.c_str());
    return makeString(env, report);
  }
  setenv("OCL_ICD_FILENAMES", "/vendor/lib64/libOpenCL.so", 1);
  report = "dlopen OK; ";
  dlerror();
  using GetPlatformIDsFn = int (*)(unsigned, void**, unsigned*);
  auto getPlatformIDs =
      reinterpret_cast<GetPlatformIDsFn>(dlsym(h, "clGetPlatformIDs"));
  const char* symErr = dlerror();
  if (getPlatformIDs == nullptr || symErr != nullptr) {
    report += std::string("dlsym FAIL: ") + (symErr ? symErr : "unknown");
  } else {
    void* ids[4] = {nullptr, nullptr, nullptr, nullptr};
    unsigned num = 0;
    int err = getPlatformIDs(4, ids, &num);
    char buf[96];
    snprintf(buf, sizeof(buf), "clGetPlatformIDs=%d num=%u", err, num);
    report += buf;
  }
  ALOGI("%s", report.c_str());
  return makeString(env, report);
}

extern "C" JNIEXPORT jint JNICALL
Java_com_pocketpal_SdMnnJni_generate(JNIEnv* env, jobject /*thiz*/,
                                       jstring jModelDir, jstring jOutPath,
                                       jstring jPrompt, jint steps, jint seed,
                                       jboolean useGpu, jobject progressSink) {
  if (g_busy.exchange(true)) {
    return -10;
  }

  const char* modelDirC = env->GetStringUTFChars(jModelDir, nullptr);
  const char* outPathC = env->GetStringUTFChars(jOutPath, nullptr);
  const char* promptC = env->GetStringUTFChars(jPrompt, nullptr);
  const std::string modelDir = modelDirC ? modelDirC : "";
  const std::string outPath = outPathC ? outPathC : "";
  const std::string prompt = promptC ? promptC : "";
  env->ReleaseStringUTFChars(jModelDir, modelDirC);
  env->ReleaseStringUTFChars(jOutPath, outPathC);
  env->ReleaseStringUTFChars(jPrompt, promptC);

  jclass sinkCls = progressSink ? env->GetObjectClass(progressSink) : nullptr;
  jmethodID onProgress =
      sinkCls ? env->GetMethodID(sinkCls, "onProgress", "(I)V") : nullptr;

  Diffusion* diff = nullptr;
  jint result = 0;
  try {
    diff = Diffusion::createDiffusion(modelDir, STABLE_DIFFUSION_1_5,
                                      useGpu ? MNN_FORWARD_OPENCL
                                             : MNN_FORWARD_CPU,
                                      0 /* memory_mode: 省内存 */);
    if (diff == nullptr) {
      ALOGE("createDiffusion returned null");
      result = -20;
    } else {
      ALOGI("load begin (backend=%s)", useGpu ? "OpenCL" : "CPU");
      if (!diff->load()) {
        ALOGE("diffusion load() failed");
        result = -21;
      } else {
        ALOGI("load done, run begin (steps=%d seed=%d)", steps, seed);
        auto cb = [&](int pct) {
          if (progressSink != nullptr && onProgress != nullptr) {
            env->CallVoidMethod(progressSink, onProgress, static_cast<jint>(pct));
            if (env->ExceptionCheck() == JNI_TRUE) {
              env->ExceptionDescribe();
              env->ExceptionClear();
            }
          }
        };
        if (!diff->run(prompt, outPath, steps, seed, cb)) {
          ALOGE("diffusion run() failed");
          result = -22;
        } else {
          ALOGI("run done, image written to %s", outPath.c_str());
        }
      }
    }
  } catch (const std::exception& e) {
    ALOGE("C++ exception: %s", e.what());
    result = -30;
  } catch (...) {
    ALOGE("unknown C++ exception");
    result = -31;
  }
  delete diff;  // 虚析构，释放模型与 GPU buffer
  g_busy = false;
  return result;
}
