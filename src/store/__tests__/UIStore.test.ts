import {UIStore, uiStore} from '../UIStore';
import {l10n, supportedLanguages} from '../../locales';
import {
  DISCLAIMER_SUMMARY,
  LEGAL_SECTIONS,
  LEGAL_VERSION,
} from '../../content/legal';
import {Appearance} from 'react-native';

jest.mock('react-native/Libraries/Utilities/Appearance', () => ({
  getColorScheme: jest.fn(() => 'light'),
}));

describe('UIStore', () => {
  beforeEach(() => {
    uiStore.setColorScheme('light');
    uiStore.setAutoNavigateToChat(false); // 2026-10-19 默认改为不自动跳转
    uiStore.setDisplayMemUsage(false);
    uiStore.setValue('modelsScreen', 'filters', []);
    uiStore.setLanguage('en');
    uiStore.clearPendingChatRequest();
  });

  it('should initialize with default values', () => {
    expect(uiStore.pageStates).toEqual({
      modelsScreen: {
        filters: [],
        expandedGroups: {
          [UIStore.GROUP_KEYS.READY_TO_USE]: true,
        },
      },
    });
    // 2026-10-19：默认改为 false（加载完不再自动跳对话页）
    expect(uiStore.autoNavigatetoChat).toBe(false);
    expect(uiStore.colorScheme).toBe('light');
    expect(uiStore.displayMemUsage).toBe(false);
  });

  it('should set color scheme', () => {
    uiStore.setColorScheme('dark');
    expect(uiStore.colorScheme).toBe('dark');
  });

  it('resolves the system color scheme and allows explicit overrides', () => {
    uiStore.setColorScheme('system');
    expect(uiStore.effectiveColorScheme).toBe('light');

    jest.mocked(Appearance.getColorScheme).mockReturnValue('dark');
    expect(uiStore.effectiveColorScheme).toBe('dark');

    uiStore.setColorScheme('light');
    expect(uiStore.effectiveColorScheme).toBe('light');
  });

  it('should set auto navigate to chat', () => {
    uiStore.setAutoNavigateToChat(false);
    expect(uiStore.autoNavigatetoChat).toBe(false);
  });

  it('queues chat requests with an incrementing nonce', () => {
    uiStore.clearPendingChatRequest();
    uiStore.requestChat();
    const first = uiStore.pendingChatRequest;
    expect(first?.sessionId).toBeUndefined();

    uiStore.requestChat('session-1');
    const second = uiStore.pendingChatRequest;
    expect(second?.sessionId).toBe('session-1');
    expect(second!.nonce).toBe(first!.nonce + 1);
  });

  it('clears a chat request only for the matching nonce', () => {
    uiStore.requestChat('session-1');
    const staleNonce = uiStore.pendingChatRequest!.nonce;
    uiStore.requestChat('session-2');

    uiStore.clearPendingChatRequest(staleNonce);
    expect(uiStore.pendingChatRequest?.sessionId).toBe('session-2');

    uiStore.clearPendingChatRequest(uiStore.pendingChatRequest!.nonce);
    expect(uiStore.pendingChatRequest).toBeNull();
  });

  it('should set display memory usage', () => {
    uiStore.setDisplayMemUsage(true);
    expect(uiStore.displayMemUsage).toBe(true);
  });

  it('should set page state value correctly', () => {
    uiStore.setValue('modelsScreen', 'filters', ['ungrouped']);
    expect(uiStore.pageStates.modelsScreen.filters).toEqual(['ungrouped']);
  });

  it('should handle invalid page in setValue', () => {
    const consoleSpy = jest.spyOn(console, 'error').mockImplementation();
    // @ts-ignore - Testing invalid input
    uiStore.setValue('invalidPage', 'someKey', 'someValue');
    expect(consoleSpy).toHaveBeenCalledWith(
      "Page 'invalidPage' does not exist in pageStates",
    );
    consoleSpy.mockRestore();
  });

  describe('language', () => {
    it('should default to en', () => {
      expect(uiStore.language).toBe('en');
    });

    it('should set language correctly', () => {
      uiStore.setLanguage('ja');
      expect(uiStore.language).toBe('ja');
    });

    it('should fall back to en for unknown language', () => {
      // Simulate a persisted language value that is no longer supported
      // @ts-ignore - Testing invalid input
      uiStore._language = 'xx';
      expect(uiStore.language).toBe('en');
    });

    it('should return correct l10n translations for selected language', () => {
      uiStore.setLanguage('ja');
      expect(uiStore.l10n).toBe(l10n.ja);
    });

    it('should return en translations when language is en', () => {
      uiStore.setLanguage('en');
      expect(uiStore.l10n).toBe(l10n.en);
    });

    it('should return en translations when language is unknown (fallback)', () => {
      // @ts-ignore - Testing invalid input
      uiStore._language = 'xx';
      expect(uiStore.l10n).toBe(l10n.en);
    });

    it('supportedLanguages getter returns from locales registry', () => {
      expect(uiStore.supportedLanguages).toBe(supportedLanguages);
    });
  });

  describe('onboarding', () => {
    beforeEach(() => {
      uiStore.resetOnboarding();
    });

    it('defaults hasCompletedOnboarding=false on a fresh store', () => {
      expect(uiStore.hasCompletedOnboarding).toBe(false);
      expect(uiStore.onboardingTopicsSnapshot).toEqual([]);
      expect(uiStore.onboardingState).toEqual({
        currentStep: 1,
        selectedTopic: null,
        selectedModelId: null,
      });
    });

    it('setOnboardingStep updates currentStep', () => {
      uiStore.setOnboardingStep(3);
      expect(uiStore.onboardingState.currentStep).toBe(3);
    });

    it('setOnboardingTopic overwrites the single selection', () => {
      uiStore.setOnboardingTopic('smartchat');
      expect(uiStore.onboardingState.selectedTopic).toBe('smartchat');
      uiStore.setOnboardingTopic('coding');
      expect(uiStore.onboardingState.selectedTopic).toBe('coding');
      uiStore.setOnboardingTopic(null);
      expect(uiStore.onboardingState.selectedTopic).toBeNull();
    });

    it('setOnboardingModelId writes the picked id (or null)', () => {
      uiStore.setOnboardingModelId('model-a');
      expect(uiStore.onboardingState.selectedModelId).toBe('model-a');
      uiStore.setOnboardingModelId(null);
      expect(uiStore.onboardingState.selectedModelId).toBeNull();
    });

    it('completeOnboarding flips the flag, derives snapshot, resets state', () => {
      uiStore.setOnboardingStep(5);
      uiStore.setOnboardingTopic('coding');
      uiStore.setOnboardingModelId('model-a');
      uiStore.completeOnboarding({
        topic: 'coding',
        modelId: 'model-a',
      });
      expect(uiStore.hasCompletedOnboarding).toBe(true);
      expect(uiStore.onboardingTopicsSnapshot).toEqual(['coding']);
      expect(uiStore.onboardingState).toEqual({
        currentStep: 1,
        selectedTopic: null,
        selectedModelId: null,
      });
    });

    it('completeOnboarding with null topic writes an empty snapshot (Skip / else path)', () => {
      uiStore.completeOnboarding({topic: null, modelId: null});
      expect(uiStore.hasCompletedOnboarding).toBe(true);
      expect(uiStore.onboardingTopicsSnapshot).toEqual([]);
    });

    it('resetOnboarding returns to the clean state', () => {
      uiStore.completeOnboarding({topic: 'smartchat', modelId: 'm'});
      uiStore.resetOnboarding();
      expect(uiStore.hasCompletedOnboarding).toBe(false);
      expect(uiStore.onboardingTopicsSnapshot).toEqual([]);
      expect(uiStore.onboardingState).toEqual({
        currentStep: 1,
        selectedTopic: null,
        selectedModelId: null,
      });
    });

    it('replayOnboarding re-enters the flow but keeps the topic snapshot', () => {
      uiStore.completeOnboarding({topic: 'coding', modelId: 'm'});
      uiStore.replayOnboarding();
      expect(uiStore.hasCompletedOnboarding).toBe(false);
      // Snapshot from prior completion survives so a Skip mid-replay
      // doesn't wipe the user's existing topic preference.
      expect(uiStore.onboardingTopicsSnapshot).toEqual(['coding']);
      expect(uiStore.onboardingState).toEqual({
        currentStep: 1,
        selectedTopic: null,
        selectedModelId: null,
      });
    });
  });

  describe('用户协议与免责声明', () => {
    it('同意时记录当前协议版本，供升级后重新征求同意', () => {
      uiStore.acceptDisclaimer();
      expect(uiStore.disclaimerAccepted).toBe(true);
      expect(uiStore.disclaimerAcceptedVersion).toBe(LEGAL_VERSION);
    });

    it('免责声明：开发者仅提供工具，用户自身行为后果自担（v2.3 口径）', () => {
      const text = [
        DISCLAIMER_SUMMARY,
        ...LEGAL_SECTIONS.map(section => section.body),
      ].join('');
      // v2.3：按用户要求移除「不得免除法定责任 / 故意或重大过失」但书，
      // 换成「开发者仅提供工具 + 用户行为自担」的总括条款。
      expect(text).toContain('开发者仅提供软件工具');
      expect(text).toContain('由您自行承担，与开发者无关');
      // 旧但书必须已从全文移除（摘要、免责声明节、脚注三处）。
      expect(text).not.toContain('故意或重大过失');
      expect(text).not.toContain('不得免除');
      // 云端披露仍在：密钥备份 / 自建服务端 / 手机操控引擎。
      expect(text).toContain('自动云端保存');
      expect(text).toContain('GPT-SoVITS api_v2');
      expect(text).toContain('阿里云百炼');
    });
  });
});
