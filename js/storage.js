import { coursePackId, isRestoredPackId, validStudyPackId, requireThat, parseJSON, LIMITS } from './schema.js';
import { validNoteScore } from './exercises.js';
import { defaultPackBaseUrl } from './default-pack.js';
export const DB_NAME='radioeasy-study-v1';
// The library used to live under a different database name; remove it once per page load.
const RETIRED_DB_NAME='radia-study-v1';
let database,retiredDatabaseCleared=false;
const requestResult=request=>new Promise((resolve,reject)=>{request.onsuccess=()=>resolve(request.result);request.onerror=()=>reject(request.error);});
function clearRetiredDatabase(){
  if(retiredDatabaseCleared)return Promise.resolve();
  retiredDatabaseCleared=true;
  return new Promise(resolve=>{
    let request;
    try{request=indexedDB.deleteDatabase(RETIRED_DB_NAME);}catch{return resolve();}
    request.onsuccess=request.onerror=request.onblocked=()=>resolve();
  });
}
export async function openDatabase(name=database?.name || DB_NAME, pageUrl=globalThis.location?.href) {
  if(database && database.name===name)return database;
  requireThat(globalThis.indexedDB,'Browserul nu oferă stocare locală. Deschide aplicația în Safari, Chrome, Edge sau Firefox, într-o fereastră obișnuită.');
  if(name===DB_NAME)await clearRetiredDatabase();
  const request=indexedDB.open(name,2);
  request.onupgradeneeded=event=>{
    if(event.oldVersion===0){
      const db=request.result;
      db.createObjectStore('packs',{keyPath:'id'});
      const assets=db.createObjectStore('assets',{keyPath:'key'});assets.createIndex('token','token');
      db.createObjectStore('meta');
    }else{
      const trustedLegacyFeed=pageUrl && new URL('./',pageUrl).href===defaultPackBaseUrl(pageUrl).href;
      migrateHostedPacks(request.transaction,trustedLegacyFeed);
    }
  };
  const opened=await Promise.race([requestResult(request),new Promise((_,reject)=>setTimeout(()=>reject(new Error('Stocarea este blocată. Închide celelalte file RadioEasy și încearcă din nou.')),5000))]);
  database=opened;
  opened.onversionchange=()=>{opened.close();if(database===opened)database=undefined;};return opened;
}

function mapRecordKeys(records, aliases, keepSource) {
  const result=keepSource?{...records}:{};
  for(const [key,value] of Object.entries(records)){
    const packId=key.split('|',1)[0];
    const target=(aliases.get(packId) ?? packId)+key.slice(packId.length);
    if(!result[target] || value.lastAt>result[target].lastAt)result[target]=value;
  }
  return result;
}

function mapCaseKeys(keys, aliases, keepSource) {
  const result=new Set(keepSource?keys:[]);
  for(const key of keys){
    const packId=key.split('|',1)[0];
    result.add((aliases.get(packId) ?? packId)+key.slice(packId.length));
  }
  return [...result];
}

export function copyLearningForPacks(learning, aliases) {
  return {
    progress:mapRecordKeys(learning.progress,aliases,true),
    selfAssessments:mapRecordKeys(learning.selfAssessments,aliases,true),
    bookmarks:mapCaseKeys(learning.bookmarks,aliases,true),
    visited:mapCaseKeys(learning.visited,aliases,true),
  };
}

function migrateHostedPacks(transaction,trustedLegacyFeed){
  const packs=transaction.objectStore('packs'),meta=transaction.objectStore('meta'),request=packs.getAll();
  request.onsuccess=()=>{
    const aliases=new Map();
    for(const record of request.result){
      if(!record.hostedSha256)continue;
      if(!trustedLegacyFeed || record.id!==record.pack.id || !/^[a-f0-9]{64}$/.test(record.hostedSha256)){
        delete record.hostedSha256;
        packs.put(record);
        continue;
      }
      const id=coursePackId(record.pack.id);
      if(record.id===id)continue;
      aliases.set(record.id,id);
      packs.delete(record.id);
      packs.put({...record,id});
    }
    if(!aliases.size)return;
    function migrate(key,translate){
      const read=meta.get(key);
      read.onsuccess=()=>{if(read.result!=null)meta.put(translate(read.result),key);};
    }
    migrate('activeId',id=>aliases.get(id) ?? id);
    migrate('session',session=>({...session,packId:aliases.get(session.packId) ?? session.packId}));
    for(const key of ['progress','selfAssessments'])migrate(key,rows=>mapRecordKeys(rows,aliases,false));
    for(const key of ['bookmarks','visited'])migrate(key,keys=>mapCaseKeys(keys,aliases,false));
  };
}

function transactionDone(transaction) {
  return new Promise((resolve,reject)=>{transaction.oncomplete=()=>resolve();transaction.onabort=()=>reject(transaction.error || new Error('Salvarea a fost anulată.'));transaction.onerror=()=>{};});
}

export async function getMeta(key,fallback=null) {
  const db=await openDatabase();return (await requestResult(db.transaction('meta').objectStore('meta').get(key)))??fallback;
}
export async function setMeta(key,value) {
  const db=await openDatabase(),tx=db.transaction('meta','readwrite');tx.objectStore('meta').put(value,key);await transactionDone(tx);
}
export async function setMetas(values) {
  const db=await openDatabase(),tx=db.transaction('meta','readwrite'),done=transactionDone(tx);
  for(const [key,value] of Object.entries(values))tx.objectStore('meta').put(value,key);await done;
}
export async function listPacks() {
  const db=await openDatabase();return requestResult(db.transaction('packs').objectStore('packs').getAll());
}
const CLEARED_LEARNING_KEYS=['progress','selfAssessments','visited','session'];
export async function clearLearning() {
  const db=await openDatabase(),tx=db.transaction('meta','readwrite'),done=transactionDone(tx);
  for(const key of CLEARED_LEARNING_KEYS)tx.objectStore('meta').delete(key);
  await done;
}
export async function assetBlob(record,path) {
  const db=await openDatabase();return (await requestResult(db.transaction('assets').objectStore('assets').get(`${record.token}/${path}`)))?.blob;
}
export async function packAssets(record) {
  const db=await openDatabase();return requestResult(db.transaction('assets').objectStore('assets').index('token').getAll(record.token));
}

// All replacements, assets, and optional restored learning data commit together.
// The previous pack remains intact when any write fails or quota is exceeded.
export async function installPacks(prepared,learning=null,hosted=null) {
  requireThat(!hosted || (prepared.length===1 && /^[a-f0-9]{64}$/.test(hosted.sha256)),'Pachet oficial invalid.');
  for(const candidate of prepared)requireThat(!candidate.localId || (!hosted && isRestoredPackId(candidate.localId,candidate.pack.id)),
    'Identificare locală de pachet invalidă.');
  const db=await openDatabase(),tx=db.transaction(['packs','assets','meta'],'readwrite'),done=transactionDone(tx);
  const packs=tx.objectStore('packs'),assets=tx.objectStore('assets'),meta=tx.objectStore('meta');
  let conflict;
  const abortUpgrade=message=>{conflict=new Error(message);tx.abort();};
  if(hosted){
    const id=coursePackId(prepared[0].pack.id);
    const session=meta.get('session');
    session.onsuccess=()=>{
      if(session.result?.packId!==id)return;
      if(!session.result.finished){abortUpgrade('Încheie sesiunea acestui pachet înainte de actualizare.');return;}
      meta.delete('session');
    };
    const count=packs.count();
    count.onsuccess=()=>{if(count.result===0)meta.put(id,'activeId');};
  }
  try { for(const candidate of prepared){
    const id=hosted?coursePackId(candidate.pack.id):candidate.localId ?? candidate.pack.id;
    const token=crypto.randomUUID(),old=packs.get(id);
    old.onsuccess=()=>{
      if(hosted && (old.result?.token ?? null)!==hosted.expectedToken){
        abortUpgrade('Pachetul local s-a schimbat. Verifică din nou actualizările.');return;
      }
      if(!old.result)return;
      const keys=assets.index('token').getAllKeys(old.result.token);
      keys.onsuccess=()=>keys.result.forEach(key=>assets.delete(key));
    };
    for(const file of candidate.blobs) assets.put({key:`${token}/${file.path}`,token,path:file.path,blob:file.blob});
    packs.put({id,pack:candidate.pack,bank:candidate.bank,token,total:candidate.total,importedAt:Date.now(),
      ...(hosted ? {hostedSha256:hosted.sha256} : {})});
  }
  if(learning)for(const [key,value] of Object.entries(learning))meta.put(value,key);
  } catch(error) {tx.abort();await done.catch(()=>{});throw error;}
  await done.catch(error=>{throw conflict || error;});
}

// The stored token guards against removing a version that replaced the one on screen.
export async function removePack(record, expectedToken=record.token) {
  const db=await openDatabase(),tx=db.transaction(['packs','assets'],'readwrite'),done=transactionDone(tx);
  let conflict;
  const packs=tx.objectStore('packs'),assets=tx.objectStore('assets'),current=packs.get(record.id);
  current.onsuccess=()=>{
    if((current.result?.token ?? null)!==expectedToken){
      conflict=new Error('Materialul s-a schimbat între timp. Reîncarcă pagina și încearcă din nou.');tx.abort();return;
    }
    packs.delete(record.id);
    const keys=assets.index('token').getAllKeys(record.token);
    keys.onsuccess=()=>keys.result.forEach(key=>assets.delete(key));
  };
  try{await done;}catch(error){throw conflict || error;}
}

const LEARNING_FIELDS=['attempts','correct','streak','lapses','intervalDays','dueAt','lastAt','lastCorrect','signature','sectionId','chapterId','caseId','identified','total','selfAssessed'];

export function learningVersion(progress={},selfAssessments={}){
  return [...Object.keys(progress),...Object.keys(selfAssessments)].some(key=>/\|(structured|written)$/.test(key))?2:1;
}

function validateRecords(raw,pattern,extra=[]){
  const records=raw || {};
  requireThat(records && typeof records==='object' && !Array.isArray(records) && Object.keys(records).length<=20000,'Progres invalid.');
  const clean={};
  for(const [key,value] of Object.entries(records)){
    const separator=key.indexOf('|');
    requireThat(separator>0 && validStudyPackId(key.slice(0,separator)) && pattern.test(key.slice(separator+1)) && key.length<400,'Cheie de progres invalidă.');
    requireThat(value && ['attempts','correct','streak','lapses'].every(k=>Number.isInteger(value[k]) && value[k]>=0 && value[k]<=1000000) && value.correct<=value.attempts && value.streak<=value.attempts && value.lapses<=value.attempts,'Număr de încercări invalid.');
    requireThat(Number.isFinite(value.intervalDays) && value.intervalDays>=0 && value.intervalDays<=90 && Number.isFinite(value.dueAt) && value.dueAt>=0 && Number.isFinite(value.lastAt) && value.lastAt>=0 && typeof value.lastCorrect==='boolean','Dată de recapitulare invalidă.');
    requireThat(typeof value.signature==='string' && value.signature.length<=20000,'Identificarea întrebării lipsește.');
    clean[key]=Object.fromEntries([...LEARNING_FIELDS,...extra].filter(k=>k in value).map(k=>[k,value[k]]));
    for(const k of ['sectionId','chapterId','caseId']) if(k in clean[key]) requireThat(typeof clean[key][k]==='string' && /^[a-zA-Z0-9._:-]{1,120}$/.test(clean[key][k]),'Referință de progres invalidă.');
  }
  return clean;
}

export function validateLearning(raw) {
  requireThat(raw && raw.format==='radiology-learning-backup' && (raw.version===1 || raw.version===2),'Backup de progres incompatibil.');
  requireThat(Number.isFinite(raw.createdAt) && Array.isArray(raw.packs) && raw.packs.length<=100,'Metadate de backup invalide.');
  if(raw.version===1)requireThat(learningVersion(raw.progress,raw.selfAssessments)===1,'Backupul versiunea 1 conține rezultate structurate.');
  const progress=validateRecords(raw.progress,/^[a-zA-Z0-9._:-]+\|(catalogue|mcq|matching|structured)$/);
  const selfAssessments=validateRecords(raw.selfAssessments,/^[a-zA-Z0-9._:-]+\|(interpretation|regions|written)$/,['scores']);
  for(const [key,value] of Object.entries(progress)){
    if(!key.endsWith('|structured'))continue;
    requireThat(Number.isInteger(value.total) && value.total>0 && value.total<=1000 && Number.isInteger(value.identified) && value.identified>=0 && value.identified<=value.total && value.selfAssessed===false,'Rezultat structurat invalid.');
  }
  for(const [key,value] of Object.entries(selfAssessments)){
    requireThat(value.selfAssessed===true && Number.isInteger(value.total) && value.total>0 && Number.isInteger(value.identified) && value.identified>=0 && value.identified<=value.total && value.total<=1000,'Autoevaluare invalidă.');
    if (!('scores' in value)) continue;
    const scores = value.scores;
    requireThat(key.endsWith('|interpretation') && Array.isArray(scores) && scores.length === value.total &&
      scores.every(row => row && typeof row.id === 'string' && /^[a-zA-Z0-9._:-]{1,120}$/.test(row.id) && validNoteScore(row.score)) &&
      new Set(scores.map(row => row.id)).size === scores.length &&
      scores.filter(row => row.score === 10).length === value.identified, 'Note de autoevaluare invalide.');
    value.scores = scores.map(({ id, score }) => ({ id, score }));
  }
  function keys(rows){
    requireThat(Array.isArray(rows) && rows.length<=20000 && rows.every(v=>{
      if(typeof v!=='string' || v.length>=280)return false;
      const [packId,caseId,...rest]=v.split('|');
      return validStudyPackId(packId) && typeof caseId==='string' && /^[a-zA-Z0-9._:-]+$/.test(caseId) && !rest.length;
    }),'Lista de marcaje este invalidă.');
    return [...new Set(rows)];
  }
  requireThat(raw.packs.every(row=>row && validStudyPackId(row.id) && typeof row.revision==='string' && row.revision.length<100),'Referințe de pachet invalide.');
  return {progress,selfAssessments,bookmarks:keys(raw.bookmarks || []),visited:keys(raw.visited || [])};
}

export async function learningSnapshot(records) {
  const progress=await getMeta('progress',{}),selfAssessments=await getMeta('selfAssessments',{});
  return {format:'radiology-learning-backup',version:learningVersion(progress,selfAssessments),createdAt:Date.now(),
    packs:records.map(row=>({id:row.id,revision:row.pack.revision})),
    progress,selfAssessments,
    bookmarks:await getMeta('bookmarks',[]),visited:await getMeta('visited',[])};
}

export async function mergeLearning(incoming) {
  const current={progress:await getMeta('progress',{}),selfAssessments:await getMeta('selfAssessments',{}),
    bookmarks:await getMeta('bookmarks',[]),visited:await getMeta('visited',[])};
  for(const [key,record] of Object.entries(incoming.progress))if(!current.progress[key] || record.lastAt>current.progress[key].lastAt) current.progress[key]=record;
  for(const [key,record] of Object.entries(incoming.selfAssessments || {}))if(!current.selfAssessments[key] || record.lastAt>current.selfAssessments[key].lastAt) current.selfAssessments[key]=record;
  current.bookmarks=[...new Set([...current.bookmarks,...incoming.bookmarks])];current.visited=[...new Set([...current.visited,...incoming.visited])];
  return current;
}

export async function restoreLearningFile(file) {
  requireThat(file.size<=LIMITS.json,'Backupul JSON depășește limita de 3 MiB.');
  const learning=await mergeLearning(validateLearning(parseJSON(await file.text())));
  const db=await openDatabase(),tx=db.transaction('meta','readwrite'),done=transactionDone(tx);
  for(const [key,value] of Object.entries(learning))tx.objectStore('meta').put(value,key);
  await done;return learning;
}
