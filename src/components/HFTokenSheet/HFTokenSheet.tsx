import React, {useState, useContext, useEffect, useRef} from 'react';
import {View} from 'react-native';
import {Text, Snackbar, TextInput as PaperTextInput} from 'react-native-paper';
import {GlassButton as Button} from '../GlassButton';
import {observer} from 'mobx-react';
import Clipboard from '@react-native-clipboard/clipboard';

import {Sheet, TextInput} from '..';
import {useTheme} from '../../hooks';
import {hfStore} from '../../store';
import {verifyHfToken} from '../../api/hf';
import {openExternalUrl} from '../../utils/externalUrl';
import {L10nContext} from '../../utils';
import {t} from '../../locales';

import {createStyles} from './styles';
import {EyeIcon, EyeOffIcon} from '../../assets/icons';

interface HFTokenSheetProps {
  isVisible: boolean;
  onDismiss: () => void;
  onSave?: () => void;
}

export const HFTokenSheet: React.FC<HFTokenSheetProps> = observer(
  ({isVisible, onDismiss, onSave}) => {
    const theme = useTheme();
    const l10n = useContext(L10nContext);
    const styles = createStyles(theme);

    const [token, setToken] = useState('');
    const [isSubmitting, setIsSubmitting] = useState(false);
    const [isResetting, setIsResetting] = useState(false);
    const [showSuccess, setShowSuccess] = useState(false);
    const [showError, setShowError] = useState(false);
    const [successMessage, setSuccessMessage] = useState('');
    const [errorMessage, setErrorMessage] = useState('');
    const [secureTextEntry, setSecureTextEntry] = useState(true);
    const mountedRef = useRef(true);

    useEffect(
      () => () => {
        mountedRef.current = false;
      },
      [],
    );

    /**
     * 每次打开都从 store 重新同步输入框内容。
     *
     * 这个弹层由设置页常驻挂载、只切 `isVisible`，所以组件不会重新挂载：
     * 旧实现只在首次挂载时读一次 `hfStore.hfToken`，导致「在页面上清除了
     * 令牌 → 再打开弹层，输入框里还是旧令牌 → 点保存又把它写回去」。
     * 同步之后，输入框永远等于本机真实状态。
     */
    useEffect(() => {
      if (!isVisible) {
        return;
      }
      setToken(hfStore.hfToken || '');
      setSecureTextEntry(true);
      setShowSuccess(false);
      setShowError(false);
      setErrorMessage('');
    }, [isVisible]);

    /**
     * 清理粘贴进来的令牌。
     *
     * HF 令牌只含 URL 安全字符，但用户从网页/聊天工具复制时经常带上
     * 换行、首尾空格甚至全角空格；这些字符会让 Authorization 头变成
     * 非法值，服务端直接 401，表面看就像「令牌无效」。
     */
    const sanitizeToken = (raw: string) => raw.replace(/\s+/g, '').trim();

    const handleSaveToken = async () => {
      const cleaned = sanitizeToken(token);
      if (!cleaned) {
        return;
      }

      setIsSubmitting(true);

      try {
        const success = await hfStore.setToken(cleaned);

        if (success) {
          setToken(cleaned);
          setSuccessMessage(l10n.components.hfTokenSheet.saved);
          setShowSuccess(true);

          if (onSave) {
            onSave();
          }

          // 保存成功不等于令牌可用（可能过期 / 缺 read 权限 / 网络不通），
          // 所以顺手验一次，把结果直接告诉用户，省掉「再点一次测试连接」。
          const res = await verifyHfToken(cleaned);
          if (!mountedRef.current) {
            return;
          }
          if (res.valid) {
            if (res.username) {
              setSuccessMessage(
                t(l10n.components.hfTokenSheet.savedVerified, {
                  username: res.username,
                }),
              );
            }
            setShowSuccess(true);
          } else if (res.error === 'invalid') {
            setErrorMessage(l10n.components.hfTokenSheet.error.invalid);
            setShowError(true);
          } else {
            // 连不上属于网络问题，令牌本身可能没问题：保存已生效，只做提示
            setSuccessMessage(
              t(l10n.components.hfTokenSheet.savedUnverified, {
                reason: res.error || '',
              }),
            );
            setShowSuccess(true);
          }
        } else {
          setErrorMessage(l10n.components.hfTokenSheet.error.saving);
          setShowError(true);
        }
      } catch (error) {
        console.error('Error saving token:', error);
        setErrorMessage(l10n.components.hfTokenSheet.error.saving);
        setShowError(true);
      } finally {
        setIsSubmitting(false);
      }
    };

    const handleResetToken = async () => {
      setIsResetting(true);

      try {
        const success = await hfStore.clearToken();

        if (success) {
          setToken('');
          setSuccessMessage(l10n.components.hfTokenSheet.resetSuccess);
          setShowSuccess(true);

          // Call onSave callback if provided
          if (onSave) {
            onSave();
          }
        } else {
          setErrorMessage(l10n.components.hfTokenSheet.error.saving);
          setShowError(true);
        }
      } catch (error) {
        console.error('Error resetting token:', error);
        setErrorMessage(l10n.components.hfTokenSheet.error.saving);
        setShowError(true);
      } finally {
        setIsResetting(false);
      }
    };

    const handleTokenWebsite = () => {
      openExternalUrl('https://huggingface.co/settings/tokens');
    };

    /** 从剪贴板取令牌：只取第一段非空文本，顺手清掉空白字符。 */
    const handlePaste = async () => {
      let text = '';
      try {
        text = sanitizeToken(await Clipboard.getString());
      } catch (error) {
        console.error('Failed to read clipboard:', error);
      }
      if (!text) {
        setErrorMessage(l10n.components.hfTokenSheet.pasteEmpty);
        setShowError(true);
        return;
      }
      setToken(text);
    };

    const toggleSecureEntry = () => {
      setSecureTextEntry(!secureTextEntry);
    };

    return (
      <>
        <Sheet
          isVisible={isVisible}
          onClose={onDismiss}
          title={l10n.components.hfTokenSheet.title}
          snapPoints={['60%']}>
          <Sheet.ScrollView contentContainerStyle={styles.container}>
            <Text style={styles.description}>
              {l10n.components.hfTokenSheet.description}
            </Text>

            <View style={styles.instructionsContainer}>
              <Text style={styles.instructionsTitle}>
                {l10n.components.hfTokenSheet.instructions}
              </Text>
              {l10n.components.hfTokenSheet.instructionsSteps.map(
                (step, index) => (
                  <Text key={index} style={styles.instructionItem}>
                    {index + 1}. {step}
                  </Text>
                ),
              )}
              <Text
                testID="hf-token-get-token-link"
                onPress={handleTokenWebsite}
                style={styles.linkButton}>
                {l10n.components.hfTokenSheet.getTokenLink}
              </Text>
            </View>

            <TextInput
              testID="hf-token-input"
              label={l10n.components.hfTokenSheet.inputLabel}
              value={token}
              onChangeText={setToken}
              //multiline // secureTextEntry is not working with multiline
              //numberOfLines={3}
              placeholder={l10n.components.hfTokenSheet.inputPlaceholder}
              autoCapitalize="none"
              autoCorrect={false}
              spellCheck={false}
              secureTextEntry={secureTextEntry}
              right={
                <PaperTextInput.Icon
                  testID="hf-token-input-icon"
                  icon={({color}) =>
                    secureTextEntry ? (
                      <EyeIcon width={24} height={24} stroke={color} />
                    ) : (
                      <EyeOffIcon width={24} height={24} stroke={color} />
                    )
                  }
                  onPress={toggleSecureEntry}
                />
              }
            />
            <View style={styles.pasteRow}>
              <Button
                testID="hf-token-paste-button"
                mode="text"
                onPress={handlePaste}
                disabled={isSubmitting || isResetting}>
                {l10n.components.hfTokenSheet.paste}
              </Button>
            </View>
          </Sheet.ScrollView>
          <Sheet.Actions>
            <View style={styles.buttonsContainer}>
              {hfStore.isTokenPresent && (
                <Button
                  testID="hf-token-reset-button"
                  mode="text"
                  onPress={handleResetToken}
                  loading={isResetting}
                  disabled={isSubmitting || isResetting}
                  style={styles.resetButton}>
                  {l10n.components.hfTokenSheet.reset}
                </Button>
              )}
              <Button
                testID="hf-token-save-button"
                mode="contained"
                onPress={handleSaveToken}
                loading={isSubmitting}
                disabled={isSubmitting || isResetting || !token.trim()}
                style={styles.saveButton}>
                {l10n.components.hfTokenSheet.save}
              </Button>            </View>
          </Sheet.Actions>
        </Sheet>

        <Snackbar
          visible={showSuccess}
          onDismiss={() => setShowSuccess(false)}
          duration={3000}>
          {successMessage}
        </Snackbar>

        <Snackbar
          visible={showError}
          onDismiss={() => setShowError(false)}
          duration={3000}
          style={styles.errorSnackbar}
          action={{
            label: l10n.common.dismiss,
            onPress: () => setShowError(false),
          }}>
          {errorMessage || l10n.components.hfTokenSheet.error.saving}
        </Snackbar>
      </>
    );
  },
);
