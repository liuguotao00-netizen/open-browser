import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { once } from 'node:events';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { pathToFileURL } from 'node:url';
import { promisify } from 'node:util';
import { invoke } from './skills/open-browser/scripts/bootstrap.mjs';

test('Skill retries an undelivered request once and exposes lost replies after submission', async t => {
  const dir = await mkdtemp(path.join(tmpdir(), 'ob-skill-'));
  process.env.OPEN_BROWSER_STATE_DIR = dir;
  process.env.OPEN_BROWSER_PROFILE = 'default';
  process.env.OPEN_BROWSER_BUILD_PROFILE = 'stable';
  delete process.env.OPEN_BROWSER_CLIENT_TOKEN_FILE;
  const { socketPath, tokenPath } = await import('./paths.mjs');
  const calls = [];
  let behavior = 'ready';
  let warming = 0;
  const server = createServer(async (req, res) => {
    let body = '';
    for await (const chunk of req) body += chunk;
    const { method } = JSON.parse(body);
    calls.push(method);
    if (method === 'capabilities' && behavior === 'hang') return;
    if (method === 'capabilities' && warming > 0) {
      warming--;
      res.writeHead(503).end(JSON.stringify({ error: { code: 'not_ready' } }));
      return;
    }
    if (method === 'listWorkspaces' && behavior === 'disconnect') {
      behavior = 'ready';
      return res.destroy();
    }
    if (method !== 'capabilities' && behavior === 'disconnect') return res.destroy();
    if (method !== 'capabilities' && behavior === 'truncate') {
      res.writeHead(200, { 'content-length': 512 });
      res.write('{"result":', () => res.destroy());
      return;
    }
    res.end(JSON.stringify({ result: { method } }));
  });
  t.after(async () => {
    server.closeAllConnections();
    if (server.listening) await new Promise(resolve => server.close(resolve));
    await rm(dir, { recursive: true, force: true });
  });
  let starts = 0;
  const start = async () => {
    starts++;
    await writeFile(tokenPath, 'fixture');
    server.listen(socketPath);
    await once(server, 'listening');
  };
  const call = (args, params) => invoke({
    root: process.cwd(), node: process.execPath, args, input: JSON.stringify(params), start,
  });

  const first = await call(['createWorkspace'], { name: 'First' });
  assert.equal(first.code, 0, first.stderr);
  assert.equal(starts, 1);
  assert.equal(calls.filter(method => method === 'createWorkspace').length, 1);

  for (const [mode, args] of [['disconnect', ['createWorkspace']], ['truncate', ['--json', 'open']]]) {
    behavior = mode;
    calls.length = 0;
    const result = await call(args, { name: 'Only once', url: 'https://example.org' });
    assert.equal(result.code, 1);
    assert.equal(JSON.parse(args[0] === '--json' ? result.stdout : result.stderr).error.code, 'RESPONSE_LOST');
    assert.deepEqual(calls, [args.at(-1)]);
    assert.equal(starts, 1);
  }

  behavior = 'disconnect';
  calls.length = 0;
  assert.equal((await call(['--json', 'listWorkspaces'], {})).code, 0);
  assert.deepEqual(calls, ['listWorkspaces', 'capabilities', 'listWorkspaces']);
  assert.equal(starts, 1);

  // Record each actual Node child, including any CLI used as a readiness probe.
  const log = path.join(dir, 'processes');
  const preload = path.join(dir, 'record.cjs');
  await writeFile(preload, "require('node:fs').appendFileSync(process.env.PROCESS_LOG,JSON.stringify(process.argv.slice(1))+'\\n')");
  const options = {env:{...process.env, PROCESS_LOG:log, NODE_OPTIONS:`--import=${pathToFileURL(preload).href}`,
    OPEN_BROWSER_AUTOSTART_TIMEOUT_MS:'1000'}};
  const args = ['skills/open-browser/scripts/bootstrap.mjs', process.cwd(), 'session'];
  const session = () => {
    const child = promisify(execFile)(process.execPath, args, options);
    child.child.stdin.end('{"id":1,"method":"listWorkspaces"}\n');
    return child;
  };
  warming = 2;
  calls.length = 0;
  assert.deepEqual(JSON.parse((await session()).stdout), {id:1, result:{method:'listWorkspaces'}});
  assert.deepEqual(calls, ['capabilities','capabilities','capabilities','listWorkspaces']);
  const commands = (await readFile(log,'utf8')).trim().split('\n').map(line => JSON.parse(line));
  assert.deepEqual(commands.map(cmd => cmd.at(-1)), ['session','session']);

  behavior = 'hang';
  await assert.rejects(session(), error => JSON.parse(error.stderr).error.code === 'REQUEST_TIMEOUT');
  behavior = 'ready';
  warming = 1;
  options.env.OPEN_BROWSER_AUTOSTART = '0';
  await assert.rejects(session(), error => JSON.parse(error.stderr).error.code === 'not_ready');
});
