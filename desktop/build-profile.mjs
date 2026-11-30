#!/usr/bin/env node
import { systemMessage as t } from '../system-i18n.mjs';
const [profile, ...args] = process.argv.slice(2);
if (!['dev', 'stable'].includes(profile)) throw new Error(t('usage: build-profile.mjs <dev|stable> [build arguments]'));
process.env.OPEN_BROWSER_BUILD_PROFILE = profile;
process.argv = [process.argv[0], process.argv[1], ...args];
await import('./build.mjs');
