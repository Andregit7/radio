// @ts-nocheck
import {readFileSync} from 'node:fs';
import {setImmediate} from 'node:timers';
import {cut} from './source.mjs';
// Deliberate in-memory IDB interface substitute. Transaction work is isolated
// and committed atomically, on a later task, unless abort() is requested.
const names=['drafts','assets','summaries','meta'];
class FixtureDB {
 constructor(){this.data=Object.fromEntries(names.map(n=>[n,new Map()]));this.failPut=null}
 transaction(stores,mode='readonly'){
  const db=this;let aborted=false,pending=0,complete=false,timer=null;
  const copy=Object.fromEntries(names.map(n=>[n,new Map([...db.data[n]].map(([k,v])=>[k,structuredClone(v)]))]));
  const tx={error:null,abort(){if(complete||aborted)throw Error('inactive');aborted=true;clearTimeout(timer);setImmediate(()=>tx.onabort?.());},objectStore(n){
   const map=copy[n],key=k=>JSON.stringify(k),putKey=(v,k)=>n==='assets'?[v.draftId,v.path]:n==='meta'?k:v.id;
   const op=fn=>{if(aborted||complete)throw Error('inactive');pending++;clearTimeout(timer);const req={};setImmediate(()=>{if(aborted)return;try{req.result=structuredClone(fn());req.onsuccess?.()}catch(e){req.error=e;req.onerror?.();}finally{pending--;schedule()}});return req};
   return {get:k=>op(()=>map.get(key(k))),getKey:k=>op(()=>map.has(key(k))?k:undefined),getAll:()=>op(()=>[...map.values()]),put(v,k){if(db.failPut===n){db.failPut=null;throw new globalThis.DOMException('Injected quota failure','QuotaExceededError')}return op(()=>{const id=putKey(v,k);map.set(key(id),structuredClone(v));return id})},delete:k=>op(()=>map.delete(key(k))),index(_i){return {getAll:id=>op(()=>[...map.values()].filter(v=>v.draftId===id)),getAllKeys:id=>op(()=>[...map.values()].filter(v=>v.draftId===id).map(v=>[v.draftId,v.path])),openKeyCursor(){return op(()=>null)}}}}
  }};
  function schedule(){if(aborted||complete||pending)return;clearTimeout(timer);timer=setTimeout(()=>{if(aborted||complete||pending)return;complete=true;if(mode==='readwrite')db.data=copy;tx.oncomplete?.()},0)}
  schedule();return tx;
 }
}
const scenarios=['stale chooser after other tab saves','stale chooser after delete and re-create','active dirty draft conflicts with other tab','current chooser delete','active local edit flushed then delete','fresh locally autosaved chooser delete','already deleted by other tab','ordinary concurrent writes','aborted write atomic rollback','undo preserves files'];
export async function test04(root){ const rows=[];const variant='actual';
 const s=await import(new URL('draft-storage.js',root));const q=await import(new URL('save-queue.js',root));const source=readFileSync(new URL('studio-actions.js',root),'utf8');const makeDelete=new Function('eraseDraft','return function(ctx,confirmDestructive){const db=()=>ctx.db;const skipDeleteKeys={draft:"delete"};const toast=()=>{};'+cut(source,'  async function deleteDraft(','  async function addImage(')+'return deleteDraft;}')(s.eraseDraft);
 for(const scenario of scenarios){
  const db=new FixtureDB();const inspect=async id=>{let r=await s.loadDraft(db,id);return r?{title:r.pack.title,bytes:[...new Uint8Array(await r.files[0].blob.arrayBuffer())],token:r.storageToken}:null};
  const save=async(id,title,byte)=>{let r=await s.loadDraft(db,id);let old=new Map(r?.files.map(x=>[x.path,x.blob])||[]);let f=new Map([['image.png',new Blob([new Uint8Array([byte])])]]);return s.writeDraft(db,{id,storageToken:r?.storageToken,pack:{title,revision:'1'},updatedAt:Date.now()},f,old)};
  await save('a','Original',1);await save('b','Other',7);
  async function tab(){let ctx={db,drafts:await s.listDraftSummaries(db),draft:null,projects:new Map(),selectedDraftId:'a',scrollMemory:new Map(),undo:q.createUndoHistory(),render(){}};ctx.saveQueue=q.createSaveQueue({getProject:id=>ctx.projects.get(id),writeDraft:(r,f,p,o)=>s.writeDraft(db,r,f,p,true,o),draftSummary:s.draftSummary,onSavedSummary:e=>{ctx.drafts=[...ctx.drafts.filter(x=>x.id!==e.id),e]},delayMs:10000});const deleteDraft=makeDelete(ctx,async()=>true);ctx.open=async id=>{let r=await s.loadDraft(db,id);let f=new Map(r.files.map(x=>[x.path,x.blob]));ctx.draft={...r,files:f,savedFiles:new Map(f)};ctx.projects.set(id,ctx.draft);ctx.saveQueue.markClean(id,true)};ctx.del=async entry=>{try{await deleteDraft(entry);return 'deleted'}catch(e){return e.code||e.name}};ctx.entry=()=>ctx.drafts.find(x=>x.id==='a');return ctx}
  const a=await tab(), b=await tab();let entry=a.entry(), outcome, row,ok;
  const check=(r,title,byte)=>r?.title===title&&r.bytes[0]===byte;
  switch(scenario){
   case scenarios[0]:await save('a','Newer',2);outcome=await a.del(entry);row=await inspect('a');ok=outcome==='DRAFT_CONFLICT'&&check(row,'Newer',2);break;
   case scenarios[1]:await b.del(b.entry());await save('a','Recreated',3);outcome=await a.del(entry);row=await inspect('a');ok=outcome==='DRAFT_CONFLICT'&&check(row,'Recreated',3);break;
   case scenarios[2]:await a.open('a');await save('a','Other tab',4);a.draft.pack.title='Unsaved here';a.saveQueue.touch('a');outcome=await a.del(entry);row=await inspect('a');ok=outcome==='DRAFT_CONFLICT'&&check(row,'Other tab',4)&&a.draft?.pack.title==='Unsaved here';break;
   case scenarios[3]:outcome=await a.del(entry);row=await inspect('a');ok=outcome==='deleted'&&!row;break;
   case scenarios[4]:await a.open('a');a.draft.pack.title='My local edit';a.saveQueue.touch('a');outcome=await a.del(entry);row=await inspect('a');ok=outcome==='deleted'&&!row;break;
   case scenarios[5]:await a.open('a');a.draft.pack.title='Autosaved';a.saveQueue.touch('a');await a.saveQueue.flushSaves('a');entry=a.entry();a.projects.clear();a.draft=null;outcome=await a.del(entry);row=await inspect('a');ok=outcome==='deleted'&&!row;break;
   case scenarios[6]:await b.del(b.entry());outcome=await a.del(entry);row=await inspect('a');ok=outcome==='DRAFT_CONFLICT'&&!row;break;
   case scenarios[7]:await a.open('a');await b.open('a');a.draft.pack.title='Winner';a.saveQueue.touch('a');await a.saveQueue.flushSaves('a');b.draft.pack.title='Loser';b.saveQueue.touch('a');try{await b.saveQueue.flushSaves('a');outcome='saved'}catch(e){outcome=e.code}row=await inspect('a');ok=outcome==='DRAFT_CONFLICT'&&check(row,'Winner',1);break;
   case scenarios[8]:{let before=await inspect('a');db.failPut='summaries';try{await save('a','Failed write',8);outcome='saved'}catch(e){outcome=e.name}row=await inspect('a');ok=outcome==='QuotaExceededError'&&JSON.stringify(row)===JSON.stringify(before);break}
   case scenarios[9]:await a.open('a');a.undo.remember(a.draft);a.draft.pack.title='Changed';a.draft.files.clear();a.undo.restore(a.draft);a.saveQueue.touch('a');await a.saveQueue.flushSaves('a');outcome='restored';row=await inspect('a');ok=check(row,'Original',1);break;
  }
  const other=await inspect('b');ok=Boolean(ok&&check(other,'Other',7));rows.push({qa:"QA-04",variant,scenario,outcome,stored:row,other,passed:ok});for(const tab of [a,b])tab.saveQueue.clearTimer('a');
 }
return rows;
}
