// @ts-nocheck
// Historical assertions; actual source only, controlled substitutes.
// Reconstructed from the second-pass executed source-level probes.
import { cut, clean, report } from './source.mjs';
const deferred=()=>{let resolve;const promise=new Promise(r=>resolve=r);return {promise,resolve}};
export async function test05(source,variant){
 const s=source('js/sw-client.js');const make=new Function(clean(s)+'\nreturn createSwUpdater;')();const rows=[];
 for(const scenario of ['late dirty edit','late unfinished session','late flush failure','ordinary force refresh','initial guard','guard changes during initial flush','initial flush failure','concurrent controllerchange']){
  let dirty=false,committed='initial',value='initial',can=true,flushCount=0,reloadCount=0,blocked=0,errors=0,resets=0,lateFail=false;
  const resetGate=deferred(),resetEntered=deferred(),flushGate=deferred(),flushEntered=deferred();
  const cachesStorage={async keys(){return ['radioeasy-shell:old','other-cache']},async delete(_name){resets++;resetEntered.resolve();await resetGate.promise;return true}};
  const beforeActivate=async()=>{flushCount++;if(scenario==='initial flush failure'||lateFail)throw Error('save failed');if(scenario==='guard changes during initial flush'||scenario==='concurrent controllerchange'){flushEntered.resolve();await flushGate.promise;}committed=value;dirty=false};
  const updater=make({canTransition:()=>can,beforeActivate,onReload:()=>{reloadCount++},onBlocked:()=>blocked++,onFlushError:()=>errors++,serviceWorker:null,cachesStorage,secureContext:false,baseURI:'https://example.test/'});
  let result,pass;
  if(scenario==='initial guard'){can=false;result=await updater.forceRefresh();pass=!result&&reloadCount===0&&flushCount===0&&blocked===1;}
  else if(scenario==='guard changes during initial flush'){const run=updater.forceRefresh();await flushEntered.promise;can=false;flushGate.resolve();result=await run;pass=!result&&reloadCount===0&&resets===0&&blocked===1;}
  else if(scenario==='initial flush failure'){result=await updater.forceRefresh();pass=!result&&errors===1&&reloadCount===0&&resets===0;}
  else if(scenario==='concurrent controllerchange'){const a=updater.updateTransition('controllerchange');await flushEntered.promise;const b=updater.updateTransition('controllerchange');flushGate.resolve();result=await Promise.all([a,b]);pass=result.every(x=>x==='reloaded')&&flushCount===1&&reloadCount===1;}
  else {const run=updater.forceRefresh();await resetEntered.promise;
   if(scenario==='late dirty edit'){value='new unsaved title';dirty=true}
   if(scenario==='late unfinished session')can=false;
   if(scenario==='late flush failure'){value='new unsaved title';dirty=true;lateFail=true;}
   resetGate.resolve();result=await run;
   if(scenario==='late dirty edit')pass=result&&committed===value&&!dirty&&reloadCount===1;
   else if(scenario==='late unfinished session')pass=!result&&reloadCount===0&&blocked===1;
   else if(scenario==='late flush failure')pass=!result&&reloadCount===0&&errors===1&&dirty;
   else pass=result&&reloadCount===1&&resets===1&&committed===value;
  }
  rows.push(report('QA-05',variant,scenario,pass,{result,committed,dirty,flushCount,reloadCount,blocked,errors,resets}));
 }
 return rows;
}

export async function test06(source,variant){
 const raw=source('js/storage.js');const st=raw;
 const a=new Function(clean(source('js/schema.js'))+'\n'+clean(cut(st,'const LEARNING_FIELDS=','// Rewrites only keys'))+'\nconst validNoteScore=s=>Number.isInteger(s)&&s>=0&&s<=10;\nreturn {validateLearning,mergeCollections,emptyLearning};')();
 const empty=a.emptyLearning,backup=learning=>({format:'radiology-learning-backup',version:1,createdAt:1700000000000,packs:[],...learning});
 const grade=(lastAt=100)=>({attempts:1,correct:1,streak:1,lapses:0,intervalDays:1,dueAt:lastAt+86400000,lastAt,lastCorrect:true,signature:'qa'});
 const self=()=>({...grade(),identified:1,total:1,selfAssessed:true,scores:[{id:'note',score:10}]});
 const make=(name,start,n,override)=>{const l=empty();if(name==='bookmarks'||name==='visited')l[name]=Array.from({length:n},(_,i)=>`qa|c${i+start}`);else l[name]=Object.fromEntries(Array.from({length:n},(_,i)=>[`qa|${name==='progress'?'diagnosis':'interpretation'}:c${i+start}|${name==='progress'?'catalogue':'interpretation'}`,override||(name==='progress'?grade():self())]));return l;};
 const scs=[...['bookmarks','visited','progress','selfAssessments'].flatMap(name=>[{name:`${name}: disjoint union above cap`,field:name,start:10000,a:10001,b:10001,valid:false},{name:`${name}: inclusive cap`,field:name,start:10000,a:10000,b:10000,valid:true},{name:`${name}: overlapping union at cap`,field:name,start:5000,a:15000,b:15000,valid:true}]),{name:'newer grade wins',field:'progress',start:0,a:1,b:1,valid:true,grade:grade(200)}];
 const rows=[];for(const sc of scs){let inValid=false,mergedAccepted=false,exportAccepted=false,error=null,count=null,gradeTime=null;
  try{const current=a.validateLearning(backup(make(sc.field,0,sc.a)));const incoming=a.validateLearning(backup(make(sc.field,sc.start,sc.b,sc.grade)));inValid=true;const m=a.mergeCollections(current,incoming);mergedAccepted=true;count=Array.isArray(m[sc.field])?m[sc.field].length:Object.keys(m[sc.field]).length;gradeTime=sc.grade?Object.values(m.progress)[0].lastAt:null;a.validateLearning(backup(m));exportAccepted=true;}catch(e){error=e.message;}
  const pass=inValid&&(sc.valid?(mergedAccepted&&exportAccepted&&(!sc.grade||gradeTime===200)):(!mergedAccepted&&error?.startsWith('Progresul combinat')));
  rows.push(report('QA-06',variant,sc.name,pass,{inValid,mergedAccepted,exportAccepted,count,gradeTime,error}));
 }
 return rows;
}

export async function test07(source,variant){
 const raw=source('js/storage.js'),praw=source('js/study-practice.js');const st=raw,pr=praw;
 // Same source boundaries as the conversation probe. No native IndexedDB is claimed.
 const base=[cut(st,'const MAX_RESTORED_SLOT=','let database'),cut(st,'function collect(','function migrateHostedPacks('),cut(st,'const CLEARED_LEARNING_KEYS=','export async function assetBlob('),cut(st,'function stampLegacyGrades(','const LEARNING_FIELDS='),cut(st,'function applyPatch(','export async function toggleBookmark('),cut(pr,'export async function commitSession(','export function attemptRecord(')].join('\n');
 const harness=`
let data,counter=0;
const crypto={randomUUID:()=> 'generated-token-'+(++counter)};
const requireThat=(c,m)=>{if(!c)throw Error(m)};
const IDBKeyRange={bound:(a,b)=>({a,b})};
const coursePackId=id=>'~course:'+id;
function isRestoredPackId(){return true}
const openDatabase=async()=>({transaction(stores,mode){
 const copy=Object.fromEntries(Object.entries(data).map(([k,v])=>[k,new Map(v)]));let pending=0,ended=false,scheduled=false,aborted=false;
 const tx={abort(){if(ended||aborted)throw Error('closed');aborted=true;Promise.resolve().then(()=>tx.onabort?.());},objectStore(n){
  const map=copy[n];const op=fn=>{if(ended||aborted)throw Error('closed');pending++;const req={};Promise.resolve().then(()=>{if(aborted)return;try{req.result=fn();req.onsuccess?.()}catch(e){req.error=e;req.onerror?.();tx.abort()}finally{pending--;schedule()}});return req};
  return {get:k=>op(()=>map.get(k)),getAll:()=>op(()=>[...map.values()]),getAllKeys:()=>op(()=>[...map.keys()]),put:(v,k)=>op(()=>map.set(k??v.id??v.key,v)),delete:k=>op(()=>{if(typeof k==='object'){for(const key of map.keys())if(key>=k.a&&key<=k.b)map.delete(key)}else map.delete(k)})};
 }};
 function schedule(){if(ended||aborted||pending||scheduled)return;scheduled=true;Promise.resolve().then(()=>{scheduled=false;if(pending||aborted||ended)return;ended=true;if(mode==='readwrite')data=copy;tx.oncomplete?.()});}
 schedule();return tx;
}});
const reset=()=>{data={packs:new Map([['a',{id:'a',token:'original-token-a',pack:{id:'a',revision:'1'}}],['b',{id:'b',token:'original-token-b',pack:{id:'b',revision:'1'}}]]),assets:new Map(),meta:new Map([['activeId','a'],['sessionRevision',0]])};};
const state=()=>({packs:[...data.packs.values()],sessionRevision:0,session:null,progress:{},selfAssessments:{}});
const next=()=>({packId:'a',revision:'1',finished:false,index:0,questions:[{id:'q'}],answers:[]});
return {reset,state,next,commitSession,writeSession,readSession,clearLearning,removePack,installPacks,read:()=>({packA:data.packs.get('a')?.token,packB:data.packs.get('b')?.token,progress:data.meta.get('progress'),session:data.meta.get('session')||null,revision:data.meta.get('sessionRevision')})};`;
 const a=new Function(clean(base)+harness)(),rows=[];
 for(const scenario of ['stale start after deletion','stale start after same-revision replacement','stale start after new-revision replacement','unrelated pack removed','ordinary session start','stale answer after reset','stale answer after active pack removal','stale answer after other tab writes','normal grade commit','clear session without pack']){
  a.reset();const state=a.state(),record=state.packs[0],next=a.next();let error=null;
  try{
   if(scenario==='stale start after deletion')await a.removePack(record,record.token);
   if(scenario.includes('replacement'))await a.installPacks([{pack:{id:'a',revision:scenario.includes('same')?'1':'2'},blobs:[],total:0}],null,null,{expectedToken:record.token});
   if(scenario==='unrelated pack removed')await a.removePack(state.packs[1],state.packs[1].token);
   if(scenario.startsWith('stale answer')||scenario==='normal grade commit'||scenario==='clear session without pack'){
    await a.commitSession(state,next);
    if(scenario==='stale answer after reset')await a.clearLearning();
    if(scenario==='stale answer after active pack removal')await a.removePack(record,record.token);
    if(scenario==='stale answer after other tab writes')await a.writeSession({...next,index:1},{expectedRevision:1,expectedPackToken:record.token});
    if(scenario==='clear session without pack'){await a.removePack(record,record.token);const rev=(await a.readSession()).revision;await a.writeSession(null,{expectedRevision:rev});}
    else await a.commitSession(state,{...next,index:1},{collection:'progress',key:'a|q|catalogue',record:old=>({attempts:(old?.attempts||0)+1})});
   }else await a.commitSession(state,next);
  }catch(e){error=e.message;}
  const result=a.read(),expectedReject=scenario.startsWith('stale');
  const pass=expectedReject?Boolean(error&&/modificat|schimbat/.test(error)&&!result.progress):!error&&(scenario==='clear session without pack'?!result.session:scenario==='normal grade commit'?result.progress?.['a|q|catalogue']?.attempts===1:result.session?.packId==='a');
  rows.push(report('QA-07',variant,scenario,pass,{error,result}));
 }
 return rows;
}
