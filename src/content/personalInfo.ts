/**
 * 「个人信息收集清单」文案。
 *
 * 内容必须与代码实际行为一致，不能照抄模板：
 *   · 本应用不读取通讯录 / 短信 / 通话记录 / 精确位置 / 已安装应用列表
 *     （对应权限已在 AndroidManifest 里 tools:node="remove" 剔除）；
 *   · 对话、生成内容、导入的模型只存本机，不做自动上传；
 *   · 云端仅同步账号资料（邮箱 / 用户名 / 昵称 / 头像 / 简介），需用户主动登录；
 *   · 诊断日志只在用户主动「生成并发送」时离开设备。
 * 若后续新增上传或 SDK，请同步改这里。
 */

export interface InfoRow {
  key: string;
  title: string;
  /** 一句话摘要，列表折叠时显示 */
  summary: string;
  /** 展开后的明细：收集项 / 用途 / 存储位置 */
  details: string[];
}

export interface PersonalInfoContent {
  title: string;
  intro: string;
  collectedLabel: string;
  collected: InfoRow[];
  sdkLabel: string;
  sdks: InfoRow[];
  footer: string;
  termsLink: string;
}

const zh: PersonalInfoContent = {
  title: '个人信息收集清单',
  intro:
    '以下说明本应用当前版本实际收集或处理的信息类型。点击条目可查看用途与保存位置；未列出的类别不在本应用的业务范围内，不会主动读取。',
  collectedLabel: '收集的信息类型',
  collected: [
    {
      key: 'account',
      title: '账号与身份信息',
      summary: '邮箱、用户名、昵称、头像、个人简介（仅登录后）',
      details: [
        '收集内容：邮箱、用户名、昵称、头像、个人简介。',
        '用途：登录云端账号、在「我的」与 Pals 广场展示你的资料、换设备后恢复资料。',
        '保存位置：腾讯云开发（国内节点）；未登录时这些资料只存在于本机。',
      ],
    },
    {
      key: 'device',
      title: '设备与运行信息',
      summary: '机型、系统版本、内存、应用版本（用于本地推理与跑分）',
      details: [
        '收集内容：设备型号、系统版本、CPU 架构、内存大小、应用版本、界面风格与语言。',
        '用途：判断可运行多大的模型、给出默认推理参数、生成跑分结果。',
        '保存位置：仅本机。只有你主动「分享成绩」且该功能在当前版本可用时，才会连同成绩一起上传。',
      ],
    },
    {
      key: 'content',
      title: '应用内容',
      summary: '对话、生成的图片与音频、导入的模型（仅本机）',
      details: [
        '收集内容：你输入的对话、模型输出、生成的图片/音频、导入的模型文件与设置项。',
        '用途：在本机完成推理、展示历史记录、导出你选择的内容。',
        '保存位置：仅本机应用私有目录，不自动上传；导出、分享时由你决定去向。',
      ],
    },
    {
      key: 'media',
      title: '媒体与本地能力',
      summary: '相机、相册、麦克风、文件（按需授权）',
      details: [
        '相机：拍照后做图像识别。',
        '相册：选择图片做识别/增强，或把生成结果保存到相册。',
        '麦克风：语音输入、语音生成/克隆相关功能。',
        '文件：导入模型、导出记录。',
        '以上权限均在你使用对应功能时申请，可随时在系统设置中关闭。',
      ],
    },
    {
      key: 'diagnostics',
      title: '本地日志与诊断',
      summary: '错误与警告摘要，最多 300 条，退出即清空',
      details: [
        '收集内容：应用错误与警告摘要（链接、路径、令牌等会被自动替换）。',
        '用途：排查闪退、模型加载失败等问题。',
        '保存位置：仅内存，不写入磁盘；只有你在「问题反馈」页主动生成并复制/发送时才离开设备。',
      ],
    },
    {
      key: 'push',
      title: '通知与推送',
      summary: '推送标识与通知开关（可随时关闭）',
      details: [
        '收集内容：极光推送生成的设备注册标识、通知开关状态。',
        '用途：向你发送版本更新、公告类通知。',
        '保存位置：本机与极光推送服务；可在系统「通知」设置中关闭，关闭后不再接收。',
      ],
    },
    {
      key: 'feedback',
      title: '你主动提交的信息',
      summary: '反馈内容、可选联系方式、你附带的诊断报告',
      details: [
        '收集内容：你在反馈表单里填写的内容、可选的联系方式、你主动附上的诊断报告。',
        '用途：回复与定位问题。',
        '保存位置：仅在提交时上传；不提交则不会离开设备。',
      ],
    },
  ],
  sdkLabel: '第三方 SDK',
  sdks: [
    {
      key: 'cloudbase',
      title: '腾讯云开发 CloudBase',
      summary: '账号登录、资料与头像同步',
      details: [
        '处理的信息：邮箱、用户名、昵称、头像、个人简介。',
        '场景：登录/注册、换设备恢复资料；不登录则不启用。',
      ],
    },
    {
      key: 'jpush',
      title: '极光推送 JPush',
      summary: '消息推送',
      details: [
        '处理的信息：设备推送注册标识、通知送达状态。',
        '场景：发送版本更新与公告通知；可在系统设置中关闭通知。',
      ],
    },
    {
      key: 'google-signin',
      title: 'Google 登录',
      summary: '仅在使用 Pals 广场时用于登录',
      details: [
        '处理的信息：Google 账号的邮箱、昵称、头像。',
        '场景：Pals 广场的身份识别；不使用该页面则不会触发。',
      ],
    },
    {
      key: 'iap',
      title: 'Google Play 结算',
      summary: '应用内购买（如当前版本提供）',
      details: [
        '处理的信息：订单号与购买凭证，由 Google Play 处理。',
        '场景：仅在你发起购买时使用；应用不接触你的支付卡信息。',
      ],
    },
    {
      key: 'appcheck',
      title: 'Firebase App Check',
      summary: '成绩/反馈上报时的应用真伪校验',
      details: [
        '处理的信息：由系统生成的 App Check 令牌。',
        '场景：仅在你主动上报成绩或反馈、且当前版本启用了上报服务时调用。',
      ],
    },
    {
      key: 'hf',
      title: 'Hugging Face 及镜像',
      summary: '模型下载',
      details: [
        '处理的信息：仅下载请求，不上传你的账号或聊天内容。',
        '场景：搜索与下载模型文件。',
      ],
    },
  ],
  footer:
    '本清单依据当前版本的实际功能整理，随功能更新调整。权限均在使用对应功能时申请，可在系统设置中随时关闭；未列出的类别（通讯录、短信、通话记录、精确位置、已安装应用列表）不在本应用业务范围内，不会被读取。详细规则请同时阅读《服务条款》中的个人信息处理章节。',
  termsLink: '查看《服务条款》',
};

const en: PersonalInfoContent = {
  title: 'Personal Information We Collect',
  intro:
    'This list describes the information the current version actually collects or processes. Tap an item to see its purpose and where it is stored. Categories not listed here are outside this app’s scope and are not read.',
  collectedLabel: 'Information we collect',
  collected: [
    {
      key: 'account',
      title: 'Account & identity',
      summary: 'Email, username, display name, avatar, bio (only after sign-in)',
      details: [
        'Collected: email, username, display name, avatar, bio.',
        'Purpose: sign in to the cloud account, show your profile, restore it on a new device.',
        'Storage: Tencent CloudBase (China region). Without sign-in, this stays on your device.',
      ],
    },
    {
      key: 'device',
      title: 'Device & runtime',
      summary: 'Model, OS version, memory, app version (local inference & benchmark)',
      details: [
        'Collected: device model, OS version, CPU architecture, memory size, app version, theme and language.',
        'Purpose: decide which models can run, pick default inference settings, produce benchmark results.',
        'Storage: on device only. Uploaded with a result only if you explicitly share it and the service is enabled in this build.',
      ],
    },
    {
      key: 'content',
      title: 'Your content',
      summary: 'Chats, generated images/audio, imported models (on device only)',
      details: [
        'Collected: your prompts, model output, generated media, imported model files and settings.',
        'Purpose: run inference locally, show history, export what you choose.',
        'Storage: the app’s private storage on this device. Never uploaded automatically; sharing is your choice.',
      ],
    },
    {
      key: 'media',
      title: 'Media & local capabilities',
      summary: 'Camera, photos, microphone, files (granted on demand)',
      details: [
        'Camera: take a photo for image recognition.',
        'Photos: pick images for recognition/enhancement, or save generated results.',
        'Microphone: voice input, speech generation and cloning features.',
        'Files: import models, export records.',
        'Every permission is requested only when you use the related feature and can be revoked in system settings.',
      ],
    },
    {
      key: 'diagnostics',
      title: 'Local logs & diagnostics',
      summary: 'Error/warning summaries, up to 300 entries, cleared on exit',
      details: [
        'Collected: app error and warning summaries (links, paths and tokens are automatically replaced).',
        'Purpose: diagnose crashes and model load failures.',
        'Storage: memory only, never written to disk. Leaves the device only when you generate and send it from the Feedback page.',
      ],
    },
    {
      key: 'push',
      title: 'Notifications & push',
      summary: 'Push registration ID and notification toggle (can be turned off)',
      details: [
        'Collected: the device registration ID generated by JPush and your notification toggle.',
        'Purpose: deliver release and announcement notifications.',
        'Storage: on device and at JPush. You can disable notifications in system settings.',
      ],
    },
    {
      key: 'feedback',
      title: 'Information you submit',
      summary: 'Feedback text, optional contact, diagnostics you attach',
      details: [
        'Collected: what you type in the feedback form, optional contact details, diagnostics you attach.',
        'Purpose: reply to you and diagnose the issue.',
        'Storage: uploaded only when you submit; otherwise it never leaves the device.',
      ],
    },
  ],
  sdkLabel: 'Third-party SDKs',
  sdks: [
    {
      key: 'cloudbase',
      title: 'Tencent CloudBase',
      summary: 'Sign-in, profile and avatar sync',
      details: [
        'Processed: email, username, display name, avatar, bio.',
        'When: sign-in/registration and profile restore; inactive if you never sign in.',
      ],
    },
    {
      key: 'jpush',
      title: 'JPush',
      summary: 'Push notifications',
      details: [
        'Processed: device push registration ID, delivery status.',
        'When: release and announcement notifications; disable in system settings.',
      ],
    },
    {
      key: 'google-signin',
      title: 'Google Sign-In',
      summary: 'Only for signing in to the Pals square',
      details: [
        'Processed: email, display name and avatar of your Google account.',
        'When: only when you use the Pals square.',
      ],
    },
    {
      key: 'iap',
      title: 'Google Play Billing',
      summary: 'In-app purchases (if offered in this build)',
      details: [
        'Processed: order ID and purchase token, handled by Google Play.',
        'When: only when you start a purchase; the app never sees your card details.',
      ],
    },
    {
      key: 'appcheck',
      title: 'Firebase App Check',
      summary: 'Integrity check when uploading results/feedback',
      details: [
        'Processed: an App Check token generated by the system.',
        'When: only when you upload results or feedback and the service is enabled.',
      ],
    },
    {
      key: 'hf',
      title: 'Hugging Face & mirrors',
      summary: 'Model downloads',
      details: [
        'Processed: download requests only; no account or chat content is uploaded.',
        'When: searching for and downloading model files.',
      ],
    },
  ],
  footer:
    'This list reflects the current version and is updated as features change. Permissions are requested only when you use the related feature and can be revoked in system settings. Categories not listed here (contacts, SMS, call logs, precise location, installed apps) are outside this app’s scope and are never read. See the personal information section of the Terms of Service for details.',
  termsLink: 'Read the Terms of Service',
};

export function getPersonalInfoContent(language?: string): PersonalInfoContent {
  return language === 'zh' || language === 'zh_Hant' ? zh : en;
}
