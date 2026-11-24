import React, {useEffect, useRef, useState} from 'react';
import {Pressable, StyleSheet, View} from 'react-native';
import {Text, TextInput} from 'react-native-paper';
import {observer} from 'mobx-react';

import {useTheme} from '../hooks';
import {Theme} from '../utils/types';
import {GlassSurface, GlassTextField} from './GlassSurface';
import {modelDockStore, userStore} from '../store';
import {inspectKeyShape, verifyKey} from '../services/modelDock/keyCheck';

/**
 * 单个厂家的 API Key 填写控件（磨砂输入框 + 磨砂操作胶囊）。
 *
 * 同时用于两个页面：
 *   · 模型扩展坞 →「多引擎路由」：展开某厂家卡片后**就地**填写并保存；
 *   · 模型扩展坞 →「密钥管理」：按模型逐项配置。
 *
 * 两处共用同一个 MobX store 与同一份存储（系统 Keychain），因此**天然双向实时同步**：
 * 任一处保存/清除后，`keyRevision` 自增，另一处的输入框与「已配对」状态立刻跟随；
 * 组件内部还会在「未聚焦」时把输入框回填成 store 的最新值（正在打字时不打断）。
 */
export const EngineApiKeyField: React.FC<{
  engineId: string;
}> = observer(({engineId}) => {
  const theme = useTheme();
  const styles = createStyles(theme);

  // 读一下变更代数，建立可观察依赖：另一页面保存/清除后本组件立即重渲染
  const revision = modelDockStore.keyRevision;
  const storeKey = modelDockStore.getKey(engineId);
  /**
   * 登录门禁：未登录云账号时「保存」不可点。
   * 密钥必须与云端账号绑定 —— 既保证换手机后同账号能取回备份，
   * 也避免「本机存了一份、云端没有」的不可迁移状态。
   * userStore.isCloudLoggedIn 是持久化的 uid，登录/退出后 observer 会立刻刷新。
   */
  const loggedIn = userStore.isCloudLoggedIn;

  const [draft, setDraft] = useState(storeKey);
  const [focused, setFocused] = useState(false);
  const [tip, setTip] = useState<string | null>(null);
  const [tipTone, setTipTone] = useState<'ok' | 'warn' | 'error'>('ok');
  /** 明文/密文切换：密文态下用户无法核对粘贴内容，看不到多出来的字符。 */
  const [show, setShow] = useState(false);
  /** 正在向厂家试调校验。 */
  const [checking, setChecking] = useState(false);
  const mounted = useRef(true);

  useEffect(
    () => () => {
      mounted.current = false;
    },
    [],
  );

  // 外部（另一页面）改动后回填；正在编辑时不打断用户
  useEffect(() => {
    if (!focused && draft !== storeKey) {
      setDraft(storeKey);
      setTip(null);
    }
    // revision 参与依赖：即使 storeKey 恰好相同的极端情况也能同步
  }, [revision, storeKey, focused, draft]);

  const onSave = async () => {
    // 双保险：即使按钮态出问题，未登录也绝不写入
    if (!userStore.isCloudLoggedIn) {
      setTipTone('warn');
      setTip('请先在「我的 → 个人资料」登录云端账号，再保存 API Key');
      return;
    }
    const k = draft.trim();
    const shape = inspectKeyShape(engineId, k);

    // 空 / 含空格 / 含不可见字符：不用问服务端就能判定，直接拦下，
    // 避免一个明显坏的 Key 覆盖掉原本还能用的值
    if (shape.level === 'error') {
      setTipTone('error');
      setTip(shape.message);
      return;
    }

    // 先落盘：校验要走网络，不能因为慢或失败把用户刚粘的内容弄丢
    if (!modelDockStore.saveKey(engineId, k)) {
      setTipTone('warn');
      setTip('请先在「我的 → 个人资料」登录云端账号，再保存 API Key');
      return;
    }
    setTipTone(shape.level === 'warn' ? 'warn' : 'ok');
    setTip(
      shape.level === 'warn'
        ? `${shape.message} · 已保存，正在校验…`
        : '已保存，正在校验…',
    );

    setChecking(true);
    const r = await verifyKey(engineId, k);
    if (!mounted.current) {
      return;
    }
    setChecking(false);
    if (r.ok) {
      setTipTone('ok');
      setTip(`校验通过 · ${r.message}`);
    } else {
      setTipTone('error');
      setTip(`已保存，但校验未通过 · ${r.message}`);
    }
  };

  const onClear = () => {
    modelDockStore.clearKey(engineId);
    setDraft('');
    setChecking(false);
    setTipTone('ok');
    setTip('已清除');
  };

  // 实时形态诊断：边粘边看，多一个字符当场就能看见
  const liveShape = draft.trim() ? inspectKeyShape(engineId, draft) : null;

  return (
    <View>
      <GlassTextField
        style={styles.input}
        tintOpacity={0.7}
        blur
        forceFrosted
        label="API Key"
        value={draft}
        onChangeText={t => {
          setDraft(t);
          setTip(null);
        }}
        onFocus={() => setFocused(true)}
        onBlur={() => setFocused(false)}
        secureTextEntry={!show}
        autoCapitalize="none"
        autoCorrect={false}
        placeholder="粘贴该厂家的 API Key"
        placeholderTextColor={theme.colors.onSurfaceVariant}
        right={
          <TextInput.Icon
            icon={show ? 'eye-off' : 'eye'}
            color={theme.colors.onSurfaceVariant}
            forceTextInputFocus={false}
            onPress={() => setShow(v => !v)}
          />
        }
      />
      {liveShape ? (
        <Text
          style={[
            styles.hint,
            liveShape.level === 'warn' && styles.hintWarn,
            liveShape.level === 'error' && {color: theme.colors.error},
          ]}>
          {liveShape.message}
        </Text>
      ) : null}
      <View style={styles.actions}>
        {/* 操作键：磨砂玻璃胶囊（forceFrosted + 真模糊 + 主色描边）
            未登录时保存键变灰、不可点（登录后才启用） */}
        <Pressable
          onPress={onSave}
          disabled={checking || !loggedIn}
          hitSlop={4}
          accessibilityRole="button"
          accessibilityState={{disabled: checking || !loggedIn}}
          accessibilityLabel={loggedIn ? '保存密钥' : '保存密钥（需先登录）'}>
          <GlassSurface
            forceFrosted
            blur
            blurAmount={22}
            glassType="regular"
            tintOpacity={0.6}
            style={[
              styles.pill,
              {
                borderColor: loggedIn
                  ? theme.colors.primary
                  : theme.colors.outlineVariant,
                opacity: checking || !loggedIn ? 0.45 : 1,
              },
            ]}>
            <Text
              style={[
                styles.pillText,
                {
                  color: loggedIn
                    ? theme.colors.primary
                    : theme.colors.onSurfaceVariant,
                  fontWeight: '800',
                },
              ]}>
              {checking ? '校验中' : '保存'}
            </Text>
          </GlassSurface>
        </Pressable>
        <Pressable
          onPress={onClear}
          hitSlop={4}
          accessibilityRole="button"
          accessibilityLabel="清除密钥">
          <GlassSurface
            forceFrosted
            blur
            blurAmount={22}
            glassType="regular"
            tintOpacity={0.6}
            style={[styles.pill, {borderColor: theme.colors.outlineVariant}]}>
            <Text
              style={[styles.pillText, {color: theme.colors.onSurfaceVariant}]}>
              清除
            </Text>
          </GlassSurface>
        </Pressable>
        {storeKey ? (
          <Text style={styles.bound} numberOfLines={1}>
            已绑定 · 尾号 {storeKey.slice(-4)} · 两处同步
          </Text>
        ) : null}
      </View>
      {/* 未登录说明：解释为什么保存键是灰的（避免用户以为是卡了） */}
      {!loggedIn ? (
        <Text style={[styles.tip, styles.tipWarn]}>
          未登录云端账号 · 保存功能不可用。请先到「我的 → 个人资料」登录，登录后才能保存
          API Key（登录后换手机也能取回）
        </Text>
      ) : null}
      {tip ? (
        <Text
          style={[
            styles.tip,
            tipTone === 'warn' && styles.tipWarn,
            tipTone === 'error' && {color: theme.colors.error},
          ]}>
          {tip}
        </Text>
      ) : null}
    </View>
  );
});

const createStyles = (theme: Theme) =>
  StyleSheet.create({
    input: {
      marginTop: 12,
    },
    actions: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 8,
      marginTop: 10,
      flexWrap: 'wrap',
    },
    // 磨砂胶囊：真模糊 + 1px 描边，边缘可见才有玻璃感
    // （GlassSurface 的液态玻璃描边层是全局关闭的 RIM_ENABLED=false）
    pill: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'center',
      borderRadius: 999,
      borderWidth: 1,
      paddingHorizontal: 16,
      paddingVertical: 8,
      minWidth: 78,
    },
    pillText: {
      fontSize: 13,
      fontWeight: '700',
    },
    bound: {
      fontSize: 11,
      color: theme.colors.primary,
      fontWeight: '600',
    },
    tip: {
      fontSize: 11.5,
      color: theme.colors.primary,
      marginTop: 8,
    },
    tipWarn: {
      color: '#D97706',
    },
    hint: {
      fontSize: 11,
      lineHeight: 15,
      color: theme.colors.onSurfaceVariant,
      marginTop: 6,
      marginLeft: 4,
    },
    hintWarn: {
      color: '#D97706',
    },
  });

export default EngineApiKeyField;
