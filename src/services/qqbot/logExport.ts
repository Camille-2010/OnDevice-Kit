/**
 * QQ 机器人日志导出：写到 App 私有目录并调用系统分享。
 * 最大 500 条文本，几个 KB，直接写文件即可，无需分批。
 *
 * ⚠️ 不能写公共 DownloadDirectoryPath：真机 KOZ-AL00（Android 10 / SDK29）
 * 实测 EACCES——manifest 里 WRITE_EXTERNAL_STORAGE 限 maxSdkVersion=28，
 * SDK29 上该权限不存在，RNFS 写公共目录被拒（2026-12-01：导出日志失败）。
 * 写 App 私有目录无条件可写，再用 Share.open（content://）让用户保存/分享。
 */

import * as RNFS from '@dr.pogodin/react-native-fs';
import Share from 'react-native-share';

/** 导出日志文本，返回落盘路径。写私有目录 + 弹系统分享。 */
export async function exportQqBotLog(text: string, prefix: string): Promise<string> {
  // ISO 形如 2026-11-27T09:44:00.123Z → 去分隔符后取 14 位到秒，避免文件名里带点。
  const stamp = new Date()
    .toISOString()
    .replace(/[-:T]/g, '')
    .slice(0, 14);
  const name = `${prefix}-${stamp}.txt`;
  // 私有目录，任何权限都不用；分享走 content:// 也不暴露裸路径。
  const path = `${RNFS.CachesDirectoryPath}/${name}`;
  await RNFS.writeFile(path, text, 'utf8');
  // 系统分享让用户可直接发给别人 / 存到别处；取消不报错。
  await Share.open({
    url: `file://${path}`,
    type: 'text/plain',
    filename: name,
    failOnCancel: false,
  });
  return path;
}
