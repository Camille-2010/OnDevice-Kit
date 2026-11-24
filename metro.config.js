const {getDefaultConfig, mergeConfig} = require('@react-native/metro-config');

//const localPackagePaths = ['localpath/code/llama.rn'];

/**
 * Metro configuration
 * https://reactnative.dev/docs/metro
 *
 * @type {import('@react-native/metro-config').MetroConfig}
 */

const defaultConfig = getDefaultConfig(__dirname);
const {assetExts, sourceExts} = defaultConfig.resolver;

const config = {
  resolver: {
    //nodeModulesPaths: [...localPackagePaths], // update to resolver
    assetExts: assetExts.filter(ext => ext !== 'svg'),
    sourceExts: [...sourceExts, 'svg'],
    // 忽略编辑器/工具做「原子写入」时产生的临时目录与临时文件，
    // 否则 Metro 的 FallbackWatcher 会在临时文件被重命名后 ENOENT 崩溃。
    blockList: [
      /\.tmpdir([\\/]|$)/,
      /[\\/]\.[^\\/]+\.\d+\.[0-9a-fA-F-]+\.tmp$/,
      // PoC 工具链：poc/rvc-export 里有 python venv（几千个文件）与
      // 几百 MB 模型，Metro 全量爬取会超时/崩溃，与 RN 代码无关
      /poc[\\/]rvc-export[\\/]venv([\\/]|$)/,
      /poc[\\/]rvc-export[\\/]models([\\/]|$)/,
      /poc[\\/]rvc-export[\\/]RVC-WebUI([\\/]|$)/,
      /poc[\\/]rvc-export[\\/]checkpoints([\\/]|$)/,
      // gradle 中间产物目录会被构建创建/删除，watch 到会 ENOENT
      /android[\\/]app[\\/]build([\\/]|$)/,
    ],
  },
  transformer: {
    babelTransformerPath: require.resolve(
      'react-native-svg-transformer/react-native',
    ),
    getTransformOptions: async () => ({
      transform: {
        experimentalImportSupport: false,
        inlineRequires: true,
      },
    }),
    // Make sure decorators are properly transformed
    enableBabelRuntime: true,
  },
  //watchFolders: [...localPackagePaths],
};

module.exports = mergeConfig(getDefaultConfig(__dirname), config);
