/**
 * 首页欢迎卡的文案。
 *
 * 有未读系统消息时切成消息提示；全部读完（unreadCount === 0）自动恢复
 * 原始欢迎语，标题和副标题都要恢复。单独抽成纯函数，方便直接验证这个
 * 语义，不必渲染整个首页（首页带轮播 / 壁纸 / 原生信息依赖）。
 */
export const NOTICE_DEFAULT_TITLE = 'Hi，欢迎使用 OnDevice Kit';
export const NOTICE_DEFAULT_DESC =
  '既能本地运行，也能接入云端。需要模型时，到「模型管理」导入本地' +
  ' GGUF 文件即可。';

export interface NoticeCopy {
  title: string;
  desc: string;
}

export const getNoticeCopy = (unreadCount: number): NoticeCopy =>
  unreadCount > 0
    ? {
        title: `您有 ${unreadCount} 条消息未读`,
        desc: '请前往通知页面查看。',
      }
    : {title: NOTICE_DEFAULT_TITLE, desc: NOTICE_DEFAULT_DESC};
