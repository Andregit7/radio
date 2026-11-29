import { safePath } from './schema.js';
import { openDatabase, assetBlob, getMeta, setMeta, writeSession, readSession } from './storage.js';
import { el, button, toast } from './dom.js';
import { initAppearance } from './appearance.js';
import { availableExercises } from './exercises.js';
import { createSwUpdater } from './sw-client.js';
import {
  SESSION_VERSION, createStudyState, act, friendlyError, noPack,
  listStudyPacks, createPackJobs, reloadLearning,
} from './study-state.js';
import {
  shell, showUpdateBanner, closeTip, bindTipGlobalListeners, retainControl, caseIdFromRoute, renderUnknownCase,
} from './study-ui.js';
import { renderLibrary, renderCases, renderReader, openCasePreview } from './study-library.js';
import { renderPractice, renderProgress } from './study-practice.js';
import {
  renderSettings, exportFull, importPackFile, restoreBackup, loadStarter,
  refreshDefaultPack, offerDefaultPack, checkForUpdates, updateCheckLabel,
} from './study-settings.js';

const state = createStudyState();
const packJobs = createPackJobs();
let cleanup = [];
let renderToken = 0;

const registerCleanup = fn => { cleanup.push(fn); };
const assetLoader = record => path => assetBlob(record, path);

const sw = createSwUpdater({
  canTransition: () => !state.session || state.session.finished,
  cachePrefixes: ['radioeasy-shell:', 'radia-shell:'],
  onBlocked: () => toast('Încheie sesiunea înainte de actualizare. Răspunsurile tale sunt salvate.'),
  onActivationTimeout: () => toast('Actualizarea nu s-a activat. Verifică din nou actualizările.', true),
  onUpdateFound: () => {
    if (!state.session || state.session.finished) showUpdateBanner(ctx);
  },
});

const ctx = {
  state,
  packJobs,
  sw,
  render,
  registerCleanup,
  assetLoader,
  openCasePreview,
  updateCheckLabel: () => updateCheckLabel(state),
  onSelectActivePack: async value => {
    state.activeId = value;
    state.page = 0;
    state.chapter = 'all';
    state.query = '';
    await setMeta('activeId', state.activeId);
    location.hash = 'library';
    await render();
  },
  onPickPack: () => packJobs.pick(/** @type {HTMLInputElement} */ (document.getElementById('pack-input'))),
  onPickBackup: () => packJobs.pick(/** @type {HTMLInputElement} */ (document.getElementById('backup-input'))),
  onLoadStarter: () => loadStarter(ctx),
  onExportFull: () => exportFull(ctx),
  onOfferDefaultPack: manifest => offerDefaultPack(ctx, manifest),
  onCheckForUpdates: () => checkForUpdates(ctx),
  onActivateUpdate: () => sw.activateUpdate(),
};

async function render() {
  const restoreFocus = retainControl();
  closeTip();
  const token = ++renderToken;
  for (const release of cleanup) release();
  cleanup = [];
  const previous = state.route;
  state.route = location.hash.slice(1).split('?')[0] || 'library';
  const freshCase = state.route.startsWith('case/') && state.route !== previous;
  const main = shell(ctx);
  if (state.route === 'library') renderLibrary(ctx, main);
  else if (state.route === 'cases') renderCases(ctx, main);
  else if (state.route.startsWith('case/')) {
    const { id, error } = caseIdFromRoute(state.route);
    if (error) renderUnknownCase(main);
    else await renderReader(ctx, main, id);
  } else if (state.route === 'practice' || state.route === 'exam') {
    renderPractice(ctx, main, state.route === 'exam' ? 'exam' : 'review');
  } else if (state.route === 'progress') renderProgress(ctx, main);
  else if (state.route === 'settings') await renderSettings(ctx, main, token, t => t === renderToken);
  else main.append(noPack());
  if (freshCase && token === renderToken) window.scrollTo(0, 0);
  if (state.route !== previous && token === renderToken) {
    const destination = /** @type {HTMLElement} */ (main.querySelector('[data-page-heading]') || main);
    destination.focus({ preventScroll: true });
  } else if (token === renderToken) restoreFocus();
}

async function boot() {
  await openDatabase();
  [state.packs, state.activeId, state.viewerMode] = await Promise.all([
    listStudyPacks(),
    getMeta('activeId'),
    getMeta('viewerMode', 'fit'),
  ]);
  const stored = await readSession();
  state.session = stored.session;
  state.sessionRevision = stored.revision;
  await reloadLearning(state);
  state.viewerMode = state.viewerMode === 'fill' ? 'fill' : 'fit';
  if (!state.activeId || !state.packs.some(row => row.id === state.activeId)) state.activeId = state.packs[0]?.id || null;
  if (state.session && (state.session.version !== SESSION_VERSION ||
    !state.packs.some(row => row.id === state.session.packId && row.pack.revision === state.session.revision))) {
    state.sessionRevision = await writeSession(null, { expectedRevision: state.sessionRevision });
    state.session = null;
  }
  if (state.session && !state.session.finished) {
    const record = state.packs.find(row => row.id === state.session.packId);
    if (record && !record.conversionError) {
      const current = availableExercises(record.pack).catalogue.filter(q => q.kind === 'catalogue');
      const resolved = state.session.questions.map(q => {
        const match = current.find(candidate => candidate.caseId === q.caseId && candidate.id === q.id);
        return match && !q.referenceNotes && match.referenceNotes ? { ...q, referenceNotes: match.referenceNotes } : q;
      });
      if (resolved.some((q, index) => q.referenceNotes !== state.session.questions[index].referenceNotes)) {
        state.session = { ...state.session, questions: resolved };
        state.sessionRevision = await writeSession(state.session, { expectedRevision: state.sessionRevision });
        state.session = { ...state.session, stamp: state.sessionRevision };
      }
    }
  }
  await render();
  sw.setupOffline();
  refreshDefaultPack(state).then(manifest => {
    if (manifest && (state.route === 'library' || state.route === 'settings')) return render();
    return undefined;
  }).catch(() => {});
  fetch('./starter.json', { cache: 'no-store' }).then(response => (response.ok ? response.json() : null)).then(starter => {
    if (starter && safePath(starter.path) && starter.path.startsWith('packs/') && Number.isInteger(starter.cases) && Number.isFinite(starter.bytes)) {
      state.starter = starter;
      if (state.route === 'library' && !(state.packs.find(row => row.id === state.activeId) || state.packs[0])) {
        render().catch(() => {});
      }
    }
  }).catch(() => {});
}

initAppearance();
bindTipGlobalListeners();
window.addEventListener('hashchange', () => render().catch(error => toast(friendlyError(error), true)));
window.addEventListener('beforeinstallprompt', event => {
  event.preventDefault();
  state.prompt = event;
  if (state.route === 'settings') render().catch(() => {});
});
packJobs.attachInput(/** @type {HTMLInputElement} */ (document.getElementById('pack-input')), (file, owner) => importPackFile(ctx, file, owner), act);
packJobs.attachInput(/** @type {HTMLInputElement} */ (document.getElementById('backup-input')), (file, owner) => restoreBackup(ctx, file, owner), act);
boot().catch(error => {
  document.getElementById('app').replaceChildren(el('main', { class: 'fatal' },
    el('img', { src: './icons/icon.svg', width: '48', height: '48', alt: '' }),
    el('h1', {}, 'Să pregătim spațiul de studiu.'),
    el('p', {}, friendlyError(error)),
    el('p', {}, 'Folosește un browser actualizat, într-o fereastră obișnuită. Dacă linkul a fost deschis din altă aplicație, copiază-l în Safari, Chrome, Edge sau Firefox.'),
    button('Încearcă din nou', () => location.reload())));
});
