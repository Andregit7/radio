// Run the maintained checks page in a fresh Chrome profile and origin.
import assert from 'node:assert/strict';
import {Browser} from './chrome-browser.mjs';
import {mkdtempSync,mkdirSync,writeFileSync,readFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath,pathToFileURL} from 'node:url';
const root=fileURLToPath(new URL('../',import.meta.url));
const sleep=ms=>new Promise(resolve=>setTimeout(resolve,ms));
// Poll from Node; never keep a CDP Runtime.evaluate promise alive for a whole suite.
export async function pollChecks(read,{expected,timeout=150000,interval=250,now=Date.now,pause=sleep,onProgress=_state=>{}}){
 const end=now()+timeout;let last=null;
 do{
  const state=await read();
  if(JSON.stringify(state)!==JSON.stringify(last)){onProgress(state);last=state;}
  if(state.status==='failed'||state.text.includes('✗'))throw Error('Checks page reported failure: '+JSON.stringify(state));
  if(state.status==='passed'&&!state.disabled){
   assert.equal(state.text.match(/^✓ /gm)?.length??0,expected,'Unexpected number of completed checks');
   assert.match(state.text,new RegExp(`(?:^|\\n)${expected} verificări trecute\\.`));
   return state;
  }
  await pause(interval);
 }while(now()<end);
 throw Error('Checks page deadline exceeded; last observed state: '+JSON.stringify(last));
}
async function main(){
 const address=process.argv.find(a=>a.startsWith('--study='))?.slice(8);
 assert.match(address??'',/^http:\/\/127\.0\.0\.1:\d+\/$/,'Disposable loopback origin required');
 const expected=[...readFileSync(join(root,'dist/checks/browser.js'),'utf8').matchAll(/await check\('/g)].length;
 assert.equal(expected,20,'Unexpected changes to maintained check inventory');
 const browser=new Browser(0,mkdtempSync(join(tmpdir(),'radioeasy-checks-page-')));
 /** @type {{expected:number,passed:boolean,observations:Array<object>,errors:string[],result?:object,error?:string,phase?:string}} */
 const evidence={expected,passed:false,observations:[],errors:[]};let phase='start';
 const snapshot=`(()=>{const b=document.getElementById('run'),o=document.getElementById('results');return {url:location.href,ready:document.readyState,exists:!!b&&!!o,disabled:b?.disabled??false,status:o?.dataset.status??'',current:o?.dataset.current??'',text:o?.textContent??''};})()`;
 try{
  await browser.start();phase='navigate';await browser.goto(address+'checks.html');
  phase='ready';const initial=await browser.evaluate(snapshot);assert.ok(initial.exists,JSON.stringify(initial));
  assert.equal(initial.url,address+'checks.html');assert.equal(initial.disabled,false);
  phase='click';await browser.evaluate(`(()=>{document.getElementById('run').click();return true;})()`);
  phase='poll';evidence.result=await pollChecks(()=>browser.evaluate(snapshot),{expected,onProgress:state=>{
   evidence.observations.push({at:new Date().toISOString(),...state});console.log('CHECKS PROGRESS',state.status||'not started',state.current,state.text.match(/^✓ /gm)?.length??0);
  }});
  assert.equal(browser.logs.length,0,'Browser errors: '+browser.logs.join('; '));
  evidence.passed=true;console.log('PASS maintained checks.html:',expected,'checks');
 }catch(error){evidence.error=error.stack;evidence.phase=phase;console.error('FAIL maintained checks.html',phase,error.stack);process.exitCode=1;}
 finally{evidence.errors=[...browser.logs];await browser.close();mkdirSync(join(root,'test-results'),{recursive:true});writeFileSync(join(root,'test-results/checks-page.json'),JSON.stringify(evidence,null,2));}
}
if(import.meta.url===pathToFileURL(process.argv[1]).href)await main();
