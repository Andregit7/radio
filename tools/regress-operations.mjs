/* global importCandidate, restoreJson, waitFor, decision, confirmReplacement */
// @ts-nocheck
import assert from 'node:assert/strict';

export async function operationChecks(browser,second,{study,pack,png}){
  const run=(tab,fn,...args)=>tab.evaluate('('+fn.toString()+')(...'+JSON.stringify(args)+')');
  await browser.goto(study+'#settings');
  await run(browser,async(pack,png)=>{
    const {archiveJob}=await import('./js/archive.js');
    const bytes=Uint8Array.from(atob(png),c=>c.charCodeAt(0));
    const {blob}=await archiveJob('write',{files:[{name:'pack.json',data:JSON.stringify(pack)},{name:'images/test.png',data:bytes}]});
    window.importCandidate=()=>sendFile('pack-input',new File([blob],'replacement.study.zip'));
    function sendFile(inputId,file){
      const input=document.getElementById(inputId),transfer=new DataTransfer();
      transfer.items.add(file);input.files=transfer.files;input.dispatchEvent(new Event('change',{bubbles:true}));
    }
    const backup={format:'radiology-learning-backup',version:1,createdAt:42,packs:[],progress:{},selfAssessments:{},visited:[],bookmarks:['ops|restore']};
    window.restoreJson=()=>sendFile('backup-input',new File([JSON.stringify(backup)],'ops.json'));
    window.waitFor=async fn=>{
      for(let i=0;i<100;i++){const result=fn();if(result)return result;await new Promise(resolve=>setTimeout(resolve,50));}
      throw Error('Operation timeout: '+fn);
    };
    window.decision=()=>[...document.querySelectorAll('dialog[open]')].find(d=>d.getAttribute('aria-label')==='Înlocuiește pachetul?');
    window.confirmReplacement=()=>[...decision().querySelectorAll('button')].find(b=>b.textContent==='Înlocuiește');
    window.packPuts=0;const put=IDBObjectStore.prototype.put;
    IDBObjectStore.prototype.put=function(value,...rest){if(this.name==='packs' && value.id===pack.id)window.packPuts++;return put.call(this,value,...rest);};
    HTMLAnchorElement.prototype.click=function(){if(this.download)window.downloads=(window.downloads || 0)+1;};
  },pack,png);
  const conflict=await run(browser,async()=>{
    importCandidate();await waitFor(decision);
    const original=decision();restoreJson();
    const store=await import('./js/storage.js');
    return {same:original===decision(),restored:(await store.getMeta('bookmarks',[])).includes('ops|restore')};
  });
  assert.deepEqual(conflict,{same:true,restored:false});
  const other=await run(second,async(pack)=>{
    const {validateFiles}=await import('./js/schema.js'),store=await import('./js/storage.js');
    const canvas=document.createElement('canvas');canvas.width=canvas.height=8;
    const ctx=canvas.getContext('2d');ctx.fillStyle='blue';ctx.fillRect(0,0,8,8);
    const blob=await new Promise(r=>canvas.toBlob(r,'image/png')),bytes=new Uint8Array(await blob.arrayBuffer());
    pack.revision='8.0.0';
    const candidate=await validateFiles(new Map([['pack.json',new TextEncoder().encode(JSON.stringify(pack))],['images/test.png',bytes]]));
    await store.installPacks([candidate]);
    return {token:(await store.listPacks()).find(p=>p.id===pack.id).token,bytes:[...bytes]};
  },pack);
  const persisted=await run(browser,async(id)=>{
    confirmReplacement().click();await waitFor(()=>!document.querySelector('dialog[open]'));
    const store=await import('./js/storage.js'),row=(await store.listPacks()).find(p=>p.id===id);
    return {token:row.token,bytes:[...new Uint8Array(await (await store.assetBlob(row,'images/test.png')).arrayBuffer())]};
  },pack.id);
  assert.deepEqual(persisted,other);
  // A different personal identity uses the same fixture and avoids reloading
  // the held page. First install is expected absent.
  const commits=await run(browser,async(pack,png)=>{
    const {archiveJob}=await import('./js/archive.js');
    pack.id='ops-new';
    const {blob}=await archiveJob('write',{files:[{name:'pack.json',data:JSON.stringify(pack)},
      {name:'images/test.png',data:Uint8Array.from(atob(png),c=>c.charCodeAt(0))}]});
    let puts=0;const original=IDBObjectStore.prototype.put;
    IDBObjectStore.prototype.put=function(value,...rest){if(this.name==='packs' && value.id===pack.id)puts++;return original.call(this,value,...rest);};
    function upload(){const input=document.getElementById('pack-input'),dt=new DataTransfer();dt.items.add(new File([blob],'ops.zip'));input.files=dt.files;input.dispatchEvent(new Event('change'));}
    upload();await waitFor(()=>puts===1 && !document.querySelector('dialog[open]'));
    upload();const old=await waitFor(decision);
    [...old.querySelectorAll('button')].find(b=>b.textContent==='Renunță').click();upload();
    await waitFor(()=>decision() && decision()!==old);
    const button=confirmReplacement();button.click();button.click();
    await waitFor(()=>!document.querySelector('dialog[open]'));
    return puts;
  },pack,png);
  assert.equal(commits,2);
  const overlap=await run(browser,async()=>{
    location.hash='settings';
    const full=()=>[...document.querySelectorAll('button')].find(b=>b.textContent==='Salvează tot, cu imagini');
    await waitFor(full);
    const post=Worker.prototype.postMessage;
    let resumeWrite,zipWrites=0;
    Worker.prototype.postMessage=function(msg,...rest){
      if(msg.action==='write'){zipWrites++;resumeWrite=()=>post.call(this,msg,...rest);return;}
      return post.call(this,msg,...rest);
    };
    const store=await import('./js/storage.js');
    try{
      full().click();await waitFor(()=>resumeWrite);restoreJson();
      const jsonBlocked=!(await store.getMeta('bookmarks',[])).includes('ops|restore');
      resumeWrite();await waitFor(()=>!document.querySelector('dialog[open]'));
      const read=File.prototype.arrayBuffer;let resumeRead;
      File.prototype.arrayBuffer=function(){if(this.name==='ops.json')return new Promise(resolve=>{resumeRead=()=>resolve(read.call(this));});return read.call(this);};
      try{
        restoreJson();await waitFor(()=>resumeRead);full().click();
        resumeRead();await waitFor(()=>!document.querySelector('dialog[open]'));
        return {jsonBlocked,zipWrites,restored:(await store.getMeta('bookmarks',[])).includes('ops|restore')};
      }finally{File.prototype.arrayBuffer=read;}
    }finally{Worker.prototype.postMessage=post;}
  });
  assert.deepEqual(overlap,{jsonBlocked:true,zipWrites:1,restored:true});
  return {conflict,commits,overlap,otherTabBytes:other.bytes.length};
}
