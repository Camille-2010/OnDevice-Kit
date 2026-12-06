# PocketPal application CMake.
#
# Why this file exists at all: dropping `externalNativeBuild.cmake.path`
# in build.gradle disables the React Native plugin's auto-injection of
# its default-app-setup CMakeLists, so we own the `appmodules` library
# from here on. The `include(...)` below is what keeps autolinking,
# TurboModule registration, and prefab linkage to libreactnative.so
# working — i.e. it's what makes the app boot.
#
# Why our extra source lives in a subdirectory: RN's template at
# default-app-setup/ReactNative-application.cmake does
# `file(GLOB *.cpp)` non-recursively in this directory, treating the
# presence of any *.cpp here as "user owns OnLoad.cpp too." Keeping
# `hardware_info.cpp` under src/ leaves that glob empty so the upstream
# default-app-setup/OnLoad.cpp (PlatformConstants + autolinked
# TurboModules + Fabric registry) keeps being picked up. We then add
# our source explicitly via `target_sources` after the include.
# Net effect: no vendored Meta code, nothing to resync on RN bumps.

cmake_minimum_required(VERSION 3.13)

# Library name expected by RN; do not rename — SoLoader maps it at startup.
project(appmodules)

include(${REACT_ANDROID_DIR}/cmake-utils/ReactNative-application.cmake)

target_sources(${CMAKE_PROJECT_NAME} PRIVATE src/hardware_info.cpp)

find_library(log-lib log)
target_link_libraries(${CMAKE_PROJECT_NAME} ${log-lib})

# ── SD MNN 进程内推理桥（libsdmnnjni.so）────────────────────────────────
# 进程内调用单体 libMNN.so 的 Diffusion C++ API，替代旧的「子进程跑
# libdiffusion_demo.so」方案。为什么必须进程内：MNN 的 OpenCL 后端要
# dlopen("libOpenCL.so") 并进一步加载 Mali 驱动（/vendor/lib64/egl/
# libGLES_mali.so）。App fork+exec 出的子进程落在 linker default
# namespace，permitted paths 不含 /vendor/lib64/egl —— 驱动加载必然
# 失败（真机 MT6983/Mali-G710 探针实证 "not accessible for the
# namespace (default)"，clGetPlatformIDs=-1001）。App 主进程（zygote
# classloader namespace，vendor 公共库机制完整）没有这个限制。
set(SDMNN_MNN_INC ${CMAKE_CURRENT_SOURCE_DIR}/../cpp/sdmnn/mnn-include)
set(SDMNN_DIFF_INC ${CMAKE_CURRENT_SOURCE_DIR}/../cpp/sdmnn/diffusion-include)
add_library(sdmnnjni SHARED src/sd_mnn_jni.cpp)
target_include_directories(sdmnnjni PRIVATE ${SDMNN_MNN_INC} ${SDMNN_DIFF_INC})
add_library(mnn_prebuilt SHARED IMPORTED)
set_target_properties(mnn_prebuilt PROPERTIES IMPORTED_LOCATION
    ${CMAKE_CURRENT_SOURCE_DIR}/../jniLibs/${ANDROID_ABI}/libMNN.so)
# libOpenCL：链接设备 vendor shim 的副本只为引入 DT_NEEDED（SONAME
# libOpenCL.so），运行时由 linker 按 vendor 公共库机制加载真实现
# （/vendor/lib64/libOpenCL.so）；副本本身绝不打包。机制与 sd-cli 相同。
add_library(opencl_shim SHARED IMPORTED)
set_target_properties(opencl_shim PROPERTIES IMPORTED_LOCATION
    ${CMAKE_CURRENT_SOURCE_DIR}/../cpp/sdmnn/libOpenCL_vendor.so)
target_link_libraries(sdmnnjni mnn_prebuilt opencl_shim android log)
