import { createHash } from 'node:crypto';
import path from 'node:path';
import { buildProfile, profileStateDirectory } from './build-profile.mjs';

export const profileId = process.env.OPEN_BROWSER_PROFILE || 'default';

export function pathsForProfile(id) {
  const stateDir = profileStateDirectory(id);
  const instance = createHash('sha256').update(stateDir).digest('hex').slice(0, 16);
  const socketFile = path.join(stateDir, 'open-browser.sock');
  const socketPath = process.platform === 'win32'
    ? '\\\\.\\pipe\\open-browser-' + instance
    : Buffer.byteLength(socketFile) < 100 ? socketFile : path.join('/tmp', 'open-browser-' + process.getuid() + '-' + instance + '.sock');
  return {stateDir, socketPath, tokenPath:path.join(stateDir, 'open-browser.token'), pidPath:path.join(stateDir, 'open-browser.pid')};
}

export { buildProfile };
export const {stateDir, socketPath, tokenPath, pidPath} = pathsForProfile(profileId);
export const adminTokenPath = path.join(stateDir, 'open-browser-admin.token');
