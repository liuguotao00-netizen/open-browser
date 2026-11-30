import { randomUUID } from 'node:crypto';
import { mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { profileStateDirectory } from './build-profile.mjs';
import { localeOverride, systemLocale, translate } from './system-i18n.mjs';

const choices = new Set(['system', 'en', 'zh-CN']);
const directory = profileStateDirectory();
const file = path.join(directory, 'interface-language');
function readPreference() {
  try {
    const value = readFileSync(file, 'utf8').trim();
    if (choices.has(value)) return value;
  } catch (error) {
    if (error.code !== 'ENOENT' && error.code !== 'EACCES') throw error;
  }
  return 'system';
}
let preference = readPreference();
const effectiveLocale = () => localeOverride || (preference === 'system' ? systemLocale : preference);
export let locale = effectiveLocale();

export function interfaceLanguage() {
  return { preference, locale, overridden: Boolean(localeOverride) };
}

export function setInterfaceLanguage(value) {
  if (!choices.has(value)) throw Object.assign(new Error('invalid_language'), {code:'invalid_language'});
  if (localeOverride) throw Object.assign(new Error('language_overridden'), {code:'language_overridden'});
  mkdirSync(directory, { recursive: true, mode: 0o700 });
  const temp = file + '.' + randomUUID();
  try {
    writeFileSync(temp, value + '\n', { flag: 'wx', mode: 0o600 });
    renameSync(temp, file);
  } finally { rmSync(temp, {force:true}); }
  preference = value;
  locale = effectiveLocale();
  return interfaceLanguage();
}

export function t(message, ...args) { return translate(locale, message, ...args); }
