import test from 'node:test';
import assert from 'node:assert/strict';
import { createPackJobController } from '../dist/js/pack-job.js';

function fakeDialogFactory() {
  const created = [];
  const createDialog = (title, message) => {
    const controller = new AbortController();
    const record = {
      title,
      message,
      finished: 0,
      locked: false,
      updates: [],
      controller,
      handle: {
        signal: controller.signal,
        cancel() { controller.abort(); },
        update(value, text) { record.updates.push({ value, text }); },
        lock() { record.locked = true; },
        finish() { record.finished++; },
      },
    };
    created.push(record);
    return record.handle;
  };
  return { created, createDialog };
}

function fakeInput({ throwOnClick = false } = {}) {
  const target = new EventTarget();
  return /** @type {HTMLInputElement} */ (/** @type {unknown} */ ({
    files: [],
    value: 'C:\\fakepath\\pack.zip',
    addEventListener: target.addEventListener.bind(target),
    dispatchEvent: target.dispatchEvent.bind(target),
    click() {
      if (throwOnClick) throw new Error('picker blocked');
    },
  }));
}

test('a refused pack job reports the block instead of disappearing', () => {
  const { created, createDialog } = fakeDialogFactory();
  const blocked = [];
  const jobs = createPackJobController({ createDialog, onBlocked: label => blocked.push(label) });
  const first = jobs.begin('Primul', 'Se deschide.');
  assert.ok(first);
  assert.equal(jobs.begin('Al doilea', 'Se deschide.'), null);
  assert.deepEqual(blocked, ['Al doilea']);
  jobs.end(first);
  const second = jobs.begin('Al treilea', 'Se deschide.');
  assert.ok(second);
  assert.equal(created.length, 2);
});

test('createPackJobController enforces single ownership and releases on end or abort', () => {
  const { created, createDialog } = fakeDialogFactory();
  const jobs = createPackJobController({ createDialog });

  const first = jobs.begin('Import', 'Pornește');
  assert.ok(first);
  assert.equal(jobs.current, first);
  assert.equal(jobs.isCurrent(first), true);

  // Second caller cannot steal ownership while first job is active.
  assert.equal(jobs.begin('Restore', 'Alt job'), null);

  // Non-owner handle cannot finish the active job.
  const impostor = createDialog('Impostor', 'x');
  jobs.end(impostor);
  assert.equal(jobs.current, first);
  assert.equal(created[0].finished, 0);

  // Aborting releases ownership and finishes once, even if end() runs afterward.
  first.cancel();
  assert.equal(jobs.current, null);
  assert.equal(jobs.isCurrent(first), false);
  assert.equal(created[0].finished, 1);
  jobs.end(first);
  assert.equal(created[0].finished, 1);
});

test('pick cleans up if opening the file chooser throws, and rejects concurrent picks', () => {
  const { created, createDialog } = fakeDialogFactory();
  const jobs = createPackJobController({ createDialog });

  const failingInput = fakeInput({ throwOnClick: true });
  assert.throws(() => jobs.pick(failingInput), /picker blocked/);
  assert.equal(jobs.current, null);
  assert.equal(created[0].finished, 1);

  const okInput = fakeInput();
  const job = jobs.pick(okInput);
  assert.ok(job);
  assert.equal(jobs.pick(fakeInput()), null);
  jobs.end(job);
  assert.equal(jobs.current, null);
});

test('attachInput handles cancel, empty selection, consumption, and stale change after abort', async () => {
  const { created, createDialog } = fakeDialogFactory();
  const jobs = createPackJobController({ createDialog });
  const input = fakeInput();
  /** @type {Array<{ name: string, owner: any }>} */
  const consumed = [];
  const wrap = fn => async event => fn(event);

  jobs.attachInput(input, async (file, owner) => {
    consumed.push({ name: file.name, owner });
    jobs.end(owner);
  }, wrap);

  // 1. Cancel event closes the job.
  const cancelled = jobs.pick(input);
  assert.ok(cancelled);
  input.dispatchEvent(new Event('cancel'));
  assert.equal(jobs.current, null);
  assert.equal(created[0].finished, 1);

  // 2. Empty file list finishes cleanly without consuming.
  const emptyPick = jobs.pick(input);
  assert.ok(emptyPick);
  /** @type {any} */ (input).files = [];
  await input.dispatchEvent(new Event('change'));
  await new Promise(resolve => setTimeout(resolve, 0));
  assert.equal(consumed.length, 0);
  assert.equal(jobs.current, null);
  assert.equal(created[1].finished, 1);

  // 3. Stale change after job abort (and even while a new job owns modal) is ignored.
  const abortedPick = jobs.pick(input);
  assert.ok(abortedPick);
  abortedPick.cancel();
  const replacement = jobs.begin('Export', 'Activ');
  /** @type {any} */ (input).files = [{ name: 'stale.zip' }];
  input.dispatchEvent(new Event('change'));
  await new Promise(resolve => setTimeout(resolve, 0));
  assert.equal(consumed.length, 0);
  assert.equal(jobs.current, replacement);
  jobs.end(replacement);

  // 4. Normal file pick clears input.value and delivers file + owner to consume.
  const normalPick = jobs.pick(input);
  assert.ok(normalPick);
  input.value = 'C:\\fakepath\\good.zip';
  /** @type {any} */ (input).files = [{ name: 'good.zip' }];
  input.dispatchEvent(new Event('change'));
  await new Promise(resolve => setTimeout(resolve, 0));
  assert.deepEqual(consumed, [{ name: 'good.zip', owner: normalPick }]);
  assert.equal(input.value, '');
  assert.equal(jobs.current, null);
});
