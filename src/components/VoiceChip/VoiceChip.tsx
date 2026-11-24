import React, {useContext} from 'react';
import {Pressable, View} from 'react-native';
import {observer} from 'mobx-react';

import {useTheme} from '../../hooks';
import {chatSessionStore, ttsStore} from '../../store';
import {L10nContext} from '../../utils';
import {assistant, derivedText} from '../../utils/chat';
import type {MessageType} from '../../utils/types';
import {ChevronDownIcon, PlayIcon, StopIcon} from '../../assets/icons';

import {createStyles} from './styles';

/**
 * 输入栏里的语音控件，固定分成两半：
 *  · 左半 = 真正的播放键：朗读当前会话「最近一条 AI 生成内容」，播放中再点停止。
 *    没有可朗读内容时禁用（disabled + 点击也不做任何事），绝不触发播放。
 *  · 右半 = 音色键：打开全局 TTSSetupSheet（App.tsx 里挂载），在里面切换音色、
 *    也能开关自动朗读（AutoSpeakRow）。
 * 不再折叠收起，两半始终可见；TTS 在设备上不可用时整个控件隐藏。
 * 播放半区更大且带淡强调底色，右半保持中性灰，避免两个键点混。
 */
export const VoiceChip: React.FC = observer(() => {
  const theme = useTheme();
  const l10n = useContext(L10nContext);
  const styles = createStyles(theme);

  // TTS 在设备上不可用时整个控件隐藏；提前返回，不去读会话数据，
  // 也不依赖 chatSessionStore 的 mock 形状。
  if (!ttsStore.isTTSAvailable) {
    return null;
  }

  const hasVoice = ttsStore.currentVoice != null;
  const playbackState = ttsStore.playbackState;
  const isPlaying =
    playbackState.mode === 'playing' || playbackState.mode === 'streaming';

  // messages 是 unshift 写入的：最新消息在 index 0，必须从头往后找，
  // 倒序会拿到这个会话最旧的一条 AI 回复。严格按 activeSessionId 取，
  // 不碰其它会话；空文本（例如刚开始流式还没吐字）直接跳过。
  const latestAssistant: MessageType.Text | MessageType.AssistantTurn | null =
    (() => {
      const sid = chatSessionStore.activeSessionId;
      const session = sid
        ? chatSessionStore.sessions.find(s => s.id === sid)
        : undefined;
      const msgs = session?.messages ?? [];
      for (let i = 0; i < msgs.length; i++) {
        const m = msgs[i]!;
        if (
          (m.type === 'text' || m.type === 'assistant_turn') &&
          m.author?.id === assistant.id &&
          derivedText(m).trim().length > 0
        ) {
          return m;
        }
      }
      return null;
    })();

  const textToSpeak = latestAssistant
    ? derivedText(latestAssistant).trim()
    : '';
  const hasContent = textToSpeak.length > 0;
  // 没有 AI 内容就不播放：按钮禁用，并在 onPress 里再兜一层防止被绕过。
  const playDisabled = !hasContent && !isPlaying;

  const handlePlayPress = () => {
    if (isPlaying) {
      ttsStore.stop().catch(() => {});
      return;
    }
    if (!hasContent || !latestAssistant) {
      return;
    }
    if (!hasVoice) {
      // 没选音色时 play() 只会报「还没有选择音色」，直接把弹窗打开更顺手。
      ttsStore.openSetupSheet();
      return;
    }
    const hadReasoning =
      latestAssistant.type === 'text'
        ? !!latestAssistant.metadata?.completionResult?.reasoning_content?.trim()
        : (latestAssistant.steps ?? []).some(s => s.reasoningContent?.trim());
    ttsStore
      .play(latestAssistant.id, textToSpeak, {hadReasoning, fromChat: true})
      .catch(() => {});
  };

  const handleVoicePress = () => {
    ttsStore.openSetupSheet();
  };

  // 播放半区用强调蓝 + 淡蓝底，和右侧灰色箭头拉开区别；
  // 禁用时降为灰色并整块变淡。播放中靠 Play / Stop 图标形状区分状态。
  const iconColor = playDisabled
    ? theme.colors.outline
    : theme.colors.secondary;

  return (
    <View style={styles.pillContainer} testID="voicechip">
      <Pressable
        style={[styles.pillSpeakerHalf, playDisabled && styles.disabledHalf]}
        onPress={handlePlayPress}
        disabled={playDisabled}
        accessibilityRole="button"
        accessibilityLabel={
          isPlaying
            ? l10n.voiceAndSpeech.stopMessageLabel
            : l10n.voiceAndSpeech.playMessageLabel
        }
        accessibilityState={{disabled: playDisabled}}
        testID="voicechip-speaker">
        {isPlaying ? (
          <StopIcon width={23} height={23} stroke={iconColor} />
        ) : (
          <PlayIcon width={23} height={23} stroke={iconColor} />
        )}
      </Pressable>
      <View style={styles.pillRightSide}>
        <View style={styles.pillDivider} />
        <Pressable
          style={styles.pillSecondaryHalf}
          onPress={handleVoicePress}
          accessibilityRole="button"
          accessibilityLabel={l10n.voiceAndSpeech.openSettingsLabel}
          testID="voicechip-secondary">
          <ChevronDownIcon
            width={16}
            height={16}
            stroke={theme.colors.onSurfaceVariant}
          />
        </Pressable>
      </View>
    </View>
  );
});
