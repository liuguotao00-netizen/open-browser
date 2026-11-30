import './browser-extension/messages.js';
import './browser-extension/i18n.js';
import chinese from './messages.zh-CN.mjs';

const i18n = globalThis.openBrowserI18n;
export const systemLocale = i18n.resolveLocale(process.env.OPEN_BROWSER_SYSTEM_LOCALE ||
  process.env.LC_ALL || process.env.LC_MESSAGES || process.env.LANG || Intl.DateTimeFormat().resolvedOptions().locale);
export const localeOverride = process.env.OPEN_BROWSER_LOCALE?.trim()
  ? i18n.resolveLocale(process.env.OPEN_BROWSER_LOCALE) : undefined;

export function translate(language, message, ...args) {
  if (language === 'zh-CN' && Object.hasOwn(chinese, message)) return i18n.format(chinese[message], args);
  return i18n.translate(language, message, ...args);
}

// Bootstrap commands use this before they select a build or state directory.
export function systemMessage(message, ...args) {
  return translate(localeOverride || systemLocale, message, ...args);
}
