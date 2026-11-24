import React from 'react';
import {Modal, Pressable, ScrollView, StyleSheet, View} from 'react-native';
import {Icon, Text} from 'react-native-paper';

import {useTheme} from '../hooks';
import {Theme} from '../utils/types';
import {GlassSurface} from './GlassSurface';
import {PHONE_CONTROL_MODELS} from '../services/modelDock/registry';
import {
  AccessibilityStatus,
  describeAccessibilityStatus,
} from '../services/phoneControl/accessibility';

/**
 * 「操作手机」开启流程的两步弹窗。
 *
 *   第一步  disclaimer —— 免责声明（逐条讲清楚截屏会发到哪儿、可能出什么事）
 *   第二步  permission —— 申请无障碍权限（截图 + 手势都靠它）
 *
 * 两步共用一个 Modal，切换时只换内容，读起来像「继续下一页」而不是两个弹窗闪。
 * 免责声明的同意状态持久化在 modelDockStore，用户同意过就不再重复弹。
 */
export interface PhoneControlDialogProps {
  visible: boolean;
  step: 'disclaimer' | 'permission';
  /** 无障碍权限的当前状态（父组件查询后传入）。 */
  accessibility: AccessibilityStatus;
  onAgreePolicy: () => void;
  onConfirm: () => void;
  onCancel: () => void;
  onOpenSettings: () => void;
  onRecheck: () => void;
}

/** 警示色：橙，深浅色模式都能看清（与密钥校验一致）。 */
const WARN_COLOR = '#D97706';

const Bullet: React.FC<{index: string; children: React.ReactNode}> = ({
  index,
  children,
}) => {
  const theme = useTheme();
  return (
    <View style={{flexDirection: 'row', marginTop: 10}}>
      <Text
        style={{
          width: 20,
          fontSize: 12.5,
          lineHeight: 19,
          fontWeight: '800',
          color: theme.colors.primary,
        }}>
        {index}
      </Text>
      <Text
        style={{
          flex: 1,
          fontSize: 12.5,
          lineHeight: 19,
          color: theme.colors.onSurfaceVariant,
        }}>
        {children}
      </Text>
    </View>
  );
};

export const PhoneControlDialog: React.FC<PhoneControlDialogProps> = ({
  visible,
  step,
  accessibility,
  onAgreePolicy,
  onConfirm,
  onCancel,
  onOpenSettings,
  onRecheck,
}) => {
  const theme = useTheme();
  const styles = createStyles(theme);
  const status = describeAccessibilityStatus(accessibility);
  const statusColor =
    status.tone === 'ok'
      ? theme.colors.primary
      : status.tone === 'warn'
        ? WARN_COLOR
        : theme.colors.onSurfaceVariant;

  const isPermission = step === 'permission';
  const granted = accessibility === 'granted';

  return (
    <Modal
      visible={visible}
      transparent
      animationType="fade"
      onRequestClose={onCancel}>
      <View style={styles.overlay}>
        <Pressable
          style={StyleSheet.absoluteFill}
          onPress={onCancel}
          accessibilityRole="button"
          accessibilityLabel="关闭弹窗"
        />
        <GlassSurface
          radius={22}
          backdrop="solid"
          glassType="regular"
          forceFrosted
          blur
          blurAmount={48}
          rimWidth={1.4}
          style={styles.card}>
          {/* 标题 */}
          <View style={styles.header}>
            <View style={styles.headerIcon}>
              <Icon
                source={isPermission ? 'shield-key-outline' : 'cellphone-cog'}
                size={20}
                color={theme.colors.primary}
              />
            </View>
            <View style={{flex: 1}}>
              <Text style={styles.title}>
                {isPermission ? '申请无障碍权限' : '开启「操作手机」前请阅读'}
              </Text>
              <Text style={styles.subtitle}>
                {isPermission
                  ? '截取屏幕 + 执行点击，都依赖这一项系统权限'
                  : '这一步只是了解风险，不会读取任何内容'}
              </Text>
            </View>
          </View>

          <ScrollView
            style={styles.body}
            contentContainerStyle={styles.bodyContent}
            showsVerticalScrollIndicator={false}>
            {isPermission ? (
              <>
                <Text style={styles.para}>
                  本应用需要一个「无障碍服务」，用来完成下面两件事：
                </Text>
                <Bullet index="·">
                  <Text style={styles.strong}>读取屏幕内容</Text>
                  ：把当前画面截成图片，作为模型判断「现在在哪一页」的依据。
                </Bullet>
                <Bullet index="·">
                  <Text style={styles.strong}>执行手势</Text>
                  ：按模型返回的坐标点按、滑动，以及返回上一页、回到桌面。
                </Bullet>

                <View style={styles.statusCard}>
                  <Text style={styles.statusLabel}>当前状态</Text>
                  <Text style={[styles.statusValue, {color: statusColor}]}>
                    {status.label}
                  </Text>
                </View>

                {accessibility === 'unknown' ? (
                  <Text style={styles.note}>
                    当前安装包不包含「操作手机」原生模块（或运行在非 Android
                    平台）， 无法检测也无法执行。请安装最新构建的安装包后再试。
                  </Text>
                ) : null}

                <Text style={styles.note}>
                  该权限只能操作界面，拿不到你的账号密码，也不会自动上传联系人。
                  随时可在「系统设置 → 无障碍」里关闭。
                </Text>
              </>
            ) : (
              <>
                <View style={styles.warnBar}>
                  <Icon source="alert-outline" size={15} color={WARN_COLOR} />
                  <Text style={styles.warnText}>
                    开启后，模型会逐步接管屏幕操作，请先读完下面 5 条。
                  </Text>
                </View>

                <Bullet index="1">
                  <Text style={styles.strong}>工作方式</Text>
                  ：每一步都会截取当前屏幕，连同屏幕上的控件文字一起，
                  发送给当前所用的模型服务（可能是智谱、通义，
                  也可能是你在扩展坞里配置的其他厂家），
                  模型返回点击/滑动/返回等动作，再由本机执行。
                </Bullet>
                <Bullet index="2">
                  <Text style={styles.strong}>隐私风险</Text>
                  ：截图可能包含聊天记录、短信与验证码、联系人、账号昵称、
                  甚至支付页面。这些画面会离开本机，由服务商按其隐私政策处理。
                  请勿在操控过程中处理支付、转账、改密码等敏感操作。
                </Bullet>
                <Bullet index="3">
                  <Text style={styles.strong}>误操作风险</Text>
                  ：模型可能点错位置、误发消息、误删内容或误触购买。
                  本功能不保证动作正确，请留意每一步的界面变化，随时可以关掉开关。
                </Bullet>
                <Bullet index="4">
                  <Text style={styles.strong}>额度消耗</Text>
                  ：每次决策都是一次模型调用，会消耗你账号的额度 （AutoGLM-Phone
                  目前限时免费，官方可能随时调整）。
                </Bullet>
                <Bullet index="5">
                  <Text style={styles.strong}>责任</Text>
                  ：本功能由你自行决定开启，
                  因使用产生的数据、账号或财产损失由你自行承担。
                </Bullet>

                <View style={styles.modelBox}>
                  <Text style={styles.modelBoxTitle}>专用决策模型（界面级联时使用；树模式用你当前的对话模型）</Text>
                  {PHONE_CONTROL_MODELS.map(m => (
                    <View key={m.modelName} style={styles.modelRow}>
                      <Icon
                        source="check-circle-outline"
                        size={14}
                        color={theme.colors.primary}
                      />
                      <Text style={styles.modelText}>
                        {m.vendor} · {m.label}
                        <Text style={styles.modelMeta}>（{m.modelName}）</Text>
                      </Text>
                    </View>
                  ))}
                  <Text style={styles.modelHint}>
                    只有具备「看图 → 输出动作」能力的 GUI 专用模型才能操控手机，
                    普通对话模型无法完成。请确保该厂家已填写 API Key。
                  </Text>
                </View>
              </>
            )}
          </ScrollView>

          {/* 底部操作 */}
          <View style={styles.actions}>
            {isPermission ? (
              <>
                <Pill
                  label="稍后再说"
                  onPress={onCancel}
                  color={theme.colors.onSurfaceVariant}
                  border={theme.colors.outlineVariant}
                />
                <Pill
                  label={
                    granted
                      ? '完成'
                      : accessibility === 'denied'
                        ? '去系统设置开启'
                        : '关闭'
                  }
                  onPress={
                    accessibility === 'denied'
                      ? onOpenSettings
                      : granted
                        ? onConfirm
                        : onCancel
                  }
                  color={theme.colors.primary}
                  border={theme.colors.primary}
                  bold
                />
              </>
            ) : (
              <>
                <Pill
                  label="不同意"
                  onPress={onCancel}
                  color={theme.colors.onSurfaceVariant}
                  border={theme.colors.outlineVariant}
                />
                <Pill
                  label="同意并继续"
                  onPress={onAgreePolicy}
                  color={theme.colors.primary}
                  border={theme.colors.primary}
                  bold
                />
              </>
            )}
          </View>

          {isPermission &&
          (accessibility === 'denied' || accessibility === 'unknown') ? (
            <Pressable onPress={onRecheck} style={styles.recheck}>
              <Text style={styles.recheckText}>
                我已在系统设置中开启，重新检测
              </Text>
            </Pressable>
          ) : null}
        </GlassSurface>
      </View>
    </Modal>
  );
};

const Pill: React.FC<{
  label: string;
  onPress: () => void;
  color: string;
  border: string;
  bold?: boolean;
}> = ({label, onPress, color, border, bold}) => (
  <Pressable
    onPress={onPress}
    hitSlop={4}
    accessibilityRole="button"
    accessibilityLabel={label}>
    <GlassSurface
      forceFrosted
      blur
      blurAmount={22}
      glassType="regular"
      tintOpacity={0.6}
      style={[pillStyles.pill, {borderColor: border}]}>
      <Text
        style={[pillStyles.text, {color, fontWeight: bold ? '800' : '600'}]}>
        {label}
      </Text>
    </GlassSurface>
  </Pressable>
);

const pillStyles = StyleSheet.create({
  pill: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: 999,
    borderWidth: 1,
    paddingHorizontal: 16,
    paddingVertical: 9,
    minWidth: 92,
  },
  text: {
    fontSize: 13,
  },
});

const createStyles = (theme: Theme) =>
  StyleSheet.create({
    overlay: {
      flex: 1,
      backgroundColor: 'rgba(0,0,0,0.45)',
      justifyContent: 'center',
      padding: 20,
    },
    card: {
      borderRadius: 22,
      padding: 18,
      maxHeight: '86%',
      elevation: 12,
    },
    header: {
      flexDirection: 'row',
      alignItems: 'flex-start',
      gap: 10,
      marginBottom: 10,
    },
    headerIcon: {
      width: 36,
      height: 36,
      borderRadius: 12,
      alignItems: 'center',
      justifyContent: 'center',
      backgroundColor: theme.colors.primaryContainer,
    },
    title: {
      fontSize: 16,
      fontWeight: '800',
      color: theme.colors.onSurface,
    },
    subtitle: {
      fontSize: 11.5,
      lineHeight: 16,
      color: theme.colors.onSurfaceVariant,
      marginTop: 2,
    },
    body: {
      maxHeight: 400,
    },
    bodyContent: {
      paddingBottom: 6,
    },
    para: {
      fontSize: 12.5,
      lineHeight: 19,
      color: theme.colors.onSurfaceVariant,
    },
    strong: {
      fontWeight: '700',
      color: theme.colors.onSurface,
    },
    warnBar: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 6,
      paddingVertical: 8,
      paddingHorizontal: 10,
      borderRadius: 10,
      backgroundColor: 'rgba(217,119,6,0.12)',
    },
    warnText: {
      flex: 1,
      fontSize: 12,
      lineHeight: 17,
      color: WARN_COLOR,
      fontWeight: '600',
    },
    statusCard: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      marginTop: 14,
      paddingVertical: 10,
      paddingHorizontal: 12,
      borderRadius: 12,
      borderWidth: 1,
      borderColor: theme.colors.outlineVariant,
    },
    statusLabel: {
      fontSize: 12.5,
      color: theme.colors.onSurfaceVariant,
    },
    statusValue: {
      fontSize: 13,
      fontWeight: '800',
    },
    note: {
      fontSize: 11.5,
      lineHeight: 17,
      color: theme.colors.onSurfaceVariant,
      marginTop: 12,
    },
    modelBox: {
      marginTop: 16,
      padding: 12,
      borderRadius: 12,
      borderWidth: 1,
      borderColor: theme.colors.outlineVariant,
    },
    modelBoxTitle: {
      fontSize: 12,
      fontWeight: '800',
      color: theme.colors.onSurface,
      marginBottom: 8,
    },
    modelRow: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 6,
      marginBottom: 4,
    },
    modelText: {
      fontSize: 12.5,
      color: theme.colors.onSurface,
      fontWeight: '600',
    },
    modelMeta: {
      fontSize: 11,
      color: theme.colors.onSurfaceVariant,
      fontWeight: '400',
    },
    modelHint: {
      fontSize: 11,
      lineHeight: 16,
      color: theme.colors.onSurfaceVariant,
      marginTop: 6,
    },
    actions: {
      flexDirection: 'row',
      justifyContent: 'flex-end',
      gap: 10,
      marginTop: 16,
    },
    recheck: {
      alignSelf: 'center',
      paddingVertical: 8,
    },
    recheckText: {
      fontSize: 12,
      color: theme.colors.primary,
      fontWeight: '600',
    },
  });
