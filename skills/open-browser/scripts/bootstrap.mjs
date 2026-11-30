#!/usr/bin/env node
import { locale, t } from '../../../i18n.mjs';
import { readFile, realpath, stat } from 'node:fs/promises';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import net from 'node:net';
import { setTimeout as delay } from 'node:timers/promises';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const defaultWaitMs = 10_000;
const retryDelayMs = 150;

function parseErrorCode(stderr) {
  try {
    const response = JSON.parse(stderr.trim());
    return response?.error?.code;
  } catch {
    return undefined;
  }
}

async function isFile(file) {
  return stat(file).then(entry => entry.isFile(), () => false);
}

async function detached(command, args, options = {}) {
  const child = spawn(command, args, { ...options, detached: true, stdio: 'ignore' });
  await once(child, 'spawn');
  child.unref();
}

async function wakeExisting(root) {
  try {
    const { pidPath, socketPath } = await import(pathToFileURL(path.join(root, 'paths.mjs')).href);
    const pid = Number((await readFile(pidPath, 'utf8')).trim());
    if (!Number.isSafeInteger(pid) || pid <= 0) return false;
    process.kill(pid, 0);
    const active = await new Promise(resolve => {
      const probe = net.connect(socketPath);
      probe.setTimeout(1000, () => { probe.destroy(); resolve(false); });
      probe.once('connect', () => { probe.destroy(); resolve(true); });
      probe.once('error', () => resolve(false));
    });
    if (!active) return false;
    process.kill(pid, 'SIGUSR2');
    return true;
  } catch { return false; }
}

async function startLocalBrowser(root) {
  if (await wakeExisting(root)) return;
  const language = process.env.OPEN_BROWSER_LOCALE ? ['--env', 'OPEN_BROWSER_LOCALE=' + locale] : [];
  const appBundle = process.platform === 'darwin' && path.basename(root) === 'app'
    ? path.resolve(root, '../../../')
    : undefined;
  if (appBundle?.endsWith('.app')) {
    return detached('open', ['-g', ...language, appBundle]);
  }

  const portableRoot = path.resolve(root, '..');
  const portableLauncher = process.platform === 'win32'
    ? path.join(portableRoot, 'open-browser.cmd')
    : path.join(portableRoot, 'open-browser');
  if (await isFile(portableLauncher)) {
    if (process.platform === 'win32') {
      return detached(process.env.ComSpec || 'cmd.exe', ['/d', '/s', '/c', `"${portableLauncher}"`], { cwd: portableRoot });
    }
    return detached(portableLauncher, [], { cwd: portableRoot });
  }

  if (process.platform === 'darwin' && process.env.OPEN_BROWSER_USE_SOURCE !== '1' &&
      process.env.OPEN_BROWSER_BUILD_PROFILE !== 'dev') {
    for (const app of [path.join(root, 'dist/open-browser.app'), '/Applications/open-browser.app']) {
      if (await isFile(path.join(app, 'Contents/MacOS/open-browser'))) return detached('open', ['-g', ...language, app]);
    }
  }
  const service = path.join(root, 'service.mjs');
  if (await isFile(service)) return detached(process.execPath, [service, '--chromium'], { cwd: root });

  throw new Error('OPEN_BROWSER_APP_NOT_FOUND');
}

function waitLimit() {
  const value = Number(process.env.OPEN_BROWSER_AUTOSTART_TIMEOUT_MS ?? defaultWaitMs);
  return Number.isFinite(value) ? Math.max(1_000, Math.min(30_000, Math.trunc(value))) : defaultWaitMs;
}

async function run(node, root, args, input) {
  return new Promise(resolve => {
    const child = spawn(node, [path.join(root, 'cli.mjs'), ...args], {
      cwd: root,
      env: process.env,
      stdio: ['pipe', 'pipe', 'pipe'],
    });
    const stdout = [];
    const stderr = [];
    child.stdout.on('data', chunk => stdout.push(chunk));
    child.stderr.on('data', chunk => stderr.push(chunk));
    child.once('error', error => resolve({ code: 1, stdout: '', stderr: JSON.stringify({ error: { code: 'CLI_START_FAILED', message: error.message } }) + '\n' }));
    child.once('close', code => resolve({
      code: code ?? 1,
      stdout: Buffer.concat(stdout).toString('utf8'),
      stderr: Buffer.concat(stderr).toString('utf8'),
    }));
    child.stdin.end(input);
  });
}

// Only readiness is polled. One SDK client and one deadline cover every probe.
async function ensureService(root, start = startLocalBrowser, initialError) {
  const { OpenBrowserClient, OpenBrowserError } = await import(pathToFileURL(path.join(root, 'sdk.mjs')).href);
  const api = new OpenBrowserClient();
  const signal = AbortSignal.timeout(waitLimit());
  let error = initialError;
  let launched = false;
  try {
    for (;;) {
      if (error) {
        if (process.env.OPEN_BROWSER_AUTOSTART === '0' ||
            !['SERVICE_UNAVAILABLE', 'not_ready', 'RESPONSE_LOST'].includes(error.code)) throw error;
        if (error.code === 'SERVICE_UNAVAILABLE' && !launched) {
          await start(root);
          launched = true;
        } else {
          await delay(retryDelayMs, undefined, { signal });
        }
      }
      try {
        await api.capabilities({ signal });
        return;
      } catch (cause) {
        signal.throwIfAborted();
        error = cause;
      }
    }
  } catch (cause) {
    if (signal.aborted) throw new OpenBrowserError('REQUEST_TIMEOUT', t("Timed out waiting for the local service to become ready."));
    throw cause;
  } finally {
    api.close();
  }
}

async function runSession(node, root, args) {
  await ensureService(root);
  const child = spawn(node, [path.join(root, 'cli.mjs'), ...args], {
    cwd: root,
    env: process.env,
    stdio: 'inherit',
  });
  const [code] = await once(child, 'close');
  return code ?? 1;
}

export async function invoke({ node, root, args, input, start = startLocalBrowser }) {
  const first = await run(node, root, args, input);
  if (first.code === 0) return first;
  const errorCode = parseErrorCode(args[0] === '--json' ? first.stdout : first.stderr);
  if (process.env.OPEN_BROWSER_AUTOSTART === '0') return first;
  if (errorCode === 'RESPONSE_LOST') {
    const method = args[0] === '--json' ? args[1] : args[0];
    const { readCapabilities } = await import(pathToFileURL(path.join(root, 'capability-matrix.mjs')).href);
    // Capturing a frame issues a new one-time ticket. Retry only repeatable reads.
    if (method === 'captureVisual' || !(readCapabilities.includes(method) ||
        ['capabilities', 'listWorkspaces', 'listUploads', 'canvasSnapshot', 'admin.list', 'admin.scheduler'].includes(method))) return first;
  } else if (!['SERVICE_UNAVAILABLE', 'not_ready'].includes(errorCode)) return first;
  try { await ensureService(root, start, { code: errorCode }); }
  catch { return first; }
  return run(node, root, args, input);
}

async function main() {
  const root = fileURLToPath(new URL('../../..', import.meta.url));
  const args = process.argv.slice(2);
  // Older desktop launchers provide their own package directory as argv[2].
  if (args[0] && path.isAbsolute(args[0]) && await realpath(args[0]).catch(() => null) === path.resolve(root)) args.shift();
  if (args[0] === 'skill') {
    if (args.length > 1) throw Object.assign(new Error(t("skill takes no additional arguments.")), { code: 'INVALID_PARAMS' });
    const { readSkillGuide } = await import('./guide.mjs');
    process.stdout.write(await readSkillGuide());
    return;
  }
  const { autoInstallSkillLinks } = await import('../../../skill-links.mjs');
  await autoInstallSkillLinks({ useCache: true });
  if (args[0] === 'session') {
    process.exitCode = await runSession(process.execPath, root, args);
    return;
  }
  const chunks = [];
  for await (const chunk of process.stdin) chunks.push(chunk);
  const result = await invoke({ node: process.execPath, root, args, input: Buffer.concat(chunks) });
  if (result.stdout) process.stdout.write(result.stdout);
  if (result.stderr) process.stderr.write(result.stderr);
  process.exitCode = result.code;
}

if (import.meta.main ?? (process.argv[1] && await realpath(process.argv[1]).catch(() => null) === fileURLToPath(import.meta.url))) {
  main().catch(error => {
    process.stderr.write(JSON.stringify({ error: { code: error.code ?? 'CLI_BOOTSTRAP_FAILED', message: error.message, nextAction: error.nextAction } }) + '\n');
    process.exitCode = 1;
  });
}
