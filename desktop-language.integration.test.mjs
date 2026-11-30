import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

const run = promisify(execFile);
const root = process.env.OPEN_BROWSER_QA_APP || fileURLToPath(new URL('.', import.meta.url));
const verify = fileURLToPath(new URL('.github/scripts/verify-desktop-language.mjs', import.meta.url));

test('desktop language survives restart and both popup languages hand back the same page', async t => {
  const directory = await mkdtemp(path.join(tmpdir(), 'ob-language-'));
  const env = {...process.env, OPEN_BROWSER_STATE_DIR:directory, OPEN_BROWSER_PROFILE:'language',
    OPEN_BROWSER_AUTO_INSTALL_SKILLS:'0', OPEN_BROWSER_SYSTEM_LOCALE:'en', OPEN_BROWSER_LOCALE:''};
  t.after(() => rm(directory, {recursive:true, force:true, maxRetries:8, retryDelay:200}));
  const launched = async (phase, overrides = {}) => {
    const {stdout} = await run(process.execPath, [verify, phase], {env:{...env,...overrides},timeout:120000,encoding:'utf8'});
    if (stdout.trim()) t.diagnostic(stdout.trim());
  };
  const guide = async overrides => (await run(process.execPath, [path.join(root,'cli.mjs'),'skill'],
    {env:{...env,...overrides}})).stdout;
  await launched('handoff');
  assert.match(await guide({}), /继续已有页面/);
  assert.match(await guide({OPEN_BROWSER_LOCALE:'en'}), /Continue an existing page/);
  assert.match(await guide({OPEN_BROWSER_PROFILE:'separate'}), /Continue an existing page/);
  await launched('override', {OPEN_BROWSER_LOCALE:'en'});
  await launched('restore');
  assert.match(await guide({}), /Continue an existing page/);
  await launched('studio', {OPEN_BROWSER_PROFILE:'studio'});
});
