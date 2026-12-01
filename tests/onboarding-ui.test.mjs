// Exercise production renderers and controller using an intentionally small DOM
// double. This is not a native browser/layout/accessibility test.
import test from 'node:test';
import assert from 'node:assert/strict';

class ElementDouble extends EventTarget {
  constructor(tag, text = '') {
    super(); this.tagName = tag; this.ownText = text; this.children = []; this.attrs = new Map();
    this.style = { setProperty() {} }; this.dataset = {}; this.className = ''; this.hidden = false;
    this.open = false; this.disabled = false; this.parent = null; this.clientWidth = 1000; this.clientHeight = 700;
    this.offsetWidth = 330; this.offsetHeight = 230; this.rect = { left: 20, top: 40, right: 180, bottom: 80, width: 160, height: 40 };
    this.classList = { toggle: (name, value) => { if (value) this.className += ' '+name; }, contains: name => this.className.split(' ').includes(name) };
  }
  get textContent() { return this.ownText + this.children.map(node => node.textContent).join(''); }
  set textContent(value) { this.ownText = String(value); this.children = []; }
  setAttribute(name, value) { this.attrs.set(name, String(value)); if (name === 'class') this.className = String(value); }
  getAttribute(name) { return this.attrs.get(name) ?? null; }
  toggleAttribute(name, value) { if (value) this.attrs.set(name,''); else this.attrs.delete(name); }
  append(...nodes) { for(const node of nodes) { node.parent = this; this.children.push(node); } }
  replaceChildren(...nodes) { for(const child of this.children) child.parent = null; this.children = []; this.ownText = ''; this.append(...nodes); }
  get isConnected() { return this === body || Boolean(this.parent?.isConnected); }
  remove() { if(this.parent) this.parent.children = this.parent.children.filter(node => node !== this); this.parent = null; }
  focus(_options = {}) { doc.activeElement = this; }
  click() { if (!this.disabled) this.dispatchEvent(new Event('click')); }
  showModal() { this.open = true; }
  close() { this.open = false; this.dispatchEvent(new Event('close')); }
  scrollIntoView(_options = {}) {}
  getBoundingClientRect() { return this.rect; }
  matches(selector) {
    if (selector === 'dialog[open]') return this.tagName === 'dialog' && this.open;
    if (selector.startsWith('#')) return this.getAttribute('id') === selector.slice(1);
    if (selector.startsWith('.')) return this.className.split(' ').includes(selector.slice(1));
    const attribute = selector.match(/^\[([\w-]+)(?:="([^"]*)")?\]$/);
    if (attribute) return this.attrs.has(attribute[1]) && (attribute[2] === undefined || this.getAttribute(attribute[1]) === attribute[2]);
    return this.tagName === selector;
  }
  querySelectorAll(selector) { return this.children.flatMap(node => [...(node.matches(selector)?[node]:[]), ...node.querySelectorAll(selector)]); }
  querySelector(selector) { return this.querySelectorAll(selector)[0] || null; }
}
const body = new ElementDouble('body');
const doc = Object.assign(new EventTarget(), {
  body, activeElement: null, documentElement: new ElementDouble('html'), baseURI: 'http://127.0.0.1:4173/',
  createElement: tag => new ElementDouble(tag), createElementNS: (_ns, tag) => new ElementDouble(tag),
  createTextNode: text => new ElementDouble('#text', text),
  querySelector: selector => body.querySelector(selector), querySelectorAll: selector => body.querySelectorAll(selector),
  getElementById: id => body.querySelector('#'+id),
});
const mem = new Map();
const storage = { getItem: key => mem.get(key) ?? null, setItem: (key,value) => mem.set(key,String(value)), removeItem: key => mem.delete(key) };
const worker = Object.assign(new EventTarget(), { controller: { postMessage(_message, [port]) { port.postMessage({buildId:'active000001'}); port.close(); } } });
for(const [key,value] of Object.entries({ document:doc, Node:ElementDouble, window:new EventTarget(), localStorage:storage,
  location:{href:doc.baseURI,hash:''}, navigator:{serviceWorker:worker,onLine:true},
  matchMedia:()=>Object.assign(new EventTarget(),{matches:false}),
  getComputedStyle:()=>({getPropertyValue:()=>'',visibility:'visible',display:'block'}),
  requestAnimationFrame:()=>1, cancelAnimationFrame:()=>{},
  fetch:async url=>String(url).includes('release.json')?Response.json({buildId:'latest000001'}):new Response(null,{status:404}),
}))Object.defineProperty(globalThis,key,{value,configurable:true,writable:true});
const root = new ElementDouble('div'); root.setAttribute('id','app');
const noop=()=>{};
const reset=()=>{body.replaceChildren(root);root.replaceChildren();mem.clear();doc.activeElement=null;};
const {studioLanding}=await import('../studio/landing.js');
const {shell}=await import('../dist/js/study-ui.js');
const {createStudyState}=await import('../dist/js/study-state.js');
const {renderSettings}=await import('../dist/js/study-settings.js');
const landingArgs={drafts:[],activeId:null,onNew:noop,onOpenZip:noop,onOpenDraft:noop,onDeleteDraft:noop,onExport:noop,onUpdate:noop,updateChecking:false,updateLabel:'Verifică actualizări',officialPack:null,onDownloadCourse:noop,onCopyCourse:noop,courseChecking:false,onSettings:noop};
const ctx={state:createStudyState(),sw:{hasWaiting:false},registerCleanup:noop,onSelectActivePack:noop,onCheckForUpdates:noop,onActivateUpdate:noop,updateCheckLabel:()=>'',onReplayTour:noop,onPickBackup:noop,render:noop};

test('O1 Study menu renders Date & setări on desktop and accessible mobile link',()=>{
 reset(); shell(ctx);
 assert.ok(body.querySelectorAll('a').some(a=>a.textContent==='Date & setări'),body.textContent);
 assert.ok(body.querySelectorAll('a').some(a=>a.getAttribute('aria-label')==='Date & setări'));
});
test('O2 Studio landing exposes settings callback without losing original commands',()=>{
 reset(); let opens=0; const landing=studioLanding({...landingArgs,onSettings:()=>opens++});
 for(const name of ['Pachet nou','Deschide ZIP','Validează și exportă','Verifică actualizări'])assert.ok(landing.textContent.includes(name));
 const entry=landing.querySelectorAll('button').find(node=>node.textContent==='Date & setări');
 assert.ok(entry,landing.textContent);entry.click();assert.equal(opens,1);
});
test('O3 Study settings renders replay, backup/reset and clearer installation guidance',async()=>{
 reset(); let replay=0;const main=new ElementDouble('main');body.append(main);
 await renderSettings({...ctx,onReplayTour:()=>replay++},main,1,()=>true);
 assert.match(main.textContent,/Date & setări/);assert.match(main.textContent,/Salvează tot, cu imagini/);
 assert.match(main.textContent,/Resetează progresul/);assert.match(main.textContent,/Instalarea este opțională/);
 const button=main.querySelector('[data-tour-replay]');assert.ok(button);button.click();assert.equal(replay,1);
});
test('O4 Studio settings renders independently with build identity and original update action',async()=>{
 reset();const {studioSettings}=await import('../studio/studio-settings.js');let update=0,back=0,replay=0;
 const main=studioSettings({onBack:()=>back++,onReplay:()=>replay++,onUpdate:()=>update++,onRefresh:noop,updateChecking:false,updateLabel:'Verifică actualizări',officialPack:null,prompt:null,onInstall:noop});body.append(main);
 assert.match(main.textContent,/Date & setări/);assert.match(main.textContent,/Instalează RadioEasy Studio/);assert.doesNotMatch(main.textContent,/Resetează progresul/);
 main.querySelector('[data-tour-replay]').click();main.querySelector('.update-check').click();main.querySelectorAll('button').find(node=>node.textContent==='Meniu').click();assert.deepEqual([replay,update,back],[1,1,1]);
 for(let i=0;i<30 && main.querySelector('[data-build-active]').textContent!=='active000001';i++)await new Promise(r=>setTimeout(r,10));
 assert.equal(main.querySelector('[data-build-active]').textContent,'active000001');assert.equal(main.querySelector('[data-build-latest]').textContent,'latest000001');
});
test('O5 actual tour controller advances, backtracks, highlights, skips, replays and persists independently',async()=>{
 reset();const {createTour,studyTour,studioTour,tourKey}=await import('../dist/js/onboarding.js');
 const target=new ElementDouble('button');target.setAttribute('data-tour-target','library');let activated=0;target.addEventListener('click',()=>activated++);root.append(target);target.focus();
 const tour=createTour({app:'study',steps:studyTour});tour.maybeStart();
 const dialog=()=>body.querySelector('dialog[open]');const click=selector=>{const el=dialog().querySelector(selector);assert.ok(el,selector);el.click();};
 assert.match(dialog().textContent,/Date & setări/);assert.equal(dialog().querySelector('[data-tour-back]').disabled,true);
 click('[data-tour-next]');assert.equal(dialog().querySelector('[data-tour-title]').textContent,'Bibliotecă');assert.equal(dialog().querySelector('[data-tour-spotlight]').hidden,false);
 click('[data-tour-spotlight]');assert.equal(activated,0);assert.equal(dialog().querySelector('[data-tour-title]').textContent,'Importă materiale');
 assert.equal(dialog().querySelector('[data-tour-spotlight]').hidden,true);assert.match(dialog().textContent,/comandă apare/);
 click('[data-tour-back]');assert.equal(dialog().querySelector('[data-tour-title]').textContent,'Bibliotecă');click('[data-tour-skip]');
 assert.equal(dialog(),null);assert.equal(doc.activeElement,target);assert.equal(storage.getItem(tourKey('study')),'skipped');
 createTour({app:'study',steps:studyTour}).maybeStart();assert.equal(dialog(),null);
 const studio=createTour({app:'studio',steps:studioTour});studio.maybeStart();assert.ok(dialog());assert.match(dialog().textContent,/Studio/);click('[data-tour-skip]');
 tour.start();for(let i=0;i<studyTour.length-1;i++)click('[data-tour-next]');click('[data-tour-finish]');assert.equal(dialog(),null);assert.equal(storage.getItem(tourKey('study')),'completed');assert.equal(storage.getItem(tourKey('studio')),'skipped');
 assert.equal(activated,0);
});
test('O6 tour handles cancellation, unavailable storage and separate editor phase',async()=>{
 reset();const {createTour,studioTour,editorTour,tourKey,readTour,writeTour,tourIndex}=await import('../dist/js/onboarding.js');
 const broken={getItem(){throw Error('blocked');},setItem(){throw Error('blocked');},removeItem(){throw Error('blocked');}};
 assert.equal(readTour(broken,'x'),null);assert.equal(writeTour(broken,'x','skipped'),false);assert.equal(writeTour(broken,'x',null),false);
 assert.equal(tourIndex(0,-1,5),0);assert.equal(tourIndex(4,1,5),4);
 const main=createTour({app:'studio',steps:studioTour});const editor=createTour({app:'studio',phase:'editor',steps:editorTour});
 main.start();body.querySelector('dialog[open]').dispatchEvent(new Event('cancel',{cancelable:true}));assert.equal(main.result,'skipped');assert.equal(editor.result,null);
 editor.start();body.querySelector('dialog[open]').querySelector('[data-tour-skip]').click();assert.equal(storage.getItem(tourKey('studio','editor')),'skipped');editor.reset();assert.equal(storage.getItem(tourKey('studio','editor')),null);assert.equal(storage.getItem(tourKey('studio')),'skipped');
});
