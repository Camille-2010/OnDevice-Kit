/**
 * 打开外部链接的统一入口。
 *
 * 应用里不少 URL 来自**不可信来源**：模型回复里的 Markdown 链接、搜索
 * 结果、远端 rules CDN 下发的运营位、HF 仓库元数据。直接把这些字符串丢
 * 给 `Linking.openURL` 等于允许对方指定任意 scheme，其中 `intent:` 可以
 * 带上 extras 去唤起任意已导出组件（CWE-939 未校验的跳转目标）。
 *
 * 这里只放行浏览器/拨号/邮件三种最常见、也最没有副作用的 scheme；
 * 其它（intent / file / content / javascript / market …）一律拒绝。
 */
import {Linking} from 'react-native';

const ALLOWED_SCHEME = /^(https?|mailto|tel):/i;

/** URL 是否可以安全地交给系统打开（仅做 scheme 白名单，不改写内容）。 */
export function isSafeExternalUrl(url: unknown): url is string {
  if (typeof url !== 'string') {
    return false;
  }
  const trimmed = url.trim();
  if (!trimmed || trimmed.length > 2048) {
    return false;
  }
  // 控制字符常用于绕过 scheme 校验（`java\nscript:`），先挡掉。
  if (/[\u0000-\u001f\u007f]/.test(trimmed)) {
    return false;
  }
  return ALLOWED_SCHEME.test(trimmed);
}

/**
 * 安全地打开外部链接。返回是否真的发起了打开（调用方可据此决定是否提示）。
 * 打开失败（没有可处理该 scheme 的应用）时返回 false，不抛错。
 */
export async function openExternalUrl(url: unknown): Promise<boolean> {
  if (!isSafeExternalUrl(url)) {
    return false;
  }
  try {
    await Linking.openURL(url.trim());
    return true;
  } catch {
    return false;
  }
}
