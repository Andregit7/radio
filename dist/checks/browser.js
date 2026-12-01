import {openDatabase,installPacks,listPacks,assetBlob,getMeta,setMeta,validateLearning,learningSnapshot,removePack,mergeCollections,restoreStudyBackup,readSession,writeSession,clearLearning} from '../js/storage.js';
import {validateFiles,coursePackId,restoredPackId,studyBackupPacks} from '../js/schema.js';
import {packWithoutAnswerBanks} from '../js/pack-compat.js';
import {archiveJob} from '../js/archive.js';
import {defaultPackBaseUrl} from '../js/default-pack.js';
import {imageViewer} from '../js/viewer.js';
import {caseComparisonLayers} from '../js/case-interpretation.js';
import {scheduleReview,questionSignature,progressKey} from '../js/core.js';
import {availableExercises,interpretationExercise,selfAssessmentItems,recordSelfAssessment,assessmentMean} from '../js/exercises.js';
const output=/** @type {HTMLElement} */ (document.getElementById('results')),run=/** @type {HTMLButtonElement} */ (document.getElementById('run')),fixture=document.getElementById('fixture');
const assert=(condition,message)=>{if(!condition)throw new Error(message);};
const assertThrows=async(operation,message)=>{
  assert(typeof operation==='function','Verificarea trebuie să primească o funcție.');
  let thrown=false;try{await operation();}catch{thrown=true;}
  assert(thrown,message);
};
const same=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
const storeLoader=record=>path=>assetBlob(record,path);
const encode=value=>new TextEncoder().encode(JSON.stringify(value));
run.addEventListener('click',async()=>{
  run.disabled=true;output.textContent='';output.dataset.status='running';output.dataset.current='Inițializare';let db,name;let passed=0;
  async function check(label,fn){output.dataset.current=label;await fn();passed++;output.textContent+=`✓ ${label}\n`;}
  try{
    name='radioeasy-checks-'+crypto.randomUUID();db=await openDatabase(name);
    const bytes=new Uint8Array(await (await fetch('./checks/test.png')).arrayBuffer());
    const pack={format:'radiology-study-pack',version:1,id:'check.pack',revision:'1',title:'Test izolat',curriculum:{id:'check',title:'Test',chapters:[{id:'respiratory',label:'Respirator'},{id:'renal',label:'Renal'}]},diagnoses:[{id:'endo',label:'Cancer bronhopulmonar endobronșic',chapterIds:['respiratory'],aliases:[]},{id:'exo',label:'Cancer bronhopulmonar exobronșic',chapterIds:['respiratory'],aliases:[]},{id:'renal',label:'Rinichi în potcoavă',chapterIds:['renal'],aliases:[]}],cases:[{id:'c1',title:'Caz test',chapterId:'respiratory',diagnosisIds:['endo'],images:[{id:'primary',path:'images/test.png',width:8,height:8}],sections:[{id:'findings',label:'Semiologie',items:[{id:'f1',text:'Reper test'}]}],annotations:[{id:'a1',imageId:'primary',itemId:'f1',shape:'ellipse',cx:.4,cy:.5,rx:.1,ry:.2}]}]};
    const prepared=await validateFiles(new Map([['pack.json',encode(pack)],['images/test.png',bytes]]));let original;
    await check('Straturi de comparație: previzualizare, tastatură și repere locale',async()=>{
      const item=structuredClone(prepared.pack.cases[0]);
      item.images.push({id:'local',path:'images/local.png',role:'comparison',width:8,height:8});
      item.annotations.push({...item.annotations[0],id:'a2',imageId:'local',style:{color:'#ffaa00',width:5,line:'dash-dot'}});
      item.comparisons=[{id:'local-layer',label:'Comparație locală',caseId:item.id,imageId:'local'},
        {id:'other-layer',label:'Comparație externă',caseId:'other',imageId:'local'}];
      const other={id:'other',images:[{id:'local',path:'images/other.png'}]};
      const loaded=[];
      const viewer=imageViewer(null,item,{initialComparisonId:'other-layer',comparisons:caseComparisonLayers({cases:[item,other]},item),
        loadAsset:path=>{loaded.push(path);return new Blob([bytes],{type:'image/png'});}});
      fixture.append(viewer.node);
      try{
        const stage=viewer.node.querySelector('.image-stage');
        const layers=viewer.node.querySelector('.viewer-layer-switch select');
        assert(layers.value==='2' && loaded.at(-1)==='images/other.png','Stratul inițial nu a fost deschis');
        assert(!stage.querySelector('.annotation'),'Repere expuse pe comparația externă');
        stage.dispatchEvent(new KeyboardEvent('keydown',{key:'ArrowLeft',bubbles:true}));
        const line=stage.querySelector('[data-annotation-id="a2"] .annotation-stroke');
        assert(layers.value==='1' && line,'Tasta nu a ales stratul cu repere locale');
        assert(getComputedStyle(line).strokeWidth==='5px' && line.hasAttribute('stroke-dasharray'),'Stilul reperului nu este vizibil');
        layers.value='0';layers.dispatchEvent(new Event('change',{bubbles:true}));
        assert(loaded.at(-1)==='images/test.png' && stage.querySelector('[data-annotation-id="a1"]'),'Revenirea la imaginea principală a eșuat');
      }finally{viewer.destroy();viewer.node.remove();}
    });
    await check('IndexedDB: pachet și imagine salvate împreună',async()=>{await installPacks([prepared]);original=(await listPacks())[0];assert((await assetBlob(original,'images/test.png')).size===bytes.length,'Imagine lipsă');});
    await check('Eroarea de scriere anulează întreaga înlocuire',async()=>{
      let rejected=false;try{await installPacks([{...prepared,blobs:[...prepared.blobs,{path:'bad',blob:()=>{}}]}]);}catch{rejected=true;}
      assert(rejected,'Eroarea injectată nu a apărut');const after=(await listPacks())[0];assert(after.token===original.token && await assetBlob(after,'images/test.png'),'Pachetul precedent a fost modificat');
    });
    await check('Backup JSON: restaurarea repetată nu dublează încercările',async()=>{
      const q={kind:'catalogue',sectionId:'diagnosis',prompt:'Diagnostic?',correctOptionIds:['endo']},record={...scheduleReview(null,true,1000),signature:questionSignature(q),sectionId:'diagnosis',chapterId:'respiratory',caseId:'c1'};
      await setMeta('progress',{[progressKey('check.pack','q1')]:record});const snapshot=await learningSnapshot(await listPacks());
      // The transactional merge keeps the newer local record and stays idempotent.
      const merged=await mergeCollections({progress:{},selfAssessments:{},bookmarks:[],visited:[]},validateLearning(snapshot));
      await setMeta('progress',merged.progress);
      assert((await getMeta('progress'))[progressKey('check.pack','q1')].attempts===1,'Încercări duplicate');
    });
    await check('Worker: export și import ZIP cu integritatea imaginii păstrată',async()=>{
      const {blob}=await archiveJob('write',{files:[{name:'pack.json',data:JSON.stringify(pack)},{name:'images/test.png',data:new Blob([bytes])}]});const result=await archiveJob('read',{file:blob});assert((await validateFiles(result.files)).blobs[0].blob.size===bytes.length,'Arhivă coruptă');
    });
    await check('Pachetul publicat păstrează progresul și protejează sesiunile în curs',async()=>{
      const id='course.pack', sha256='a'.repeat(64), official=coursePackId(id);
      const install={...prepared,pack:{...prepared.pack,id}};
      const lookup=async()=>(await listPacks()).find(row=>row.id===official);
      await installPacks([install],null,{expectedToken:null,sha256});
      const previous=await lookup();
      const next={...install,pack:{...install.pack,revision:'2'}};
      const upgrade=expectedToken=>installPacks([next],null,{expectedToken,sha256:'b'.repeat(64)});
      const progress=await getMeta('progress');
      const rejected=operation=>operation.then(()=>false,()=>true);
      assert(previous.id===official && previous.hostedSha256===sha256,'Pachetul instalat nu are identificatorul oficial');
      assert(await rejected(upgrade(null)),'O actualizare concurentă a suprascris pachetul');
      await setMeta('session',{packId:official,finished:false});
      assert(await rejected(upgrade(previous.token)),'Pachetul cu sesiune în curs a fost suprascris');
      assert((await lookup()).token===previous.token && await assetBlob(previous,'images/test.png'),'Respingerea a modificat pachetul anterior');
      await setMeta('session',{packId:'personal.pack',finished:false});
      await upgrade(previous.token);
      const applied=await lookup();
      assert(applied.pack.revision==='2' && applied.token!==previous.token,'Actualizarea nu a salva versiunea nouă');
      assert(same(await getMeta('progress'),progress),'Actualizarea a pierdut progresul');
      assert((await getMeta('session'))?.packId==='personal.pack','Actualizarea a atins sesiunea personală');
      await setMeta('session',null);
      const personal={...install,pack:{...install.pack,revision:'99.0.0'}};
      await installPacks([personal]);
      const personalRow=(await listPacks()).find(row=>row.id===id);
      assert(personalRow && (await lookup()).hostedSha256==='b'.repeat(64) && (await lookup()).pack.revision==='2',
        'Pachetul personal a înlocuit instalarea oficială');
      assert(personalRow.pack.revision==='99.0.0','Pachetul personal nu a fost salvat separat');
      await removePack(personalRow);
      await removePack(applied);
      await installPacks([install]);
      assert(!(await lookup()),'Reinstalarea manuală nu mai este personală');
    });
    await check('Verificare: diagnostic și interpretare completă',async()=>{
      const pools=availableExercises(prepared.pack,{chapterIds:['respiratory']});
      assert(same(Object.keys(pools),['catalogue','interpretation']),'Metode de verificare neașteptate');
      assert(pools.catalogue.length===1 && pools.interpretation.length===1,'Lipsește o metodă de verificare');
      assert(!availableExercises(prepared.pack,{chapterIds:['renal']}).catalogue.length,'Filtrul nu respectă capitolul');
    });
    await check('Migrarea bazei versiunea 1 mută doar instalarea de încredere la identificatorul oficial',async()=>{
      const legacy='legacy.pack',unmarked='unmarked.pack',sha='c'.repeat(64);
      const progress={attempts:2,correct:1,streak:0,lapses:1,intervalDays:1,dueAt:0,lastAt:5,lastCorrect:false,signature:'s',caseId:'c1'};
      async function seed(){
        const name='radioeasy-legacy-'+crypto.randomUUID();
        const database=await new Promise((resolve,reject)=>{
          const request=indexedDB.open(name,1);
          request.onupgradeneeded=()=>{const opened=request.result;opened.createObjectStore('packs',{keyPath:'id'});
            const assets=opened.createObjectStore('assets',{keyPath:'key'});assets.createIndex('token','token');opened.createObjectStore('meta');};
          request.onsuccess=()=>resolve(request.result);request.onerror=()=>reject(request.error);
        });
        const write=(store,value,key)=>new Promise((resolve,reject)=>{
          const tx=database.transaction(store,'readwrite');
          const request=key===undefined?tx.objectStore(store).put(value):tx.objectStore(store).put(value,key);
          request.onsuccess=()=>resolve(undefined);request.onerror=()=>reject(request.error);
        });
        const record=id=>({id,pack:{...prepared.pack,id},token:`t-${id}`,total:1,importedAt:1,hostedSha256:sha});
        await write('packs',record(legacy));
        await write('packs',{...record(unmarked),hostedSha256:undefined});
        await write('meta',legacy,'activeId');
        await write('meta',{packId:legacy,finished:true},'session');
        await write('meta',{[`${legacy}|c1|mcq`]:progress,[`${unmarked}|c1|mcq`]:progress},'progress');
        await write('meta',[`${legacy}|c1`],'bookmarks');
        await write('meta',[`${legacy}|c1`],'visited');
        database.close();
        return name;
      }
      async function upgraded(name,pageUrl){
        const migrated=await openDatabase(name,pageUrl);
        const read=(store,key)=>new Promise((resolve,reject)=>{
          const request=key===undefined?migrated.transaction(store).objectStore(store).getAll():migrated.transaction(store).objectStore(store).get(key);
          request.onsuccess=()=>resolve(request.result);request.onerror=()=>reject(request.error);
        });
        const result={packs:await read('packs'),activeId:await read('meta','activeId'),session:await read('meta','session'),
          progress:await read('meta','progress'),bookmarks:await read('meta','bookmarks'),visited:await read('meta','visited')};
        migrated.close();
        await new Promise(resolve=>{const request=indexedDB.deleteDatabase(name);request.onsuccess=resolve;request.onerror=resolve;request.onblocked=resolve;});
        return result;
      }
      const trustedPage=/^(127\.0\.0\.1|localhost|\[::1\])$/.test(location.hostname)
        ?`${location.origin}/?course-preview=1`:defaultPackBaseUrl(location.href).href;
      const trusted=await upgraded(await seed(),trustedPage);
      assert(trusted.packs.some(row=>row.id===coursePackId(legacy)) && !trusted.packs.some(row=>row.id===legacy),'Instalarea veche nu a primit identificatorul oficial');
      const unmarkedRow=trusted.packs.find(row=>row.id===unmarked);
      assert(unmarkedRow && !trusted.packs.some(row=>row.id===coursePackId(unmarked)),'Un import fără proveniență a fost promovat');
      assert(trusted.activeId===coursePackId(legacy),'Selecția activă nu a fost migrată');
      assert(trusted.session?.packId===coursePackId(legacy),'Sesiunea nu a fost migrată');
      assert(`${coursePackId(legacy)}|c1|mcq` in trusted.progress && `${unmarked}|c1|mcq` in trusted.progress,'Progresul nu a urmat instalarea');
      assert(same(trusted.bookmarks,[`${coursePackId(legacy)}|c1`]) && same(trusted.visited,[`${coursePackId(legacy)}|c1`]),'Marcajele nu au urmat instalarea');
      const foreign=await upgraded(await seed(),'https://example.com/mirror/');
      assert(!foreign.packs.some(row=>row.id===coursePackId(legacy)),'O oglindă necunoscută a fost promovată');
      assert(foreign.packs.every(row=>row.hostedSha256===undefined),'O oglindă necunoscută a păstrat proveniența');
      assert(foreign.activeId===legacy && foreign.session?.packId===legacy && `${legacy}|c1|mcq` in foreign.progress,'Datele unei oglinzi necunoscute au fost mutate');
      db=await openDatabase(name);
    });
    await check('Eliminarea refuză tokenul vechi',async()=>{
      const latest=(await listPacks()).find(row=>row.id==='course.pack');
      await assertThrows(()=>removePack({...latest,token:'stale'}),'Eliminarea a acceptat un token vechi');
      assert((await listPacks()).some(row=>row.id===latest.id),'Tokenul vechi a eliminat materialul');
      await removePack(latest,latest.token);
      assert(!(await listPacks()).some(row=>row.id===latest.id),'Eliminarea validă a eșuat');
    });
    await check('Backupul complet păstrează identitățile de instalare și portabile',async()=>{
      const folders=[{folder:'packs/000/',id:coursePackId('course.a'),packId:'course.a',revision:'1'},
        {folder:'packs/001/',id:'course.a',packId:'course.a',revision:'2'}];
      const catalog=value=>studyBackupPacks({format:'radiology-learning-backup',version:2,packFolders:value},
        new Map([['backup.json',new Uint8Array()],
          ...value.filter(row=>typeof row.folder==='string').map(row=>[`${row.folder}pack.json`,new Uint8Array()])]));
      const entries=catalog(folders);
      assert(entries.length===2 && entries[0].id===coursePackId('course.a') && entries[0].packId==='course.a','Identitățile din backup s-au pierdut');
      assert(entries[1].id==='course.a' && entries[1].packId==='course.a' && entries[1].files.has('pack.json'),'Pachetul personal din backup nu este citit');
      const legacy=catalog([{folder:'packs/000/',id:'course.a',revision:'1'}]);
      assert(legacy[0].packId==='course.a','Backupul fără packId nu mai este acceptat');
      await assertThrows(()=>catalog([{...folders[0],packId:'other.a'}]),'Identificarea contradictorie a fost acceptată');
      await assertThrows(()=>catalog([{...folders[0],folder:'packs/00/'}]),'Directorul invalid a fost acceptat');
      await assertThrows(()=>catalog([folders[0],{...folders[1],folder:'packs/000/'}]),'Directorul duplicat a fost acceptat');
      await assertThrows(()=>catalog([folders[0],{...folders[1],packId:'other.a'}]),'Pachetul contradictoriu a fost acceptat');
    });
    await check('Repere: coordonate relative și ascundere în teste',async()=>{
      const viewer=imageViewer(original,prepared.pack.cases[0],{loadAsset:storeLoader(original)});fixture.append(viewer.node);
      const ellipse=viewer.node.querySelector('ellipse'),overlay=viewer.node.querySelector('.annotation-layer');
      const toggle=[...viewer.node.querySelectorAll('.viewer-tool')].find(node=>node.textContent==='Repere');
      assert(ellipse.getAttribute('cx')==='400','Coordonate greșite');
      toggle.click();assert(overlay.classList.contains('annotation-hidden'),'Repere vizibile după ascundere');
      viewer.selectItem('f1');assert(!overlay.classList.contains('annotation-hidden'),'Reper ascuns');viewer.destroy();viewer.node.remove();
      const exam=imageViewer(original,prepared.pack.cases[0],{allowAnnotations:false,loadAsset:storeLoader(original)});
      assert(exam.node.querySelectorAll('.annotation').length===0,'Indicii vizibile în test');
      assert([...exam.node.querySelectorAll('.viewer-tool')].some(node=>node.textContent==='Repere' && node.disabled),'Comutatorul fără repere trebuie păstrat și dezactivat');
      exam.destroy();
    });
    await check('Interpretare: o notă per punct și păstrarea valorilor 0–10 în backup',async()=>{
      const c={id:'px',title:'Caz interpretare',chapterId:'respiratory',diagnosisIds:['endo'],source:{page:1},images:[{id:'primary',path:'images/test.png',width:8,height:8}],
        sections:[{id:'examination',items:[{id:'e1',text:'Rx torace'}]},{id:'findings',items:[{id:'f1',text:'Opacitate'},{id:'f2',text:'Distrucție'},{id:'f3',text:'Retracție'},{id:'blank',text:' '}]},{id:'diagnosis',items:[{id:'d1',text:'Cancer endobronșic'}]},{id:'differentials',items:[]}],
        annotations:[{id:'a1',imageId:'primary',itemId:'f1',shape:'ellipse',cx:.4,cy:.5,rx:.1,ry:.2},{id:'a2',imageId:'primary',itemId:'f2',shape:'ellipse',cx:.5,cy:.5,rx:.1,ry:.2},{id:'a3',imageId:'primary',itemId:'f3',shape:'ellipse',cx:.6,cy:.5,rx:.1,ry:.2}]};
      const ex=interpretationExercise(c);assert(ex,'Exercițiul de interpretare lipsește');assert(same(ex.sections.map(s=>s.id),['examination','findings','diagnosis']),'Secțiuni goale evaluate');
      const items=selfAssessmentItems(c);
      assert(items.some(i=>i.id==='d1'&&i.text==='Cancer endobronșic'),'Nota de diagnostic lipsește');
      assert(!items.some(i=>i.id==='blank'),'Nota goală a fost evaluată');
      const scores=items.map((item,index)=>({id:item.id,score:index?10:0}));
      const key=progressKey(original.id,ex.id,ex.kind);
      const progress={...recordSelfAssessment(null,scores,1000),signature:questionSignature(ex)};
      await setMeta('selfAssessments',{[key]:progress});
      const restored=validateLearning(JSON.parse(JSON.stringify(await learningSnapshot([original]))));
      assert(same(restored.selfAssessments[key].scores,scores),'Notele s-au pierdut în backup');
      assert(assessmentMean(restored.selfAssessments[key].scores)===8,'Media notelor este incorectă');
    });
    await check('Repere: marcajul selectat rămâne în prim-plan',async()=>{
      const c=structuredClone(prepared.pack.cases[0]);
      c.annotations.push({...c.annotations[0],id:'a2',cx:.55},{...c.annotations[0],id:'a3',cx:.65});
      const regions={regions:c.annotations.map((annotation,index)=>({annotationId:annotation.id,label:String(index+1)}))};
      const viewer=imageViewer(original,c,{exercise:regions,loadAsset:storeLoader(original)});fixture.append(viewer.node);
      assert(viewer.node.querySelectorAll('.annotation').length===3,'Repere neașteptate');
      assert(viewer.node.querySelector('.annotation').getAttribute('aria-label')==='Regiunea 1','Etichetă care expune răspunsul');
      assert(!viewer.node.textContent.includes('Opacitate'),'Textul observației apare în exercițiu');
      const overlay=viewer.node.querySelector('.annotation-layer');
      const toggle=[...viewer.node.querySelectorAll('.viewer-tool')].find(node=>node.textContent==='Repere');
      viewer.selectAnnotation('a1');
      assert(overlay.lastElementChild.dataset.annotationId==='a1','Reperul selectat trebuie să fie în prim-plan');
      toggle.click();assert(overlay.classList.contains('annotation-hidden'),'Reperele rămân vizibile în exercițiu');
      viewer.selectAnnotation('a2');
      assert(overlay.classList.contains('annotation-hidden'),'Selectarea răspunsului dezvăluie reperele ascunse');
      toggle.click();
      assert(overlay.lastElementChild.dataset.annotationId==='a2' && !overlay.classList.contains('annotation-hidden'),'Reperul selectat nu a fost reafişat');
      viewer.destroy();viewer.node.remove();
    });
    await check('Radiografii: zoom cu rotița și deplasare după mărire',async()=>{
      const viewer=imageViewer(null,prepared.pack.cases[0],{loadAsset:()=>new Blob([bytes],{type:'image/png'})});
      fixture.append(viewer.node);
      try{
        const stage=viewer.node.querySelector('.image-stage'),image=stage.querySelector('.radiograph');
        await new Promise((resolve,reject)=>{
          image.addEventListener('load',resolve,{once:true});
          image.addEventListener('error',reject,{once:true});
        });
        await new Promise(resolve=>requestAnimationFrame(resolve));
        const box=stage.getBoundingClientRect(),x=box.left+box.width/2,y=box.top+box.height/2;
        stage.dispatchEvent(new WheelEvent('wheel',{deltaY:-200,clientX:x,clientY:y,cancelable:true}));
        assert(viewer.node.querySelector('.zoom-label').textContent==='125%','Rotița nu mărește imaginea');
        assert(stage.classList.contains('pannable'),'Radiografia mărită nu este deplasabilă');
        const before=stage.scrollLeft+stage.scrollTop;
        const pointer=(kind,shift)=>stage.dispatchEvent(new PointerEvent(kind,{
          isPrimary:true,pointerId:10,pointerType:'mouse',clientX:x-shift,clientY:y-shift,bubbles:true,cancelable:true,
        }));
        pointer('pointerdown',0);pointer('pointermove',32);pointer('pointerup',32);
        assert(stage.scrollLeft+stage.scrollTop>before,'Tragerea nu deplasează radiografia');
      }finally{viewer.destroy();viewer.node.remove();}
    });
    await check('Înlocuirea reușită curăță imaginile versiunii precedente',async()=>{await installPacks([prepared]);const after=(await listPacks())[0];assert(after.token!==original.token,'Versiune neschimbată');assert(!await assetBlob(original,'images/test.png'),'Imagini orfane');});
    await check('Eliminarea refuză tokenul vechi',async()=>{
      await installPacks([{...prepared,pack:{...prepared.pack,id:'removal.pack'}}]);
      const latest=(await listPacks()).find(row=>row.id==='removal.pack');
      await assertThrows(()=>removePack({...latest,token:'stale'}),'Eliminarea a acceptat un token vechi');
      assert((await listPacks()).some(row=>row.id===latest.id),'Tokenul vechi a eliminat materialul');
      await removePack(latest,latest.token);
      assert(!(await listPacks()).some(row=>row.id===latest.id),'Eliminarea validă a eșuat');
    });
    await check('Restaurare: un pachet personal se instalează când există doar istoric local',async()=>{
      // The reported R1 failure: a bookmark for the same identity must not make
      // the embedded personal material skip.
      await setMeta('bookmarks',['personal|old']);
      await setMeta('visited',[]);await setMeta('progress',{});await setMeta('selfAssessments',{});
      const personal={...prepared,pack:{...prepared.pack,id:'personal',title:'Pachet personal'}};
      const entry={id:'personal',packId:'personal',revision:personal.pack.revision,files:new Map([['pack.json',encode(personal.pack)],['images/test.png',bytes]])};
      entry.prepared=await validateFiles(entry.files);
      const outcome=await restoreStudyBackup([entry],{progress:{},selfAssessments:{},bookmarks:['personal|new','removed|remember-me'],visited:['personal|new']});
      const installed=(await listPacks()).filter(row=>row.id.startsWith('personal')||row.id.startsWith('~')).map(row=>row.id);
      const bookmarks=await getMeta('bookmarks',[]),record=(await listPacks()).find(row=>row.id==='personal');
      assert(same(installed.sort(),['personal']),`Instalate: ${JSON.stringify(installed)}; outcome ${JSON.stringify(outcome)}`);
      assert(record && (await assetBlob(record,'images/test.png')).size===bytes.length,'Imaginea nu a fost restaurată');
      const expected=['personal|new','personal|old','removed|remember-me'].sort();
      assert(same([...bookmarks].sort(),expected),`Marcaje: ${JSON.stringify(bookmarks)}; expected ${JSON.stringify(expected)}`);
      assert(same([...(await getMeta('visited',[]))].sort(),['personal|new']),'Vizitele nu au fost păstrate');
      await removePack(record,record.token);
      await setMeta('bookmarks',[]);await setMeta('visited',[]);
    });
    await check('Restaurare: o copie oficială ia primul slot liber, iar istoricul își păstrează cheia',async()=>{
      await setMeta('bookmarks',[`${restoredPackId('slot.pack')}|keep-me`]);
      const official={...prepared,pack:{...prepared.pack,id:'slot.pack',title:'Pachet slot'}};
      const entry={id:coursePackId('slot.pack'),packId:'slot.pack',revision:official.pack.revision,files:new Map([['pack.json',encode(official.pack)],['images/test.png',bytes]])};
      entry.prepared=await validateFiles(entry.files);
      await restoreStudyBackup([entry],{progress:{},selfAssessments:{},bookmarks:[`${restoredPackId('slot.pack')}|keep-me`],visited:[]});
      const ids=(await listPacks()).map(row=>row.id).filter(id=>id.includes('slot.pack')).sort();
      const bookmarks=await getMeta('bookmarks',[]);
      assert(ids.includes(restoredPackId('slot.pack',2)),`Sloturile: ${JSON.stringify(ids)}`);
      assert(bookmarks.includes(`${restoredPackId('slot.pack')}|keep-me`),`Marcajul istoric s-a pierdut: ${JSON.stringify(bookmarks)}`);
      for(const row of (await listPacks()).filter(row=>row.id.includes('slot.pack')))await removePack(row,row.token);
      await setMeta('bookmarks',[]);
    });
    await check('Compatibilitate: un pachet legacy valid dar neconvertibil nu blochează biblioteca',async()=>{
      // A v2 legacy archive that validates but cannot be represented: every
      // findings row is at capacity and the structured note needs extra text.
      // The fixture is standalone so its chapter, diagnosis and bank agree.
      const legacy={
        format:'radiology-study-pack',version:2,id:'legacy.saturated',revision:'1',title:'Pachet saturat',
        curriculum:{id:'legacy-cur',title:'Radiologie',chapters:[{id:'thorax',label:'Torace'}],
          scopes:[{id:'all',label:'Toată materia',chapterIds:['thorax']}],
          chapterBanks:[{chapterId:'thorax',sections:{findings:{types:[{id:'opacity',label:'Opacitate',
            fields:[{id:'size',label:'Dimensiune',kind:'measurementMm'}]}]}}}]},
        diagnoses:[{id:'d1',label:'Diagnostic',chapterIds:['thorax'],keywords:[]}],
        cases:[{id:'c1',title:'Caz saturat',chapterId:'thorax',diagnosisIds:['d1'],
          images:[{id:'primary',path:'images/test.png',width:8,height:8}],
          sections:[{id:'findings',label:'Semiologie',items:Array.from({length:100},(_,i)=>({id:`f${i}`,text:'x'.repeat(19990)}))}],
          annotations:[],referenceText:'',source:{document:'',page:null},completeness:'partial',
          structured:{status:'source-derived',choices:{},observations:[{itemId:'f0',typeId:'opacity',values:{size:12.5}}]}}]};
      const files=new Map([['pack.json',encode(legacy)],['images/test.png',bytes]]);
      let validationError=null;
      try{await validateFiles(files);}catch(error){validationError=error.message;}
      assert(validationError===null,`Fixture-ul trebuie să treacă validarea: ${validationError}`);
      const preparedLegacy=await validateFiles(files);
      await installPacks([preparedLegacy]);
      // Reading the library must not throw: the failing pack stays visible and
      // the healthy ones remain usable.
      const records=await listPacks();
      const readable=records.map(record=>{
        try{return {id:record.id,error:null,pack:packWithoutAnswerBanks(record.pack)};}
        catch(error){return {id:record.id,error:error.message,pack:record.pack};}
      });
      const failing=readable.find(row=>row.id==='legacy.saturated');
      assert(failing && failing.error && /Semiologie|notițe/i.test(failing.error),`Eroarea așteptată lipsește: ${JSON.stringify(readable.map(r=>[r.id,r.error]))}`);
      assert(readable.some(row=>row.id===original.id && !row.error),'Pachetul sănătos nu mai poate fi citit');
      // A full backup serializes the stored pack verbatim, so the original is
      // recoverable even though the reader cannot display it.
      const stored=(await listPacks()).find(row=>row.id==='legacy.saturated');
      assert(stored.pack.id==='legacy.saturated' && stored.pack.cases[0].sections[0].items.length===100,
        'Pachetul stocat nu păstrează originalul');
      assert(await assetBlob(stored,'images/test.png'),'Imaginea originală lipsește');
      await removePack(stored,stored.token);
    });
    await check('Sesiune: o scriere veche nu poate reînvia o sesiune ștearsă',async()=>{
      // R5 through the real database: delete the session, then submit with the
      // stamp issued before the deletion. The write must be rejected and the
      // learning must be untouched.
      await clearLearning();
      const material=(await listPacks()).find(row=>row.id===prepared.pack.id);
      const session={packId:material.id,revision:material.pack.revision,mode:'review',finished:false};
      const held=await writeSession(session,{expectedRevision:(await readSession()).revision,expectedPackToken:material.token});
      await clearLearning();
      const progressBefore=await getMeta('progress',{});
      await assertThrows(()=>writeSession({...session,answers:[{text:'vechi'}]},
        {expectedStamp:held,expectedPackToken:material.token}),'Scrierea veche a fost acceptată după ștergere');
      const after=await readSession();
      assert(after.session===null,`Sesiunea a fost reînviata: ${JSON.stringify(after.session)}`);
      assert(same(await getMeta('progress',{}),progressBefore),'Progresul s-a schimbat la o scriere respinsă');
      // The direct writer regression as a fast companion to the two-page run.
      await assertThrows(()=>writeSession(session,{expectedRevision:0,expectedPackToken:material.token}),
        'Un revizie veche a fost acceptată');
    });
    output.dataset.status='passed';
    output.textContent+=`\n${passed} verificări trecute.\nInstalarea PWA și pornirea în mod avion necesită verificare manuală pe fiecare platformă.`;
  }catch(error){output.dataset.status='failed';output.textContent+=`\n✗ ${output.dataset.current}: ${error.message}\n`;}
  finally{if(db){db.close();indexedDB.deleteDatabase(name);}/** @type {HTMLButtonElement} */ (run).disabled=false;fixture.replaceChildren();}
});
