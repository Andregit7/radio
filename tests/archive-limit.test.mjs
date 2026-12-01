import test from 'node:test';
import assert from 'node:assert/strict';
import { LIMITS } from '../dist/js/schema.js';
import { inspectZip } from '../dist/js/zip.js';

// Isolated Node test process. These shims satisfy navigation and theme initialization.
Object.assign(globalThis, {
  matchMedia: () => Object.assign(new EventTarget(), { matches: false }),
  document: Object.assign(new EventTarget(), {
    documentElement: { dataset: {}, toggleAttribute() {} },
    querySelector: () => null,
    querySelectorAll: () => [],
  }),
  window: new EventTarget(),
});
const { importPackFile, restoreBackup } = await import('../dist/js/study-settings.js');
const { createStudioActions } = await import('../studio/studio-actions.js');

const archiveLimit = new RegExp(`\\b${LIMITS.archive / (1024 * 1024)} MiB\\b`);
const oversized = { name: 'large.study.zip', size: LIMITS.archive + 1 };

test('ZIP reader reports the effective archive size limit', () => {
  assert.throws(() => inspectZip(new ArrayBuffer(oversized.size)), archiveLimit);
});

test('Study ZIP import and restore report the limit and release their jobs', async () => {
  const job = {};
  const ended = [];
  const ctx = { state: {}, packJobs: { begin: () => job, end: owner => ended.push(owner) }, render: () => {} };
  await assert.rejects(() => importPackFile(ctx, oversized), archiveLimit);
  await assert.rejects(() => restoreBackup(ctx, oversized), archiveLimit);
  assert.deepEqual(ended, [job, job]);
});

test('Studio import reports the effective archive size limit', async () => {
  const actions = createStudioActions({});
  await assert.rejects(() => actions.importDraft(oversized), archiveLimit);
  await assert.rejects(() => actions.importDraft(oversized), archiveLimit);
});
