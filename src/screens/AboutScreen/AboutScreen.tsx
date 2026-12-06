import React, {useState, useContext} from 'react';
import {View, TouchableOpacity, Alert, Linking, Image} from 'react-native';

import DeviceInfo from 'react-native-device-info';
import Clipboard from '@react-native-clipboard/clipboard';
import {Text, SegmentedButtons} from 'react-native-paper';
import {GlassButton as Button} from '../../components/GlassButton';
import {SafeAreaView, useSafeAreaInsets} from 'react-native-safe-area-context';
import {BuildInfo} from 'llama.rn';

import {submitFeedback} from '../../api/feedback';

import {
  pingCloudBase,
  type CloudBasePingResult,
  isCloudBaseConfigured,
} from '../../services/cloudbase';
// 官方网站（带分享码，便于统计来源）：与设置页「检查更新」共用同一个常量
import {OFFICIAL_SITE_URL} from '../../services/officialSiteUpdate';

import {
  CopyIcon,
  GithubIcon,
  ChevronRightIcon,
  GlobeIcon,
  QQIcon,
} from '../../assets/icons';

import {Sheet, QQGroupModal} from '../../components';
import {Entrance} from '../../components/Entrance';
import {SubHeader} from '../../components/SubHeader';
import {SectionLabel} from '../../components/SectionLabel';
import {useNavigation} from '@react-navigation/native';
import {ROUTES} from '../../utils/navigationConstants';
import {useTheme} from '../../hooks';
import {createStyles} from './styles';
import {DesignCredit} from '../../components/DesignCredit';
import {L10nContext} from '../../utils';
import {KeyboardAwareScrollView} from 'react-native-keyboard-controller';
import {SurfaceCard, GlassTextField} from '../../components/GlassSurface';
import {PillLabel} from '../../components/PillLabel';
import {glassButton} from '../../theme/cards';
import {uiStore, userStore} from '../../store';

const GithubButtonIcon = ({color}: {color: string}) => (
  <GithubIcon stroke={color} />
);

// QQ 弹窗与官网入口的图标：跟随当前主题色，与仓库按钮的线性图标保持一致
const QQButtonIcon = ({color}: {color: string}) => (
  <QQIcon width={20} height={20} color={color} />
);
const GlobeButtonIcon = ({color}: {color: string}) => (
  <GlobeIcon width={20} height={20} stroke={color} />
);

// 两个仓库链接：本应用自己的公开仓库 / 所基于的上游原始项目
const OUR_REPO_URL = 'https://github.com/Camille-2010/OnDevice-Kit';
const UPSTREAM_REPO_URL = 'https://github.com/a-ghorbani/pocketpal-ai';

// 开发者简介：与「设置 → 关于我们」的开发者卡保持完全一致（同一份文案）。
const DEVELOPER_BIO =
  'OnDevKit的主要开发者，前后端运营者，一位成分复杂的高中生';

/** 打开外链；设备没有浏览器或被拦截时静默失败，避免红屏 */
const openUrl = (url: string) => {
  Linking.openURL(url).catch(() => {});
};

export const AboutScreen: React.FC = () => {
  const theme = useTheme();
  const insets = useSafeAreaInsets();
  const styles = createStyles(theme, insets);
  const l10n = useContext(L10nContext);
  const navigation = useNavigation<any>();
  const [showFeedback, setShowFeedback] = useState(false);
  // 「联系我们」卡片里的 QQ 群二维码弹窗（复用顶栏同款组件）
  const [qqModalVisible, setQqModalVisible] = useState(false);

  // 液态玻璃：按钮玻璃化；GitHub Star 用填充玻璃（更醒目），反馈用描边玻璃
  const glassOn = uiStore.themeStyle === 'liquid-glass';
  const glassBtnOutlined = glassButton(theme);
  const glassBtnFilled = glassButton(theme, 'filled');
  const glassBtnText = theme.colors.primary;

  const [appInfo, setAppInfo] = React.useState({
    version: '',
    build: '',
  });

  const [useCase, setUseCase] = useState('');
  const [featureRequests, setFeatureRequests] = useState('');
  const [generalFeedback, setGeneralFeedback] = useState('');
  const [usageFrequency, setUsageFrequency] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);

  React.useEffect(() => {
    const version = DeviceInfo.getVersion();
    const buildNumber = DeviceInfo.getBuildNumber();
    setAppInfo({
      version,
      build: buildNumber,
    });
  }, []);

  // CloudBase 状态：进页不再自动探测（避免进页即闪"检测中"）；改用 isCloudBaseConfigured + isCloudLoggedIn 的静态状态，点胶囊手动重测
  const [cloudResult, setCloudResult] = useState<CloudBasePingResult | null>(
    null,
  );
  const [cloudTesting, setCloudTesting] = useState(false);
  const cloudBusy = React.useRef(false);

  const testCloud = async () => {
    if (cloudBusy.current) {
      return;
    }
    cloudBusy.current = true;
    setCloudTesting(true);
    try {
      setCloudResult(await pingCloudBase());
    } finally {
      cloudBusy.current = false;
      setCloudTesting(false);
    }
  };

  // 不再进页自动跑连通性探针：避免关于页把云端状态当成「实时状态」反复跳动。
  // 默认显示静态结论（是否已配置 + 本机登录态），点胶囊才主动探测一次。

  const copyVersionToClipboard = () => {
    const versionString = `Version ${appInfo.version} (${appInfo.build})`;
    Clipboard.setString(versionString);
    Alert.alert(
      l10n.about.versionCopiedTitle,
      l10n.about.versionCopiedDescription,
    );
  };

  /** 长按官网入口：复制完整网址（含分享码），提示方式与「复制版本号」保持一致 */
  const copyOfficialSite = () => {
    Clipboard.setString(OFFICIAL_SITE_URL);
    Alert.alert(l10n.about.siteCopiedTitle, l10n.about.siteCopiedDescription);
  };

  const handleSubmit = async () => {
    if (!useCase && !featureRequests && !generalFeedback) {
      Alert.alert(l10n.feedback.validation.required);
      return;
    }

    setIsSubmitting(true);
    try {
      await submitFeedback({
        useCase,
        featureRequests,
        generalFeedback,
        usageFrequency,
      });
      Alert.alert('Success', l10n.feedback.success);
      setShowFeedback(false);
      // Clear form
      setUseCase('');
      setFeatureRequests('');
      setGeneralFeedback('');
      setUsageFrequency('');
    } catch (error) {
      const errorMessage =
        error instanceof Error ? error.message : l10n.feedback.error.general;
      Alert.alert('Error', errorMessage);
    } finally {
      setIsSubmitting(false);
    }
  };

  // 云端胶囊文案与配色：绿=通、红=失败、中性=未配置/检测中
  const cloudText = () => {
    // 默认显示「静态」状态（不联网、不做实时探测）：仅依据「是否已配置」+
    // 「本机登录态」给出结论，进页不再自动跑连通性探针，避免关于页把云端
    // 状态当成「实时状态」反复跳动。点胶囊才会跑一次真实探测拿到 live 结果。
    if (!cloudResult) {
      if (cloudTesting) {
        return `${l10n.about.cloudStatusTitle}: ${l10n.about.cloudTesting}`;
      }
      if (!isCloudBaseConfigured) {
        return `${l10n.about.cloudStatusTitle}: ${l10n.about.cloudNotConfigured}`;
      }
      return `${l10n.about.cloudStatusTitle}: ${
        userStore.isCloudLoggedIn
          ? l10n.about.cloudOkLoggedIn
          : l10n.about.cloudOkAnonymous
      }`;
    }
    if (!cloudResult.configured) {
      const missing = cloudResult.missing?.length
        ? `(${cloudResult.missing.join(', ')})`
        : '';
      return `${l10n.about.cloudStatusTitle}: ${l10n.about.cloudNotConfigured}${missing}`;
    }
    if (cloudResult.ok) {
      return `${l10n.about.cloudStatusTitle}: ${
        cloudResult.loginState === 'logged_in'
          ? l10n.about.cloudOkLoggedIn
          : l10n.about.cloudOkAnonymous
      }`;
    }
    return `${l10n.about.cloudStatusTitle}: ${l10n.about.cloudFailed} (${
      cloudResult.error ?? '-'
    })`;
  };
  const cloudTint =
    cloudResult?.configured && cloudResult.ok
      ? '#10B981'
      : cloudResult?.configured && !cloudResult.ok
        ? '#EF4444'
        : undefined;

  return (
    <SafeAreaView style={styles.safeArea} edges={['bottom']}>
      {/* 顶栏：与主页一致的玻璃 SubHeader（液态玻璃模式下是真玻璃） */}
      <SubHeader
        title={l10n.screenTitles.appInfo}
        onBack={() => navigation.goBack()}
        pinned
      />
      <KeyboardAwareScrollView contentContainerStyle={styles.container}>
        <Entrance index={0}>
          <SurfaceCard style={styles.card}>
            <View
              style={[
                styles.header,
                // 玻璃模式：头部不再是实底色块，透出整卡的玻璃
                glassOn && {
                  backgroundColor: 'transparent',
                  borderBottomColor: 'transparent',
                },
              ]}>
              <View style={styles.headerContent}>
                <Text variant="titleLarge" style={styles.title}>
                  OnDevice Kit
                </Text>
                <PillLabel style={[styles.textPill, styles.pillGap]}>
                  <Text variant="bodyMedium" style={styles.pillText}>
                    {l10n.about.description}
                  </Text>
                </PillLabel>
                <View style={styles.versionContainer}>
                  <TouchableOpacity
                    style={styles.versionButton}
                    onPress={copyVersionToClipboard}>
                    <Text style={styles.versionText}>
                      v{appInfo.version} ({appInfo.build})
                    </Text>
                    <CopyIcon
                      width={16}
                      height={16}
                      stroke={theme.colors.textSecondary}
                    />
                  </TouchableOpacity>
                </View>
                <PillLabel style={styles.textPill}>
                  <Text style={styles.pillSmallText}>
                    llama.cpp {BuildInfo.number} (
                    {BuildInfo.commit.substring(0, 7)})
                  </Text>
                </PillLabel>
                <TouchableOpacity onPress={testCloud} activeOpacity={0.7}>
                  <PillLabel style={styles.textPill} tint={cloudTint}>
                    <Text numberOfLines={1} style={styles.pillSmallText}>
                      {cloudText()}
                    </Text>
                  </PillLabel>
                </TouchableOpacity>
              </View>
            </View>
          </SurfaceCard>
        </Entrance>

        {/* 开发者：与「设置 → 关于我们」页一致的小标题 + 开发者资料卡 */}
        <Entrance index={1}>
          <SectionLabel title="开发者" style={styles.moduleTitle} />
          <SurfaceCard style={[styles.card, styles.moduleCard]}>
            <View style={styles.developerRow}>
              <View style={styles.developerAvatar}>
                <Image
                  source={require('../../assets/images/developer-luminfade.jpg')}
                  style={styles.developerAvatarImg}
                  resizeMode="cover"
                  accessibilityLabel="LuminFade 的头像"
                />
              </View>
              <View style={styles.developerText}>
                <Text style={styles.developerName}>LuminFade</Text>
                <Text style={styles.developerBio} numberOfLines={2}>
                  {DEVELOPER_BIO}
                </Text>
              </View>
            </View>
          </SurfaceCard>
        </Entrance>

        {/* 模块 2：本应用的公开仓库（只开放技术路线与代码） */}
        <Entrance index={1}>
          <SectionLabel
            title={l10n.about.ourRepoLabel}
            style={styles.moduleTitle}
          />
          {/* 只这一层玻璃：卡片有玻璃，里面按钮保持透明（不叠加） */}
          <SurfaceCard style={[styles.card, styles.moduleCard]}>
            <Button
              mode="text"
              onPress={() => openUrl(OUR_REPO_URL)}
              style={styles.linkButton}
              contentStyle={styles.linkButtonContent}
              icon={GithubButtonIcon}
              textColor={glassBtnText}>
              {l10n.about.ourRepoButton}
            </Button>
            <Text style={styles.repoUrlText}>{OUR_REPO_URL}</Text>
          </SurfaceCard>
        </Entrance>

        {/* 模块 3：上游原始项目（仅标注来源，不是我们的仓库） */}
        <Entrance index={2}>
          <SectionLabel
            title={l10n.about.upstreamRepoLabel}
            style={styles.moduleTitle}
          />
          {/* 同样只有一层玻璃卡片，按钮透明 */}
          <SurfaceCard style={[styles.card, styles.moduleCard]}>
            <Button
              mode="text"
              style={styles.linkButton}
              contentStyle={styles.linkButtonContent}
              icon={GithubButtonIcon}
              textColor={glassBtnText}
              onPress={() => openUrl(UPSTREAM_REPO_URL)}>
              {l10n.about.upstreamRepoButton}
            </Button>
            <Text style={styles.repoUrlText}>{UPSTREAM_REPO_URL}</Text>
            <DesignCredit style={styles.creditNote} />
          </SurfaceCard>
        </Entrance>

        {/* 模块 4：联系我们 —— QQ 群二维码弹窗 + 官方网站 */}
        <Entrance index={3}>
          <SectionLabel
            title={l10n.about.contactLabel}
            style={styles.moduleTitle}
          />
          <SurfaceCard style={[styles.card, styles.moduleCard]}>
            <Text style={styles.contactHint}>{l10n.about.contactHint}</Text>
            <Button
              mode="text"
              icon={QQButtonIcon}
              style={styles.linkButton}
              contentStyle={styles.linkButtonContent}
              textColor={glassBtnText}
              accessibilityLabel={l10n.about.qqGroupButton}
              onPress={() => setQqModalVisible(true)}>
              {l10n.about.qqGroupButton}
            </Button>
            <View style={styles.contactDivider} />
            <Button
              mode="text"
              icon={GlobeButtonIcon}
              style={styles.linkButton}
              contentStyle={styles.linkButtonContent}
              textColor={glassBtnText}
              accessibilityLabel={l10n.about.officialSiteButton}
              onPress={() => openUrl(OFFICIAL_SITE_URL)}
              onLongPress={copyOfficialSite}>
              {l10n.about.officialSiteButton}
            </Button>
            {/* 网址小字同样支持短按打开、长按复制 */}
            <Text
              style={styles.repoUrlText}
              accessibilityRole="link"
              onPress={() => openUrl(OFFICIAL_SITE_URL)}
              onLongPress={copyOfficialSite}>
              {OFFICIAL_SITE_URL}
            </Text>
            <View style={styles.contactDivider} />
            {/* 意见反馈入口：反馈表单与 Sheet 早已写好，但此前全仓没有任何地方
                把它打开（死 UI）。这里补上可见入口，与 QQ 群 / 官网并列。 */}
            <Button
              mode="text"
              style={styles.linkButton}
              contentStyle={styles.linkButtonContent}
              textColor={glassBtnText}
              accessibilityLabel={l10n.feedback.title}
              onPress={() => setShowFeedback(true)}>
              {l10n.feedback.shareThoughtsButton}
            </Button>
          </SurfaceCard>
        </Entrance>

        {/* 模块 5：协议与清单 —— 两张独立卡片，各自进二级页 */}
        <Entrance index={4}>
          <SectionLabel
            title={l10n.about.legalSectionLabel}
            style={styles.moduleTitle}
          />
          <SurfaceCard style={[styles.card, styles.legalCard]}>
            <TouchableOpacity
              activeOpacity={0.6}
              style={styles.legalCardRow}
              accessibilityRole="button"
              onPress={() => navigation.navigate(ROUTES.TERMS)}>
              <View style={styles.legalCardText}>
                <Text style={styles.legalCardTitle}>
                  {l10n.about.termsOfService}
                </Text>
                <Text style={styles.legalCardHint}>
                  {l10n.about.termsCardHint}
                </Text>
              </View>
              <ChevronRightIcon
                width={18}
                height={18}
                stroke={theme.colors.textSecondary}
              />
            </TouchableOpacity>
          </SurfaceCard>

          <SurfaceCard style={[styles.card, styles.legalCard]}>
            <TouchableOpacity
              activeOpacity={0.6}
              style={styles.legalCardRow}
              accessibilityRole="button"
              onPress={() => navigation.navigate(ROUTES.PERSONAL_INFO)}>
              <View style={styles.legalCardText}>
                <Text style={styles.legalCardTitle}>
                  {l10n.about.personalInfoTitle}
                </Text>
                <Text style={styles.legalCardHint}>
                  {l10n.about.personalInfoHint}
                </Text>
              </View>
              <ChevronRightIcon
                width={18}
                height={18}
                stroke={theme.colors.textSecondary}
              />
            </TouchableOpacity>
          </SurfaceCard>
        </Entrance>
      </KeyboardAwareScrollView>

      <Sheet
        title={l10n.feedback.title}
        isVisible={showFeedback}
        displayFullHeight
        onClose={() => setShowFeedback(false)}>
        <Sheet.ScrollView contentContainerStyle={styles.feedbackForm}>
          <View style={styles.field}>
            <Text style={styles.label}>{l10n.feedback.useCase.label}</Text>
            <GlassTextField
              tintOpacity={0.68}
              defaultValue={useCase}
              onChangeText={setUseCase}
              placeholder={l10n.feedback.useCase.placeholder}
              multiline
              numberOfLines={4}
              style={styles.glassInput}
              inputStyle={styles.glassInputText}
            />
          </View>

          <View style={styles.field}>
            <Text style={styles.label}>
              {l10n.feedback.featureRequests.label}
            </Text>
            <GlassTextField
              tintOpacity={0.68}
              defaultValue={featureRequests}
              onChangeText={setFeatureRequests}
              placeholder={l10n.feedback.featureRequests.placeholder}
              multiline
              numberOfLines={4}
              style={styles.glassInput}
              inputStyle={styles.glassInputText}
            />
          </View>

          <View style={styles.field}>
            <Text style={styles.label}>
              {l10n.feedback.generalFeedback.label}
            </Text>
            <GlassTextField
              tintOpacity={0.68}
              defaultValue={generalFeedback}
              onChangeText={setGeneralFeedback}
              placeholder={l10n.feedback.generalFeedback.placeholder}
              multiline
              numberOfLines={4}
              style={styles.glassInput}
              inputStyle={styles.glassInputText}
            />
          </View>

          <View style={styles.field}>
            <Text style={styles.label}>
              {l10n.feedback.usageFrequency.label}
            </Text>
            <SegmentedButtons
              value={usageFrequency}
              onValueChange={setUsageFrequency}
              buttons={[
                {
                  value: 'daily',
                  label: l10n.feedback.usageFrequency.options.daily,
                },
                {
                  value: 'weekly',
                  label: l10n.feedback.usageFrequency.options.weekly,
                },
                {
                  value: 'monthly',
                  label: l10n.feedback.usageFrequency.options.monthly,
                },
                {
                  value: 'rarely',
                  label: l10n.feedback.usageFrequency.options.rarely,
                },
              ]}
              style={styles.segmentedButtons}
            />
          </View>
        </Sheet.ScrollView>
        <Sheet.Actions>
          <View style={styles.secondaryButtons}>
            <Button
              mode="text"
              style={glassBtnOutlined}
              onPress={() => setShowFeedback(false)}>
              {l10n.common.cancel}
            </Button>
          </View>
          <Button
            mode="contained"
            style={glassBtnFilled}
            textColor={glassBtnText}
            onPress={handleSubmit}
            loading={isSubmitting}
            disabled={isSubmitting}>
            {l10n.feedback.submit}
          </Button>
        </Sheet.Actions>
      </Sheet>

      {/* 与顶栏 QQ 图标同款弹窗：由「加入 QQ 交流群」按钮触发，Modal 独立窗口 */}
      <QQGroupModal
        visible={qqModalVisible}
        onClose={() => setQqModalVisible(false)}
      />
    </SafeAreaView>
  );
};
