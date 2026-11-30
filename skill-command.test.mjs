import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import test from 'node:test';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { readSkillGuide } from './skills/open-browser/scripts/guide.mjs';
import { t } from './i18n.mjs';

const root = path.dirname(fileURLToPath(import.meta.url));

async function run(args, entry = 'cli.mjs') {
  const child = spawn(process.execPath, [path.join(root, entry), ...args], { cwd: root });
  const out = [];
  const err = [];
  child.stdout.on('data', chunk => out.push(chunk));
  child.stderr.on('data', chunk => err.push(chunk));
  child.stdin.end();
  const [code] = await once(child, 'close');
  return { code, stdout: Buffer.concat(out).toString(), stderr: Buffer.concat(err).toString() };
}

test('skill prints the platform guide without connecting to the service', async () => {
  const result = await run(['skill']);
  assert.equal(result.code, 0);
  const platform = process.platform === 'darwin' ? 'macOS' : process.platform === 'win32' ? 'Windows' : null;
  if (platform) assert.ok(result.stdout.startsWith('[open-browser:skill] ' + t('Open Browser usage guide ({0})', platform)));
  else assert.match(result.stdout, /^---/);
  assert.equal(result.stderr, '');
  assert.equal(result.stdout, await readSkillGuide());
  const launcher = await run(['skill'], 'skills/open-browser/scripts/bootstrap.mjs');
  assert.equal(launcher.code, 0, launcher.stderr);
  assert.equal(launcher.stdout, result.stdout);
  const common = await readSkillGuide('linux');
  for (const [platform, name] of [['darwin','macOS'], ['win32','Windows']]) {
    const guide = await readSkillGuide(platform);
    assert.ok(guide.startsWith(`[open-browser:skill] ${t('Open Browser usage guide ({0})', name)}\n\n${common}\n### ${name}\n`));
  }
});

test('skill rejects extra arguments', async () => {
  const result = await run(['skill', 'extra']);
  assert.notEqual(result.code, 0);
  assert.match(result.stderr, /INVALID_PARAMS/);
});
