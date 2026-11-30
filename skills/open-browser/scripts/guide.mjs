import { locale, t } from '../../../i18n.mjs';
import { readFile } from 'node:fs/promises';

export async function readSkillGuide(platform = process.platform) {
  const chinese = locale === 'zh-CN';
  const filename = chinese ? 'SKILL.zh-CN.md' : 'SKILL.md';
  let body;
  try {
    body = await readFile(new URL('../' + filename, import.meta.url), 'utf8');
  } catch (cause) {
    throw Object.assign(new Error(t("Could not find the open-browser skill guide."), {cause}), {code:'SKILL_GUIDE_NOT_FOUND'});
  }
  if (!body.endsWith('\n')) body += '\n';
  const label = {darwin:'macOS', win32:'Windows'}[platform];
  if (!label) return body;
  const supplement = await readFile(new URL(`../references/${label.toLowerCase()}${chinese ? '' : '.en'}.md`, import.meta.url), 'utf8')
    .catch(error => { if (error.code !== 'ENOENT') throw error; });
  if (!supplement) return body;
  return `[open-browser:skill] ${t('Open Browser usage guide ({0})', label)}\n\n${body}\n${supplement}`;
}
