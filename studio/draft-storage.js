// Old inline drafts remain readable until a transaction moves their images successfully.
export const requestValue=request=>new Promise((resolve,reject)=>{
  request.onsuccess=()=>resolve(request.result);
  request.onerror=()=>reject(request.error);
});

async function transaction(db,stores,mode,work){
  const tx=db.transaction(stores,mode);
  const done=new Promise((resolve,reject)=>{
    tx.oncomplete=resolve;
    tx.onabort=()=>reject(tx.error || new Error('Salvarea a fost întreruptă.'));
  });
  try{
    const result=await work(tx);
    await done;
    return result;
  }catch(error){
    try{tx.abort();}catch{}
    await done.catch(()=>{});
    throw error;
  }
}

export async function openStudioDatabase(){
  const request=indexedDB.open('radioeasy-studio-v1',2);
  request.onupgradeneeded=()=>{
    const db=request.result;
    const drafts=db.objectStoreNames.contains('drafts')?request.transaction.objectStore('drafts'):db.createObjectStore('drafts',{keyPath:'id'});
    if(!db.objectStoreNames.contains('meta'))db.createObjectStore('meta');
    // A key cursor exposes these two fields on inline drafts without cloning their blobs.
    drafts.createIndex('chooser',['pack.title','pack.revision']);
    db.createObjectStore('summaries',{keyPath:'id'});
    db.createObjectStore('assets',{keyPath:['draftId','path']}).createIndex('draftId','draftId');
  };
  const db=await Promise.race([
    requestValue(request),
    new Promise((_,reject)=>setTimeout(()=>reject(new Error('Stocarea Studio este blocată. Închide celelalte file RadioEasy Studio și încearcă din nou.')),5000)),
  ]);
  db.onversionchange=()=>db.close();
  return db;
}

export function listDraftSummaries(db){
  return transaction(db,['drafts','summaries'],'readonly',async tx=>{
    const rows=await requestValue(tx.objectStore('summaries').getAll());
    const summaries=new Map(rows.map(row=>[row.id,row]));
    await /** @type {Promise<void>} */ (new Promise((resolve,reject)=>{
      const request=tx.objectStore('drafts').index('chooser').openKeyCursor();
      request.onerror=()=>reject(request.error);
      request.onsuccess=()=>{
        const cursor=request.result;
        if(!cursor){resolve();return;}
        const id=cursor.primaryKey,[title,revision]=/** @type {any[]} */ (cursor.key);
        if(!summaries.has(id))summaries.set(id,{id,title,revision});
        cursor.continue();
      };
    }));
    return [...summaries.values()];
  });
}

export function draftSummary({id,source,pack,updatedAt,storageToken=undefined}){
  return {id,source,title:pack.title,revision:pack.revision,updatedAt,storageToken};
}

// Read metadata and its images from one snapshot. Migration is retriable: a
// quota failure can never make opening or exporting the inline original fail.
export async function loadDraft(db,id){
  const record=await transaction(db,['drafts','assets'],'readonly',async tx=>{
    const row=await requestValue(tx.objectStore('drafts').get(id));
    if(!row || Array.isArray(row.files))return row;
    const files=await requestValue(tx.objectStore('assets').index('draftId').getAll(id));
    return {...row,files};
  });
  if(!record || record.storageToken)return record;
  const files=new Map(record.files.map(({path,blob})=>[path,blob]));
  try{
    record.storageToken=await writeDraft(db,{...record,legacy:true},files,new Map(),false);
  }catch(error){record.migrationError=error.message;}
  return record;
}

const draftConflict = message => {
  const error = /** @type {Error & {code: string}} */ (new Error(message));
  error.code = 'DRAFT_CONFLICT';
  return error;
};

export function writeDraft(db,record,files,previousFiles,select=true,{force=false}={}){
  // Snapshot synchronously, before waiting for an earlier IDB transaction.
  const {id,source,updatedAt}=record;
  const token=crypto.randomUUID();
  const metadata={id,source,updatedAt,pack:structuredClone(record.pack),storageToken:token};
  return transaction(db,['drafts','assets','summaries','meta'],'readwrite',async tx=>{
    // Summaries are small even on an old device. Reading metadata via drafts.get
    // for every keystroke would clone legacy image bodies before migration.
    const current=await requestValue(tx.objectStore('summaries').get(id));
    if(!force && (current?.storageToken ?? null)!==(record.storageToken ?? null))
      throw draftConflict('Schița a fost modificată în altă fereastră. Redeschide proiectul.');
    if(!force && !current){
      const exists=await requestValue(tx.objectStore('drafts').getKey(id));
      if((exists!==undefined)!==Boolean(record.legacy))
        throw draftConflict('Schița locală s-a schimbat. Redeschide proiectul.');
    }
    const assets=tx.objectStore('assets');
    if(force){
      const storedKeys=await requestValue(assets.index('draftId').getAllKeys(id));
      for(const key of storedKeys){
        const [,path]=/** @type {[string,string]} */ (key);
        if(!files.has(path))assets.delete(key);
      }
    }else{
      for(const path of previousFiles.keys())if(!files.has(path))assets.delete([id,path]);
    }
    for(const [path,blob] of files)if(force || previousFiles.get(path)!==blob)assets.put({draftId:id,path,blob});
    tx.objectStore('drafts').put(metadata);
    tx.objectStore('summaries').put({...draftSummary(metadata),storageToken:token});
    if(select)tx.objectStore('meta').put(id,'activeId');
    return token;
  });
}

export function eraseDraft(db,id,expectedToken){
  return transaction(db,['drafts','assets','summaries','meta'],'readwrite',async tx=>{
    const current=await requestValue(tx.objectStore('summaries').get(id));
    const exists=await requestValue(tx.objectStore('drafts').getKey(id));
    if(exists===undefined || !expectedToken || current?.storageToken!==expectedToken)
      throw draftConflict('Schița s-a schimbat sau nu a fost migrată. Redeschide proiectul și încearcă din nou.');
    const assets=tx.objectStore('assets');
    const keys=await requestValue(assets.index('draftId').getAllKeys(id));
    for(const key of keys)assets.delete(key);
    tx.objectStore('drafts').delete(id);
    tx.objectStore('summaries').delete(id);
    const meta=tx.objectStore('meta');
    if(await requestValue(meta.get('activeId'))===id)meta.delete('activeId');
  });
}
