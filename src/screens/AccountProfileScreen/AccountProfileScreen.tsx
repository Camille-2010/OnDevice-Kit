import React, {useMemo, useState, useEffect, useRef} from 'react';
import {
  Alert,
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from 'react-native';
import {observer} from 'mobx-react';
import {useNavigation} from '@react-navigation/native';
import {NavigationProp} from '@react-navigation/native';
// react-native-image-crop-picker 改为函数内懒加载（见 pickAvatar），避免新架构下
// 模块顶层 getEnforcing('RNCImageCropPicker') 崩溃；该库 Android 仍是旧架构模块。

import {KeyboardAvoidingView} from 'react-native-keyboard-controller';
import {ensurePhotoPermission} from '../../utils/androidPermission';
import {Icon} from 'react-native-paper';

import {SubHeader} from '../../components/SubHeader';
import {SectionLabel} from '../../components/SectionLabel';
import {UserAvatar} from '../../components/Avatar/UserAvatar';
import {PillLabel} from '../../components/PillLabel';
import {SurfaceCard, GlassTextField} from '../../components/GlassSurface';
import {userStore} from '../../store';
import {useTheme} from '../../hooks';
import {createStyles} from './styles';
import {
  sendEmailCode,
  verifyCodeSignIn,
  verifyCodeRegister,
  isUsernameTaken,
  signInWithIdAndPassword,
  validatePassword,
  validateUsername,
  signOutCloud,
  sendPasswordResetCode,
  type CloudUser,
} from '../../services/cloudbase/auth';
import {syncProfileSilently} from '../../services/cloudbase/profileSync';
import {resumeKpiLocalSave} from '../../services/modelDock/kpi';
import {isCloudBaseConfigured} from '../../services/cloudbase';

type Field = 'name' | 'bio' | 'username';

const FIELD_META: Record<
  Field,
  {
    label: string;
    placeholder: string;
    inputPlaceholder?: string;
    multiline?: boolean;
  }
> = {
  name: {label: '名字', placeholder: '给自己起个名字'},
  bio: {label: '简介', placeholder: '点击添加个人简介', multiline: true},
  username: {label: '用户名', placeholder: '登录云端后用于唯一标识'},
};

const PROFILE_FIELDS: Field[] = ['name', 'bio', 'username'];

const RESEND_SECONDS = 60;

/** QQ 邮箱：纯数字自动补 @qq.com；必须是 @qq.com 格式。返回 null 表示无效。 */
const normalizeQqEmail = (raw: string): string | null => {
  const v = raw.trim();
  if (!v) {
    return null;
  }
  const normalized = /^\d+$/.test(v) ? `${v}@qq.com` : v;
  return /^[^\s@]+@qq\.com$/i.test(normalized) ? normalized : null;
};

/**
 * 个人资料页。
 *
 * 本机资料存 userStore；「云端账号」区走 CloudBase。新用户用 QQ 邮箱验证码注册，
 * 同时设置用户名和密码（密码 8-32 位、含字母和数字）；老用户可以直接用验证码登录，
 * 换设备时也能改用「用户名 / 邮箱 + 密码」登录。会话由 SDK 持久化到 mmkv，
 * 登录成功后自动把 名字 / 用户名 / 头像 同步到云端资料。
 */
export const AccountProfileScreen: React.FC = observer(() => {
  const navigation = useNavigation<NavigationProp<any>>();
  const theme = useTheme();
  const styles = useMemo(() => createStyles(theme), [theme]);

  const [editing, setEditing] = useState<Field | null>(null);
  const [draft, setDraft] = useState('');

  // ---- 云端登录流程状态 ----
  const [cloudModal, setCloudModal] = useState(false);
  const [cloudStep, setCloudStep] = useState<'email' | 'code' | 'password'>(
    'email',
  );
  const [cloudEmailDraft, setCloudEmailDraft] = useState('');
  const [cloudSentEmail, setCloudSentEmail] = useState('');
  const [cloudCode, setCloudCode] = useState('');
  // 发码后服务端告知：该邮箱是否已注册（决定输码后的提交分支）
  const [cloudIsUser, setCloudIsUser] = useState(false);
  const [verificationId, setVerificationId] = useState('');
  // 新用户注册补充字段
  const [regUsername, setRegUsername] = useState('');
  const [regPassword, setRegPassword] = useState('');
  // 账号密码登录（跨设备）
  const [loginId, setLoginId] = useState('');
  const [loginPassword, setLoginPassword] = useState('');
  const [sending, setSending] = useState(false);
  const [verifying, setVerifying] = useState(false);
  const [cloudError, setCloudError] = useState('');
  const [countdown, setCountdown] = useState(0);
  // ---- 修改密码（必须过邮箱验证码） ----
  // （资料同步已全自动静默，见 profileSync.ts；这里不再有手动同步入口）
  const [pwModal, setPwModal] = useState(false);
  const [pwStep, setPwStep] = useState<'send' | 'code'>('send');
  const [pwCode, setPwCode] = useState('');
  const [pwNew, setPwNew] = useState('');
  const [pwConfirm, setPwConfirm] = useState('');
  const [pwSending, setPwSending] = useState(false);
  const [pwBusy, setPwBusy] = useState(false);
  const [pwError, setPwError] = useState('');
  const [pwCountdown, setPwCountdown] = useState(0);
  const pwVerifyRef = useRef<
    | ((
        nonce: string,
        newPassword: string,
      ) => Promise<{
        ok: boolean;
        error?: string;
      }>)
    | null
  >(null);

  // 倒计时
  useEffect(() => {
    if (countdown <= 0) {
      return;
    }
    const t = setTimeout(() => setCountdown(c => c - 1), 1000);
    return () => clearTimeout(t);
  }, [countdown]);

  // 改密验证码倒计时
  useEffect(() => {
    if (pwCountdown <= 0) {
      return;
    }
    const t = setTimeout(() => setPwCountdown(c => c - 1), 1000);
    return () => clearTimeout(t);
  }, [pwCountdown]);

  const valueOf = (f: Field): string => {
    switch (f) {
      case 'name':
        return userStore.name;
      case 'bio':
        return userStore.bio;
      case 'username':
        return userStore.username;
    }
  };

  const openEdit = (field: Field) => {
    setDraft(valueOf(field));
    setEditing(field);
  };

  const save = () => {
    if (!editing) {
      return;
    }
    if (editing === 'name') {
      userStore.setName(draft);
    } else if (editing === 'bio') {
      userStore.setBio(draft);
    } else {
      userStore.setUsername(draft);
    }
    setEditing(null);
    // 已登录时立刻把改动推到云端（未登录的等登录后补推）
    if (userStore.isCloudLoggedIn) {
      void syncProfileSilently();
    }
  };

  const pickAvatar = async () => {
    if (!(await ensurePhotoPermission())) {
      return;
    }
    try {
      // 选图 + 圆形裁剪：用户可自行拖动/缩放裁剪框定位头像区域
      const ImagePickerModule = require('react-native-image-crop-picker');
      const ImagePicker = ImagePickerModule.default || ImagePickerModule;
      const image = await ImagePicker.openPicker({
        mediaType: 'photo',
        cropping: true,
        cropperCircleOverlay: true,
        width: 512,
        height: 512,
        // 选图阶段就限尺寸 + 压质量：原图直接变小，
        // 上传前的压缩几乎不用再降采样，200KB 更容易稳达标
        maxWidth: 512,
        maxHeight: 512,
        quality: 0.85,
        includeBase64: false,
        cropperToolbarTitle: '调整头像',
        cropperActiveWidgetColor: theme.colors.primary,
        cropperToolbarColor: theme.dark ? '#1B1B1F' : '#FFFFFF',
        cropperToolbarWidgetColor: theme.colors.onSurface,
        cropperStatusBarLight: !theme.dark,
      });
      const path = image?.path;
      if (path) {
        // 裁剪产物在 cache 目录，会被系统清理 → 头像变空白黄圆。
        // 复制到 Documents 固定路径再存，路径长期有效（上传链路同样读它）。
        const {persistAvatar} = require('../../utils/imageCompress');
        const stableUri = await persistAvatar(path);
        userStore.setAvatarUri(stableUri);
        // 已登录时立刻把新头像推到云端
        if (userStore.isCloudLoggedIn) {
          void syncProfileSilently();
        }
      }
    } catch (e: any) {
      // 用户主动取消不算错误；其它失败给出提示（避免「点了没反应」）
      if (e?.code === 'E_PICKER_CANCELLED') {
        return;
      }
      Alert.alert(
        '更换头像失败',
        e?.message ?? '无法打开图片选择器，请稍后重试',
      );
    }
  };

  const onAvatarPress = () => {
    Alert.alert('头像', '选择一张图片作为头像', [
      {text: '更换头像', onPress: () => void pickAvatar()},
      ...(userStore.avatarUri
        ? [
            {
              text: '恢复默认头像',
              style: 'destructive' as const,
              // 必须同时推云端：否则云端还留着旧头像，下次同步会被拉回来
              // （用户会看到「恢复默认后重启又变回旧头像」）。
              onPress: () => {
                userStore.resetAvatar();
                if (userStore.isCloudLoggedIn) {
                  void syncProfileSilently();
                }
              },
            },
          ]
        : []),
      {text: '取消', style: 'cancel' as const},
    ]);
  };

  // ---- 云端：发送验证码（老用户/新用户同一入口，服务端返回 is_user 分叉） ----
  const sendCode = async () => {
    const email = normalizeQqEmail(cloudEmailDraft);
    if (!email) {
      setCloudError('请输入有效的 QQ 邮箱，例如 123456@qq.com');
      return;
    }
    setCloudError('');
    setSending(true);
    try {
      const res = await sendEmailCode(email);
      if (!res.ok) {
        setCloudError(res.error);
        return;
      }
      setCloudSentEmail(email);
      setVerificationId(res.data.verificationId);
      setCloudIsUser(res.data.isUser);
      setCloudCode('');
      setCloudStep('code');
      setCountdown(RESEND_SECONDS);
    } finally {
      setSending(false);
    }
  };

  const resendCode = async () => {
    if (countdown > 0 || sending) {
      return;
    }
    await sendCode();
  };

  // ---- 云端：验证码校验 + 登录后同步资料 ----
  const verifyCode = async () => {
    const code = cloudCode.trim();
    if (!/^\d{4,8}$/.test(code)) {
      setCloudError('请输入邮箱收到的验证码（数字）');
      return;
    }
    if (!verificationId) {
      setCloudError('请先发送验证码');
      setCloudStep('email');
      return;
    }
    // 新用户：先本地校验用户名 + 密码
    if (!cloudIsUser) {
      const usernameErr = validateUsername(regUsername);
      if (usernameErr) {
        setCloudError(usernameErr);
        return;
      }
      const passwordErr = validatePassword(regPassword);
      if (passwordErr) {
        setCloudError(passwordErr);
        return;
      }
    }
    setCloudError('');
    setVerifying(true);
    try {
      // 用户名查重（仅注册）
      if (!cloudIsUser) {
        const taken = await isUsernameTaken(regUsername);
        if (taken === true) {
          setCloudError('该用户名已被占用，换一个试试');
          return;
        }
        const res = await verifyCodeRegister({
          email: cloudSentEmail,
          code,
          verificationId,
          username: regUsername,
          password: regPassword,
        });
        await finishCloudAuth(res);
        return;
      }
      const res = await verifyCodeSignIn({
        email: cloudSentEmail,
        code,
        verificationId,
      });
      await finishCloudAuth(res);
    } finally {
      setVerifying(false);
    }
  };

  // 登录/注册成功后统一收尾：写本地身份 → 关弹窗 → 静默同步资料（无任何弹窗）
  const finishCloudAuth = async (res: {
    ok: boolean;
    data?: CloudUser;
    error?: string;
  }) => {
    if (!res.ok || !res.data) {
      setCloudError(res.error ?? '登录失败，请重试');
      return;
    }
    userStore.setCloudLogin({
      uid: res.data.uid,
      email: res.data.email ?? cloudSentEmail,
    });
    setCloudModal(false);
    // 立刻把云端资料拉回本机（老用户换设备登录 → 头像/名字/用户名/简介一次性回来）
    await syncProfileSilently();
  };

  // ---- 云端：账号（用户名/邮箱）+ 密码 登录（跨设备） ----
  const passwordSignIn = async () => {
    setCloudError('');
    setVerifying(true);
    try {
      const res = await signInWithIdAndPassword({
        id: loginId,
        password: loginPassword,
      });
      await finishCloudAuth(res);
    } finally {
      setVerifying(false);
    }
  };

  const openCloudLogin = () => {
    setCloudStep('email');
    setCloudEmailDraft(userStore.email);
    setCloudSentEmail('');
    setCloudCode('');
    setCloudIsUser(false);
    setVerificationId('');
    setRegUsername('');
    setRegPassword('');
    setLoginId('');
    setLoginPassword('');
    setCloudError('');
    setCountdown(0);
    setCloudModal(true);
  };

  const onCloudRowPress = () => {
    if (!isCloudBaseConfigured) {
      Alert.alert('云端账号', 'CloudBase 未配置（缺环境 ID 或 Key）');
      return;
    }
    if (userStore.isCloudLoggedIn) {
      return; // 已登录：账号行仅展示，操作走下面的 修改密码 / 退出登录 行
    }
    openCloudLogin();
  };

  // ---- 修改密码：QQ 邮箱验证码验证后才允许改 ----
  const openPwModal = () => {
    setPwStep('send');
    setPwCode('');
    setPwNew('');
    setPwConfirm('');
    setPwError('');
    setPwCountdown(0);
    pwVerifyRef.current = null;
    setPwModal(true);
  };

  const sendPwCode = async () => {
    if (pwSending || pwCountdown > 0) {
      return;
    }
    setPwError('');
    setPwSending(true);
    try {
      const res = await sendPasswordResetCode(userStore.email);
      if (!res.ok) {
        setPwError(res.error);
        return;
      }
      pwVerifyRef.current = res.data.verify;
      setPwStep('code');
      setPwCountdown(60);
    } finally {
      setPwSending(false);
    }
  };

  const submitPw = async () => {
    const code = pwCode.trim();
    if (!/^\d{4,8}$/.test(code)) {
      setPwError('请输入邮箱收到的验证码');
      return;
    }
    if (pwNew !== pwConfirm) {
      setPwError('两次输入的新密码不一致');
      return;
    }
    const passwordErr = validatePassword(pwNew);
    if (passwordErr) {
      setPwError(passwordErr);
      return;
    }
    if (!pwVerifyRef.current) {
      setPwError('请先发送验证码');
      setPwStep('send');
      return;
    }
    setPwError('');
    setPwBusy(true);
    try {
      const res = await pwVerifyRef.current(code, pwNew);
      if (!res.ok) {
        setPwError(res.error ?? '修改密码失败');
        return;
      }
      setPwModal(false);
      Alert.alert(
        '密码已修改',
        '下次可用「用户名/邮箱 + 新密码」登录；邮箱验证码登录不受影响。',
      );
    } finally {
      setPwBusy(false);
    }
  };

  const confirmSignOut = () => {
    Alert.alert('退出登录', `退出 ${userStore.email}？本地资料会保留。`, [
      {
        text: '退出登录',
        style: 'destructive',
        onPress: () => {
          void signOutCloud().then(() => {
            userStore.clearCloudLogin();
            // KPI 之前处于「只留内存、不落盘」状态：退出后把内存写回磁盘，
            // 否则未登录期间记录的统计在 App 退出时全部丢失。
            resumeKpiLocalSave();
          });
        },
      },
      {text: '取消', style: 'cancel'},
    ]);
  };

  const renderRow = (field: Field, isLast: boolean) => {
    const meta = FIELD_META[field];
    const value = valueOf(field);
    return (
      <React.Fragment key={field}>
        <TouchableOpacity
          style={styles.row}
          onPress={() => openEdit(field)}
          activeOpacity={0.7}
          accessibilityRole="button">
          <Text style={styles.rowLabel}>{meta.label}</Text>
          {value ? (
            <Text style={styles.rowValue} numberOfLines={1}>
              {value}
            </Text>
          ) : (
            <Text style={styles.rowValuePlaceholder} numberOfLines={1}>
              {meta.placeholder}
            </Text>
          )}
          <Icon
            source="chevron-right"
            size={20}
            color={theme.colors.onSurfaceVariant}
          />
        </TouchableOpacity>
        {!isLast ? <View style={styles.divider} /> : null}
      </React.Fragment>
    );
  };

  const loggedIn = userStore.isCloudLoggedIn;

  return (
    <View style={styles.root}>
      <SubHeader title="个人资料" onBack={() => navigation.goBack()} pinned />
      <ScrollView
        style={styles.scroll}
        contentContainerStyle={styles.content}
        showsVerticalScrollIndicator={false}>
        <View style={styles.avatarBlock}>
          <TouchableOpacity
            style={styles.avatarHit}
            onPress={onAvatarPress}
            activeOpacity={0.8}>
            <View style={styles.avatar}>
              <UserAvatar size={38} imgStyle={styles.avatarImg} />
            </View>
            <PillLabel style={styles.avatarEditPill} radius={12}>
              <Icon
                source="camera-outline"
                size={15}
                color={theme.colors.primary}
              />
              <Text style={styles.avatarEditText}>更换头像</Text>
            </PillLabel>
          </TouchableOpacity>
          {userStore.avatarUri ? (
            <TouchableOpacity
              style={styles.resetLink}
              onPress={() => userStore.resetAvatar()}>
              <Text style={styles.resetLinkText}>恢复默认头像</Text>
            </TouchableOpacity>
          ) : null}
        </View>

        <SectionLabel title="修改资料" style={styles.sectionLabel} />
        <SurfaceCard style={styles.group} forceFrosted blur>
          {PROFILE_FIELDS.map((f, i) =>
            renderRow(f, i === PROFILE_FIELDS.length - 1),
          )}
        </SurfaceCard>

        <SectionLabel title="云端账号" style={styles.sectionLabel} />
        <SurfaceCard style={styles.group} forceFrosted blur>
          <TouchableOpacity
            style={styles.row}
            onPress={onCloudRowPress}
            activeOpacity={0.7}
            accessibilityRole="button">
            <Text style={styles.rowLabel}>
              {loggedIn ? '账号' : '登录 / 注册'}
            </Text>
            {loggedIn ? (
              <Text style={styles.rowValue} numberOfLines={1}>
                {userStore.email}
              </Text>
            ) : (
              <Text style={styles.rowValuePlaceholder} numberOfLines={1}>
                {isCloudBaseConfigured
                  ? 'QQ 邮箱验证码登录 / 注册'
                  : 'CloudBase 未配置'}
              </Text>
            )}
            {loggedIn ? (
              <PillLabel
                style={styles.statusPill}
                radius={10}
                tint="#10B981"
                tintOpacity={0.16}>
                <Text style={styles.statusText}>已登录</Text>
              </PillLabel>
            ) : (
              <Icon
                source="chevron-right"
                size={20}
                color={theme.colors.onSurfaceVariant}
              />
            )}
          </TouchableOpacity>
          {loggedIn ? (
            <>
              <View style={styles.divider} />
              <TouchableOpacity
                style={styles.row}
                onPress={openPwModal}
                activeOpacity={0.7}
                accessibilityRole="button">
                <Text style={styles.rowLabel}>修改密码</Text>
                <Text style={styles.rowValuePlaceholder} numberOfLines={1}>
                  需通过 QQ 邮箱验证码验证
                </Text>
                <Icon
                  source="chevron-right"
                  size={20}
                  color={theme.colors.onSurfaceVariant}
                />
              </TouchableOpacity>
              <View style={styles.divider} />
              <TouchableOpacity
                style={styles.row}
                onPress={confirmSignOut}
                activeOpacity={0.7}
                accessibilityRole="button">
                <Text style={[styles.rowLabel, styles.signOutLabel]}>
                  退出登录
                </Text>
              </TouchableOpacity>
            </>
          ) : null}
        </SurfaceCard>
        {/* 云端账号说明：与上面两张分组卡同一材质/圆角，用彩色图标把这句小话收成一张卡 */}
        <SurfaceCard style={styles.hintCard} forceFrosted blur>
          <View style={styles.hintIconWrap}>
            <Icon
              source="shield-account-outline"
              size={19}
              color={theme.colors.primary}
            />
          </View>
          <Text style={styles.cloudHint}>
            {loggedIn
              ? '登录态由本机安全存储（mmkv）；资料改动会自动同步到云端，换设备登录后自动拉回。'
              : 'QQ 邮箱验证码注册 / 登录：新用户需设置用户名和密码（8-32 位，含字母和数字），之后可在任何设备用用户名密码或邮箱验证码登录。'}
          </Text>
        </SurfaceCard>
      </ScrollView>

      {/* 资料字段编辑弹窗 */}
      <Modal
        visible={editing !== null}
        transparent
        animationType="fade"
        onRequestClose={() => setEditing(null)}>
        <KeyboardAvoidingView style={styles.modalBackdrop} behavior="padding">
          {/* 点空白处关闭（放最底层） */}
          <Pressable
            style={StyleSheet.absoluteFill}
            onPress={() => setEditing(null)}
          />
          <Pressable onPress={() => {}}>
            <SurfaceCard style={styles.modalCard} forceFrosted blur>
              <Text style={styles.modalTitle}>
                {editing ? FIELD_META[editing].label : ''}
              </Text>
              <GlassTextField
                label={editing ? FIELD_META[editing].label : ''}
                value={draft}
                onChangeText={setDraft}
                placeholder={
                  editing
                    ? (FIELD_META[editing].inputPlaceholder ??
                      FIELD_META[editing].placeholder)
                    : ''
                }
                multiline={editing ? FIELD_META[editing].multiline : false}
                autoFocus
              />
              <View style={styles.modalActions}>
                <TouchableOpacity
                  style={styles.modalBtn}
                  onPress={() => setEditing(null)}>
                  <Text
                    style={[
                      styles.modalBtnText,
                      {color: theme.colors.onSurfaceVariant},
                    ]}>
                    取消
                  </Text>
                </TouchableOpacity>
                <TouchableOpacity style={styles.modalBtn} onPress={save}>
                  <Text
                    style={[
                      styles.modalBtnText,
                      {color: theme.colors.primary},
                    ]}>
                    保存
                  </Text>
                </TouchableOpacity>
              </View>
            </SurfaceCard>
          </Pressable>
        </KeyboardAvoidingView>
      </Modal>

      {/* 云端邮箱验证码登录弹窗 */}
      <Modal
        visible={cloudModal}
        transparent
        animationType="fade"
        onRequestClose={() =>
          verifying || sending ? null : setCloudModal(false)
        }>
        <KeyboardAvoidingView style={styles.modalBackdrop} behavior="padding">
          <Pressable
            style={StyleSheet.absoluteFill}
            onPress={() => !verifying && !sending && setCloudModal(false)}
          />
          <Pressable onPress={() => {}}>
            <SurfaceCard style={styles.modalCard} forceFrosted blur>
              <Text style={styles.modalTitle}>
                {cloudStep === 'password' ? '账号密码登录' : '邮箱验证码登录'}
              </Text>

              {cloudStep === 'email' ? (
                <>
                  <Text style={styles.cloudStepHint}>
                    输入 QQ
                    邮箱发送验证码；新用户会要求设置用户名和密码，老用户直接登录。
                  </Text>
                  <GlassTextField
                    label="QQ 邮箱"
                    value={cloudEmailDraft}
                    onChangeText={setCloudEmailDraft}
                    placeholder="输入 QQ 号或 123456@qq.com"
                    autoFocus
                    keyboardType="email-address"
                  />
                  <TouchableOpacity
                    style={[
                      styles.primaryBtn,
                      sending && styles.primaryBtnDisabled,
                    ]}
                    onPress={() => void sendCode()}
                    disabled={sending}
                    accessibilityRole="button">
                    <Text style={styles.primaryBtnText}>
                      {sending ? '发送中…' : '发送验证码'}
                    </Text>
                  </TouchableOpacity>
                  <TouchableOpacity
                    style={styles.resendBtn}
                    onPress={() => setCloudStep('password')}
                    accessibilityRole="button">
                    <Text style={styles.resendText}>
                      已有账号？用用户名和密码登录
                    </Text>
                  </TouchableOpacity>
                </>
              ) : cloudStep === 'code' ? (
                <>
                  <Text style={styles.cloudStepHint}>
                    验证码已发送至 {cloudSentEmail}，请查收（注意垃圾箱）。
                    {cloudIsUser
                      ? '检测到已有账号，直接登录。'
                      : '新邮箱：请同时设置用户名和密码，注册一步完成。'}
                  </Text>
                  <GlassTextField
                    label="验证码"
                    value={cloudCode}
                    onChangeText={setCloudCode}
                    placeholder="输入邮箱收到的验证码"
                    autoFocus
                    keyboardType="number-pad"
                  />
                  {!cloudIsUser ? (
                    <>
                      <GlassTextField
                        label="用户名（登录 ID）"
                        value={regUsername}
                        onChangeText={setRegUsername}
                        placeholder="3-20 位，字母 / 数字 / 下划线"
                        autoCapitalize="none"
                      />
                      <GlassTextField
                        label="密码"
                        value={regPassword}
                        onChangeText={setRegPassword}
                        placeholder="8-32 位，必须包含字母和数字"
                        secureTextEntry
                        autoCapitalize="none"
                      />
                    </>
                  ) : null}
                  <TouchableOpacity
                    style={[
                      styles.primaryBtn,
                      verifying && styles.primaryBtnDisabled,
                    ]}
                    onPress={() => void verifyCode()}
                    disabled={verifying}
                    accessibilityRole="button">
                    <Text style={styles.primaryBtnText}>
                      {verifying
                        ? '提交中…'
                        : cloudIsUser
                          ? '验证并登录'
                          : '验证并注册'}
                    </Text>
                  </TouchableOpacity>
                  <TouchableOpacity
                    style={styles.resendBtn}
                    onPress={() => void resendCode()}
                    disabled={countdown > 0 || sending}
                    accessibilityRole="button">
                    <Text
                      style={[
                        styles.resendText,
                        countdown > 0 && styles.resendTextDisabled,
                      ]}>
                      {countdown > 0
                        ? `${countdown}s 后可重新发送`
                        : sending
                          ? '发送中…'
                          : '重新发送验证码'}
                    </Text>
                  </TouchableOpacity>
                </>
              ) : (
                <>
                  <Text style={styles.cloudStepHint}>
                    用注册时设置的用户名（或邮箱）和密码登录，可在任何设备使用。
                  </Text>
                  <GlassTextField
                    label="用户名或邮箱"
                    value={loginId}
                    onChangeText={setLoginId}
                    placeholder="用户名，或 123456@qq.com"
                    autoFocus
                    autoCapitalize="none"
                  />
                  <GlassTextField
                    label="密码"
                    value={loginPassword}
                    onChangeText={setLoginPassword}
                    placeholder="密码"
                    secureTextEntry
                    autoCapitalize="none"
                  />
                  <TouchableOpacity
                    style={[
                      styles.primaryBtn,
                      verifying && styles.primaryBtnDisabled,
                    ]}
                    onPress={() => void passwordSignIn()}
                    disabled={verifying}
                    accessibilityRole="button">
                    <Text style={styles.primaryBtnText}>
                      {verifying ? '登录中…' : '登录'}
                    </Text>
                  </TouchableOpacity>
                  <TouchableOpacity
                    style={styles.resendBtn}
                    onPress={() => setCloudStep('email')}
                    accessibilityRole="button">
                    <Text style={styles.resendText}>返回验证码登录</Text>
                  </TouchableOpacity>
                </>
              )}

              {cloudError ? (
                <Text style={styles.cloudError}>{cloudError}</Text>
              ) : null}
            </SurfaceCard>
          </Pressable>
        </KeyboardAvoidingView>
      </Modal>

      {/* 修改密码弹窗：必须先过 QQ 邮箱验证码 */}
      <Modal
        visible={pwModal}
        transparent
        animationType="fade"
        onRequestClose={() => (pwBusy || pwSending ? null : setPwModal(false))}>
        <KeyboardAvoidingView style={styles.modalBackdrop} behavior="padding">
          <Pressable
            style={StyleSheet.absoluteFill}
            onPress={() => !pwBusy && !pwSending && setPwModal(false)}
          />
          <Pressable onPress={() => {}}>
            <SurfaceCard style={styles.modalCard} forceFrosted blur>
              <Text style={styles.modalTitle}>修改密码</Text>

              {pwStep === 'send' ? (
                <>
                  <Text style={styles.cloudStepHint}>
                    验证码将发送至 {userStore.email}，验证通过后才能设置新密码。
                  </Text>
                  <TouchableOpacity
                    style={[
                      styles.primaryBtn,
                      pwSending && styles.primaryBtnDisabled,
                    ]}
                    onPress={() => void sendPwCode()}
                    disabled={pwSending}
                    accessibilityRole="button">
                    <Text style={styles.primaryBtnText}>
                      {pwSending ? '发送中…' : '发送验证码'}
                    </Text>
                  </TouchableOpacity>
                </>
              ) : (
                <>
                  <Text style={styles.cloudStepHint}>
                    验证码已发送至 {userStore.email}，请查收（注意垃圾箱）。
                  </Text>
                  <GlassTextField
                    label="验证码"
                    value={pwCode}
                    onChangeText={setPwCode}
                    placeholder="输入邮箱收到的验证码"
                    autoFocus
                    keyboardType="number-pad"
                  />
                  <GlassTextField
                    label="新密码"
                    value={pwNew}
                    onChangeText={setPwNew}
                    placeholder="8-32 位，必须包含字母和数字"
                    secureTextEntry
                    autoCapitalize="none"
                  />
                  <GlassTextField
                    label="确认新密码"
                    value={pwConfirm}
                    onChangeText={setPwConfirm}
                    placeholder="再输入一次新密码"
                    secureTextEntry
                    autoCapitalize="none"
                  />
                  <TouchableOpacity
                    style={[
                      styles.primaryBtn,
                      pwBusy && styles.primaryBtnDisabled,
                    ]}
                    onPress={() => void submitPw()}
                    disabled={pwBusy}
                    accessibilityRole="button">
                    <Text style={styles.primaryBtnText}>
                      {pwBusy ? '提交中…' : '确认修改'}
                    </Text>
                  </TouchableOpacity>
                  <TouchableOpacity
                    style={styles.resendBtn}
                    onPress={() => void sendPwCode()}
                    disabled={pwCountdown > 0 || pwSending}
                    accessibilityRole="button">
                    <Text
                      style={[
                        styles.resendText,
                        pwCountdown > 0 && styles.resendTextDisabled,
                      ]}>
                      {pwCountdown > 0
                        ? `${pwCountdown}s 后可重新发送`
                        : pwSending
                          ? '发送中…'
                          : '重新发送验证码'}
                    </Text>
                  </TouchableOpacity>
                </>
              )}

              {pwError ? (
                <Text style={styles.cloudError}>{pwError}</Text>
              ) : null}
            </SurfaceCard>
          </Pressable>
        </KeyboardAvoidingView>
      </Modal>
    </View>
  );
});

export default AccountProfileScreen;
