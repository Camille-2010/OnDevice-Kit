package com.pocketpal

import com.facebook.react.ReactPackage
import com.facebook.react.bridge.NativeModule
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.uimanager.ViewManager

/** 注册 WallpaperBlurModule（磨砂壁纸预模糊缓存，见 WallpaperBlurModule.kt）。 */
class WallpaperBlurPackage : ReactPackage {
  override fun createViewManagers(
      reactContext: ReactApplicationContext
  ): List<ViewManager<*, *>> = emptyList()

  override fun createNativeModules(
      reactContext: ReactApplicationContext
  ): List<NativeModule> = listOf<NativeModule>(WallpaperBlurModule(reactContext))
}
