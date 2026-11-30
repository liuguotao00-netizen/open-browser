import { t } from "../i18n.mjs";
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { access, mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { signingIdentity } from './sign.mjs';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const defaultApp = path.join(root, 'dist', 'open-browser.app');

function usage() {
  console.log(t("Usage: node desktop/notarize-macos.mjs [app-path] [--zip zip-path] [--dmg dmg-path]\n\nSubmit the macOS app for notarization, staple its ticket and create the release ZIP and optional DMG. Set OPEN_BROWSER_NOTARY_PROFILE, use an App Store Connect API key, or use an Apple ID and app-specific password. Credentials are read from the environment or local keychain.\n"));
}

function parseArgs(argv) {
  let app = process.env.OPEN_BROWSER_APP_PATH || defaultApp;
  let zip = process.env.OPEN_BROWSER_NOTARY_ZIP;
  let dmg = process.env.OPEN_BROWSER_NOTARY_DMG;
  for (let index = 0; index < argv.length; index += 1) {
    const value = argv[index];
    if (value === '--help' || value === '-h') return { help: true };
    if (value === '--zip') {
      zip = argv[++index];
      if (!zip) throw new Error(t("--zip requires a file path."));
      continue;
    }
    if (value === '--dmg') {
      dmg = argv[++index];
      if (!dmg) throw new Error(t("--dmg requires a file path."));
      continue;
    }
    if (value.startsWith('--')) throw new Error(t("Unknown argument: ") + value);
    if (app !== defaultApp && app !== process.env.OPEN_BROWSER_APP_PATH)
      throw new Error(t("Specify a single application path."));
    app = value;
  }
  const appArch = app.endsWith('-x64.app') ? 'x64' : app.endsWith('-arm64.app') ? 'arm64' : process.arch;
  if (!zip) zip = path.join(path.dirname(app), `open-browser-macos-${appArch}.zip`);
  return {
    app: path.resolve(app),
    zip: path.resolve(zip),
    dmg: dmg ? path.resolve(dmg) : undefined,
    help: false,
  };
}

function run(command, args, options = {}) {
  return execFileSync(command, args, { stdio: 'inherit', ...options });
}

function commandPath(name, fallback) {
  try {
    return execFileSync('/usr/bin/xcrun', ['--find', name], { encoding: 'utf8' }).trim();
  } catch {
    return fallback;
  }
}

async function requirePath(target, label) {
  try {
    await access(target);
  } catch {
    throw new Error(t("{0} does not exist: {1}", label, target));
  }
}

function notaryCredentials() {
  const profile = process.env.OPEN_BROWSER_NOTARY_PROFILE;
  const key = process.env.OPEN_BROWSER_NOTARY_KEY || process.env.APPLE_API_KEY_PATH;
  const keyId = process.env.OPEN_BROWSER_NOTARY_KEY_ID || process.env.APPLE_API_KEY;
  const issuer = process.env.OPEN_BROWSER_NOTARY_ISSUER || process.env.APPLE_API_ISSUER;
  const appleId = process.env.OPEN_BROWSER_NOTARY_APPLE_ID || process.env.APPLE_ID;
  const teamId = process.env.OPEN_BROWSER_NOTARY_TEAM_ID || process.env.APPLE_TEAM_ID;
  const password = process.env.OPEN_BROWSER_NOTARY_PASSWORD || process.env.APPLE_PASSWORD;

  const apiKeyFields = [key, keyId, issuer].filter(Boolean).length;
  const hasApiKey = Boolean(key || keyId || issuer);
  const hasAppleId = Boolean(appleId || password);
  if (profile && (hasApiKey || hasAppleId || teamId))
    throw new Error(t("Use OPEN_BROWSER_NOTARY_PROFILE on its own."));
  if (hasApiKey && hasAppleId)
    throw new Error(t("Choose either API key or Apple ID notarization credentials."));
  if (profile) return ['--keychain-profile', profile];
  if (hasApiKey) {
    if (!key || !keyId) throw new Error(t("API key mode requires OPEN_BROWSER_NOTARY_KEY and OPEN_BROWSER_NOTARY_KEY_ID."));
    if (!issuer && apiKeyFields === 3) throw new Error(t("A team API key requires OPEN_BROWSER_NOTARY_ISSUER."));
    const args = ['--key', key, '--key-id', keyId];
    if (issuer) args.push('--issuer', issuer);
    return args;
  }
  if (!appleId && !teamId && !password) {
    throw new Error(t("Set OPEN_BROWSER_NOTARY_PROFILE, provide an API key, ") +
      t("or set OPEN_BROWSER_NOTARY_APPLE_ID, OPEN_BROWSER_NOTARY_TEAM_ID and an app-specific password."));
  }
  if (!appleId || !teamId) throw new Error(t("Apple ID mode requires OPEN_BROWSER_NOTARY_APPLE_ID and OPEN_BROWSER_NOTARY_TEAM_ID."));
  let resolvedPassword = password;
  if (!resolvedPassword) {
    const service = process.env.OPEN_BROWSER_NOTARY_PASSWORD_SERVICE || 'open-browser-notary';
    try {
      resolvedPassword = execFileSync('/usr/bin/security', [
        'find-generic-password', '-a', appleId, '-s', service, '-w'
      ], { encoding: 'utf8' }).trim();
    } catch {
      throw new Error(t("Store an app-specific password in keychain service {0} or set OPEN_BROWSER_NOTARY_PASSWORD.", service));
    }
  }
  if (!resolvedPassword) throw new Error(t("The app-specific password is empty."));
  return ['--apple-id', appleId, '--team-id', teamId, '--password', resolvedPassword];
}

async function sha256(file) {
  return createHash('sha256').update(await readFile(file)).digest('hex');
}

async function main() {
  const parsed = parseArgs(process.argv.slice(2));
  if (parsed.help) {
    usage();
    return;
  }
  if (process.platform !== 'darwin') throw new Error(t("Run macOS notarization on a Mac."));
  await requirePath(parsed.app, t("Application"));
  if (!parsed.app.endsWith('.app')) throw new Error(t("Select an .app bundle for notarization."));
  await requirePath('/usr/bin/codesign', 'codesign');
  await requirePath('/usr/bin/xcrun', 'xcrun');

  const notarytool = commandPath('notarytool', '/usr/bin/xcrun');
  const stapler = commandPath('stapler', '/usr/bin/xcrun');
  const spctl = commandPath('spctl', '/usr/sbin/spctl');
  run('/usr/bin/codesign', ['--verify', '--strict', '--deep', '--verbose=2', parsed.app]);

  run('/usr/bin/ditto', ['-c', '-k', '--keepParent', '--sequesterRsrc', parsed.app, parsed.zip]);
  const credentials = notaryCredentials();
  function submitAndStaple(archive, target) {
    const prefix = notarytool === '/usr/bin/xcrun' ? ['notarytool'] : [];
    const args = [...prefix, 'submit', archive, '--wait', '--output-format', 'json', ...credentials];
    if (process.env.OPEN_BROWSER_NOTARY_S3_ACCELERATION === '0') args.push('--no-s3-acceleration');
    let result;
    try {
      result = JSON.parse(execFileSync(notarytool, args, { encoding: 'utf8', stdio:['ignore','pipe','pipe'] }));
    } catch {
      throw new Error(t("Apple notarization submission failed: ") + path.basename(archive));
    }
    console.log(path.basename(archive), result.id, result.status);
    if (result.status !== 'Accepted') throw new Error(t("Apple declined the notarization submission."));
    const staplePrefix = stapler === '/usr/bin/xcrun' ? ['stapler'] : [];
    run(stapler, [...staplePrefix, 'staple', target]);
    run(stapler, [...staplePrefix, 'validate', target]);
  }
  submitAndStaple(parsed.zip, parsed.app);
  run(spctl, ['--assess', '--type', 'execute', '--verbose=4', parsed.app]);

  // The first archive is the notarization input. Recreate it after stapling so
  // the GitHub download contains the ticket and passes offline Gatekeeper checks.
  run('/usr/bin/ditto', ['-c', '-k', '--keepParent', '--sequesterRsrc', parsed.app, parsed.zip]);
  const digest = await sha256(parsed.zip);
  await writeFile(parsed.zip + '.sha256', `${digest}  ${path.basename(parsed.zip)}\n`);
  if (parsed.dmg) {
    const staging = await mkdtemp(path.join(root, 'dist', '.open-browser-notary-dmg-'));
    const volume = path.join(staging, `open-browser ${path.basename(parsed.app, '.app')}`);
    try {
      await mkdir(volume, { recursive: true });
      run('/usr/bin/ditto', [parsed.app, path.join(volume, path.basename(parsed.app))]);
      run('/bin/ln', ['-s', '/Applications', path.join(volume, 'Applications')]);
      run('/usr/bin/hdiutil', [
        'create', '-volname', `open-browser ${path.basename(parsed.app, '.app')}`,
        '-srcfolder', volume, '-ov', '-format', 'UDZO', parsed.dmg,
      ]);
      run('/usr/bin/codesign', ['--sign', signingIdentity(), '--timestamp', parsed.dmg]);
      submitAndStaple(parsed.dmg, parsed.dmg);
      run(spctl, ['--assess', '--type', 'open', '--context', 'context:primary-signature', '--verbose=4', parsed.dmg]);
      const dmgDigest = await sha256(parsed.dmg);
      await writeFile(parsed.dmg + '.sha256', `${dmgDigest}  ${path.basename(parsed.dmg)}\n`);
      console.log(`${parsed.dmg}\nSHA-256 ${dmgDigest}`);
    } finally {
      await rm(staging, { recursive: true, force: true });
    }
  }
  console.log(`${parsed.zip}\nSHA-256 ${digest}`);
}

main().catch(error => {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
