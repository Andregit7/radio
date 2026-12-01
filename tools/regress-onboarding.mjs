// Real isolated Chromium UI acceptance, using actual input events and native IDB.
// This suite must NOT seed completion markers, unlike legacy regression drivers.
import assert from 'node:assert/strict';
import {Browser} from './chrome-browser.mjs';
import {documentBootStamp} from './regress-onboarding-lifecycle.mjs';
import {mkdtempSync,mkdirSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
const args=process.argv.slice(2);
const urlFor=name=>args.find(a=>a.startsWith(`--${name}=`))?.split('=').slice(1).join('=') || `http://127.0.0.1:${name==='study'?4173:4174}/`;
const out=args.find(a=>a.startsWith('--out='))?.slice(6)||'test-results/onboarding';
mkdirSync(out,{recursive:true});
const report=[], lifecycle=[], workerEvents=[];
const browser=new Browser(0,mkdtempSync(join(tmpdir(),'radioeasy-tour-')));
const run=(fn,...values)=>browser.evaluate('('+fn.toString()+')(...'+JSON.stringify(values)+')');
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
async function poll(fn,values=[],timeout=10000){const deadline=Date.now()+timeout;let lastError;do{try{const value=await run(fn,...values);if(value)return value;}catch(error){if(!/Execution context was destroyed|Cannot find context|Inspected target navigated|Cannot find default execution context/i.test(String(error)))throw error;lastError=String(error);}await sleep(100);}while(Date.now()<deadline);throw Error('Missing expected UI: '+fn.toString()+(lastError?' ('+lastError+')':''));}
const wait=(fn,...values)=>poll(fn,values);
const documentId=()=>run(()=>globalThis.performance.timeOrigin);
async function documentReady(app,previous,url){
  const current=await poll(documentBootStamp,[app,previous,url],20000);
  lifecycle.push({app,event:'document-ready',previous,current,url});return current;
}
async function navigate(app,url){const previous=await documentId();const result=await browser.send('Page.navigate',{url});assert.ok(!result.errorText,`Navigation blocked: ${result.errorText}`);await documentReady(app,previous,url);}
async function reload(app){const previous=await documentId(),url=await run(()=>location.href);await browser.send('Page.reload',{ignoreCache:false});await documentReady(app,previous,url);}
async function workerState(){return run(async()=>{
  const sw=navigator.serviceWorker,reg=await sw?.getRegistration();
  const describe=w=>w?{state:w.state,scriptURL:w.scriptURL}:null;
  return {url:location.href,document:globalThis.performance.timeOrigin,secure:globalThis.isSecureContext,controller:describe(sw?.controller),scope:reg?.scope??null,installing:describe(reg?.installing),waiting:describe(reg?.waiting),active:describe(reg?.active),cacheKeys:await globalThis.caches?.keys()};
});}
async function controlled(app,phase){
  let snapshot;const deadline=Date.now()+30000;
  do{snapshot=await workerState();if(snapshot.controller){lifecycle.push({app,event:phase,...snapshot});return snapshot;}await sleep(200);}while(Date.now()<deadline);
  lifecycle.push({app,event:phase,...snapshot});throw Error('Service worker did not control '+phase+': '+JSON.stringify(snapshot));
}
async function click(selector){const box=await wait(s=>{for(const e of document.querySelectorAll(s)){const r=e.getBoundingClientRect();if(!r.width||!r.height||getComputedStyle(e).visibility==='hidden'||e.hasAttribute('hidden'))continue;e.scrollIntoView({block:'nearest',inline:'nearest',behavior:'instant'});const b=e.getBoundingClientRect(),x=b.x+b.width/2,y=b.y+b.height/2,hit=document.elementFromPoint(x,y);if(hit&&(hit===e||e.contains(hit)))return {x,y};}return null;},selector);await browser.send('Input.dispatchMouseEvent',{type:'mousePressed',button:'left',clickCount:1,...box});await browser.send('Input.dispatchMouseEvent',{type:'mouseReleased',button:'left',clickCount:1,...box});}
async function check(id,fn){try{const detail=await fn();report.push({id,status:'PASS',detail});console.log('PASS',id,JSON.stringify(detail));}catch(e){report.push({id,status:'FAIL',error:String(e.stack)});console.error('FAIL',id,e.stack);throw e;}}
const title=()=>wait(()=>document.querySelector('dialog[data-tour][open] [data-tour-title]')?.textContent);
const closed=()=>wait(()=>!document.querySelector('dialog[data-tour][open]'));
async function finishTour(expected){const seen=[];for(let i=0;i<expected;i++){seen.push(await title());if(i===expected-1){await click('[data-tour-finish]');await closed();}else{await click('[data-tour-next]');await sleep(80);}}assert.equal(new Set(seen).size,expected);return seen;}
let driverError=null;
try{
 await browser.start();
 await browser.send('Network.enable');
 browser.ws.addEventListener('message',event=>{const m=JSON.parse(event.data);if(['ServiceWorker.workerErrorReported','ServiceWorker.workerVersionUpdated','ServiceWorker.workerRegistrationUpdated'].includes(m.method))workerEvents.push({method:m.method,params:m.params});});
 await browser.send('ServiceWorker.enable').catch(error=>workerEvents.push({diagnosticError:String(error)}));
 for(const app of ['study','studio']){
  const url=urlFor(app);assert.match(url,/^http:\/\/127\.0\.0\.1:\d+\/$/);
  try{
  await navigate(app,url+'?course-preview=1');
  await check(app+'-fresh-tour',async()=>{const text=await wait(()=>document.querySelector('dialog[data-tour][open]')?.textContent);assert.match(text,/Date & setări/);assert.match(text,/Sari peste/);assert.match(text,new RegExp(app==='study'?'Studio':'Study'));assert.ok(await run(()=>document.querySelector('dialog[data-tour]').contains(document.activeElement)));return text;});
  await check(app+'-next-back-spotlight',async()=>{const initial=await title();await click('[data-tour-next]');const second=await title();assert.notEqual(initial,second);await wait(()=>!document.querySelector('[data-tour-spotlight]').hasAttribute('hidden'));await click('[data-tour-back]');assert.equal(await title(),initial);await click('[data-tour-next]');await click('[data-tour-spotlight]');assert.notEqual(await title(),second);if(app==='studio'){const drafts=await run(async()=>{const m=await import(new URL('./draft-storage.js', location.href).href);const db=await m.openStudioDatabase();try{return await m.listDraftSummaries(db);}finally{db.close();}});assert.equal(drafts.length,0,'Tour must not create a draft');}return {initial,second,third:await title()};});
  await check(app+'-skip-and-reload',async()=>{await click('[data-tour-skip]');await closed();assert.equal(await run(a=>localStorage.getItem('radioeasy-tour-v1:'+a+':main'),app),'skipped');await controlled(app,'before first reload');await reload(app);assert.equal(await run(()=>!!document.querySelector('dialog[data-tour][open]')),false);assert.equal(await run(a=>localStorage.getItem('radioeasy-tour-v1:'+a+':main'),app),'skipped');return 'closed after a new document booted';});
  await check(app+'-settings',async()=>{await controlled(app,'after first reload');await click('[data-tour-target="settings"]');const text=await wait(()=>{const main=document.querySelector('main');return main?.textContent.includes('Build activ')?main.textContent:null;});assert.match(text,/Date & setări/);assert.match(text,/Ultimul build publicat/);assert.match(text,/Reia turul/);assert.match(text,/Instalează/);assert.match(text,/Ultimul pachet publicat/);if(app==='studio')assert.doesNotMatch(text,/Resetează progresul/);else assert.match(text,/Resetează progresul/);const build=await run(async()=>{const r=await fetch('./release.json?qa='+Date.now(),{cache:'no-store'});if(!r.ok)throw Error('Release manifest HTTP '+r.status);return (await r.json()).buildId;});assert.match(build,/^[a-f0-9]{12}$/);await wait(id=>document.querySelector('[data-build-active]')?.textContent===id&&document.querySelector('[data-build-latest]')?.textContent===id,build);return {text,build};});
  await check(app+'-replay-completion',async()=>{await click('[data-tour-replay]');const seen=await finishTour(8);assert.equal(await run(a=>localStorage.getItem('radioeasy-tour-v1:'+a+':main'),app),'completed');await reload(app);assert.equal(await run(()=>!!document.querySelector('dialog[data-tour][open]')),false);assert.equal(await run(a=>localStorage.getItem('radioeasy-tour-v1:'+a+':main'),app),'completed');return seen;});
  await check(app+'-mobile-replay',async()=>{await browser.send('Emulation.setDeviceMetricsOverride',{width:390,height:844,deviceScaleFactor:1,mobile:true});await sleep(350);await click('[data-tour-target="settings"]');await click('[data-tour-replay]');await title();await click('[data-tour-next]');const bounds=await run(()=>{const p=document.querySelector('.tour-panel').getBoundingClientRect();return {left:p.left,right:p.right,top:p.top,bottom:p.bottom,w:innerWidth,h:innerHeight};});assert.ok(bounds.left>=0&&bounds.right<=bounds.w+1&&bounds.top>=0&&bounds.bottom<=bounds.h+1,JSON.stringify(bounds));await finishTourFrom(7);await browser.send('Emulation.clearDeviceMetricsOverride');await sleep(300);return bounds;});
  }catch(error){driverError=[driverError,String(error.stack)].filter(Boolean).join('\n');console.error(app+' suite stopped:',String(error.stack));}
  finally{await browser.send('Emulation.clearDeviceMetricsOverride');}
 }
 if(report.some(r=>r.id==='studio-mobile-replay'&&r.status==='PASS'))await check('studio-editor-tour',async()=>{await click('[data-tour-target="new"]');await wait(()=>!!document.querySelector('dialog[data-tour="studio:editor"][open]'));const drafts=()=>run(async()=>{const m=await import(new URL('./draft-storage.js', location.href).href);const db=await m.openStudioDatabase();try{return await m.listDraftSummaries(db);}finally{db.close();}});const before=await wait(async()=>{const m=await import(new URL('./draft-storage.js', location.href).href);const db=await m.openStudioDatabase();try{const rows=await m.listDraftSummaries(db);return rows.length===1?rows:null;}finally{db.close();}});assert.equal(before.length,1);const seen=await finishTour(5);assert.deepEqual(await drafts(),before,'Tour must not mutate draft contents');assert.equal(await run(()=>localStorage.getItem('radioeasy-tour-v1:studio:editor')),'completed');return seen;});
}catch(e){driverError=String(e.stack);console.error(driverError);}
finally{const logs=[...browser.logs];await browser.close();writeFileSync(join(out,'results.json'),JSON.stringify({results:report,driverError,logs,lifecycle,workerEvents},null,2));}
async function finishTourFrom(count){for(let i=0;i<count-1;i++){await title();await click('[data-tour-next]');await sleep(80);}await click('[data-tour-finish]');await closed();}
if(driverError||report.length!==13||report.some(r=>r.status!=='PASS'))process.exitCode=1;
