import test from 'node:test';
import assert from 'node:assert/strict';
import {coursePackId, restoredPackId} from '../dist/js/schema.js';
import {planRestore, remapLearning, mergeCollections, emptyLearning, referencedPackIds,
  validateLearning, copyLearningForPacks} from '../dist/js/storage.js';

const packId = 'personal';
const entry = (id, revision = '1', pack = packId) => ({
  id, packId: pack, revision,
  prepared: { pack: { id: pack, revision }, bank: null, blobs: [], total: 0 },
});
const record = (lastAt, overrides = {}) => ({
  attempts: 1, correct: 1, streak: 1, lapses: 0, intervalDays: 1, dueAt: 0,
  lastAt, lastCorrect: true, signature: `sig-${lastAt}`, ...overrides,
});
const keySet = learning => ({
  progress: Object.keys(learning.progress).sort(),
  selfAssessments: Object.keys(learning.selfAssessments).sort(),
  bookmarks: [...learning.bookmarks].sort(),
  visited: [...learning.visited].sort(),
});

// The handover's first readback: no packs installed, one bookmark for the same
// personal identity, incoming history for a different identity with no material.
test('a personal pack installs when only its history exists locally', () => {
  const local = emptyLearning();
  local.bookmarks.push(`${packId}|old`);
  const incoming = {
    progress: {}, selfAssessments: {},
    bookmarks: [`${packId}|new`, 'removed|remember-me'],
    visited: [`${packId}|new`],
  };
  const embedded = new Set([packId]);
  const historyOnly = [...referencedPackIds(incoming)].filter(id => !embedded.has(id));
  const plan = planRestore([entry(packId)], {
    installed: [], retained: [...referencedPackIds(local)], historyOnly,
  });

  assert.deepEqual(plan.dispositions.map(row => [row.entry.id, row.action, row.targetId ?? null]),
    [[packId, 'install', packId]], 'the personal pack must install, not skip');
  assert.deepEqual([...plan.installedIds].sort(), [packId]);

  const merged = mergeCollections(local, remapLearning(incoming, plan.aliases));
  assert.deepEqual(keySet(merged), {
    progress: [],
    selfAssessments: [],
    bookmarks: [`${packId}|new`, `${packId}|old`, 'removed|remember-me'].sort(),
    visited: [`${packId}|new`],
  }, `unexpected keys: ${JSON.stringify(keySet(merged))}`);
});

test('an installed personal copy preserves all local learning', () => {
  const local = emptyLearning();
  local.progress[`${packId}|q1|catalogue`] = record(50, { attempts: 7, signature: 'local' });
  local.bookmarks.push(`${packId}|kept`);
  const incoming = {
    ...emptyLearning(),
    progress: { [`${packId}|q1|catalogue`]: record(99, { attempts: 1 }) },
    bookmarks: [`${packId}|incoming`],
  };
  const plan = planRestore([entry(packId)], { installed: [packId] });
  assert.equal(plan.dispositions[0].action, 'skip');
  assert.deepEqual(mergeCollections(local, remapLearning(incoming, plan.aliases)), local);
});

test('history-only restored identities reserve their slot against an official snapshot', () => {
  // A bookmark at ~restored:X must keep its key even when the ZIP also ships
  // ~course:X; the official material takes the next free slot instead.
  const incoming = {
    progress: {}, selfAssessments: {},
    bookmarks: [`${restoredPackId(packId)}|keep-me`],
    visited: [],
  };
  const embedded = new Set([coursePackId(packId)]);
  const historyOnly = [...referencedPackIds(incoming)].filter(id => !embedded.has(id));
  const plan = planRestore([entry(coursePackId(packId))], { historyOnly });

  assert.equal(plan.aliases.get(coursePackId(packId)), restoredPackId(packId, 2),
    'the official snapshot must not take a slot history already uses');
  const merged = mergeCollections(emptyLearning(), remapLearning(incoming, plan.aliases));
  assert.deepEqual(merged.bookmarks, [`${restoredPackId(packId)}|keep-me`]);
  assert.deepEqual(keySet(merged).bookmarks, [`${restoredPackId(packId)}|keep-me`]);
});

test('all four collections merge by key with newer-wins and local-wins-on-tie', () => {
  const local = {
    progress: {
      [`${packId}|newer-local|catalogue`]: record(90, { signature: 'local-90' }),
      [`${packId}|tie|catalogue`]: record(70, { signature: 'local-tie' }),
      [`${packId}|only-local|catalogue`]: record(10),
    },
    selfAssessments: {
      [`${packId}|q2|interpretation`]: record(80, { signature: 'self-local', selfAssessed: true, total: 1, identified: 1, scores: [{ id: 'n1', score: 10 }] }),
    },
    bookmarks: [`${packId}|a`],
    visited: [`${packId}|b`],
  };
  const incoming = {
    progress: {
      [`${packId}|newer-local|catalogue`]: record(40, { signature: 'incoming-40' }),
      [`${packId}|tie|catalogue`]: record(70, { signature: 'incoming-tie' }),
      [`${packId}|only-incoming|catalogue`]: record(60),
    },
    selfAssessments: {
      [`${packId}|q3|interpretation`]: record(95, { signature: 'self-incoming', selfAssessed: true, total: 1, identified: 1, scores: [{ id: 'n2', score: 10 }] }),
    },
    bookmarks: [`${packId}|c`],
    visited: [`${packId}|d`],
  };
  const merged = mergeCollections(local, incoming);

  assert.equal(merged.progress[`${packId}|newer-local|catalogue`].signature, 'local-90');
  assert.equal(merged.progress[`${packId}|tie|catalogue`].signature, 'local-tie',
    'a timestamp tie keeps the local record');
  assert.ok(merged.progress[`${packId}|only-local|catalogue`]);
  assert.ok(merged.progress[`${packId}|only-incoming|catalogue`]);
  assert.equal(merged.selfAssessments[`${packId}|q2|interpretation`].signature, 'self-local');
  assert.equal(merged.selfAssessments[`${packId}|q3|interpretation`].signature, 'self-incoming');
  assert.deepEqual(merged.bookmarks.sort(), [`${packId}|a`, `${packId}|c`].sort());
  assert.deepEqual(merged.visited.sort(), [`${packId}|b`, `${packId}|d`].sort());
});

test('official and restored copies allocate the same slots in either archive order', () => {
  const expected = [restoredPackId(packId), restoredPackId(packId, 2)];
  for (const order of [[coursePackId(packId), restoredPackId(packId)], [restoredPackId(packId), coursePackId(packId)]]) {
    const { dispositions } = planRestore(order.map(id => entry(id)));
    const bySource = new Map(dispositions.map(row => [row.entry.id, row.targetId]));
    assert.deepEqual([bySource.get(coursePackId(packId)), bySource.get(restoredPackId(packId))], expected,
      `order ${order.join(' -> ')}`);
  }
});

test('a restored copy occupies its requested slot, or the next free numbered slot', () => {
  const requested = restoredPackId(packId, 4);
  assert.equal(planRestore([entry(requested)]).dispositions[0].targetId, requested);
  assert.equal(planRestore([entry(requested)], { installed: [requested] }).dispositions[0].targetId, restoredPackId(packId, 5));
  // Official material is allocated before restored copies.
  const both = planRestore([entry(requested), entry(coursePackId(packId))]);
  const bySource = new Map(both.dispositions.map(row => [row.entry.id, row.targetId]));
  assert.equal(bySource.get(coursePackId(packId)), restoredPackId(packId));
  assert.equal(bySource.get(requested), requested);
});

test('slot exhaustion is raised before anything is returned to the caller', () => {
  const first = restoredPackId(packId);
  assert.throws(() => planRestore([entry(coursePackId(packId))], { installed: [first], maxSlot: 1 }),
    /Nu mai există un loc liber/);
  // The same limit still allows a personal install, which takes no slot.
  assert.equal(planRestore([entry(packId)], { installed: [], maxSlot: 1 }).dispositions[0].targetId, packId);
});

test('every collection keeps a full key/value map through a restore plan', () => {
  const incoming = {
    progress: { [`${coursePackId(packId)}|q1|catalogue`]: record(10), [`${restoredPackId(packId, 3)}|q2|mcq`]: record(20) },
    selfAssessments: { [`${coursePackId(packId)}|q3|interpretation`]: record(30, { selfAssessed: true, total: 1, identified: 0, scores: [{ id: 'n1', score: 3 }] }) },
    bookmarks: [`${coursePackId(packId)}|c1`, 'other|case'],
    visited: [`${restoredPackId(packId, 3)}|c2`],
  };
  const entries = [entry(coursePackId(packId)), entry(restoredPackId(packId, 3))];
  const embedded = new Set(entries.map(row => row.id));
  const historyOnly = [...referencedPackIds(incoming)].filter(id => !embedded.has(id));
  const plan = planRestore(entries, { historyOnly });
  const merged = mergeCollections(emptyLearning(), remapLearning(incoming, plan.aliases));

  assert.deepEqual(keySet(merged), {
    progress: [`${restoredPackId(packId)}|q1|catalogue`, `${restoredPackId(packId, 3)}|q2|mcq`].sort(),
    selfAssessments: [`${restoredPackId(packId)}|q3|interpretation`],
    bookmarks: [`${restoredPackId(packId)}|c1`, 'other|case'].sort(),
    visited: [`${restoredPackId(packId, 3)}|c2`],
  }, JSON.stringify(keySet(merged)));

  // The merged object must still satisfy the backup validator, so re-exporting a
  // restored library produces a restorable archive.
  const valid = validateLearning({ format: 'radiology-learning-backup', version: 2, createdAt: 1, packs: [], ...merged });
  assert.deepEqual(keySet(valid), keySet(merged));
});

test('copyLearningForPacks keeps the source keys as well as the copies', () => {
  const learning = {
    progress: { [`${coursePackId(packId)}|q1|catalogue`]: record(10) },
    selfAssessments: {}, bookmarks: [`${coursePackId(packId)}|c1`], visited: [],
  };
  const copied = copyLearningForPacks(learning, new Map([[coursePackId(packId), packId]]));
  assert.ok(copied.progress[`${packId}|q1|catalogue`]);
  assert.ok(copied.progress[`${coursePackId(packId)}|q1|catalogue`]);
  assert.deepEqual(copied.bookmarks.sort(), [`${packId}|c1`, `${coursePackId(packId)}|c1`].sort());
});
