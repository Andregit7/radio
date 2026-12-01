// @ts-nocheck
// Actual Studio actions and save queue; deterministic storage boundary fault,
// not IndexedDB or native UI verification.
import test from 'node:test';
import assert from 'node:assert/strict';
import {createSaveQueue, createUndoHistory} from '../studio/save-queue.js';

// Model the supported preference to skip the image deletion confirmation.
Object.assign(globalThis, {
  localStorage: {getItem: () => 'off'},
  matchMedia: () => Object.assign(new EventTarget(), {matches:false}),
  document: Object.assign(new EventTarget(), {documentElement:{dataset:{},toggleAttribute(){}},querySelector:()=>null,querySelectorAll:()=>[],getElementById:()=>null}),
  window: new EventTarget(),
});
const {createStudioActions}=await import('../studio/studio-actions.js');
function deferred() {
  let resolve;
  const promise = new Promise(done => {resolve=done;});
  return {promise,resolve};
}
function fixture(t) {
  const files = new Map([['images/a.png',new Blob(['A'])],['images/b.png',new Blob(['B'])]]);
  const draft = {id:'draft',storageToken:'initial',pack:{title:'Original',cases:[{id:'case',title:'Case',images:[{id:'a',path:'images/a.png'},{id:'b',path:'images/b.png'}],annotations:[]}]},files,savedFiles:new Map(files)};
  const before = {pack:structuredClone(draft.pack),files:new Map(files)};
  let stored = before, failAt = 0;
  const firstStarted=deferred(),firstRelease=deferred(),writes=[];
  const undo=createUndoHistory(),statuses=[];
  const queue=createSaveQueue({getProject:()=>draft,draftSummary:record=>({id:record.id,title:record.pack.title}),delayMs:60000,
    onStatus:message=>statuses.push(message),
    writeDraft:async(record,snapshot)=>{
      const image={pack:structuredClone(record.pack),files:new Map(snapshot)};
      writes.push({title:image.pack.title,paths:[...snapshot.keys()]});
      if(writes.length===1){firstStarted.resolve();await firstRelease.promise;}
      if(writes.length===failAt){throw new globalThis.DOMException('Injected storage failure','QuotaExceededError');}
      stored=image;
      return 'token-'+writes.length;
    }});
  t.after(()=>queue.clearTimer(draft.id));
  const ctx={draft,saveQueue:queue,undo,caseId:'case',tab:'case',caseViews:new Map(),canLeaveCase:()=>true,
    currentCase:()=>draft.pack.cases[0],caseView:()=>({}),remember:()=>undo.remember(draft),changed:()=>queue.touch(draft.id),render:()=>{}};
  const actions=createStudioActions(ctx);
  const snapshot=()=>({liveTitle:draft.pack.title,storedTitle:stored.pack.title,
    liveImages:draft.pack.cases[0].images.map(row=>row.id),storedImages:stored.pack.cases[0].images.map(row=>row.id),
    liveAssets:[...draft.files.keys()],storedAssets:[...stored.files.keys()],dirty:queue.hasUnsaved(draft.id),writes:[...writes]});
  return {draft,queue,actions,firstStarted,firstRelease,snapshot,fail:ordinal=>{failAt=ordinal;},writes,statuses,undo};
}

test('QA-08b a later failed autosave cannot roll back an already committed image deletion or discard a later title edit',async t=>{
  const f=fixture(t);
  const operation=f.actions.deleteImage('a');
  await f.firstStarted.promise;
  // The actual deletion's storage write is pending. An independent edit occurs
  // before that transaction reports completion, exactly as with a slow store.
  f.draft.pack.title='Typed during deletion';f.queue.touch(f.draft.id);
  // Fail only the next generation, not the deletion's first commit.
  f.fail(2);f.firstRelease.resolve();
  const result=await Promise.allSettled([operation]);
  const next=await Promise.allSettled([f.queue.flushSaves(f.draft.id)]);
  const observed=f.snapshot();
  console.log('QA-08b observation',JSON.stringify({result:result[0].status,next:next[0].status,observed}));
  assert.equal(result[0].status,'fulfilled');
  assert.deepEqual(observed.liveImages,['b']);
  assert.deepEqual(observed.storedImages,['b']);
  assert.equal(observed.liveTitle,'Typed during deletion');
  assert.equal(observed.storedTitle,'Original');
  assert.equal(next[0].status,'rejected');
  assert.equal(observed.dirty,true);
  await f.queue.flushSaves(f.draft.id);
  const final=f.snapshot();
  assert.equal(final.storedTitle,'Typed during deletion');
  assert.deepEqual(final.storedAssets,['images/b.png']);
  assert.equal(final.dirty,false);
});

test('QA-08b control: deletion write failure restores the original metadata and files',async t=>{
  const f=fixture(t);
  const operation=f.actions.deleteImage('a');
  await f.firstStarted.promise;
  f.fail(1);f.firstRelease.resolve();
  await assert.rejects(operation,/Injected storage failure/);
  const observed=f.snapshot();
  assert.deepEqual(observed.liveImages,['a','b']);
  assert.deepEqual(observed.storedImages,['a','b']);
  assert.deepEqual(observed.liveAssets,observed.storedAssets);
  assert.equal(observed.dirty,false);
});
test('QA-08b control: successful deletion and later edit both survive an explicit flush',async t=>{
  const f=fixture(t);
  const operation=f.actions.deleteImage('a');
  await f.firstStarted.promise;
  f.draft.pack.title='Typed during deletion';f.queue.touch(f.draft.id);
  f.firstRelease.resolve();
  await operation;await f.queue.flushSaves(f.draft.id);
  const observed=f.snapshot();
  assert.equal(observed.storedTitle,'Typed during deletion');
  assert.deepEqual(observed.liveImages,['b']);
  assert.deepEqual(observed.storedImages,['b']);
  assert.deepEqual(observed.storedAssets,['images/b.png']);
  assert.equal(observed.dirty,false);
});
