import React from 'react';
import {render, fireEvent} from '@testing-library/react-native';

// Persistence + player 必须在 import 页面之前 stub
jest.mock('mobx-persist-store', () => ({
  makePersistable: jest.fn().mockReturnValue(Promise.resolve()),
}));
jest.mock('../../services/tts/cloudPlayer', () => ({
  playPcmBase64: jest.fn().mockResolvedValue(undefined),
  stopPcmPlayback: jest.fn().mockResolvedValue(undefined),
  bytesToBase64: (b: Uint8Array) => Buffer.from(b).toString('base64'),
  bytesToUtf8: (b: Uint8Array) => Buffer.from(b).toString('utf8'),
  isPcmPlaying: jest.fn().mockResolvedValue(false),
}));
jest.mock('../../specs/NativeAudioRecorder', () => ({
  __esModule: true,
  default: {
    startRecording: jest.fn().mockResolvedValue(true),
    stopRecording: jest.fn().mockResolvedValue('/tmp/rec.wav'),
    isRecording: jest.fn().mockResolvedValue(false),
  },
}));

import {VoiceCloneScreen} from '../VoiceCloneScreen';
import {VoiceChangeScreen} from '../VoiceChangeScreen';

// 2026-12-04：运行位置切换改成顶栏胶囊（本机 / 云端），默认本机。
// 测试按新 UI 更新：默认本机，云端相关断言先切到云端。
describe('语音克隆 / 音色转换 页面渲染冒烟', () => {
  it('语音克隆页：默认本机模式，双模式切换在顶栏', () => {
    const {getByText} = render(<VoiceCloneScreen />);
    expect(getByText('本机')).toBeTruthy();
    expect(getByText('云端')).toBeTruthy();
    expect(getByText(/本机没有音色克隆引擎/)).toBeTruthy();
  });

  it('语音克隆页：切到云端模式后显示克隆合成入口', () => {
    const {getByText} = render(<VoiceCloneScreen />);
    fireEvent.press(getByText('云端'));
    expect(getByText('参考音频（要克隆的音色）')).toBeTruthy();
    expect(getByText('克隆并生成')).toBeTruthy();
  });

  it('音色转换页：默认本机模式，双模式切换在顶栏', () => {
    const {getByText} = render(<VoiceChangeScreen />);
    expect(getByText('本机')).toBeTruthy();
    expect(getByText('云端')).toBeTruthy();
    expect(getByText(/端侧真变声/)).toBeTruthy();
  });

  it('音色转换页：切到云端后默认 RVC 变声，渲染源音频与变声入口', () => {
    const {getByText} = render(<VoiceChangeScreen />);
    fireEvent.press(getByText('云端'));
    expect(getByText('RVC 变声（真变声）')).toBeTruthy();
    expect(getByText('源音频（要转换的声音）')).toBeTruthy();
    expect(getByText('开始变声')).toBeTruthy();
  });

  it('音色转换页：云端下切到跨音色重读显示目标音色与重读入口', () => {
    const {getByText} = render(<VoiceChangeScreen />);
    fireEvent.press(getByText('云端'));
    fireEvent.press(getByText('跨音色重读'));
    expect(getByText('目标音色（要换成的声音）')).toBeTruthy();
    expect(getByText('开始重读')).toBeTruthy();
  });
});
