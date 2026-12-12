import { test } from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { openBrowser } from '../launcher/browser.mjs';

test('browser opening uses the configured loopback port and reports launch failures', async () => {
  let command;
  const opening = openBrowser(5299, (...args) => {
    command = args;
    const child = new EventEmitter();
    queueMicrotask(() => child.emit('close', 0));
    return child;
  });
  await opening;
  assert.equal(command[0], 'powershell.exe');
  assert.equal(command[1].at(-1), "Start-Process -FilePath 'http://127.0.0.1:5299'");
  assert.equal(command[2].windowsHide, true);
  assert.equal(command[2].shell, false);
  await assert.rejects(
    openBrowser(5174, () => {
      const child = new EventEmitter();
      queueMicrotask(() => child.emit('close', 1));
      return child;
    }),
    /5174/,
  );
  assert.throws(() => openBrowser('5174; bad'), /ポート/);
});
