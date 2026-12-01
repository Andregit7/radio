import test from 'node:test';
import assert from 'node:assert/strict';
import { createSaveQueue, createUndoHistory } from '../studio/save-queue.js';

test('flushSaves reports a vanished project instead of spinning forever', async () => {
  const projects = new Map([['a', { id: 'a', files: new Map(), savedFiles: new Map() }]]);
  const queue = createSaveQueue({
    getProject: id => projects.get(id),
    writeDraft: async () => { throw new Error('write should not run'); },
    draftSummary: record => ({ id: record.id, updatedAt: record.updatedAt }),
    delayMs: 5000,
  });
  queue.touch('a');
  projects.delete('a');
  await assert.rejects(() => queue.flushSaves('a'), /nu mai este disponibil/i);
});

test('saveNow retries a conflicting draft only when force is explicit', async () => {
  const project = { id: 'a', files: new Map(), savedFiles: new Map(), legacy: false };
  const calls = [];
  let conflict = true;
  const queue = createSaveQueue({
    getProject: () => project,
    writeDraft: async (record, files, saved, options) => {
      calls.push(options);
      if (conflict) {
        const error = /** @type {Error & {code: string}} */ (new Error('Schița a fost modificată în altă fereastră.'));
        error.code = 'DRAFT_CONFLICT';
        throw error;
      }
      return 'new-token';
    },
    draftSummary: record => ({ id: record.id, updatedAt: record.updatedAt }),
    delayMs: 5000,
  });
  queue.touch('a');
  await assert.rejects(() => queue.saveNow('a'), error => /** @type {{code?: string}} */ (error).code === 'DRAFT_CONFLICT');
  assert.equal(queue.hasUnsaved('a'), true);
  conflict = false;
  await queue.saveNow('a', { force: true });
  assert.equal(queue.hasUnsaved('a'), false);
  assert.deepEqual(calls, [{ force: false }, { force: true }]);
});

function deferred() {
  /** @type {(value?: any) => void} */
  let resolve = () => {};
  /** @type {(reason?: any) => void} */
  let reject = () => {};
  const promise = new Promise((res, rej) => { resolve = res; reject = rej; });
  return { promise, resolve, reject };
}

test('createSaveQueue isolates per-draft generations, snapshots files synchronously, and coalesces concurrent writes', async () => {
  /** @type {Map<string, any>} */
  const projects = new Map([
    ['a', { id: 'a', storageToken: 'tok-a', files: new Map([['v', '1']]), savedFiles: new Map(), legacy: true }],
    ['b', { id: 'b', storageToken: 'tok-b', files: new Map([['v', 'clean']]), savedFiles: new Map(), legacy: false }],
  ]);
  /** @type {Array<{ id: string, v: any }>} */
  const writes = [];
  /** @type {Array<{ id: string, upToDate: boolean }>} */
  const summaries = [];
  /** @type {Array<ReturnType<typeof deferred>>} */
  const gates = [];

  const queue = createSaveQueue({
    getProject: id => projects.get(id),
    writeDraft: async (record, files) => {
      const gate = deferred();
      gates.push(gate);
      await gate.promise;
      writes.push({ id: record.id, v: files.get('v') });
      return `tok-${record.id}-${writes.length}`;
    },
    draftSummary: record => ({ id: record.id, updatedAt: record.updatedAt }),
    onSavedSummary: (entry, id, upToDate) => summaries.push({ id: entry.id || id, upToDate }),
    delayMs: 1000,
  });

  // Clean draft B does zero writes even when draft A is repeatedly dirtied.
  queue.touch('a');
  queue.touch('a');
  await queue.flushSaves('b');
  assert.equal(writes.length, 0);

  // Start flushing A; mutate project A's files WHILE write 1 is in flight.
  const flushing = queue.flushSaves('a');
  await new Promise(resolve => setTimeout(resolve, 0));
  assert.equal(gates.length, 1);

  projects.get('a').files.set('v', '2');
  queue.touch('a');
  projects.get('a').files.set('v', '3');
  queue.touch('a');

  // Completing write 1 persists '1' (not mutated '2'/'3'), marks upToDate=false,
  // and immediately coalesces dirty updates 3&4 into write 2 ('3').
  gates[0].resolve();
  await new Promise(resolve => setTimeout(resolve, 0));
  assert.equal(gates.length, 2);
  assert.equal(writes[0].v, '1');
  assert.deepEqual(summaries[0], { id: 'a', upToDate: false });

  gates[1].resolve();
  await flushing;

  assert.equal(writes.length, 2);
  assert.equal(writes[1].v, '3');
  assert.deepEqual(summaries[1], { id: 'a', upToDate: true });
  assert.equal(projects.get('a').legacy, false);
  assert.equal(projects.get('a').savedFiles.get('v'), '3');
});

test('createSaveQueue preserves dirty state on write failure, allows retry, and ignores deleted drafts', async () => {
  const project = { id: 'x', files: new Map([['v', 'draft']]), savedFiles: new Map(), legacy: false };
  let failNext = true;
  let writeCount = 0;
  let savedSummaries = 0;
  let pendingGate = null;

  const queue = createSaveQueue({
    getProject: id => (id === 'x' ? project : null),
    writeDraft: async () => {
      writeCount++;
      if (failNext) throw new Error('quota exceeded');
      if (pendingGate) await pendingGate.promise;
      return 'tok-x';
    },
    draftSummary: record => ({ id: record.id }),
    onSavedSummary: () => { savedSummaries++; },
    delayMs: 1000,
  });

  queue.touch('x');
  await assert.rejects(() => queue.flushSaves('x'), /quota exceeded/);
  assert.equal(writeCount, 1);
  assert.equal(savedSummaries, 0);
  // Failed write must NOT advance committed past dirty; retry commits on recovery.
  failNext = false;
  await queue.flushSaves('x');
  assert.equal(writeCount, 2);
  assert.equal(savedSummaries, 1);

  // Deleting while an async save is mid-flight drops onSavedSummary and future saves.
  pendingGate = deferred();
  queue.touch('x');
  const savingBeforeDelete = queue.saveNow('x');
  await new Promise(resolve => setTimeout(resolve, 0));
  queue.markDeleted('x');
  pendingGate.resolve();
  await savingBeforeDelete;
  assert.equal(savedSummaries, 1);

  await queue.flushSaves('x');
  assert.equal(writeCount, 3);
});

test('createUndoHistory groups same-key bursts, separates key switches, and deep-restores pack and files', () => {
  /** @type {boolean[]} */
  const availability = [];
  const undo = createUndoHistory(flag => availability.push(flag));
  const draft = {
    pack: { title: 'Initial', cases: [{ id: 'c1', notes: 'a' }] },
    files: new Map([['images/1.png', 'bytes-1']]),
  };

  assert.equal(undo.available, false);
  undo.snapshotFor('case:c1:title', draft);
  draft.pack.title = 'Typo 1';
  undo.snapshotFor('case:c1:title', draft);
  draft.pack.title = 'Typo 2';
  assert.equal(undo.available, true);
  assert.deepEqual(availability, [true]);

  // Restoring reverts to 'Initial' before the burst, not 'Typo 1'.
  assert.equal(undo.restore(draft), true);
  assert.equal(draft.pack.title, 'Initial');
  assert.equal(undo.available, false);
  assert.equal(undo.restore(draft), false);

  // remember() isolates structural changes such as deleting an image file.
  undo.remember(draft);
  draft.files.delete('images/1.png');
  draft.pack.cases[0].notes = 'edited';
  assert.equal(undo.restore(draft), true);
  assert.equal(draft.files.get('images/1.png'), 'bytes-1');
  assert.equal(draft.pack.cases[0].notes, 'a');
});

test('createSaveQueue tracks hasUnsaved accurately across touch, flush, and markClean', async () => {
  const project = { id: 'd1', files: new Map(), savedFiles: new Map(), legacy: false };
  let release = () => {};
  const queue = createSaveQueue({
    getProject: id => (id === 'd1' ? project : null),
    writeDraft: () => new Promise(resolve => { release = () => resolve('tok-1'); }),
    draftSummary: record => ({ id: record.id }),
    delayMs: 1000,
  });

  assert.equal(queue.hasUnsaved('d1'), false);
  queue.touch('d1');
  assert.equal(queue.hasUnsaved('d1'), true);

  const saving = queue.saveNow('d1');
  await new Promise(resolve => setTimeout(resolve, 0));
  assert.equal(queue.hasUnsaved('d1'), true);
  release();
  await saving;
  assert.equal(queue.hasUnsaved('d1'), false);

  queue.touch('d1');
  queue.markClean('d1', true);
  assert.equal(queue.hasUnsaved('d1'), false);

  const beforeDirty = queue.snapshotDirty('d1');
  queue.touch('d1');
  assert.equal(queue.hasUnsaved('d1'), true);
  queue.revertTouch('d1', beforeDirty);
  assert.equal(queue.hasUnsaved('d1'), false);
});

test('createUndoHistory capture and restoreCapture preserve prior undo snapshot on rollback', () => {
  const undo = createUndoHistory();
  const draft = { pack: { title: 'One' }, files: new Map() };
  undo.remember(draft);
  const captured = undo.capture();
  draft.pack.title = 'Two';
  undo.remember(draft);
  undo.restoreCapture(captured);
  assert.equal(undo.available, true);
  assert.equal(undo.restore(draft), true);
  assert.equal(draft.pack.title, 'One');
});
