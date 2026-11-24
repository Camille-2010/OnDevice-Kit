import {
  getNoticeCopy,
  NOTICE_DEFAULT_DESC,
  NOTICE_DEFAULT_TITLE,
} from '../HomeScreen/noticeCopy';

describe('HomeScreen notice copy', () => {
  it('shows the original welcome text when nothing is unread', () => {
    expect(getNoticeCopy(0)).toEqual({
      title: NOTICE_DEFAULT_TITLE,
      desc: NOTICE_DEFAULT_DESC,
    });
  });

  it('switches to a single unread hint with the prompt', () => {
    expect(getNoticeCopy(1)).toEqual({
      title: '您有 1 条消息未读',
      desc: '请前往通知页面查看。',
    });
  });

  it('shows the exact count for several unread messages', () => {
    expect(getNoticeCopy(3).title).toBe('您有 3 条消息未读');
    expect(getNoticeCopy(12).title).toBe('您有 12 条消息未读');
  });

  it('restores the welcome text once all messages are read', () => {
    const whileUnread = getNoticeCopy(2);
    expect(whileUnread.title).not.toBe(NOTICE_DEFAULT_TITLE);
    expect(getNoticeCopy(0)).toEqual({
      title: NOTICE_DEFAULT_TITLE,
      desc: NOTICE_DEFAULT_DESC,
    });
  });
});
