import test from 'node:test';
import assert from 'node:assert/strict';
import {normalise,searchCatalogue,gradeAnswer,scheduleReview,chooseQuestions,progressKey,questionSignature,matchingProgress,availableQuestions,DAY,caseTitles,caseLabel,caseTitle,diagnosisRank} from '../dist/js/core.js';
const chapters=[{id:'respiratory',label:'Respirator'},{id:'renal',label:'Renal'}];
const diagnoses=[{id:'endo',label:'Cancer bronhopulmonar endobronșic',chapterIds:['respiratory'],aliases:['CBP endobronsic']},{id:'exo',label:'Cancer bronhopulmonar exobronșic',chapterIds:['respiratory'],aliases:[]},{id:'horse',label:'Rinichi în potcoavă',chapterIds:['renal'],aliases:[]}];
test('Romanian search handles legacy and modern diacritics, punctuation and case',()=>{
  assert.equal(normalise(' ŞȚ-șţ / ÎN  potcoavă '),'st st in potcoava');
  assert.deepEqual(searchCatalogue(diagnoses,chapters,'ENDO cancer')[0].items.map(d=>d.id),['endo']);
  assert.equal(searchCatalogue(diagnoses,chapters,'CBP')[0].items[0].id,'endo');
});
test('search hides only groups without query matches and respects declared curriculum',()=>{
  assert.equal(searchCatalogue(diagnoses,chapters).length,2);
  assert.equal(searchCatalogue(diagnoses,chapters,'cancer').length,1);
  assert.equal(searchCatalogue(diagnoses,chapters,'endobronsic')[0].items[0].label,diagnoses[0].label);
  assert.equal(searchCatalogue(diagnoses,chapters,'potcoava',['respiratory']).length,0);
});
test('diagnosis name and optional keywords find the same catalogue choice',()=>{
  const fibroma={id:'fibroma',label:'Fibrom osos',chapterIds:['bone'],keywords:['tumoră','os'],aliases:['legacy']};
  const bone=[{id:'bone',label:'Osos'}];
  for(const query of ['fibrom os','Fibrom osos','tumora','tumora fibrom']){
    assert.deepEqual(searchCatalogue([fibroma],bone,query)[0].items,[fibroma]);
  }
  assert.deepEqual(searchCatalogue([fibroma],bone,'legacy'),[]);
  assert.deepEqual(searchCatalogue([{...fibroma,keywords:[]}],bone,'legacy'),[]);
});
test('grading uses IDs, exact sets, and never option position or free text',()=>{
  assert(gradeAnswer(['endo'],['endo']));assert(!gradeAnswer(['Cancer bronhopulmonar endobronșic'],['endo']));
  assert(!gradeAnswer([],[]));assert(!gradeAnswer(['endo','exo'],['endo']));
  assert(gradeAnswer(['b','a'],['a','b']));assert(gradeAnswer(['a','a'],['a']));
});
test('a mistake is due in ten minutes; successes expand spacing',()=>{
  const now=1_000_000,first=scheduleReview(null,false,now);assert.equal(first.dueAt,now+600_000);assert.equal(first.lapses,1);
  const second=scheduleReview(first,true,now);assert.equal(second.dueAt,now+DAY);
  const third=scheduleReview(second,true,now);assert.equal(third.intervalDays,3);
  assert.equal(scheduleReview(third,true,now).intervalDays,6);
});
const question=(id,chapterId='respiratory')=>({id,kind:'catalogue',sectionId:'diagnosis',chapterId,prompt:'Diagnostic?',correctOptionIds:['endo']});
test('review prioritises due mistakes, other due, new, then future items',()=>{
  const rows=['future','new','due','wrong'].map(id=>question(id)),progress={};
  for(const [id,lastCorrect,dueAt] of [['future',true,500],['due',true,10],['wrong',false,20]])progress[progressKey('pack',id)]={signature:questionSignature(question(id)),lastCorrect,dueAt};
  assert.deepEqual(chooseQuestions(rows,progress,'pack',4,'review',100,()=>.5).map(q=>q.id),['wrong','due','new','future']);
});
test('exam selection covers chapters and ignores private review history',()=>{
  const rows=[question('a'),question('b'),question('c','renal'),question('d','renal')];
  const chosen=chooseQuestions(rows,{},'pack',2,'exam',100,()=>.5);assert.equal(new Set(chosen.map(q=>q.chapterId)).size,2);
  assert.deepEqual(chosen,chooseQuestions(rows,{anything:{lastCorrect:false}},'pack',2,'exam',100,()=>.5));
});
test('changed answer keys invalidate scheduling but stable option order does not',()=>{
  const q={...question('a'),kind:'mcq',options:[{id:'x',label:'One'},{id:'y',label:'Two'}],correctOptionIds:['x']},record={signature:questionSignature(q),attempts:4};
  assert.equal(matchingProgress(record,{...q,options:[...q.options].reverse()}),record);
  assert.equal(matchingProgress(record,{...q,correctOptionIds:['y']}),null);
});
test('a note-only diagnosis is fingerprinted by its reference notes',()=>{
  const noteOnly={...question('diagnosis:c1'),id:'diagnosis:c1',correctOptionIds:[],referenceNotes:['Opacitate bazală','Retracție']};
  const signature=questionSignature(noteOnly);
  assert.notEqual(signature,questionSignature({...noteOnly,referenceNotes:['Altă notă']}));
  assert.notEqual(signature,questionSignature({...noteOnly,referenceNotes:['Opacitate bazală']}));
  // Whitespace at the boundary and empty notes do not change the fingerprint.
  assert.equal(signature,questionSignature({...noteOnly,referenceNotes:['  Opacitate bazală ','','Retracție  ']}));
  // Two different cases with the same prompt no longer collide.
  assert.notEqual(signature,questionSignature({...question('diagnosis:c2'),id:'diagnosis:c2',correctOptionIds:[],referenceNotes:['Altceva']}));
  // A long reference still produces a signature learning validation accepts.
  const long={...noteOnly,referenceNotes:['x'.repeat(19000),'y'.repeat(19000)]};
  assert.ok(questionSignature(long).length<=20000);
  assert.equal(matchingProgress({signature},noteOnly)?.signature,signature);
  assert.equal(matchingProgress({signature},long),null);
});
test('a catalogue grade follows the displayed diagnosis when its ID stays the same', () => {
  const pack = {
    diagnoses: [{ id: 'dx', label: 'Original label' }],
    cases: [{ id: 'c1', chapterId: 'respiratory', diagnosisIds: ['dx'], sections: [] }],
  };
  const question = () => availableQuestions(pack, null, { kind: 'catalogue' })[0];
  const labelGrade = { signature: questionSignature(question()) };
  pack.diagnoses[0].label = 'Corrected label';
  assert.equal(matchingProgress(labelGrade, question()), null);

  const note = { id: 'n1', text: 'Diagnosis in the notes' };
  pack.cases[0].sections.push({ id: 'diagnosis', items: [note] });
  const noteGrade = { signature: questionSignature(question()) };
  pack.diagnoses[0].label = 'Another catalogue edit';
  assert.equal(matchingProgress(noteGrade, question()), noteGrade);
  note.text = 'Corrected diagnosis in the notes';
  assert.equal(matchingProgress(noteGrade, question()), null);
});
test('generated case names number by position or per diagnosis, in list order',()=>{
  const catalogue=[{id:'a',label:'Fibrom osos'},{id:'b',label:'Rinichi în potcoavă'}];
  const cases=[
    {id:'p1',title:'Veche',diagnosisIds:['a']},
    {id:'p2',title:'Veche',diagnosisIds:[]},
    {id:'p3',title:'Veche',diagnosisIds:['a']},
    {id:'p4',title:'Veche',diagnosisIds:['b']},
  ];
  const pack={diagnoses:catalogue,cases};
  assert.deepEqual(caseTitles(pack),['Cazul 01','Cazul 02','Cazul 03','Cazul 04']);
  assert.deepEqual(caseTitles(pack,{prefix:'Caz'}),['Caz 01','Caz 02','Caz 03','Caz 04']);
  assert.deepEqual(caseTitles(pack,{mode:'diagnosis'}),[
    'Fibrom osos 01','Cazul 02','Fibrom osos 02','Rinichi în potcoavă 01',
  ]);
  assert.deepEqual(caseTitles({diagnoses:catalogue,cases:cases.slice(0,1)},{mode:'diagnosis',prefix:'  '}),['Fibrom osos 01']);
  assert.equal(caseTitles(pack,{prefix:'   '})[0],'Cazul 01');
  assert.equal(diagnosisRank(cases,cases[2]),2);
  assert.equal(diagnosisRank(cases,cases[1]),0);
  assert.equal(caseTitle({label:'x'.repeat(400)},7).length,200);
});

test('a case label pairs its generated name with the catalogue diagnoses',()=>{
  const pack={diagnoses:[{id:'a',label:'Fibrom osos'},{id:'b',label:'Chist osos'}],cases:[{id:'p1',title:'Cazul 01',diagnosisIds:['a']},{id:'p2',title:'Cazul 02',diagnosisIds:[]},{id:'p3',title:'Cazul 03',diagnosisIds:['a','b']}]};
  assert.equal(caseLabel(pack,pack.cases[0]),'Cazul 01 · Fibrom osos');
  assert.equal(caseLabel(pack,pack.cases[1]),'Cazul 02');
  assert.equal(caseLabel(pack,pack.cases[2]),'Cazul 03 · Fibrom osos; Chist osos');
});

test('written questions live in the short pool and carry their own signature',()=>{
  const pack={cases:[{id:'p001',chapterId:'respiratory',diagnosisIds:['endo'],sections:[]}]};
  const bank={items:[
    {id:'w1',caseId:'p001',kind:'written',sectionId:'findings',prompt:'Explică opacitatea.',rubric:'Topografie, contur, mărime.'},
    {id:'m1',caseId:'p001',kind:'mcq',sectionId:'findings',prompt:'Ce observi?',options:[{id:'a',label:'A'},{id:'b',label:'B'}],correctOptionIds:['a']},
  ]};
  const short=availableQuestions(pack,bank,{kind:'mixed'});
  assert(short.some(row=>row.kind==='written'&&row.id==='w1'));
  assert(short.some(row=>row.kind==='mcq'&&row.id==='m1'));
  assert.equal(availableQuestions(pack,bank,{kind:'mcq'}).some(row=>row.kind==='written'),false);
  const w=short.find(row=>row.kind==='written');
  assert.notEqual(questionSignature(w),questionSignature({...w,rubric:'Alt barem'}));
});

test('every authored question is eligible; a missing diagnosis stays study-only; mixed avoids duplicate diagnosis tasks',()=>{
  const pack={cases:[{id:'p1',chapterId:'respiratory',diagnosisIds:['endo'],sections:[]},{id:'p2',chapterId:'renal',diagnosisIds:[],sections:[]}]};
  const bank={items:[{...question('authored'),kind:'mcq',caseId:'p1'},{...question('projection'),kind:'mcq',caseId:'p1',sectionId:'projection'},{...question('second-diagnosis'),kind:'mcq',caseId:'p1'}]};
  assert.equal(availableQuestions(pack,bank,{kind:'catalogue'}).length,1);
  assert.equal(availableQuestions(pack,bank,{kind:'mixed'}).length,2);
  assert.equal(availableQuestions(pack,bank,{kind:'mcq'}).length,3);
});

test('Romanian case counts use the singular and the counting preposition',async()=>{
  const {caseCount}=await import('../dist/js/core.js');
  assert.deepEqual([0,1,2,19,20,21,100,101].map(caseCount),
    ['0 cazuri','1 caz','2 cazuri','19 cazuri','20 de cazuri','21 de cazuri','100 de cazuri','101 cazuri']);
});
