package com.pocketpal

import cn.jpush.android.service.JCommonService

/**
 * 极光推送核心服务（JPush 6.x 要求 App 自行声明）。
 * 必须继承 cn.jpush.android.service.JCommonService，并在 AndroidManifest 中
 * 以 android:process=":pushcore" + intent-filter(cn.jiguang.user.service.action) 声明。
 */
class PocketPalJCommonService : JCommonService()
