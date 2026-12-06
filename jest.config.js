module.exports = {
  preset: 'react-native',
  collectCoverage: true,
  collectCoverageFrom: [
    'src/**/*.{ts,tsx}',
    '!**/index.{ts,tsx}',
    '!**/styles.{ts,tsx}',
    '!**/types.{ts,tsx}',
    '!**/*.d.ts',
    '!**/ImageView.android.ts',
    '!**/ImageView.ios.ts',
    '!**/ImageView.tsx',
  ],
  coveragePathIgnorePatterns: ['/src/screens/DevToolsScreen/'],
  coverageThreshold: {
    global: {
      branches: 60,
      functions: 60,
      lines: 60,
      statements: 60,
    },
  },
  moduleFileExtensions: ['ts', 'tsx', 'js', 'jsx', 'json', 'node'],
  setupFiles: ['./jest/setup.ts'],
  setupFilesAfterEnv: ['./jest/setupFilesAfterEnv.ts'],
  transformIgnorePatterns: [
    // @noble/* 是纯 ESM（"type": "module"，源码里用 import/export），
    // 且被 secretVault.ts 顶层 import → modelDock/kpi.ts → qqbot/bridge.ts
    // 这条链带着，不转译就会在 Jest 里抛
    // "Cannot use import statement outside a module"（2026-11-28 修复）。
    'node_modules/(?!(@noble|@supabase|isows|@react-native-google-signin|@flyerhq|@react-native|react-native|uuid|react-native-reanimated|react-native-gesture-handler|react-native-vector-icons|react-native-image-viewing|react-native-parsed-text|@react-navigation/.*|@react-native-masked-view/masked-view|react-native-linear-gradient|react-native-picker-select|react-native-paper|react-native-keyboard-controller|react-native-drawer-layout|marked|react-native-code-highlighter|react-syntax-highlighter|trim-newlines|react-native-worklets)/)',
  ],
  testMatch: [
    '**/__tests__/**/*.test.[jt]s?(x)',
    '**/?(*.)+(spec|test).[jt]s?(x)',
  ],
  // `_precheck/` 是本地排障用的草稿目录（已在 .gitignore 里），里面有整份
  // 项目快照 public_sync_stage + 几百个日志/APK。不排除的话它会：
  //   1) 让 jest-haste-map 扫到两套 __mocks__，报一堆
  //      "duplicate manual mock found"，mock 到底用哪份不确定；
  //   2) 把每个测试跑两遍（真实 + 快照），全量从几分钟涨到 25 分钟以上；
  //   3) 快照里的旧测试必然失败，把 `npm test` 的结论淹掉。
  // modulePathIgnorePatterns 连 haste-map 扫描一起跳过，比只 ignore 测试路径彻底。
  modulePathIgnorePatterns: ['<rootDir>/_precheck/'],
  testPathIgnorePatterns: ['/node_modules/', '/e2e/', '/_precheck/'],
  moduleNameMapper: {
    // 必须锚定到完整包名：该 key 会被当作正则使用，未锚定时
    // `@react-native-async-storage/async-storage/jest/async-storage-mock`
    // 也会被映射到同一个 mock 文件，形成自引用循环，导致 default 导出为
    // undefined（AsyncStorage 在测试里直接不可用）。
    '^@react-native-async-storage/async-storage$':
      '<rootDir>/__mocks__/external/@react-native-async-storage/async-storage.js',
    'llama.rn': '<rootDir>/__mocks__/external/llama.rn.ts',
    'react-native-webview':
      '<rootDir>/__mocks__/external/react-native-webview.ts',
    'react-dom': '<rootDir>/__mocks__/external/react-dom.js',
    'react-native-device-info':
      '<rootDir>/__mocks__/external/react-native-device-info.js',
    '@react-native-documents/picker':
      '<rootDir>/__mocks__/external/@react-native-documents/picker.js',
    '@dr.pogodin/react-native-fs':
      '<rootDir>/__mocks__/external/@dr.pogodin/react-native-fs.js',
    'react-native-haptic-feedback':
      '<rootDir>/__mocks__/external/react-native-haptic-feedback.js',
    '@react-native-firebase/app':
      '<rootDir>/__mocks__/external/@react-native-firebase/app.js',
    '@react-native-firebase/app-check':
      '<rootDir>/__mocks__/external/@react-native-firebase/app-check.js',
    '\\.svg': '<rootDir>/__mocks__/external/react-native-svg.js',
    'react-native-keychain':
      '<rootDir>/__mocks__/external/react-native-keychain.js',
    '@nozbe/watermelondb':
      '<rootDir>/__mocks__/external/@nozbe/watermelondb.js',
    '@nozbe/watermelondb/adapters/sqlite':
      '<rootDir>/__mocks__/external/@nozbe/watermelondb/adapters/sqlite.js',
    '@nozbe/watermelondb/decorators':
      '<rootDir>/__mocks__/external/@nozbe/watermelondb/decorators.js',
    '@nozbe/watermelondb/Schema':
      '<rootDir>/__mocks__/external/@nozbe/watermelondb/Schema/index.js',
    '@nozbe/watermelondb/Schema/migrations':
      '<rootDir>/__mocks__/external/@nozbe/watermelondb/Schema/migrations.js',
    '@nozbe/watermelondb/QueryDescription':
      '<rootDir>/__mocks__/external/@nozbe/watermelondb/QueryDescription.js',
    '@nozbe/watermelondb/Model':
      '<rootDir>/__mocks__/external/@nozbe/watermelondb/Model.js',
    '@nozbe/simdjson': '<rootDir>/__mocks__/external/@nozbe/simdjson.js',
    '@nozbe/sqlite': '<rootDir>/__mocks__/external/@nozbe/sqlite.js',
    'mobx-persist-store': '<rootDir>/__mocks__/external/mobx-persist-store.js',
    'react-native-image-picker':
      '<rootDir>/__mocks__/external/react-native-image-picker.js',
    'react-native-image-crop-picker':
      '<rootDir>/__mocks__/external/react-native-image-crop-picker.js',
    'react-native-vision-camera':
      '<rootDir>/__mocks__/external/react-native-vision-camera.ts',
    '@react-native-google-signin/google-signin':
      '<rootDir>/__mocks__/external/@react-native-google-signin/google-signin.ts',
    'react-native-code-highlighter':
      '<rootDir>/__mocks__/external/react-native-code-highlighter.js',
    '@env': '<rootDir>/__mocks__/external/@env.js',
    '@gorhom/bottom-sheet':
      '<rootDir>/__mocks__/external/@gorhom/bottom-sheet.js',
    '@pocketpalai/react-native-speech':
      '<rootDir>/__mocks__/external/@pocketpalai/react-native-speech.ts',
    '^react-native-iap$': '<rootDir>/__mocks__/external/react-native-iap.ts',
    'onnxruntime-react-native':
      '<rootDir>/__mocks__/external/onnxruntime-react-native.js',
  },
};
