import React, {useEffect, useRef, useState, useCallback} from 'react';
import {StyleSheet, View, Image, Alert} from 'react-native';
import {Text, Card, Icon, ActivityIndicator} from 'react-native-paper';
import {GlassButton as Button} from '../../components/GlassButton';
import {SafeAreaView} from 'react-native-safe-area-context';
import {observer} from 'mobx-react';
import {launchCamera, launchImageLibrary} from 'react-native-image-picker';
import {
  ensureCameraPermission,
  ensurePhotoPermission,
} from '../../utils/androidPermission';

import {useTheme} from '../../hooks';
import {modelStore, chatSessionStore, apiStore} from '../../store';
import {user, assistant, derivedText} from '../../utils/chat';
import {persistPickedImage} from '../../utils/imageStorage';
import {useChatSession} from '../../hooks';
import {Theme, MessageType} from '../../utils/types';
import {useNavigation} from '@react-navigation/native';
import {Entrance} from '../../components/Entrance';
import {KeyboardAwareScrollView} from 'react-native-keyboard-controller';
import {
  GlassSurface,
  GlassTextField,
  SurfaceCard,
} from '../../components/GlassSurface';
import {cardRadius, glassButton} from '../../theme/cards';

// 图像识别页：选图 → 提问 → 多模态推理 → 流式输出结果
export const VisionScreen: React.FC = observer(() => {
  const theme = useTheme();
  const navigation = useNavigation<any>();
  const currentMessageInfo = useRef<{
    createdAt: number;
    id: string;
    sessionId: string;
  } | null>(null);

  // 识别结果「直传」通道：引擎每次吐字都会回调到这里。
  //
  // 为什么不能只靠下面从 chatSessionStore 反查：
  //   · 新会话走 createNewSession 时会重新从数据库水化消息对象，
  //     `emptyTurn.id` 可能没回填到 messageInfo，反查 id 落空；
  //   · 历史被裁剪 / 会话切换 / MobX 代理引用不一致时同样查不到；
  //   · 结果就是「模型已经答完，页面却一片空白」。
  // 直接把模型输出的正文存进本地 state，展示层不依赖任何反查逻辑。
  const [liveAnswer, setLiveAnswer] = useState('');
  const [liveReasoning, setLiveReasoning] = useState('');
  const handleRunText = useCallback((content: string, reasoning: string) => {
    setLiveAnswer(content);
    setLiveReasoning(reasoning);
  }, []);

  const {handleSendPress, handleStopPress} = useChatSession(
    currentMessageInfo,
    user,
    assistant,
    {onRunText: handleRunText},
  );

  const [imageUri, setImageUri] = useState<string | null>(null);
  const [question, setQuestion] = useState('');
  // 「重新加载模型」按钮的忙碌态。补初始化 mmproj 通常一两秒，
  // 但第一次要拷几百 MB 的 mmproj 进内部存储，可能更久 —— 有反馈才不会
  // 让用户以为按钮失灵、又去点一次。
  const [reloadingVision, setReloadingVision] = useState(false);
  // 用户点过「开始识别」才允许显示「未获取到回答」提示，避免刚进页面就报错
  const [hasAttempted, setHasAttempted] = useState(false);
  // 本次识别起始时间：把历史消息挡在结果区外，避免识别过程中闪出上一次答案
  const attemptStartedAt = useRef(0);

  // 识别结果：只显示「本次识别」产生的那条 assistant 消息。
  //
  // 2026-11-09 修（上一轮只改了消息类型，没动到真正的根因）：
  //  1) `session.messages` 用 unshift 写入 → index 0 是**最新**。旧代码
  //     `[...messages].reverse().find(...)` 取到的是**最老**一条，永远不是
  //     本次结果，还会翻出上一次的旧答案。
  //  2) `m.author === assistant` 是**引用比较**。MobX makeAutoObservable
  //     会把 messages 里的对象深度代理，取出的 author 是 proxy，永远不等于
  //     utils/chat 里那个 `assistant` 常量 → 结果恒为空。项目其他页面一律
  //     用 `author.id === assistant.id` 值比较，这里漏了。
  //  3) 本地视觉推理产出 `assistant_turn`（文本在 steps[].content），云端 /
  //     ModelDock 产出 `text`。用 derivedText 统一抽取两类消息的可见文本。
  const messages = chatSessionStore.currentSessionMessages;
  const isAssistantText = (m: MessageType.Any): boolean =>
    !!m &&
    m.author?.id === assistant.id &&
    (m.type === 'text' || m.type === 'assistant_turn') &&
    derivedText(m).trim().length > 0;

  // 本地路径：useChatSession 把本次 turn 的 id 写进 currentMessageInfo。
  // 锁定它 —— 流式期间逐步显示，且不会串到历史消息。
  // 云端 / ModelDock 不写这个 ref，退回「最新一条 assistant 文本消息」。
  // 只有「本次识别开始之后」创建的消息才算结果。否则第二次识别时
  // currentMessageInfo 还指着上一轮的 turn，会先闪一下旧答案。
  const turnId = currentMessageInfo.current?.id;
  const currentTurn = turnId
    ? messages.find(
        m => m.id === turnId && m.author?.id === assistant.id,
      )
    : undefined;
  const thisTurn =
    currentTurn && (currentTurn.createdAt ?? 0) >= attemptStartedAt.current
      ? currentTurn
      : undefined;
  const resultMsg =
    thisTurn ??
    messages.find(
      m =>
        isAssistantText(m) &&
        (m.createdAt ?? 0) >= attemptStartedAt.current,
    );
  const resultText = resultMsg ? derivedText(resultMsg) : '';
  // 双保险：会话反查不到时用引擎直传的正文，二者取先非空者
  const answerText = resultText || liveAnswer;
  // 只有思考过程、没有正文（部分思考型视觉模型会这样）：也要显示，
  // 而不是当成「没有回答」——否则用户看到的就是空白
  const reasoningOnly = !answerText.trim() && !!liveReasoning.trim();

  const visionEnabled = modelStore.activeModelCaps.visionActive;
  const engineReady = !!modelStore.engine;
  // 云端 AI 已启用且配置完整（开关开 + 有地址 + 有 Key）时，识别直接走
  // 「AI 服务」里的云端对话（可带图）。未启用/没配齐时**绝不调用云端**，
  // 仍走本地视觉模型。
  const cloudReady = apiStore.ready;

  // 「选图」会打开系统相册 → App 走 active → inactive → background，
  // 触发 auto-release（releaseContext），回前台再 initContext 重载，
  // 低端机 6~7 秒。这段时间 engine 是 undefined。
  //
  // 以前只分「已加载 / 未加载」两种，用户看到的就是：
  // 选完图突然冒出「请先加载模型」，等几秒卡片又消失 —— 像出 bug。
  // 现在三态：加载中 / 已加载 / 从未加载。
  const isReloading = !!modelStore.loadingModel;
  const isModelLoaded = engineReady || isReloading;

  // 选图动作本身也置位：相册还没关掉时就已经知道「模型马上会被释放」，
  // 这段窗口内不要闪「未加载」。
  const [pickingImage, setPickingImage] = useState(false);

  // ⚠️ 必须和 handleSendPress 里的并发守卫用同一组条件。
  //
  // 之前按钮只看 isStreaming，而守卫看 inferencing || isStreaming ||
  // isGenerating —— 「准备阶段」和「生成收尾」这两个窗口里按钮是亮的，
  // 点下去却被守卫静默 return，用户看到的就是「点了完全没反应」。
  const chatBusy =
    modelStore.inferencing ||
    modelStore.isStreaming ||
    chatSessionStore.isGenerating;

  // 真机诊断：logcat -s ReactNativeJS 里能直接看出「消息到底有没有写进
  // 当前会话、本次 turn 是哪个、结果长度多少」。按签名去重，流式期间不刷屏。
  const lastDiag = useRef('');
  // 相册/相机返回后延迟收起 loading 的定时器：页面在 1.5s 内被返回键关掉
  // 时不清掉就会在已卸载组件上 setState。
  const pickingOffTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(
    () => () => {
      if (pickingOffTimer.current) {
        clearTimeout(pickingOffTimer.current);
      }
    },
    [],
  );
  useEffect(() => {
    const sig = `${messages.length}|${chatBusy}|${answerText.length}|${turnId ?? ''}`;
    if (sig === lastDiag.current) {
      return;
    }
    lastDiag.current = sig;
    console.log(
      `[vision] n=${messages.length} busy=${chatBusy} turn=${turnId ?? '-'} ` +
        `store=${resultText.length} live=${liveAnswer.length} ` +
        `reason=${liveReasoning.length} answer=${answerText.length} ` +
        `assistantTexts=${messages.filter(isAssistantText).length} ` +
        `first=${messages[0] ? `${messages[0].type}/${messages[0].author?.id}` : '-'}`,
    );
  });

  // 区分「没绑视觉模型」和「绑了但当前会话没生效」—— 两者的修法完全不同，
  // 但旧文案一律说"请加载视觉模型"，用户明明加载了模型，只能干瞪眼。
  const activeModel = modelStore.activeModel;
  const hasProjectionBound = !!activeModel?.defaultProjectionModel;
  // 重新加载模型，让它带上 mmproj。
  // 先走快路径（只补 initMultimodal，不重载主模型），失败再退回整模型重载。
  const reloadModel = async () => {
    if (!activeModel || reloadingVision) {
      return;
    }
    setReloadingVision(true);
    try {
      const fast = await modelStore.retryMultimodalOnActiveContext();
      if (fast) {
        return;
      }
      await modelStore.selectModel(activeModel);
    } catch (e) {
      Alert.alert('重新加载失败', String(e));
    } finally {
      setReloadingVision(false);
    }
  };
  const isStreaming = modelStore.isStreaming;

  // 图片转存统一走 utils/imageStorage：把 content:// 落到
  // DocumentDirectoryPath/vision 并返回 file:// 路径。llama.rn 只认真实
  // 文件路径；落私有目录还能保证历史会话里的图片不会因清缓存而失效。
  const handlePickImage = async () => {
    if (!(await ensurePhotoPermission())) {
      return;
    }
    setPickingImage(true);
    // 相册同样是外部 App：期间禁止 auto-release，回来不用等模型重载
    modelStore.disableAutoRelease('vision-gallery');
    try {
      const result = await launchImageLibrary({
        mediaType: 'photo',
        quality: 0.8,
        // ⚠️ 必须限边长：相册原图动辄 4000×3000，mtmd 编码一张这么大的图
        // 在手机上要几十秒到几分钟，n_ctx 2048 也装不下它切出来的 token。
        // 768 与主流应用一致：识别内容够用，视觉编码量比 1024 少约 44%。
        maxWidth: 768,
        maxHeight: 768,
        selectionLimit: 1,
      });
      if (result.assets && result.assets[0] && result.assets[0].uri) {
        const raw = result.assets[0].uri;
        const local = await persistPickedImage(raw);
        setImageUri(local);
      }
    } catch (e) {
      Alert.alert('选图失败', String(e));
    } finally {
      modelStore.enableAutoRelease('vision-gallery');
      // 相册关闭后模型才开始重载，再多守一小段，避免闪「未加载」
      if (pickingOffTimer.current) {
        clearTimeout(pickingOffTimer.current);
      }
      pickingOffTimer.current = setTimeout(() => setPickingImage(false), 1500);
    }
  };

  // 拍照识别：走系统相机拍一张，同样转存到私有目录后交给模型。
  //
  // 相机是另一个 App，本 App 会退到后台 —— 和相册一样会触发模型
  // auto-release，所以这里显式 disableAutoRelease，避免拍完回来模型
  // 被释放、用户还得等 5~8 秒重载（甚至误以为拍完就没法识别）。
  const handleTakePhoto = async () => {
    if (!(await ensureCameraPermission())) {
      return;
    }
    setPickingImage(true);
    modelStore.disableAutoRelease('vision-camera');
    try {
      const result = await launchCamera({
        mediaType: 'photo',
        quality: 0.8,
        // 与相册一致：限 768 边长，避免 mtmd 编码超大图卡死/超时
        maxWidth: 768,
        maxHeight: 768,
        saveToPhotos: false,
      });
      if (result.errorCode === 'camera_unavailable') {
        Alert.alert('无法拍照', '当前设备相机不可用。');
        return;
      }
      if (result.errorCode) {
        Alert.alert('拍照失败', '打开相机时出错，请重试。');
        return;
      }
      const raw = result.assets?.[0]?.uri;
      if (raw) {
        const local = await persistPickedImage(raw);
        setImageUri(local);
      }
    } catch (e) {
      Alert.alert('拍照失败', String(e));
    } finally {
      modelStore.enableAutoRelease('vision-camera');
      if (pickingOffTimer.current) {
        clearTimeout(pickingOffTimer.current);
      }
      pickingOffTimer.current = setTimeout(() => setPickingImage(false), 1500);
    }
  };

  const handleSend = async () => {
    if (!imageUri) {
      Alert.alert('请先选择图片');
      return;
    }
    // 云端模式不需要本地引擎 / 视觉模型；只有未启用云端时才做本地校验。
    if (!cloudReady) {
      // ⚠️ 引擎没就绪时要区分「正在重载」和「从未加载」——
      // 前者等几秒就好，后者要用户去加载。
      if (!engineReady) {
        if (isReloading || pickingImage) {
          Alert.alert(
            '模型正在重新加载',
            '请等模型加载完成（约 5~8 秒）后再试。',
          );
        } else {
          Alert.alert(
            '模型未加载',
            '请先到"模型"页加载一个视觉模型（如 Qwen2-VL）；或在「设置 → AI 服务」开启云端对话。',
          );
        }
        return;
      }
      if (!visionEnabled) {
        Alert.alert(
          '无法使用图像识别',
          hasProjectionBound
            ? '已绑定视觉模型，但当前会话还没生效。请重新加载模型后再试；或在「设置 → AI 服务」开启云端对话。'
            : '当前模型没有绑定视觉模型（MMProj）。请先到模型卡片 → 视觉配置里绑定；或在「设置 → AI 服务」开启云端对话。',
        );
        return;
      }
    }
    const q = question.trim() || '描述这张图片的内容';
    attemptStartedAt.current = Date.now();
    setHasAttempted(true);
    setLiveAnswer('');
    setLiveReasoning('');
    try {
      await handleSendPress({
        type: 'text',
        text: q,
        imageUris: [imageUri],
      });
    } catch (e) {
      Alert.alert('识别出错', String(e));
    }
  };

  // ⚠️ 自动补初始化：进这个页面时，如果「绑了 mmproj 但当前会话没启用视觉」，
  // 直接自动补一次，不等用户点按钮。
  //
  // 用户的原话是「我已经都绑定好了，他说这个」—— 绑定状态是对的，
  // 只是 isMultimodalActive（加载时的判定）没跟上。让用户自己去点
  // 「重新加载模型」是在把自己的状态同步问题转嫁给用户。
  //
  // 用 ref 保证只自动试一次：真失败的话（比如 mmproj 与主模型不兼容）
  // 不能死循环重试，这时才让用户看到按钮、自己决定。
  const autoTriedRef = useRef(false);
  useEffect(() => {
    if (autoTriedRef.current) {
      return;
    }
    if (!isModelLoaded || visionEnabled || !hasProjectionBound) {
      return;
    }
    autoTriedRef.current = true;
    modelStore.retryMultimodalOnActiveContext().catch(() => {});
  }, [isModelLoaded, visionEnabled, hasProjectionBound]);

  const styles = createStyles(theme);
  // 液态玻璃风格下按钮 = 半透明玻璃底 + 高光描边（非玻璃风格展开空对象）
  const glassBtnOutlined = glassButton(theme);
  const glassBtnFilled = glassButton(theme, 'filled');
  // 玻璃底上的主操作用主色文字（Paper contained 的实底被玻璃底覆盖）
  const glassBtnText = theme.colors.primary;

  return (
    <SafeAreaView style={styles.safeArea} edges={['bottom']}>
      <KeyboardAwareScrollView contentContainerStyle={styles.container}>
        {/* 识别方式提示：云端已启用时用云端，不再纠缠本地模型状态 */}
        {/* 磨砂胶囊：forceFrosted + blur 走真实模糊路径，不依赖原生液态玻璃采样 */}
        <SurfaceCard
          glassType="regular"
          forceFrosted
          blur
          blurAmount={20}
          tintOpacity={0.55}
          radius={14}
          style={styles.modeHintPill}>
          <Text style={styles.modeHint}>
            {cloudReady
              ? '识别方式：云端 AI（使用「设置 → AI 服务」里的云端对话设置）'
              : '识别方式：本地视觉模型（未启用云端 AI）'}
          </Text>
        </SurfaceCard>

        {/* 模型状态提示（仅在未启用云端时才有意义） */}
        {/* 三态：正在重载 / 选图中 / 从未加载 */}
        {!cloudReady && !engineReady && (isReloading || pickingImage) && (
          <Entrance index={0}>
            <SurfaceCard style={styles.warningCard}>
              <Text style={styles.warningText}>
                模型正在重新加载，完成后即可识别。{'\n'}
                （打开系统相册会释放模型， 返回后自动恢复，低端机约需 5~8 秒）
              </Text>
              <Button
                mode="contained"
                icon="reload"
                loading={isReloading}
                disabled={isReloading}
                onPress={() => {
                  if (!modelStore.loadingModel && activeModel) {
                    modelStore
                      .selectModel(activeModel)
                      .catch(e => Alert.alert('加载失败', String(e)));
                  }
                }}
                style={[styles.loadModelBtn, glassBtnFilled]}
                textColor={glassBtnText}>
                {isReloading ? '正在加载…' : '重新加载模型'}
              </Button>
            </SurfaceCard>
          </Entrance>
        )}
        {!cloudReady && !engineReady && !isReloading && !pickingImage && (
          <Entrance index={0}>
            <SurfaceCard style={styles.warningCard}>
              <Text style={styles.warningText}>
                模型未加载，请先加载视觉模型（如 Qwen2-VL）
              </Text>
              <SurfaceCard
                glassType="regular"
                forceFrosted
                blur
                blurAmount={24}
                tintOpacity={0.55}
                rimWidth={0}
                radius={999}
                onPress={() => navigation.navigate('VisionModels')}
                accessibilityRole="button"
                accessibilityLabel="去加载模型"
                style={styles.loadModelBtn}
                contentStyle={styles.sendInner}>
                <Icon source="robot" size={18} color={glassBtnText} />
                <Text style={[styles.sendText, {color: glassBtnText}]}>
                  去加载模型
                </Text>
              </SurfaceCard>
            </SurfaceCard>
          </Entrance>
        )}
        {!cloudReady && engineReady && !visionEnabled && (
          <Entrance index={0}>
            <SurfaceCard style={styles.warningCard}>
              <Text style={styles.warningText}>
                {hasProjectionBound
                  ? '视觉模型已绑定，但当前会话还没生效。\n重新加载模型即可启用图像识别。'
                  : '当前模型没有绑定视觉模型（MMProj），无法识别图像。\n到模型卡片 → 视觉配置里绑定一个即可。'}
              </Text>
              {hasProjectionBound ? (
                <Button
                  testID="vision-reload-model"
                  mode="contained"
                  icon="reload"
                  style={[styles.warningBtn, glassBtnFilled]}
                  textColor={glassBtnText}
                  loading={reloadingVision}
                  disabled={reloadingVision}
                  onPress={reloadModel}>
                  {reloadingVision ? '正在启用视觉…' : '重新加载模型'}
                </Button>
              ) : (
                <Button
                  testID="vision-goto-bind"
                  mode="contained"
                  icon="cog-outline"
                  style={[styles.warningBtn, glassBtnFilled]}
                  textColor={glassBtnText}
                  onPress={() => navigation.navigate('Models')}>
                  去模型页绑定
                </Button>
              )}
            </SurfaceCard>
          </Entrance>
        )}

        {/* 选图 / 拍照：液态玻璃按钮（regular 玻璃 + 高光边），点击区整块玻璃 */}
        <Entrance index={1}>
          <View style={styles.pickRow}>
            <SurfaceCard
              glassType="regular"
              tintOpacity={0.55}
              onPress={handlePickImage}
              disabled={isStreaming}
              accessibilityRole="button"
              accessibilityLabel={imageUri ? '重新选择图片' : '从相册选择图片'}
              testID="vision-pick-image"
              style={[styles.pickButton, isStreaming && styles.pickDisabled]}>
              <View style={styles.pickInner}>
                <Icon source="image" size={20} color={theme.colors.primary} />
                <Text style={[styles.pickText, {color: theme.colors.primary}]}>
                  相册
                </Text>
              </View>
            </SurfaceCard>

            <SurfaceCard
              glassType="regular"
              tintOpacity={0.55}
              onPress={handleTakePhoto}
              disabled={isStreaming}
              accessibilityRole="button"
              accessibilityLabel="拍照识别"
              testID="vision-take-photo"
              style={[styles.pickButton, isStreaming && styles.pickDisabled]}>
              <View style={styles.pickInner}>
                <Icon source="camera" size={20} color={theme.colors.primary} />
                <Text style={[styles.pickText, {color: theme.colors.primary}]}>
                  拍照
                </Text>
              </View>
            </SurfaceCard>
          </View>
        </Entrance>

        {/* 图片预览 */}
        <Entrance index={2}>
          {imageUri ? (
            // rimOnly：照片保持原样清晰，只在外圈描一道玻璃高光边
            <GlassSurface rimOnly style={styles.preview}>
              <Image
                source={{uri: imageUri}}
                style={styles.previewImage}
                resizeMode="contain"
              />
            </GlassSurface>
          ) : (
            <SurfaceCard style={styles.placeholderBox}>
              <Text style={styles.placeholderText}>尚未选择图片</Text>
            </SurfaceCard>
          )}
        </Entrance>

        {/* 问题输入：磨砂比普通 GlassTextField 更重一档
            （tintOpacity 0.72 > 默认 0.55），文字框的液态玻璃更「实」，
            背后壁纸花纹不会从字缝里透出来，符合「文字框模糊加强」的要求。 */}
        <GlassTextField
          label="问题（留空则默认描述图片）"
          placeholder="例如：这张图片里有什么？"
          value={question}
          onChangeText={setQuestion}
          style={styles.inputGlass}
          inputStyle={styles.inputText}
          glassType="regular"
          tintOpacity={0.72}
          disabled={isStreaming}
          multiline
        />

        {/* 发送按钮：磨砂玻璃（真实模糊），与「识别方式」胶囊同一档磨砂 */}
        <SurfaceCard
          glassType="regular"
          forceFrosted
          blur
          blurAmount={24}
          tintOpacity={0.55}
          radius={999}
          rimWidth={0}
          onPress={() => {
            if (chatBusy || !imageUri || (!cloudReady && !engineReady)) {
              return;
            }
            handleSend();
          }}
          accessibilityRole="button"
          accessibilityLabel="开始识别"
          testID="vision-send"
          style={[
            styles.sendButton,
            (chatBusy || !imageUri || (!cloudReady && !engineReady)) &&
              styles.sendDisabled,
          ]}
          contentStyle={styles.sendInner}>
          {chatBusy ? (
            <ActivityIndicator size={18} color={glassBtnText} />
          ) : (
            <Icon source="send" size={18} color={glassBtnText} />
          )}
          <Text style={[styles.sendText, {color: glassBtnText}]}>
            {chatBusy ? '识别中…' : '开始识别'}
          </Text>
        </SurfaceCard>

        {/* 识别中给一个「停止」出口：视觉编码 + 首 token 在低端机上可能要
            十几秒，没有出口的话用户只能干等（或以为 App 卡死了）。 */}
        {chatBusy && (
          <Button
            mode="outlined"
            icon="stop"
            onPress={() => {
              handleStopPress().catch(e =>
                console.warn('[vision] stop failed', e),
              );
            }}
            style={[styles.stopButton, glassBtnOutlined]}>
            停止
          </Button>
        )}

        {/* 识别结果 */}
        {answerText.trim() ? (
          <SurfaceCard paper style={styles.resultCard}>
            <Card.Content>
              <Text variant="titleSmall" style={styles.resultTitle}>
                识别结果
              </Text>
              <Text style={styles.resultText}>{answerText}</Text>
            </Card.Content>
          </SurfaceCard>
        ) : reasoningOnly ? (
          // 思考型模型只吐了推理过程、没有正文：也要让用户看见内容
          <SurfaceCard paper style={styles.resultCard}>
            <Card.Content>
              <Text variant="titleSmall" style={styles.resultTitle}>
                识别结果（模型只输出了思考过程）
              </Text>
              <Text style={styles.resultText}>{liveReasoning}</Text>
            </Card.Content>
          </SurfaceCard>
        ) : hasAttempted && !chatBusy ? (
          // 跑完却拿不到文本时给明确反馈，不再是一片空白像「没回答」
          <SurfaceCard paper style={styles.resultCard}>
            <Card.Content>
              <Text variant="titleSmall" style={styles.resultTitle}>
                未获取到回答
              </Text>
              <Text style={styles.resultText}>
                {cloudReady
                  ? '云端未返回内容。请检查「设置 → AI 服务」的地址、密钥和模型是否支持图片，或重试一次。'
                  : '本地模型未产出文本。请确认已加载带视觉能力（MMProj）的模型，或重试一次。'}
              </Text>
            </Card.Content>
          </SurfaceCard>
        ) : null}
      </KeyboardAwareScrollView>
    </SafeAreaView>
  );
});

const createStyles = (theme: Theme) =>
  StyleSheet.create({
    safeArea: {
      flex: 1,
      backgroundColor: 'transparent',
    },
    container: {
      flexGrow: 1,
      padding: 16,
    },
    modeHint: {
      color: theme.colors.onSurfaceVariant,
      fontSize: 12,
      lineHeight: 17,
    },
    // 「识别方式」小字：磨砂玻璃胶囊（真实模糊，浮在壁纸上的小字底衬）
    modeHintPill: {
      alignSelf: 'stretch',
      marginBottom: 10,
      paddingHorizontal: 14,
      paddingVertical: 10,
    },
    title: {
      color: theme.colors.onBackground,
      marginBottom: 4,
    },
    subtitle: {
      color: theme.colors.textSecondary,
      marginBottom: 16,
    },
    warningBtn: {
      marginTop: 12,
      borderRadius: 999,
    },
    warningCard: {
      backgroundColor: theme.colors.secondaryContainer,
      borderRadius: cardRadius(),
      padding: 12,
      marginBottom: 12,
    },
    warningText: {
      color: theme.colors.onSecondaryContainer,
    },
    pickRow: {
      flexDirection: 'row',
      gap: 10,
      marginBottom: 12,
    },
    pickButton: {
      flex: 1,
      borderRadius: cardRadius(),
    },
    pickInner: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'center',
      gap: 8,
      paddingVertical: 12,
    },
    pickText: {
      fontSize: 15,
      fontWeight: '700',
    },
    pickDisabled: {
      opacity: 0.5,
    },
    // 预览容器：只当玻璃高光边的载体（rimOnly），底色透明
    preview: {
      width: '100%',
      height: 220,
      borderRadius: cardRadius(),
      marginBottom: 12,
      overflow: 'hidden',
    },
    previewImage: {
      width: '100%',
      height: '100%',
    },
    placeholderBox: {
      width: '100%',
      height: 160,
      borderRadius: cardRadius(),
      backgroundColor: theme.colors.background,
      alignItems: 'center',
      justifyContent: 'center',
      marginBottom: 12,
    },
    placeholderText: {
      color: theme.colors.onSurfaceVariant,
    },
    // 问题输入框的玻璃容器（ GlassTextField 外层）：磨砂加强档
    inputGlass: {
      borderRadius: cardRadius(),
      backgroundColor: theme.colors.surface,
      paddingHorizontal: 14,
      paddingTop: 6,
      paddingBottom: 8,
      marginBottom: 12,
    },
    inputText: {
      fontSize: 14,
      backgroundColor: 'transparent',
    },
    sendButton: {
      marginBottom: 16,
      borderRadius: 999,
    },
    sendDisabled: {
      opacity: 0.5,
    },
    sendInner: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'center',
      gap: 8,
      paddingVertical: 12,
      paddingHorizontal: 18,
    },
    sendText: {
      fontSize: 14,
      fontWeight: '700',
    },
    stopButton: {
      marginBottom: 16,
      marginTop: -8,
      borderRadius: 999,
    },
    resultCard: {
      marginTop: 8,
      backgroundColor: theme.colors.surface,
      // 玻璃模式下边缘由 GlassSurface 的高光描边提供，不再叠加实色边框
    },
    resultTitle: {
      marginBottom: 8,
      color: theme.colors.onSurface,
    },
    resultText: {
      color: theme.colors.onSurface,
      lineHeight: 20,
    },
    loadModelBtn: {
      marginTop: 10,
      alignSelf: 'stretch',
      borderRadius: 999,
    },
  });
