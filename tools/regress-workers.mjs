// Two real service workers per app, with the same scope and separate shell caches.
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {readFile,mkdtemp,cp,mkdir,rm,writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join,extname} from 'node:path';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {once} from 'node:events';
import {Browser} from './chrome-browser.mjs';

const root=fileURLToPath(new URL('../',import.meta.url));
const scratch=await mkdtemp(join(tmpdir(),'radioeasy-two-builds-'));
const browser=new Browser(0,join(scratch,'profile'));
const results=[];
const versions={study:'A',studio:'A'};
const mime={'.js':'text/javascript','.json':'application/json','.html':'text/html','.css':'text/css','.svg':'image/svg+xml','.png':'image/png','.webmanifest':'application/manifest+json'};
const server=createServer(async(req,res)=>{
  const url=new URL(req.url,'http://localhost'),kind=url.pathname.startsWith('/radio/studio/')?'studio':'study';
  const scope=kind==='studio'?'/radio/studio/':'/radio/';
  const file=url.pathname.slice(scope.length)||'index.html';
  if(!url.pathname.startsWith(scope) || file.includes('..')){res.writeHead(404).end();return;}
  try{
    const bytes=await readFile(join(scratch,versions[kind],kind,file));
    res.writeHead(200,{'Content-Type':mime[extname(file)]||'application/octet-stream','Cache-Control':'no-store'}).end(bytes);
  }catch{res.writeHead(404).end();}
});
const runPage=(fn,...args)=>browser.evaluate('('+fn.toString()+')(...'+JSON.stringify(args)+')');
async function state(){
  const reg=await navigator.serviceWorker.getRegistration();
  async function id(worker){
    if(!worker)return null;
    const channel=new MessageChannel();
    return new Promise(resolve=>{
      const timer=setTimeout(()=>{channel.port1.close();resolve(null);},750);
      channel.port1.onmessage=event=>{clearTimeout(timer);channel.port1.close();resolve(event.data.buildId);};
      worker.postMessage({type:'BUILD_ID'},[channel.port2]);
    });
  }
  const controller=navigator.serviceWorker.controller;
  return {scope:reg?.scope,script:controller?.scriptURL,waitingScript:reg?.waiting?.scriptURL,
    current:controller && (await id(controller) || (await (await fetch('./release.json')).json()).buildId),
    waiting:await id(reg?.waiting),loads:Number(sessionStorage.getItem('loads')),
    rendered:Boolean(document.querySelector('.studio-launch-card,#app h1'))};
}
async function until(predicate,description){
  let observed;
  for(let i=0;i<60;i++){
    try{observed=await runPage(state);if(predicate(observed))return observed;}catch{}
    await new Promise(resolve=>setTimeout(resolve,200));
  }
  throw new Error(description+': '+JSON.stringify(observed));
}
try{
  // A differs only in the legacy boot URL and missing BUILD_ID reply.
  // Run the production release tool to build both variants with genuine digests.
  for(const [kind,dir] of [['study','dist'],['studio','studio']]){
    const staged=join(root,'releases',kind+'-site');
    await cp(staged,join(scratch,'B',kind),{recursive:true});
    await cp(staged,join(scratch,'legacy',dir),{recursive:true});
    const entry=join(scratch,'legacy',dir,kind==='study'?'js/sw-client.js':'lib/sw-client.js');
    const src=await readFile(entry,'utf8'),boot=src.lastIndexOf("register('./sw.js'");
    assert.ok(boot>=0);
    await writeFile(entry,src.slice(0,boot)+src.slice(boot).replace("register('./sw.js'","register('./sw.js?build=legacy'"));
    const worker=join(scratch,'legacy',dir,'sw.js');
    await writeFile(worker,(await readFile(worker,'utf8')).replace("==='BUILD_ID'","==='LEGACY_UNUSED'"));
  }
  for(const file of ['tools/release.mjs','tools/build-identity.mjs','tools/prepare-studio.mjs','tools/shared-files.mjs']){
    await mkdir(join(scratch,'legacy','tools'),{recursive:true});
    await cp(join(root,file),join(scratch,'legacy',file));
  }
  await import(pathToFileURL(join(scratch,'legacy','tools','release.mjs')));
  for(const kind of ['study','studio'])await cp(join(scratch,'legacy','releases',kind+'-site'),join(scratch,'A',kind),{recursive:true});
  server.listen(0,'127.0.0.1');await once(server,'listening');
  const origin='http://127.0.0.1:'+server.address().port;
  await browser.start(); await browser.markOnboardingSeen();
  await browser.send('Network.enable');
  await browser.send('Page.addScriptToEvaluateOnNewDocument',{source:"sessionStorage.setItem('loads',String(Number(sessionStorage.getItem('loads'))+1));"});
  for(const kind of ['study','studio']){
    const scope=origin+(kind==='studio'?'/radio/studio/':'/radio/'),url=scope+'?course-preview=1';
    const a=JSON.parse(await readFile(join(scratch,'A',kind,'release.json'))).buildId;
    const b=JSON.parse(await readFile(join(scratch,'B',kind,'release.json'))).buildId;
    assert.notEqual(a,b);
    await browser.goto(url);
    const before=await until(s=>s.current===a,'A never controlled the page');
    assert.ok(before.script.includes('sw.js?build=legacy'));
    versions[kind]='B';
    // Let B install and wait without accepting activation. Its cache already
    // exists while A is serving the exact in-scope manifest to the old client.
    await runPage(async()=>{
      const reg=await navigator.serviceWorker.register('./sw.js',{scope:'./',updateViaCache:'none'});
      await reg.update();
    });
    const waiting=await until(s=>s.current===a && s.waiting===b,'B never waited behind A');
    assert.equal(waiting.scope,scope);assert.equal(waiting.waitingScript,scope+'sw.js');
    assert.equal(waiting.loads,before.loads);
    if(kind==='studio'){
      // Hold delivery of the activation request, not the controllerchange event.
      // Editing during this window exercises the final, post-activation flush.
      await runPage(()=>{
        const post=ServiceWorker.prototype.postMessage;
        ServiceWorker.prototype.postMessage=function(message,...rest){
          if(message?.type==='ACTIVATE_UPDATE'){
            window.activateRealWorker=()=>post.call(this,message,...rest);return;
          }
          return post.call(this,message,...rest);
        };
      });
    }
    await runPage(()=>document.querySelector('.update-check').click());
    if(kind==='studio'){
      await runPage(async()=>{
        const wait=async getter=>{for(let i=0;i<100;i++){const value=getter();if(value)return value;await new Promise(r=>setTimeout(r,25));}throw Error('Activation editor unavailable');};
        await wait(()=>window.activateRealWorker);
        [...document.querySelectorAll('button')].find(b=>b.textContent.trim()==='Pachet nou').click();
        (await wait(()=>[...document.querySelectorAll('.studio-section-button')].find(b=>b.textContent.includes('Program')))).click();
        const field=await wait(()=>[...document.querySelectorAll('.studio-field input')].find(i=>i.closest('label').textContent.startsWith('Numele pachetului')));
        field.value='Ultimul caracter Z';field.dispatchEvent(new Event('input',{bubbles:true}));
        window.activateRealWorker();
      });
    }
    const active=await until(s=>s.current===b && s.loads===before.loads+1,'Activation did not produce one reload');
    assert.equal(active.script,scope+'sw.js');assert.equal(active.waiting,null);
    if(kind==='studio'){
      const titles=await runPage(async()=>{
        const m=await import('./draft-storage.js'),db=await m.openStudioDatabase();
        try{return (await m.listDraftSummaries(db)).map(r=>r.title);}finally{db.close();}
      });
      assert.ok(titles.includes('Ultimul caracter Z'));
    }
    await browser.send('Network.emulateNetworkConditions',{offline:true,latency:0,downloadThroughput:0,uploadThroughput:0});
    await browser.send('Page.reload');
    const offline=await until(s=>s.current===b && s.loads===active.loads+1 && s.rendered,'Offline navigation failed');
    assert.ok(offline.rendered);
    await browser.send('Network.emulateNetworkConditions',{offline:false,latency:0,downloadThroughput:-1,uploadThroughput:-1});
    results.push({kind,before,waiting,active,offline});
  }
}finally{
  await mkdir(join(root,'test-results'),{recursive:true});
  await writeFile(join(root,'test-results','worker-migration.json'),JSON.stringify({completed:results.length===2,results},null,2));
  await browser.close();server.closeAllConnections();server.close();
  await rm(scratch,{recursive:true,force:true});
}
console.log(JSON.stringify(results,null,2));
