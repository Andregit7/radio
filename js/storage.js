import { coursePackId, isRestoredPackId, restoredPackId, validStudyPackId, requireThat, parseJSON, LIMITS, MAX_BACKUP_PACKS } from './schema.js';
import { availableQuestions, progressKey, questionSignature } from './core.js';
import { packWithoutAnswerBanks } from './pack-compat.js';
import { validNoteScore } from './exercises.js';
import { defaultPackBaseUrl } from './default-pack.js';
export const DB_NAME='radioeasy-study-v1';
// The library used to live under a different database name; remove it once per page load.
const RETIRED_DB_NAME='radia-study-v1';
const MAX_RESTORED_SLOT=999999;
const COLLECTIONS=['progress','selfAssessments','bookmarks','visited'];
const TOKEN=/^[a-zA-Z0-9-]{8,64}$/;
// A session has a durable revision, stored next to but independently of the
// optional session payload. Deleting the session advances it, so a tab holding
// the previous revision is rejected instead of recreating a record it never saw.
export const SESSION_STAMP_KEY='sessionRevision';
function nextSessionRevision(current){return (Number.isInteger(current) && current>=0 ? current : 0)+1;}
function sessionRevisionOf(payload,stored){
  const stamp=payload?.stamp;
  return Number.isInteger(stamp) ? stamp : (Number.isInteger(stored) ? stored : 0);
}
let database,retiredDatabaseCleared=false;
const requestResult=request=>new Promise((resolve,reject)=>{request.onsuccess=()=>resolve(request.result);request.onerror=()=>reject(request.error);});
function clearRetiredDatabase(){
  if(retiredDatabaseCleared)return Promise.resolve();
  retiredDatabaseCleared=true;
  return new Promise(resolve=>{
    let request;
    try{request=indexedDB.deleteDatabase(RETIRED_DB_NAME);}catch{resolve(undefined);return;}
    request.onsuccess=request.onerror=request.onblocked=()=>resolve(undefined);
  });
}
const openedDatabases=new Set();
export async function openDatabase(name=database?.name || DB_NAME, pageUrl=globalThis.location?.href) {
  if(database && database.name===name)return database;
  requireThat(globalThis.indexedDB,'Browserul nu oferă stocare locală. Deschide aplicația în Safari, Chrome, Edge sau Firefox, într-o fereastră obișnuită.');
  if(name===DB_NAME)await clearRetiredDatabase();
  // The first open creates/upgrades this build's schema. Later opens must accept
  // whatever version another tab installed, or a future upgrade leaves this tab
  // stuck with a VersionError on every write.
  const request=openedDatabases.has(name) ? indexedDB.open(name) : indexedDB.open(name,2);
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
  let timedOut=false;
  const openPromise=requestResult(request).then(opened=>{
    if(timedOut){try{opened.close();}catch{}throw new Error('Stocarea este blocată. Închide celelalte file RadioEasy și încearcă din nou.');}
    return opened;
  });
  const opened=await Promise.race([openPromise,new Promise((_,reject)=>setTimeout(()=>{timedOut=true;reject(new Error('Stocarea este blocată. Închide celelalte file RadioEasy și încearcă din nou.'));},5000))]);
  openedDatabases.add(name);
  database=opened;
  opened.onversionchange=()=>{opened.close();if(database===opened)database=undefined;};return opened;
}

// Runs `onReady` once every request has reported, inside the still-live transaction.
// Every write issued from `onReady` therefore commits with the reads it was based on.
function collect(readers,onReady){
  const values={};
  let pending=readers.length,failed=false;
  if(!pending)throw new Error('Citire IndexedDB fără cereri.');
  for(const [key,request] of readers){
    request.onsuccess=()=>{
      if(failed)return;
      values[key]=request.result;
      if(--pending===0)onReady(values);
    };
    request.onerror=()=>{failed=true;};
  }
}
function transactionDone(transaction) {
  return new Promise((resolve,reject)=>{transaction.oncomplete=()=>resolve(undefined);transaction.onabort=()=>reject(transaction.error || new Error('Salvarea a fost anulată.'));transaction.onerror=()=>{};});
}
// Deleting by primary-key range avoids `getAllKeys(undefined)`, which matches every row.
function deleteTokenAssets(assets,token){
  requireThat(typeof token==='string' && TOKEN.test(token),'Materialul nu are o identificare validă.');
  assets.delete(IDBKeyRange.bound(`${token}/`,`${token}0`));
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
// Clearing the session also advances its durable revision. The payload is gone,
// but the promise made to a tab that saw the old revision still holds.
export async function clearLearning() {
  const db=await openDatabase(),tx=db.transaction('meta','readwrite'),done=transactionDone(tx);
  const store=tx.objectStore('meta');
  let failure,revision;
  collect([['session',store.get('session')],['revision',store.get(SESSION_STAMP_KEY)]],state=>{
    try{
      revision=nextSessionRevision(sessionRevisionOf(state.session,state.revision));
      for(const key of CLEARED_LEARNING_KEYS)store.delete(key);
      store.put(revision,SESSION_STAMP_KEY);
    }catch(error){failure=error;tx.abort();}
  });
  try{await done;}catch(error){throw failure || error;}
  return revision;
}
export async function assetBlob(record,path) {
  requireThat(record && TOKEN.test(record.token ?? ''),'Materialul nu are o identificare validă.');
  const db=await openDatabase();return (await requestResult(db.transaction('assets').objectStore('assets').get(`${record.token}/${path}`)))?.blob;
}
export async function packAssets(record) {
  requireThat(record && TOKEN.test(record.token ?? ''),'Materialul nu are o identificare validă.');
  const db=await openDatabase();return requestResult(db.transaction('assets').objectStore('assets').index('token').getAll(record.token));
}

// Older diagnosis grades record only the selected IDs. While the original
// material is still installed, attach the reference that the learner saw.
function stampLegacyGrades(record, progress) {
  if (!progress || !Object.keys(progress).some(key => key.startsWith(record.id + '|'))) return false;
  let pack;
  try { pack = packWithoutAnswerBanks(record.pack); } catch { return false; }
  let changed = false;
  for (const q of availableQuestions(pack, null, { kind: 'catalogue' })) {
    const grade = progress[progressKey(record.id, q.id, q.kind)];
    if (grade && grade.signature === questionSignature({ ...q, diagnosisReference: null })) {
      grade.signature = questionSignature(q);
      changed = true;
    }
  }
  return changed;
}

// All replacements, assets, learning and selection commit together.
// The previous pack remains intact when any write fails or quota is exceeded.
// `guard.expectedToken` pins the version the user saw; `null` expects no installed copy.
// `options.select` names the installation the caller wants active after the commit.
export async function installPacks(prepared,learning=null,hosted=null,{expectedToken=undefined,select=null}={}) {
  requireThat(!hosted || (prepared.length===1 && /^[a-f0-9]{64}$/.test(hosted.sha256)),'Pachet oficial invalid.');
  for(const candidate of prepared)requireThat(!candidate.localId || (!hosted && isRestoredPackId(candidate.localId,candidate.pack.id)),
    'Identificare locală de pachet invalidă.');
  const db=await openDatabase(),tx=db.transaction(['packs','assets','meta'],'readwrite'),done=transactionDone(tx);
  const packs=tx.objectStore('packs'),assets=tx.objectStore('assets'),meta=tx.objectStore('meta');
  const ids=prepared.map(candidate=>hosted?coursePackId(candidate.pack.id):candidate.localId ?? candidate.pack.id);
  let failure;
  collect([['packs',packs.getAll()],['session',meta.get('session')],['activeId',meta.get('activeId')],
    ['revision',meta.get(SESSION_STAMP_KEY)],['progress',meta.get('progress')]],state=>{
    try{
      let gradesChanged=false;
      let sessionCleared=false,clearedRevision=null;
      for(const id of ids){
        const old=state.packs.find(row=>row.id===id);
        if(hosted)requireThat((old?.token ?? null)===hosted.expectedToken,'Pachetul local s-a schimbat. Verifică din nou actualizările.');
        if(expectedToken!==undefined)requireThat((old?.token ?? null)===expectedToken,
          'Materialul s-a schimbat între timp. Reîncarcă pagina și încearcă din nou.');
        if(state.session?.packId===id){
          requireThat(state.session.finished,'Încheie sesiunea acestui pachet înainte de a-l înlocui. Răspunsurile tale sunt păstrate.');
          // Computed before the delete: a legacy database seeds the revision from
          // the payload stamp, and that payload is about to disappear.
          clearedRevision=nextSessionRevision(sessionRevisionOf(state.session,state.revision));
          meta.delete('session');
          sessionCleared=true;
        }
        if(!old)continue;
        if(stampLegacyGrades(old,state.progress))gradesChanged=true;
        deleteTokenAssets(assets,old.token);
      }
      for(const [index,candidate] of prepared.entries()){
        const token=crypto.randomUUID();
        for(const file of candidate.blobs)assets.put({key:`${token}/${file.path}`,token,path:file.path,blob:file.blob});
        packs.put({id:ids[index],pack:candidate.pack,bank:candidate.bank,token,total:candidate.total,importedAt:Date.now(),
          ...(hosted ? {hostedSha256:hosted.sha256} : {})});
      }
      // A removed session is closed for every tab that still holds its revision.
      if(sessionCleared)meta.put(clearedRevision,SESSION_STAMP_KEY);
      if(gradesChanged)meta.put(state.progress,'progress');
      if(learning)for(const [key,value] of Object.entries(learning))meta.put(value,key);
      const finalIds=new Set([...state.packs.map(row=>row.id),...ids]);
      let activeId=state.activeId;
      if(select!==null && finalIds.has(select))activeId=select;
      if(!finalIds.has(activeId))activeId=finalIds.size?[...finalIds].sort()[0]:null;
      if(activeId!==state.activeId)meta.put(activeId,'activeId');
    }catch(error){failure=error;tx.abort();}
  });
  try{await done;}catch(error){throw failure || error;}
}

// The stored token guards against removing a version that replaced the one on screen.
// A `null` expectation means "there should be nothing installed under this identity".
// Removing material invalidates a session that names it, so the revision advances
// in the same transaction and an outstanding answer write cannot revive it.
export async function removePack(record, expectedToken) {
  requireThat(record && typeof record.id==='string','Material invalid.');
  const expected=expectedToken===undefined ? record.token : expectedToken;
  const db=await openDatabase(),tx=db.transaction(['packs','assets','meta'],'readwrite'),done=transactionDone(tx);
  const packs=tx.objectStore('packs'),assets=tx.objectStore('assets'),meta=tx.objectStore('meta');
  let failure;
  collect([['current',packs.get(record.id)],['activeId',meta.get('activeId')],['ids',packs.getAllKeys()],
    ['session',meta.get('session')],['revision',meta.get(SESSION_STAMP_KEY)]],state=>{
    try{
      const current=state.current;
      if(!current){
        requireThat(expected===null,'Materialul a fost deja eliminat. Reîncarcă pagina.');
        return;
      }
      requireThat((current.token ?? null)===expected,'Materialul s-a schimbat între timp. Reîncarcă pagina și încearcă din nou.');
      packs.delete(record.id);
      if(state.activeId===record.id)meta.put(state.ids.find(id=>id!==record.id) ?? null,'activeId');
      deleteTokenAssets(assets,current.token);
      if(state.session?.packId===record.id){
        meta.delete('session');
        meta.put(nextSessionRevision(sessionRevisionOf(state.session,state.revision)),SESSION_STAMP_KEY);
      }
    }catch(error){failure=error;tx.abort();}
  });
  try{await done;}catch(error){throw failure || error;}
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
    requireThat(Number.isFinite(value.intervalDays) && value.intervalDays>=0 && value.intervalDays<=90 && Number.isFinite(value.dueAt) && value.dueAt>=0 && value.dueAt<=8.64e15 && Number.isFinite(value.lastAt) && value.lastAt>=0 && value.lastAt<=8.64e15 && typeof value.lastCorrect==='boolean','Dată de recapitulare invalidă.');
    requireThat(typeof value.signature==='string' && value.signature.length<=20000,'Identificarea întrebării lipsește.');
    clean[key]=Object.fromEntries([...LEARNING_FIELDS,...extra].filter(k=>k in value).map(k=>[k,value[k]]));
    for(const k of ['sectionId','chapterId','caseId']) if(k in clean[key]) requireThat(typeof clean[key][k]==='string' && /^[a-zA-Z0-9._:-]{1,120}$/.test(clean[key][k]),'Referință de progres invalidă.');
  }
  return clean;
}

export function validateLearning(raw) {
  requireThat(raw && raw.format==='radiology-learning-backup' && (raw.version===1 || raw.version===2),'Backup de progres incompatibil.');
  requireThat(Number.isFinite(raw.createdAt) && Array.isArray(raw.packs) && raw.packs.length<=MAX_BACKUP_PACKS,'Metadate de backup invalide.');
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
    selfAssessments[key] = { ...value, scores: scores.map(({ id, score }) => ({ id, score })) };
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

// --- Learning collections -------------------------------------------------
// Every write below reads the affected value inside its own transaction and
// applies a per-key change, so a second tab cannot be overwritten wholesale.

export function emptyLearning(){return {progress:{},selfAssessments:{},bookmarks:[],visited:[]};}

export function referencedPackIds(learning){
  const ids=new Set();
  for(const key of [...Object.keys(learning.progress||{}),...Object.keys(learning.selfAssessments||{}),
    ...(learning.bookmarks||[]),...(learning.visited||[])]){
    const separator=key.indexOf('|');
    if(separator>0)ids.add(key.slice(0,separator));
  }
  return ids;
}

export function mergeCollections(current, incoming, records=[]){
  const merged={progress:{...current.progress},selfAssessments:{...current.selfAssessments}};
  for(const name of ['progress','selfAssessments'])
    for(const [key,record] of Object.entries(incoming[name]))
      if(!merged[name][key] || record.lastAt>merged[name][key].lastAt)merged[name][key]=record;
  merged.bookmarks=[...new Set([...current.bookmarks,...incoming.bookmarks])];
  merged.visited=[...new Set([...current.visited,...incoming.visited])];
  requireThat(Object.keys(merged.progress).length<=20000 &&
    Object.keys(merged.selfAssessments).length<=20000 &&
    merged.bookmarks.length<=20000 && merged.visited.length<=20000,
    'Progresul combinat depășește limita permisă. Datele existente au rămas intacte.');
  const envelope={format:'radiology-learning-backup',version:learningVersion(merged.progress,merged.selfAssessments),
    createdAt:Date.now(),packs:records.map(row=>({id:row.id,revision:row.pack.revision})),...merged};
  requireThat(envelope.packs.length<=MAX_BACKUP_PACKS && new TextEncoder().encode(JSON.stringify(envelope)).byteLength<=LIMITS.json,
    'Progresul combinat depășește limita unui backup restaurabil. Datele existente au rămas intacte.');
  return merged;
}

// Rewrites only keys whose source installation survived. The result starts empty,
// so no unmapped incoming key can leak back under its original identity.
export function remapLearning(learning, aliases){
  const mapKey=key=>{
    const separator=key.indexOf('|');
    if(separator<0)return null;
    const target=aliases.get(key.slice(0,separator));
    return target ? target+key.slice(separator) : null;
  };
  const remapped=emptyLearning();
  for(const name of ['progress','selfAssessments'])
    for(const [key,value] of Object.entries(learning[name])){
      const target=mapKey(key);
      if(target)remapped[name][target]=value;
    }
  for(const name of ['bookmarks','visited'])
    for(const key of learning[name]){
      const target=mapKey(key);
      if(target)remapped[name].push(target);
    }
  remapped.bookmarks=[...new Set(remapped.bookmarks)];
  remapped.visited=[...new Set(remapped.visited)];
  return remapped;
}

function restoredSlot(localId,packId){
  return localId===restoredPackId(packId)?1:Number(localId.slice(restoredPackId(packId).length+1));
}
function nextRestoredId(packId,taken,from,maxSlot){
  for(let slot=Math.max(1,from);slot<=maxSlot;slot++){
    const candidate=restoredPackId(packId,slot);
    if(!taken.has(candidate))return candidate;
  }
  throw new Error(`Nu mai există un loc liber pentru o copie a pachetului „${packId}”. Elimină o copie mai veche și încearcă din nou.`);
}

// One disposition for every embedded installation: skip, or map to one target.
//
// Three questions are answered separately, because they are not the same one:
//  - is the material installed?            -> decides the personal-X skip
//  - does incoming material exist for it?  -> decides what is installed
//  - is a restored-slot name already owned? -> decides which slot is free
//
// A learning identity with no embedded material is not an installation. It keeps
// its exact source key so the merge cannot drop it, and it reserves its name so
// an official snapshot never takes an identity that history already uses.
export function planRestore(entries,{installed=[],retained=[],historyOnly=[],maxSlot=MAX_RESTORED_SLOT}={}){
  const installedSet=new Set(installed);
  // Names spoken for before allocation: installed records, local learning and
  // incoming learning-only identities.
  const reserved=new Set([...installed,...retained,...historyOnly]);
  const dispositions=[],aliases=new Map(),installedIds=new Set(installed);
  const groups=new Map();
  for(const entry of entries){
    if(!groups.has(entry.packId))groups.set(entry.packId,[]);
    groups.get(entry.packId).push(entry);
  }
  for(const [packId,rows] of groups){
    const personal=rows.find(row=>row.id===packId);
    if(personal){
      if(installedSet.has(packId)){
        dispositions.push({entry:personal,action:'skip',reason:'installed'});
      }else{
        reserved.add(packId);installedIds.add(packId);aliases.set(packId,packId);
        dispositions.push({entry:personal,action:'install',targetId:packId});
      }
    }
    // Official material is allocated before restored copies, and restored copies
    // in numeric order, so the result never depends on the order of the archive.
    const official=rows.filter(row=>row.id===coursePackId(packId));
    const restored=rows.filter(row=>row.id!==packId && row.id!==coursePackId(packId))
      .sort((a,b)=>restoredSlot(a.id,packId)-restoredSlot(b.id,packId));
    for(const entry of official){
      const targetId=nextRestoredId(packId,reserved,1,maxSlot);
      reserved.add(targetId);installedIds.add(targetId);aliases.set(entry.id,targetId);
      dispositions.push({entry,action:'install',targetId});
    }
    for(const entry of restored){
      const targetId=nextRestoredId(packId,reserved,restoredSlot(entry.id,packId),maxSlot);
      reserved.add(targetId);installedIds.add(targetId);aliases.set(entry.id,targetId);
      dispositions.push({entry,action:'install',targetId});
    }
  }
  // Learning-only identities keep their exact key. Installed identities already
  // received an alias above so their incoming records can join the merge.
  for(const id of historyOnly)if(!aliases.has(id))aliases.set(id,id);
  return {dispositions,aliases,installedIds,reserved};
}

async function readLearningSnapshot(){
  const db=await openDatabase(),tx=db.transaction('meta');
  const store=tx.objectStore('meta');
  return new Promise((resolve,reject)=>{
    collect(COLLECTIONS.map(key=>[key,store.get(key)]),values=>resolve({
      progress:values.progress||{},selfAssessments:values.selfAssessments||{},
      bookmarks:values.bookmarks||[],visited:values.visited||[],
    }));
    tx.onabort=()=>reject(tx.error || new Error('Citirea progresului a fost anulată.'));
  });
}

export async function learningSnapshot(records) {
  const learning=await readLearningSnapshot();
  return {format:'radiology-learning-backup',version:learningVersion(learning.progress,learning.selfAssessments),createdAt:Date.now(),
    packs:records.map(row=>({id:row.id,revision:row.pack.revision})),...learning};
}

// Restores a full backup: allocation, learning merge, material, selection and
// session reconciliation all commit in one transaction. Everything asynchronous
// (ZIP decoding, image hashing) has already happened before this call.
export async function restoreStudyBackup(entries, incoming, preflight=_prepared=>{}) {
  const db=await openDatabase(),tx=db.transaction(['packs','assets','meta'],'readwrite'),done=transactionDone(tx);
  const packs=tx.objectStore('packs'),assets=tx.objectStore('assets'),meta=tx.objectStore('meta');
  const readers=[['packs',packs.getAll()],['session',meta.get('session')],['activeId',meta.get('activeId')],
    ['revision',meta.get('sessionRevision')],...COLLECTIONS.map(key=>[key,meta.get(key)])];
  let failure,outcome;
  collect(readers,state=>{
    try{
      const current=emptyLearning();
      for(const name of COLLECTIONS)if(state[name]!=null)current[name]=state[name];
      const embedded=new Set(entries.map(entry=>entry.id));
      // Learning that names no embedded directory: it keeps its exact key, and
      // nothing in this archive can take that identity away from it.
      const historyOnly=[...referencedPackIds(incoming)].filter(id=>!embedded.has(id));
      const plan=planRestore(entries,{installed:state.packs.map(row=>row.id),
        retained:[...referencedPackIds(current)],historyOnly});
      for(const {entry,action} of plan.dispositions)if(action==='install')preflight(entry.prepared);
      for(const {entry,action,targetId} of plan.dispositions){
        if(action!=='install')continue;
        const token=crypto.randomUUID(),{prepared}=entry;
        for(const file of prepared.blobs)assets.put({key:`${token}/${file.path}`,token,path:file.path,blob:file.blob});
        packs.put({id:targetId,pack:prepared.pack,bank:prepared.bank,token,total:prepared.total,importedAt:Date.now()});
      }
      const finalRecords=[...state.packs,...plan.dispositions.filter(row=>row.action==='install').map(row=>({id:row.targetId,pack:row.entry.prepared.pack}))];
      const merged=mergeCollections(current,remapLearning(incoming,plan.aliases),finalRecords);
      for(const name of COLLECTIONS)meta.put(merged[name],name);
      let activeId=state.activeId;
      if(!plan.installedIds.has(activeId))activeId=plan.installedIds.size?[...plan.installedIds].sort()[0]:null;
      if(activeId!==state.activeId)meta.put(activeId,'activeId');
      const installedTargets=new Set(plan.dispositions.filter(row=>row.action==='install').map(row=>row.targetId));
      const revisions=new Map(state.packs.map(row=>[row.id,row.pack.revision]));
      for(const {entry,action,targetId} of plan.dispositions)if(action==='install')revisions.set(targetId,entry.prepared.pack.revision);
      const session=state.session;
      const sessionCleared=Boolean(session && (installedTargets.has(session.packId) || revisions.get(session.packId)!==session.revision));
      // Clearing a session inside a wider transaction must advance the durable
      // revision, or an outstanding write from another tab could resurrect it.
      if(sessionCleared){meta.delete('session');meta.put(nextSessionRevision(sessionRevisionOf(session,state.revision)),SESSION_STAMP_KEY);}
      outcome={activeId,sessionCleared,installed:plan.dispositions.filter(row=>row.action==='install').map(row=>({source:row.entry.id,target:row.targetId})),
        skipped:plan.dispositions.filter(row=>row.action==='skip').map(row=>row.entry.id),
        keys:{bookmarks:merged.bookmarks,visited:merged.visited}};
    }catch(error){failure=error;tx.abort();}
  });
  try{await done;}catch(error){throw failure || error;}
  return outcome;
}

// JSON-only backup: identities are kept exactly as written; only learning is merged.
export async function restoreLearningFile(file,beforeCommit=()=>{}) {
  requireThat(file.size<=LIMITS.json,'Backupul JSON depășește limita de 3 MiB.');
  const bytes=new Uint8Array(await file.arrayBuffer());
  requireThat(bytes.byteLength<=LIMITS.json,'Backupul JSON depășește limita de 3 MiB.');
  let text;
  try{text=new TextDecoder('utf-8',{fatal:true}).decode(bytes);}catch{throw new Error('Backupul nu este un fișier text UTF-8 valid.');}
  const incoming=validateLearning(parseJSON(text));
  beforeCommit();
  const db=await openDatabase(),tx=db.transaction(['meta','packs'],'readwrite'),done=transactionDone(tx);
  const meta=tx.objectStore('meta');
  let failure,merged;
  collect([...COLLECTIONS.map(key=>[key,meta.get(key)]),['packs',tx.objectStore('packs').getAll()]],state=>{
    try{
      const current=emptyLearning();
      for(const name of COLLECTIONS)if(state[name]!=null)current[name]=state[name];
      merged=mergeCollections(current,incoming,state.packs);
      for(const name of COLLECTIONS)meta.put(merged[name],name);
    }catch(error){failure=error;tx.abort();}
  });
  try{await done;}catch(error){throw failure || error;}
  return merged;
}

// Applies the pieces of a session write without resending untouched collections.
// A collection patch is either literal entries or a function of the value that is
// currently committed. The function form is what keeps a grade computed from a
// stale in-memory record from overwriting a newer result for the same key: the
// calculation runs inside the transaction, against the persisted record.
function applyPatch(existing, patch){
  if(typeof patch==='function')return patch(existing || {});
  return {...(existing || {}),...patch};
}
export async function writeSession(session,{expectedRevision=null,expectedStamp=null,progress=null,selfAssessments=null,expectedPackToken=undefined}={}){
  const db=await openDatabase(),tx=db.transaction(session ? ['meta','packs'] : 'meta','readwrite'),done=transactionDone(tx);
  const store=tx.objectStore('meta');
  // Both halves are read in this one transaction, before any write is issued.
  const readers=[['session',store.get('session')],['revision',store.get(SESSION_STAMP_KEY)]];
  if(session)readers.push(['pack',tx.objectStore('packs').get(session.packId)]);
  if(progress)readers.push(['progress',store.get('progress')]);
  if(selfAssessments)readers.push(['selfAssessments',store.get('selfAssessments')]);
  let failure,revision;
  collect(readers,state=>{
    try{
      const current=sessionRevisionOf(state.session,state.revision);
      // `expectedRevision` is what a caller read through `readSession`;
      // `expectedStamp` is the legacy stamp carried by the session itself.
      // Both are checked even when no session payload exists.
      const expected=expectedRevision ?? expectedStamp ?? 0;
      requireThat(current===expected,'Sesiunea a fost modificată în altă filă. Reîncarcă pagina.');
      if(session) requireThat(state.pack && state.pack.pack.revision===session.revision &&
        typeof expectedPackToken==='string' && state.pack.token===expectedPackToken,
        'Materialul s-a schimbat între timp. Reîncarcă pagina.');
      revision=nextSessionRevision(current);
      if(session==null)store.delete('session');
      else store.put({...session,stamp:revision},'session');
      store.put(revision,SESSION_STAMP_KEY);
      if(progress)store.put(applyPatch(state.progress,progress),'progress');
      if(selfAssessments)store.put(applyPatch(state.selfAssessments,selfAssessments),'selfAssessments');
    }catch(error){failure=error;tx.abort();}
  });
  try{await done;}catch(error){throw failure || error;}
  return revision;
}

// Reads both halves together so a caller can never compare a payload it read
// earlier with a revision it read later.
export async function readSession(){
  const db=await openDatabase(),tx=db.transaction('meta'),store=tx.objectStore('meta');
  return new Promise((resolve,reject)=>{
    collect([['session',store.get('session')],['revision',store.get(SESSION_STAMP_KEY)]],values=>{
      resolve({session:values.session || null,revision:sessionRevisionOf(values.session,values.revision)});
    });
    tx.onabort=()=>reject(tx.error || new Error('Citirea sesiunii a fost anulată.'));
  });
}

export async function toggleBookmark(key){
  const db=await openDatabase(),tx=db.transaction('meta','readwrite'),done=transactionDone(tx);
  const meta=tx.objectStore('meta');
  let failure,bookmarks;
  collect([['bookmarks',meta.get('bookmarks')]],state=>{
    try{
      const rows=state.bookmarks || [];
      bookmarks=rows.includes(key)?rows.filter(row=>row!==key):[...rows,key];
      meta.put(bookmarks,'bookmarks');
    }catch(error){failure=error;tx.abort();}
  });
  try{await done;}catch(error){throw failure || error;}
  return bookmarks;
}

export async function recordVisit(key){
  const db=await openDatabase(),tx=db.transaction('meta','readwrite'),done=transactionDone(tx);
  const meta=tx.objectStore('meta');
  let failure,visited;
  collect([['visited',meta.get('visited')]],state=>{
    try{
      const rows=state.visited || [];
      visited=rows.includes(key)?rows:[...rows,key];
      if(visited!==rows)meta.put(visited,'visited');
    }catch(error){failure=error;tx.abort();}
  });
  try{await done;}catch(error){throw failure || error;}
  return visited;
}

// One readonly transaction over packs, assets and progress: the archive written
// from this snapshot cannot mix a pack record with another version's images.
// Each request is issued from the previous one's success handler, which keeps
// the transaction alive until the last read reports.
export async function coherentBackup(){
  const db=await openDatabase(),tx=db.transaction(['packs','assets','meta']);
  const packsStore=tx.objectStore('packs'),assets=tx.objectStore('assets'),meta=tx.objectStore('meta');
  const step=request=>new Promise((resolve,reject)=>{request.onsuccess=()=>resolve(request.result);request.onerror=()=>reject(request.error);});
  const records=await step(packsStore.getAll()),packs=[];
  for(const record of records)packs.push({record,files:await step(assets.index('token').getAll(record.token))});
  const learning=emptyLearning();
  for(const name of COLLECTIONS){
    const value=await step(meta.get(name));
    if(value!=null)learning[name]=value;
  }
  return {packs,learning};
}
