import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, readlink, realpath, rm, symlink, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

test('Skill discovery caches successful scans and repairs links on refresh', async t => {
  const directory = await mkdtemp(path.join(os.tmpdir(), 'ob-skills-'));
  t.after(() => rm(directory, {recursive:true, force:true}));
  t.mock.method(os, 'homedir', () => directory);
  const state = path.join(directory, 'state');
  process.env.OPEN_BROWSER_STATE_DIR = state;
  process.env.OPEN_BROWSER_PROFILE = 'default';
  process.env.OPEN_BROWSER_BUILD_PROFILE = 'stable';
  delete process.env.NODE_TEST_CONTEXT;
  delete process.env.OPEN_BROWSER_AGENT_SKILL_DIRS;
  delete process.env.OPEN_BROWSER_AUTO_INSTALL_SKILLS;
  const { autoInstallSkillLinks, installAgentSkillLinks } = await import('./skill-links.mjs');
  const source = await realpath('skills/open-browser');
  const target = agent => path.join(directory, agent, 'skills', 'open-browser');
  const scan = () => autoInstallSkillLinks({useCache:true});
  await mkdir(path.join(directory, '.codex'));
  await Promise.all([scan(), scan()]);
  assert.equal(await realpath(target('.codex')), source);
  const storedTarget = await readlink(target('.codex'));
  if (process.platform === 'win32' && path.isAbsolute(storedTarget)) {
    assert.equal(await realpath(storedTarget), source);
  } else assert.equal(path.isAbsolute(storedTarget), false);

  await mkdir(path.join(directory, '.cursor'));
  await scan();
  await assert.rejects(readlink(target('.cursor')), {code:'ENOENT'});
  await autoInstallSkillLinks();
  assert.equal(await realpath(target('.cursor')), source);

  const marker = path.join(state, 'skill-links.json');
  const saved = JSON.parse(await readFile(marker, 'utf8'));
  await writeFile(marker, JSON.stringify({...saved, checkedAt:0}));
  await mkdir(path.join(directory, '.gemini'));
  await scan();
  assert.equal(await realpath(target('.gemini')), source);
  const extra = path.join(directory, 'custom');
  process.env.OPEN_BROWSER_AGENT_SKILL_DIRS = extra;
  await scan();
  assert.equal(await realpath(path.join(extra, 'open-browser')), source);

  await rm(target('.codex'));
  const linkType = process.platform === 'win32' ? 'junction' : 'dir';
  const removed = path.join(directory, 'removed-skill');
  await mkdir(removed);
  await symlink(removed, target('.codex'), linkType);
  await rm(removed, {recursive:true});
  await rm(target('.cursor'));
  await symlink(extra, target('.cursor'), linkType);
  await rm(target('.gemini'));
  await writeFile(target('.gemini'), 'user skill');
  const repaired = await installAgentSkillLinks();
  assert.equal(await realpath(target('.codex')), source);
  assert.equal(await realpath(target('.cursor')), await realpath(extra));
  assert.equal(await readFile(target('.gemini'), 'utf8'), 'user skill');
  assert.equal(repaired.links.filter(link => link.status === 'skipped_conflict').length, 2);
  process.env.OPEN_BROWSER_AUTO_INSTALL_SKILLS = '0';
  await mkdir(path.join(directory, '.claude'));
  await autoInstallSkillLinks();
  await assert.rejects(readlink(target('.claude')), {code:'ENOENT'});
});
