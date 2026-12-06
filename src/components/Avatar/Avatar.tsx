import * as React from 'react';
import {Image, StyleSheet, Text, View} from 'react-native';

import {useImageRetry} from '../../hooks/useImageRetry';
import {MessageType, Theme} from '../../utils/types';
import {getUserAvatarNameColor, getUserInitials} from '../../utils';

// TDOD: Add model name and the user's name?
export const Avatar = React.memo(
  ({
    author,
    currentUserIsAuthor,
    showAvatar,
    showUserAvatars,
    theme,
  }: {
    author: MessageType.Any['author'];
    currentUserIsAuthor: boolean;
    showAvatar: boolean;
    showUserAvatars?: boolean;
    theme: Theme;
  }) => {
    /**
     * 2026-12-02：对方头像（PalsHub 角色头像）是裸 `<Image>`，Fresco 在内存
     * 压力下静默丢请求时会一直空白。接上通用自愈（见 hooks/useImageRetry）。
     * 没有 imageUrl 时不启用，避免无谓的定时器与监听。
     */
    const retry = useImageRetry({enabled: !!author.imageUrl});

    const renderAvatar = () => {
      const color = getUserAvatarNameColor(
        author,
        theme.colors.userAvatarNameColors,
      );
      const initials = getUserInitials(author);

      if (author.imageUrl) {
        return (
          <Image
            // attempt 拼进 key：值变化 = 重新挂载 = 重新发一次请求
            key={`${author.imageUrl}-${retry.attempt}`}
            accessibilityRole="image"
            testID="avatar-image"
            resizeMode="cover"
            source={{uri: author.imageUrl}}
            style={[styles.image]}
            onLoad={retry.onLoad}
            onError={retry.onError}
          />
        );
      }

      return (
        <View style={[styles.avatarBackground, {backgroundColor: color}]}>
          <Text>{initials}</Text>
        </View>
      );
    };

    return !currentUserIsAuthor && showUserAvatars ? (
      <View testID="AvatarContainer">
        {showAvatar ? renderAvatar() : <View style={styles.placeholder} />}
      </View>
    ) : null;
  },
);

const styles = StyleSheet.create({
  avatarBackground: {
    alignItems: 'center',
    borderRadius: 16,
    height: 32,
    justifyContent: 'center',
    marginRight: 8,
    width: 32,
  },
  image: {
    alignItems: 'center',
    borderRadius: 16,
    height: 32,
    justifyContent: 'center',
    marginRight: 8,
    width: 32,
  },
  placeholder: {
    width: 40,
  },
});
