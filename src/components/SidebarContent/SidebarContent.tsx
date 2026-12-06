import React, {useContext, useEffect, useState} from 'react';
import {SectionList, Text, TouchableOpacity, View, Alert} from 'react-native';
import {observer} from 'mobx-react';
import {Divider, Icon} from 'react-native-paper';
import {GestureHandlerRootView} from 'react-native-gesture-handler';
import {DrawerContentComponentProps} from '@react-navigation/drawer';
import {useSafeAreaInsets} from 'react-native-safe-area-context';

import {useTheme} from '../../hooks';
import {createStyles} from './styles';
import {chatSessionStore, SessionMetaData, uiStore} from '../../store';
import {Menu, RenameModal, Checkbox} from '..';
import {PillLabel} from '../PillLabel';
import {Icon3D} from '../Icon3D';
import type {Icon3DName} from '../../assets/icons3d';
import {EditIcon, ShareIcon, StarIcon, TrashIcon} from '../../assets/icons';
import {L10nContext} from '../../utils';
import {t} from '../../locales';
import {ROUTES} from '../../utils/navigationConstants';
import {exportChatSession} from '../../utils/exportUtils';
import {SurfaceCard} from '../GlassSurface';
import {HEADER_HEIGHT, HEADER_EXTRA} from '../../theme/cards';

/**
 * 侧边抽屉（2026-11-10 第四版：与全应用页面**同构**）。
 *
 * 之前第三版虽然改成了液态玻璃，但仍自带一套版式：彩色渐变竖条品牌头、
 * SectionLabel 默认胶囊、会话行各自是圆角小卡、玻璃参数另写一套。用户在
 * 真机上反馈「和其他页面的风格不一样」。这一版逐项对齐设置页 / 通知页：
 *   · 顶栏：与 SubHeader / SettingsScreen 内联顶栏同构 —— HEADER_* 常量、
 *     底部两角圆角、同一套标题字号字重、铺满状态栏区域；
 *   · 壁纸：与 App 根层 / Drawer screenLayout 同一张、同一层蒙版，不再
 *     按风格分支铺实底；
 *   · 分组卡：与 SettingsScreen.settingsGroup 同参数（cardBg + cardRadius +
 *     overflow），显式 backdrop/blur 全部去掉，交给 SurfaceCard 自己按主题走；
 *   · 小节标题：照抄 SettingsScreen.renderGroupTitle（液态玻璃 radius=14
 *     玻璃胶囊 + 关键色竖杠；其余风格蓝杠 + 加粗文字）；
 *   · 行：功能行 / 会话行都是无底色行 + groupDivider 同款发丝分隔线，
 *     会话行不再各自是一张圆角小卡。
 *   · createStyles 接收 themeStyle 并进 useMemo 依赖，切换「界面风格」「深浅
 *     主题」「关键色」时侧栏立刻跟着变。
 *
 * ⚠️ 抽屉内容不在 Drawer.Screen 的 scene 里（screenLayout 只包 Screen），
 * 原生 AGSL 玻璃抓不到 Screen 子树会渲染成一片亮白。因此这里的 SurfaceCard
 * 统一传 `forceFrosted` 走磨砂路径：不依赖抓屏，半透明色调 + 高光描边直接
 * 透出本组件自己铺的那张壁纸，任何 ROM 都稳定（弹窗面板也是这么做的）。
 * 这是抽屉与页面唯一的必要差异，其余参数一律与页面保持同源。
 *
 * 布局：功能入口是**纵向列表**（不是宫格），点击整行跳转。行本身刻意用
 * 朴素 TouchableOpacity + View，不套材质容器 / elevation / overflow 裁剪 /
 * absolute 叠层，既避开 HyperOS 重绘白块，也让低端机滚动更稳。
 *
 * 内容：基准测试（跑分），外加仅 __DEV__ 显示的 Dev Tools。聊天 / 模型 /
 * 关于 / 设置改由底部主导航（MainTabs）进入，抽屉只保留它独有的价值。
 * Dev Tools 与 App.tsx 的 Drawer.Screen 一样受 __DEV__ 约束：release 包里
 * 该页面根本没有注册，因此不显示入口，避免点了跳不过去。
 * 下方会话历史是抽屉的核心价值，完整保留（含置顶、重命名、导出、多选、删除）。
 */

// Session item props interface
interface SessionItemProps {
  session: SessionMetaData;
  isActive: boolean;
  isPinned: boolean;
  onPress: (sessionId: string) => void;
  onLongPress: (sessionId: string, event: any) => void;
  menuVisible: string | null;
  menuPosition: {x: number; y: number};
  onMenuDismiss: () => void;
  onPressPin: (sessionId: string) => void;
  onPressRename: (session: SessionMetaData) => void;
  onPressDelete: (sessionId: string) => void;
  onPressExport: (sessionId: string) => void;
  onPressSelect: (sessionId: string) => void;
  isSelectionMode: boolean;
  isSelected: boolean;
  onToggleSelection: (sessionId: string) => void;
  theme: any;
  styles: any;
  l10n: any;
}

/**
 * 会话行：刻意只渲染朴素 View。
 * 它会随 activeSessionId / 选中状态高频重渲染，按项目既有结论不能套材质
 * 容器、elevation、overflow 裁剪、absolute 叠层或原生 Image —— 否则在
 * HyperOS 上重绘时整行会被刷成白块、文字消失。
 */
const SessionItem = React.memo<SessionItemProps>(
  ({
    session,
    isActive,
    isPinned,
    onPress,
    onLongPress,
    menuVisible,
    menuPosition,
    onMenuDismiss,
    onPressPin,
    onPressRename,
    onPressDelete,
    onPressExport,
    onPressSelect,
    isSelectionMode,
    isSelected,
    onToggleSelection,
    theme,
    styles,
    l10n,
  }) => {
    const handlePress = () => {
      if (isSelectionMode) {
        onToggleSelection(session.id);
      } else {
        onPress(session.id);
      }
    };

    const handleLongPress = (event: any) => {
      if (!isSelectionMode) {
        onLongPress(session.id, event);
      }
    };

    return (
      <View style={styles.sessionItemContainer}>
        {isSelectionMode && (
          <View style={styles.sessionCheckbox}>
            <Checkbox
              checked={isSelected}
              onPress={() => onToggleSelection(session.id)}
              testID={`checkbox-${session.id}`}
            />
          </View>
        )}
        <TouchableOpacity
          onPress={handlePress}
          onLongPress={handleLongPress}
          style={styles.sessionTouchable}>
          <View
            style={[styles.sessionRow, isActive && styles.sessionRowActive]}>
            <Text numberOfLines={1} style={styles.sessionTitle}>
              {session.title}
            </Text>
            {isPinned && (
              <StarIcon width={14} height={14} fill={theme.colors.primary} />
            )}
          </View>
        </TouchableOpacity>
        {!isSelectionMode && (
          <Menu
            visible={menuVisible === session.id}
            onDismiss={onMenuDismiss}
            anchor={menuPosition}
            style={styles.menu}
            contentStyle={{}}
            anchorPosition="bottom">
            <Menu.Item
              testID={`session-pin-${session.id}`}
              onPress={() => {
                onPressPin(session.id);
                onMenuDismiss();
              }}
              label={
                isPinned
                  ? l10n.components.sidebarContent.unpin
                  : l10n.components.sidebarContent.pin
              }
              leadingIcon={() => (
                <StarIcon
                  width={20}
                  height={20}
                  // star.svg is stroke-only and .svgrrc binds that stroke to the
                  // fill prop, so fill='none' paints nothing. Omitting fill is
                  // what yields an outline; no test can catch this (svg is mocked).
                  {...(isPinned
                    ? {fill: theme.colors.primary}
                    : {stroke: theme.colors.primary})}
                />
              )}
            />
            <Divider style={styles.menuDivider} />
            <Menu.Item
              onPress={() => {
                onPressRename(session);
                onMenuDismiss();
              }}
              label={l10n.common.rename}
              leadingIcon={() => <EditIcon stroke={theme.colors.primary} />}
            />
            <Menu.Item
              onPress={() => {
                onPressExport(session.id);
                onMenuDismiss();
              }}
              label={l10n.common.export}
              leadingIcon={() => <ShareIcon stroke={theme.colors.primary} />}
            />
            <Menu.Item
              onPress={() => {
                onPressDelete(session.id);
                onMenuDismiss();
              }}
              label={l10n.common.delete}
              labelStyle={{color: theme.colors.error}}
              leadingIcon={() => <TrashIcon stroke={theme.colors.error} />}
            />
            <Divider style={styles.menuDivider} />
            <Menu.Item
              onPress={() => {
                onPressSelect(session.id);
                onMenuDismiss();
              }}
              label={`${l10n.components.sidebarContent.select}...`}
            />
          </Menu>
        )}
      </View>
    );
  },
);

SessionItem.displayName = 'SessionItem';

// Selection mode header component
interface SelectionModeHeaderProps {
  selectedCount: number;
  onCancel: () => void;
  onExport: () => void;
  onDelete: () => void;
  l10n: any;
  theme: any;
  styles: any;
}

const SelectionModeHeader: React.FC<SelectionModeHeaderProps> = ({
  selectedCount,
  onCancel,
  onExport,
  onDelete,
  l10n,
  theme,
  styles,
}) => {
  return (
    <SurfaceCard
      style={styles.selectionModeHeader}
      forceFrosted
      noPressScale
      blur
      blurAmount={50}
      blurRounds={6}>
      <TouchableOpacity onPress={onCancel} testID="cancel-selection-button">
        <Text style={{color: theme.colors.primary}}>{l10n.common.cancel}</Text>
      </TouchableOpacity>

      <Text style={styles.selectedCountText}>
        {t(l10n.components.sidebarContent.nSelected, {
          count: selectedCount.toString(),
        })}
      </Text>

      <View style={styles.headerActions}>
        <TouchableOpacity
          onPress={onExport}
          disabled={selectedCount === 0}
          style={[
            styles.headerActionButton,
            selectedCount === 0 && styles.headerActionButtonDisabled,
          ]}
          testID="bulk-export-button">
          <ShareIcon
            stroke={
              selectedCount === 0
                ? theme.colors.onSurfaceDisabled
                : theme.colors.primary
            }
          />
        </TouchableOpacity>
        <TouchableOpacity
          onPress={onDelete}
          disabled={selectedCount === 0}
          style={[
            styles.headerActionButton,
            selectedCount === 0 && styles.headerActionButtonDisabled,
          ]}
          testID="bulk-delete-button">
          <TrashIcon
            stroke={
              selectedCount === 0
                ? theme.colors.onSurfaceDisabled
                : theme.colors.error
            }
          />
        </TouchableOpacity>
      </View>
    </SurfaceCard>
  );
};

SelectionModeHeader.displayName = 'SelectionModeHeader';

// Select all row component
interface SelectAllRowProps {
  allSelected: boolean;
  onToggle: () => void;
  l10n: any;
  styles: any;
}

const SelectAllRow: React.FC<SelectAllRowProps> = ({
  allSelected,
  onToggle,
  l10n,
  styles,
}) => {
  return (
    <TouchableOpacity
      onPress={onToggle}
      style={styles.selectAllRow}
      testID="select-all-row">
      <View style={styles.selectAllCheckbox}>
        <Checkbox checked={allSelected} onPress={onToggle} />
      </View>
      <Text style={styles.selectAllText}>
        {l10n.components.sidebarContent.selectAll}
      </Text>
    </TouchableOpacity>
  );
};

SelectAllRow.displayName = 'SelectAllRow';

export const SidebarContent: React.FC<DrawerContentComponentProps> = observer(
  props => {
    const [menuVisible, setMenuVisible] = useState<string | null>(null);
    const [menuPosition, setMenuPosition] = useState({x: 0, y: 0});
    const [sessionToRename, setSessionToRename] =
      useState<SessionMetaData | null>(null);

    const theme = useTheme();
    /**
     * ⚠️ themeStyle 不进 useTheme 的缓存键（见 hooks/useTheme.ts）：切换
     * 「界面风格」时 theme 引用不变，如果只依赖 theme，样式会停在旧主题上。
     * 这里和 DiskInferScreen / SettingsScreen 一样显式取出来进依赖，
     * 才能做到「是什么主题就变成什么样」。
     */
    const themeStyle = uiStore.themeStyle;
    // 抽屉打开期间 store 会因会话变化触发 observer 重渲染；样式对象保持
    // 同一引用，避免 SectionList 的每一行都跟着重建（低端机滚动更稳）。
    const styles = React.useMemo(
      () => createStyles(theme, themeStyle),
      [theme, themeStyle],
    );
    const l10n = useContext(L10nContext);
    const insets = useSafeAreaInsets();

    // Convert groupedSessions to SectionList format
    // observer() HOC handles MobX reactivity, transformation is cheap
    const sections = Object.entries(chatSessionStore.groupedSessions).map(
      ([dateLabel, sessions]) => ({
        title: dateLabel,
        data: sessions,
      }),
    );

    useEffect(() => {
      chatSessionStore.loadSessionList();

      // Set localized date group names whenever the component mounts
      chatSessionStore.setDateGroupNames(
        l10n.components.sidebarContent.dateGroups,
      );
    }, [l10n.components.sidebarContent.dateGroups]);

    const openMenu = React.useCallback((sessionId: string, event: any) => {
      const {nativeEvent} = event;
      setMenuPosition({x: nativeEvent.pageX, y: nativeEvent.pageY});
      setMenuVisible(sessionId);
    }, []);

    const closeMenu = React.useCallback(() => {
      setMenuVisible(null);
    }, []);

    const handleSessionPress = React.useCallback(
      async (sessionId: string) => {
        await chatSessionStore.setActiveSession(sessionId);
        // CHAT 路由是 MainTabs 本身，只 navigate 不会进对话子页；
        // 递请求给 MainTabs 切 homeSub，ChatScreen 再切到该会话的聊天视图。
        uiStore.requestChat(sessionId);
        props.navigation.navigate(ROUTES.CHAT);
        // 从「我的」Tab 打开抽屉时目标是当前路由，navigate 不一定关抽屉。
        props.navigation.closeDrawer();
      },
      [props.navigation],
    );

    const handleSessionLongPress = React.useCallback(
      (sessionId: string, event: any) => {
        openMenu(sessionId, event);
      },
      [openMenu],
    );

    const handlePressRename = React.useCallback(
      (session: SessionMetaData) => {
        setSessionToRename(session);
        closeMenu();
      },
      [closeMenu],
    );

    const onPressDelete = React.useCallback(
      (sessionId: string) => {
        if (sessionId) {
          Alert.alert(
            l10n.components.sidebarContent.deleteChatTitle,
            l10n.components.sidebarContent.deleteChatMessage,
            [
              {
                text: l10n.common.cancel,
                style: 'cancel',
              },
              {
                text: l10n.common.delete,
                style: 'destructive',
                onPress: async () => {
                  chatSessionStore.resetActiveSession();
                  await chatSessionStore.deleteSession(sessionId);
                  closeMenu();
                },
              },
            ],
          );
        }
      },
      [l10n, closeMenu],
    );

    const handlePressPin = React.useCallback(async (sessionId: string) => {
      await chatSessionStore.togglePinSession(sessionId);
    }, []);

    const handlePressExport = React.useCallback(
      async (sessionId: string) => {
        try {
          await exportChatSession(sessionId);
        } catch {
          Alert.alert(
            l10n.common.error,
            l10n.components.sidebarContent.exportError,
          );
        }
      },
      [l10n],
    );

    const handlePressSelect = React.useCallback(
      (sessionId: string) => {
        chatSessionStore.enterSelectionMode(sessionId);
        closeMenu();
      },
      [closeMenu],
    );

    const handleExitSelectionMode = React.useCallback(() => {
      chatSessionStore.exitSelectionMode();
    }, []);

    const handleToggleSelection = React.useCallback((sessionId: string) => {
      chatSessionStore.toggleSessionSelection(sessionId);
    }, []);

    const handleBulkDelete = React.useCallback(() => {
      const count = chatSessionStore.selectedCount;

      Alert.alert(
        l10n.components.sidebarContent.bulkDeleteTitle,
        t(l10n.components.sidebarContent.bulkDeleteMessage, {
          count: count.toString(),
        }),
        [
          {
            text: l10n.common.cancel,
            style: 'cancel',
          },
          {
            text: l10n.common.delete,
            style: 'destructive',
            onPress: async () => {
              try {
                await chatSessionStore.bulkDeleteSessions();
              } catch {
                Alert.alert(
                  l10n.common.error,
                  l10n.components.sidebarContent.bulkDeleteError,
                );
              }
            },
          },
        ],
      );
    }, [l10n]);

    const handleBulkExport = React.useCallback(async () => {
      try {
        await chatSessionStore.bulkExportSessions();
      } catch {
        Alert.alert(
          l10n.common.error,
          l10n.components.sidebarContent.bulkExportError,
        );
      }
    }, [l10n]);

    // Key extractor for SectionList
    const keyExtractor = React.useCallback(
      (item: SessionMetaData) => item.id,
      [],
    );

    // Render section header (date labels: Today / Yesterday / Pinned ...)
    const renderSectionHeader = React.useCallback(
      ({section}: {section: {title: string}}) => (
        <View style={styles.drawerSection}>
          <Text style={styles.dateLabel}>{section.title}</Text>
        </View>
      ),
      [styles.drawerSection, styles.dateLabel],
    );

    // Render session item
    // observer() HOC handles MobX reactivity for chatSessionStore.activeSessionId
    const renderItem = React.useCallback(
      ({item}: {item: SessionMetaData}) => {
        const isActive = chatSessionStore.activeSessionId === item.id;
        const isSelected = chatSessionStore.selectedSessionIds.has(item.id);
        return (
          <SessionItem
            session={item}
            isActive={isActive}
            isPinned={item.pinned || false}
            onPress={handleSessionPress}
            onLongPress={handleSessionLongPress}
            menuVisible={menuVisible}
            menuPosition={menuPosition}
            onMenuDismiss={closeMenu}
            onPressPin={handlePressPin}
            onPressRename={handlePressRename}
            onPressDelete={onPressDelete}
            onPressExport={handlePressExport}
            onPressSelect={handlePressSelect}
            isSelectionMode={chatSessionStore.isSelectionMode}
            isSelected={isSelected}
            onToggleSelection={handleToggleSelection}
            theme={theme}
            styles={styles}
            l10n={l10n}
          />
        );
      },
      [
        handleSessionPress,
        handleSessionLongPress,
        menuVisible,
        menuPosition,
        closeMenu,
        handlePressPin,
        handlePressRename,
        onPressDelete,
        handlePressExport,
        handlePressSelect,
        handleToggleSelection,
        theme,
        styles,
        l10n,
      ],
    );

    /**
     * 功能入口列表（2026-11-10：精简为仅工具类 —— 见下方说明）。
     *
     * 用户要求去掉「聊天 / 模型 / 关于 / 设置」四张入口卡片：这些在底部
     * 主导航（MainTabs）里已有到达路径，抽屉只保留它独有的价值 ——
     *   · 基准测试（跑分）：独立工具页；
     *   · Dev Tools：仅 __DEV__ 显示，release 包里 App.tsx 不注册该 Screen，
     *     不显示入口，避免点了跳不过去；
     *   · 下方会话历史：抽屉的核心价值，完整保留（置顶 / 重命名 / 导出 /
     *     多选 / 删除）。
     * ROUTES.CHAT / MODELS / SETTINGS / APP_INFO 在 App.tsx 里仍注册着，
     * 只是不再从抽屉进入，不影响其它入口。
     */
    const menuItems = React.useMemo(
      () => {
        const words = l10n.components.sidebarContent;
        const descs = words.menuDescriptions;
        const items: Array<{
          key: string;
          label: string;
          desc: string;
          icon3d: Icon3DName;
          testID: string;
          onPress: () => void;
        }> = [
          {
            key: 'benchmark',
            label: words.menuItems.benchmark,
            desc: descs.benchmark,
            icon3d: 'more',
            testID: 'drawer-item-benchmark',
            onPress: () => props.navigation.navigate(ROUTES.BENCHMARK),
          },
        ];
        // 「问题反馈」已改为面向用户（App.tsx 里不再受 __DEV__ 限制），
        // 入口常驻；页面本身只提供诊断日志。
        items.push({
          key: 'devTools',
          label: words.menuItems.devTools,
          desc: descs.devTools,
          icon3d: 'diskinfer',
          testID: 'drawer-item-dev-tools',
          onPress: () => props.navigation.navigate(ROUTES.DEV_TOOLS),
        });
        return items;
      },
      [l10n, props.navigation],
    );

    /**
     * 小节标题：与 SettingsScreen.renderGroupTitle **完全一致** —— 液态玻璃 /
     * MIUIX 下是 radius=14 的玻璃胶囊（内含关键色竖杠；MIUIX 下 PillLabel
     * 自动走材质路径，磨砂态不再裸标题），标准风格是「蓝杠 + 加粗文字」。
     * 之前这里用 SectionLabel 的默认胶囊，半径 / 竖杠长度 / 间距都和设置页
     * 对不上，属于「侧栏和其他页面风格不一样」的主要来源之一。
     */
    const renderGroupTitle = (title: string, glassStyle: any) =>
      themeStyle !== 'standard' ? (
        <PillLabel radius={14} style={glassStyle}>
          <View style={styles.groupTitleInner}>
            <View style={styles.groupTitleMarker} />
            <Text style={styles.groupTitleText}>{title}</Text>
          </View>
        </PillLabel>
      ) : (
        <View style={styles.groupHeading}>
          <View style={styles.groupMarker} />
          <Text style={styles.groupTitle}>{title}</Text>
        </View>
      );

    // List header: 功能小节标题 + 一整块玻璃功能面板 + 会话历史小节标题
    const ListHeaderComponent = React.useMemo(
      () => {
        const words = l10n.components.sidebarContent;
        return (
          <View>
            {renderGroupTitle(words.sectionFeatures, styles.sectionLabel)}
            {/*
              与设置页 settingsGroup 同参数的一整块玻璃面板：行本身没有底色 /
              圆角 / 描边，只有发丝分隔线。
              forceFrosted 仍需保留：抽屉内容不在 Screen 子树里，原生 AGSL
              抓不到背景会渲染成亮白；磨砂路径不依赖抓屏，任何 ROM 都稳定。
            */}
            <SurfaceCard
              style={styles.menuPanel}
              forceFrosted
              noPressScale
              blur
              blurAmount={50}
              blurRounds={6}>
              {/* 单个子节点：原生 LiquidGlassView 是 FrameLayout，
                  多个直接子节点不会被排布（图像增强页踩过） */}
              <View style={styles.menuPanelInner}>
                {menuItems.map((item, index) => (
                  <View key={item.key}>
                    <TouchableOpacity
                      style={styles.menuRow}
                      onPress={item.onPress}
                      activeOpacity={0.72}
                      accessibilityRole="button"
                      accessibilityLabel={item.label}
                      testID={item.testID}>
                      <View style={styles.menuIconWrap}>
                        <Icon3D name={item.icon3d} size={32} />
                      </View>
                      <View style={styles.menuTextCol}>
                        <Text numberOfLines={1} style={styles.menuTitle}>
                          {item.label}
                        </Text>
                        <Text numberOfLines={1} style={styles.menuDesc}>
                          {item.desc}
                        </Text>
                      </View>
                      {/* 与设置页同一套 Material 图标，不再用文本箭头凑数 */}
                      <Icon
                        source="chevron-right"
                        size={22}
                        color={theme.colors.onSurfaceVariant}
                      />
                    </TouchableOpacity>
                    {index < menuItems.length - 1 ? (
                      <View style={styles.menuRowSeparator} />
                    ) : null}
                  </View>
                ))}
              </View>
            </SurfaceCard>

            {renderGroupTitle(words.sectionRecent, styles.recentLabel)}
          </View>
        );
      },
      [l10n, styles, menuItems, theme, themeStyle],
    );

    // Empty state instead of a large blank area when there are no sessions
    const ListEmptyComponent = React.useMemo(
      () => {
        const words = l10n.components.sidebarContent;
        return (
          <View style={styles.emptyWrap}>
            <Icon3D name="chat" size={48} />
            <Text style={styles.emptyTitle}>{words.emptySessionsTitle}</Text>
            <Text style={styles.emptyHint}>{words.emptySessionsHint}</Text>
          </View>
        );
      },
      [l10n, styles],
    );

    return (
      <GestureHandlerRootView style={styles.sidebarContainer}>
        {/*
          2026-11-10 第五版：抽屉不再铺壁纸，改成**纯色面板 + 右边缘两角圆角**
          （见 styles.sidebarContainer）。之前的 FrostedWallpaper 层已移除 ——
          壁纸在圆角裁切下会露出方形边角，且用户明确要求"没有壁纸、纯白底"。
          面板底色本身在 styles 里按主题给：浅色 = 纯白，深色 = 背景色。
        */}
        <View style={[styles.contentWrapper, {paddingBottom: insets.bottom}]}>
          {/* 与 SubHeader / SettingsScreen 顶栏同构：铺满状态栏区域、
              底部两角磨圆、同一套标题字号字重。 */}
          <SurfaceCard
            forceFrosted
            noPressScale
            blur
            blurAmount={50}
            blurRounds={6}
            style={[
              styles.drawerHeader,
              {
                height: HEADER_HEIGHT + insets.top + HEADER_EXTRA,
                paddingTop: insets.top,
              },
            ]}>
            <View style={styles.drawerHeaderTextCol}>
              <Text numberOfLines={1} style={styles.drawerHeaderTitle}>
                OnDevice Kit
              </Text>
              <Text numberOfLines={1} style={styles.drawerHeaderSubtitle}>
                {l10n.components.sidebarContent.brandSubtitle}
              </Text>
            </View>
          </SurfaceCard>
          {chatSessionStore.isSelectionMode ? (
            <>
              <SelectionModeHeader
                selectedCount={chatSessionStore.selectedCount}
                onCancel={handleExitSelectionMode}
                onExport={handleBulkExport}
                onDelete={handleBulkDelete}
                l10n={l10n}
                theme={theme}
                styles={styles}
              />
              <SelectAllRow
                allSelected={chatSessionStore.allSelected}
                onToggle={() =>
                  chatSessionStore.allSelected
                    ? chatSessionStore.deselectAllSessions()
                    : chatSessionStore.selectAllSessions()
                }
                l10n={l10n}
                styles={styles}
              />
              <Divider style={styles.selectAllDivider} />
              <SectionList
                sections={sections}
                keyExtractor={keyExtractor}
                renderItem={renderItem}
                renderSectionHeader={renderSectionHeader}
                stickySectionHeadersEnabled={false}
                contentContainerStyle={styles.scrollViewContent}
              />
            </>
          ) : (
            <SectionList
              sections={sections}
              keyExtractor={keyExtractor}
              renderItem={renderItem}
              renderSectionHeader={renderSectionHeader}
              ListHeaderComponent={ListHeaderComponent}
              ListEmptyComponent={ListEmptyComponent}
              stickySectionHeadersEnabled={false}
              contentContainerStyle={styles.scrollViewContent}
            />
          )}
        </View>
        <RenameModal
          visible={sessionToRename !== null}
          onClose={() => setSessionToRename(null)}
          session={sessionToRename}
        />
      </GestureHandlerRootView>
    );
  },
);
