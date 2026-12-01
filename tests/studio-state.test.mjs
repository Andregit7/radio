import test from 'node:test';
import assert from 'node:assert/strict';
import { SECTION_LABELS, matches, caseSearchText } from '../dist/js/core.js';
import { sanitiseForExport, placeholderTitle } from '../studio/studio-state.js';

function makeSections(populatedIds = []) {
  return Object.entries(SECTION_LABELS).map(([id, label]) => ({
    id,
    label,
    items: populatedIds.includes(id) ? [{ id: `${id}-1`, text: `Notă ${id}` }] : [],
    status: populatedIds.includes(id) ? 'present' : 'missing',
  }));
}

test('sanitiseForExport classifies empty, diagnosis-only, partial, and full cases accurately', () => {
  const pack = {
    version: 1,
    cases: [
      { id: 'c-empty', diagnosisIds: [], images: [{ id: 'img', path: 'images/a.png' }], sections: makeSections([]), annotations: [] },
      { id: 'c-dx', diagnosisIds: [], images: [{ id: 'img', path: 'images/a.png' }], sections: makeSections(['diagnosis']), annotations: [] },
      { id: 'c-part', diagnosisIds: [], images: [{ id: 'img', path: 'images/a.png' }], sections: makeSections(['findings', 'diagnosis']), annotations: [] },
      { id: 'c-full', diagnosisIds: [], images: [{ id: 'img', path: 'images/a.png' }], sections: makeSections(Object.keys(SECTION_LABELS)), annotations: [] },
    ],
  };

  sanitiseForExport(pack);
  assert.deepEqual(pack.cases.map(c => c.completeness), ['partial', 'diagnosis-only', 'partial', 'full']);
});

test('sanitiseForExport prunes unreferenced comparison images and keeps referenced ones', () => {
  const pack = {
    version: 2,
    cases: [
      {
        id: 'c1',
        diagnosisIds: [],
        images: [
          { id: 'primary', path: 'images/p.png', role: 'primary' },
          { id: 'cmp-kept', path: 'images/kept.png', role: 'comparison' },
          { id: 'cmp-orphan', path: 'images/orphan.png', role: 'comparison' },
        ],
        comparisons: [{ id: 'l1', label: 'Păstrată', caseId: 'c1', imageId: 'cmp-kept' }],
        sections: makeSections(['findings']),
        annotations: [
          { id: 'a1', imageId: 'cmp-kept', itemId: 'findings-1' },
          { id: 'a2', imageId: 'cmp-orphan', itemId: 'findings-1' },
        ],
      },
    ],
  };

  sanitiseForExport(pack);
  assert.deepEqual(pack.cases[0].images.map(image => image.id), ['primary', 'cmp-kept']);
  assert.deepEqual(pack.cases[0].annotations.map(row => row.id), ['a1']);
});

test('placeholderTitle remains recognizable after earlier cases are deleted', () => {
  const draft = {
    pack: {
      cases: [
        { id: 'c2', title: 'Cazul 02' },
        { id: 'c3', title: 'Pneumothorax apical' },
      ],
    },
  };
  const prefs = { naming: { mode: 'diagnosis', prefix: 'Cazul' } };

  assert.equal(placeholderTitle(draft, prefs, draft.pack.cases[0]), true);
  assert.equal(placeholderTitle(draft, prefs, draft.pack.cases[1]), false);
});

test('caseSearchText indexes section notes and diagnosis labels/keywords when referenceText is empty', () => {
  const pack = {
    curriculum: { chapters: [{ id: 'thorax', label: 'Torace' }] },
    diagnoses: [{ id: 'dx-1', label: 'Pneumotorax spontan', chapterIds: ['thorax'], keywords: ['aer pleural'] }],
  };
  const item = {
    id: 'c1',
    title: 'Cazul 01',
    chapterId: 'thorax',
    diagnosisIds: ['dx-1'],
    referenceText: '',
    sections: [{ id: 'findings', items: [{ id: 'f1', text: 'Hipertransparență periferică fără desen pulmonar' }] }],
  };

  const text = caseSearchText(pack, item);
  assert.equal(matches(text, 'hipertransparenta'), true);
  assert.equal(matches(text, 'pneumotorax'), true);
  assert.equal(matches(text, 'aer pleural'), true);
});
