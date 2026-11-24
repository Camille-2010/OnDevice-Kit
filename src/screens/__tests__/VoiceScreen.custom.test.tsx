/**
 * 生成语音页渲染冒烟：本地模式下「自定义音色（实验性）」卡要正常出现，
 * 且云端模式不渲染（避免抢主流程）。
 */
import React from 'react';
import {render, fireEvent} from '@testing-library/react-native';

jest.mock('mobx-persist-store', () => ({
  makePersistable: jest.fn().mockReturnValue(Promise.resolve()),
}));
jest.mock('../../services/tts/cloudPlayer', () => ({
  playPcmBase64: jest.fn().mockResolvedValue(undefined),
  stopPcmPlayback: jest.fn().mockResolvedValue(undefined),
  bytesToBase64: (b: Uint8Array) => Buffer.from(b).toString('base64'),
  isPcmPlaying: jest.fn().mockResolvedValue(false),
}));

import {VoiceScreen} from '../VoiceScreen';

describe('生成语音页渲染冒烟', () => {
  it('本地模式：渲染出「自定义音色（实验性）」卡与导入入口', () => {
    const {getByText} = render(<VoiceScreen />);
    expect(getByText('自定义音色（实验性）')).toBeTruthy();
    expect(getByText('从 Download 导入')).toBeTruthy();
    expect(getByText('下载示例音色')).toBeTruthy();
    expect(getByText('用自定义音色生成')).toBeTruthy();
  });

  it('本地模式：显示音色包的导入格式说明', () => {
    const {getByText} = render(<VoiceScreen />);
    expect(getByText(/_net_g\.onnx \+ <音色名>_meta\.json/)).toBeTruthy();
  });

  it('切到云端模式：自定义音色卡不再渲染', () => {
    const {getByText, queryByText} = render(<VoiceScreen />);
    fireEvent.press(getByText('云端服务'));
    expect(queryByText('自定义音色（实验性）')).toBeNull();
  });
});
