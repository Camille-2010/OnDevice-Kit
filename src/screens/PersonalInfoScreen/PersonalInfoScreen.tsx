import React, {useState} from 'react';
import {ScrollView, TouchableOpacity, View} from 'react-native';
import {SafeAreaView} from 'react-native-safe-area-context';
import {Text, Icon} from 'react-native-paper';
import {observer} from 'mobx-react';
import {useNavigation} from '@react-navigation/native';

import {useTheme} from '../../hooks';
import {uiStore} from '../../store';
import {cardRadius} from '../../theme/cards';
import {createStyles} from './styles';
import {SurfaceCard} from '../../components/GlassSurface';
import {SubHeader} from '../../components/SubHeader';
import {SectionLabel} from '../../components/SectionLabel';
import {Entrance} from '../../components/Entrance';
import {
  getPersonalInfoContent,
  type InfoRow,
} from '../../content/personalInfo';
import {ROUTES} from '../../utils/navigationConstants';

/**
 * 个人信息收集清单（二级页）。
 *
 * 数据来源固定为 `content/personalInfo.ts`，只描述应用实际会处理的信息，
 * 不引入模板里没有的能力（定位、通讯录、应用列表等一律不写）。
 * 展开行展示「收集内容 / 用途 / 保存位置」，折叠时只留一行摘要。
 */
export const PersonalInfoScreen: React.FC = observer(() => {
  const navigation = useNavigation<any>();
  const theme = useTheme();
  const styles = createStyles(theme, uiStore.themeStyle);
  const radius = cardRadius();
  const content = getPersonalInfoContent(uiStore.language);
  const [openKey, setOpenKey] = useState<string | null>(null);

  // 与协议页同源：正文全部走真磨砂玻璃，不留文字直接铺在壁纸上
  const glassCard = {
    forceFrosted: true,
    blur: true,
    blurAmount: 50,
    blurRounds: 6,
    elevation: 0,
    radius,
  };

  const toggle = (key: string) =>
    setOpenKey(prev => (prev === key ? null : key));

  const renderGroup = (rows: InfoRow[]) => (
    <SurfaceCard {...glassCard} style={styles.card}>
      {rows.map((row, index) => {
        const open = openKey === row.key;
        return (
          <View key={row.key}>
            {index > 0 ? <View style={styles.separator} /> : null}
            <TouchableOpacity
              activeOpacity={0.6}
              onPress={() => toggle(row.key)}
              style={styles.row}>
              <View style={styles.rowBody}>
                <View style={styles.rowTitleLine}>
                  <Text style={styles.rowTitle}>{row.title}</Text>
                  <Icon
                    source={open ? 'chevron-up' : 'chevron-down'}
                    size={18}
                    color={theme.colors.onSurfaceVariant}
                  />
                </View>
                <Text style={styles.rowSummary}>{row.summary}</Text>
                {open ? (
                  <View style={styles.details}>
                    {row.details.map((line, i) => (
                      <Text key={i} style={styles.detailLine}>
                        · {line}
                      </Text>
                    ))}
                  </View>
                ) : null}
              </View>
            </TouchableOpacity>
          </View>
        );
      })}
    </SurfaceCard>
  );

  return (
    <SafeAreaView style={styles.container} edges={['bottom']}>
      <SubHeader title={content.title} onBack={() => navigation.goBack()} pinned />
      <ScrollView
        style={styles.scroll}
        contentContainerStyle={styles.content}>
        <Entrance index={0}>
          <SurfaceCard {...glassCard} style={styles.card}>
            <Text style={styles.intro}>{content.intro}</Text>
          </SurfaceCard>
        </Entrance>

        <Entrance index={1}>
          <SectionLabel
            title={content.collectedLabel}
            style={styles.groupLabel}
          />
          {renderGroup(content.collected)}
        </Entrance>

        <Entrance index={2}>
          <SectionLabel title={content.sdkLabel} style={styles.groupLabel} />
          {renderGroup(content.sdks)}
        </Entrance>

        {/* 页脚说明 + 协议入口也收进玻璃卡，避免文字浮在壁纸上 */}
        <Entrance index={3}>
          <SurfaceCard {...glassCard} style={styles.card}>
            <View style={styles.footerCard}>
              <Text style={styles.footer}>{content.footer}</Text>
              <TouchableOpacity
                onPress={() =>
                  navigation.navigate(ROUTES.TERMS, {focusPrivacy: true})
                }
                activeOpacity={0.6}
                style={styles.linkRow}>
                <Text style={styles.linkText}>{content.termsLink}</Text>
              </TouchableOpacity>
            </View>
          </SurfaceCard>
        </Entrance>
      </ScrollView>
    </SafeAreaView>
  );
});
