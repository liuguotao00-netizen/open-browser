import { readFile } from 'node:fs/promises';

export async function readSkillGuide(platform = process.platform) {
  let body;
  try {
    body = await readFile(new URL('../SKILL.md', import.meta.url), 'utf8');
  } catch (cause) {
    throw Object.assign(new Error('未找到 skills/open-browser/SKILL.md。', {cause}), {code:'SKILL_GUIDE_NOT_FOUND'});
  }
  if (!body.endsWith('\n')) body += '\n';
  const label = {darwin:'macOS', win32:'Windows'}[platform];
  if (!label) return body;
  const supplement = await readFile(new URL(`../references/${label.toLowerCase()}.md`, import.meta.url), 'utf8')
    .catch(error => { if (error.code !== 'ENOENT') throw error; });
  if (!supplement) return body;
  return `[open-browser:skill] open-browser usage guide (${label})\n\n${body}\n${supplement}`;
}
