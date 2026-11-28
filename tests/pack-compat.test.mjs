import test from 'node:test';
import assert from 'node:assert/strict';
import { packWithoutAnswerBanks } from '../dist/js/pack-compat.js';
import { validatePack } from '../dist/js/schema.js';

function legacyPack() {
  return {
    format: 'radiology-study-pack', version: 2, id: 'course', title: 'Course', revision: '1',
    curriculum: {
      id: 'course', title: 'Course', chapters: [{ id: 'thorax', label: 'Thorax' }],
      chapterBanks: [{ chapterId: 'thorax', sections: {
        examination: { options: [{ id: 'rx', label: 'Radiografie' }] },
        projection: { options: [{ id: 'pa', label: 'Postero-anterioară' }] },
        findings: { types: [{ id: 'opacity', label: 'Opacitate', fields: [
          { id: 'topography', label: 'Topografie', kind: 'single', groups: [
            { id: 'side', label: 'Lateralitate', kind: 'single', options: [{ id: 'left', label: 'Stânga' }] },
          ] },
          { id: 'size', label: 'Dimensiune', kind: 'measurementMm' },
        ] }] },
      } }],
    },
    diagnoses: [{ id: 'diagnosis', label: 'Diagnostic', chapterIds: ['thorax'] }],
    cases: [{
      id: 'case', chapterId: 'thorax', title: 'Case', diagnosisIds: ['diagnosis'],
      images: [{ id: 'main', path: 'images/case.png', width: 8, height: 8 }],
      sections: [
        { id: 'examination', label: 'Examinare', items: [{ id: 'examination-1', text: 'Radiografie' }] },
        { id: 'findings', label: 'Semiologie', items: [{ id: 'finding-1', text: 'Opacitate bazală' }, { id: 'finding-2', text: '' }] },
      ],
      annotations: [{ id: 'mark', imageId: 'main', itemId: 'finding-2', shape: 'rect', x: 0.1, y: 0.1, width: 0.2, height: 0.2 }],
      structured: {
        status: 'source-derived', choices: { examination: ['rx'], projection: ['pa'] },
        observations: [
          { itemId: 'finding-1', typeId: 'opacity', values: { side: ['left'], size: 12.5 }, fieldNotes: { side: 'Notă de câmp' }, note: 'Notă de observație' },
          { itemId: 'finding-2', typeId: 'opacity', values: {} },
        ],
        sectionNotes: { examination: ' Radiografie ', investigations: 'Notă de secțiune' },
      },
    }],
  };
}

const sectionItems = (pack, sectionId) => pack.cases[0].sections.find(section => section.id === sectionId)?.items;

test('legacy answer banks become readable section notes and keep annotation and diagnosis references', () => {
  const { pack } = validatePack(legacyPack());
  const snapshot = structuredClone(pack);
  const plain = packWithoutAnswerBanks(pack);

  assert.deepEqual(pack, snapshot);
  assert.deepEqual(packWithoutAnswerBanks(plain), plain);
  assert.deepEqual(packWithoutAnswerBanks(pack), plain);
  assert.equal(plain.curriculum.chapterBanks, undefined);
  assert.equal(plain.cases[0].structured, undefined);
  assert.deepEqual(plain.cases[0].diagnosisIds, ['diagnosis']);
  assert.deepEqual(plain.cases[0].annotations, pack.cases[0].annotations);
  assert.deepEqual(sectionItems(plain, 'examination'), [{ id: 'examination-1', text: 'Radiografie' }]);
  assert.deepEqual(sectionItems(plain, 'projection').map(row => row.text), ['Postero-anterioară']);
  assert.deepEqual(sectionItems(plain, 'investigations').map(row => row.text), ['Notă de secțiune']);
  assert.deepEqual(sectionItems(plain, 'findings').map(row => row.text), [
    'Opacitate bazală', 'Topografie / Lateralitate — Stânga\nDimensiune — 12.5 mm',
    'Topografie / Lateralitate — Notă de câmp', 'Notă de observație', 'Opacitate',
  ]);
  assert.equal(sectionItems(plain, 'findings').at(-1).id, 'finding-2');
  assert.doesNotThrow(() => validatePack(plain));
});

test('incomplete drafts omit blank answer keys and retain entered notes with missing bank definitions', () => {
  const raw = legacyPack();
  delete raw.curriculum.chapterBanks;
  raw.cases[0].structured.observations[0].fieldNotes = { unknown: 'De reținut', empty: '  ' };
  raw.cases[0].structured.observations[0].note = '';
  raw.cases[0].structured.sectionNotes = { projection: '  ' };

  const plain = packWithoutAnswerBanks(raw);

  assert.equal(sectionItems(plain, 'projection'), undefined);
  assert.deepEqual(sectionItems(plain, 'findings').map(row => row.text), ['Opacitate bazală', 'De reținut', '']);
  assert.equal(plain.cases[0].annotations[0].itemId, 'finding-2');
});

test('a section with no free note slots can fit a legacy note into an existing row', () => {
  const raw = legacyPack();
  const findings = sectionItems(raw, 'findings');
  for (let i = findings.length; i < 100; i++) findings.push({ id: `other-${i}`, text: `Note ${i}` });

  const plain = packWithoutAnswerBanks(raw);
  const notes = sectionItems(plain, 'findings');

  assert.equal(notes.length, findings.length);
  assert.equal(notes[0].id, 'finding-1');
  assert.match(notes[0].text, /^Opacitate bazală\n\nTopografie/);
  assert.match(notes[0].text, /Notă de observație$/);
  assert.doesNotThrow(() => validatePack(plain));
});
