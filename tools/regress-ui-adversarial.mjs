// @ts-nocheck
// Actual rendered Study routes, real persisted data, and user-facing controls.
// Seed precise historical/boundary data through the application storage API.
import assert from 'node:assert/strict';
import {Browser} from './chrome-browser.mjs';
import {mkdtempSync,mkdirSync,writeFileSync,readFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
const root=fileURLToPath(new URL('../',import.meta.url));
const study=process.argv.find(a=>a.startsWith('--study='))?.slice(8);
assert.match(study??'',/^http:\/\/127\.0\.0\.1:\d+\/$/,'Disposable loopback origin required');
const browser=new Browser(0,mkdtempSync(join(tmpdir(),'radioeasy-ui-'))),results=[];
const png=readFileSync(join(root,'tests/fixtures/test.png')).toString('base64');
const run=(fn,...args)=>browser.evaluate('('+fn.toString()+')(...'+JSON.stringify(args)+')');
const wait=async(fn,label)=>{for(let i=0;i<80;i++){const value=await run(fn);if(value)return value;await new Promise(r=>setTimeout(r,150));}throw Error('UI timeout: '+label+'; '+await run(()=>document.body.textContent.slice(0,2000)));};
const route=async(hash,ready)=>{await run(h=>{location.hash=h;},hash);return wait(ready,hash);};
const seed=async()=>run(async(png)=>{
 const s=await import('./js/storage.js'),{validateFiles}=await import('./js/schema.js');
 const {availableExercises}=await import('./js/exercises.js'),{progressKey,questionSignature}=await import('./js/core.js');
 const pack=(id,title,ch,caseTitle)=>({format:'radiology-study-pack',version:1,id,title,revision:'1',curriculum:{id:'qa-curr',title:'QA',chapters:[{id:ch,label:ch==='ch-a'?'Chapter Alpha':'Chapter Beta'}]},diagnoses:[{id:'d',label:'Fixture diagnosis',chapterIds:[ch],aliases:[]}],cases:[{id:'case-one',title:caseTitle,chapterId:ch,diagnosisIds:['d'],sections:[{id:'findings',label:'Semiologie',items:[{id:'finding',text:'QA reference'}]}],images:[{id:'i',path:'images/a.png',width:8,height:8}]}]});
 const bytes=Uint8Array.from(atob(png),c=>c.charCodeAt(0));
 const prepare=p=>validateFiles(new Map([['pack.json',new TextEncoder().encode(JSON.stringify(p))],['images/a.png',bytes]]));
 const a=await prepare(pack('qa-a','QA Alpha','ch-a','Alpha case')),b=await prepare(pack('qa-b','QA Beta','ch-b','Beta case'));
 await s.clearLearning();for(const r of await s.listPacks())await s.removePack(r,r.token);
 await s.installPacks([a,b],null,null,{select:'qa-a'});
 const q=availableExercises(a.pack).catalogue[0];if(!q)throw Error('Fixture lacks catalogue exercise');
 const key=progressKey('qa-a',q.id,q.kind),lastAt=8640000000000001;
 await s.setMeta('progress',{[key]:{attempts:1,correct:0,streak:0,lapses:1,intervalDays:0,dueAt:1,lastAt,lastCorrect:false,signature:questionSignature(q),caseId:q.caseId}});
 return {key,lastAt};
},png);
const check=async(id,fn)=>{try{const detail=await fn();results.push({id,passed:true,detail});console.log('PASS',id,JSON.stringify(detail));}catch(e){results.push({id,passed:false,error:e.stack});console.error('FAIL',id,e.stack);}};
try{
 await browser.start(); await browser.markOnboardingSeen();await browser.goto(study);await wait(()=>!!document.querySelector('#app main'),'initial app render');
 await check('QA-01 persisted invalid date renders in Study progress after reload',async()=>{
  const expected=await seed();await browser.goto(study+'#progress');await browser.send('Page.reload');
  const screen=await wait(()=>{const review=document.querySelector('.result-list');return review?.textContent.includes('Alpha case')?review.textContent:null;},'progress review result');
  assert.match(screen,/Dată invalidă/);assert.match(screen,/Alpha case/);
  const persisted=await run(async key=>(await (await import('./js/storage.js')).getMeta('progress',{}))[key]?.lastAt,expected.key);
  assert.equal(persisted,expected.lastAt);return {screen,persisted};
 });
 await check('QA-02 removing active material clears real catalogue filters and preserves replacement',async()=>{
  await seed();await browser.goto(study+'#cases');await browser.send('Page.reload');
  await wait(()=>!!document.querySelector('.case-card'),'Alpha catalogue');
  await run(()=>{const buttons=[...document.querySelectorAll('.filter-bar button')];buttons.find(b=>b.textContent.trim()==='Chapter Alpha').click();buttons.find(b=>b.textContent.trim()==='Salvate').click();const field=document.querySelector('.filter-bar input[type=search]');field.value='impossible QA filter';field.dispatchEvent(new Event('input',{bubbles:true}));});
  await wait(()=>!!document.querySelector('.no-results'),'filter applied');
  // Debounced search must be committed before route change.
  await new Promise(r=>setTimeout(r,250));
  await route('settings',()=>[...document.querySelectorAll('.detail-row strong')].some(e=>e.textContent==='QA Alpha'));
  await run(()=>{const row=[...document.querySelectorAll('.detail-row')].find(e=>e.querySelector('strong')?.textContent==='QA Alpha');[...row.querySelectorAll('button')].find(b=>b.textContent.trim()==='Elimină').click();});
  await wait(()=>!![...document.querySelectorAll('dialog[open] button')].find(b=>b.textContent.trim()==='Elimină materialul'),'confirmation dialog');
  await run(()=>[...document.querySelectorAll('dialog[open] button')].find(b=>b.textContent.trim()==='Elimină materialul').click());
  await wait(()=>!document.querySelector('dialog[open]')&&[...document.querySelectorAll('.detail-row strong')].every(e=>e.textContent!=='QA Alpha'),'removal committed and UI refreshed');
  const persisted=await run(async()=>{const s=await import('./js/storage.js');return {active:await s.getMeta('activeId'),ids:(await s.listPacks()).map(r=>r.id)};});
  assert.deepEqual(persisted,{active:'qa-b',ids:['qa-b']});
  const screen=await route('cases',()=>{const field=document.querySelector('.filter-bar input[type=search]');return field?{query:field.value,active:[...document.querySelectorAll('.filter-bar button.active')].map(e=>e.textContent.trim()),cases:[...document.querySelectorAll('.case-card h3')].map(e=>e.textContent)}:null;});
  assert.deepEqual(screen,{query:'',active:['Toate'],cases:['Beta case']});return {screen,persisted};
 });
}catch(e){results.push({id:'driver',passed:false,error:e.stack});console.error(e.stack);}finally{await browser.close();mkdirSync(join(root,'test-results'),{recursive:true});writeFileSync(join(root,'test-results/ui-adversarial.json'),JSON.stringify(results,null,2));if(results.length!==2||results.some(r=>!r.passed))process.exitCode=1;}
