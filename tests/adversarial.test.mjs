// @ts-nocheck
// Reconstructed historical probes and original Studio probes: NOT browser integration.
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {test01,test02,test03} from './fixtures/adversarial/qa01-03.mjs';
import {test05,test06,test07} from './fixtures/adversarial/qa05-07.mjs';
import {test09,testControls} from './fixtures/adversarial/qa09-controls.mjs';
import {test04} from './fixtures/adversarial/studio04.mjs';
import {test08} from './fixtures/adversarial/studio08.mjs';
import {validateFiles,LIMITS} from '../dist/js/schema.js';
import {writeZip} from '../dist/js/zip.js';
import {dateLabel} from '../dist/js/core.js';
import {validateLearning,mergeCollections} from '../dist/js/storage.js';
const src=p=>readFileSync(new URL('../'+(p.startsWith('js/')?'dist/'+p:p),import.meta.url),'utf8');
for(const fn of [test01,test02,test03,test05,test06,test07,test09,testControls]){
 for(const row of await fn(src,'actual'))test(`${row.qa}: ${row.scenario}`,()=>assert.ok(row.passed,JSON.stringify(row)));
}
for(const fn of [test04,test08])for(const row of await fn(new URL('../studio/',import.meta.url)))test(`${row.qa}: ${row.scenario}`,()=>assert.ok(row.passed,JSON.stringify(row)));
test('QA-10 case-folded duplicate assets refused by validator before export',async()=>{
 const png=readFileSync(new URL('./fixtures/test.png',import.meta.url));
 const pack={format:'radiology-study-pack',version:1,id:'qa',title:'QA',revision:'1',curriculum:{id:'curr',title:'QA',chapters:[{id:'ch',label:'QA'}]},diagnoses:[],cases:[{id:'c',title:'C',chapterId:'ch',diagnosisIds:[],sections:[],images:[{id:'i',path:'images/A.png',width:8,height:8},{id:'j',path:'images/a.png',width:8,height:8}]}]};
 const map=new Map([['pack.json',new TextEncoder().encode(JSON.stringify(pack))],['images/A.png',png],['images/a.png',png]]);
 let accepted=false,zipError,validationError;try{await validateFiles(map);accepted=true;try{await writeZip([...map].map(([name,data])=>({name,data})));}catch(e){zipError=e.message}}catch(e){validationError=e.message}
 assert.ok(!accepted,JSON.stringify({accepted,zipError,validationError}));
});
test('QA-01 existing invalid timestamp renders without exception',()=>assert.equal(typeof dateLabel(8640000000000001),'string'));
test('QA-06 individually legal backups cannot merge above UTF-8 JSON byte cap',()=>{
 const backup=p=>({format:'radiology-learning-backup',version:1,createdAt:1700000000000,packs:[],progress:p,selfAssessments:{},bookmarks:[],visited:[]});
 const grade={attempts:1,correct:1,streak:1,lapses:0,intervalDays:1,dueAt:1700000000000,lastAt:1700000000000,lastCorrect:true,signature:'ă'.repeat(10000)};
 const a=backup(Object.fromEntries(Array.from({length:220},(_,i)=>['a|q'+i+'|catalogue',grade]))),b=backup(Object.fromEntries(Array.from({length:220},(_,i)=>['b|q'+i+'|catalogue',grade])));
 const bytes=v=>new TextEncoder().encode(JSON.stringify(v)).length;
 assert.ok(bytes(a)<LIMITS.json&&bytes(b)<LIMITS.json);const left=validateLearning(a),right=validateLearning(b);
 assert.throws(()=>mergeCollections(left,right),/Progresul combinat/);
});
