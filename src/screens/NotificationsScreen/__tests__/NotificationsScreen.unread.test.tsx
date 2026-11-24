import React from 'react';

import {render} from '../../../../jest/test-utils';

import type {ArrivedNotification} from '../../../services/push/jpush';
import {notificationsStore} from '../../../store/NotificationsStore';
import {NotificationDetailScreen} from '../../NotificationDetailScreen/NotificationDetailScreen';

import {NotificationsScreen} from '../NotificationsScreen';

let mockRouteId = '';
const mockNavigate = jest.fn();

jest.mock('@react-navigation/native', () => ({
  ...jest.requireActual('@react-navigation/native'),
  useNavigation: () => ({navigate: mockNavigate, goBack: jest.fn()}),
  useRoute: () => ({params: {id: mockRouteId}}),
  useFocusEffect: () => undefined,
}));

jest.mock('../../../services/push/jpush', () => ({
  drainArrivedNotifications: jest.fn().mockResolvedValue([]),
}));

const arrived = (msgId: string, receivedAt: number): ArrivedNotification => ({
  msgId,
  receivedAt,
  title: `通知 ${msgId}`,
  content: `内容 ${msgId}`,
  extras: '',
  notificationId: 1,
});

/** 打开一条通知详情后立即返回（unmount），模拟用户看完退出 */
const openAndLeave = (id: string) => {
  mockRouteId = id;
  const detail = render(<NotificationDetailScreen />);
  detail.unmount();
};

describe('notification unread dots', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockRouteId = '';
    notificationsStore.clear();
    notificationsStore.addFromPush(arrived('n1', 1000));
    notificationsStore.addFromPush(arrived('n2', 2000));
  });

  afterEach(() => {
    notificationsStore.clear();
  });

  it('renders one dot on every unread card', () => {
    const {getByTestId} = render(<NotificationsScreen />);
    expect(getByTestId('notification-unread-dot-n1')).toBeTruthy();
    expect(getByTestId('notification-unread-dot-n2')).toBeTruthy();
  });

  it('clears only the opened card dot after returning to the list', () => {
    openAndLeave('n1');
    expect(notificationsStore.isRead('n1')).toBe(true);

    const {queryByTestId, getByTestId} = render(<NotificationsScreen />);
    expect(queryByTestId('notification-unread-dot-n1')).toBeNull();
    expect(getByTestId('notification-unread-dot-n2')).toBeTruthy();
    expect(notificationsStore.unreadCount).toBe(1);
  });

  it('removes every dot and returns to zero unread once all are opened', () => {
    openAndLeave('n1');
    openAndLeave('n2');

    const {queryByTestId} = render(<NotificationsScreen />);
    expect(queryByTestId('notification-unread-dot-n1')).toBeNull();
    expect(queryByTestId('notification-unread-dot-n2')).toBeNull();
    expect(notificationsStore.unreadCount).toBe(0);
  });
});
