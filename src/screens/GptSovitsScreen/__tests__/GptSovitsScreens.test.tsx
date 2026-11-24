import React from 'react';
import {render, fireEvent} from '@testing-library/react-native';

// Persistence + player must be stubbed before importing screens
jest.mock('mobx-persist-store', () => ({
  makePersistable: jest.fn().mockReturnValue(Promise.resolve()),
}));
jest.mock('../../../services/tts/cloudPlayer', () => ({
  playPcmBase64: jest.fn().mockResolvedValue(undefined),
  stopPcmPlayback: jest.fn().mockResolvedValue(undefined),
  bytesToBase64: (b: Uint8Array) => Buffer.from(b).toString('base64'),
  bytesToUtf8: (b: Uint8Array) => Buffer.from(b).toString('utf8'),
  isPcmPlaying: jest.fn().mockResolvedValue(false),
}));

import {GptSovitsScreen} from '../GptSovitsScreen';
import {GptSovitsPyTorchScreen} from '../GptSovitsPyTorchScreen';
import {gptSovitsStore} from '../../../store/GptSovitsStore';

describe('GPT-SoVITS 页面渲染冒烟', () => {
  // 角色包是持久化字段，用例间清掉避免相互泄漏
  beforeEach(() => {
    gptSovitsStore.roles = [];
    gptSovitsStore.activeRoleId = null;
  });

  it('引擎选择页渲染出两个入口卡片，不再有 Mini ONNX', () => {
    const {getByText, queryByText} = render(<GptSovitsScreen />);
    expect(getByText('端侧 ONNX（本机推理）')).toBeTruthy();
    expect(getByText('云端服务端（api_v2）')).toBeTruthy();
    expect(queryByText('Mini ONNX')).toBeNull();
    expect(queryByText('原生 PyTorch')).toBeNull();
  });

  it('云端服务端页只保留云端链路：有连接/权重/角色管理，没有本地引擎', () => {
    const {getByText, queryByText} = render(
      <GptSovitsPyTorchScreen onBack={() => {}} />,
    );
    expect(getByText('API 服务地址（api_v2 · 9880）')).toBeTruthy();
    expect(getByText('检测连接')).toBeTruthy();
    expect(getByText('GPT 权重路径')).toBeTruthy();
    expect(getByText('存为角色包')).toBeTruthy();
    // 本地模式已整合移除
    expect(queryByText('本地引擎')).toBeNull();
    expect(queryByText('这台手机跑本地推理行不行')).toBeNull();
  });

  it('角色包：保存后出现在列表里，可切换选用、可删除', () => {
    gptSovitsStore.setRefAudioPath('D:/refs/arona.wav');
    gptSovitsStore.setPromptText('今天要开始什么课程呢？');
    const screen = render(<GptSovitsPyTorchScreen onBack={() => {}} />);

    // 存第一个角色包 → 自动成为当前角色
    fireEvent.changeText(screen.getByPlaceholderText('角色包名称'), '阿罗娜');
    fireEvent.press(screen.getByText('存为角色包'));
    expect(gptSovitsStore.roles).toHaveLength(1);
    expect(gptSovitsStore.activeRole?.name).toBe('阿罗娜');
    expect(screen.getByText(/阿罗娜（当前）/)).toBeTruthy();

    // 再存第二个 → 它成为当前角色，第一个出现「选用」按钮
    fireEvent.changeText(screen.getByPlaceholderText('角色包名称'), '星野');
    fireEvent.press(screen.getByText('存为角色包'));
    expect(gptSovitsStore.roles).toHaveLength(2);
    expect(gptSovitsStore.activeRole?.name).toBe('星野');

    fireEvent.press(screen.getByText('选用'));
    expect(gptSovitsStore.activeRole?.name).toBe('阿罗娜');
    expect(gptSovitsStore.refAudioPath).toBe('D:/refs/arona.wav');

    // 删除当前选中的角色。列表按保存时间倒序渲染：[星野, 阿罗娜（当前）]，
    // 星野行有「选用」按钮，两行都有「删除」——下标 1 是当前角色阿罗娜的。
    fireEvent.press(screen.getAllByText('删除')[1]);
    expect(gptSovitsStore.roles).toHaveLength(1);
    expect(gptSovitsStore.activeRoleId).toBeNull();
  });
});
