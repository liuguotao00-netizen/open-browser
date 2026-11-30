#!/usr/bin/env node
import { locale, t } from "./i18n.mjs";
import { writeFile } from 'node:fs/promises';
import { createInterface } from 'node:readline';
import { socketPath, adminTokenPath } from './paths.mjs';
import { localRequest, agentMethods, OpenBrowserClient, OpenBrowserError } from './sdk.mjs';

function usage() {
  const commands = agentMethods.join(locale === 'zh-CN' ? '、' : ', ');
  const task = t("Page check");
  return `open-browser <method> [< params.json]

${t("Read a JSON object from stdin and write the result to stdout.")}
${t("Available methods: {0}", commands)}

${t("Quick start")}
  echo '{"url":"https://example.org","name":"${task}"}' | open-browser open
  echo '{"workspaceId":"WORKSPACE_ID","pageId":"PAGE_ID"}' | open-browser observe
  echo '{"workspaceId":"WORKSPACE_ID","operationId":"finish-UNIQUE-ID","keepPageIds":[]}' | open-browser finishWorkspace

  open-browser --json <method>   # ${t("Print {result} or {error} to stdout and exit nonzero on failure.")}
  open-browser session           # ${t("Read one JSON request per line until stdin closes.")}
  open-browser --schema          # ${t("Show method names and parameter schemas.")}
  open-browser skill             # ${t("Show the skill guide for this package.")}

  echo '{"name":"${task}","agentName":"${t("Research assistant")}"}' | node cli.mjs createWorkspace
  node cli.mjs listWorkspaces
  echo '{"workspaceId":"WORKSPACE_ID","url":"https://example.org"}' | node cli.mjs openPage

${t("Errors include code, message and an optional nextAction. After a timeout, query getOperation with the original operationId.")}
${t("Local admin commands: {0}", 'admin.pair, admin.list, admin.grant, admin.revoke, admin.revokeClient, admin.clearHistory, admin.scheduler, admin.setPixelPermission')}
${t("Bind credentials in the local console. Use fillCredential and credentialRef for sign-in fields.")}
`;
}

async function readParams() {
  const chunks = [];
  let bytes = 0;
  if (process.stdin.isTTY) return {};
  for await (const chunk of process.stdin) {
    bytes += chunk.length;
    if (bytes > 1024 * 1024) throw new OpenBrowserError('REQUEST_TOO_LARGE', t("Standard input exceeds 1 MiB."));
    chunks.push(chunk);
  }
  const text = Buffer.concat(chunks).toString('utf8');
  if (!text.trim()) return {};
  try { return JSON.parse(text); }
  catch { throw new OpenBrowserError('INVALID_JSON', t("Standard input must contain a JSON object.")); }
}

async function sessionMain() {
  const api = new OpenBrowserClient({ fallbackName: 'CLI session' });
  const input = createInterface({ input: process.stdin, crlfDelay: Infinity });
  let tail = Promise.resolve();
  const send = frame => process.stdout.write(JSON.stringify(frame) + '\n');
  input.on('line', line => {
    tail = tail.then(async () => {
      let frame;
      try { frame = JSON.parse(line); } catch { send({ id: null, error: { code: 'INVALID_JSON', message: t("Each line must be a JSON request.") } }); return; }
      const id = frame?.id;
      if (!(typeof id === 'string' || Number.isSafeInteger(id)) || typeof frame?.method !== 'string' || !frame.method ||
          (frame.params !== undefined && (!frame.params || typeof frame.params !== 'object' || Array.isArray(frame.params)))) {
        send({ id: id ?? null, error: { code: 'INVALID_PARAMS', message: t("A session request needs an id, a method and a params object.") } });
        return;
      }
      try {
        const result = await api.call(frame.method, frame.params ?? {});
        send({ id, result: result ?? null });
      } catch (error) {
        send({ id, error: { code: error.code ?? 'CLI_ERROR', message: error.message,
          ...(error.nextAction ? { nextAction: error.nextAction } : {}) } });
      }
    });
  });
  await new Promise(resolve => input.once('close', resolve));
  await tail;
  api.close();
}

const jsonMode = process.argv[2] === '--json';
function writeResult(result) {
  process.stdout.write(JSON.stringify(jsonMode ? {result:result ?? null} : result) + '\n');
}

async function main() {
  const [method, ...extra] = process.argv.slice(jsonMode ? 3 : 2);
  if (jsonMode && !agentMethods.includes(method) && !method?.startsWith('admin.'))
    throw new OpenBrowserError('UNKNOWN_METHOD',t("--json requires an API method name."));
  if (method === 'session') {
    if (extra.length) throw new OpenBrowserError('INVALID_PARAMS', t("session takes no additional arguments."));
    await sessionMain();
    return;
  }
  if (method === '--schema') {
    const { tools } = await import('./api-contract.mjs');
    process.stdout.write(JSON.stringify(tools, null, 2) + '\n');
    return;
  }
  if (method === 'skill') {
    if (extra.length) throw new OpenBrowserError('INVALID_PARAMS', t("skill takes no additional arguments."));
    const { readSkillGuide } = await import('./skills/open-browser/scripts/guide.mjs');
    process.stdout.write(await readSkillGuide());
    return;
  }
  if (!method || method === '--help' || method === '-h') {
    process.stdout.write(usage());
    return;
  }
  if (extra.length) throw new OpenBrowserError('INVALID_PARAMS', t("Provide JSON parameters on standard input."));
  if (method.startsWith('admin.')) {
    if (process.env.OPEN_BROWSER_CLIENT_TOKEN_FILE) throw new OpenBrowserError('forbidden', t("Run this command from a local administrator session."));
    const params = await readParams();
    const {tokenFile, ...args} = params;
    const admin = (name, values) => localRequest(socketPath,adminTokenPath,'/v1/admin',name,values);
    if (method === 'admin.pair' && (typeof tokenFile !== 'string' || !tokenFile)) throw new OpenBrowserError('INVALID_PARAMS',t("Provide tokenFile as the path for the new token file."));
    const result = await admin(method.slice(6),args);
    if (method === 'admin.pair') {
      try { await writeFile(tokenFile,result.token + '\n',{flag:'wx',mode:0o600}); }
      catch (error) {
        try { await admin('revokeClient', {principalId:result.principalId}); }
        catch {
          throw new OpenBrowserError('PAIR_CLEANUP_FAILED', t("Could not write the token file. Check and revoke {0} with admin.revokeClient.", result.principalId));
        }
        throw error;
      }
      delete result.token;
    }
    writeResult(result);
    return;
  }
  if (!agentMethods.includes(method)) throw new OpenBrowserError('UNKNOWN_METHOD', t("Unknown method. Use --help to list commands."));
  const api = new OpenBrowserClient({ fallbackName: 'CLI' });
  const params = await readParams();
  const result = method === 'capabilities' ? await api.capabilities() : await api.call(method, params);
  writeResult(result);
}

main().catch(error => {
  (jsonMode ? process.stdout : process.stderr).write(JSON.stringify({ error: {
    code: error.code ?? 'CLI_ERROR', message: error.message,
    ...(error.nextAction ? { nextAction: error.nextAction } : {}),
  } }) + '\n');
  process.exitCode = 1;
});
