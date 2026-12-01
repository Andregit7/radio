import { openStudioDatabase, listDraftSummaries, writeDraft, draftSummary, requestValue } from './draft-storage.js';
import { el, button, icon, toast, modal } from './lib/dom.js';
import { caseCount, matches } from './lib/core.js';
import { requireThat } from './lib/schema.js';
import { createSwUpdater } from './lib/sw-client.js';
import { annotationWorkbench } from './annotation-workbench.js';
import { createTour, studioTour, editorTour } from './lib/onboarding.js';
import { studioSettings } from './studio-settings.js';
import { studioLanding, studioWorkspaceHeader } from './landing.js';
import { createSaveQueue, createUndoHistory } from './save-queue.js';
import {
  uid, act, loadCaseNaming, saveCaseNaming, officialSummary, checkCoursePack,
} from './studio-state.js';
import {
  applyPendingFocus, undoControl, showCasePreview, renderCaseNotes, renderCatalogue, renderCurriculum,
} from './studio-editors.js';
import { createStudioActions } from './studio-actions.js';

const navPreferenceKey = 'radioeasy-studio-nav-collapsed';
let sidebarCollapsed = false;
try { sidebarCollapsed = localStorage.getItem(navPreferenceKey) === 'true'; } catch {}

const projects = new Map();
const caseViews = new Map();
const scrollMemory = new Map();
const editorPreferences = {};

let updateChecking = false;
let courseChecking = false;
let saveMessage = 'Salvat local';
let workbench = null;
let showSettings = false;
let installPrompt = null;
const workspaceTour = createTour({ app: 'studio', phase: 'editor', steps: editorTour });
const mainTour = createTour({ app: 'studio', steps: studioTour, onEnd: result => {
  if (result === 'completed') workspaceTour.reset();
} });

function status(message) {
  saveMessage = message;
  const node = document.getElementById('save-status');
  if (node) node.textContent = message;
}

async function ensureDb() {
  if (ctx.db) return ctx.db;
  const database = await openStudioDatabase();
  database.addEventListener('versionchange', () => { if (ctx.db === database) ctx.db = null; });
  database.addEventListener('close', () => { if (ctx.db === database) ctx.db = null; });
  ctx.db = database;
  return database;
}

const undo = createUndoHistory(available => {
  const btn = /** @type {HTMLButtonElement | null} */ (document.getElementById('studio-undo'));
  if (btn) btn.disabled = !available;
});

const ctx = {
  db: null,
  ensureDb,
  drafts: [],
  draft: null,
  caseId: null,
  tab: 'case',
  selectedDraftId: null,
  pendingChapterId: null,
  showStudioMenu: true,
  pendingUpload: null,
  officialPack: null,
  projects,
  caseViews,
  scrollMemory,
  editorPreferences,
  undo,
  status,
  currentCase: () => ctx.draft?.pack.cases.find(item => item.id === ctx.caseId),
  caseView(id = ctx.caseId) {
    if (!caseViews.has(id)) caseViews.set(id, {});
    return caseViews.get(id);
  },
  affectsV2: () => { if (ctx.draft && ctx.draft.pack.version === 1) ctx.draft.pack.version = 2; },
  ensureV2: () => ctx.affectsV2(),
  canLeaveCase() {
    if (!caseViews.get(ctx.caseId)?.pending) return true;
    toast('Leagă reperul de o observație sau renunță la el înainte de a continua.');
    return false;
  },
  changed() { if (ctx.draft) saveQueue.touch(ctx.draft.id); },
  remember() { undo.remember(ctx.draft); },
  changeCase(fn) { ctx.remember(); fn(ctx.currentCase()); ctx.changed(); },
  undoEdit() {
    if (!undo.available || !ctx.canLeaveCase()) return;
    if (!undo.restore(ctx.draft)) return;
    if (ctx.caseId && !ctx.currentCase()) ctx.caseId = null;
    ctx.changed();
    ctx.render();
  },
  openWorkspace(next, { persistedId = null } = {}) {
    if (ctx.draft && ctx.draft.id !== next.id) projects.delete(ctx.draft.id);
    ctx.draft = next;
    ctx.selectedDraftId = next.id;
    ctx.caseId = null;
    ctx.tab = 'case';
    ctx.showStudioMenu = false;
    ctx.pendingChapterId = null;
    undo.clear();
    caseViews.clear();
    scrollMemory.clear();
    editorPreferences.collapsedDiagnosisChapters = new Set();
    projects.set(next.id, next);
    saveQueue.markClean(next.id, Boolean(persistedId));
    loadCaseNaming(editorPreferences);
  },
  render,
  renderCaseList,
  saveQueue: null,
  actions: null,
};

const saveQueue = createSaveQueue({
  getProject: id => projects.get(id),
  writeDraft: async (record, files, savedFiles, options) => writeDraft(await ensureDb(), record, files, savedFiles, true, options),
  draftSummary,
  onSavedSummary: (entry, id, upToDate) => {
    ctx.drafts = [...ctx.drafts.filter(row => row.id !== entry.id), entry];
    if (ctx.draft?.id === id) status(upToDate ? 'Salvat local' : 'Se salvează…');
  },
  onStatus: (message, id) => { if (!id || ctx.draft?.id === id) status(message); },
  onError: (error, id) => {
    if (/** @type {{code?: string}} */ (error).code === 'DRAFT_CONFLICT') showDraftConflict(id);
    else toast(error.message, true);
  },
});
ctx.saveQueue = saveQueue;
ctx.actions = createStudioActions(ctx);

let conflictId = null;
function showDraftConflict(id) {
  if (!id || conflictId === id) return;
  conflictId = id;
  const dialog = modal('Schița a fost modificată în altă fereastră',
    el('div', { class: 'modal-body' },
      el('p', {}, 'Altă fereastră a salvat această schiță după ce ai deschis-o aici. Alege ce versiune păstrezi.'),
      el('p', {}, 'Reîncărcarea pierde modificările din această fereastră. Păstrarea versiunii tale le suprascrie pe cele salvate în cealaltă fereastră.')),
    [
      button('Reîncarcă din stocare', () => { dialog.close(); location.reload(); }, 'button secondary'),
      button('Păstrează versiunea mea', act(async () => {
        dialog.close();
        try {
          await saveQueue.saveNow(id, { force: true });
          toast('Versiunea din această fereastră a fost salvată.');
        } catch (error) {
          toast(error.message, true);
        }
      }), 'button danger'),
    ], { stacked: true, onDispose: () => { if (conflictId === id) conflictId = null; } });
}

function updateCheckLabel() {
  return updateChecking ? 'Se verifică…' : 'Verifică actualizări';
}

function refreshUpdateControls() {
  for (const node of document.querySelectorAll('.update-check')) {
    /** @type {HTMLButtonElement} */ (node).disabled = updateChecking || courseChecking;
    const label = node.querySelector('span');
    if (label) label.textContent = updateCheckLabel();
  }
  for (const node of document.querySelectorAll('.studio-course-action')) {
    /** @type {HTMLButtonElement} */ (node).disabled = updateChecking || courseChecking;
  }
}

const sw = createSwUpdater({
  canTransition: () => ctx.canLeaveCase(),
  cachePrefixes: ['radioeasy-studio:', 'radia-studio:'],
  beforeActivate: async () => {
    let id;
    do {
      id = ctx.draft?.id;
      await saveQueue.flushSaves(id);
    } while (ctx.draft?.id !== id);
  },
  onBlocked: () => toast('Leagă sau anulează reperul în așteptare înainte de actualizare.'),
  onFlushError: error => toast(`Proiectul nu a putut fi salvat. ${error.message}`, true),
  onActivationTimeout: () => toast('Actualizarea nu s-a activat. Verifică din nou actualizările.', true),
  onUpdateFound: () => refreshUpdateControls(),
});

async function downloadCoursePack() {
  if (updateChecking || courseChecking) return;
  courseChecking = true;
  refreshUpdateControls();
  try {
    toast(await checkCoursePack(await ensureDb(), () => ctx.officialPack, value => { ctx.officialPack = value; }));
  } finally {
    courseChecking = false;
    if (ctx.showStudioMenu) render();
  }
}

async function checkForUpdates() {
  if (updateChecking || courseChecking) return;
  updateChecking = true;
  refreshUpdateControls();
  const [app, course] = await Promise.allSettled([
    sw.checkAppUpdate(),
    checkCoursePack(await ensureDb(), () => ctx.officialPack, value => { ctx.officialPack = value; }, { installIfMissing: false }),
  ]);
  const courseMessage = course.status === 'fulfilled'
    ? course.value
    : `Pachetul de curs nu a putut fi verificat. ${course.reason?.message || ''}`.trim();
  const appStatus = app.status === 'fulfilled' ? app.value : 'failed';
  if (ctx.showStudioMenu) render();
  try {
    if (appStatus === 'waiting') {
      toast(`Se aplică versiunea nouă a aplicației. ${courseMessage}`, course.status === 'rejected');
      await sw.activateUpdate();
      return;
    }
    if (appStatus === 'reload') {
      toast(`Versiunea nouă a aplicației necesită reîncărcarea paginii. ${courseMessage}`, course.status === 'rejected');
      if (navigator.onLine) await sw.forceRefresh();
      return;
    }
    const appMessage = {
      current: 'Aplicația este la zi.',
      unavailable: 'Actualizarea aplicației nu este disponibilă în acest browser.',
      unknown: 'Versiunea instalată nu a putut fi identificată. Reîncarcă pagina și încearcă din nou.',
      uncontrolled: 'Aplicația nu rulează încă din memoria offline. Reîncarcă pagina o dată.',
      offline: 'Reconectează-te la internet și încearcă din nou.',
      failed: 'Actualizările aplicației nu au putut fi verificate.',
    }[appStatus] || 'Actualizările aplicației nu au putut fi verificate.';
    toast(`${appMessage} ${courseMessage}`, appStatus !== 'current' || course.status === 'rejected');
  } finally {
    updateChecking = false;
    refreshUpdateControls();
  }
}

function captureScroll(root) {
  for (const node of root.querySelectorAll('[data-scroll-key]')) {
    scrollMemory.set(/** @type {HTMLElement} */ (node).dataset.scrollKey, { top: node.scrollTop, left: node.scrollLeft });
  }
}

function restoreScroll(root) {
  for (const node of root.querySelectorAll('[data-scroll-key]')) {
    const saved = scrollMemory.get(/** @type {HTMLElement} */ (node).dataset.scrollKey);
    if (saved) { node.scrollTop = saved.top; node.scrollLeft = saved.left; }
  }
}

const openCaseFile = () => {
  if (!ctx.canLeaveCase()) return;
  ctx.pendingChapterId = null;
  const chapters = ctx.draft?.pack.curriculum.chapters || [];
  const dialog = modal('Alege capitolul',
    el('div', { class: 'studio-chapter-choice' },
      el('p', { class: 'modal-body' }, chapters.length
        ? 'Radiografia va fi adăugată în capitolul pe care îl alegi.'
        : 'Pachetul nu are niciun capitol, iar un caz are nevoie de unul. Adaugă mai întâi un capitol în fila „Programă”.'),
      chapters.length ? el('div', { class: 'studio-chapter-picker' }, ...chapters.map(chapter =>
        button([icon('book', 15), el('span', { class: 'studio-chapter-label' }, chapter.label)], () => {
          dialog.close();
          ctx.pendingChapterId = chapter.id;
          document.getElementById('add-image').click();
        }, 'button secondary studio-chapter-option'))) : null),
    [button('Renunță', () => dialog.close(), 'button ghost')]);
};

function caseButton(item) {
  return button(el('span', { class: 'studio-case-title', 'data-case-title': item.id }, item.title), () => {
    if (ctx.caseId === item.id && ctx.tab === 'case') return;
    if (ctx.canLeaveCase()) { ctx.caseId = item.id; ctx.tab = 'case'; render(); }
  }, `studio-case ${ctx.caseId === item.id ? 'active' : ''}`, { 'aria-current': ctx.caseId === item.id ? 'true' : null });
}

function groupedCaseList() {
  const cases = ctx.draft.pack.cases;
  const chapters = ctx.draft.pack.curriculum.chapters;
  const expanded = editorPreferences.chapters ??= {};
  const query = (editorPreferences.caseQuery || '').trim();
  const diagnoses = query ? new Map(ctx.draft.pack.diagnoses.map(d => [d.id, d.label])) : null;
  const filteredCases = query
    ? cases.filter(item => matches(`${item.title} ${(item.diagnosisIds || []).map(id => diagnoses.get(id) || '').join(' ')}`, query))
    : cases;
  const groups = chapters.map(chapter => ({ id: chapter.id, label: chapter.label, cases: filteredCases.filter(item => item.chapterId === chapter.id) }));
  const orphaned = filteredCases.filter(item => !chapters.some(chapter => chapter.id === item.chapterId));
  if (orphaned.length) groups.push({ id: '', label: 'Fără capitol', cases: orphaned });
  const accents = ['var(--teal)', 'var(--orange)', 'var(--info-ink)', 'var(--red)'];
  const list = el('div', { class: 'studio-case-list', id: 'studio-case-list', 'data-scroll-key': 'case-list' });
  groups.forEach((group, index) => {
    if (!group.cases.length) return;
    const open = Boolean(query) || Boolean(expanded[group.id]);
    const bodyId = `studio-case-group-${group.id || 'orphaned'}`;
    const head = button([icon(open ? 'chevron-down' : 'chevron-up', 14), el('span', { class: 'studio-case-group-label', 'data-chapter-label': group.id || null }, group.label),
      el('span', { class: 'studio-case-count' }, String(group.cases.length))],
    () => { expanded[group.id] = !open; renderCaseList(); }, 'studio-case-group-head',
    { 'aria-expanded': String(open), 'aria-controls': bodyId, title: `${group.label} · ${caseCount(group.cases.length)}` });
    head.style.setProperty('--chapter-accent', accents[index % accents.length]);
    list.append(el('section', { class: 'studio-case-group' }, head,
      open ? el('div', { class: 'studio-case-group-body', id: bodyId, 'data-scroll-key': `chapter:${group.id || 'orphaned'}` }, ...group.cases.map(caseButton)) : null));
  });
  if (!cases.length) list.append(el('p', { class: 'studio-case-empty' }, 'Niciun caz adăugat. Adaugă o radiografie pentru a începe.'));
  else if (!filteredCases.length) list.append(el('p', { class: 'studio-case-empty' }, 'Niciun caz nu corespunde căutării.'));
  return list;
}

function renderCaseList() {
  const current = document.getElementById('studio-case-list');
  if (!current) return;
  captureScroll(document);
  current.replaceWith(groupedCaseList());
  restoreScroll(document);
}

function sidebarNav() {
  editorPreferences.caseListOpen ??= false;
  const caseListOpen = editorPreferences.caseListOpen;
  const caseToggle = button([icon('book', 16), el('span', { class: 'studio-section-label' }, 'Cazuri & repere'),
    el('span', { class: 'studio-section-arrow' }, icon(caseListOpen ? 'chevron-down' : 'chevron-up', 15))],
  () => {
    if (ctx.tab !== 'case') { ctx.tab = 'case'; editorPreferences.caseListOpen = true; render(); return; }
    editorPreferences.caseListOpen = !caseListOpen;
    renderSidebarNav();
  }, `studio-section-button${ctx.tab === 'case' ? ' active' : ''}`, { 'data-tour-target': 'editor-cases', 'aria-expanded': String(caseListOpen), 'aria-controls': caseListOpen ? 'studio-case-list' : null });
  const sections = [['catalogue', 'Diagnostice', 'search'], ['curriculum', 'Programă', 'exam']];
  const caseSearch = ctx.draft.pack.cases.length > 6
    ? el('input', {
      type: 'search',
      class: 'studio-case-search',
      placeholder: 'Caută cazuri…',
      'aria-label': 'Caută în lista de cazuri',
      value: editorPreferences.caseQuery || '',
      oninput: event => {
        editorPreferences.caseQuery = /** @type {HTMLInputElement} */ (event.target).value;
        renderCaseList();
      },
    })
    : null;
  return el('nav', { class: 'studio-sidebar-nav', 'aria-label': 'Secțiuni Studio' },
    el('section', { class: 'studio-case-section' }, caseToggle,
      caseListOpen ? el('div', { class: 'studio-case-section-body' },
        button([icon('plus', 14), 'Adaugă radiografie'], openCaseFile, 'button secondary studio-case-add'),
        caseSearch,
        groupedCaseList()) : null),
    ...sections.map(([id, label, name]) => button([icon(name, 16), el('span', { class: 'studio-section-label' }, label)],
      () => { if (ctx.tab !== id && ctx.canLeaveCase()) { ctx.tab = id; render(); } },
      `studio-section-button${ctx.tab === id ? ' active' : ''}`, { 'data-tour-target': `editor-${id}`, 'aria-current': ctx.tab === id ? 'page' : null })));
}

function renderSidebarNav() {
  const current = document.querySelector('.studio-sidebar-nav');
  if (!current) return;
  captureScroll(document);
  current.replaceWith(sidebarNav());
  restoreScroll(document);
}

function syncSidebarToggle(toggle) {
  const label = sidebarCollapsed ? 'Extinde lista cazurilor' : 'Restrânge lista cazurilor';
  toggle.title = label;
  toggle.setAttribute('aria-label', label);
  toggle.setAttribute('aria-expanded', String(!sidebarCollapsed));
}

function renderCaseEditor(work) {
  const item = ctx.currentCase();
  if (!item) {
    work.append(el('div', { class: 'studio-empty studio-empty-select' },
      el('aside', { class: 'setup-aside' }, el('div', { class: 'round-icon' }, icon('image', 25)),
        el('h2', {}, 'Alege un caz pentru a-l edita'),
        el('p', {}, 'Selectează un caz din lista „Cazuri & repere” din stânga pentru a-i edita imaginile, reperele și explicațiile.'),
        el('p', { class: 'field-help' }, 'Poți adăuga o radiografie nouă cu „Adaugă radiografie”; alegi capitolul înainte de a selecta imaginea.')),
      ctx.draft.pack.cases.length ? null : button([icon('plus', 14), 'Adaugă radiografie'], openCaseFile, 'button secondary')), undoControl(ctx));
    return;
  }
  const viewState = ctx.caseView();
  workbench = annotationWorkbench({
    item,
    pack: ctx.draft.pack,
    files: ctx.draft.files,
    state: viewState,
    preferences: editorPreferences,
    remember: () => ctx.remember(),
    changed: () => ctx.changed(),
    ensureV2: ctx.ensureV2,
    uid,
    onUpload: role => { ctx.pendingUpload = { role, caseId: ctx.caseId, project: ctx.draft }; document.getElementById('add-case-image').click(); },
    onPreview: (imageId, comparisonId) => showCasePreview(ctx, item, imageId || viewState.imageId, comparisonId),
    onDelete: act(() => ctx.actions.deleteCase(item)),
    onDeleteImage: act(id => ctx.actions.deleteImage(id)),
    undoControl: undoControl(ctx),
    renderNotes: controls => renderCaseNotes(ctx, item, controls),
    onNamingChange: () => saveCaseNaming(editorPreferences),
    onRenameCases: act(() => ctx.actions.renameAllCases()),
  });
  work.classList.add('studio-case-workspace');
  work.append(workbench.node);
}

function render() {
  const root = document.getElementById('studio');
  captureScroll(root);
  workbench?.destroy();
  workbench = null;
  if (showSettings) {
    root.replaceChildren(studioSettings({
      onBack: () => { showSettings = false; render(); (/** @type {HTMLElement | null} */ (document.querySelector('[data-tour-target="settings"]')))?.focus(); },
      onReplay: () => { showSettings = false; render(); mainTour.start(); },
      onUpdate: act(checkForUpdates), onRefresh: act(() => sw.forceRefresh()),
      updateChecking: updateChecking || courseChecking, updateLabel: updateCheckLabel(),
      officialPack: ctx.officialPack?.pack, prompt: installPrompt,
      onInstall: act(async () => { if (!installPrompt) return; await installPrompt.prompt(); installPrompt = null; render(); }),
    }));
    return;
  }
  if (ctx.showStudioMenu || !ctx.draft) {
    root.replaceChildren(studioLanding({
      drafts: ctx.drafts,
      activeId: ctx.selectedDraftId,
      onNew: act(() => ctx.actions.newPack()),
      officialPack: ctx.officialPack?.pack,
      onDownloadCourse: act(downloadCoursePack),
      onCopyCourse: act(() => ctx.actions.copyCoursePack()),
      courseChecking,
      onOpenZip: () => document.getElementById('open-pack').click(),
      onOpenDraft: act(id => ctx.actions.openDraft(id)),
      onDeleteDraft: act(entry => ctx.actions.deleteDraft(entry)),
      onExport: act(() => ctx.actions.exportDraft()),
      onUpdate: act(checkForUpdates),
      onSettings: () => { showSettings = true; render(); document.getElementById('studio-main').focus(); },
      updateChecking,
      updateLabel: updateCheckLabel(),
    }));
    return;
  }
  if (ctx.draft.conversionError) {
    root.replaceChildren(el('div', { class: 'studio-empty studio-empty-select' },
      el('aside', { class: 'setup-aside' }, el('div', { class: 'round-icon' }, icon('info', 25)),
        el('h2', {}, `„${ctx.draft.pack.title}” nu poate fi editat în această versiune.`),
        el('p', {}, 'Schița este păstrată pe dispozitiv. Notițele ei vechi depășesc spațiul unei secțiuni, deci Studio nu o poate converti fără să piardă text. Export-o ca să o recuperezi în altă versiune.'),
        el('p', { class: 'field-help' }, ctx.draft.conversionError),
        el('div', { class: 'button-row' },
          button([icon('back', 16), 'Meniu'], act(async () => { ctx.showStudioMenu = true; render(); }), 'button secondary'),
          button([icon('download', 16), 'Exportă originalul'], act(() => ctx.actions.exportDraft()), 'button')))));
    return;
  }
  const workspaceHeader = studioWorkspaceHeader({
    title: ctx.draft.pack.title,
    source: ctx.draft.source,
    status: saveMessage,
    onMenu: act(async () => {
      if (!ctx.canLeaveCase()) return;
      await saveQueue.flushSaves(ctx.draft?.id);
      ctx.showStudioMenu = true;
      render();
    }),
  });
  const sidebarToggle = button(icon('menu', 18), () => {
    sidebarCollapsed = !sidebarCollapsed;
    try { localStorage.setItem(navPreferenceKey, String(sidebarCollapsed)); } catch {}
    document.querySelector('.studio-layout')?.classList.toggle('studio-nav-collapsed', sidebarCollapsed);
    syncSidebarToggle(sidebarToggle);
  }, 'icon-button studio-sidebar-toggle', { 'aria-controls': 'studio-sidebar' });
  syncSidebarToggle(sidebarToggle);
  const side = el('aside', { class: 'studio-sidebar', id: 'studio-sidebar', 'data-scroll-key': 'sidebar' },
    el('div', { class: 'studio-sidebar-head' }, workspaceHeader, sidebarToggle), sidebarNav());
  const work = el('main', { class: 'studio-workspace', id: 'studio-main', tabindex: '-1', 'data-scroll-key': `workspace:${ctx.tab}` });
  if (ctx.tab !== 'case') work.append(el('div', { class: 'studio-section-tools' }, undoControl(ctx)));
  if (ctx.tab === 'case') renderCaseEditor(work);
  else if (ctx.tab === 'catalogue') renderCatalogue(ctx, work);
  else renderCurriculum(ctx, work);
  root.replaceChildren(el('div', { class: `studio-layout studio-layout-compact${sidebarCollapsed ? ' studio-nav-collapsed' : ''}` }, side, work));
  restoreScroll(root);
  workbench?.restoreScroll();
  applyPendingFocus();
  if (mainTour.result === 'completed') workspaceTour.maybeStart();
}

async function boot() {
  requireThat(globalThis.indexedDB, 'Deschide Studio într-un browser obișnuit, cu stocare locală disponibilă.');
  const database = await ensureDb();
  await new Promise(resolve => {
    const retired = indexedDB.deleteDatabase('radia-studio-v1');
    retired.onsuccess = retired.onerror = retired.onblocked = () => resolve(undefined);
  });
  const [records, id, installed] = await Promise.all([
    listDraftSummaries(database),
    requestValue(database.transaction('meta').objectStore('meta').get('activeId')),
    officialSummary(database),
  ]);
  ctx.drafts = records;
  ctx.officialPack = installed;
  ctx.selectedDraftId = records.find(row => row.id === id)?.id ?? records.reduce((last, row) => (!last || row.updatedAt > last.updatedAt ? row : last), null)?.id ?? null;
  render();
  sw.setupOffline();
  if (!ctx.drafts.length && !ctx.officialPack) mainTour.maybeStart();
}

window.addEventListener('beforeinstallprompt', event => {
  event.preventDefault();
  installPrompt = event;
  if (showSettings) render();
});
window.addEventListener('appinstalled', () => { installPrompt = null; if (showSettings) render(); });

document.getElementById('open-pack').addEventListener('change', act(async event => {
  const input = /** @type {HTMLInputElement} */ (event.target);
  const file = input.files[0];
  input.value = '';
  if (file) await ctx.actions.importDraft(file);
}));
const addImageInput = document.getElementById('add-image');
addImageInput.addEventListener('cancel', () => { ctx.pendingChapterId = null; });
addImageInput.addEventListener('change', act(async event => {
  const input = /** @type {HTMLInputElement} */ (event.target);
  const file = input.files[0];
  input.value = '';
  if (file) await ctx.actions.addImage(file);
  else ctx.pendingChapterId = null;
}));
const addCaseImageInput = document.getElementById('add-case-image');
addCaseImageInput.addEventListener('cancel', () => { ctx.pendingUpload = null; });
addCaseImageInput.addEventListener('change', act(async event => {
  const input = /** @type {HTMLInputElement} */ (event.target);
  const file = input.files[0];
  const upload = ctx.pendingUpload;
  input.value = '';
  ctx.pendingUpload = null;
  if (file && upload) await ctx.actions.addCaseImage(file, upload);
}));
document.getElementById('notice').classList.add('studio-toast');
const saveOnHide = () => { if (ctx.draft) saveQueue.saveNow(ctx.draft.id).catch(() => {}); };
document.addEventListener('visibilitychange', () => { if (document.hidden) saveOnHide(); });
window.addEventListener('pagehide', saveOnHide);
window.addEventListener('beforeunload', event => {
  if (ctx.draft && saveQueue.hasUnsaved(ctx.draft.id)) event.preventDefault();
});
window.addEventListener('keydown', event => {
  if (!(event.ctrlKey || event.metaKey) || event.altKey || event.shiftKey) return;
  if (event.key.toLowerCase() !== 'z') return;
  const target = /** @type {Element | null} */ (event.target);
  if (target?.closest('input, textarea, select') || document.querySelector('dialog[open]')) return;
  if (ctx.undo.available) {
    event.preventDefault();
    ctx.undoEdit();
  }
});
boot().catch(error => {
  document.getElementById('studio').replaceChildren(el('main', { class: 'studio-empty' },
    el('h1', {}, 'Studio nu poate deschide stocarea.'),
    el('p', {}, error.message),
    button('Încearcă din nou', () => location.reload())));
});
