// @ts-nocheck
import {setTimeout as sleep} from 'node:timers/promises';import {readFileSync} from 'node:fs';import {cut} from './source.mjs';
export async function test08(root){const rows=[];const variant='actual';const source=readFileSync(new URL('studio-actions.js',root),'utf8');const makeMutation=new Function('ctx',cut(source,'  async function commitMutation(','  function removeCases(')+'return commitMutation;');
 const {createSaveQueue,createUndoHistory}=await import(new URL("save-queue.js",root));
 for(const name of ['dirty edit survives failed mutation and autosaves','clean failed mutation stays clean','successful mutation persists previous edit','persistent write failure does not spin','manual retry after persistent failure','unrelated project saves separately']){
  const draft={id:'a',pack:{title:'Original',cases:['x','y']},files:new Map([['x',new Blob(['x'])],['y',new Blob(['y'])]])},other={id:'b',pack:{title:'Other'},files:new Map()};
  const projects=new Map([['a',draft],['b',other]]),saved=new Map([['a',structuredClone(draft.pack)],['b',structuredClone(other.pack)]]);let count=0,errors=0,failures=name==='successful mutation persists previous edit'?0:name.includes('persistent')?100:1;const statuses=[];const undo=createUndoHistory();
  const q=createSaveQueue({getProject:id=>projects.get(id),draftSummary:r=>({id:r.id}),onStatus:m=>statuses.push(m),onError:()=>errors++,delayMs:20,writeDraft:async(r,_files)=>{if(r.id==='a'){count++;if(failures-->0)throw new globalThis.DOMException('Injected quota failure','QuotaExceededError')}saved.set(r.id,structuredClone(r.pack));return 'token-'+count;}});
  const ctx={draft,saveQueue:q,caseId:'x',tab:'case',caseViews:new Map(),undo,remember:()=>undo.remember(draft),changed:()=>q.touch('a'),render(){}};const commit=makeMutation(ctx);
  if(name!=='clean failed mutation stays clean'){draft.pack.title='Typed earlier';q.touch('a')}
  if(name==='unrelated project saves separately'){other.pack.title='Other edit';q.touch('b')}
  let error=null;try{await commit(()=>{draft.pack.cases=['y'];draft.files.delete('x')})}catch(e){error=e.name}
  await sleep(100);let ok;const current=saved.get('a');
  if(name==='dirty edit survives failed mutation and autosaves')ok=error==='QuotaExceededError'&&current.title==='Typed earlier'&&current.cases.join(',')==='x,y'&&draft.files.has('x')&&!q.hasUnsaved('a')&&count===2;
  if(name==='clean failed mutation stays clean')ok=error==='QuotaExceededError'&&current.title==='Original'&&current.cases.join(',')==='x,y'&&count===1&&!q.hasUnsaved('a');
  if(name==='successful mutation persists previous edit')ok=!error&&current.title==='Typed earlier'&&current.cases.join(',')==='y'&&!draft.files.has('x')&&count===1&&!q.hasUnsaved('a');
  if(name==='persistent write failure does not spin')ok=error==='QuotaExceededError'&&current.title==='Original'&&count<=2&&q.hasUnsaved('a')&&draft.pack.title==='Typed earlier';
  if(name==='manual retry after persistent failure'){failures=0;await q.flushSaves('a');ok=saved.get('a').title==='Typed earlier'&&saved.get('a').cases.join(',')==='x,y'&&!q.hasUnsaved('a')}
  if(name==='unrelated project saves separately')ok=saved.get('b').title==='Other edit'&&!q.hasUnsaved('b');
  rows.push({qa:"QA-08",variant,scenario:name,passed:ok,error,count,errors,saved:saved.get('a'),dirty:q.hasUnsaved('a'),other:saved.get('b')});q.clearTimer('a');q.clearTimer('b');
 }
return rows;
}
