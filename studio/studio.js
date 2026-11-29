import {openStudioDatabase,listDraftSummaries,loadDraft,writeDraft,eraseDraft,draftSummary} from './draft-storage.js';
import {el,button,icon,badge,toast,modal} from './lib/dom.js';
import {caseCount,SECTION_LABELS,normalise,searchCatalogue,caseLabel,caseTitle,caseTitles,diagnosisRank} from './lib/core.js';
import {LIMITS,validatePack,validateFiles,imageDimensions,requireThat,parseJSON,studyBackupPacks,coursePackId} from './lib/schema.js';
import {packWithoutAnswerBanks} from './lib/pack-compat.js';
import {defaultPackBaseUrl,defaultPackAction,fetchDefaultPackManifest,downloadDefaultPack,validateDefaultPackContents} from './lib/default-pack.js';
import {archiveJob} from './lib/archive.js';
import {imageViewer} from './lib/viewer.js';
import {caseComparisonLayers,caseInterpretation} from './lib/case-interpretation.js';
import {annotationWorkbench} from './annotation-workbench.js';
import {studioLanding,studioWorkspaceHeader,chooseBackupPack} from './landing.js';

let db,drafts=[],draft=null,caseId=null,tab='case',selectedDraftId=null,undoSnapshot=null,pendingChapterId=null;
let showStudioMenu=true,pendingUpload=null,workbench=null,saveMessage='Salvat local';
// Every project opened in this session, keyed by draft id. A write reads its
// project from here by id, never from whichever draft happens to be open when a
// timer or a completion callback fires.
const projects=new Map();
const caseViews=new Map();
const navPreferenceKey='radioeasy-studio-nav-collapsed';
let sidebarCollapsed=false;
try{sidebarCollapsed=localStorage.getItem(navPreferenceKey)==='true';}catch{}
const editorPreferences={};
let registration=null,updateChecking=false,courseChecking=false,swReloading=false,officialPack=null;
const officialPackKey='officialPack';
const uid=prefix=>prefix+'-'+crypto.randomUUID();
const act=fn=>async event=>{try{await fn(event);}catch(error){toast(error.message || 'Operația nu a putut fi finalizată.',true);}};
const currentCase=()=>draft?.pack.cases.find(item=>item.id===caseId);
function caseView(id=caseId){
  if(!caseViews.has(id))caseViews.set(id,{});
  return caseViews.get(id);
}
const affectsV2=()=>{if(draft&&draft.pack.version===1)draft.pack.version=2;};
const ensureV2=affectsV2;
const req=request=>new Promise((resolve,reject)=>{request.onsuccess=()=>resolve(request.result);request.onerror=()=>reject(request.error);});
function txDone(tx){return new Promise((resolve,reject)=>{tx.oncomplete=resolve;tx.onabort=()=>reject(tx.error || new Error('Salvarea a eșuat.'));tx.onerror=()=>{};});}
function status(message){saveMessage=message;const node=document.getElementById('save-status');if(node)node.textContent=message;}
function updateCheckLabel(){return updateChecking?'Verific actualizările…':'Verifică actualizări';}
function refreshUpdateControls(){
  for(const node of document.querySelectorAll('.update-check')){
    node.disabled=updateChecking||courseChecking;
    const label=node.querySelector('span');
    if(label)label.textContent=updateCheckLabel();
  }
  for(const node of document.querySelectorAll('.studio-course-action')){
    node.disabled=updateChecking||courseChecking;
  }
}
// Same identity contract as Study: the controlling worker reports its build,
// and an older worker falls back to the in-scope release.json it serves.
function controllerBuild(controller,timeout=1500){
  return new Promise(resolve=>{
    if(!controller)return resolve({state:'uncontrolled'});
    const channel=new MessageChannel(),timer=setTimeout(()=>{channel.port1.close();resolve({state:'unknown'});},timeout);
    channel.port1.onmessage=event=>{
      clearTimeout(timer);channel.port1.close();
      resolve(typeof event.data?.buildId==='string'?{state:'known',buildId:event.data.buildId}:{state:'unknown'});
    };
    try{controller.postMessage({type:'BUILD_ID'},[channel.port2]);}
    catch{clearTimeout(timer);resolve({state:'unknown'});}
  });
}
async function activeBuildId(){
  const controller=navigator.serviceWorker?.controller;
  if(!controller)return {state:'uncontrolled'};
  const answer=await controllerBuild(controller);
  if(answer.state!=='unknown')return answer;
  try{
    const response=await fetch(new URL('./release.json',document.baseURI),{cache:'no-store'});
    if(!response.ok || navigator.serviceWorker.controller!==controller)return {state:'unknown'};
    const data=await response.json();
    return typeof data.buildId==='string'?{state:'known',buildId:data.buildId}:{state:'unknown'};
  }catch{return {state:'unknown'};}
}
async function latestRelease(){
  const controller=new AbortController(),timer=setTimeout(()=>controller.abort(),8000);
  try{
    const response=await fetch(new URL(`./release.json?ts=${Date.now()}`,document.baseURI),{cache:'no-store',signal:controller.signal});
    if(!response.ok)return null;
    const data=await response.json();
    return typeof data.buildId==='string' ? data : null;
  }catch{return null;}finally{clearTimeout(timer);}
}
function waitForInstalledWorker(target,timeout=15000){
  return new Promise(resolve=>{
    if(!target)return resolve('failed');
    const deadline=Date.now()+timeout;
    let watched=null,finished=false;
    const finish=status=>{if(finished)return;finished=true;clearInterval(timer);resolve(status);};
    const check=()=>{
      if(target.waiting)return finish('waiting');
      const installing=target.installing;
      if(installing && installing!==watched){
        watched=installing;
        installing.addEventListener('statechange',()=>{
          if(installing.state==='redundant')finish('failed');
          else if(target.waiting)finish('waiting');
        });
      }
      if(watched?.state==='redundant')return finish('failed');
      if(Date.now()>deadline)return finish('timeout');
    };
    const timer=setInterval(check,200);check();
  });
}
function reloadForUpdate(){
  // Every reload path funnels here, so a controlled reload happens exactly once.
  if(swReloading)return;
  swReloading=true;location.reload();
}
// One decision point for every update transition: explicit activation,
// an unsolicited `controllerchange`, and a force refresh all pass through here.
// Concurrent requests coalesce into one attempt, the active draft is drained
// immediately before the reload, and a rejected write leaves the editor mounted
// with the user's text. `swReloading` is set only on the successful path.
let transition=null;
async function updateTransition(reason){
  if(swReloading)return 'reloaded';
  if(transition)return transition;
  // A mark waiting to be bound is real work the user can see; a reload would
  // discard it silently.
  if(!canLeaveCase())return 'guarded';
  transition=(async()=>{
    // Editing stays possible while a worker activates, so this drain happens
    // immediately before the reload and sees every edit made during the wait.
    try{
      let id;
      do{id=draft?.id;await flushSaves(id);}while(draft?.id!==id);
    }
    catch(error){toast(`Proiectul nu a putut fi salvat. ${error.message}`,true);return 'refused';}
    if(!canLeaveCase())return 'guarded';
    reloadForUpdate();
    return 'reloaded';
  })();
  try{return await transition;}finally{transition=null;}
}
async function forceRefresh(){
  const outcome=await updateTransition('force');
  return outcome==='reloaded';
}
let activationRequest=null;
function activateUpdate(){
  if(!activationRequest)activationRequest=activateWaitingWorker().finally(()=>{activationRequest=null;});
  return activationRequest;
}
async function activateWaitingWorker(){
  let waiting=registration?.waiting;
  if(!waiting){
    const status=await waitForInstalledWorker(registration,4000);
    if(status==='waiting')waiting=registration.waiting;
  }
  if(!waiting)return false;
  // The activation request is only sent after the same transition check that
  // guards a reload: a rejected write means the worker is not asked to activate.
  if(!canLeaveCase())return false;
  try{await flushSaves(draft?.id);}
  catch(error){toast(`Proiectul nu a putut fi salvat. ${error.message}`,true);return false;}
  const activated=new Promise(resolve=>{
    const changed=()=>{clearTimeout(timer);resolve(true);};
    const timer=setTimeout(()=>{navigator.serviceWorker.removeEventListener('controllerchange',changed);resolve(false);},5000);
    navigator.serviceWorker.addEventListener('controllerchange',changed,{once:true});
  });
  waiting.postMessage({type:'ACTIVATE_UPDATE'});
  if(await activated){
    return await updateTransition('activate')==='reloaded';
  }
  toast('Actualizarea nu s-a activat. Verifică din nou actualizările.',true);
  return false;
}
async function checkAppUpdate(){
  if(!registration)return 'unavailable';
  if(!navigator.serviceWorker.controller)return 'uncontrolled';
  const [latest,current]=await Promise.all([latestRelease(),activeBuildId()]);
  const stable=new URL('./sw.js',document.baseURI).href;
  if(registration.active?.scriptURL!==stable)registration=await navigator.serviceWorker.register('./sw.js',{scope:'./',updateViaCache:'none'});
  if(registration.waiting)return 'waiting';
  try{await registration.update();}catch{if(!latest)return 'offline';throw new Error('Actualizarea aplicației a eșuat.');}
  if(registration.waiting || registration.installing){
    if(await waitForInstalledWorker(registration,15000)==='waiting')return 'waiting';
  }
  if(!latest?.buildId)return 'offline';
  if(current.state!=='known')return 'unknown';
  if(latest.buildId!==current.buildId){
    return 'reload';
  }
  return 'current';
}

async function storedOfficialPack(){
  return await req(db.transaction('meta').objectStore('meta').get(officialPackKey)) ?? null;
}

function courseSummary(record){
  if(!record)return null;
  const {id,revision,title}=record.pack;
  return {pack:{id,revision,title},hostedSha256:record.hostedSha256};
}
async function officialSummary(){
  const meta=db.transaction('meta','readwrite').objectStore('meta');
  const summary=await req(meta.get('officialSummary'));
  if(summary!==undefined)return summary;
  const legacy=courseSummary(await req(meta.get(officialPackKey)));
  meta.put(legacy,'officialSummary');
  return legacy;
}
async function checkCoursePack(){
  const base=defaultPackBaseUrl(location.href);
  const [manifest,installed]=await Promise.all([fetchDefaultPackManifest(base),officialSummary()]);
  officialPack=installed;
  if(!manifest)return 'Pachetul de curs nu este disponibil pentru descărcare.';
  if(!defaultPackAction(manifest,officialPack))return 'Pachetul de curs este la zi.';
  const controller=new AbortController();
  const timer=setTimeout(()=>controller.abort(),120000);
  let file;
  try{file=await downloadDefaultPack(base,manifest,controller.signal);}
  finally{clearTimeout(timer);}
  const {files}=await archiveJob('read',{file});
  const prepared=await validateFiles(files);
  validateDefaultPackContents(prepared.pack,manifest);
  validatePack(packWithoutAnswerBanks(prepared.pack));

  const tx=db.transaction('meta','readwrite'),done=txDone(tx),meta=tx.objectStore('meta');
  const current=await req(meta.get('officialSummary'));
  const action=defaultPackAction(manifest,current);
  const next=action?{pack:prepared.pack,files:prepared.blobs,hostedSha256:manifest.sha256}:current;
  if(action){meta.put(next,officialPackKey);meta.put(courseSummary(next),'officialSummary');}
  await done;
  officialPack=courseSummary(next);
  if(!action)return 'Pachetul de curs este la zi.';
  return action==='update'?`Pachetul de curs a fost actualizat la versiunea ${manifest.revision}.`:
    `Pachetul de curs, versiunea ${manifest.revision}, a fost descărcat.`;
}

async function downloadCoursePack(){
  if(updateChecking||courseChecking)return;
  courseChecking=true;refreshUpdateControls();
  try{toast(await checkCoursePack());}
  finally{courseChecking=false;if(showStudioMenu)render();}
}

async function checkForUpdates(){
  if(updateChecking||courseChecking)return;
  updateChecking=true;refreshUpdateControls();
  const [app,course]=await Promise.allSettled([checkAppUpdate(),checkCoursePack()]);
  const courseMessage=course.status==='fulfilled'?course.value:
    `Pachetul de curs nu a putut fi verificat. ${course.reason?.message || ''}`.trim();
  const appStatus=app.status==='fulfilled'?app.value:'failed';
  if(showStudioMenu)render();
  try{
    if(appStatus==='waiting'){
      toast(`Se aplică versiunea nouă a aplicației. ${courseMessage}`,course.status==='rejected');
      await activateUpdate();return;
    }
    if(appStatus==='reload'){
      toast(`Versiunea nouă a aplicației necesită reîncărcarea paginii. ${courseMessage}`,course.status==='rejected');
      if(navigator.onLine)await forceRefresh();
      return;
    }
    const appMessage={current:'Aplicația este la zi.',unavailable:'Actualizarea aplicației nu este disponibilă în acest browser.',
      unknown:'Versiunea instalată nu a putut fi identificată. Reîncarcă pagina și încearcă din nou.',
      uncontrolled:'Aplicația nu rulează încă din memoria offline. Reîncarcă pagina o dată.',
      offline:'Reconectează-te la internet și încearcă din nou.',
      failed:'Actualizările aplicației nu au putut fi verificate.'}[appStatus] || 'Actualizările aplicației nu au putut fi verificate.';
    toast(`${appMessage} ${courseMessage}`,appStatus!=='current'||course.status==='rejected');
  }finally{updateChecking=false;refreshUpdateControls();}
}
// Per-draft write generations. `committed` is the newest generation known to be
// on disk; `dirty` is the newest edit that still needs writing. Both belong to
// one draft: a switch cannot make another draft's edit look saved.
const saveState=new Map();
function stateFor(id){
  if(!saveState.has(id))saveState.set(id,{dirty:0,committed:0,inFlight:null,timer:null,deleted:false});
  return saveState.get(id);
}
function changed(){
  if(!draft)return;
  // The timer captures the draft identity, never the live `draft` binding, so a
  // later draft switch cannot redirect a pending write.
  const id=draft.id;
  const state=stateFor(id);
  state.dirty++;
  status('Se salvează…');
  clearTimeout(state.timer);
  state.timer=setTimeout(()=>{saveNow(id).catch(error=>{status('Nesalvat');toast(error.message,true);});},450);
}
function remember(){
  resetEditGroup();
  if(!draft)return;
  undoSnapshot={pack:structuredClone(draft.pack),files:new Map(draft.files)};
  const undo=document.getElementById('studio-undo');if(undo)undo.disabled=false;
}
function changeCase(fn){remember();fn(currentCase());changed();}

// One write per draft at a time. A write captures the identity, generation and
// payload together, from the project registered under that id; edits arriving
// during a write raise that draft's generation and are coalesced into one
// follow-up write. A deleted draft is never written back.
async function saveNow(id=draft?.id){
  if(!id)return;
  const state=stateFor(id),project=projects.get(id);
  clearTimeout(state.timer);
  if(!project || state.deleted)return;
  if(state.inFlight){
    await state.inFlight;
    // The write that just finished may already cover this generation.
    if(state.committed>=state.dirty)return;
    return saveNow(id);
  }
  if(state.committed>=state.dirty)return;
  const generation=state.dirty;
  const card=state.inFlight=(async()=>{
    // Snapshot by identity: a later switch cannot change what this write sends.
    const files=new Map(project.files);
    const record={...project,updatedAt:Date.now()};
    const entry=draftSummary(record);
    project.storageToken=await writeDraft(db,record,files,project.savedFiles ?? new Map());
    project.savedFiles=files;project.legacy=false;
    // A delete that landed while this write was open wins over it.
    if(state.deleted)return;
    state.committed=Math.max(state.committed,generation);
    drafts=drafts.filter(row=>row.id!==entry.id);drafts.push(entry);
    if(draft?.id===id)status(state.committed>=state.dirty?'Salvat local':'Se salvează…');
  })();
  let failed=null;
  try{await card;}catch(error){failed=error;}
  finally{state.inFlight=null;}
  if(failed)throw failed;
  // Coalesced edits from during the write get exactly one follow-up write, and
  // its failure reaches the caller so a transition can refuse to reload.
  if(!state.deleted && state.committed<state.dirty)await saveNow(id);
}

// Drains one draft through its own newest dirty generation. A clean draft
// returns immediately; failures reach the caller so a transition can refuse to
// proceed and keep the edits available for retry.
async function flushSaves(id=draft?.id){
  if(!id)return;
  const state=stateFor(id);
  if(state.deleted)return;
  while(state.inFlight || state.committed<state.dirty)await saveNow(id);
}

let pendingFocus=null;
const focusField=id=>{pendingFocus=id;};
function applyPendingFocus(){
  if(pendingFocus){
    const node=document.querySelector(`[data-field-id="${pendingFocus}"]`);
    pendingFocus=null;
    if(node){node.focus();node.select();}
  }
}
function syncChapterLabel(id,label){
  for(const node of document.querySelectorAll(`[data-chapter-label="${id}"]`))node.textContent=label||'Capitol fără nume';
}
// One Undo boundary per user action. A focus/edit group takes its pre-edit
// snapshot on the first actual input and resets it when focus leaves, so a
// whole text edit undoes in one click and a pure focus keeps the previous Undo.
let editGroup=null;
function takeEditSnapshot(key){
  if(editGroup===key)return null;
  editGroup=key;
  return {pack:structuredClone(draft.pack),files:new Map(draft.files)};
}
function snapshotFor(key){
  const snapshot=takeEditSnapshot(key);
  if(!snapshot)return;
  undoSnapshot=snapshot;
  const undo=document.getElementById('studio-undo');if(undo)undo.disabled=false;
}
function resetEditGroup(){editGroup=null;}

// An undoable text field: `apply(value)` runs after the snapshot is taken.
function editableField(label,value,apply,{textarea=false,help='',controlId=null}={}){
  const input=el(textarea?'textarea':'input',{...(textarea?{}:{type:'text'}),value,'data-field-id':controlId,
    oninput:event=>{if(!draft)return;snapshotFor(controlId || `field:${label}`);apply(event.target.value);changed();},
    onblur:resetEditGroup});
  return el('label',{class:'studio-field'},el('span',{},label),input,help?el('small',{class:'field-help'},help):null);
}
function selectField(label,rows,value,onChange){return el('label',{class:'studio-field'},el('span',{},label),el('select',{value,onchange:event=>onChange(event.target.value)},...rows.map(row=>el('option',{value:row.id,selected:row.id===value},row.label))));}

async function newPack(){
  if(draft)await flushSaves(draft.id);
  const id=uid('local'),chapters=[{id:'respiratory',label:'Respirator'},{id:'digestive',label:'Digestiv'},{id:'renal',label:'Renal'},{id:'bone',label:'Osos'}];
  const pack={format:'radiology-study-pack',version:1,id,revision:'1.0.0',title:'Pachet nou',description:'',language:'ro',source:{document:'',note:''},
    curriculum:{id:uid('curriculum'),title:'Radiologie',edition:'',chapters,scopes:[{id:'all',label:'Toată materia',chapterIds:chapters.map(c=>c.id)}]},diagnoses:[],cases:[]};
  openWorkspace({id,pack,files:new Map()});
  // A new draft has a record from the start, even if the user never types.
  changed();await saveNow(id);render();
}
async function openDraft(id){
  if(draft)await flushSaves(draft.id);
  const record=await loadDraft(db,id);
  requireThat(record,'Pachetul nu mai este disponibil.');
  await req(db.transaction('meta','readwrite').objectStore('meta').put(id,'activeId'));
  openWorkspace(projectFromRecord(record),{persistedId:id});
  if(record.migrationError)toast('Imaginile rămân în schița originală. Migrarea va fi reîncercată.',true);
  render();
}
// A draft written by an older release may validate but not convert. Opening it
// must not block the other drafts, and its record must stay recoverable, so the
// failure is carried on the project instead of thrown here.
function projectFromRecord(record){
  const files=new Map(record.files.map(({path,blob})=>[path,blob]));
  try{
    return {id:record.id,source:record.source,storageToken:record.storageToken,legacy:Boolean(record.migrationError),savedFiles:record.storageToken?new Map(files):new Map(),pack:packWithoutAnswerBanks(record.pack),files,conversionError:null};
  }catch(error){
    return {id:record.id,source:record.source,storageToken:record.storageToken,legacy:Boolean(record.migrationError),savedFiles:record.storageToken?new Map(files):new Map(),pack:record.pack,files,conversionError:error.message};
  }
}

async function copyCoursePack(){
  requireThat(officialPack,'Descarcă mai întâi pachetul de curs oficial.');
  if(draft)await flushSaves(draft.id);
  const {pack,files}=await storedOfficialPack();
  const next=projectFromRecord({id:`~course-copy:${crypto.randomUUID()}`,source:'course-copy',pack:structuredClone(pack),files});
  openWorkspace(next);
  changed();await saveNow(next.id);render();
  toast('Copia editabilă a pachetului de curs a fost creată.');
}
// A persisted draft opens clean: nothing has changed since its record was written.
// `dirty` stays at zero and `committed` is set to the same value, so a menu trip
// does not schedule a write for a draft the user never touched.
function openWorkspace(next,{persistedId=null}={}){
  if(draft && draft.id!==next.id)projects.delete(draft.id);
  draft=next;selectedDraftId=next.id;caseId=null;tab='case';showStudioMenu=false;pendingChapterId=null;
  undoSnapshot=null;resetEditGroup();caseViews.clear();scrollMemory.clear();
  editorPreferences.collapsedDiagnosisChapters=new Set();
  projects.set(next.id,next);
  const state=stateFor(next.id);
  state.deleted=false;
  if(persistedId && !state.inFlight){
    state.dirty=0;state.committed=0;state.deleted=false;
  }
  loadCaseNaming();
}

function undoEdit(){
  if(!undoSnapshot||!canLeaveCase())return;
  const previous=undoSnapshot;undoSnapshot=null;resetEditGroup();
  Object.assign(draft,previous);
  if(caseId&&!currentCase())caseId=null;
  changed();render();
}

function canLeaveCase(){
  if(!caseViews.get(caseId)?.pending)return true;
  toast('Leagă reperul de o observație sau renunță la el înainte de a continua.');
  return false;
}

const openCaseFile=()=>{
  if(!canLeaveCase())return;
  pendingChapterId=null;
  const chapters=draft?.pack.curriculum.chapters || [],dialog=modal('Alege capitolul',
    el('div',{class:'studio-chapter-choice'},el('p',{class:'modal-body'},chapters.length?'Radiografia va fi adăugată în capitolul pe care îl alegi.':'Pachetul nu are niciun capitol, iar un caz are nevoie de unul. Adaugă mai întâi un capitol în fila „Programă”.'),
      chapters.length?el('div',{class:'studio-chapter-picker'},...chapters.map(chapter=>button([icon('book',15),el('span',{class:'studio-chapter-label'},chapter.label)],
        ()=>{dialog.close();pendingChapterId=chapter.id;document.getElementById('add-image').click();},'button secondary studio-chapter-option'))):null),
    [button('Renunță',()=>dialog.close(),'button ghost')]);
};

const scrollMemory=new Map();

function captureScroll(root){
  for(const node of root.querySelectorAll('[data-scroll-key]'))scrollMemory.set(node.dataset.scrollKey,{top:node.scrollTop,left:node.scrollLeft});
}

function restoreScroll(root){
  for(const node of root.querySelectorAll('[data-scroll-key]')){
    const saved=scrollMemory.get(node.dataset.scrollKey);
    if(saved){node.scrollTop=saved.top;node.scrollLeft=saved.left;}
  }
}

function renderCaseList(){
  const current=document.getElementById('studio-case-list');
  if(!current)return;
  captureScroll(document);
  current.replaceWith(groupedCaseList());
  restoreScroll(document);
}

function renderSidebarNav(){
  const current=document.querySelector('.studio-sidebar-nav');
  if(!current)return;
  captureScroll(document);
  current.replaceWith(sidebarNav());
  restoreScroll(document);
}

function render(){
  const root=document.getElementById('studio');
  captureScroll(root);
  workbench?.destroy();workbench=null;
  if(showStudioMenu||!draft){
    root.replaceChildren(studioLanding({drafts,activeId:selectedDraftId,onNew:act(newPack),
      officialPack:officialPack?.pack,onDownloadCourse:act(downloadCoursePack),onCopyCourse:act(copyCoursePack),courseChecking,
      onOpenZip:()=>document.getElementById('open-pack').click(),onOpenDraft:act(openDraft),onDeleteDraft:act(deleteDraft),
      onExport:act(exportDraft),onUpdate:act(checkForUpdates),updateChecking,updateLabel:updateCheckLabel()}));
    return;
  }
  if(draft.conversionError){
    // The draft's own record stays on disk untouched. Exporting it preserves the
    // original pack and image bytes, so it remains recoverable from here.
    root.replaceChildren(el('div',{class:'studio-empty studio-empty-select'},
      el('aside',{class:'setup-aside'},el('div',{class:'round-icon'},icon('info',25)),
        el('h2',{},`„${draft.pack.title}” nu poate fi editat în această versiune.`),
        el('p',{},'Schița este păstrată pe dispozitiv. Notițele ei vechi depășesc spațiul unei secțiuni, deci Studio nu o poate converti fără să piardă text. Export-o ca să o recuperezi în altă versiune.'),
        el('p',{class:'field-help'},draft.conversionError),
        el('div',{class:'button-row'},
          button([icon('back',16),'Meniu'],act(async()=>{showStudioMenu=true;render();}),'button secondary'),
          button([icon('download',16),'Exportă originalul'],act(exportDraft),'button')))));
    return;
  }
  const workspaceHeader=studioWorkspaceHeader({title:draft.pack.title,source:draft.source,status:saveMessage,onMenu:act(async()=>{
    if(!canLeaveCase())return;
    // The second Meniu click must always reach the landing screen. An already
    // saved draft has nothing to drain, and a failed write keeps the editor open
    // with an error instead of trapping the user on this screen.
    await flushSaves(draft?.id);
    showStudioMenu=true;render();
  })});
  const sidebarToggle=button(icon('menu',18),()=>{
    sidebarCollapsed=!sidebarCollapsed;
    try{localStorage.setItem(navPreferenceKey,String(sidebarCollapsed));}catch{}
    document.querySelector('.studio-layout')?.classList.toggle('studio-nav-collapsed',sidebarCollapsed);
    syncSidebarToggle(sidebarToggle);
  },'icon-button studio-sidebar-toggle',{'aria-controls':'studio-sidebar'});
  syncSidebarToggle(sidebarToggle);
  const side=el('aside',{class:'studio-sidebar',id:'studio-sidebar','data-scroll-key':'sidebar'},
    el('div',{class:'studio-sidebar-head'},workspaceHeader,sidebarToggle),sidebarNav());
  const work=el('main',{class:'studio-workspace','data-scroll-key':`workspace:${tab}`});
  if(tab!=='case')work.append(el('div',{class:'studio-section-tools'},undoControl()));
  if(tab==='case')renderCaseEditor(work);
  else if(tab==='catalogue')renderCatalogue(work);
  else renderCurriculum(work);
  root.replaceChildren(el('div',{class:`studio-layout studio-layout-compact${sidebarCollapsed?' studio-nav-collapsed':''}`},side,work));
  restoreScroll(root);
  workbench?.restoreScroll();
  applyPendingFocus();
}

function sidebarNav(){
  editorPreferences.caseListOpen ??= false;
  const caseListOpen=editorPreferences.caseListOpen;
  const caseToggle=button([icon('book',16),el('span',{class:'studio-section-label'},'Cazuri & repere'),
    el('span',{class:'studio-section-arrow'},icon(caseListOpen?'chevron-down':'chevron-up',15))],
  ()=>{
    if(tab!=='case'){tab='case';editorPreferences.caseListOpen=true;render();return;}
    editorPreferences.caseListOpen=!caseListOpen;renderSidebarNav();
  },`studio-section-button${tab==='case'?' active':''}`,{'aria-expanded':String(caseListOpen),'aria-controls':caseListOpen?'studio-case-list':null});
  const sections=[['catalogue','Diagnostice','search'],['curriculum','Programă','exam']];
  return el('nav',{class:'studio-sidebar-nav','aria-label':'Secțiuni Studio'},
    el('section',{class:'studio-case-section'},caseToggle,caseListOpen?caseSectionBody():null),
    ...sections.map(([id,label,name])=>button([icon(name,16),el('span',{class:'studio-section-label'},label)],
      ()=>{if(tab!==id&&canLeaveCase()){tab=id;render();}},`studio-section-button${tab===id?' active':''}`,{'aria-current':tab===id?'page':null})));
}

function caseSectionBody(){
  return el('div',{class:'studio-case-section-body'},
    button([icon('plus',14),'Adaugă radiografie'],openCaseFile,'button secondary studio-case-add'),
    groupedCaseList());
}

function groupedCaseList(){
  const cases=draft.pack.cases,chapters=draft.pack.curriculum.chapters;
  const expanded=editorPreferences.chapters ??= {};
  const groups=chapters.map(chapter=>({id:chapter.id,label:chapter.label,cases:cases.filter(item=>item.chapterId===chapter.id)}));
  const orphaned=cases.filter(item=>!chapters.some(chapter=>chapter.id===item.chapterId));
  if(orphaned.length)groups.push({id:'',label:'Fără capitol',cases:orphaned});
  const accents=['var(--teal)','var(--orange)','var(--info-ink)','var(--red)'];
  const list=el('div',{class:'studio-case-list',id:'studio-case-list','data-scroll-key':'case-list'});
  groups.forEach((group,index)=>{
    if(!group.cases.length)return;
    const open=Boolean(expanded[group.id]),bodyId=`studio-case-group-${group.id || 'orphaned'}`;
    const head=button([icon(open?'chevron-down':'chevron-up',14),el('span',{class:'studio-case-group-label','data-chapter-label':group.id||null},group.label),
      el('span',{class:'studio-case-count'},String(group.cases.length))],
    ()=>{expanded[group.id]=!open;renderCaseList();},'studio-case-group-head',
    {'aria-expanded':String(open),'aria-controls':bodyId,title:`${group.label} · ${caseCount(group.cases.length)}`});
    head.style.setProperty('--chapter-accent',accents[index%accents.length]);
    list.append(el('section',{class:'studio-case-group'},head,open?el('div',{class:'studio-case-group-body',id:bodyId,'data-scroll-key':`chapter:${group.id || 'orphaned'}`},...group.cases.map(caseButton)):null));
  });
  if(!cases.length)list.append(el('p',{class:'studio-case-empty'},'Niciun caz adăugat. Adaugă o radiografie pentru a începe.'));
  return list;
}

function caseButton(item){
  return button(el('span',{class:'studio-case-title'},item.title),()=>{
    if(caseId===item.id&&tab==='case')return;
    if(canLeaveCase()){caseId=item.id;tab='case';render();}
  },`studio-case ${caseId===item.id?'active':''}`,{'aria-current':caseId===item.id?'true':null});
}

function syncSidebarToggle(toggle){
  const label=sidebarCollapsed?'Extinde lista cazurilor':'Restrânge lista cazurilor';
  toggle.title=label;
  toggle.setAttribute('aria-label',label);
  toggle.setAttribute('aria-expanded',String(!sidebarCollapsed));
}

function undoControl(){
  return button('Anulează ultima editare',undoEdit,'button ghost',{id:'studio-undo',disabled:!undoSnapshot});
}

function renderCaseEditor(work){
  const item=currentCase();
  if(!item){
    work.append(el('div',{class:'studio-empty studio-empty-select'},
      el('aside',{class:'setup-aside'},el('div',{class:'round-icon'},icon('image',25)),
        el('h2',{},'Alege un caz pentru a-l edita'),
        el('p',{},'Selectează un caz din lista „Cazuri & repere” din stânga pentru a-i edita imaginile, reperele și explicațiile.'),
        el('p',{class:'field-help'},'Poți adăuga o radiografie nouă cu „Adaugă radiografie”; alegi capitolul înainte de a selecta imaginea.')),
      draft.pack.cases.length?null:button([icon('plus',14),'Adaugă radiografie'],openCaseFile,'button secondary')),undoControl());
    return;
  }
  const state=caseView();
  workbench=annotationWorkbench({item,pack:draft.pack,files:draft.files,state,preferences:editorPreferences,remember,changed,ensureV2,uid,
    onUpload:role=>{pendingUpload={role,caseId,project:draft};document.getElementById('add-case-image').click();},
    onPreview:(imageId,comparisonId)=>showCasePreview(item,imageId||state.imageId,comparisonId),
    onDelete:act(()=>deleteCase(item)),
    onDeleteImage:act(id=>deleteImage(id)),
    undoControl:undoControl(),
    renderNotes:controls=>renderCaseNotes(item,controls),
    onNamingChange:saveCaseNaming,
    onRenameCases:act(renameAllCases),
  });
  work.classList.add('studio-case-workspace');
  work.append(workbench.node);
}

const skipDeleteKeys={
  case:'radioeasy-studio-skip-delete',
  chapter:'radioeasy-studio-skip-chapter-delete',
  scope:'radioeasy-studio-skip-scope-delete',
  diagnosis:'radioeasy-studio-skip-diagnosis-delete',
  image:'radioeasy-studio-skip-image-delete',
  draft:'radioeasy-studio-skip-draft-delete',
  rename:'radioeasy-studio-skip-rename',
};

const namingPreferenceKey='radioeasy-studio-case-naming';
function caseNaming(){
  editorPreferences.naming ??= {mode:'prefix',prefix:'Cazul'};
  return editorPreferences.naming;
}
function saveCaseNaming(){
  try{localStorage.setItem(namingPreferenceKey,JSON.stringify(caseNaming()));}catch{}
}
function loadCaseNaming(){
  try{
    const saved=JSON.parse(localStorage.getItem(namingPreferenceKey) || 'null');
    if(saved && typeof saved==='object'){
      editorPreferences.naming={mode:saved.mode==='diagnosis'?'diagnosis':'prefix',
        prefix:typeof saved.prefix==='string' && saved.prefix.trim()?saved.prefix:'Cazul'};
    }
  }catch{}
}
function nextCaseTitle(){
  const naming=caseNaming(),placeholder={id:'pending',chapterId:'',diagnosisIds:[],sections:[],annotations:[],images:[]};
  return caseTitles({cases:[...draft.pack.cases,placeholder],diagnoses:draft.pack.diagnoses},
    {mode:naming.mode,prefix:naming.prefix}).at(-1);
}
// A generated prefix name is a placeholder the user never edited: replacing it when the
// diagnosis arrives loses nothing, because diagnosis mode cannot name a case before then.
// Both the current prefix and the default one count, so a prefix edit does not freeze it.
function placeholderTitle(item){
  const index=draft.pack.cases.indexOf(item);
  if(index<0)return false;
  const number=String(index+1).padStart(2,'0'),prefixes=new Set([caseNaming().prefix.trim() || 'Cazul','Cazul']);
  return [...prefixes].some(prefix=>item.title===`${prefix} ${number}`);
}
function renameCaseByDiagnosis(item){
  const diagnosis=draft.pack.diagnoses.find(row=>row.id===item.diagnosisIds[0]);
  if(!diagnosis || !placeholderTitle(item))return;
  item.title=caseTitle(diagnosis,diagnosisRank(draft.pack.cases,item));
}

async function renameAllCases(){
  if(!draft||!draft.pack.cases.length){toast('Nu există cazuri de redenumit.');return;}
  const naming=caseNaming(),count=draft.pack.cases.length;
  if(!await confirmDestructive({key:skipDeleteKeys.rename,iconName:'refresh',title:'Redenumește toate cazurile',label:'Redenumește cazurile',
    message:`Toate cele ${count} ${count===1?'caz primește':'cazuri primesc'} un nume generat, iar numele scrise de tine se pierd. `+
      (naming.mode==='diagnosis'?'Numărul urmează diagnosticul pozitiv; cazurile fără diagnostic primesc prefixul ales.':'Numerele urmează ordinea cazurilor din listă.')}))return;
  remember();
  const titles=caseTitles(draft.pack,{mode:naming.mode,prefix:naming.prefix});
  draft.pack.cases.forEach((item,index)=>{item.title=titles[index];});
  changed();await saveNow();render();
  toast('Numele cazurilor au fost regenerate.');
}

function confirmDestructive({key,title,message,label,iconName='trash'}){
  return new Promise(resolve=>{
    let skip=false;try{skip=localStorage.getItem(key)==='off';}catch{}
    if(skip){resolve(true);return;}
    let answer=false;
    const box=el('input',{type:'checkbox'});
    const dialog=modal(title,
      el('div',{class:'studio-confirm'},el('p',{},message),
        el('label',{class:'studio-confirm-skip'},box,el('span',{},'Nu mai afișa acest mesaj'))),
      [button('Renunță',()=>dialog.close(),'button ghost'),
        button([icon(iconName,15),label],()=>{answer=true;try{localStorage.setItem(key,box.checked?'off':'on');}catch{}dialog.close();},`button ${iconName==='trash'?'danger':'secondary'}`)]);
    dialog.addEventListener('close',()=>resolve(answer),{once:true});
  });
}

function removeCases(ids){
  const set=new Set(ids),removed=draft.pack.cases.filter(row=>set.has(row.id));
  draft.pack.cases=draft.pack.cases.filter(row=>!set.has(row.id));
  for(const row of draft.pack.cases){
    if(row.comparisons)row.comparisons=row.comparisons.filter(comparison=>!set.has(comparison.caseId));
    const differentials=row.sections.find(section=>section.id==='differentials');
    for(const entry of differentials?.items||[])if(set.has(entry.targetCaseId))delete entry.targetCaseId;
  }
  const used=new Set(draft.pack.cases.flatMap(row=>row.images.map(image=>image.path)));
  for(const item of removed)for(const image of item.images)if(!used.has(image.path))draft.files.delete(image.path);
  for(const id of ids)caseViews.delete(id);
}

async function deleteCase(item){
  if(!draft||!item)return;
  const index=draft.pack.cases.findIndex(row=>row.id===item.id);
  if(index<0)return;
  if(!await confirmDestructive({key:skipDeleteKeys.case,title:'Șterge cazul',label:'Șterge cazul',
    message:`Ștergi definitiv „${item.title}”? Se elimină imaginile, reperele și notițele acestui caz.`}))return;
  remember();
  removeCases([item.id]);
  caseId=(draft.pack.cases[index] || draft.pack.cases[index-1])?.id || null;
  tab='case';
  changed();await saveNow();render();
  toast('Cazul a fost șters.');
}

async function deleteChapter(chapter){
  if(!draft)return;
  const chapters=draft.pack.curriculum.chapters;
  if(chapters.length<=1){toast('Păstrează cel puțin un capitol: fiecare caz are nevoie de unul.',true);return;}
  const ids=draft.pack.cases.filter(item=>item.chapterId===chapter.id).map(item=>item.id);
  if(ids.length && !await confirmDestructive({key:skipDeleteKeys.chapter,title:'Șterge capitolul',label:'Șterge capitolul',
    message:`Capitolul „${chapter.label || 'fără nume'}” are ${caseCount(ids.length)}. Ștergerea capitolului șterge și ${ids.length===1?'acest caz':'aceste cazuri'}, împreună cu reperele și notițele lor.`}))return;
  remember();
  removeCases(ids);
  draft.pack.curriculum.chapters=chapters.filter(row=>row.id!==chapter.id);
  for(const scope of draft.pack.curriculum.scopes||[])scope.chapterIds=scope.chapterIds.filter(id=>id!==chapter.id);
  draft.pack.curriculum.scopes=(draft.pack.curriculum.scopes||[]).filter(scope=>scope.chapterIds.length);
  if(!draft.pack.curriculum.scopes.length)draft.pack.curriculum.scopes=[{id:uid('scope'),label:'Toată materia',chapterIds:draft.pack.curriculum.chapters.map(row=>row.id)}];
  // A diagnosis still used by a surviving case is kept, not orphaned: drop the
  // deleted chapter and re-home it to the surviving chapters of its cases.
  const surviving=new Map(draft.pack.cases.map(item=>[item.id,item.chapterId]));
  for(const diagnosis of draft.pack.diagnoses){
    diagnosis.chapterIds=diagnosis.chapterIds.filter(id=>id!==chapter.id);
    const referring=[...new Set(draft.pack.cases.filter(item=>item.diagnosisIds.includes(diagnosis.id))
      .map(item=>surviving.get(item.id)))];
    if(referring.length)diagnosis.chapterIds=[...new Set([...diagnosis.chapterIds,...referring])];
  }
  draft.pack.diagnoses=draft.pack.diagnoses.filter(diagnosis=>diagnosis.chapterIds.length);
  if(caseId&&!currentCase())caseId=null;
  changed();await saveNow();render();
  toast('Capitolul a fost șters.');
}

async function deleteScope(scope){
  if(!draft)return;
  const scopes=draft.pack.curriculum.scopes;
  if(scopes.length<=1){toast('Păstrează cel puțin un domeniu de examen.',true);return;}
  if(!await confirmDestructive({key:skipDeleteKeys.scope,title:'Șterge domeniul',label:'Șterge domeniul',
    message:`Ștergi domeniul „${scope.label || 'fără nume'}”? Capitolele și cazurile rămân neschimbate.`}))return;
  remember();
  draft.pack.curriculum.scopes=scopes.filter(row=>row.id!==scope.id);
  changed();await saveNow();render();
  toast('Domeniul a fost șters.');
}

async function deleteDiagnosis(diagnosis){
  if(!draft)return;
  const used=draft.pack.cases.filter(item=>item.diagnosisIds.includes(diagnosis.id)).length;
  if(used && !await confirmDestructive({key:skipDeleteKeys.diagnosis,title:'Șterge diagnosticul',label:'Șterge diagnosticul',
    message:`Diagnosticul „${diagnosis.label}” este folosit de ${caseCount(used)}. Se elimină și din ${used===1?'acel caz':'acele cazuri'}.`}))return;
  remember();
  draft.pack.diagnoses=draft.pack.diagnoses.filter(row=>row.id!==diagnosis.id);
  for(const item of draft.pack.cases)item.diagnosisIds=item.diagnosisIds.filter(id=>id!==diagnosis.id);
  changed();await saveNow();render();
  toast('Diagnosticul a fost șters.');
}

async function deleteImage(imageId){
  const item=currentCase();
  if(!item||!imageId)return;
  // A mark waiting to be bound has no note yet; deleting its image first would
  // silently discard it. Require the mark to be bound or discarded.
  if(!canLeaveCase())return;
  const image=item.images.find(row=>row.id===imageId);
  if(!image){toast('Imaginea nu mai există în acest caz.',true);return;}
  if(item.images.length<=1){toast('Cazul are nevoie de cel puțin o imagine.',true);return;}
  if(!await confirmDestructive({key:skipDeleteKeys.image,title:'Șterge imaginea',label:'Șterge imaginea',
    message:'Ștergi imaginea selectată? Reperele desenate pe ea se șterg.'}))return;
  remember();
  item.images=item.images.filter(row=>row.id!==imageId);
  item.annotations=(item.annotations||[]).filter(row=>row.imageId!==imageId);
  for(const row of draft.pack.cases)if(row.comparisons)row.comparisons=row.comparisons.filter(comparison=>!(comparison.caseId===item.id&&comparison.imageId===imageId));
  const used=new Set(draft.pack.cases.flatMap(row=>row.images.map(candidate=>candidate.path)));
  if(!used.has(image.path))draft.files.delete(image.path);
  if(item.images.some(row=>row.role!==undefined) && !item.images.some(row=>row.role==='primary'))item.images[0].role='primary';
  const state=caseView();
  state.imageId=item.images[0].id;state.comparisonId=null;
  changed();await saveNow();render();
  toast('Imaginea a fost ștearsă.');
}

async function deleteDraft(entry){
  if(!entry)return;
  if(!await confirmDestructive({key:skipDeleteKeys.draft,title:'Șterge pachetul',label:'Șterge pachetul',
    message:`Ștergi pachetul „${entry.title || 'fără titlu'}”? Se elimină schița locală, cu cazurile, imaginile și notițele ei. Exportă-l mai întâi dacă vrei să îl păstrezi.`}))return;
  const isActive=draft?.id===entry.id;
  const state=stateFor(entry.id);
  // Drain whatever is already queued for this draft first, so the delete is the
  // last operation on the record. Then mark it dead: a timer or a completion
  // callback that fires later must not recreate it.
  clearTimeout(state.timer);
  try{await flushSaves(entry.id);}catch{/* A failed pending write is still deleted. */}
  await eraseDraft(db,entry.id);
  state.deleted=true;state.committed=state.dirty;
  if(selectedDraftId===entry.id)selectedDraftId=null;
  projects.delete(entry.id);
  if(isActive){
    draft=null;caseId=null;showStudioMenu=true;scrollMemory.clear();undoSnapshot=null;
  }
  drafts=drafts.filter(row=>row.id!==entry.id);
  document.getElementById('modal').close();
  render();toast('Pachetul a fost șters.');
}

// The shared dialog is reused, so the outgoing viewer is destroyed before the
// new content replaces it: its own `close` never fires when it is replaced.
function showCasePreview(selected,initialImageId,initialComparisonId){
  const pack=structuredClone(draft.pack),files=draft.files;
  sanitiseForExport(pack);
  function show(item,imageId,comparisonId){
    const notes=caseInterpretation(item,id=>viewer.selectItem(id),{pack,onOpenCase:target=>show(target)});
    const viewer=imageViewer(null,item,{initialImageId:imageId,initialComparisonId:comparisonId,loadAsset:path=>files.get(path),
      comparisons:caseComparisonLayers(pack,item),onSelect:id=>notes.select(id,true)});
    try{
      const dialog=modal(`Previzualizare Study · ${item.title}`,
        el('div',{class:'reader-grid studio-study-preview'},viewer.node,el('section',{class:'reader-notes'},notes.node)),
        [button('Înapoi la editare',()=>dialog.close(),'button secondary')],
        {className:'studio-preview-dialog',onDispose:()=>viewer.destroy()});
    }catch(error){viewer.destroy();throw error;}
  }
  show(pack.cases.find(row=>row.id===selected.id),initialImageId,initialComparisonId);
}

function diagnosisGroups(pack,query=''){
  const {diagnoses,curriculum:{chapters}}=pack;
  const chapterIds=new Set(chapters.map(chapter=>chapter.id));
  const ungrouped=new Map();
  const entries=diagnoses.map(diagnosis=>{
    if(diagnosis.chapterIds?.some(id=>chapterIds.has(id)))return diagnosis;
    ungrouped.set(diagnosis.id,diagnosis);
    return {...diagnosis,chapterIds:['']};
  });
  if(!ungrouped.size)return searchCatalogue(diagnoses,chapters,query);
  const groups=searchCatalogue(entries,[...chapters,{id:'',label:'Fără capitol'}],query);
  const fallback=groups.find(group=>group.id==='');
  if(fallback)fallback.items=fallback.items.map(diagnosis=>ungrouped.get(diagnosis.id));
  return groups;
}

function diagnosisChapter(chapter,content,{open=true,onToggle}={}){
  return el('details',{class:'diagnosis-chapter',open,ontoggle:onToggle},
    el('summary',{},chapter.label || 'Capitol fără nume'),content);
}

function positiveDiagnosisField(item){
  const selectedId=item.diagnosisIds[0];
  const diagnosis=draft.pack.diagnoses.find(row=>row.id===selectedId);
  const choose=button([icon('search',16),
    el('span',{id:'positive-diagnosis-value'},diagnosis?.label || 'Alege un diagnostic'),icon('chevron-down',14)],
    ()=>openPositiveDiagnosisPicker(item),
    'button secondary diagnosis-picker-trigger',{'aria-haspopup':'dialog','aria-labelledby':'positive-diagnosis-label positive-diagnosis-value'});
  return el('div',{class:'studio-field'},el('span',{id:'positive-diagnosis-label'},'Diagnosticul pozitiv'),choose);
}

function openPositiveDiagnosisPicker(item){
  const selectedId=item.diagnosisIds[0];
  const results=el('div',{class:'diagnosis-picker-results',id:'positive-diagnosis-results'});
  const search=el('input',{type:'search',autofocus:true,'aria-controls':results.id,oninput:refreshResults});
  function refreshResults(){
    const groups=diagnosisGroups(draft.pack,search.value);
    results.replaceChildren(...groups.map(group=>diagnosisChapter(group,
      el('div',{class:'diagnosis-chapter-content'},...group.items.map(diagnosis=>{
        const selected=diagnosis.id===selectedId;
        return button([el('span',{},diagnosis.label || 'Diagnostic fără denumire'),selected?icon('check',16):null],
          ()=>choose(diagnosis),'button secondary diagnosis-picker-option',{'aria-pressed':String(selected)});
      })))));
    if(!groups.length)results.append(el('p',{class:'studio-note',role:'status'},
      search.value.trim()?'Niciun diagnostic găsit.':'Catalogul nu conține diagnostice.'));
    results.scrollTop=0;
  }
  function choose(diagnosis){
    dialog.close();
    if(item!==currentCase() || diagnosis?.id===selectedId)return;
    changeCase(current=>{
      current.diagnosisIds=diagnosis?[diagnosis.id]:[];
      const section=current.sections.find(row=>row.id==='diagnosis');
      if(diagnosis && !section.items.length)section.items.push({id:uid('point'),text:diagnosis.label});
      if(caseNaming().mode==='diagnosis')renameCaseByDiagnosis(current);
    });
    render();
    document.querySelector('.diagnosis-picker-trigger')?.focus({preventScroll:true});
  }
  refreshResults();
  const dialog=modal('Alege diagnosticul pozitiv',el('div',{class:'diagnosis-picker'},
    el('label',{class:'studio-field'},el('span',{},'Caută după denumire sau cuvinte-cheie'),search),results),[
    selectedId?button('Elimină diagnosticul selectat',()=>choose(null),'button ghost'):null,
    button('Renunță',()=>dialog.close(),'button secondary'),
  ],{stacked:true});
  const title=dialog.querySelector('.modal-head h2');
  title.id='positive-diagnosis-picker-title';
  dialog.setAttribute('aria-labelledby',title.id);
  search.focus();
}

function renderCaseNotes(item,{observationControls,removeObservation,refreshObservationOrder}){
  const notes=document.createDocumentFragment();
  const state=caseView();
  notes.append(el('details',{class:'studio-form-section studio-notes-details',open:state.caseDetailsOpen,
    ontoggle:event=>{state.caseDetailsOpen=event.target.open;}},el('summary',{},'Detalii caz'),
    editableField('Numele cazului',item.title,value=>{item.title=value;},{controlId:`case-title:${item.id}`}),
    selectField('Capitol',draft.pack.curriculum.chapters,item.chapterId,value=>changeCase(c=>c.chapterId=value)),
    positiveDiagnosisField(item),el('p',{class:'studio-note'},'Adaugă sau redenumește diagnosticele din fila „Diagnostice”. Scrie explicațiile în notițele cazului. În Study, fiecare notiță poate fi autoevaluată separat.')));
  for(const [sectionId,labelText] of Object.entries(SECTION_LABELS)){
    let section=item.sections.find(s=>s.id===sectionId);if(!section){section={id:sectionId,label:labelText,items:[],status:'missing'};item.sections.push(section);}
    const group=el('section',{class:'studio-form-section'},el('h2',{},labelText));
    for(const entry of section.items){
      // One snapshot for the whole edit of this note, not one per keystroke.
      const input=el('textarea',{value:entry.text,'aria-label':labelText,
        oninput:event=>{snapshotFor(`note:${entry.id}`);entry.text=event.target.value;changed();},
        onblur:resetEditGroup});
      const toolsRow=el('div',{class:'studio-item-tools'});
      if(sectionId==='differentials'){
        const target=el('select',{class:'select','aria-label':'Cazul diagnosticului diferențial',onchange:event=>{changeCase(()=>{if(event.target.value){entry.targetCaseId=event.target.value;affectsV2();}else delete entry.targetCaseId;});}},el('option',{value:''},'Fără legătură către un caz'),...draft.pack.cases.filter(row=>row.id!==item.id).map(row=>el('option',{value:row.id,selected:entry.targetCaseId===row.id},caseLabel(draft.pack,row))));
        toolsRow.append(target);
      }
      group.append(el('div',{class:'studio-item studio-observation-entry','data-observation-id':entry.id},
        el('div',{class:'studio-observation-fields'},input,toolsRow),
        observationControls(entry),
        el('div',{class:'studio-observation-tools'},
          button(icon('close',13),()=>{
            changeCase(c=>{
              section.items=section.items.filter(p=>p.id!==entry.id);
              c.annotations=c.annotations.filter(row=>row.itemId!==entry.id);
            });
            removeObservation(entry.id);render();
          },'icon-button studio-remove-observation',{'aria-label':'Șterge notița'}),
          button(icon('grip',22),null,'icon-button studio-drag-observation',{
            'aria-label':'Mută observația',title:'Ține apăsat și trage pentru a schimba ordinea în secțiune.',
            disabled:section.items.length<2,
          }))));
    }
    group.append(button([icon('plus',13),'Adaugă notiță'],()=>{changeCase(()=>section.items.push({id:uid('point'),text:''}));render();},'button ghost'));
    if(section.items.length>1)observationReorder(group,(from,to)=>{
      changeCase(()=>{
        const [entry]=section.items.splice(from,1);
        section.items.splice(to,0,entry);
      });
      refreshObservationOrder();
    });
    notes.append(group);
  }
  if(item.referenceText)notes.append(el('details',{class:'studio-source'},el('summary',{},'Transcrierea sursă păstrată'),item.referenceText));
  return notes;
}

function observationReorder(group,onReorder){
  const motion=matchMedia('(prefers-reduced-motion: no-preference)');
  const animations=new WeakMap();
  let drag=null,frame=0;

  function snap(to){
    if(to===drag.to)return;
    const {row,peers,after}=drag;
    const starts=motion.matches?peers.map(peer=>peer.getBoundingClientRect().top):[];
    group.insertBefore(row,peers[to] || after);
    drag.to=to;
    if(!motion.matches)return;
    for(const peer of peers)animations.get(peer)?.cancel();
    peers.forEach((peer,index)=>{
      const offset=starts[index]-peer.getBoundingClientRect().top;
      if(Math.abs(offset)<1)return;
      animations.set(peer,peer.animate([{transform:`translateY(${offset}px)`},{transform:'none'}],
        {duration:150,easing:'ease-out'}));
    });
  }

  function place(){
    const {x,y,offsetX,offsetY,preview,peers}=drag;
    preview.style.transform=`translate3d(${x-offsetX}px,${y-offsetY}px,0)`;
    const inside=group.contains(document.elementFromPoint(x,y));
    group.classList.toggle('is-drop-valid',inside);
    if(!inside)return false;
    const groupTop=group.getBoundingClientRect().top+group.clientTop;
    // offsetTop uses the layout position even while peers are sliding into place.
    const to=peers.findIndex(row=>y<groupTop+row.offsetTop+row.offsetHeight/2);
    snap(to<0?peers.length:to);
    return true;
  }

  function animate(){
    if(!group.isConnected){finish(false);return;}
    const {x,y,scroller}=drag;
    const pane=scroller.getBoundingClientRect(),section=group.getBoundingClientRect();
    const top=Math.max(pane.top,0),bottom=Math.min(pane.bottom,window.innerHeight);
    const edge=32;
    if(x>=section.left && x<=section.right && y>=top && y<=bottom){
      if(y<top+edge && section.top<top)scroller.scrollTop-=Math.ceil((top+edge-y)/3);
      else if(y>bottom-edge && section.bottom>bottom)scroller.scrollTop+=Math.ceil((y-bottom+edge)/3);
    }
    place();
    frame=requestAnimationFrame(animate);
  }

  function finish(commit){
    const {row,preview,pointerId,controller,from,to}=drag;
    if(preview && !commit && group.isConnected)snap(from);
    const floating=preview?.getBoundingClientRect();
    drag=null;
    cancelAnimationFrame(frame);
    controller.abort();
    if(group.hasPointerCapture(pointerId))group.releasePointerCapture(pointerId);
    preview?.remove();
    row.classList.remove('is-drop-slot');
    group.classList.remove('is-reordering','is-drop-valid');
    if(!floating || !group.isConnected)return;
    if(commit && from!==to)onReorder(from,to);
    if(motion.matches){
      const target=row.getBoundingClientRect();
      animations.set(row,row.animate([
        {transform:`translate(${floating.left-target.left}px,${floating.top-target.top}px)`,opacity:.85,zIndex:2},
        {transform:'none',opacity:1,zIndex:2},
      ],{duration:160,easing:'ease-out'}));
    }
  }

  group.addEventListener('pointerdown',event=>{
    const handle=event.target.closest('.studio-drag-observation');
    if(!handle || drag || !event.isPrimary || event.button!==0)return;
    const row=handle.closest('[data-observation-id]');
    const rows=[...group.querySelectorAll(':scope > [data-observation-id]')];
    const from=rows.indexOf(row),bounds=row.getBoundingClientRect();
    const controller=new AbortController();
    drag={row,from,to:from,peers:rows.filter(peer=>peer!==row),after:rows.at(-1).nextElementSibling,
      scroller:group.closest('.studio-notes-body'),pointerId:event.pointerId,controller,
      startX:event.clientX,startY:event.clientY,offsetX:event.clientX-bounds.left,offsetY:event.clientY-bounds.top};
    event.preventDefault();
    group.setPointerCapture(event.pointerId);
    window.addEventListener('blur',()=>finish(false),{signal:controller.signal});
    window.addEventListener('keydown',event=>{
      if(event.key!=='Escape')return;
      event.preventDefault();
      event.stopPropagation();
      finish(false);
    },{capture:true,signal:controller.signal});
  });
  group.addEventListener('pointermove',event=>{
    if(drag?.pointerId!==event.pointerId)return;
    drag.x=event.clientX;drag.y=event.clientY;
    if(drag.preview || Math.hypot(drag.x-drag.startX,drag.y-drag.startY)<5)return;
    const {row}=drag;
    const preview=row.cloneNode(true);
    preview.removeAttribute('data-observation-id');
    preview.classList.add('studio-observation-ghost');
    preview.setAttribute('aria-hidden','true');
    preview.inert=true;
    preview.style.width=`${row.getBoundingClientRect().width}px`;
    const controls=preview.querySelectorAll('textarea, select');
    row.querySelectorAll('textarea, select').forEach((input,index)=>{controls[index].value=input.value;});
    drag.preview=preview;
    animations.get(row)?.cancel();
    row.classList.add('is-drop-slot');
    group.classList.add('is-reordering');
    document.body.append(preview);
    animate();
  });
  group.addEventListener('pointerup',event=>{
    if(drag?.pointerId!==event.pointerId)return;
    drag.x=event.clientX;drag.y=event.clientY;
    finish(Boolean(drag.preview && place()));
  });
  for(const type of ['pointercancel','lostpointercapture'])group.addEventListener(type,event=>{
    if(drag?.pointerId===event.pointerId)finish(false);
  });
}

function renderCatalogue(work){
  const collapsed=editorPreferences.collapsedDiagnosisChapters ??= new Set();
  const pack=draft.pack,chapters=pack.curriculum.chapters;
  work.append(el('div',{class:'studio-title'},el('h1',{},'Catalogul de diagnostice'),badge(`${draft.pack.diagnoses.length} INTRĂRI`)),
    el('p',{class:'studio-note'},'Asociază diagnosticele din catalog cu cazurile. În Study, studenții le văd ca referință când își verifică răspunsul.'));
  const name=el('input',{type:'text',placeholder:'Denumirea completă','aria-label':'Diagnostic nou'}),chapter=el('select',{'aria-label':'Capitolul diagnosticului'},...chapters.map(c=>el('option',{value:c.id},c.label)));
  work.append(el('section',{class:'studio-form-section'},el('h2',{},'Diagnostic nou'),el('label',{class:'studio-field'},el('span',{},'Denumire'),name),el('label',{class:'studio-field'},el('span',{},'Capitol'),chapter),
    button('Adaugă în catalog',()=>{
      const label=name.value.trim();if(!label){toast('Completează denumirea.',true);return;}
      if(draft.pack.diagnoses.some(d=>normalise(d.label)===normalise(label))){toast('Diagnosticul există deja în catalog.',true);return;}
      if(!chapter.value){toast('Adaugă un capitol în fila „Programa”.',true);return;}
      const diagnosis={id:uid('diagnosis'),label,chapterIds:[chapter.value]};
      remember();draft.pack.diagnoses.push(diagnosis);collapsed.delete(chapter.value);
      focusField(diagnosis.id);changed();render();
    })));
  const list=el('div',{class:'studio-panel-list'});
  const inputsByDiagnosis=new Map(),rowsByChapter=new Map();
  const pendingReorder=new Set();
  let pointerDown=false,reorderFrame=0;
  function scheduleReorder(){
    if(pointerDown || reorderFrame || !pendingReorder.size)return;
    reorderFrame=requestAnimationFrame(()=>{
      reorderFrame=0;
      if(pointerDown || !list.isConnected)return;
      for(const group of diagnosisGroups(pack)){
        const {content,rows}=rowsByChapter.get(group.id);
        let next=null;
        for(let index=group.items.length-1;index>=0;index--){
          const id=group.items[index].id,row=rows.get(id);
          if(pendingReorder.has(id) && row.nextElementSibling!==next)content.insertBefore(row,next);
          next=row;
        }
      }
      pendingReorder.clear();
    });
  }
  // Keep rows under the pointer stable until the click that ended the edit has finished.
  work.addEventListener('pointerdown',event=>{
    const focused=document.activeElement;
    if(!event.isPrimary || event.target===focused || !list.contains(focused) || !focused.matches('input[type="text"]'))return;
    pointerDown=true;
    const listeners=new AbortController();
    const release=end=>{
      if(end.type!=='blur' && end.pointerId!==event.pointerId)return;
      listeners.abort();pointerDown=false;
      scheduleReorder();
    };
    for(const eventName of ['pointerup','pointercancel','blur'])window.addEventListener(eventName,release,{signal:listeners.signal});
  });

  for(const group of diagnosisGroups(pack)){
    const content=el('div',{class:'diagnosis-chapter-content'}),rows=new Map();
    rowsByChapter.set(group.id,{content,rows});
    for(const diagnosis of group.items){
      const nameField=editableField('Denumire completă',diagnosis.label,value=>{
        diagnosis.label=value;
        for(const other of inputsByDiagnosis.get(diagnosis.id))if(other!==input)other.value=value;
      },{controlId:diagnosis.id});
      const input=nameField.querySelector('input');
      if(!inputsByDiagnosis.has(diagnosis.id))inputsByDiagnosis.set(diagnosis.id,[]);
      inputsByDiagnosis.get(diagnosis.id).push(input);
      input.addEventListener('change',()=>{
        pendingReorder.add(diagnosis.id);
        scheduleReorder();
      });
      const row=el('section',{class:'studio-catalogue-row'},nameField,
        el('div',{class:'studio-checks studio-catalogue-tools'},...chapters.map(chapter=>{
          const chapterIds=diagnosis.chapterIds ?? [];
          const checkbox=el('input',{type:'checkbox',checked:chapterIds.includes(chapter.id),onchange:()=>{
            if(!checkbox.checked && chapterIds.length<=1){
              checkbox.checked=true;toast('Diagnosticul are nevoie de cel puțin un capitol.',true);return;
            }
            remember();resetEditGroup();
            diagnosis.chapterIds=checkbox.checked?[...chapterIds,chapter.id]:chapterIds.filter(id=>id!==chapter.id);
            changed();render();
          }});
          return el('label',{},checkbox,chapter.label);
        }),button([icon('trash',14),'Șterge diagnosticul'],()=>deleteDiagnosis(diagnosis),'button ghost studio-danger-text')));
      rows.set(diagnosis.id,row);
      content.append(row);
    }
    list.append(diagnosisChapter(group,content,{open:!collapsed.has(group.id),onToggle:event=>{
      if(!event.target.isConnected)return;
      if(event.target.open)collapsed.delete(group.id);else collapsed.add(group.id);
    }}));
  }
  work.append(list);
}

function renderCurriculum(work){
  work.append(el('div',{class:'studio-title'},el('h1',{},'Pachet & programă')));
  const form=el('div',{class:'studio-main-form'},el('section',{class:'studio-form-section'},
    editableField('Numele pachetului',draft.pack.title || '',value=>{draft.pack.title=value;}),
    editableField('Versiunea pachetului',draft.pack.revision || '',value=>{draft.pack.revision=value;},{help:'La publicarea unei corecturi, schimbă versiunea. Identificatorii cazurilor rămân stabili.'}),
    editableField('Descriere',draft.pack.description || '',value=>{draft.pack.description=value;},{textarea:true}),
    editableField('Materia / programa',draft.pack.curriculum.title || '',value=>{draft.pack.curriculum.title=value;}),
    editableField('Ediție / an universitar',draft.pack.curriculum.edition || '',value=>{draft.pack.curriculum.edition=value;}),
    editableField('Sursa și dreptul de distribuire',draft.pack.source?.note || '',value=>{(draft.pack.source ??= {document:'',note:''}).note=value;},{textarea:true,help:'Pachetul și aplicația au distribuții separate. Include doar imagini și texte pe care le poți distribui.'}),
    el('p',{class:'studio-note'},`Identificator stabil: ${draft.pack.id}`)));
  const chapters=el('section',{class:'studio-form-section'},el('h2',{},'Capitole'));
  for(const chapter of draft.pack.curriculum.chapters)chapters.append(el('div',{class:'studio-entity-row'},
    editableField('Titlul capitolului',chapter.label,value=>{chapter.label=value;syncChapterLabel(chapter.id,value);},{controlId:chapter.id}),
    button(icon('trash',16),()=>deleteChapter(chapter),'icon-button studio-danger-icon',{'aria-label':`Șterge capitolul ${chapter.label || ''}`,title:'Șterge capitolul'})));
  chapters.append(button('Adaugă capitol',()=>{remember();resetEditGroup();const chapter={id:uid('chapter'),label:''};draft.pack.curriculum.chapters.push(chapter);draft.pack.curriculum.scopes[0]?.chapterIds.push(chapter.id);focusField(chapter.id);changed();render();},'button secondary'));form.append(chapters);
  form.append(el('h2',{},'Domenii de examen'),el('p',{class:'studio-note'},'Definește explicit capitolele unui colocviu sau ale examenului final. Aplicația nu presupune unde sunt limitele programei.'));
  for(const scope of draft.pack.curriculum.scopes || []){
    form.append(el('section',{class:'studio-scope'},
      el('div',{class:'studio-entity-row'},
        editableField('Numele evaluării',scope.label,value=>{scope.label=value;},{controlId:scope.id}),
        button(icon('trash',16),()=>deleteScope(scope),'icon-button studio-danger-icon',{'aria-label':`Șterge domeniul ${scope.label || ''}`,title:'Șterge domeniul'})),
      el('div',{class:'studio-checks'},...draft.pack.curriculum.chapters.map(c=>{const input=el('input',{type:'checkbox',checked:scope.chapterIds.includes(c.id),onchange:()=>{if(!input.checked&&scope.chapterIds.length<=1){input.checked=true;toast('Domeniul are nevoie de cel puțin un capitol.',true);return;}remember();resetEditGroup();scope.chapterIds=input.checked?[...new Set([...scope.chapterIds,c.id])]:scope.chapterIds.filter(id=>id!==c.id);changed();}});return el('label',{},input,el('span',{'data-chapter-label':c.id},c.label||'Capitol fără nume'));}))))
  }
  form.append(button('Adaugă domeniu de examen',()=>{remember();resetEditGroup();const scope={id:uid('scope'),label:'',chapterIds:draft.pack.curriculum.chapters.map(c=>c.id)};draft.pack.curriculum.scopes.push(scope);focusField(scope.id);changed();render();},'button secondary'));
  work.append(form);
}

async function addImage(file,chapterId=pendingChapterId){
  pendingChapterId=null;
  requireThat(draft,'Creează sau deschide mai întâi un pachet.');requireThat(file.size<=LIMITS.entry,'Imaginea depășește limita de 12 MiB.');
  const chapters=draft.pack.curriculum.chapters,chapter=chapters.some(row=>row.id===chapterId)?chapterId:chapters[0]?.id;
  requireThat(chapter,'Adaugă mai întâi un capitol în fila „Programă”.');
  const bytes=new Uint8Array(await file.arrayBuffer()),dims=imageDimensions(bytes);requireThat(dims.width*dims.height<=LIMITS.pixels,'Imaginea depășește 12 megapixeli.');
  const sha256=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes)),b=>b.toString(16).padStart(2,'0')).join(''),id=uid('case'),path=`images/${id}.${dims.mime==='image/png'?'png':'jpeg'}`;
  remember();draft.files.set(path,new Blob([bytes],{type:dims.mime}));
  draft.pack.cases.push({id,title:nextCaseTitle(),chapterId:chapter,diagnosisIds:[],
    images:[{id:'primary',path,width:dims.width,height:dims.height,sha256}],sections:Object.entries(SECTION_LABELS).map(([id,label])=>({id,label,items:[],status:'missing'})),annotations:[],referenceText:'',source:{document:'',page:null},completeness:'partial'});
  caseId=id;tab='case';editorPreferences.caseListOpen=true;(editorPreferences.chapters ??= {})[chapter]=true;changed();await saveNow();render();
}

async function addCaseImage(file,upload){
  const {role,caseId:targetId,project}=upload;
  const item=project.pack.cases.find(row=>row.id===targetId);
  requireThat(draft===project&&item,'Selectează mai întâi un caz.');
  requireThat(file.size<=LIMITS.entry,'Imaginea depășește limita de 12 MiB.');
  const bytes=new Uint8Array(await file.arrayBuffer()),dims=imageDimensions(bytes);requireThat(dims.width*dims.height<=LIMITS.pixels,'Imaginea depășește 12 megapixeli.');
  const sha256=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes)),b=>b.toString(16).padStart(2,'0')).join(''),id=uid('image'),path=`images/${uid('img')}.${dims.mime==='image/png'?'png':'jpeg'}`;
  requireThat(draft===project&&project.pack.cases.includes(item),'Proiectul s-a schimbat. Alege din nou imaginea.');
  remember();project.files.set(path,new Blob([bytes],{type:dims.mime}));
  item.images.push({id,path,width:dims.width,height:dims.height,sha256,...(role==='comparison'||draft.pack.version===2?{role}:{})});
  const state=caseView(targetId);
  if(role==='comparison'){
    affectsV2();state.comparisonId=uid('comparison');
    item.comparisons=item.comparisons||[];
    const label=file.name.replace(/\.(png|jpe?g)$/i,'').trim().slice(0,120)||'Comparație locală';
    item.comparisons.push({id:state.comparisonId,label,caseId:item.id,imageId:id});
  }else{state.imageId=id;state.comparisonId=null;}
  changed();await saveNow();render();toast(role==='comparison'?'Imaginea de comparație a fost adăugată.':'Imaginea a fost adăugată cazului.');
}

function sanitiseForExport(pack){
  const caseIndex=new Map(pack.cases.map(row=>[row.id,new Set(row.images.map(image=>image.id))]));
  for(const item of pack.cases){
    const referenced=new Set((item.annotations||[]).map(row=>row.itemId));
    for(const section of item.sections){
      section.items=section.items.filter(row=>row.text.trim() || referenced.has(row.id));
      section.status=section.items.length?'present':'missing';
    }
    const itemIds=new Set(item.sections.flatMap(section=>section.items.map(row=>row.id)));
    item.annotations=(item.annotations||[]).filter(row=>itemIds.has(row.itemId));
    const comparisons=(item.comparisons||[]).filter(row=>caseIndex.get(row.caseId)?.has(row.imageId));
    if(pack.version===2 || comparisons.length)item.comparisons=comparisons;else delete item.comparisons;
    const differentials=item.sections.find(section=>section.id==='differentials');
    for(const row of differentials?.items||[])if(row.targetCaseId && (!caseIndex.has(row.targetCaseId)||row.targetCaseId===item.id))delete row.targetCaseId;
    item.completeness=item.sections.every(section=>section.items.length)?'full':item.sections.filter(section=>section.items.length).every(section=>section.id==='diagnosis')?'diagnosis-only':'partial';
    if(item.comparisons?.length || item.images.some(image=>image.role==='comparison') ||
      item.annotations.some(row=>row.style || row.shape==='polyline') || differentials?.items.some(row=>row.targetCaseId))pack.version=2;
  }
}

function archiveJson(data){
  requireThat(data.byteLength<=LIMITS.json,'Fișierul JSON depășește limita de 3 MiB.');
  return parseJSON(new TextDecoder('utf-8',{fatal:true}).decode(data));
}

async function openImportedDraft(prepared,{id=prepared.pack.id,source}={}){
  const pack=packWithoutAnswerBanks(prepared.pack);
  validatePack(pack);
  if(draft)await flushSaves(draft.id);
  const existing=await loadDraft(db,id);
  const next=projectFromRecord({id,source,pack,files:prepared.blobs});
  const use=async()=>{
    if(draft)await flushSaves(draft.id);
    const record={...next,storageToken:existing?.storageToken,legacy:Boolean(existing?.migrationError),updatedAt:Date.now()};
    const previousFiles=existing?.storageToken?new Map(existing.files.map(({path,blob})=>[path,blob])):new Map();
    next.storageToken=await writeDraft(db,record,next.files,previousFiles);
    next.savedFiles=new Map(next.files);
    drafts=[...drafts.filter(row=>row.id!==id),draftSummary(record)];
    openWorkspace(next,{persistedId:id});status('Salvat local');
    render();toast('Pachet deschis în Studio.');
  };
  if(!existing){await use();return;}
  const dialog=modal('Înlocuiești proiectul local?',el('p',{class:'modal-body'},
    'Există deja o schiță cu același identificator. Exportă schița curentă înainte, dacă vrei să păstrezi ambele versiuni.'),[
    button('Renunță',()=>dialog.close(),'button secondary'),
    button('Înlocuiește',act(async event=>{event.currentTarget.disabled=true;dialog.close();await use();})),
  ]);
}

async function openBackupPack(entry){
  const prepared=await validateFiles(entry.files);
  requireThat(prepared.pack.id===entry.packId && prepared.pack.revision===entry.revision,
    'Identificare de pachet contradictorie în backup.');
  const id=entry.id===entry.packId?entry.packId:`~backup:${crypto.randomUUID()}`;
  const source=entry.id===coursePackId(entry.packId)?'backup-course':'backup-personal';
  await openImportedDraft(prepared,{id,source});
}

function backupPackTitle(entry){
  try{
    const {title}=archiveJson(entry.files.get('pack.json')) ?? {};
    if(typeof title==='string'&&title.trim()&&title.length<=200)return title;
  }catch{}
  return entry.packId;
}

async function importDraft(file){
  requireThat(file.size<=LIMITS.archive,'Arhiva depășește limita de 32 MiB.');
  if(draft)await flushSaves(draft.id);
  status('Se verifică arhiva.');
  try{
    const result=await archiveJob('read',{file}),files=new Map(result.files.map(({name,data})=>[name,data]));
    if(!files.has('backup.json')){
      await openImportedDraft(await validateFiles(files));return;
    }
    const entries=studyBackupPacks(archiveJson(files.get('backup.json')),files);
    requireThat(entries.length,'Copia de siguranță conține doar progres. Deschide un ZIP care include materiale.');
    if(entries.length===1){await openBackupPack(entries[0]);return;}
    chooseBackupPack(entries.map(entry=>({entry,title:backupPackTitle(entry),
      official:entry.id===coursePackId(entry.packId)})),act(openBackupPack));
  }catch(error){
    // The status reports the failed import, never a success it did not reach.
    status('Importul nu a reușit.');throw error;
  }
}

async function exportDraft(){
  if(!draft && selectedDraftId){
    const record=await loadDraft(db,selectedDraftId);
    requireThat(record,'Schița nu mai este disponibilă.');
    draft=projectFromRecord(record);
    projects.set(record.id,draft);
  }
  requireThat(draft,'Nu există un pachet deschis.');
  // Export the committed bytes: an unflushed edit would produce a stale archive.
  await flushSaves(draft.id);
  if(draft.conversionError){
    // Recovery export: the original record and its images, byte for byte, with
    // no conversion and no sanitising that could drop what the reader cannot show.
    const files=[{name:'pack.json',data:JSON.stringify(draft.pack,null,2)}];
    for(const [path,blob] of draft.files)files.push({name:path,data:blob});
    status('Se exportă originalul…');
    const result=await archiveJob('write',{files});
    const url=URL.createObjectURL(result.blob),a=el('a',{href:url,download:`${draft.pack.id}-${draft.pack.revision}-original.study.zip`});
    document.body.append(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),30000);
    status('Salvat local');toast('Originalul a fost exportat pentru recuperare.');
    return;
  }
  const packSnapshot=structuredClone(draft.pack),assets=draft.files;
  sanitiseForExport(packSnapshot);
  const {pack}=validatePack(packSnapshot);
  const used=new Set(pack.cases.flatMap(item=>item.images.map(image=>image.path)));
  const files=[{name:'pack.json',data:JSON.stringify(pack,null,2)}];
  for(const path of used){requireThat(assets.has(path),`Imagine lipsă: ${path}`);files.push({name:path,data:assets.get(path)});}
  // Validate exactly the data which will be exported, including hashes and links.
  const check=await validateFiles(new Map(await Promise.all(files.map(async f=>[f.name,typeof f.data==='string'?new TextEncoder().encode(f.data):new Uint8Array(await f.data.arrayBuffer())]))));
  modal('Pachet valid pentru Study',el('div',{class:'studio-validate'},`${caseCount(check.pack.cases.length)} · ${check.pack.diagnoses.length} diagnostice\n${check.pack.cases.reduce((n,c)=>n+c.annotations.length,0)} repere vizuale\n\nImaginile și referințele au fost verificate. Exportul nu include progresul niciunui student.`),[
    button('Înapoi',()=>document.getElementById('modal').close(),'button secondary'),button('Descarcă ZIP',act(async()=>{
      status('Se exportă…');const result=await archiveJob('write',{files});const url=URL.createObjectURL(result.blob),a=el('a',{href:url,download:`${pack.id}-${pack.revision}.study.zip`});document.body.append(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),30000);document.getElementById('modal').close();status('Salvat local');toast('Exportul pachetului a fost pornit.');
    })),
  ]);
}

async function boot(){
  requireThat(globalThis.indexedDB,'Deschide Studio într-un browser obișnuit, cu stocare locală disponibilă.');
  db=await openStudioDatabase();
  // Drafts written under the former database name are discarded.
  await new Promise(resolve=>{const retired=indexedDB.deleteDatabase('radia-studio-v1');retired.onsuccess=retired.onerror=retired.onblocked=()=>resolve();});
  const [records,id,installed]=await Promise.all([
    listDraftSummaries(db),
    req(db.transaction('meta').objectStore('meta').get('activeId')),
    officialSummary(),
  ]);
  drafts=records;officialPack=installed;
  selectedDraftId=records.find(row=>row.id===id)?.id ?? records.reduce((last,row)=>!last || row.updatedAt>last.updatedAt?row:last,null)?.id ?? null;
  render();
  if('serviceWorker' in navigator && isSecureContext){
    let hadController=Boolean(navigator.serviceWorker.controller);
    // An unsolicited controller change goes through the same transition as an
    // explicit update. It refuses to reload when the write is rejected, and it
    // never sets the reload flag on a path that did not succeed.
    navigator.serviceWorker.addEventListener('controllerchange',()=>{
      if(!hadController){hadController=true;return;}
      if(!activationRequest)updateTransition('controllerchange').catch(()=>{});
    });
    navigator.serviceWorker.register('./sw.js',{scope:'./',updateViaCache:'none'}).then(worker=>{
      registration=worker;
       worker.addEventListener('updatefound',()=>{const incoming=worker.installing;incoming?.addEventListener('statechange',()=>{if(incoming.state==='installed' && navigator.serviceWorker.controller)refreshUpdateControls();});});
      navigator.serviceWorker.ready.then(()=>worker.update().catch(()=>{})).catch(()=>{});
    }).catch(()=>{});
  }
}
document.getElementById('open-pack').addEventListener('change',act(async event=>{const file=event.target.files[0];event.target.value='';if(file)await importDraft(file);}));
document.getElementById('add-image').addEventListener('change',act(async event=>{const file=event.target.files[0];event.target.value='';if(file)await addImage(file);else pendingChapterId=null;}));
document.getElementById('add-case-image').addEventListener('change',act(async event=>{const file=event.target.files[0],upload=pendingUpload;event.target.value='';pendingUpload=null;if(file&&upload)await addCaseImage(file,upload);}));
document.getElementById('notice').classList.add('studio-toast');
// Mobile browsers may skip `pagehide` entirely; the primary protection is the
// prompt debounced save while the page is active. These are best effort and are
// never a substitute for the flush on a transition the app controls.
const saveOnHide=()=>{if(draft)saveNow(draft.id).catch(()=>{});};
document.addEventListener('visibilitychange',()=>{if(document.hidden)saveOnHide();});
window.addEventListener('pagehide',saveOnHide);
boot().catch(error=>{document.getElementById('studio').replaceChildren(el('main',{class:'studio-empty'},el('h1',{},'Studio nu poate deschide stocarea.'),el('p',{},error.message),button('Încearcă din nou',()=>location.reload())));});
