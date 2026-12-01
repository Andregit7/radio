import { safePath } from './schema.js';
import { openDatabase, assetBlob, getMeta, setMeta, writeSession, readSession } from './storage.js';
import { el, button, toast, closeDialogs } from './dom.js';
import { initAppearance } from './appearance.js';
import { DEFAULT_INTERPRETATION_TARGET, availableExercises, validInterpretationTarget } from './exercises.js';
import { createTour, studyTour } from './onboarding.js';
import { createSwUpdater } from './sw-client.js';
import {
  createStudyState, act, friendlyError, sessionProblem, reconcileSession, sameSessionContent,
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
const tour = createTour({ app: 'study', steps: studyTour });
const packJobs = createPackJobs({
  onBlocked: () => toast('Așteaptă finalizarea operației curente.', true),
});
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
    state.onlyBookmarks = false;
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
  onReplayTour: async () => {
    history.pushState(null, '', '#library');
    await render();
    tour.start();
  },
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
  if (state.route !== previous) closeDialogs();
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
  else main.append(el('section', { class: 'page' },
    el('h1', { tabindex: '-1', 'data-page-heading': '' }, 'Pagina nu există'),
    el('p', {}, 'Linkul nu corespunde unei pagini din aplicație.'),
    button('Înapoi la bibliotecă', () => { location.hash = 'library'; }, 'button')));
  if (freshCase && token === renderToken) window.scrollTo(0, 0);
  if (state.route !== previous && token === renderToken) {
    const destination = /** @type {HTMLElement} */ (main.querySelector('[data-page-heading]') || main);
    destination.focus({ preventScroll: true });
  } else if (token === renderToken) restoreFocus();
}

async function boot() {
  await openDatabase();
  let storedTarget;
  [state.packs, state.activeId, state.viewerMode, storedTarget] = await Promise.all([
    listStudyPacks(),
    getMeta('activeId'),
    getMeta('viewerMode', 'fit'),
    getMeta('interpretationTarget', DEFAULT_INTERPRETATION_TARGET),
  ]);
  state.interpretationTarget = validInterpretationTarget(storedTarget) ? storedTarget : DEFAULT_INTERPRETATION_TARGET;
  const stored = await readSession();
  state.session = stored.session;
  state.sessionRevision = stored.revision;
  await reloadLearning(state);
  state.viewerMode = state.viewerMode === 'fill' ? 'fill' : 'fit';
  if (!state.activeId || !state.packs.some(row => row.id === state.activeId)) state.activeId = state.packs[0]?.id || null;
  if (state.session && (sessionProblem(state.session) ||
    !state.packs.some(row => row.id === state.session.packId && row.pack.revision === state.session.revision))) {
    state.sessionRevision = await writeSession(null, { expectedRevision: state.sessionRevision });
    state.session = null;
  }
  if (state.session) {
    const record = state.packs.find(row => row.id === state.session.packId);
    if (record && !record.conversionError) {
      const exercises = availableExercises(record.pack);
      const reconciled = reconcileSession(state.session, [...exercises.catalogue, ...exercises.interpretation]);
      if (!reconciled) {
        state.sessionRevision = await writeSession(null, { expectedRevision: state.sessionRevision });
        state.session = null;
      } else if (!sameSessionContent(state.session, reconciled)) {
        state.session = reconciled;
        state.sessionRevision = await writeSession(state.session, { expectedRevision: state.sessionRevision, expectedPackToken: record.token });
        state.session = { ...state.session, stamp: state.sessionRevision };
      }
    }
  }
  await render();
  sw.setupOffline();
  if (!state.packs.length && !state.session && state.route === 'library') tour.maybeStart();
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
document.querySelector('.skip-link')?.addEventListener('click', event => {
  const main = document.getElementById('main');
  if (!main) return;
  event.preventDefault();
  main.focus({ preventScroll: true });
});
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
