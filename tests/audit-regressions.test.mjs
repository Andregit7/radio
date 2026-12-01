import test from 'node:test';
import assert from 'node:assert/strict';
import { LIMITS, coursePackId, restoredPackId, validatePack } from '../dist/js/schema.js';
import {
  planRestore, removePack, restoreLearningFile, validateLearning,
} from '../dist/js/storage.js';
import { matchingProgress, questionSignature } from '../dist/js/core.js';
import { recordSelfAssessment } from '../dist/js/exercises.js';
import { activeSelectionAfterInstall, reconcileSession, sameSessionContent, sessionProblem } from '../dist/js/study-state.js';

const pack = () => ({
  format: 'radiology-study-pack', version: 1, id: 'test.pack', revision: '1', title: 'Test',
  curriculum: { id: 'course', title: 'Course', chapters: [{ id: 'respiratory', label: 'Respirator' }] },
  diagnoses: [{ id: 'diagnosis', label: 'Diagnostic', chapterIds: ['respiratory'], aliases: [] }],
  cases: [{
    id: 'p001', title: 'Cazul 01', chapterId: 'respiratory', diagnosisIds: ['diagnosis'],
    images: [{ id: 'primary', path: 'images/test.png', width: 8, height: 8 }],
    sections: [{ id: 'findings', label: 'Semiologie', items: [{ id: 'finding-1', text: 'Text din notițe' }] }],
    annotations: [],
  }],
});

const v2pack = () => ({
  format: 'radiology-study-pack', version: 2, id: 'test.v2', revision: '2', title: 'Test v2',
  curriculum: {
    id: 'course', title: 'Course',
    chapters: [{ id: 'respiratory', label: 'Respirator' }],
    chapterBanks: [{
      chapterId: 'respiratory',
      sections: {
        examination: { options: [{ id: 'rx', label: 'Rx torace' }, { id: 'ct', label: 'CT' }] },
        projection: { options: [{ id: 'pa', label: 'PA' }, { id: 'ap', label: 'AP' }] },
        differentials: { options: [{ id: 'diff', label: 'Diferențial' }] },
        investigations: { options: [{ id: 'explore', label: 'CT' }] },
        findings: {
          types: [{
            id: 'opacity', label: 'Opacitate',
            fields: [
              { id: 'topography', label: 'Topografie', kind: 'single', options: [{ id: 'left', label: 'Stânga' }, { id: 'right', label: 'Dreapta' }] },
              { id: 'size', label: 'Mărime', kind: 'measurementMm' },
            ],
          }],
        },
      },
    }],
  },
  diagnoses: [{ id: 'd1', label: 'Pneumonie', chapterIds: ['respiratory'], aliases: [] }],
  cases: [{
    id: 'p1', title: 'Caz 1', chapterId: 'respiratory', diagnosisIds: ['d1'],
    images: [{ id: 'primary', role: 'primary', path: 'images/p1.png', width: 8, height: 8 }],
    sections: [{ id: 'findings', label: 'Semiologie', items: [{ id: 'f1', text: 'Opacitate' }] }],
    annotations: [{ id: 'a1', imageId: 'primary', itemId: 'f1', shape: 'polyline', points: [[.1, .1], [.2, .2]], style: { color: '#ff0000' } }],
    structured: {
      status: 'source-derived',
      choices: { examination: ['rx'], projection: ['pa'], differentials: ['diff'], investigations: [] },
      observations: [{ itemId: 'f1', typeId: 'opacity', values: { topography: ['left'], size: 12.3 }, note: 'Notă' }],
    },
  }],
});

const entry = (id, revision = '1', packId = 'personal') => ({
  id, packId, revision,
  prepared: { pack: { id: packId, revision }, bank: null, blobs: [], total: 0 },
});

const record = (lastAt, overrides = {}) => ({
  attempts: 1, correct: 1, streak: 1, lapses: 0, intervalDays: 1, dueAt: 0,
  lastAt, lastCorrect: true, signature: `sig-${lastAt}`, ...overrides,
});

test('restore allocates a separate slot for an official snapshot with a matching label', () => {
  const occupied = restoredPackId('p');
  const plan = planRestore([entry(coursePackId('p'), '1', 'p')], { installed: [occupied] });
  assert.equal(plan.dispositions[0].action, 'install');
  assert.equal(plan.aliases.get(coursePackId('p')), restoredPackId('p', 2));
});

test('measurements that would round to zero are rejected at import', () => {
  const bad = v2pack();
  bad.cases[0].structured.observations[0].values.size = 0.04;
  assert.throws(() => validatePack(bad), /Măsurarea/);
});

test('interpretation progress written before noteDigest is still matched', () => {
  const question = {
    kind: 'interpretation', sectionId: 'interpretation', prompt: 'Interpretează radiografia.',
    itemIds: ['note-a', 'note-b'], noteDigest: 'abcd1234:12',
  };
  const legacy = { signature: JSON.stringify(['interpretation', question.sectionId, question.prompt, [...question.itemIds].sort()]) };
  assert.equal(matchingProgress(legacy, question), legacy);
});

test('a large interpretation signature stays within the backup limit', () => {
  const itemIds = Array.from({ length: 600 }, (_, index) => `note-${index}-${'x'.repeat(100)}`);
  const question = {
    kind: 'interpretation', sectionId: 'interpretation', prompt: 'Interpretează radiografia.',
    itemIds, noteDigest: 'abcd1234:600',
  };
  const signature = questionSignature(question);
  assert.ok(signature.length < 1000, `signature is ${signature.length} characters`);
  const assessment = record(1, {
    signature, selfAssessed: true, total: 1, identified: 1,
    scores: [{ id: itemIds[0], score: 10 }],
  });
  const backup = {
    format: 'radiology-learning-backup', version: 1, createdAt: 1, packs: [],
    selfAssessments: { 'pack|interpretation:p1|interpretation': assessment },
  };
  assert.equal(validateLearning(backup).selfAssessments['pack|interpretation:p1|interpretation'].signature, signature);
});

test('an empty self-assessment is refused instead of producing an invalid record', () => {
  assert.throws(() => recordSelfAssessment(null, []), /cel puțin un punct/i);
});

test('an empty scope list falls back to the documented all-material scope', () => {
  const raw = pack();
  raw.curriculum.scopes = [];
  assert.equal(validatePack(raw).pack.curriculum.scopes.length, 1);
});

test('annotation point lists are bounded', () => {
  const raw = v2pack();
  raw.cases[0].annotations[0].points = Array.from({ length: 10001 }, (_, index) => [.1, .1 + index * 1e-6]);
  assert.throws(() => validatePack(raw), /prea multe|puncte/i);
});

test('removePack rejects a null record with a domain error', async () => {
  await assert.rejects(() => removePack(null), /Material invalid/);
});

test('a case diagnosis must belong to the case chapter', () => {
  const raw = pack();
  raw.curriculum.chapters.push({ id: 'other', label: 'Altul' });
  raw.diagnoses[0].chapterIds = ['other'];
  assert.throws(() => validatePack(raw), /aparține capitolului/);
});

test('a hosted first install does not steal the active personal pack', () => {
  assert.equal(activeSelectionAfterInstall(null, 'personal', '~course:course'), null);
  assert.equal(activeSelectionAfterInstall(null, null, '~course:course'), '~course:course');
  assert.equal(activeSelectionAfterInstall({ token: 't' }, 'personal', '~course:course'), null);
});

test('the archive limit covers a pack that the input contract allows', () => {
  assert.ok(LIMITS.archive >= LIMITS.total + 4 * 1024 * 1024,
    `archive ${LIMITS.archive} cannot hold allowed total ${LIMITS.total} plus ZIP overhead`);
});

test('a 4 MiB learning backup is not rejected by the size gate', async () => {
  const valid = JSON.stringify({
    format: 'radiology-learning-backup', version: 1, createdAt: 1, packs: [],
    progress: {}, bookmarks: [], visited: [],
  });
  await assert.rejects(
    () => restoreLearningFile({ size: 4 * 1024 * 1024, arrayBuffer: async () => new TextEncoder().encode(valid).buffer }),
    /stocare locală/i);
});

test('a malformed stored session is rejected before boot', () => {
  assert.equal(sessionProblem(null), 'missing');
  assert.equal(sessionProblem({ version: 2, packId: 'p', revision: '1', mode: 'review' }), 'questions');
  const valid = {
    version: 2, packId: 'p', revision: '1', mode: 'review', finished: false, index: 0,
    questions: [{ id: 'diagnosis:a', caseId: 'a', kind: 'catalogue' }], answers: [],
  };
  assert.equal(sessionProblem(valid), null);
});

test('session reconciliation is idempotent when only the reference array identity changes', () => {
  const session = {
    version: 2, packId: 'p', revision: '1', mode: 'review', finished: false, index: 0,
    questions: [{ id: 'diagnosis:a', caseId: 'a', kind: 'catalogue', referenceNotes: ['Notă'] }], answers: [],
  };
  const same = { ...session, questions: session.questions.map(q => ({ ...q, referenceNotes: ['Notă'] })) };
  assert.equal(sameSessionContent(session, same), true);
  const changed = { ...same, questions: same.questions.map(q => ({ ...q, referenceNotes: ['Altă notă'] })) };
  assert.equal(sameSessionContent(session, changed), false);
});

test('session reconciliation drops only the missing case and keeps the rest', () => {
  const session = {
    version: 2, packId: 'p', revision: '1', mode: 'review', finished: false, index: 1,
    questions: [
      { id: 'diagnosis:a', caseId: 'a', kind: 'catalogue' },
      { id: 'diagnosis:gone', caseId: 'gone', kind: 'catalogue' },
      { id: 'diagnosis:b', caseId: 'b', kind: 'catalogue' },
    ],
    answers: [{ correct: true }, null, { correct: false }],
  };
  const pool = [
    { id: 'diagnosis:a', caseId: 'a', kind: 'catalogue' },
    { id: 'diagnosis:b', caseId: 'b', kind: 'catalogue', noteDigest: 'digest:1' },
  ];
  const reconciled = reconcileSession(session, pool);
  assert.equal(reconciled.questions.length, 2);
  assert.deepEqual(reconciled.answers, [{ correct: true }, { correct: false }]);
  assert.equal(reconciled.index, 1);
  assert.equal(reconciled.questions[1].noteDigest, 'digest:1');
  assert.equal(reconcileSession(session, []), null);
});
