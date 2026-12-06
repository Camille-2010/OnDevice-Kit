import {Alert} from 'react-native';

import {chatSessionStore, modelStore, uiStore} from '../store';
import {ROUTES} from './navigationConstants';
import type {Pal} from '../types/pal';
import type {Model} from './types';

interface NavigationLike {
  navigate: (route: string) => void;
}

const loadPalDefaultModel = async (localPal: Pal) => {
  const palDefaultModel = modelStore.availableModels.find(
    m => m.id === localPal.defaultModel?.id,
  );
  if (!palDefaultModel) {
    return;
  }
  if (!modelStore.activeModel) {
    await modelStore.selectModel(palDefaultModel);
  } else if (palDefaultModel.id !== modelStore.activeModelId) {
    Alert.alert(
      'Switch Model?',
      `Switch to "${palDefaultModel.name}" for this pal?`,
      [
        {text: 'Keep Current', style: 'cancel'},
        {
          text: 'Switch',
          onPress: () => {
            modelStore.selectModel(palDefaultModel);
          },
        },
      ],
    );
  }
};

export const activatePalWithModel = async (
  localPal: Pal,
  navigation: NavigationLike,
  model?: Model,
): Promise<void> => {
  if (model) {
    await modelStore.selectModel(model);
    await chatSessionStore.setActivePal(localPal.id);
  } else {
    await chatSessionStore.setActivePal(localPal.id);
    await loadPalDefaultModel(localPal);
  }
  // CHAT 路由是 MainTabs 本身：只 navigate 会停在原 Tab，
  // 还要递请求让它切到对话子页（并进入聊天视图）。
  uiStore.requestChat();
  navigation.navigate(ROUTES.CHAT);
};
