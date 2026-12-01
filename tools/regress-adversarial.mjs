// @ts-nocheck
// Native browser storage and image decoding; disposable profile and origins only.
import assert from 'node:assert/strict';
import {Browser} from './chrome-browser.mjs';
import {mkdtempSync,readFileSync,mkdirSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
const root=fileURLToPath(new URL('../',import.meta.url));
const arg=name=>process.argv.find(a=>a.startsWith('--'+name+'='))?.split('=').slice(1).join('=');
const study=arg('study')||'http://127.0.0.1:4173/',studio=arg('studio')||'http://127.0.0.1:4174/';
for(const address of [study,studio])assert.match(address,/^http:\/\/127\.0\.0\.1:\d+\/$/,'Only disposable loopback test servers supported');
const browser=new Browser(0,mkdtempSync(join(tmpdir(),'radioeasy-adversarial-'))),results=[];
const run=(tab,fn,...args)=>tab.evaluate('('+fn.toString()+')(...'+JSON.stringify(args)+')');
async function second(url){
 const target=await (await fetch(`http://127.0.0.1:${browser.port}/json/new?${encodeURIComponent(url)}`,{method:'PUT'})).json();
 const tab=new Browser(browser.port,null);tab.targetId=target.id;tab.ws=new WebSocket(target.webSocketDebuggerUrl);
 await new Promise((resolve,reject)=>{tab.ws.onopen=resolve;tab.ws.onerror=reject;});
 tab.ws.onmessage=e=>{const m=JSON.parse(e.data),p=tab.pending.get(m.id);if(p){tab.pending.delete(m.id);m.error?p.reject(Error(m.error.message)):p.resolve(m.result);}};
 await tab.send('Runtime.enable');await tab.send('Page.enable');return tab;
}
async function check(id,fn){try{const detail=await fn();results.push({id,passed:true,detail});console.log('PASS',id,JSON.stringify(detail));}catch(e){results.push({id,passed:false,error:e.stack});console.error('FAIL',id,e.stack);}}
const checksPage=process.argv.includes('--checks-page');
const png=readFileSync(join(root,'tests/fixtures/test.png')).toString('base64');
let tab;
try{
 await browser.start(); await browser.markOnboardingSeen();await browser.goto(study);tab=await second(study);await tab.goto(study);
 await check('QA-07 native two-tab deleted/replaced pack CAS',async()=>{
  const rows=[];
  for(const action of ['delete','same','new','unrelated','missing-token']){
   const held=await run(browser,async(action,png)=>{
    const s=await import('./js/storage.js'),{validateFiles}=await import('./js/schema.js');
    const pack={format:'radiology-study-pack',version:1,id:'qa-'+action,title:'QA',revision:'1',curriculum:{id:'curr',title:'QA',chapters:[{id:'ch',label:'QA'}]},diagnoses:[],cases:[{id:'c',title:'C',chapterId:'ch',diagnosisIds:[],sections:[],images:[{id:'i',path:'images/a.png',width:8,height:8}]}]};
    const prepare=async p=>validateFiles(new Map([['pack.json',new TextEncoder().encode(JSON.stringify(p))],['images/a.png',Uint8Array.from(atob(png),c=>c.charCodeAt(0))]]));
    await s.clearLearning();await s.installPacks([await prepare(pack)]);await s.installPacks([await prepare({...pack,id:'other-'+action})]);
    const record=(await s.listPacks()).find(r=>r.id===pack.id),revision=(await s.readSession()).revision;
    return {record,revision};
   },action,png);
   await run(tab,async(action,record,png)=>{const s=await import('./js/storage.js');if(action==='delete')await s.removePack(record,record.token);if(action==='unrelated'){const r=(await s.listPacks()).find(r=>r.id==='other-'+action);await s.removePack(r,r.token);}if(action==='same'||action==='new'){const {validateFiles}=await import('./js/schema.js');const pack={...record.pack,revision:action==='same'?'1':'2',title:'Changed'};await s.installPacks([await validateFiles(new Map([['pack.json',new TextEncoder().encode(JSON.stringify(pack))],['images/a.png',Uint8Array.from(atob(png),c=>c.charCodeAt(0))]]))],null,null,{expectedToken:record.token});}},action,held.record,png);
   const before=await run(tab,async()=>{const s=await import('./js/storage.js');return {session:await s.readSession(),progress:await s.getMeta('progress',{})};});
   const outcome=await run(browser,async(action,held)=>{const s=await import('./js/storage.js');const next={packId:held.record.id,revision:held.record.pack.revision,index:0,questions:[{id:'q'}],answers:[],finished:false};try{await s.writeSession(next,{expectedRevision:held.revision,expectedPackToken:action==='missing-token'?undefined:held.record.token,progress:{test:{attempts:1}}});return 'saved';}catch(e){return e.message;}},action,held);
   const after=await run(tab,async()=>{const s=await import('./js/storage.js');return {session:await s.readSession(),progress:await s.getMeta('progress',{})};});
   if(action==='unrelated'){assert.equal(outcome,'saved');assert.equal(after.session.session.packId,held.record.id);assert.equal(after.progress.test.attempts,1);}else{assert.match(outcome,/modificat|schimbat/);assert.deepEqual(after,before);}
   rows.push({action,outcome,before,after});
  }return rows;
 });
 await check('QA-06 native transaction refuses over-cap restore',async()=>run(browser,async()=>{const s=await import('./js/storage.js');const bookmarks=Array.from({length:10001},(_,i)=>'qa|c'+i);await s.setMeta('bookmarks',bookmarks);const before=await s.getMeta('bookmarks',[]);const backup={format:'radiology-learning-backup',version:1,createdAt:42,packs:[],progress:{},selfAssessments:{},bookmarks:Array.from({length:10001},(_,i)=>'other|c'+i),visited:[]};let error;try{await s.restoreLearningFile(new File([JSON.stringify(backup)],'qa.json'));}catch(e){error=e.message;}const after=await s.getMeta('bookmarks',[]);if(!error?.startsWith('Progresul combinat')||JSON.stringify(before)!==JSON.stringify(after))throw Error('Restore modified data or accepted oversized union: '+error);return {error,before:before.length,after:after.length};}));
 await check('QA-10/03 native image decode and ZIP roundtrip',async()=>run(browser,async(png)=>{const {validateFiles}=await import('./js/schema.js'),{writeZip,readZip}=await import('./js/zip.js');const bytes=Uint8Array.from(atob(png),c=>c.charCodeAt(0));const bitmap=await window.createImageBitmap(new Blob([bytes],{type:'image/png'}));if(bitmap.width!==8||bitmap.height!==8)throw Error('PNG fixture decode');bitmap.close();const pack={format:'radiology-study-pack',version:1,id:'qa-zip',title:'QA',revision:'1',curriculum:{id:'curr',title:'QA',chapters:[{id:'ch',label:'QA'}]},diagnoses:[],cases:[{id:'c',title:'C',chapterId:'ch',diagnosisIds:[],sections:[],images:[{id:'i',path:'images/a.png',width:8,height:8}]}]};const map=new Map([['pack.json',new TextEncoder().encode(JSON.stringify(pack))],['images/a.png',bytes]]);await validateFiles(map);const blob=await writeZip([...map].map(([name,data])=>({name,data})));const read=await readZip(await blob.arrayBuffer());await validateFiles(read);pack.cases[0].images.push({id:'j',path:'images/A.png',width:8,height:8});map.set('pack.json',new TextEncoder().encode(JSON.stringify(pack)));map.set('images/A.png',bytes);let error;try{await validateFiles(map);}catch(e){error=e.message;}if(!error?.includes('duplicate'))throw Error('Expected duplicate-path rejection: '+error);return {error};},png));
 await browser.goto(studio);await tab.goto(studio);
 await check('QA-04 native two-tab stale deletion preserves metadata and bytes',async()=>{
  const original=await run(browser,async()=>{const s=await import('./draft-storage.js'),db=await s.openStudioDatabase(),id='qa-draft';try{await s.writeDraft(db,{id,pack:{title:'Original',revision:'1'},updatedAt:1},new Map([['image.png',new Blob(['original'])]]),new Map());return (await s.listDraftSummaries(db)).find(r=>r.id===id);}finally{db.close();}});
  const newer=await run(tab,async(id)=>{const s=await import('./draft-storage.js'),db=await s.openStudioDatabase();try{const old=await s.loadDraft(db,id);const token=await s.writeDraft(db,{...old,pack:{title:'Newer',revision:'1'},updatedAt:2},new Map([['image.png',new Blob(['newer'])]]),new Map(old.files.map(f=>[f.path,f.blob])));return token;}finally{db.close();}},original.id);
  const rejected=await run(browser,async(old)=>{const s=await import('./draft-storage.js'),db=await s.openStudioDatabase();try{await s.eraseDraft(db,old.id,old.storageToken);return 'deleted';}catch(e){return e.code;}finally{db.close();}},original);
  assert.equal(rejected,'DRAFT_CONFLICT');const stored=await run(tab,async(id)=>{const s=await import('./draft-storage.js'),db=await s.openStudioDatabase();try{const r=await s.loadDraft(db,id);return {token:r.storageToken,title:r.pack.title,bytes:await r.files[0].blob.text()};}finally{db.close();}},original.id);
  assert.deepEqual(stored,{token:newer,title:'Newer',bytes:'newer'});
  const removed=await run(browser,async(id,token)=>{const s=await import('./draft-storage.js'),db=await s.openStudioDatabase();try{await s.eraseDraft(db,id,token);return !(await s.loadDraft(db,id));}finally{db.close();}},original.id,newer);assert.ok(removed);return {rejected,stored,removed};
 });
 if(checksPage)await check('maintained checks.html',async()=>{
  await browser.goto(study+'checks.html');
  const result=await run(browser,async()=>{const button=document.getElementById('run'),output=document.getElementById('results');if(!button||!output)throw Error('Checks page missing');button.click();for(let i=0;i<350;i++){const text=output.textContent;if(!button.disabled&&(text.includes('verificări trecute.')||text.includes('✗')))return text;await new Promise(r=>setTimeout(r,100));}throw Error('Checks page timeout: '+output.textContent);});
  assert.match(result,/\d+ verificări trecute\./);assert.ok(!result.includes('✗'));return result;
 });
}catch(e){results.push({id:'driver',passed:false,error:e.stack});console.error(e.stack);}finally{tab?.ws?.close();await browser.close();mkdirSync(join(root,'test-results'),{recursive:true});writeFileSync(join(root,'test-results/adversarial-browser.json'),JSON.stringify(results,null,2));if(results.length!==(checksPage?5:4)||results.some(r=>!r.passed))process.exitCode=1;}
