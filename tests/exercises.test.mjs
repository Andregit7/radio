import test from 'node:test';
import assert from 'node:assert/strict';
import { DEFAULT_INTERPRETATION_TARGET, advanceSession, assessmentMean, availableExercises, canonicalDiagnosisLabels,
  finishSessionEarly, interpretationExercise, receivedAnswers, recordSelfAssessment,
  selfAssessmentItems, sessionAnswer, validInterpretationTarget, validNoteScore } from '../dist/js/exercises.js';
import { questionSignature, availableQuestions, progressKey, matchingProgress } from '../dist/js/core.js';
import { validateLearning } from '../dist/js/storage.js';

const sampleCase = {
  id: 'p001', chapterId: 'respiratory', diagnosisIds: ['d1'],
  sections: [
    { id: 'examination', items: [{ id: 'exam-1', text: 'Rx torace' }] },
    { id: 'projection', items: [{ id: 'projection-1', text: 'PA' }] },
    { id: 'findings', items: [{ id: 'findings-1', text: 'Opacitate' }, { id: 'findings-2', text: '  ' }] },
    { id: 'diagnosis', items: [{ id: 'diagnosis-1', text: 'Diagnostic din notițe' }] },
    { id: 'differentials', items: [{ id: 'differential-1', text: 'Diagnostic diferențial' }] },
    { id: 'investigations', items: [{ id: 'investigations-1', text: 'CT' }] },
  ],
};

const pack = {
  id: 'test.pack',
  diagnoses: [{ id: 'd1', label: 'Diagnostic canonic' }],
  cases: [sampleCase],
};

test('full interpretation scores every nonblank source note', () => {
  const q = interpretationExercise(sampleCase);
  const items = selfAssessmentItems(sampleCase);

  assert.deepEqual(q.sections.map(section => section.id),
    ['examination', 'projection', 'findings', 'diagnosis', 'differentials', 'investigations']);
  assert.deepEqual(items.map(item => item.id), q.itemIds);
  assert.equal(items.find(item => item.sectionId === 'diagnosis').text, 'Diagnostic din notițe');
  assert.ok(!q.itemIds.includes('findings-2'));
  assert.ok(interpretationExercise({ ...sampleCase, sections: [sampleCase.sections[3]] }));
  assert.equal(interpretationExercise({ ...sampleCase, sections: [] }), null);
});

test('exercise selection is limited to diagnosis and full interpretation within the chosen chapters', () => {
  const noCatalogue = { ...sampleCase, id: 'p002', diagnosisIds: [], chapterId: 'other' };
  const noDiagnosis = { ...noCatalogue, id: 'p003', sections: sampleCase.sections.slice(0, 3) };
  const oldPack = { ...pack, cases: [sampleCase, noCatalogue, noDiagnosis] };
  const pools = availableExercises(oldPack);
  assert.deepEqual(Object.keys(pools), ['catalogue', 'interpretation']);
  assert.deepEqual(pools.catalogue.map(q => q.caseId), ['p001', 'p002']);
  assert.deepEqual(pools.interpretation.map(q => q.caseId), ['p001', 'p002', 'p003']);
  assert.deepEqual(availableExercises(oldPack, { chapterIds: ['other'] }).catalogue.map(q => q.caseId), ['p002']);
  assert.deepEqual(canonicalDiagnosisLabels({ pack: oldPack }, sampleCase), ['Diagnostic canonic']);

  const historical = availableQuestions(oldPack, null, { kind: 'catalogue' })[0];
  assert.equal(questionSignature(pools.catalogue[0]), questionSignature(historical));
});

test('numeric assessments preserve zero, calculate a mean and schedule the next review', () => {
  const scores = [{ id: 'note-a', score: 0 }, { id: 'note-b', score: 10 }];
  const first = recordSelfAssessment(null, scores, 1000);
  assert.equal(first.attempts, 1);
  assert.equal(first.lastCorrect, false);
  assert.equal(first.identified, 1);
  assert.equal(first.total, 2);
  assert.deepEqual(first.scores, scores);
  assert.equal(assessmentMean(first.scores), 5);
  assert.equal(assessmentMean([{ id: 'note-a', score: 0 }]), 0);
  assert.equal(assessmentMean(), null);
  assert.ok(validNoteScore(0));
  assert.ok(validNoteScore(10));
  for (const invalid of [-1, 11, '', '0', 2.5, null]) assert.equal(validNoteScore(invalid), false);

  const next = recordSelfAssessment(first, scores.map(row => ({ ...row, score: 10 })), 2000);
  assert.equal(next.attempts, 2);
  assert.equal(next.correct, 1);
  assert.equal(next.lastCorrect, true);

  assert.equal(DEFAULT_INTERPRETATION_TARGET, 8);
  assert.equal(validInterpretationTarget(5), true);
  assert.equal(validInterpretationTarget(10), true);
  assert.equal(validInterpretationTarget(4), false);
  const partial = [{ id: 'a', score: 9 }, { id: 'b', score: 8 }, { id: 'c', score: 8 }];
  assert.equal(recordSelfAssessment(null, partial, 1000, 8).lastCorrect, true);
  assert.equal(recordSelfAssessment(null, partial, 1000, 9).lastCorrect, false);
});

test('editing interpretation note text invalidates previous self-assessment progress', () => {
  const q1 = interpretationExercise(sampleCase);
  const modified = structuredClone(sampleCase);
  modified.sections[2].items[0].text = 'Opacitate bazală dreaptă';
  const q2 = interpretationExercise(modified);
  const record = { signature: questionSignature(q1), attempts: 1 };
  assert.equal(matchingProgress(record, q1), record);
  assert.equal(matchingProgress(record, q2), null);
});

test('learning backup validates and restores each note score and still reads legacy assessments', () => {
  const q = interpretationExercise(sampleCase);
  const key = progressKey(pack.id, q.id, q.kind);
  const scores = selfAssessmentItems(sampleCase).map((row, index) => ({ id: row.id, score: index ? 10 : 0 }));
  const record = { ...recordSelfAssessment(null, scores, 1000), signature: questionSignature(q) };
  const backup = { format: 'radiology-learning-backup', version: 1, createdAt: 1000, packs: [],
    selfAssessments: { [key]: record } };
  assert.deepEqual(validateLearning(JSON.parse(JSON.stringify(backup))).selfAssessments[key].scores, scores);
  const { scores: _priorScores, ...legacy } = record;
  assert.deepEqual(validateLearning({ ...backup, selfAssessments: { [key]: legacy } }).selfAssessments[key], legacy);
  for (const invalid of [[], [...scores.slice(0, -1), { ...scores[0] }],
    scores.map(row => ({ ...row, score: 11 })), scores.map(row => ({ ...row, score: String(row.score) }))]) {
    assert.throws(() => validateLearning({ ...backup, selfAssessments: { [key]: { ...record, scores: invalid } } }),
      /Note de autoevaluare invalide/);
  }
});

test('session can hold a revealed response before scoring and save an earlier result after submission', () => {
  const session = { version: 2, index: 0, finished: false, questions: [{ id: 'a' }, { id: 'b' }], answers: [] };
  const draft = sessionAnswer(session, { text: 'Pneumonie' });
  assert.equal(draft.index, 0);
  assert.equal(draft.answers[0].correct, undefined);

  const first = advanceSession(draft, { ...draft.answers[0], correct: true }, 10);
  const last = advanceSession(first, { skipped: true }, 20);
  assert.equal(first.index, 1);
  assert.equal(last.finishedAt, 20);
  assert.equal(receivedAnswers(last).length, 1);
  assert.equal(finishSessionEarly(draft).answers[0].text, 'Pneumonie');
  assert.equal(sessionAnswer(last, { text: 'Pneumonie', correct: false }, 0).answers[0].correct, false);
});
