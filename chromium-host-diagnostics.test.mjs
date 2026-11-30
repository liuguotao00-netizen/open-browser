import { t as msg } from './i18n.mjs';
import assert from 'node:assert/strict';
import test from 'node:test';
import { classifyExtensionFailure } from './chromium-host.mjs';

test('classifies an unserved request as extension unavailable', () => {
  assert.deepEqual(classifyExtensionFailure(), {
    code: 'host_unavailable',
    message: msg("The extension is disconnected from the local service. Start Open Browser and try again."),
  });
});

test('classifies a dispatched request as host timeout', () => {
  assert.deepEqual(classifyExtensionFailure({ dispatched: true }), {
    code: 'host_timeout',
    message: msg("The extension received the request but the local service timed out. Check the service and try again."),
  });
});
