// @ts-nocheck
// Native Chrome: real Study/Studio routes, file-input changes, IndexedDB and
// archive worker. The Studio generation case invokes production APIs with a
// controlled storage fault; it is not a physical UI/touch test.
import assert from 'node:assert/strict';
import {Browser} from './chrome-browser.mjs';
import {mkdtempSync,mkdirSync,readFileSync,writeFileSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {readZip} from '../dist/js/zip.js';
const root=fileURLToPath(new URL('../',import.meta.url));
const arg=name=>process.argv.find(a=>a.startsWith('--'+name+'='))?.slice(name.length+3);
const study=arg('study'),studio=arg('studio');
for(const address of [study,studio])assert.match(address??'',/^http:\/\/127\.0\.0\.1:\d+\/$/,'Isolated loopback required');
const scratch=mkdtempSync(join(tmpdir(),'radioeasy-v5-native-'));
const output=join(root,'test-results');mkdirSync(output,{recursive:true});
const browser=new Browser(0,join(scratch,'profile'));
const png=readFileSync(join(root,'tests/fixtures/test.png'));
const longBackup=join(root,'tests/fixtures/v5-long-path-backup.zip');
const path='images/'+'a'.repeat(209)+'.png';
const pack={format:'radiology-study-pack',version:1,id:'qa-long-path',title:'QA long path',revision:'1',curriculum:{id:'curr',title:'QA',chapters:[{id:'ch',label:'QA'}]},diagnoses:[],cases:[{id:'c',title:'C',chapterId:'ch',diagnosisIds:[],sections:[],images:[{id:'i',path,width:8,height:8}]}]};
const report={browser:null,study,studio,builds:{},results:[]};
const run=(fn,...args)=>browser.evaluate('('+fn.toString()+')(...'+JSON.stringify(args)+')');
const pause=ms=>new Promise(r=>setTimeout(r,ms));
async function until(fn,label){for(let i=0;i<150;i++){const observed=await fn();if(observed)return observed;await pause(100);}throw Error('Deadline: '+label+'; '+await run(()=>document.body.textContent.slice(0,2000)));}
async function check(id,fn){try{const detail=await fn();report.results.push({id,passed:true,detail});console.log('PASS',id);}catch(e){report.results.push({id,passed:false,error:e.stack});console.error('FAIL',id,e.stack);}}
const click=label=>run(text=>{const b=[...document.querySelectorAll('button')].find(x=>x.textContent.trim()===text&&!x.disabled);if(!b)throw Error('Button unavailable: '+text);b.click();},label);
const readySettings=()=>until(()=>run(()=>[...document.querySelectorAll('button')].some(b=>b.textContent.trim()==='Restaurează dintr-o copie')),'Study settings');
async function settings(){await browser.goto(study+'#settings');await browser.send('Page.reload');await readySettings();}
async function upload(selector,file){
  const {root:{nodeId}}=await browser.send('DOM.getDocument');
  const node=await browser.send('DOM.querySelector',{nodeId,selector});assert.ok(node.nodeId,selector);
  await run(()=>{const n=document.getElementById('notice');n.textContent='';n.classList.remove('error','visible');});
  await browser.send('DOM.setFileInputFiles',{nodeId:node.nodeId,files:[file]});
}
const notice=()=>until(()=>run(()=>{const n=document.getElementById('notice');return n?.classList.contains('visible')&&!document.querySelector('dialog[open]')?{text:n.textContent,error:n.classList.contains('error')}:null;}),'operation notice and job closure');
const snapshot=()=>run(async()=>{const s=await import('./js/storage.js'),v=await s.coherentBackup();return {learning:v.learning,active:await s.getMeta('activeId'),session:await s.readSession(),packs:await Promise.all(v.packs.map(async p=>({record:p.record,files:await Promise.all(p.files.map(async f=>({path:f.path,bytes:Array.from(new Uint8Array(await f.blob.arrayBuffer()))})))})))};});
async function resetStudy(){await run(async()=>{const s=await import('./js/storage.js');for(const r of await s.listPacks())await s.removePack(r,r.token);await s.clearLearning();await s.setMeta('bookmarks',[]);});}
async function seedStudy(){await resetStudy();await run(async(pack,png)=>{const s=await import('./js/storage.js'),{validateFiles}=await import('./js/schema.js');const prepared=await validateFiles(new Map([['pack.json',new TextEncoder().encode(JSON.stringify(pack))],[pack.cases[0].images[0].path,Uint8Array.from(atob(png),c=>c.charCodeAt(0))]]));await s.installPacks([prepared],null,null,{select:pack.id});await s.setMeta('bookmarks',[pack.id+'|c']);},pack,png.toString('base64'));await settings();}
async function download(label,name){
  await run(()=>{const original=HTMLAnchorElement.prototype.click,create=URL.createObjectURL,blobs=new Map();window.qaV5Download=null;URL.createObjectURL=function(b){const url=create.call(URL,b);blobs.set(url,b);return url;};HTMLAnchorElement.prototype.click=function(){if(this.download)window.qaV5Download=blobs.get(this.href);else original.call(this);};window.qaV5Restore=()=>{URL.createObjectURL=create;HTMLAnchorElement.prototype.click=original;};});
  try{await run(()=>{const n=document.getElementById('notice');n.textContent='';n.classList.remove('error','visible');});await click(label);const result=await notice();assert.equal(result.error,false,result.text);const data=await run(async()=>{const blob=window.qaV5Download;if(!blob)throw Error('No export Blob captured');let binary='';for(const byte of new Uint8Array(await blob.arrayBuffer()))binary+=String.fromCharCode(byte);return btoa(binary);});const file=join(output,name);writeFileSync(file,Buffer.from(data,'base64'));return {file,notice:result};}finally{await run(()=>window.qaV5Restore());}
}
try{
 await browser.start(); await browser.markOnboardingSeen();report.browser=await browser.send('Browser.getVersion');await settings();report.builds.study=await run(async()=>({url:location.href,release:await (await fetch('./release.json')).json()}));
 await check('QA-11-study-restore',async()=>{await resetStudy();await settings();await upload('#backup-input',longBackup);const result=await notice();assert.equal(result.error,false,result.text);assert.match(result.text,/restaurate/);const after=await snapshot();assert.equal(after.active,pack.id);assert.equal(after.packs.length,1);assert.deepEqual(after.packs[0].files,[{path,bytes:[...png]}]);assert.deepEqual(after.learning.bookmarks,[pack.id+'|c']);await settings();assert.deepEqual(await snapshot(),after);return {result,after};});
 await check('QA-11-study-export',async()=>{await seedStudy();const before=await snapshot();const exported=await download('Salvează tot, cu imagini','qa11-full-export.zip');const files=await readZip(readFileSync(exported.file));assert.deepEqual(Buffer.from(files.find(f=>f.name==='packs/000/'+path).data),png);const manifest=JSON.parse(new TextDecoder().decode(files.find(f=>f.name==='backup.json').data));assert.deepEqual(manifest.bookmarks,before.learning.bookmarks);await resetStudy();await settings();await upload('#backup-input',exported.file);const result=await notice();assert.equal(result.error,false,result.text);const after=await snapshot();assert.deepEqual(after.learning,before.learning);assert.deepEqual(after.packs[0].files,before.packs[0].files);assert.deepEqual(after.packs[0].record.pack,before.packs[0].record.pack);return {exported:exported.notice,result,before,after};});
 await check('QA-06-study-restore-boundaries',async()=>{
  await seedStudy();const grade={attempts:1,correct:1,streak:1,lapses:0,intervalDays:1,dueAt:1,lastAt:1,lastCorrect:true,signature:'local'};
  const self={...grade,selfAssessed:true,total:1,identified:1};
  await run(async(grade,self)=>{const s=await import('./js/storage.js');await s.setMetas({bookmarks:Array.from({length:19998},(_,i)=>'qa|c'+i),visited:['qa|old'],progress:{'qa|q|catalogue':grade},selfAssessments:{'qa|q|interpretation':self}});},grade,self);
  await settings();const before=await snapshot();const cases=[];
  for(const [name,keys,expected] of [['below',['qa|c0','qa|new1'],19999],['exact',['qa|new2'],20000],['over',['qa|new3'],20001]]){
   const start=await snapshot();const incoming={format:'radiology-learning-backup',version:1,createdAt:42,packs:[],progress:{'qa|q|catalogue':{...grade,signature:'tie'},'qa|new|catalogue':{...grade,lastAt:2}},selfAssessments:{'qa|q|interpretation':{...self,lastAt:2,signature:'newer'}},bookmarks:keys,visited:['qa|new']};
   const file=join(scratch,'qa06-'+name+'.json');writeFileSync(file,JSON.stringify(incoming));await upload('#backup-input',file);const result=await notice();const after=await snapshot();
   if(expected>20000){assert.equal(result.error,true,result.text);assert.match(result.text,/Progresul combinat/);assert.deepEqual(after,start);}else{assert.equal(result.error,false,result.text);assert.equal(after.learning.bookmarks.length,expected);assert.equal(after.learning.progress['qa|q|catalogue'].signature,'local');assert.equal(after.learning.selfAssessments['qa|q|interpretation'].signature,'newer');assert.deepEqual(after.learning.visited,['qa|old','qa|new']);assert.deepEqual(after.packs,start.packs);assert.equal(after.active,start.active);assert.deepEqual(after.session,start.session);}
   writeFileSync(join(output,'qa06-'+name+'-state.json'),JSON.stringify({start,incoming,result,after}));cases.push({name,expected,result,actual:after.learning.bookmarks.length});
  }
  const saved=await download('Salvează progresul','qa06-progress.json');const data=JSON.parse(readFileSync(saved.file,'utf8'));assert.equal(data.bookmarks.length,20000);const atLimit=await snapshot();await upload('#backup-input',saved.file);assert.equal((await notice()).error,false);assert.deepEqual(await snapshot(),atLimit);return {initial:before.learning.bookmarks.length,cases,exported:data.bookmarks.length};
 });
 await browser.goto(studio);await until(()=>run(()=>!!document.querySelector('.studio-launch-card')),'Studio launch');report.builds.studio=await run(async()=>({url:location.href,release:await (await fetch('./release.json')).json()}));
 await check('QA-11-studio-import',async()=>{await upload('#open-pack',longBackup);// Single-material backups open directly; only multi-material backups show a chooser.
  await until(()=>run(()=>!!document.querySelector('.studio-workspace')),'Studio workspace');const row=await run(async id=>{const s=await import('./draft-storage.js'),db=await s.openStudioDatabase();try{const r=await s.loadDraft(db,id);return r&&{pack:r.pack,files:await Promise.all(r.files.map(async f=>({path:f.path,bytes:Array.from(new Uint8Array(await f.blob.arrayBuffer()))})))};}finally{db.close();}},pack.id);assert.equal(row.pack.cases[0].images[0].path,path);assert.deepEqual(row.files,[{path,bytes:[...png]}]);return row;});
 await check('QA-08b-native-storage-generation',async()=>{
  const result=await run(async(pack,png)=>{
   const {createSaveQueue,createUndoHistory}=await import('./save-queue.js'),{createStudioActions}=await import('./studio-actions.js'),s=await import('./draft-storage.js');const db=await s.openStudioDatabase();const id='qa-v5-generation';const second='images/second.png';pack.id=id;pack.cases[0].images.push({id:'j',path:second,width:8,height:8});const files=new Map(pack.cases[0].images.map(i=>[i.path,new Blob([Uint8Array.from(atob(png),c=>c.charCodeAt(0))],{type:'image/png'})]));const token=await s.writeDraft(db,{id,pack,updatedAt:1},files,new Map(),false);const draft={id,pack,files,savedFiles:new Map(files),storageToken:token};let entered,release;const started=new Promise(r=>{entered=r;}),gate=new Promise(r=>{release=r;});let writes=0,aborts=0;const undo=createUndoHistory();const original=IDBObjectStore.prototype.put;
   const key='radioeasy-studio-skip-image-delete',old=localStorage.getItem(key);localStorage.setItem(key,'off');
   const queue=createSaveQueue({getProject:()=>draft,draftSummary:s.draftSummary,delayMs:60000,writeDraft:async(record,snapshot,previous,options)=>{writes++;if(writes===2){IDBObjectStore.prototype.put=function(...args){if(this.name==='drafts'&&args[0]?.id===id){aborts++;throw new DOMException('QA injected write failure','QuotaExceededError');}return original.apply(this,args);};}try{const next=await s.writeDraft(db,record,snapshot,previous,false,options);if(writes===1){entered();await gate;}return next;}finally{IDBObjectStore.prototype.put=original;}}});
   const ctx={draft,saveQueue:queue,undo,caseId:'c',tab:'case',caseViews:new Map(),canLeaveCase:()=>true,currentCase:()=>draft.pack.cases[0],caseView:()=>({}),remember:()=>undo.remember(draft),changed:()=>queue.touch(id),render:()=>{}};
   const read=async()=>{const r=await s.loadDraft(db,id);return {title:r.pack.title,images:r.pack.cases[0].images.map(i=>i.id),files:await Promise.all(r.files.map(async f=>({path:f.path,bytes:Array.from(new Uint8Array(await f.blob.arrayBuffer()))})))};};
   try{const action=createStudioActions(ctx).deleteImage('i');await started;draft.pack.title='Typed during deletion';queue.touch(id);release();const operation=await Promise.allSettled([action]);const flush=await Promise.allSettled([queue.flushSaves(id)]);const after=await read();const live={title:draft.pack.title,images:draft.pack.cases[0].images.map(i=>i.id),dirty:queue.hasUnsaved(id)};await queue.flushSaves(id);return {operation:operation[0].status,flush:flush[0].status,aborts,after,live,retried:await read(),dirty:queue.hasUnsaved(id)};}finally{queue.clearTimer(id);IDBObjectStore.prototype.put=original;if(old===null)localStorage.removeItem(key);else localStorage.setItem(key,old);db.close();}
  },pack,png.toString('base64'));
  writeFileSync(join(output,'qa08b-native-state.json'),JSON.stringify(result,null,2));assert.equal(result.aborts,1);assert.equal(result.operation,'fulfilled');assert.equal(result.flush,'rejected');assert.deepEqual(result.after.images,['j']);assert.deepEqual(result.live,{title:'Typed during deletion',images:['j'],dirty:true});assert.equal(result.retried.title,'Typed during deletion');assert.deepEqual(result.retried.files,[{path:'images/second.png',bytes:[...png]}]);assert.equal(result.dirty,false);return result;
 });
}catch(e){report.results.push({id:'driver',passed:false,error:e.stack});console.error(e.stack);}finally{await browser.close();rmSync(scratch,{recursive:true,force:true});writeFileSync(join(output,'v5-native.json'),JSON.stringify(report,null,2));if(report.results.length!==5||report.results.some(r=>!r.passed))process.exitCode=1;}
