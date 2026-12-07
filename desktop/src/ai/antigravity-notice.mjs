// 账号的 Antigravity 被 Google 停用后，agy 会把一段停用通知当成回答发回来。小助手认出它，改报这个错误（见 native-host/AntigravityClient.cs 的 AccountNotice）：
// 「ANTIGRAVITY_ACCOUNT_DISABLED: 通知里的申诉链接」。这里把它换成给读者看的话，申诉链接另外带着。
const MARKER = /^ANTIGRAVITY_ACCOUNT_DISABLED:\s*(\S*)/;
export const ANTIGRAVITY_DISABLED = '这个账号的 Antigravity 已被 Google 停用。';
export const DEFAULT_APPEAL = 'https://antigravity.google.com/appeal';

/** 通知里的申诉链接：只认 Google 的 Antigravity 申诉页（应用也只肯在浏览器里打开这一页），别的都换成默认的申诉页。 */
export function appealLink(value) {
  let url;
  try { url = new URL(String(value || '')); } catch { return DEFAULT_APPEAL; }
  const ok = url.protocol === 'https:' && url.hostname === 'antigravity.google.com' && !url.port && !url.username && !url.password && !url.search && !url.hash
    && (url.pathname === '/appeal' || url.pathname.startsWith('/appeal/')) && url.href.length <= 2048 && !/[\s"^%]/.test(url.href);
  return ok ? url.href : DEFAULT_APPEAL;
}

/** 小助手报来的错误：是停用通知就返回带 code 和申诉链接的 Error，否则返回 null。 */
export function accountDisabledError(message) {
  const match = MARKER.exec(String(message || ''));
  if (!match) return null;
  const error = new Error(ANTIGRAVITY_DISABLED);
  error.code = 'ANTIGRAVITY_DISABLED';
  error.appeal = appealLink(match[1]);
  return error;
}
