import React from 'react';
import {runInAction} from 'mobx';

import {fireEvent, render} from '../../../../jest/test-utils';

import {L10nContext} from '../../../utils';
import {l10n} from '../../../locales';
import {assistant} from '../../../utils/chat';
import {chatSessionStore, ttsStore} from '../../../store';

import {VoiceChip} from '../VoiceChip';

const renderChip = () =>
  render(
    <L10nContext.Provider value={l10n.en}>
      <VoiceChip />
    </L10nContext.Provider>,
  );

const systemVoice = {
  id: 'v1',
  name: 'Alexandra',
  engine: 'system' as const,
};

const aiMessage = (id: string, text: string) =>
  ({id, type: 'text', text, author: assistant}) as any;
const userMessage = (id: string, text: string) =>
  ({id, type: 'text', text, author: {id: 'y9d7f8pgn'}}) as any;

/** 真实 store 里 messages 是 unshift 写入的：index 0 才是最新一条 */
const setSessionMessages = (...messages: any[]) => {
  (chatSessionStore as any).activeSessionId = 'session-1';
  (chatSessionStore as any).sessions = [
    {id: 'session-1', title: 'Session 1', messages, messagesLoaded: true},
  ];
};

describe('VoiceChip', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    runInAction(() => {
      ttsStore.deviceMeetsMemory = true;
      ttsStore.userTTSOverride = null;
      ttsStore.currentVoice = systemVoice;
      ttsStore.autoSpeakEnabled = false;
      ttsStore.playbackState = {mode: 'idle'};
    });
    setSessionMessages();
  });

  it('renders nothing when TTS is unavailable', () => {
    runInAction(() => {
      ttsStore.deviceMeetsMemory = false;
      ttsStore.userTTSOverride = null;
    });
    const {queryByTestId} = renderChip();
    expect(queryByTestId('voicechip')).toBeNull();
  });

  it('always renders both halves: play + voice picker', () => {
    const {getByTestId} = renderChip();
    expect(getByTestId('voicechip-speaker')).toBeTruthy();
    expect(getByTestId('voicechip-secondary')).toBeTruthy();
  });

  it('makes the play half bigger and visually distinct from the voice picker', () => {
    const {getByTestId} = renderChip();
    const flatStyle = (testID: string) => {
      const style = getByTestId(testID).props.style;
      return Array.isArray(style)
        ? Object.assign({}, ...style.filter(Boolean))
        : style;
    };
    const speaker = flatStyle('voicechip-speaker');
    const secondary = flatStyle('voicechip-secondary');

    // 主操作要有足够大的热区，别让用户点错到切换音色上。
    expect(speaker.width).toBeGreaterThanOrEqual(44);
    expect(speaker.height).toBeGreaterThanOrEqual(36);
    expect(speaker.width).toBeGreaterThan(secondary.width);
    // 播放半区带强调底色，音色半区保持中性灰。
    expect(speaker.backgroundColor).toBeTruthy();
    expect(secondary.backgroundColor).toBeUndefined();
  });

  it('disables play when the session has no AI reply', () => {
    setSessionMessages(userMessage('u1', '你好'));
    const {getByTestId} = renderChip();
    const speaker = getByTestId('voicechip-speaker');
    expect(speaker.props.accessibilityState?.disabled).toBe(true);
    fireEvent.press(speaker);
    expect(ttsStore.play).not.toHaveBeenCalled();
    expect(ttsStore.stop).not.toHaveBeenCalled();
    expect(ttsStore.openSetupSheet).not.toHaveBeenCalled();
    expect(ttsStore.setAutoSpeak).not.toHaveBeenCalled();
  });

  it('disables play when the session is empty', () => {
    const {getByTestId} = renderChip();
    const speaker = getByTestId('voicechip-speaker');
    expect(speaker.props.accessibilityState?.disabled).toBe(true);
    fireEvent.press(speaker);
    expect(ttsStore.play).not.toHaveBeenCalled();
  });

  it('plays the latest AI reply with fromChat flag', () => {
    setSessionMessages(aiMessage('ai-1', '这是 AI 的回复'));
    const {getByTestId} = renderChip();
    const speaker = getByTestId('voicechip-speaker');
    expect(speaker.props.accessibilityState?.disabled).toBe(false);
    fireEvent.press(speaker);
    expect(ttsStore.play).toHaveBeenCalledWith('ai-1', '这是 AI 的回复', {
      hadReasoning: false,
      fromChat: true,
    });
    expect(ttsStore.setAutoSpeak).not.toHaveBeenCalled();
  });

  it('plays index 0 (the newest AI reply), not the oldest one', () => {
    // messages[0] 是最新：用户刚问完、AI 刚答完
    setSessionMessages(
      aiMessage('ai-new', '最新的回复'),
      userMessage('u1', '再问一次'),
      aiMessage('ai-old', '很久以前的回复'),
    );
    const {getByTestId} = renderChip();
    fireEvent.press(getByTestId('voicechip-speaker'));
    expect(ttsStore.play).toHaveBeenCalledTimes(1);
    expect(ttsStore.play).toHaveBeenCalledWith('ai-new', '最新的回复', {
      hadReasoning: false,
      fromChat: true,
    });
  });

  it('skips empty AI messages and falls back to the previous non-empty one', () => {
    setSessionMessages(
      aiMessage('ai-empty', '   '),
      aiMessage('ai-2', '上一条'),
    );
    const {getByTestId} = renderChip();
    fireEvent.press(getByTestId('voicechip-speaker'));
    expect(ttsStore.play).toHaveBeenCalledWith('ai-2', '上一条', {
      hadReasoning: false,
      fromChat: true,
    });
  });

  it('opens the voice picker instead of playing when no voice is chosen', () => {
    runInAction(() => {
      ttsStore.currentVoice = null;
    });
    setSessionMessages(aiMessage('ai-1', '这是 AI 的回复'));
    const {getByTestId} = renderChip();
    fireEvent.press(getByTestId('voicechip-speaker'));
    expect(ttsStore.openSetupSheet).toHaveBeenCalledTimes(1);
    expect(ttsStore.play).not.toHaveBeenCalled();
  });

  it('secondary half opens the voice picker even without AI content', () => {
    const {getByTestId} = renderChip();
    fireEvent.press(getByTestId('voicechip-secondary'));
    expect(ttsStore.openSetupSheet).toHaveBeenCalledTimes(1);
    expect(ttsStore.play).not.toHaveBeenCalled();
  });

  it('stops playback when tapped while playing', () => {
    runInAction(() => {
      ttsStore.playbackState = {mode: 'playing', messageId: 'ai-1'};
    });
    const {getByTestId} = renderChip();
    fireEvent.press(getByTestId('voicechip-speaker'));
    expect(ttsStore.stop).toHaveBeenCalledTimes(1);
    expect(ttsStore.play).not.toHaveBeenCalled();
  });
});
