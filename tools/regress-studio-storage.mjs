/* global metrics */
// @ts-nocheck
import assert from 'node:assert/strict';

// Runs after Study has seeded its validated saturated pack. Never use a real user profile.
export async function studioStorageChecks(browser,{study,studio,healthy,png}){
  const page=(fn,...args)=>browser.evaluate('('+fn.toString()+')(...'+JSON.stringify(args)+')');
  await browser.goto(study);
  const legacy=await page(async()=>(await (await import('./js/storage.js')).listPacks()).find(p=>p.id==='legacy.saturated').pack);
  // Seed an actual v1 database before loading the Studio entry point.
  await browser.goto(studio+'manifest.webmanifest');
  await page(async(healthy,legacy,png)=>{
    const result=req=>new Promise((resolve,reject)=>{req.onsuccess=()=>resolve(req.result);req.onerror=()=>reject(req.error);});
    await result(indexedDB.deleteDatabase('radioeasy-studio-v1'));
    const request=indexedDB.open('radioeasy-studio-v1',1);
    request.onupgradeneeded=()=>{request.result.createObjectStore('drafts',{keyPath:'id'});request.result.createObjectStore('meta');};
    const db=await result(request),tx=db.transaction('drafts','readwrite');
    const blob=new Blob([Uint8Array.from(atob(png),c=>c.charCodeAt(0))],{type:'image/png'});
    healthy.cases[0].images.push({...healthy.cases[0].images[0],id:'second',path:'images/second.png'});
    for(const pack of [healthy,legacy]){
      tx.objectStore('drafts').put({id:pack.id,pack,updatedAt:42,files:pack.cases[0].images.map(i=>({path:i.path,blob}))});
    }
    await new Promise((resolve,reject)=>{tx.oncomplete=resolve;tx.onabort=()=>reject(tx.error);});db.close();
  },healthy,legacy,png);
  const instrument=await browser.send('Page.addScriptToEvaluateOnNewDocument',{source:`(()=>{
    window.metrics={draftReads:0,assetReads:[],puts:0,deletes:0};
    for(const [prototype,methods] of [[IDBObjectStore.prototype,['get','getAll','openCursor','put','delete']],[IDBIndex.prototype,['get','getAll','openCursor']]]){
      for(const method of methods){const original=prototype[method];prototype[method]=function(...args){
        const store=this.objectStore?.name || this.name;
        if(store==='assets'){
          if(method==='put'){metrics.puts++;if(window.abortMigration)throw Error('migration fault');}
          else if(method==='delete')metrics.deletes++;
          else metrics.assetReads.push(args[0] ?? '*');
        }
        if(store==='drafts' && ['get','getAll','openCursor'].includes(method))metrics.draftReads++;
        return original.apply(this,args);
      };}
    }
  })()`});
  const wait=async selector=>{
    for(let i=0;i<60;i++){
      if(await page(s=>Boolean(document.querySelector(s)),selector))return;
      await new Promise(r=>setTimeout(r,100));
    }
    throw Error('Missing '+selector);
  };
  const click=async label=>page(text=>{
    const node=[...document.querySelectorAll('button')].find(b=>b.textContent.trim()===text);
    if(!node)throw Error('Missing '+text);node.click();
  },label);
  const choose=async title=>{
    await click('Pachete salvate');await wait('.studio-draft-choice');
    await page(text=>[...document.querySelectorAll('.studio-draft-choice')].find(b=>b.querySelector('strong').textContent===text).click(),title);
  };
  const snapshot=()=>page(async()=>{
    const {openStudioDatabase,requestValue}=await import('./draft-storage.js'),db=await openStudioDatabase();
    try{
      const rows=await requestValue(db.transaction('drafts').objectStore('drafts').getAll());
      return rows.map(r=>({id:r.id,inline:Array.isArray(r.files),title:r.pack.title,images:r.pack.cases[0].images.length}));
    }finally{db.close();}
  });
  const editTitle=async text=>{
    await click('Programă');
    await page(text=>{const input=[...document.querySelectorAll('.studio-field input')].find(i=>i.closest('label').textContent.startsWith('Numele pachetului'));input.value=text;input.dispatchEvent(new Event('input',{bubbles:true}));},text);
  };
  try{
    await browser.goto(studio);await wait('.studio-launch-card');
    const chooser=await page(()=>({...metrics}));
    assert.equal(chooser.draftReads,0);assert.deepEqual(chooser.assetReads,[]);
    await page(()=>{window.abortMigration=true;});
    await choose(healthy.title);await wait('.studio-workspace');
    assert.ok((await snapshot()).every(row=>row.inline));
    await browser.goto(studio);await wait('.studio-launch-card');
    await choose(legacy.title);await wait('.studio-empty-select');
    const recovered=await page(async()=>{
      const {archiveJob}=await import('./lib/archive.js');
      let capture;
      const ready=new Promise(resolve=>{capture=resolve;});
      const createObjectURL=URL.createObjectURL,original=HTMLAnchorElement.prototype.click,blobs=new Map();
      try{
        URL.createObjectURL=function(blob){const url=createObjectURL.call(URL,blob);blobs.set(url,blob);return url;};
        HTMLAnchorElement.prototype.click=function(){if(this.download)capture(blobs.get(this.href));else original.call(this);};
        [...document.querySelectorAll('button')].find(b=>b.textContent.trim()==='Exportă originalul').click();
        const {files}=await archiveJob('read',{file:await ready});
        return {pack:JSON.parse(new TextDecoder().decode(files.find(f=>f.name==='pack.json').data)),image:Array.from(new Uint8Array(files.find(f=>f.name==='images/test.png').data))};
      }finally{URL.createObjectURL=createObjectURL;HTMLAnchorElement.prototype.click=original;}
    });
    assert.deepEqual(recovered.pack,legacy);assert.deepEqual(recovered.image,[...Buffer.from(png,'base64')]);
    await click('Meniu');await choose(healthy.title);await wait('.studio-workspace');
    assert.ok((await snapshot()).every(row=>!row.inline));
    await page(()=>{metrics.puts=0;metrics.deletes=0;});
    await editTitle('Titlu editat');
    await click('Meniu');await wait('.studio-launch-card');
    const titleWrites=await page(()=>({puts:metrics.puts,deletes:metrics.deletes}));
    assert.deepEqual(titleWrites,{puts:0,deletes:0});
    await choose('Titlu editat');await wait('.studio-workspace');
    await editTitle('Titlu incorect');await page(()=>document.getElementById('studio-undo').click());
    await click('Meniu');await wait('.studio-launch-card');
    assert.equal((await snapshot()).find(r=>r.id===healthy.id).title,'Titlu editat');
    await choose('Titlu editat');await wait('.studio-workspace');
    await click('Cazuri & repere');
    await page(()=>{
      if(!document.querySelector('.studio-case'))document.querySelector('.studio-case-group-head').click();
      document.querySelector('.studio-case').click();
    });
    await click('Șterge imaginea');await page(()=>[...document.querySelectorAll('dialog[open] button')].find(b=>b.textContent==='Șterge imaginea').click());
    for(let i=0;i<30 && (await snapshot()).find(r=>r.id===healthy.id).images!==1;i++)await new Promise(r=>setTimeout(r,100));
    assert.equal((await snapshot()).find(r=>r.id===healthy.id).images,1);
    await page(()=>document.getElementById('studio-undo').click());
    await click('Meniu');await wait('.studio-launch-card');
    await click('Validează și exportă');await wait('.studio-validate');
    const images=await page(async()=>{
      const {archiveJob}=await import('./lib/archive.js');
      const createObjectURL=URL.createObjectURL,original=HTMLAnchorElement.prototype.click,blobs=new Map();
      try{
        URL.createObjectURL=function(blob){const url=createObjectURL.call(URL,blob);blobs.set(url,blob);return url;};
        const output=new Promise(resolve=>{HTMLAnchorElement.prototype.click=function(){resolve(blobs.get(this.href));};});
        [...document.querySelectorAll('button')].find(b=>b.textContent==='Descarcă ZIP').click();
        const {files}=await archiveJob('read',{file:await output});
        return Object.fromEntries(files.filter(f=>f.name.startsWith('images/')).map(f=>[f.name,Array.from(new Uint8Array(f.data))]));
      }finally{URL.createObjectURL=createObjectURL;HTMLAnchorElement.prototype.click=original;}
    });
    assert.deepEqual(Object.keys(images).sort(),['images/second.png','images/test.png']);
    for(const bytes of Object.values(images))assert.deepEqual(bytes,[...Buffer.from(png,'base64')]);
    return {chooser,titleWrites,exportedImagePaths:Object.keys(images),legacyRecovered:true};
  }finally{await browser.send('Page.removeScriptToEvaluateOnNewDocument',{identifier:instrument.identifier});}
}
