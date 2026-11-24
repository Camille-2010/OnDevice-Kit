// Navigation route names
export const ROUTES = {
  // Main app routes
  CHAT: 'Chat',
  VISION: 'Vision',
  VISION_MODELS: 'VisionModels',
  IMAGE_GEN: 'ImageGen',
  /** 模型扩展坞的独立对话页（隐藏于侧边栏） */
  DOCK_CHAT: 'DockChat',
  /** 模型扩展坞 · 密钥管理：按模型逐项配置 BYOK 密钥（隐藏于侧边栏） */
  MODEL_DOCK_KEYS: 'ModelDockKeys',
  /** 模型扩展坞 · 多引擎路由：集中展示各厂家卡片并可切换当前模型（隐藏于侧边栏） */
  MODEL_DOCK_ENGINES: 'ModelDockEngines',
  VOICE: 'Voice',
  VOICE_CHANGE: 'VoiceChange',
  MODELS: 'Models',
  /** 下载管理：统一管控所有已下载的本地模型（对话/视觉/语音等） */
  DOWNLOADS: 'Downloads',
  PALS: 'Pals (experimental)',
  BENCHMARK: 'Benchmark',
  SETTINGS: 'Settings',
  APP_INFO: 'App Info',
  /** 个人资料页（头像 / 名字 / 简介 / 用户名 / 邮箱，为云端账号打底） */
  ACCOUNT_PROFILE: 'AccountProfile',
  /** 通知页（云端消息 / 极光推送，当前为占位空态） */
  NOTIFICATIONS: 'Notifications',
  /** 通知详情页：完整展示一条应用内消息（从通知页卡片点入） */
  NOTIFICATION_DETAIL: 'NotificationDetail',
  /** 使用说明列表页：21 张卡片，从通知页置顶卡进入 */
  USER_GUIDE: 'UserGuide',
  /** 使用说明详情页：某一张卡片的完整手把手步骤 */
  USER_GUIDE_DETAIL: 'UserGuideDetail',
  /** 应用内服务条款页（关于页底部的「服务条款」入口） */
  TERMS: 'Terms',
  /** 个人信息收集清单页（关于页「个人信息收集清单」入口） */
  PERSONAL_INFO: 'PersonalInfo',

  // Dev tools route. Only available in debug mode.
  DEV_TOOLS: 'Dev Tools',

  // E2E-only deep-link-driven matrix runner. Hidden from drawer sidebar via
  // drawerItemStyle:{display:'none'}; reachable only by the deep link
  // pocketpal://e2e/benchmark in the e2e flavor build. The URL prefix,
  // matcher, and autostart parser live in src/__automation__/benchmarkRoute
  // so the automation protocol stays inside the __automation__ boundary.
  BENCHMARK_RUNNER: 'BenchmarkRunner',

  // Onboarding stack routes (mounted via OnboardingStack when
  // uiStore.hasCompletedOnboarding is false; see App.tsx SwitchPoint).
  ONBOARDING: {
    SPLASH: 'OnboardingSplash',
    STEP_1: 'Onboarding1',
    STEP_2: 'Onboarding2',
    STEP_3: 'Onboarding3',
    STEP_4: 'Onboarding4',
    STEP_5: 'Onboarding5',
  } as const,
} as const;
