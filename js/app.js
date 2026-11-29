import { caseCount, APP_VERSION, SECTION_LABELS, matches, progressKey, scheduleReview, bytesLabel,
  chooseQuestions, dateLabel, questionSignature, matchingProgress } from './core.js';
import { LIMITS, parseJSON, requireThat, validateFiles, validatePack, safePath, coursePackId,
  studyBackupPacks } from './schema.js';
import { openDatabase, listPacks, assetBlob, packAssets, getMeta, setMeta, installPacks, removePack,
  learningSnapshot, learningVersion, validateLearning, restoreLearningFile, clearLearning,
  restoreStudyBackup, writeSession, readSession, toggleBookmark, recordVisit, coherentBackup } from './storage.js';
import { archiveJob } from './archive.js';
import { el, button, link, badge, icon, toast, modal } from './dom.js';
import { creditsButton } from './credits.js';
import { initAppearance, themeControl } from './appearance.js';
import { imageViewer } from './viewer.js';
import {caseComparisonLayers,caseInterpretation} from './case-interpretation.js';
import { EXERCISE_LABELS, SECTION_PROMPTS, SECTION_ORDER, availableExercises, interpretationExercise, assessmentMean, recordSelfAssessment,
  sessionAnswer, advanceSession, finishSessionEarly, receivedAnswers, selfAssessmentItems,
  canonicalDiagnosisLabels, validNoteScore } from './exercises.js';
import { packWithoutAnswerBanks } from './pack-compat.js';
import { defaultPackAction, defaultPackBaseUrl, downloadDefaultPack, fetchDefaultPackManifest,
  validateDefaultPackContents } from './default-pack.js';

const state={packs:[],activeId:null,progress:{},selfAssessments:{},bookmarks:[],visited:[],session:null,sessionRevision:0,starter:null,defaultPack:null,registration:null,prompt:null,route:'library',page:0,chapter:'all',query:'',onlyBookmarks:false,updateChecking:false,viewerMode:'fit'};
const navPreferenceKey='radioeasy-study-nav-collapsed';
const narrowNav=matchMedia('(max-width: 950px)');
let navPreference;
try{navPreference=localStorage.getItem(navPreferenceKey);}catch{}
let cleanup=[],renderToken=0,defaultPackRequest=0,swReloading=false;
const act=fn=>async event=>{try{return await fn(event);}catch(error){toast(friendlyError(error),true);}};
const active=()=>state.packs.find(row=>row.id===state.activeId) || state.packs[0];
// The viewer is host-neutral; Study supplies its IndexedDB adapter here.
const assetLoader=record=>path=>assetBlob(record,path);
const isCoursePack=record=>Boolean(record?.id.startsWith('~course:'));
const courseRecord=manifest=>manifest?state.packs.find(row=>row.id===coursePackId(manifest.id)) ?? null:null;
const originLabel=record=>isCoursePack(record)?'Pachet oficial':'Pachet personal';
const visitKey=(record,item)=>`${record.id}|${item.id}`;
function setViewerMode(mode){
  const value=mode==='fill'?'fill':'fit';if(state.viewerMode===value)return;
  state.viewerMode=value;setMeta('viewerMode',value).catch(error=>toast(friendlyError(error),true));
}
function friendlyError(error){return error?.name==='QuotaExceededError'?'Nu mai este loc pe acest dispozitiv. Pachetul nu a fost salvat; datele existente au rămas intacte.':error?.message || 'Operația nu a putut fi finalizată.';}
function registerCleanup(fn){cleanup.push(fn);}
function chapterLabel(pack,id){return pack.curriculum.chapters.find(row=>row.id===id)?.label || id;}
function pct(n,total){return total?Math.round(n/total*100):0;}
function bar(value){const fill=el('span');fill.style.width=`${Math.max(0,Math.min(100,value))}%`;return el('div',{class:'thin-progress'},fill);}
function heading(title,description,action=null){
  return el('header',{class:'page-head'},el('div',{},el('h1',{tabindex:'-1','data-page-heading':''},title),description?el('p',{},description):null),action);
}
function stat(label,value,info=null){return el('div',{class:'stat'},el('div',{},el('div',{class:'stat-label'},label,info?infoTip(info):null),el('div',{class:'stat-value'},value)));}
// One popover lives outside the page flow so that scroll containers such as
// `.table-wrap` cannot clip it.
let tipPopover=null,tipOwner=null;
function closeTip(){
  if(!tipOwner)return;
  delete tipOwner.dataset.pinned;
  tipOwner.classList.remove('open');tipOwner.firstChild.setAttribute('aria-expanded','false');tipOwner=null;
  if(tipPopover)tipPopover.classList.remove('open');
}
function openTip(owner,{title,text}){
  if(!tipPopover){
    tipPopover=el('div',{class:'info-pop',role:'note'});
    document.body.append(tipPopover);
  }
  if(tipOwner)closeTip();
  tipPopover.replaceChildren(el('strong',{class:'info-pop-title'},title),el('p',{class:'info-pop-body'},text));
  tipPopover.classList.add('open');
  const button=owner.firstChild.getBoundingClientRect();
  const width=tipPopover.offsetWidth,height=tipPopover.offsetHeight;
  const left=Math.min(Math.max(8,button.left+button.width/2-width/2),innerWidth-width-8);
  const below=button.bottom+9,above=button.top-height-9;
  const top=below+height>innerHeight-8 && above>8 ? above : below;
  tipPopover.style.left=`${left}px`;tipPopover.style.top=`${top}px`;
  tipPopover.style.setProperty('--arrow',`${Math.min(Math.max(12,button.left+button.width/2-left),width-12)}px`);
  tipPopover.classList.toggle('above',top===above);
  owner.classList.add('open');owner.firstChild.setAttribute('aria-expanded','true');tipOwner=owner;
}
function infoTip(info){
  const tip=el('button',{type:'button',class:'info-button','aria-expanded':'false','aria-label':`Explicație: ${info.title}`},icon('info',12));
  const wrap=el('span',{class:'info-tip'},tip);
  // Three separate sources share one popover: mouse hover, keyboard focus, and
  // a touch/click toggle. A tap also focuses the button, so the focus handler
  // must not close what the tap just opened.
  let lastPointerFocus=0;
  const pinned=()=>tipOwner===wrap && wrap.dataset.pinned==='true';
  const open=()=>openTip(wrap,info);
  const close=()=>{if(tipOwner===wrap)closeTip();};
  tip.addEventListener('click',event=>{
    event.preventDefault();event.stopPropagation();
    if(pinned()){close();return;}
    open();wrap.dataset.pinned='true';
  });
  tip.addEventListener('keydown',event=>{
    if(event.key==='Escape'&&tipOwner===wrap){event.stopPropagation();event.preventDefault();close();}
  });
  wrap.addEventListener('pointerenter',event=>{if(event.pointerType==='mouse'&&!pinned()&&tipOwner!==wrap)open();});
  wrap.addEventListener('pointerleave',event=>{if(event.pointerType==='mouse'&&!pinned()&&tipOwner===wrap)closeTip();});
  // A pointer press marks the focus that follows as pointer-driven, so a tap
  // that opens the tip is not immediately undone by its own focus event.
  tip.addEventListener('pointerdown',()=>{lastPointerFocus=Date.now();});
  wrap.addEventListener('focusin',event=>{
    if(event.target!==tip)return;
    if(Date.now()-lastPointerFocus<400)return;
    if(!pinned()&&tipOwner!==wrap)open();
  });
  wrap.addEventListener('focusout',event=>{
    if(pinned())return;
    if(tipOwner===wrap&&!wrap.contains(event.relatedTarget))closeTip();
  });
  return wrap;
}
addEventListener('keydown',event=>{if(event.key==='Escape')closeTip();});
addEventListener('pointerdown',event=>{if(tipOwner && !tipOwner.contains(event.target))closeTip();});
addEventListener('scroll',closeTip,true);
addEventListener('resize',closeTip);
const DUE_LABEL = 'De repetat acum';
const DUE_INFO = {
  title: 'Ce înseamnă „De repetat acum”',
  text: 'Exerciții (Diagnostic/Interpretare completă) deja făcute care ar trebui repetate pentru a nu uita materia. Timpul după care un exercițiu ar trebui repetat depinde dacă răspunsul tău la ultima evaluare a fost greșit - 10 min - sau corect (și câte rezolvări corecte ai pentru acel exercițiu la evaluări consecutive): una = 1 zi, două = 3 zile, apoi se dublează (6, 12, 24, 48), până la 90 de zile.',
};
const VERIFIED_INFO = {
  title: 'Ce înseamnă „cazuri de verificat”',
  text: 'Exerciții la care ai răspuns, dar încă nu ai comparat răspunsul cu explicația. Deschide cazul și salvează verificarea pentru ca rezultatul să intre în statistici.\n\nCazurile sărite nu sunt numărate.',
};
function noPack(){return el('div',{class:'empty-state'},el('div',{class:'round-icon'},icon('book',25)),el('h2',{},'Mai întâi, un pachet.'),el('p',{},'Adaugă materialele tale pentru a începe să studiezi și să exersezi.'),link('Deschide biblioteca','#library','button'));}
// An installed pack whose legacy notes cannot be represented stays visible and
// recoverable. Other packs remain usable; only this one explains itself here.
function packRecovery(record){
  return el('div',{class:'empty-state',role:'alert'},
    el('div',{class:'round-icon'},icon('info',25)),
    el('h2',{},`„${record.pack.title}” nu poate fi afișat în această versiune.`),
    el('p',{},'Materialul instalat este intact, dar notițele lui vechi depășesc spațiul disponibil într-o secțiune. Salvează o copie completă ca să îl recuperezi, apoi reimportă-l.'),
    record.conversionError?el('p',{class:'field-help'},record.conversionError):null,
    el('div',{class:'button-row'},
      link('Alege alt pachet','#library','button secondary'),
      button('Salvează o copie completă',act(exportFull),'button')));
}
function exerciseLabel(q){return EXERCISE_LABELS[q.kind];}
function coverageLabel(item){return item.completeness==='diagnosis-only'?'Doar diagnostic':item.completeness==='full'?'Explicație completă':'Explicație parțială';}

function imageThumb(record,item,className='',onCleanup=registerCleanup){
  const img=el('img',{alt:`Radiografie: ${item.title}`,class:className,loading:'lazy'});let disposed=false,url;
  const primary=item.images.find(row=>row.role!=='comparison') || item.images[0];
  assetBlob(record,primary.path).then(blob=>{if(!disposed && blob){url=URL.createObjectURL(blob);img.src=url;}}).catch(()=>{});
  onCleanup(()=>{disposed=true;if(url)URL.revokeObjectURL(url);});return img;
}

function shell(){
  const record=active();const routes=[['library','Bibliotecă','book'],['practice','Recapitulare','repeat'],['exam','Simulare','exam'],['progress','Progres','chart']];
  const current=state.route.startsWith('case/') || state.route==='cases'?'library':state.route;
  const navLink=(route,label,name)=>el('a',{href:`#${route}`,class:`nav-item ${current===route?'active':''}`,title:label,'aria-current':current===route?'page':null},icon(name),el('span',{},label));
  const brand=el('a',{href:'#library',class:'brand','aria-label':'RadioEasy'},el('img',{src:'./icons/icon.svg',alt:''}),el('span',{class:'brand-word'},'RadioEasy'));
  const desktopToggle=button(icon('menu',18),()=>{
    navPreference=String(!desktopCollapsed());
    try{localStorage.setItem(navPreferenceKey,navPreference);}catch{}
    updateDesktopMenu();
  },'icon-button sidebar-toggle',{'aria-controls':'study-sidebar-menu'});
  const packSelect=state.packs.length>1?el('select',{class:'pack-select','aria-label':'Pachet activ',onchange:act(async event=>{state.activeId=event.target.value;state.page=0;state.chapter='all';state.query='';await setMeta('activeId',state.activeId);location.hash='library';await render();})},...state.packs.map(row=>el('option',{value:row.id,selected:row.id===record?.id},`${originLabel(row)} · ${row.pack.title}${isCoursePack(row)?` ${row.pack.revision}`:''}`))):el('span',{class:'pack-select'},record?`${originLabel(record)} · ${record.pack.curriculum.title}`:'Spațiul tău de studiu');
  const side=el('aside',{class:'sidebar',id:'study-sidebar'},
    el('div',{class:'sidebar-head'},brand,desktopToggle),
    el('div',{class:'sidebar-menu',id:'study-sidebar-menu'},
      el('nav',{class:'nav-list','aria-label':'Navigare principală'},...routes.map(row=>navLink(...row))),
      el('div',{class:'sidebar-pack'},el('span',{class:'field-label'},'Pachet activ'),packSelect),
      el('div',{class:'sidebar-bottom'},themeControl(),
        button([icon('refresh'),el('span',{'aria-live':'polite'},updateCheckLabel())],act(()=>checkForUpdates()),'nav-item update-check',{disabled:state.updateChecking,title:'Verifică actualizările'}),
        navLink('settings','Date & instalare','settings'),
        creditsButton(),
        el('div',{class:'sidebar-version'},`v${APP_VERSION}`))));
  const mobileToggle=button(icon('menu',21),()=>setMobileMenu(mobileToggle.getAttribute('aria-expanded')!=='true'),'icon-button mobile-menu-toggle',{'aria-controls':'study-sidebar','aria-expanded':'false','aria-label':'Deschide meniul'});
  const top=el('header',{class:'study-mobile-header'},mobileToggle,link([el('img',{src:'./icons/icon.svg',alt:''}),'RadioEasy'],'#library','mobile-brand'));
  const main=el('main',{class:'content',id:'main',tabindex:'-1'});
  const update=state.registration?.waiting?el('div',{class:'update-banner'},el('span',{},'O versiune nouă este gata.'),button('Actualizează acum',act(()=>activateUpdate()),'button secondary')):null;
  const mobile=el('nav',{class:'mobile-nav','aria-label':'Navigare mobilă'},...routes.map(([route,label,name])=>link([icon(name),el('span',{},label)],`#${route}`,current===route?'active':'')),link([icon('settings'),el('span',{},'Date')],'#settings',current==='settings'?'active':''));
  const layout=el('div',{class:'app-shell'},top,side,el('div',{class:'main-shell'},update,main),mobile);
  const desktopCollapsed=()=>navPreference==null?narrowNav.matches:navPreference==='true';
  function updateDesktopMenu(){
    const collapsed=desktopCollapsed();
    const label=collapsed?'Extinde meniul':'Restrânge meniul';
    layout.classList.toggle('nav-collapsed',collapsed);
    desktopToggle.title=label;
    desktopToggle.setAttribute('aria-label',label);
    desktopToggle.setAttribute('aria-expanded',String(!collapsed));
  }
  function setMobileMenu(open){
    const label=open?'Restrânge meniul':'Deschide meniul';
    layout.classList.toggle('mobile-menu-open',open);
    mobileToggle.setAttribute('aria-expanded',String(open));
    mobileToggle.setAttribute('aria-label',label);
  }
  side.addEventListener('click',event=>{if(event.target.closest('a'))setMobileMenu(false);});
  layout.addEventListener('keydown',event=>{if(event.key==='Escape' && layout.classList.contains('mobile-menu-open')){setMobileMenu(false);mobileToggle.focus();}});
  narrowNav.addEventListener('change',updateDesktopMenu);
  registerCleanup(()=>narrowNav.removeEventListener('change',updateDesktopMenu));
  updateDesktopMenu();
  document.getElementById('app').replaceChildren(layout);return main;
}

// Identity travels in the hash, so it is percent-decoded exactly once here.
// A malformed sequence is a user-visible dead end, not a crash.
function caseIdFromRoute(route){
  try{return {id:decodeURIComponent(route.slice(5))};}
  catch{return {error:true};}
}

function retainControl(){
  const node=document.activeElement;
  if(!node?.closest('#app'))return ()=>{};
  const controls='button,a,input,select,textarea,[tabindex]';
  const key=el=>[el.tagName,el.type,el.id,el.getAttribute('href'),el.getAttribute('aria-label'),el.getAttribute('placeholder'),
    el.matches('button,a')?el.textContent.trim():el.labels?.[0]?.textContent.trim(),el.closest('main,nav,aside,header')?.className].join('|');
  const identity=key(node),matches=()=>[...document.querySelectorAll('#app '+controls.split(',').join(',#app '))].filter(el=>key(el)===identity);
  const index=matches().indexOf(node),position=node.selectionStart,end=node.selectionEnd;
  return ()=>{
    if(document.activeElement!==document.body)return;
    const replacement=matches()[index];
    if(!replacement)return;
    replacement.focus({preventScroll:true});
    if(typeof position==='number')replacement.setSelectionRange(position,end);
  };
}
async function render(){
  const restoreFocus=retainControl();
  closeTip();
  const token=++renderToken;for(const release of cleanup)release();cleanup=[];
  const previous=state.route;
  state.route=location.hash.slice(1).split('?')[0] || 'library';
  const freshCase=state.route.startsWith('case/') && state.route!==previous;
  const main=shell();
  if(state.route==='library')renderLibrary(main);
  else if(state.route==='cases')renderCases(main);
  else if(state.route.startsWith('case/')){
    // Decoded once, before any read or write: a malformed ID never marks a visit.
    const {id,error}=caseIdFromRoute(state.route);
    if(error)renderUnknownCase(main);
    else await renderReader(main,id);
  }
  else if(state.route==='practice' || state.route==='exam')renderPractice(main,state.route==='exam'?'exam':'review');
  else if(state.route==='progress')renderProgress(main);
  else if(state.route==='settings')await renderSettings(main,token);
  else main.append(noPack());
  if(freshCase && token===renderToken)window.scrollTo(0,0);
  // A deliberate navigation (route change) moves focus to the destination
  // heading; a rerender of the same screen preserves the initiating control.
  if(state.route!==previous && token===renderToken){
    const destination=main.querySelector('[data-page-heading]') || main;
    destination.focus({preventScroll:true});
  }else if(token===renderToken)restoreFocus();
}

function renderUnknownCase(main){
  main.append(el('div',{class:'empty-state'},el('h2',{},'Cazul nu poate fi deschis.'),
    el('p',{},'Adresa acestui caz este incompletă sau invalidă.'),
    link('Înapoi la cazuri','#cases','button')));
}

function defaultPackOffer(){
  const manifest=state.defaultPack,record=courseRecord(manifest);
  const action=defaultPackAction(manifest,record);
  if(!action)return null;
  return {
    manifest,
    size:`${caseCount(manifest.cases)} · ${bytesLabel(manifest.bytes)}`,
    button:button([icon('download',17),action==='install'?'Descarcă pachetul de curs':'Actualizează pachetul de curs'],
      act(()=>offerDefaultPack(manifest)), 'button default-pack-action', {disabled:state.updateChecking}),
  };
}

function renderLibrary(main){
  const record=active();
  const offer=defaultPackOffer();
  main.append(heading('Biblioteca mea',null,button([icon('plus',17),'Importă pachet'],()=>pickBackupOrPack('pack-input'))));
  if(/FBAN|FBAV|Instagram|Discord|; wv\)/i.test(navigator.userAgent))main.append(el('div',{class:'embedded-banner'},el('span',{},'Pentru instalare și date păstrate în același loc, deschide RadioEasy în Safari sau Chrome.'),link('Vezi instrucțiunile','#settings','button secondary')));
  if(!record){
    const importButton=button([icon('upload',17),'Alege un pachet ZIP'],()=>pickBackupOrPack('pack-input'),offer?'button secondary':'button');
    main.append(el('section',{class:'empty-library'},el('div',{class:'round-icon'},icon('book',28)),
      el('h2',{},offer?.manifest.title || 'Atlasul tău începe aici.'),
      el('p',{},offer?'Descarcă atlasul de curs direct pe acest dispozitiv pentru a studia și fără internet.':'Importă un pachet ZIP primit de la colegi. Imaginile, explicațiile și exercițiile vor fi disponibile pe acest dispozitiv.'),
      el('div',{class:'button-row'},offer?.button,importButton,!offer&&state.starter?button('Adaugă pachetul de curs',act(loadStarter),'button secondary'):null),
      offer?el('div',{class:'starter-footnote'},offer.size):state.starter?el('div',{class:'starter-footnote'},`${caseCount(state.starter.cases)} din notițele tale`):null));
    main.append(el('section',{class:'panel privacy-panel'},el('h3',{},'Materialele rămân pe acest dispozitiv.'),el('p',{},'Aplicația citește fișierul ales local și nu îl trimite către un server.')));return;
  }
  if(offer)main.append(el('section',{class:'panel review-teaser'},el('div',{class:'round-icon'},icon('book',24)),
    el('div',{},el('h3',{},offer.manifest.title),el('p',{},`Versiunea ${offer.manifest.revision} · ${offer.size}`),
      isCoursePack(record)?null:el('p',{},'Pachetul de curs se instalează separat, cu propriul progres. Pachetul personal rămâne activ până îl alegi pe cel de curs.')),offer.button));
  if(record.conversionError){main.append(packRecovery(record));return;}
  const pack=record.pack,learned=pack.cases.filter(item=>state.visited.includes(visitKey(record,item))).length;
  const { diagnoses, assessed } = progressData(record);
  const { attempts, correct, due } = progressTotals(diagnoses, assessed);
  main.append(el('div',{class:'stats-row'},stat('Cazuri disponibile',pack.cases.length),stat('Cazuri citite',learned),stat('Diagnostice corecte',attempts?`${pct(correct,attempts)}%`:'-'),stat(DUE_LABEL,due,DUE_INFO)));
  const next=pack.cases.find(item=>!state.visited.includes(visitKey(record,item))) || pack.cases[0];
  main.append(el('section',{class:'hero-pack'},el('div',{class:'hero-copy'},el('h2',{},pack.title),el('p',{},`Cazuri în pachet: ${pack.cases.length} · Capitole: ${pack.curriculum.chapters.length}.`),el('div',{class:'button-row'},link(['Continuă studiul',icon('arrow',16)],`#case/${next.id}`,'button'),link('Toate cazurile','#cases','button ghost'))),el('a',{href:`#case/${next.id}`,class:'hero-image'},imageThumb(record,next))));
  main.append(el('div',{class:'section-head'},el('h2',{},'Explorează pe capitole')));
  main.append(el('div',{class:'chapter-grid'},...pack.curriculum.chapters.map(chapter=>{
    const items=pack.cases.filter(item=>item.chapterId===chapter.id),seen=items.filter(item=>state.visited.includes(visitKey(record,item))).length;
    return el('a',{href:'#cases',class:'chapter-card',onclick:()=>{state.chapter=chapter.id;state.query='';state.page=0;}},el('div',{class:'chapter-image'},items[0]?imageThumb(record,items[0]):null),
      el('div',{class:'chapter-copy'},el('div',{class:'chapter-title'},el('h3',{},chapter.label)),el('p',{},`${caseCount(items.length)}`),bar(pct(seen,items.length)),el('div',{class:'chapter-progress-label'},`${seen} din ${items.length} citite`)));
  })));
  main.append(el('section',{class:'panel review-teaser'},el('div',{class:'round-icon'},icon('repeat',24)),el('div',{},el('h3',{},due?'Ai exerciții de recapitulat.':'Nimic de recapitulat acum.'),el('p',{},due?`${due} exerciții sunt pregătite pentru o nouă trecere.`:'Continuă cu material nou sau verifică progresul.'),link(['Începe o recapitulare',icon('arrow',14)],'#practice','text-link'))));
}

function renderCases(main){
  const record=active();if(!record){main.append(noPack());return;}
  if(record.conversionError){main.append(packRecovery(record));return;}
  const pack=record.pack;
  main.append(heading('Toate cazurile',pack.title));
  const results=el('div'),search=el('input',{type:'search',placeholder:'Caută în cazuri și explicații…',value:state.query,'aria-label':'Caută în cazuri'});
  let thumbnails=[];registerCleanup(()=>{for(const dispose of thumbnails)dispose();thumbnails=[];});
  let timer;search.addEventListener('input',()=>{clearTimeout(timer);timer=setTimeout(()=>{state.query=search.value;state.page=0;draw();},120);});registerCleanup(()=>clearTimeout(timer));
  const filters=el('div',{class:'filter-bar'},el('label',{class:'search-field'},icon('search',17),search));
  const chips=[];
  for(const chapter of [{id:'all',label:'Toate'},...pack.curriculum.chapters]){
    const chip=button(chapter.label,()=>{state.chapter=chapter.id;state.page=0;chips.forEach(([b,id])=>b.classList.toggle('active',id===state.chapter));draw();},`chip ${state.chapter===chapter.id?'active':''}`);chips.push([chip,chapter.id]);filters.append(chip);
  }
  const bookmarked=button([icon('bookmark',14),'Salvate'],()=>{state.onlyBookmarks=!state.onlyBookmarks;bookmarked.classList.toggle('active',state.onlyBookmarks);state.page=0;draw();},`chip ${state.onlyBookmarks?'active':''}`);filters.append(bookmarked);
  main.append(filters,results);
  function draw(){
    for(const dispose of thumbnails)dispose();thumbnails=[];
    const candidates=pack.cases.filter(item=>(state.chapter==='all' || item.chapterId===state.chapter) && (!state.onlyBookmarks || state.bookmarks.includes(visitKey(record,item))) && matches(`${item.title} ${item.referenceText} ${chapterLabel(pack,item.chapterId)}`,state.query));
    state.page=Math.min(state.page,Math.max(0,Math.ceil(candidates.length/12)-1));
    const start=state.page*12,items=candidates.slice(start,start+12);
    results.replaceChildren(items.length?el('div',{class:'case-grid'},...items.map(item=>link([el('div',{class:'case-photo'},imageThumb(record,item,'',dispose=>thumbnails.push(dispose)),badge(chapterLabel(pack,item.chapterId))),el('div',{class:'case-card-copy'},el('h3',{},item.title),el('p',{},pack.diagnoses.find(d=>d.id===item.diagnosisIds[0])?.label || 'Interpretare din notițe'),el('div',{class:'case-meta'},el('span',{},coverageLabel(item)),state.visited.includes(visitKey(record,item))?icon('check',14):el('span',{},'Deschide →')))],`#case/${item.id}`,'case-card'))):el('div',{class:'no-results'},'Niciun caz nu corespunde filtrelor.'));
    if(candidates.length>12)results.append(el('div',{class:'pagination'},button('Înapoi',()=>{state.page--;draw();},'button secondary',{disabled:state.page===0}),el('span',{},`${start+1}–${Math.min(start+12,candidates.length)} din ${candidates.length}`),button('Înainte',()=>{state.page++;draw();},'button secondary',{disabled:start+12>=candidates.length})));
  }
  draw();
}

async function renderReader(main,id){
  const record=active();if(!record){main.append(noPack());return;}
  if(record.conversionError){main.append(packRecovery(record));return;}
  const pack=record.pack,item=pack.cases.find(row=>row.id===id);
  if(!item){main.append(el('div',{class:'empty-state'},el('h2',{},'Cazul nu este în acest pachet.'),link('Înapoi la cazuri','#cases','button')));return;}
  const key=visitKey(record,item);
  const comparisons=caseComparisonLayers(pack,item);
  if(!state.visited.includes(key)){state.visited.push(key);recordVisit(key).then(rows=>{if(rows)state.visited=rows;}).catch(error=>toast(friendlyError(error),true));}
  const saved=state.bookmarks.includes(key);
  const bookmark=button(icon('bookmark',17),act(async()=>{const rows=await toggleBookmark(key);state.bookmarks=rows;const exists=rows.includes(key);bookmark.classList.toggle('active',exists);bookmark.setAttribute('aria-pressed',String(exists));toast(exists?'Caz salvat.':'Caz eliminat din salvate.');}),`icon-button ${saved?'active':''}`,{'aria-label':'Salvează cazul','aria-pressed':String(saved)});
  const exercise = interpretationExercise(item);
  const assessment = exercise && matchingProgress(state.selfAssessments[progressKey(record.id, exercise.id, exercise.kind)], exercise);
  const lastAssessment = assessment?.scores?.length
    ? button('Ultima autoevaluare', () => openLastAssessment(item, assessment), 'button ghost')
    : null;
  main.classList.add('reader-page');
  const chapter=badge(chapterLabel(pack,item.chapterId),'green');
  const coverage=item.completeness!=='full'?badge(coverageLabel(item),'orange'):null;
  main.append(el('header',{class:'reader-header'},
    el('div',{class:'reader-top',role:'group',tabindex:'0','aria-label':'Bara cazului'},
      link([icon('back',14),'Toate cazurile'],'#cases','button ghost'),
      chapter,
      el('h1',{tabindex:'-1','data-page-heading':''},item.title),
      bookmark,
      button([icon('exam',15),'Exersează cazul'],act(()=>openCasePractice(record,item)),'button secondary'))));
  const notes=caseInterpretation(item,itemId=>viewer.selectItem(itemId),{pack,onOpenCase:target=>openCasePreview(record,target)});
  const notesPane=el('section',{class:'reader-notes',tabindex:'0','aria-label':'Observații'},
    coverage||lastAssessment?el('div',{class:'reader-meta'},coverage,lastAssessment):null,
    notes.node);
  const viewer=imageViewer(record,item,{comparisons,mode:state.viewerMode,onModeChange:setViewerMode,
    onSelect:itemId=>notes.select(itemId,true),loadAsset:assetLoader(record),
  });
  registerCleanup(()=>viewer.destroy());
  main.append(el('div',{class:'reader-grid'},
    el('div',{class:'reader-image'},viewer.node),notesPane));
  const index=pack.cases.indexOf(item);
  main.append(el('nav',{class:'reader-pager','aria-label':'Navigare între cazuri'},index>0?link([icon('back',15),'Cazul anterior'],`#case/${pack.cases[index-1].id}`,'button secondary'):null,index<pack.cases.length-1?link(['Cazul următor',icon('arrow',15)],`#case/${pack.cases[index+1].id}`,'button'):link('Toate cazurile','#cases','button')));
}

function openCasePreview(record,target){
  // Notes first, exactly like Study answers: the same reference the student saw.
  const diagnosis=referenceDiagnoses(record,target).join('; ') || 'Neprecizat în sursă';
  // All display data is prepared before the viewer exists, so a setup failure
  // cannot leave a live viewer without an owner.
  const sections=SECTION_ORDER.map(sectionId=>{
    const section=target.sections.find(row=>row.id===sectionId);
    return {id:sectionId,label:SECTION_LABELS[sectionId],items:section?.items.filter(item=>item.text.trim()) ?? []};
  });
  const viewer=imageViewer(record,target,{mode:state.viewerMode,loadAsset:assetLoader(record)});
  const body=el('div',{class:'case-preview'},
    el('div',{class:'case-preview-head'},viewer.node,badge(chapterLabel(record.pack,target.chapterId),'green')),
    el('p',{class:'case-preview-note'},'Previzualizare comparativă. Cazul principal rămâne deschis; închide fereastra pentru a reveni.'),
    el('div',{class:'diagnosis-line'},el('span',{},'Diagnostic pozitiv'),el('strong',{},diagnosis)),
    ...sections.map(section=>el('section',{class:'explanation-section'},el('h3',{},section.label),
      section.items.length?el('ul',{},...section.items.map(item=>el('li',{},item.text))):el('p',{class:'missing'},'Nu este precizat în notițele sursă.'))));
  let dialog;
  try{dialog=modal(target.title,body,[button('Înapoi la caz',()=>dialog.close(),'button secondary')],{stacked:true,className:'explanation-modal',onDispose:()=>viewer.destroy()});}
  catch(error){viewer.destroy();throw error;}
}

const METHOD_COPY = Object.freeze({
  catalogue: 'Scrii diagnosticul și îl verifici comparându-l cu răspunsul de referință.',
  interpretation: 'Interpretezi radiografia și îți dai o notă de la 0 la 10 pentru fiecare punct din explicație.',
});
const STUDY_METHODS = Object.keys(METHOD_COPY);
const SESSION_VERSION = 2;

function renderPractice(main, mode) {
  const record = active();
  if (!record) {
    main.append(noPack());
    return;
  }
  if (record.conversionError) { main.append(packRecovery(record)); return; }
  const session = state.session;
  if (session && session.packId === record.id && session.revision === record.pack.revision && session.mode === mode) {
    if (session.finished) renderResults(main, record, session);
    else renderQuestion(main, record, session);
    return;
  }

  const exam = mode === 'exam';
  const startLabel = exam ? 'Începe simularea' : 'Începe recapitularea';
  main.append(heading(exam ? 'Simulare' : 'Recapitulare', exam
    ? 'Exersează cazuri din capitolele alese. Verifici răspunsurile la final.'
    : 'Reia cazurile care merită revizuite. Verifici răspunsul după fiecare caz.'));
  if (session && !session.finished) {
    const target = session.mode === 'exam' ? 'exam' : 'practice';
    main.append(el('div', { class: 'resume-banner' },
      el('span', {}, 'Ai o sesiune începută. Răspunsurile sunt păstrate.'),
      button('Continuă sesiunea', act(async () => {
        await setMeta('activeId', session.packId);
        state.activeId = session.packId;
        if (location.hash === '#' + target) await render();
        else location.hash = target;
      }), 'button secondary'),
      button('Încheie', () => confirmFinishSession(), 'button ghost')));
  }

  const { pack } = record;
  const scopes = pack.curriculum.scopes;
  const scopeSelect = scopes.length > 1 ? el('select', { class: 'select', 'aria-label': 'Ce parte din materie' },
    ...scopes.map(scope => el('option', { value: scope.id }, scope.label))) : null;
  const chapterSelect = el('select', { class: 'select', 'aria-label': 'Capitole' });
  const count = el('input', { class: 'number-input', type: 'number', min: '1', max: '100', value: '5', inputmode: 'numeric' });
  const available = el('p', { class: 'field-help' });
  const methodBox = el('fieldset', { class: 'method-grid' });
  let method = 'catalogue';
  let pool = [];
  const start = button([startLabel, icon('arrow', 16)], act(async () => {
    const requested = Number(count.value);
    requireThat(Number.isInteger(requested) && requested >= 1 && requested <= Math.min(100, pool.length),
      'Alege un număr valid de cazuri.');
    const history = method === 'catalogue' ? state.progress : state.selfAssessments;
    start.disabled = true;
    try { await beginSession(record, chooseQuestions(pool, history, record.id, requested, mode), mode); }
    catch (error) { start.disabled = false; throw error; }
  }), 'button large');

  function scopeChapters() {
    return scopeSelect ? scopes.find(scope => scope.id === scopeSelect.value).chapterIds
      : pack.curriculum.chapters.map(chapter => chapter.id);
  }

  function drawChapters() {
    const allowed = scopeChapters();
    chapterSelect.replaceChildren(el('option', { value: 'all' }, 'Toate capitolele'),
      ...pack.curriculum.chapters.filter(chapter => allowed.includes(chapter.id))
        .map(chapter => el('option', { value: chapter.id }, chapter.label)));
    drawMethods();
  }

  function drawMethods() {
    const chapterIds = chapterSelect.value === 'all' ? scopeChapters() : [chapterSelect.value];
    const pools = availableExercises(pack, { chapterIds });
    if (!pools[method].length) method = STUDY_METHODS.find(id => pools[id].length) || 'catalogue';
    pool = pools[method];
    const max = Math.min(100, pool.length);
    count.max = String(max || 1);
    if (Number(count.value) > max) count.value = String(max || 1);
    available.textContent = max ? max + ' cazuri disponibile pentru selecția ta.' : 'Nu există exerciții pentru selecția curentă.';
    start.disabled = !max;
    methodBox.replaceChildren(el('legend', { class: 'field-label' }, 'Ce vrei să exersezi?'),
      ...STUDY_METHODS.map(id => {
        const enabled = pools[id].length > 0;
        return el('label', { class: 'method-card' + (method === id ? ' active' : '') + (enabled ? '' : ' disabled') },
          el('input', { type: 'radio', name: 'method', value: id, checked: method === id, disabled: !enabled,
            onchange: () => { method = id; drawMethods(); methodBox.querySelector('input:checked')?.focus(); } }),
          el('span', { class: 'method-copy' }, el('strong', {}, EXERCISE_LABELS[id]),
            el('span', {}, METHOD_COPY[id]), el('span', { class: 'method-count' }, pools[id].length + ' cazuri disponibile')));
      }));
  }

  scopeSelect?.addEventListener('change', drawChapters);
  chapterSelect.addEventListener('change', drawMethods);
  const form = el('form', { class: 'setup-form', onsubmit: event => { event.preventDefault(); start.click(); } },
    el('div', { class: 'form-group' }, methodBox),
    scopeSelect ? el('div', { class: 'form-group' }, el('label', { class: 'field-label' }, 'Ce parte din materie', scopeSelect)) : null,
    el('div', { class: 'form-group' }, el('label', { class: 'field-label' }, 'Capitole', chapterSelect)),
    el('div', { class: 'form-group' }, el('label', {}, el('span', { class: 'field-label' }, 'Număr de cazuri'), count), available), start);
  main.append(form);
  drawChapters();
}

async function beginSession(record, questions, mode) {
  requireThat(questions.length, 'Pachetul nu conține exerciții pentru această selecție.');
  const next = { version: SESSION_VERSION, packId: record.id, revision: record.pack.revision, mode,
    startedAt: Date.now(), index: 0, finished: false, answers: [], questions };
  await commitSession(next);
  const route = mode === 'exam' ? 'exam' : 'practice';
  if (location.hash !== '#' + route) location.hash = route;
  else await render();
}

async function openCasePractice(record, item) {
  const pools = availableExercises(record.pack, { chapterIds: [item.chapterId] });
  const options = STUDY_METHODS.map(id => pools[id].find(q => q.caseId === item.id)).filter(Boolean);
  if (!options.length) {
    toast('Acest caz nu are încă note de verificat.', true);
    return;
  }
  const start = async question => {
    const dialog = document.getElementById('modal');
    if (dialog.open) dialog.close();
    await beginSession(record, [question], 'review');
  };
  if (options.length === 1) {
    await start(options[0]);
    return;
  }
  modal('Cum vrei să exersezi cazul?', el('div', { class: 'method-picker' }, ...options.map(question =>
    button([el('strong', {}, exerciseLabel(question)), el('span', {}, METHOD_COPY[question.kind])],
      act(() => start(question)), 'method-pick'))),
  [button('Renunță', () => document.getElementById('modal').close(), 'button secondary')]);
}

// Only the collections this action really changed are sent, and the session
// write carries the revision this tab read, so another tab's newer answer cannot
// be overwritten. A `patch` function computes the record from the committed one
// inside the same transaction, so a grade derived from a stale progress copy
// cannot replace a newer result for the same key.
async function commitSession(nextSession, changed = null) {
  let updated;
  const patch=changed && (committed=>{updated={...committed,[changed.key]:changed.record(committed[changed.key])};return updated;});
  const revision = await writeSession(nextSession, { expectedRevision: state.sessionRevision,
    progress: changed?.collection === 'progress' ? patch : null,
    selfAssessments: changed?.collection === 'selfAssessments' ? patch : null });
  state.sessionRevision = revision;
  state.session = nextSession == null ? null : { ...nextSession, stamp: revision };
  if (changed) state[changed.collection]=updated;
}

const scoreFormatter = new Intl.NumberFormat('ro', { maximumFractionDigits: 1 });
const scoreLabel = score => scoreFormatter.format(score) + '/10';

function noteRatingPanel(source, answer, onChange) {
  const notes = selfAssessmentItems(source);
  const ratings = new Map((answer.scores || []).map(row => [row.id, row.score]));
  const groups = new Map();
  for (const note of notes) {
    if (!groups.has(note.sectionId)) groups.set(note.sectionId, []);
    groups.get(note.sectionId).push(note);
  }
  const root = el('div', { class: 'self-check' }, el('h3', {}, 'Autoevaluare'),
    el('p', { class: 'field-help' }, answer.scores
      ? 'Notele tale pentru fiecare punct din explicație.'
      : 'Compară interpretarea ta cu explicația. Alege o notă pentru fiecare punct, de la 0 (omis sau greșit) la 10 (complet și corect).'));
  for (const [sectionId, rows] of groups) {
    const group = el('section', { class: 'self-check-group' }, el('h4', {}, SECTION_LABELS[sectionId]));
    for (const note of rows) {
      const options = Array.from({ length: 11 }, (_, score) =>
        el('option', { value: String(score), selected: ratings.get(note.id) === score }, String(score)));
      const input = el('select', { class: 'select', disabled: !onChange },
        el('option', { value: '', disabled: true, selected: !ratings.has(note.id) }, '0–10'), ...options);
      input.addEventListener('change', () => {
        ratings.set(note.id, Number(input.value));
        onChange?.(notes.map(row => ({ id: row.id, score: ratings.get(row.id) })));
      });
      group.append(el('label', { class: 'self-check-row note-score-row' }, el('span', {}, note.text), input));
    }
    root.append(group);
  }
  return root;
}

function openLastAssessment(source, assessment) {
  const body = el('div', { class: 'explanation-body' },
    el('p', {}, scoreLabel(assessmentMean(assessment.scores)) + ' · ' + dateLabel(assessment.lastAt)),
    noteRatingPanel(source, assessment));
  const dialog = modal('Ultima autoevaluare', body,
    [button('Închide', () => dialog.close(), 'button secondary')]);
}

function referenceDiagnoses(record, source) {
  const notes = diagnosisNotes(source);
  return notes.length ? notes : canonicalDiagnosisLabels(record, source);
}

function diagnosisReference(record, source) {
  return el('div', { class: 'feedback' }, el('h3', {}, 'Diagnostic de referință'),
    ...[...new Set(referenceDiagnoses(record, source))].map(text => el('p', {}, text)));
}

function diagnosisNotes(source) {
  return selfAssessmentItems(source).filter(item => item.sectionId === 'diagnosis').map(item => item.text);
}

function learnerAnswerBlock(q, answer) {
  if (q.kind === 'catalogue') return el('p', {}, answer.text || '—');
  return el('div', {}, ...q.sections.filter(section => answer.textAnswers?.[section.id]).map(section =>
    el('div', { class: 'learner-section' }, el('strong', {}, section.label), el('p', {}, answer.textAnswers[section.id]))));
}

// The record is a function of whatever is committed when the write lands. The
// preview is what the UI shows immediately; both are derived from the same
// calculation, and the committed one wins for persistence.
function attemptRecord(record, q, answer, selfAssessed) {
  const key = progressKey(record.id, q.id, q.kind);
  const signature = questionSignature(q);
  const compute = previous => {
    const compatible = matchingProgress(previous, q);
    const updated = selfAssessed
      ? recordSelfAssessment(compatible, answer.scores)
      : scheduleReview(compatible, answer.correct);
    return { ...updated, signature, sectionId: q.sectionId, chapterId: q.chapterId, caseId: q.caseId };
  };
  return { collection: selfAssessed ? 'selfAssessments' : 'progress', key,
    record: compute };
}

async function saveVerification(record, index, verification, advance) {
  const session = state.session;
  const answer = session.answers[index];
  if (!answer || answer.skipped || typeof answer.correct === 'boolean' || answer.scores) return;
  const q = session.questions[index];
  const rating = q.kind === 'interpretation';
  const updated = { ...answer, ...verification };
  const next = advance ? advanceSession(session, updated) : sessionAnswer(session, updated, index);
  const changed = attemptRecord(record, q, updated, rating);
  await commitSession(next, changed);
}

function verificationControls(record, q, source, answer, onVerify, actionLabel) {
  const root = el('div');
  if (q.kind === 'catalogue') {
    root.append(diagnosisReference(record, source));
    if (onVerify) {
      root.append(el('p', { class: 'field-help' }, 'Compară diagnosticul tău cu referința.'),
        el('div', { class: 'question-actions' },
          button('De revăzut', act(() => onVerify({ correct: false })), 'button secondary'),
          button('Corect', act(() => onVerify({ correct: true })))));
    }
    return root;
  }
  let scores;
  const save = onVerify ? button(actionLabel, act(() => onVerify({ scores })), 'button', { disabled: true }) : null;
  root.append(noteRatingPanel(source, answer, onVerify ? rows => {
    scores = rows;
    save.disabled = !scores.length || !scores.every(row => validNoteScore(row.score));
  } : null));
  if (save) root.append(el('div', { class: 'question-actions' }, save));
  return root;
}

function renderQuestion(main, record, session) {
  const q = session.questions[session.index];
  const source = q && record.pack.cases.find(item => item.id === q.caseId);
  if (!source) { main.append(noPack()); return; }

  const stored = session.answers[session.index];
  const review = session.mode === 'review';
  const final = session.index + 1 === session.questions.length;
  const diagnosis = q.kind === 'catalogue';
  let busy = false;
  async function proceed(action) {
    if (busy) return;
    busy = true;
    try {
      await action();
      await render();
      document.querySelector('#main [data-page-heading]')?.focus({preventScroll:true});
    } finally { busy = false; }
  }

  main.append(el('div', { class: 'quiz-top' },
    button([icon('back', 14), 'Pauză'], () => { location.hash = 'library'; }, 'button ghost'),
    bar(pct(session.index, session.questions.length)),
    el('span', { class: 'quiz-counter' }, (session.index + 1) + ' / ' + session.questions.length + ' · ' + (review ? 'Recapitulare' : 'Simulare')),
    button('Încheie', () => { if (!busy) confirmFinishSession(); }, 'button ghost')));

  const revealed=review && Boolean(stored);
  const subject = revealed ? source : { ...source, title: 'Caz de verificat' };
  const viewer = imageViewer(record, subject, { allowAnnotations: revealed,
    comparisons: revealed ? caseComparisonLayers(record.pack, source) : [],
    mode: state.viewerMode, onModeChange: setViewerMode, loadAsset: assetLoader(record) });
  registerCleanup(() => viewer.destroy());
  const panel = el('section', { class: 'question-panel', 'aria-label': 'Exercițiu' },
    badge(exerciseLabel(q), 'green'), el('h2', {tabindex:'-1','data-page-heading':''}, q.prompt));

  if (stored) {
    if (diagnosis || Object.keys(stored.textAnswers || {}).length) {
      panel.append(el('div', { class: 'learner-answer' },
        el('span', {}, 'Răspunsul tău'), learnerAnswerBlock(q, stored)));
    }
    panel.append(verificationControls(record, q, source, stored,
      verification => proceed(() => saveVerification(record, session.index, verification, true)),
      final ? 'Salvează și vezi rezultatul' : 'Salvează și continuă'));
  } else {
    const fields = new Map();
    const submitLabel = review
      ? diagnosis ? 'Vezi diagnosticul' : 'Vezi notițele'
      : final ? 'Finalizează simularea' : 'Confirmă și continuă';
    const submit = button(submitLabel, act(() => proceed(async () => {
      const payload = { at: Date.now() };
      if (diagnosis) {
        payload.text = fields.get('diagnosis').value.trim();
        if (!payload.text) return;
      } else {
        payload.textAnswers = Object.fromEntries([...fields].map(([id, field]) => [id, field.value.trim()])
          .filter(([, text]) => text));
      }
      await commitSession(review ? sessionAnswer(session, payload) : advanceSession(session, payload));
    })), 'button', { disabled: diagnosis });

    function addField(id, label, help = null) {
      const input = el('textarea', { class: 'interpretation-input', rows: diagnosis ? '2' : '3', maxlength: '4000' });
      fields.set(id, input);
      if (diagnosis) input.addEventListener('input', () => { submit.disabled = !input.value.trim(); });
      panel.append(el('label', { class: 'interpretation-field' }, el('span', { class: 'field-label' }, label),
        help ? el('span', { class: 'field-help' }, help) : null, input));
    }

    if (diagnosis) addField('diagnosis', 'Diagnosticul tău');
    else {
      panel.append(el('p', { class: 'field-help' }, 'Poți scrie răspunsurile sau le poți formula în gând înainte să vezi notițele.'));
      for (const section of q.sections) addField(section.id, section.label, SECTION_PROMPTS[section.id]);
    }
    panel.append(el('div', { class: 'question-actions' },
      button('Sari peste', act(() => proceed(() => commitSession(advanceSession(session, { skipped: true, at: Date.now() })))), 'button ghost'),
      submit));
  }
  main.append(el('div', { class: 'quiz-grid' }, viewer.node, panel));
}

function confirmFinishSession() {
  const session = state.session;
  if (!session || session.finished) return;
  const answered = receivedAnswers(session).length;
  const dialog = modal('Închei sesiunea?', el('p', { class: 'modal-body' }, answered
    ? 'Ai răspuns la ' + answered + ' cazuri. Poți verifica răspunsurile rămase din pagina de rezultate.'
    : 'Nu ai răspuns la niciun caz. Sesiunea va fi închisă.'), [
    button('Continuă sesiunea', () => dialog.close(), 'button secondary'),
    button(answered ? 'Încheie și vezi rezultatele' : 'Închide sesiunea', act(async event => {
      const action = event.currentTarget;
      action.disabled = true;
      try {
        const next = answered ? finishSessionEarly(state.session) : null;
        if (next && state.activeId !== session.packId) {
          await setMeta('activeId', session.packId);
          state.activeId = session.packId;
        }
        await commitSession(next);
        dialog.close();
        const target = session.mode === 'exam' ? 'exam' : 'practice';
        if (location.hash === '#' + target) await render();
        else location.hash = target;
      } finally { action.disabled = false; }
    }), 'button danger'),
  ]);
}

function exerciseStatus(q, answer) {
  if (answer.skipped) return { label: 'Sărit', kind: 'neutral' };
  if (q.kind === 'interpretation') {
    const mean = assessmentMean(answer.scores);
    return { label: mean === null ? 'De autoevaluat' : scoreLabel(mean), kind: 'neutral' };
  }
  if (answer.correct === true) return { label: 'Corect', kind: 'green' };
  if (answer.correct === false) return { label: 'De revăzut', kind: 'orange' };
  return { label: 'De verificat', kind: 'neutral' };
}

function openExplanation(record, session, index) {
  const q = session.questions[index], answer = session.answers[index];
  const source = record.pack.cases.find(item => item.id === q.caseId);
  if (!source) return;

  const viewer = imageViewer(record, source, { comparisons: caseComparisonLayers(record.pack, source),
    mode: state.viewerMode, onModeChange: setViewerMode, loadAsset: assetLoader(record) });
  const notes = caseInterpretation(source, itemId => viewer.selectItem(itemId),
    { pack: record.pack, onOpenCase: target => openCasePreview(record, target) });
  const reviewed = typeof answer.correct === 'boolean' || Boolean(answer.scores);
  let saving = false;
  const verify = answer.skipped || reviewed ? null : async verification => {
    if (saving) return;
    saving = true;
    try {
      await saveVerification(record, index, verification, false);
      dialog.close();
      await render();
    } finally { saving = false; }
  };

  const body = el('div', { class: 'explanation-body' },
    el('div', { class: 'explanation-figure' }, viewer.node),
    answer.text || Object.values(answer.textAnswers || {}).some(Boolean)
      ? el('div', { class: 'learner-answer' }, el('span', {}, 'Răspunsul tău'), learnerAnswerBlock(q, answer))
      : null,
    answer.skipped && q.kind === 'interpretation' ? null
      : verificationControls(record, q, source, answer, verify, 'Salvează autoevaluarea'),
    el('details', { class: 'complete-explanation' }, el('summary', {}, 'Vezi explicația completă'), notes.node));
  const dialog = modal(source.title + ' · ' + exerciseLabel(q), body,
    [button('Înapoi la rezultate', () => dialog.close(), 'button secondary')],
    {className:'explanation-modal',onDispose:()=>viewer.destroy()});
}

function renderResults(main, record, session) {
  const rows = session.questions.map((q, index) => ({ q, answer: session.answers[index], index }))
    .filter(row => row.answer);
  const verified = rows.filter(row => typeof row.answer.correct === 'boolean');
  const scores = rows.flatMap(row => row.answer.scores || []);
  const pending = rows.filter(row => !row.answer.skipped && !row.answer.scores && typeof row.answer.correct !== 'boolean').length;
  const summary = el('div', { class: 'results-summary' });
  if (verified.length) summary.append(el('div', { class: 'summary-card' },
    el('strong', {}, verified.filter(row => row.answer.correct).length + ' din ' + verified.length),
    el('span', {}, 'diagnostice corecte')));
  if (scores.length) summary.append(el('div', { class: 'summary-card' },
    el('strong', {}, scoreLabel(assessmentMean(scores))), el('span', {}, 'media notelor')));
  if (pending) summary.append(el('div', { class: 'summary-card' }, el('strong', {}, pending), el('span', { class: 'summary-label' }, 'cazuri de verificat', infoTip(VERIFIED_INFO))));
  if (!verified.length && !scores.length && !pending) summary.append(el('div', { class: 'summary-card' },
    el('strong', {}, '0'), el('span', {}, 'cazuri verificate')));

  main.append(heading(session.finishedEarly ? 'Sesiune încheiată devreme' : 'Rezultate', pending
    ? 'Deschide fiecare caz pentru a compara răspunsul tău cu explicația.'
    : 'Poți revedea explicațiile oricând în această sesiune.'), summary);
  const list = el('div', { class: 'result-list' });
  for (const { q, answer, index } of rows) {
    const source = record.pack.cases.find(item => item.id === q.caseId);
    if (!source) continue;
    const status = exerciseStatus(q, answer);
    const open = () => openExplanation(record, session, index);
    const thumb = button(imageThumb(record, source, 'result-image'), open, 'result-thumb',
      { 'aria-label': 'Vezi explicația pentru ' + source.title });
    const text = answer.skipped ? 'Sărit' : q.kind === 'catalogue'
      ? 'Răspunsul tău: ' + answer.text
      : answer.scores ? 'Autoevaluare: ' + status.label : status.label;
    const detail = typeof answer.correct === 'boolean'
      ? el('p', { class: 'result-answer ' + (answer.correct ? 'right' : 'wrong') }, status.label)
      : null;
    const reference = answer.correct === false
      ? el('p', { class: 'result-answer right' }, 'Diagnostic de referință: ' + referenceDiagnoses(record, source).join(', '))
      : null;
    const action = answer.skipped || answer.scores || typeof answer.correct === 'boolean' ? 'Vezi explicația'
      : q.kind === 'interpretation' ? 'Autoevaluează' : 'Verifică diagnosticul';
    list.append(el('article', { class: 'result-tile ' + status.kind }, thumb, el('div', { class: 'result-copy' },
      el('h3', { class: 'result-heading' }, source.title + ' · ' + exerciseLabel(q)),
      el('div', { class: 'result-answers' }, el('p', { class: 'result-answer muted' }, text), detail, reference),
      button(action, open, 'button secondary'))));
  }
  main.append(list);
  const unanswered = session.questions.length - rows.length;
  if (unanswered) main.append(el('p', { class: 'field-help' }, unanswered + ' cazuri nu au fost parcurse.'));
  main.append(el('div', { class: 'button-row' },
    button('O sesiune nouă', act(async () => { await commitSession(null); await render(); })),
    link('Continuă studiul', '#library', 'button secondary')));
}

function progressData(record) {
  const pools = availableExercises(record.pack);
  const data = (questions, history) => questions.flatMap(q => {
    const progress = matchingProgress(history[progressKey(record.id, q.id, q.kind)], q);
    return progress ? [{ q, progress }] : [];
  });
  return { diagnoses: data(pools.catalogue, state.progress), assessed: data(pools.interpretation, state.selfAssessments) };
}

function progressTotals(diagnoses, assessed) {
  return {
    attempts: diagnoses.reduce((sum, row) => sum + row.progress.attempts, 0),
    correct: diagnoses.reduce((sum, row) => sum + row.progress.correct, 0),
    due: [...diagnoses, ...assessed].filter(row => row.progress.dueAt <= Date.now()).length,
  };
}

function renderProgress(main) {
  const record = active();
  if (!record) { main.append(noPack()); return; }
  if (record.conversionError) { main.append(packRecovery(record)); return; }
  const { pack } = record;
  const { diagnoses, assessed } = progressData(record);
  const { attempts, correct, due } = progressTotals(diagnoses, assessed);
  const seen = pack.cases.filter(item => state.visited.includes(visitKey(record, item))).length;
  const mean = assessmentMean(assessed.flatMap(row => row.progress.scores || []));
  main.append(heading('Progres', 'Ce ai citit, ce ai exersat și ce merită revizuit.'));
  main.append(el('div', { class: 'stats-row' }, stat('Cazuri citite', seen + ' / ' + pack.cases.length),
    stat('Cazuri autoevaluate', assessed.length),
    stat('Media ultimelor autoevaluări', mean === null ? '—' : scoreLabel(mean)),
    stat('Diagnostice corecte', attempts ? pct(correct, attempts) + '%' : '—'),
    stat(DUE_LABEL, due, DUE_INFO)));

  const chapterRows = pack.curriculum.chapters.map(chapter => {
    const all = pack.cases.filter(item => item.chapterId === chapter.id);
    const visited = all.filter(item => state.visited.includes(visitKey(record, item))).length;
    const chapterDiagnoses = diagnoses.filter(row => row.q.chapterId === chapter.id);
    const chapterAssessed = assessed.filter(row => row.q.chapterId === chapter.id);
    const totals = progressTotals(chapterDiagnoses, chapterAssessed);
    return el('tr', {}, el('td', {}, chapter.label), el('td', {}, visited + ' / ' + all.length),
      el('td', {}, totals.attempts ? pct(totals.correct, totals.attempts) + '%' : '—'),
      el('td', {}, chapterAssessed.length), el('td', {}, totals.due));
  });
  main.append(el('section', { class: 'panel' }, el('div', { class: 'section-head' }, el('h2', {}, 'Pe capitole')),
    el('div', { class: 'table-wrap' }, el('table', { class: 'table' },
      el('thead', {}, el('tr', {}, ...['Capitol', 'Cazuri citite', 'Diagnostice corecte', 'Autoevaluări']
        .map(label => el('th', { scope: 'col' }, label)),
      el('th', { scope: 'col' }, DUE_LABEL, infoTip(DUE_INFO)))),
      el('tbody', {}, ...chapterRows)))));

  const review = [...diagnoses, ...assessed].filter(row => !row.progress.lastCorrect)
    .sort((a, b) => b.progress.lastAt - a.progress.lastAt).slice(0, 6);
  if (review.length) {
    main.append(el('section', { class: 'panel' }, el('div', { class: 'section-head' }, el('h2', {}, 'De revizuit')),
      el('div', { class: 'result-list' }, ...review.map(({ q, progress }) => {
        const source = pack.cases.find(item => item.id === q.caseId);
        const mean = assessmentMean(progress.scores);
        const status = mean === null ? 'De revăzut' : scoreLabel(mean);
        return el('div', { class: 'result-row' }, el('div', { class: 'result-copy' },
          el('div', { class: 'section-head' }, el('h3', {}, source.title + ' · ' + exerciseLabel(q)), badge(status, 'orange')),
          el('p', {}, chapterLabel(pack, q.chapterId) + ' · ' + dateLabel(progress.lastAt)),
          link('Revezi cazul →', '#case/' + q.caseId, 'text-link')));
      }))));
  }
}


async function renderSettings(main,token){
  main.append(heading('Date & instalare','Copie de siguranță, instalare și materiale.'));
  const lastExport=await getMeta('lastExportAt',0);
  const [currentBuild,latest,packManifest]=await Promise.all([activeBuildId(),latestRelease(),refreshDefaultPack().catch(()=>state.defaultPack)]);
  if(token!==renderToken)return;
  const installedPack=state.packs.find(row=>isCoursePack(row));
  const buildLabel=currentBuild?.state==='known'?currentBuild.buildId
    :currentBuild?.state==='uncontrolled'?'Neactivat încă (reîncarcă pagina)'
    :'Se inițializează';
  const backup=el('section',{class:'settings-card'},el('h2',{},icon('download',19),'Copie de siguranță'),el('p',{},'Salvează progresul într-un fișier. Pentru imagini și explicații, folosește copia completă.'),
    el('div',{class:'detail-row'},el('span',{},'Ultima copie'),el('strong',{},dateLabel(lastExport))),
    el('div',{class:'detail-row'},el('span',{},'Build activ'),el('strong',{},buildLabel)),
    el('div',{class:'detail-row'},el('span',{},'Ultimul build publicat'),el('strong',{},latest?.buildId||'Nu poate fi verificat')),
    el('div',{class:'detail-row'},el('span',{},'Pachet de curs instalat'),el('strong',{},installedPack?`versiunea ${installedPack.pack.revision}`:'Neinstalat')),
    el('div',{class:'detail-row'},el('span',{},'Ultimul pachet publicat'),el('strong',{},packManifest?`versiunea ${packManifest.revision}`:'Nu poate fi verificat')),
    el('div',{class:'button-row'},button([icon('download',15),'Salvează progresul'],act(exportProgress)),button('Salvează tot, cu imagini',act(exportFull),'button secondary',{disabled:!state.packs.length})),
    el('div',{class:'button-row'},button([icon('upload',15),'Restaurează dintr-o copie'],()=>pickBackupOrPack('backup-input'),'button ghost')),
    el('p',{class:'field-help'},'Fișierul de progres nu include imaginile. Copia completă le include.'));
  const install=el('section',{class:'settings-card'},el('h2',{},icon('plus',19),'Instalează RadioEasy'),el('p',{},'Deschide linkul direct în browser, apoi adaugă aplicația. Importă materialele din aplicația instalată pentru a păstra studiul în același loc.'),
    button([icon('refresh',15),el('span',{'aria-live':'polite'},updateCheckLabel())],act(()=>checkForUpdates()),'button secondary update-check',{disabled:state.updateChecking}),
    button('Reîncarcă forțat',act(async()=>{
      if(state.session && !state.session.finished){toast('Încheie sesiunea înainte de repararea actualizării.',true);return;}
      if(!navigator.onLine){toast('Conectează-te la internet înainte de reparare.',true);return;}
      await forceRefresh();
    }),'button ghost',{title:'Resetează workerul și reîncarcă din rețea; materialele și progresul rămân salvate'}),
    el('p',{class:'field-help'},'Verifică aplicația și pachetul de curs. Actualizările păstrează materialele și progresul compatibil.'),
    state.prompt?button('Instalează aplicația',act(async()=>{await state.prompt.prompt();state.prompt=null;await render();})):null,
    el('ol',{class:'install-steps'},el('li',{},'iPhone / iPad: Safari → Partajează → Adaugă pe ecranul principal.'),el('li',{},'Android: Chrome → meniu → Instalează / Adaugă pe ecranul principal.'),el('li',{},'Windows: Chrome sau Edge → pictograma de instalare din bara de adrese.'),el('li',{},'macOS: Safari → Fișier → Adaugă în Dock; sau instalare din Chrome/Edge.')),
    el('details',{class:'help-details'},el('summary',{},'Ai deschis linkul din Discord sau altă aplicație?'),el('p',{},'Deschide meniul linkului și alege Safari sau Chrome. Dacă opțiunea lipsește, copiază linkul și lipește-l în browser.')));
  const privacy=el('section',{class:'settings-card'},el('h2',{},icon('shield',19),'Datele rămân pe dispozitiv'),el('p',{},'Fără cont, reclame sau trimiterea materialelor către un server. Materialele, răspunsurile și progresul sunt salvate local.'));
  const reset=el('section',{class:'settings-card'},el('h2',{},icon('refresh',19),'Resetează progresul'),el('p',{},'Șterge răspunsurile, autoevaluările și istoricul cazurilor parcurse. Materialele instalate și cazurile salvate rămân pe dispozitiv.'),
    el('div',{class:'button-row'},button('Resetează progresul',()=>confirmResetLearning(),'button danger')));
  const packs=el('section',{class:'settings-card full'},el('h2',{},icon('book',19),'Materiale pe acest dispozitiv'));
  if(!state.packs.length)packs.append(el('p',{},'Niciun material importat încă.'));
  for(const record of state.packs)packs.append(el('div',{class:'detail-row'},el('div',{},el('strong',{},record.pack.title),
    el('div',{class:'button-row pack-origin'},badge(originLabel(record),isCoursePack(record)?'green':''),el('span',{class:'field-help'},`versiunea ${record.pack.revision} · ${caseCount(record.pack.cases.length)}`)),
    record.id===state.activeId?el('p',{class:'field-help'},'Pachet activ'):null,
    record.conversionError?el('p',{class:'field-help'},'Necesită recuperare: notițele vechi depășesc o secțiune. Salvează o copie completă, apoi reimportă pachetul.'):null),
    el('div',{class:'button-row'},record.id!==state.activeId?button('Folosește',act(async()=>{state.activeId=record.id;await setMeta('activeId',record.id);state.page=0;state.chapter='all';state.query='';await render();}),'button ghost'):null,
      record.conversionError?button('Recuperează',act(()=>exportFull()),'button secondary'):button('Salvează pachetul',act(()=>exportPack(record)),'button secondary'),button('Elimină',()=>confirmRemove(record),'button danger'))));
  main.append(el('div',{class:'settings-grid'},backup,install,privacy,reset,packs));
}

function jobDialog(title,message){
  const controller=new AbortController(),text=el('p',{},message),progress=el('progress',{max:'1',value:0});
  let finished=false,locked=false;
  const cancel=button('Anulează',()=>{controller.abort();dialog.close();},'button secondary');
  const dialog=modal(title,el('div',{class:'import-progress'},text,progress),[cancel],{stacked:true});
  const onClose=()=>{if(!finished && !locked)controller.abort();};
  const onCancel=event=>{if(locked)event.preventDefault();else controller.abort();};
  dialog.addEventListener('close',onClose);dialog.addEventListener('cancel',onCancel);
  dialog.querySelector('.modal-head button').addEventListener('click',()=>{if(!locked)controller.abort();},{once:true});
  return {signal:controller.signal,cancel(){if(!locked)controller.abort();},update(value,message){if(controller.signal.aborted)throw new DOMException('Operație anulată.','AbortError');progress.value=value;if(message)text.textContent=message;},
    lock(){controller.signal.throwIfAborted();locked=true;cancel.disabled=true;dialog.querySelector('.modal-head button').disabled=true;},
    finish(){if(finished)return;finished=true;dialog.removeEventListener('close',onClose);dialog.removeEventListener('cancel',onCancel);dialog.close();}};
}

function download(blob,name){
  const url=URL.createObjectURL(blob),a=el('a',{href:url,download:name});document.body.append(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),30_000);
}
async function recordExport(){await setMeta('lastExportAt',Date.now());toast('Copia a fost descărcată. Păstreaz-o într-un loc sigur.');if(state.route==='settings')await render();}
async function exportProgress(){
  const job=beginPackJob('Se exportă progresul','Se citesc rezultatele și cazurile salvate.');
  if(!job)return;
  try{
    const snapshot=await learningSnapshot(state.packs);
    job.lock();
    download(new Blob([JSON.stringify(snapshot,null,2)],{type:'application/json'}),`radioeasy-progres-${new Date().toISOString().slice(0,10)}.json`);
    await recordExport();
  }catch(error){if(error.name!=='AbortError')throw error;}finally{endPackJob(job);}
}

async function listStudyPacks() {
  const records = await listPacks();
  return records.map(record => {
    // A pack written by an older release may validate but not convert: its
    // converted notes can exceed the current section capacity. That pack must
    // stay visible and recoverable, and it must never keep a healthy pack from
    // opening.
    try {
      return { ...record, originalPack: record.pack, pack: packWithoutAnswerBanks(record.pack), conversionError: null };
    } catch (error) {
      return { ...record, originalPack: record.pack, pack: record.pack, conversionError: error.message };
    }
  });
}

// Fails before storage is touched when a candidate cannot be represented. The
// caller receives the same error the reader would have hit, naming the case and
// section, instead of a half-installed library. Storage keeps the original
// validated pack; conversion happens on read, so a backup can always recover it.
function preflightConversion(prepared) {
  validatePack(packWithoutAnswerBanks(prepared.pack));
}

async function filesForPack(record, { prefix = '', preserveLegacy = false, files: assets = null } = {}) {
  const pack = preserveLegacy ? record.originalPack : record.pack;
  const files=[{name:prefix+'pack.json',data:JSON.stringify(pack)}];
  if(preserveLegacy && record.bank)files.push({name:prefix+'questions.json',data:JSON.stringify(record.bank)});
  for(const asset of assets ?? await packAssets(record))files.push({name:prefix+asset.path,data:asset.blob});return files;
}

async function exportPack(record){
  const job=beginPackJob('Se pregătește pachetul','Imaginile și explicațiile sunt împachetate pe acest dispozitiv.');if(!job)return;
  try{const files=await filesForPack(record),result=await archiveJob('write',{files},p=>job.update(p),job.signal);job.lock();download(result.blob,`${record.id}-${record.pack.revision}.study.zip`);toast('Exportul pachetului a fost pornit.');}
  catch(error){if(error.name!=='AbortError')throw error;}finally{endPackJob(job);}
}

async function exportFull(){
  const job=beginPackJob('Se pregătește copia completă','Materialele și progresul sunt citite local.');if(!job)return;
  try{
    // One readonly snapshot: pack records, their images and the progress that
    // refers to them are captured together, so the archive cannot mix versions.
    job.update(.05,'Se citesc materialele și progresul…');
    const snapshot=await coherentBackup(),files=[];snapshot.packFolders=[];
    for(const [i,row] of snapshot.packs.entries()){
      // A full backup is a recovery artifact: it serializes the original stored
      // pack, the optional bank and the original image bytes verbatim, with no
      // conversion. An owner can always get their material back, even when the
      // current reader cannot display it.
      const folder=`packs/${String(i).padStart(3,'0')}/`,record={...row.record,originalPack:row.record.pack,pack:row.record.pack};
      snapshot.packFolders.push({folder,id:record.id,packId:record.originalPack.id,revision:record.originalPack.revision});
      files.push(...await filesForPack(record,{prefix:folder,preserveLegacy:true,files:row.files}));
      job.update(.05+(i+1)/snapshot.packs.length*.2);
    }
    const progress=snapshot.learning.progress,selfAssessments=snapshot.learning.selfAssessments;
    const backup={format:'radiology-learning-backup',version:learningVersion(progress,selfAssessments),createdAt:Date.now(),
      packs:snapshot.packs.map(row=>({id:row.record.id,revision:row.record.pack.revision})),
      progress,selfAssessments,bookmarks:snapshot.learning.bookmarks,visited:snapshot.learning.visited,packFolders:snapshot.packFolders};
    files.unshift({name:'backup.json',data:JSON.stringify(backup)});
    const result=await archiveJob('write',{files},p=>job.update(.25+p*.75,'Se scrie arhiva de backup…'),job.signal);
    job.lock();download(result.blob,`radioeasy-backup-complet-${new Date().toISOString().slice(0,10)}.zip`);await recordExport();
  }catch(error){if(error.name!=='AbortError')throw error;}finally{endPackJob(job);}
}

// One lock owns the whole material operation: selection, validation, the
// replacement decision, the commit and every exit. Callers never take it twice.
let packJob=null;
function beginPackJob(label,message){
  if(packJob)return null;
  const job=jobDialog(label,message);
  packJob=job;
  job.signal.addEventListener('abort',()=>endPackJob(job),{once:true});
  return job;
}
function endPackJob(job){if(packJob!==job)return;packJob=null;job.finish();}

// Resolves to `true` only for an explicit confirmation. The button disables on
// the first click, so a double click cannot commit twice. Stacked above the job
// dialog, which keeps its progress visible underneath.
function confirmReplace(prepared,existing,job){
  return new Promise(resolve=>{
    let settled=false;
    const confirm=button('Înlocuiește',()=>{confirm.disabled=true;settled=true;dialog.close();resolve(true);});
    const dialog=modal('Înlocuiește pachetul?',el('p',{class:'modal-body'},`${prepared.pack.title}, versiunea ${prepared.pack.revision}, conține ${caseCount(prepared.pack.cases.length)}. Va înlocui versiunea ${existing.pack.revision}. Progresul compatibil și cazurile salvate rămân păstrate.`),[
      button('Renunță',()=>job.cancel(),'button secondary'),confirm,
    ],{stacked:true});
    const cancelled=()=>{dialog.close();resolve(false);};
    dialog.addEventListener('cancel',()=>job.cancel(),{once:true});
    dialog.querySelector('.modal-head button').addEventListener('click',()=>job.cancel(),{once:true});
    job.signal.addEventListener('abort',cancelled,{once:true});
    dialog.addEventListener('close',()=>{job.signal.removeEventListener('abort',cancelled);if(!settled)resolve(false);},{once:true});
  });
}

async function importPackFile(file,owner){
  const job=owner || beginPackJob('Se importă pachetul','Se verifică arhiva și imaginile…');if(!job)return;
  try{
    requireThat(file.size<=LIMITS.archive,'Pachetul depășește limita de 32 MiB. Împarte colecția în pachete mai mici.');
    const result=await archiveJob('read',{file},p=>job.update(p*.45),job.signal);
    const prepared=await validateFiles(result.files,p=>job.update(.45+p*.5,'Se verifică integritatea imaginilor…'));
    // Conversion is a separate outcome from validation, and it runs before any
    // confirmation or write: a legacy pack the reader cannot represent must
    // never replace a working installation.
    job.update(.94,'Se pregătesc notițele pentru citire…');
    preflightConversion(prepared);
    job.update(.95,'Se salvează pachetul pe dispozitiv…');
    const existing=state.packs.find(row=>row.id===prepared.pack.id);
    let expectedToken=null;
    if(existing){
      expectedToken=existing.token;
      if(state.session?.packId===existing.id && !state.session.finished){
        throw new Error('Încheie sesiunea acestui pachet înainte de a-l înlocui. Răspunsurile tale sunt păstrate.');
      }
      job.update(.95,'Aștept confirmarea înlocuirii…');
      if(!await confirmReplace(prepared,existing,job))return;
    }
    job.lock();
    await commitPack(prepared,expectedToken);
  }catch(error){if(error.name!=='AbortError')throw error;}finally{endPackJob(job);}
}

async function commitPack(prepared,expectedToken=null){
  // installPacks stores the validated original; the reader converts it. Only
  // the conversion outcome decides whether Study can show it, so the same
  // preflight guards the commit itself, after the user's decision.
  preflightConversion(prepared);
  await installPacks([prepared],null,null,{expectedToken,select:prepared.pack.id});
  state.packs=await listStudyPacks();
  state.activeId=prepared.pack.id;
  await syncSession();
  state.chapter='all';state.page=0;state.query='';location.hash='library';await render();toast(`Pachet disponibil pe dispozitiv: ${caseCount(prepared.pack.cases.length)}.`);
}

async function restoreBackup(file,owner){
  const job=owner || beginPackJob('Se restaurează copia','Se verifică fișierul de backup.');if(!job)return;
  try{
    if(file.name.toLowerCase().endsWith('.json')){
      await restoreLearningFile(file,()=>job.lock());
      await reloadLearning();await render();toast('Progresul și cazurile salvate au fost restaurate.');return;
    }
    requireThat(file.size<=LIMITS.archive,'Backupul depășește limita de 32 MiB.');
    const result=await archiveJob('read',{file},p=>job.update(p*.4),job.signal),files=new Map(result.files.map(f=>[f.name,f.data]));
    requireThat(files.has('backup.json'),'Acesta este un pachet de studiu. Folosește „Importă pachet” din Bibliotecă.');
    let raw;
    try{raw=parseJSON(new TextDecoder('utf-8',{fatal:true}).decode(files.get('backup.json')));}
    catch{throw new Error('backup.json nu este un fișier text UTF-8 valid.');}
    const incoming=validateLearning(raw),entries=studyBackupPacks(raw,files);
    // Validate and preflight every embedded instalment before storage is touched,
    // so one unconvertible entry leaves the prior packs, assets, learning,
    // selection and session exactly as they were.
    for(const [i,entry] of entries.entries()){
      entry.prepared=await validateFiles(entry.files,p=>job.update(.4+(i+p)/Math.max(1,entries.length)*.5));
      requireThat(entry.prepared.pack.id===entry.packId && entry.prepared.pack.revision===entry.revision,
        'Identificare de pachet contradictorie în backup.');
      // The transaction determines which personal entries will actually install.
    }
    job.update(.95,'Se salvează toate datele…');job.lock();
    const outcome=await restoreStudyBackup(entries,incoming,preflightConversion);
    state.packs=await listStudyPacks();
    if(outcome)state.activeId=outcome.activeId;
    await syncSession();
    await reloadLearning();
    await render();toast('Materialele și progresul au fost restaurate.');
  }catch(error){if(error.name!=='AbortError')throw error;}finally{endPackJob(job);}
}

function confirmRemove(record){
  modal('Elimini materialul de pe acest dispozitiv?',el('p',{class:'modal-body'},`Imaginile și explicațiile din „${record.pack.title}” vor fi eliminate. Progresul și cazurile salvate rămân păstrate pentru o eventuală reimportare. Exportă pachetul sau o copie completă înainte, dacă nu ai altă copie.`),[
    button('Renunță',()=>document.getElementById('modal').close(),'button secondary'),button('Elimină materialul',act(async event=>{
      const action=event.currentTarget;action.disabled=true;
      try{
        await removePack(record,record.token);
        state.packs=await listStudyPacks();
        state.activeId=await getMeta('activeId');
        // removePack raises the revision itself when it clears the session, so
        // read both halves back rather than assuming the in-memory copy is gone.
        if(state.session?.packId===record.id){
          const stored=await readSession();state.session=stored.session;state.sessionRevision=stored.revision;
        }
        document.getElementById('modal').close();await render();toast('Material eliminat. Progresul a fost păstrat.');
      }finally{action.disabled=false;}
    }),'button danger'),
  ]);
}

function confirmResetLearning(){
  modal('Resetezi progresul?',el('div',{class:'modal-body'},el('p',{},'Se șterg răspunsurile, autoevaluările, istoricul cazurilor citite sau exersate și sesiunea în curs.'),
    el('p',{},'Materialele instalate și cazurile salvate rămân pe dispozitiv. Progresul poate fi recuperat doar dintr-o copie de siguranță.')),[
    button('Renunță',()=>document.getElementById('modal').close(),'button secondary'),
    button('Resetează progresul',act(async()=>{
      // The reset raises the session revision, so an answer still in flight from
      // another tab is rejected instead of recreating the cleared session.
      state.sessionRevision=await clearLearning();
      state.progress={};state.selfAssessments={};state.visited=[];state.session=null;
      document.getElementById('modal').close();toast('Progresul a fost resetat.');
      await render();
    }),'button danger'),
  ]);
}

async function loadStarter(){
  requireThat(state.starter && safePath(state.starter.path) && state.starter.path.startsWith('packs/'),'Pachetul de curs nu este configurat.');
  const job=beginPackJob('Se descarcă pachetul','Se citesc materialele de curs.');if(!job)return;
  try{
    const response=await fetch(new URL(state.starter.path,document.baseURI),{signal:job.signal});
    requireThat(response.ok,'Pachetul de curs nu poate fi descărcat. Importă fișierul ZIP original.');
    await importPackFile(new File([await response.blob()],'radiografii-explicate.study.zip'),job);
  }catch(error){if(error.name!=='AbortError')throw error;}finally{endPackJob(job);}
}

async function refreshDefaultPack(){
  const request=++defaultPackRequest;
  const manifest=await fetchDefaultPackManifest(defaultPackBaseUrl(location.href));
  if(request===defaultPackRequest)state.defaultPack=manifest;
  return state.defaultPack;
}

function courseSessionOpen(id){
  return state.session?.packId===id && !state.session.finished;
}

async function offerDefaultPack(manifest,owner){
  const previous=courseRecord(manifest);
  const action=defaultPackAction(manifest,previous);
  if(!action)return;
  if(courseSessionOpen(coursePackId(manifest.id))){
    toast('Încheie sesiunea pachetului de curs înainte de actualizare.');return;
  }
  await loadDefaultPack(manifest,previous,owner);
}

async function loadDefaultPack(manifest,previous,owner){
  const job=owner || beginPackJob(previous?'Se actualizează pachetul de curs':'Se descarcă pachetul de curs',`${manifest.title} · ${bytesLabel(manifest.bytes)}`);
  if(!job)return;
  const base=defaultPackBaseUrl(location.href);
  try{
    const file=await downloadDefaultPack(base,manifest,job.signal,p=>job.update(p*.55));
    const result=await archiveJob('read',{file},p=>job.update(.55+p*.2,'Se verifică arhiva.'),job.signal);
    const prepared=await validateFiles(result.files,p=>job.update(.75+p*.2,'Se verifică integritatea imaginilor.'));
    validateDefaultPackContents(prepared.pack,manifest);
    // An official update is an install like any other: keep the previous
    // installation when the new revision cannot be represented.
    preflightConversion(prepared);
    job.update(.95,'Se salvează pachetul pe dispozitiv.');
    job.lock();
    // A first install selects the course pack; a later update leaves an active
    // personal pack selected and only repairs a genuinely invalid selection.
    await installPacks([prepared],null,{expectedToken:previous?.token ?? null,sha256:manifest.sha256},
      {select:previous?null:coursePackId(manifest.id)});
    state.packs=await listStudyPacks();
    state.activeId=(await getMeta('activeId')) ?? state.packs[0]?.id ?? null;
    await syncSession();
    if(!previous){state.page=0;state.chapter='all';state.query='';if(state.route!=='library')location.hash='library';}
    await render();
    toast(previous?`${manifest.title} a fost actualizat la versiunea ${manifest.revision}.`:
      `Pachet disponibil pe dispozitiv: ${caseCount(manifest.cases)}.`);
  }catch(error){if(error.name!=='AbortError')throw error;}
  finally{if(!owner)endPackJob(job);}
}

async function syncSession(){
  const stored=await readSession();
  state.session=stored.session;
  state.sessionRevision=stored.revision;
}

async function reloadLearning(){
  [state.progress,state.selfAssessments,state.bookmarks,state.visited]=await Promise.all([getMeta('progress',{}),getMeta('selfAssessments',{}),getMeta('bookmarks',[]),getMeta('visited',[])]);
}

function updateCheckLabel(){
  return state.updateChecking?'Verific actualizările…':'Verifică actualizări';
}

function refreshUpdateControls(){
  for(const node of document.querySelectorAll('.update-check')){
    node.disabled=state.updateChecking;
    const label=node.querySelector('span');
    if(label)label.textContent=updateCheckLabel();
  }
  for(const node of document.querySelectorAll('.default-pack-action'))node.disabled=state.updateChecking;
}

// The controlling worker answers with the build it was stamped for. This is the
// only reliable identity: a cache-prefix search cannot identify the controller.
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
  // A worker from before this protocol has no message handler. These caches are
  // cache-first, so the in-scope release.json served to the page is the
  // controller's own copy and is the best available identity.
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

function waitForInstalledWorker(registration,timeout=15000){
  return new Promise(resolve=>{
    if(!registration)return resolve('failed');
    const deadline=Date.now()+timeout;
    let watched=null,finished=false;
    const finish=status=>{if(finished)return;finished=true;clearInterval(timer);resolve(status);};
    const check=()=>{
      if(registration.waiting)return finish('waiting');
      const installing=registration.installing;
      if(installing && installing!==watched){
        watched=installing;
        installing.addEventListener('statechange',()=>{
          if(installing.state==='redundant')finish('failed');
          else if(registration.waiting)finish('waiting');
        });
      }
      if(watched?.state==='redundant')return finish('failed');
      if(Date.now()>deadline)return finish('timeout');
    };
    const timer=setInterval(check,200);check();
  });
}

function reloadForUpdate(){
  if(swReloading)return;
  swReloading=true;location.reload();
}

async function forceRefresh(){
  if(state.session && !state.session.finished)return;
  reloadForUpdate();
}

let activationRequest=null;
function activateUpdate(){
  if(!activationRequest)activationRequest=activateWaitingWorker().finally(()=>{activationRequest=null;});
  return activationRequest;
}
async function activateWaitingWorker(){
  if(state.session && !state.session.finished){toast('Încheie sesiunea înainte de actualizare. Răspunsurile tale sunt salvate.');return false;}
  let waiting=state.registration?.waiting;
  if(!waiting){
    const status=await waitForInstalledWorker(state.registration,4000);
    if(status==='waiting')waiting=state.registration.waiting;
  }
  if(!waiting)return false;
  const activated=new Promise(resolve=>{
    const changed=()=>{clearTimeout(timer);resolve(true);};
    const timer=setTimeout(()=>{navigator.serviceWorker.removeEventListener('controllerchange',changed);resolve(false);},5000);
    navigator.serviceWorker.addEventListener('controllerchange',changed,{once:true});
  });
  waiting.postMessage({type:'ACTIVATE_UPDATE'});
  if(await activated){if(state.session && !state.session.finished)return false;reloadForUpdate();return true;}
  toast('Actualizarea nu s-a activat. Verifică din nou actualizările.',true);
  return false;
}

async function checkAppUpdate(){
  let registration=state.registration;
  if(!registration)return 'unavailable';
  if(!navigator.serviceWorker.controller)return 'uncontrolled';
  const [latest,current]=await Promise.all([latestRelease(),activeBuildId()]);
  const stable=new URL('./sw.js',document.baseURI).href;
  if(registration.active?.scriptURL!==stable)state.registration=registration=await navigator.serviceWorker.register('./sw.js',{scope:'./',updateViaCache:'none'});
  if(registration.waiting)return 'waiting';
  try{await registration.update();}catch{if(!latest)return 'offline';throw new Error('Actualizarea aplicației a eșuat.');}
  if(registration.waiting || (registration.installing && await waitForInstalledWorker(registration)==='waiting'))return 'waiting';
  if(!latest?.buildId)return 'offline';
  // Identity we could not establish is not evidence of being up to date.
  if(current.state!=='known' || latest.buildId===current.buildId)return current.state==='known'?'current':'unknown';
  return 'reload';
}

async function checkForUpdates(){
  if(state.updateChecking)return;
  const job=beginPackJob('Verifică actualizări','Se verifică aplicația și pachetul de curs.');if(!job)return;
  state.updateChecking=true;refreshUpdateControls();
  try{
    const [app,pack]=await Promise.allSettled([checkAppUpdate(),refreshDefaultPack()]);
    job.signal.throwIfAborted();
    const manifest=pack.status==='fulfilled'?pack.value:null,record=courseRecord(manifest),action=defaultPackAction(manifest,record);
    let packError=pack.status==='rejected'?pack.reason:null;
    if(action==='install' || action==='update'){
      try{await offerDefaultPack(manifest,job);}catch(error){packError=error;}
    }
    job.signal.throwIfAborted();
    if(app.status==='fulfilled' && (app.value==='waiting' || app.value==='reload')){
      if(state.session && !state.session.finished){toast('Poți actualiza aplicația după ce închei sesiunea.');await render();}
      else if(app.value==='waiting'){toast('Se actualizează aplicația.');await activateUpdate();}
      else if(navigator.onLine)await forceRefresh();
      else toast('Reconectează-te la internet și încearcă din nou.',true);
      return;
    }
    if(state.route==='library' || state.route==='settings')await render();
    if(packError){toast(friendlyError(packError),true);return;}
    if(app.status==='rejected'){toast('Nu am putut verifica aplicația. Verifică conexiunea și încearcă din nou.',true);return;}
    if(action==='install' || action==='update')return;
    const status=app.status==='fulfilled'?app.value:null;
    if(status==='unavailable')toast('Verificarea aplicației nu este disponibilă în acest browser.',true);
    else if(status==='unknown')toast('Nu am putut identifica versiunea instalată. Reîncarcă pagina și încearcă din nou.',true);
    else if(status==='offline')toast('Reconectează-te la internet și încearcă din nou.',true);
    else if(status==='uncontrolled')toast('Aplicația nu rulează încă din memoria offline. Reîncarcă pagina o dată, apoi verifică din nou.',true);
    else toast('Ai deja cele mai recente versiuni.');
  }catch(error){if(error.name!=='AbortError')throw error;}finally{endPackJob(job);state.updateChecking=false;refreshUpdateControls();}
}

function setupOffline(){
  if(!('serviceWorker' in navigator) || !isSecureContext)return;
  let hadController=Boolean(navigator.serviceWorker.controller);
  navigator.serviceWorker.addEventListener('controllerchange',()=>{if(hadController && !activationRequest && (!state.session || state.session.finished))reloadForUpdate();hadController=true;});
  navigator.serviceWorker.register('./sw.js',{scope:'./',updateViaCache:'none'}).then(registration=>{
    state.registration=registration;
    registration.addEventListener('updatefound',()=>{const incoming=registration.installing;incoming?.addEventListener('statechange',()=>{if(incoming.state==='installed' && navigator.serviceWorker.controller){if(!state.session || state.session.finished)render().catch(()=>{});}});});
    navigator.serviceWorker.ready.then(()=>{
      registration.update().catch(()=>{});
    });
  }).catch(()=>{});
}

async function boot(){
  await openDatabase();
  [state.packs,state.activeId,state.viewerMode]=await Promise.all([listStudyPacks(),getMeta('activeId'),getMeta('viewerMode','fit')]);
  // The session payload and its durable revision are read together, so a later
  // write compares the revision this page actually saw.
  const stored=await readSession();
  state.session=stored.session;state.sessionRevision=stored.revision;
  await reloadLearning();
  state.viewerMode=state.viewerMode==='fill'?'fill':'fit';
  if(!state.activeId || !state.packs.some(row=>row.id===state.activeId))state.activeId=state.packs[0]?.id || null;
  if(state.session && (state.session.version!==SESSION_VERSION || !state.packs.some(row=>row.id===state.session.packId && row.pack.revision===state.session.revision))){
    // An unusable session is cleared through the same contract that raises the
    // revision, so no tab can write against the record this page discarded.
    state.sessionRevision=await writeSession(null,{expectedRevision:state.sessionRevision});
    state.session=null;
  }
  // A session persisted before the note-only fingerprint existed carries the old
  // content-free question objects. Resolve them against their pack so the first
  // saved result uses the current signature.
  if(state.session && !state.session.finished){
    const record=state.packs.find(row=>row.id===state.session.packId);
    if(record && !record.conversionError){
      const current=availableExercises(record.pack).catalogue.filter(q=>q.kind==='catalogue');
      const resolved=state.session.questions.map(q=>{
        const match=current.find(candidate=>candidate.caseId===q.caseId && candidate.id===q.id);
        return match && !q.referenceNotes && match.referenceNotes ? {...q,referenceNotes:match.referenceNotes} : q;
      });
      if(resolved.some((q,index)=>q.referenceNotes!==state.session.questions[index].referenceNotes)){
        state.session={...state.session,questions:resolved};
        state.sessionRevision=await writeSession(state.session,{expectedRevision:state.sessionRevision});
        state.session={...state.session,stamp:state.sessionRevision};
      }
    }
  }
  await render();setupOffline();
  refreshDefaultPack().then(manifest=>{
    if(manifest && (state.route==='library' || state.route==='settings'))return render();
  }).catch(()=>{});
  fetch('./starter.json',{cache:'no-store'}).then(response=>response.ok?response.json():null).then(starter=>{
    if(starter && safePath(starter.path) && starter.path.startsWith('packs/') && Number.isInteger(starter.cases) && Number.isFinite(starter.bytes)){state.starter=starter;if(state.route==='library' && !active())render().catch(()=>{});}
  }).catch(()=>{});
}

initAppearance();
window.addEventListener('hashchange',()=>render().catch(error=>toast(friendlyError(error),true)));
window.addEventListener('beforeinstallprompt',event=>{event.preventDefault();state.prompt=event;if(state.route==='settings')render().catch(()=>{});});
const pickerOwners=new WeakMap();
function pickBackupOrPack(id){
  if(packJob)return;
  const input=document.getElementById(id);
  const job=beginPackJob('Alege fișierul','Selectează fișierul de pe dispozitiv.');
  pickerOwners.set(input,job);
  try{input.click();}catch(error){pickerOwners.delete(input);endPackJob(job);throw error;}
}
for(const [id,consume] of [['pack-input',importPackFile],['backup-input',restoreBackup]]){
  const input=document.getElementById(id);
  input.addEventListener('cancel',()=>{const owner=pickerOwners.get(input);pickerOwners.delete(input);if(owner)endPackJob(owner);});
  input.addEventListener('change',act(async()=>{
    const owner=pickerOwners.get(input),file=input.files[0];
    pickerOwners.delete(input);input.value='';
    if(owner && owner!==packJob)return;
    if(file)await consume(file,owner);
    else if(owner)endPackJob(owner);
  }));
}
boot().catch(error=>{document.getElementById('app').replaceChildren(el('main',{class:'fatal'},el('img',{src:'./icons/icon.svg',width:'48',height:'48',alt:''}),el('h1',{},'Să pregătim spațiul de studiu.'),el('p',{},friendlyError(error)),el('p',{},'Folosește un browser actualizat, într-o fereastră obișnuită. Dacă linkul a fost deschis din altă aplicație, copiază-l în Safari, Chrome, Edge sau Firefox.'),button('Încearcă din nou',()=>location.reload())));});