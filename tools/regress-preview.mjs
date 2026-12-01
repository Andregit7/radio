// Native acceptance of the actual Pages-shaped preview server. No real profile.
import assert from 'node:assert/strict';
import {mkdtemp, mkdir, writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {loadPreview,previewServer} from './preview.mjs';
import {Browser} from './chrome-browser.mjs';

const results=[];
const {routes,builds}=await loadPreview();
const server=previewServer(routes);
const profile=await mkdtemp(join(tmpdir(),'radioeasy-preview-browser-'));
const browser=new Browser(0,profile);
const run=(fn,...args)=>browser.evaluate('('+fn.toString()+')(...'+JSON.stringify(args)+')');
async function until(fn,args=[]){
  const deadline=Date.now()+30000;let error;
  do{try{const result=await run(fn,...args);if(result)return result;}catch(e){error=e;}await new Promise(r=>setTimeout(r,150));}while(Date.now()<deadline);
  throw new Error(`Preview assertion timed out: ${fn}; ${error||''}`);
}
try{
  await new Promise((resolve,reject)=>{server.once('error',reject);server.listen(0,'127.0.0.1',()=>resolve(undefined));});
  const address=server.address();assert.ok(address&&typeof address!=='string');
  const study=`http://127.0.0.1:${address.port}/radio/`,studio=study+'studio/';
  await browser.start();await browser.markOnboardingSeen();
  for(const [kind,url,other,id] of [['study',study,studio,builds.study],['studio',studio,study+'#library',builds.studio],['study',study,studio,builds.study]]){
    const nav=await browser.send('Page.navigate',{url});assert.ok(!nav.errorText,`Navigation blocked: ${nav.errorText}`);
    await until(expected=>location.href===expected&&!!document.querySelector('[data-tour-target="settings"]'),[url]);
    // Study's broader scope can control the initial Studio document. Wait for
    // Studio's own controller (and correct build), not just any controller.
    await until(async(expected,build)=>{
      const worker=navigator.serviceWorker.controller;
      if(worker?.scriptURL!==expected+'sw.js')return false;
      const mod=await import(new URL(expected.includes('/studio/')?'./lib/sw-client.js':'./js/sw-client.js',expected).href);
      const current=await mod.activeBuildId();return current.state==='known'&&current.buildId===build;
    },[url,id]);
    await run(()=>/** @type {HTMLElement} */(document.querySelector('[data-tour-target="settings"]')).click());
    const info=await until((expected,build)=>{
      const main=document.querySelector('main'),link=Array.from(main?.querySelectorAll('a')||[]).find(a=>a.href===expected);
      return link&&main?.querySelector('[data-build-active]')?.textContent===build&&main?.querySelector('[data-build-latest]')?.textContent===build?{href:link.href,build,controller:navigator.serviceWorker.controller?.scriptURL}:null;
    },[other,id]);
    results.push({kind,status:'PASS',...info});console.log('PASS',kind,JSON.stringify(info));
  }
}catch(error){results.push({status:'FAIL',error:String(error.stack||error)});console.error(error);process.exitCode=1;}
finally{
  await browser.close();await new Promise(resolve=>{server.close(()=>resolve(undefined));server.closeAllConnections();});
  await mkdir('test-results',{recursive:true});await writeFile('test-results/preview-browser.json',JSON.stringify({builds,results},null,2)+'\n');
}
