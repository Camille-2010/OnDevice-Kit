import React, {useState, useRef, useEffect, useContext} from 'react';
import {
  View,
  TouchableOpacity,
  Animated,
  Easing,
  ScrollView,
  LayoutAnimation,
  Platform,
  UIManager,
} from 'react-native';

import {Text} from 'react-native-paper';
import LinearGradient from 'react-native-linear-gradient';
import MaskedView from '@react-native-masked-view/masked-view';
import {ChevronRightIcon, ChevronDownIcon} from '../../assets/icons';

import {useTheme} from '../../hooks';
import {SurfaceCard} from '../GlassSurface';
import {L10nContext} from '../../utils';

import {createStyles} from './styles';
import {BEZIER, TRANSITION} from '../../theme/motion';

// Enable LayoutAnimation for Android
if (
  Platform.OS === 'android' &&
  UIManager.setLayoutAnimationEnabledExperimental
) {
  UIManager.setLayoutAnimationEnabledExperimental(true);
}

enum BubbleState {
  COLLAPSED = 'collapsed',
  PARTIAL = 'partial',
  EXPANDED = 'expanded',
}

interface ThinkingBubbleProps {
  children?: React.ReactNode;
  /**
   * When true, auto-collapse the bubble (typically when the step's main
   * content has started streaming, signalling the model has moved past
   * the reasoning block). Respects user intent — once the user manually
   * toggles, this prop no longer drives state.
   */
  autoCollapse?: boolean;
}

export const ThinkingBubble: React.FC<ThinkingBubbleProps> = ({
  children,
  autoCollapse,
}) => {
  const theme = useTheme();
  const l10n = useContext(L10nContext);
  const styles = createStyles(theme);

  const [bubbleState, setBubbleState] = useState<BubbleState>(
    BubbleState.PARTIAL,
  );

  // Track animation state to optimize rendering
  const [isAnimating, setIsAnimating] = useState(false);

  // Once the user manually toggles, the autoCollapse signal is ignored
  // for the lifetime of this bubble (per-row instance). Without this,
  // a user who expanded mid-stream would get re-collapsed when content
  // tokens start arriving — undesired.
  const userToggledRef = useRef(false);

  // React to autoCollapse: rising-edge collapse only, and only if the
  // user hasn't taken control. Default streaming state is PARTIAL so
  // the user can watch the reasoning live; the collapse fires once
  // content begins streaming (or the step finalizes).
  useEffect(() => {
    if (autoCollapse && !userToggledRef.current) {
      setBubbleState(BubbleState.COLLAPSED);
      chevronRotation.setValue(0);
    }
    // chevronRotation is a stable ref, intentionally omitted
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [autoCollapse]);

  const chevronRotation = useRef(new Animated.Value(0)).current;

  // Reference to the ScrollView for auto-scrolling
  const scrollViewRef = useRef<ScrollView>(null);

  const toggleState = () => {
    const isCollapsingTransition =
      bubbleState === BubbleState.EXPANDED ||
      bubbleState === BubbleState.PARTIAL;

    // Set animation flag to optimize rendering during transitions
    setIsAnimating(true);

    if (isCollapsingTransition) {
      /**
       * ⚠️ 2026-11-05：原来 create/update/delete 全是 Types.spring +
       * springDamping 0.7（注释直写 "Less damping for more bounce"），
       * 折叠时整块内容会弹过头再收回。按 BAVoice 的 DampingRatioNoBouncy
       * 换成无过冲的标准曲线，时长用 M3 官方 Exit = 200ms。
       */
      LayoutAnimation.configureNext(
        {
          duration: TRANSITION.exit,
          create: {
            type: LayoutAnimation.Types.easeInEaseOut,
            property: LayoutAnimation.Properties.opacity,
          },
          update: {
            type: LayoutAnimation.Types.easeInEaseOut,
          },
          delete: {
            type: LayoutAnimation.Types.easeInEaseOut,
            property: LayoutAnimation.Properties.opacity,
          },
        },
        () => {
          // Force a layout update after animation completes
          requestAnimationFrame(() => {
            // Mark animation as complete
            setIsAnimating(false);
          });
        },
      );
    } else {
      // 展开：M3 EmphasizedDecelerate 档 400ms，无过冲
      LayoutAnimation.configureNext(
        {
          duration: TRANSITION.subPage,
          create: {
            type: LayoutAnimation.Types.easeInEaseOut,
            property: LayoutAnimation.Properties.opacity,
          },
          update: {
            type: LayoutAnimation.Types.easeInEaseOut,
          },
        },
        // Add completion callback
        () => {
          requestAnimationFrame(() => {
            // Mark animation as complete
            setIsAnimating(false);
          });
        },
      );
    }

    // Update state
    switch (bubbleState) {
      case BubbleState.COLLAPSED:
        setBubbleState(BubbleState.PARTIAL);
        animateChevron(90);
        break;
      case BubbleState.PARTIAL:
        setBubbleState(BubbleState.EXPANDED);
        animateChevron(180);
        break;
      case BubbleState.EXPANDED:
        setBubbleState(BubbleState.COLLAPSED);
        animateChevron(0);
        break;
    }
  };

  // Animate chevron rotation with spring effect for collapsing
  const animateChevron = (toValue: number) => {
    // Determine if we're rotating to collapsed state (0 degrees)
    const isCollapsingRotation = toValue === 0;

    if (isCollapsingRotation) {
      // ⚠️ 2026-11-05：原来是 friction:8 / tension:40 的欠阻尼 spring
      //（注释直写 "Lower friction for more bounce"），收尾必弹一下。
      // 按 BAVoice 的 DampingRatioNoBouncy 换成 M3 EmphasizedAccelerate
      // 固定时长 timing，到位即止。
      Animated.timing(chevronRotation, {
        toValue,
        duration: TRANSITION.exit,
        easing: Easing.bezier(...BEZIER.emphasizedAccelerate),
        // 必须 false：自动折叠时上面会 setValue(0)，混用原生驱动会抛
        // "has been moved to native"，箭头就不转了。
        useNativeDriver: false,
      }).start();
    } else {
      // Use timing for expanding for more control
      Animated.timing(chevronRotation, {
        toValue,
        duration: 600, // Match the layout animation duration
        easing: Easing.bezier(0.2, 0, 0.2, 1), // Material standard for expand
        useNativeDriver: false,
      }).start();
    }
  };

  // Chevron rotation for each state
  const chevronRotationDeg = chevronRotation.interpolate({
    inputRange: [0, 90, 180],
    outputRange: ['0deg', '90deg', '180deg'],
  });

  const containerStyle = [
    styles.container,
    bubbleState === BubbleState.COLLAPSED && styles.collapsedContainer,
    bubbleState === BubbleState.PARTIAL && styles.partialContainer,
    bubbleState === BubbleState.EXPANDED && {},
  ];

  const isScrollable = bubbleState === BubbleState.PARTIAL;

  const isContentVisible = bubbleState !== BubbleState.COLLAPSED;

  // Scale animation for chevron on tap
  const chevronScale = useRef(new Animated.Value(1)).current;

  // Auto-scroll to the bottom when content changes
  useEffect(() => {
    // Only auto-scroll if we're in the partial state (scrollable)
    if (!(isScrollable && scrollViewRef.current)) {
      return;
    }
    // Use setTimeout to ensure the content has been rendered
    const timer = setTimeout(() => {
      scrollViewRef.current?.scrollToEnd({animated: true});
    }, 100);
    // 卸载 / 依赖变化时清掉，避免在已卸载的 ref 上调用 scrollToEnd
    return () => clearTimeout(timer);
  }, [children, isScrollable]); // Re-run when children or scrollable state changes

  // Animate chevron scale on state change
  const animateChevronScale = () => {
    // Determine if we're transitioning to collapsed state
    const isCollapsingTransition =
      bubbleState === BubbleState.EXPANDED ||
      bubbleState === BubbleState.PARTIAL;

    if (isCollapsingTransition) {
      // More spring-like scale effect when collapsing
      Animated.sequence([
        Animated.timing(chevronScale, {
          toValue: 1.2, // Moderate scale
          duration: 200, // Slightly faster for more responsive feel
          easing: Easing.out(Easing.cubic), // Cubic easing for quick expansion
          useNativeDriver: true,
        }),
        Animated.timing(chevronScale, {
          toValue: 1,
          duration: TRANSITION.exit,
          easing: Easing.bezier(...BEZIER.emphasizedDecelerate),
          useNativeDriver: true,
        }),
      ]).start();
    } else {
      // Very subtle scale effect when expanding
      Animated.sequence([
        Animated.timing(chevronScale, {
          toValue: 1.1,
          duration: 250,
          easing: Easing.bezier(0.4, 0, 0.2, 1),
          useNativeDriver: true,
        }),
        Animated.timing(chevronScale, {
          toValue: 1,
          duration: 350,
          easing: Easing.bezier(0, 0, 0.2, 1),
          useNativeDriver: true,
        }),
      ]).start();
    }
  };

  const handlePress = () => {
    // Mark that the user has taken control — autoCollapse becomes
    // a no-op from here on for this bubble instance.
    userToggledRef.current = true;
    toggleState();
    animateChevronScale();
  };

  // Text-only collapsed render: a single inline tappable row with a
  // small chevron + label. No card, no border, no shadow. The whole
  // row is the tap target.
  if (bubbleState === BubbleState.COLLAPSED) {
    return (
      <TouchableOpacity
        accessibilityRole="button"
        accessibilityLabel={l10n.components.thinkingBubble.reasoning}
        activeOpacity={0.6}
        onPress={handlePress}
        hitSlop={{top: 8, bottom: 8, left: 8, right: 8}}>
        <View style={styles.collapsedRow} testID="thinking-bubble-collapsed">
          <Animated.View
            style={{
              transform: [{rotate: chevronRotationDeg}, {scale: chevronScale}],
            }}>
            <ChevronRightIcon
              testID="chevron-icon"
              width={12}
              height={12}
              stroke={theme.colors.thinkingBubbleText}
            />
          </Animated.View>
          <Text style={styles.collapsedRowLabel}>
            {l10n.components.thinkingBubble.reasoning}
          </Text>
        </View>
      </TouchableOpacity>
    );
  }

  // PARTIAL / EXPANDED — original card rendering.
  return (
    <TouchableOpacity
      style={styles.shadowContainer}
      activeOpacity={0.9}
      onPress={handlePress}>
      <SurfaceCard style={containerStyle}>
        {/* Header */}
        <View style={styles.headerContainer}>
          <Text variant="titleSmall" style={styles.headerText}>
            {l10n.components.thinkingBubble.reasoning}
          </Text>
          <Animated.View
            style={[
              styles.chevronContainer,
              {
                transform: [
                  {rotate: chevronRotationDeg},
                  {scale: chevronScale},
                ],
              },
            ]}>
            <ChevronDownIcon
              testID="chevron-icon"
              width={18}
              height={18}
              stroke={theme.colors.thinkingBubbleText}
            />
          </Animated.View>
        </View>

        {/* Content */}
        {isContentVisible && (
          <>
            {/* When animating from collapsed to partial, use a simpler view for better performance */}
            {isScrollable && isAnimating ? (
              // Simple ScrollView without MaskedView during animation for better performance
              <ScrollView
                ref={scrollViewRef}
                style={styles.contentContainer}
                showsVerticalScrollIndicator={false}
                onContentSizeChange={() =>
                  scrollViewRef.current?.scrollToEnd({animated: true})
                }>
                {children}
              </ScrollView>
            ) : isScrollable ? (
              // Use MaskedView only when not animating from collapsed to partial
              <MaskedView
                testID="masked-view"
                style={styles.maskedContentContainer}
                maskElement={
                  <View style={styles.maskElementContainer}>
                    {/* This gradient is used as a mask - transparent areas will be see-through */}
                    <LinearGradient
                      style={styles.maskGradient}
                      colors={['transparent', 'black']}
                      pointerEvents="none"
                    />
                    {/* Solid black below the gradient ensures the rest of the content is fully visible */}
                    <View style={styles.maskSolid} />
                  </View>
                }>
                {/* The actual content that will be masked */}
                <ScrollView
                  ref={scrollViewRef}
                  style={styles.contentContainer}
                  showsVerticalScrollIndicator={false}
                  onContentSizeChange={() =>
                    scrollViewRef.current?.scrollToEnd({animated: true})
                  }>
                  {children}
                </ScrollView>
              </MaskedView>
            ) : (
              <View style={styles.contentContainer}>{children}</View>
            )}
          </>
        )}
      </SurfaceCard>
    </TouchableOpacity>
  );
};
