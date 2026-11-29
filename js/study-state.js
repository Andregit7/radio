import { APP_VERSION } from './core.js';
import { validatePack, coursePackId } from './schema.js';
import { listPacks, packAssets, getMeta, setMeta, readSession } from './storage.js';
import { packWithoutAnswerBanks } from './pack-compat.js';
import { el, button, icon, toast, modal } from './dom.js';
import { createPackJobController } from './pack-job.js';

export const SESSION_VERSION = 2;

export const DUE_LABEL = 'De repetat acum';
export const DUE_INFO = {
  title: 'Ce înseamnă „De repetat acum”',
  text: 'Exerciții (Diagnostic/Interpretare completă) deja făcute care ar trebui repetate pentru a nu uita materia. Timpul după care un exercițiu ar trebui repetat depinde dacă răspunsul tău la ultima evaluare a fost greșit - 10 min - sau corect (și câte rezolvări corecte ai pentru acel exercițiu la evaluări consecutive): una = 1 zi, două = 3 zile, apoi se dublează (6, 12, 24, 48), până la 90 de zile.',
};
export const VERIFIED_INFO = {
  title: 'Ce înseamnă „cazuri de verificat”',
  text: 'Exerciții la care ai răspuns, dar încă nu ai comparat răspunsul cu explicația. Deschide cazul și salvează verificarea pentru ca rezultatul să intre în statistici.\n\nCazurile sărite nu sunt numărate.',
};

export const METHOD_COPY = Object.freeze({
  catalogue: 'Scrii diagnosticul și îl verifici comparându-l cu răspunsul de referință.',
  interpretation: 'Interpretezi radiografia și îți dai o notă de la 0 la 10 pentru fiecare punct din explicație.',
});
export const STUDY_METHODS = Object.keys(METHOD_COPY);

export function createStudyState() {
  return {
    packs: [],
    activeId: null,
    progress: {},
    selfAssessments: {},
    bookmarks: [],
    visited: [],
    session: null,
    sessionRevision: 0,
    starter: null,
    defaultPack: null,
    prompt: null,
    route: 'library',
    page: 0,
    chapter: 'all',
    query: '',
    onlyBookmarks: false,
    updateChecking: false,
    viewerMode: 'fit',
  };
}

export function friendlyError(error) {
  return error?.name === 'QuotaExceededError'
    ? 'Nu mai este loc pe acest dispozitiv. Pachetul nu a fost salvat; datele existente au rămas intacte.'
    : error?.message || 'Operația nu a putut fi finalizată.';
}

export const act = fn => async event => {
  try {
    return await fn(event);
  } catch (error) {
    toast(friendlyError(error), true);
    return undefined;
  }
};

export const activePack = state => state.packs.find(row => row.id === state.activeId) || state.packs[0];
export const isCoursePack = record => Boolean(record?.id.startsWith('~course:'));
export const courseRecord = (state, manifest) =>
  manifest ? state.packs.find(row => row.id === coursePackId(manifest.id)) ?? null : null;
export const originLabel = record => isCoursePack(record) ? 'Pachet oficial' : 'Pachet personal';
export const visitKey = (record, item) => `${record.id}|${item.id}`;
export const chapterLabel = (pack, id) => pack.curriculum.chapters.find(row => row.id === id)?.label || id;

export function setViewerMode(state, mode) {
  const value = mode === 'fill' ? 'fill' : 'fit';
  if (state.viewerMode === value) return;
  state.viewerMode = value;
  setMeta('viewerMode', value).catch(error => toast(friendlyError(error), true));
}

export function noPack() {
  return el('div', { class: 'empty-state' },
    el('div', { class: 'round-icon' }, icon('book', 25)),
    el('h2', {}, 'Mai întâi, un pachet.'),
    el('p', {}, 'Adaugă materialele tale pentru a începe să studiezi și să exersezi.'),
    el('a', { href: '#library', class: 'button' }, 'Deschide biblioteca'));
}

// An installed pack whose legacy notes cannot be represented stays visible and
// recoverable. Other packs remain usable; only this one explains itself here.
export function packRecovery(record, onExportFull) {
  return el('div', { class: 'empty-state', role: 'alert' },
    el('div', { class: 'round-icon' }, icon('info', 25)),
    el('h2', {}, `„${record.pack.title}” nu poate fi afișat în această versiune.`),
    el('p', {}, 'Materialul instalat este intact, dar notițele lui vechi depășesc spațiul disponibil într-o secțiune. Salvează o copie completă ca să îl recuperezi, apoi reimportă-l.'),
    record.conversionError ? el('p', { class: 'field-help' }, record.conversionError) : null,
    el('div', { class: 'button-row' },
      el('a', { href: '#library', class: 'button secondary' }, 'Alege alt pachet'),
      button('Salvează o copie completă', act(onExportFull), 'button')));
}

export async function listStudyPacks() {
  const records = await listPacks();
  return records.map(record => {
    try {
      return { ...record, originalPack: record.pack, pack: packWithoutAnswerBanks(record.pack), conversionError: null };
    } catch (error) {
      return { ...record, originalPack: record.pack, pack: record.pack, conversionError: error.message };
    }
  });
}

export function preflightConversion(prepared) {
  validatePack(packWithoutAnswerBanks(prepared.pack));
}

export async function filesForPack(record, { prefix = '', preserveLegacy = false, files: assets = null } = {}) {
  const pack = preserveLegacy ? record.originalPack : record.pack;
  const files = [{ name: prefix + 'pack.json', data: JSON.stringify(pack) }];
  if (preserveLegacy && record.bank) files.push({ name: prefix + 'questions.json', data: JSON.stringify(record.bank) });
  for (const asset of assets ?? await packAssets(record)) files.push({ name: prefix + asset.path, data: asset.blob });
  return files;
}

export function jobDialog(title, message) {
  const controller = new AbortController();
  const text = el('p', {}, message);
  const progress = /** @type {HTMLProgressElement} */ (el('progress', { max: '1', value: 0 }));
  let finished = false;
  let locked = false;
  const cancel = /** @type {HTMLButtonElement} */ (button('Anulează', () => { controller.abort(); dialog.close(); }, 'button secondary'));
  const dialog = modal(title, el('div', { class: 'import-progress' }, text, progress), [cancel], { stacked: true });
  const closeHeadBtn = /** @type {HTMLButtonElement} */ (dialog.querySelector('.modal-head button'));
  const onClose = () => { if (!finished && !locked) controller.abort(); };
  const onCancel = event => { if (locked) event.preventDefault(); else controller.abort(); };
  dialog.addEventListener('close', onClose);
  dialog.addEventListener('cancel', onCancel);
  closeHeadBtn.addEventListener('click', () => { if (!locked) controller.abort(); }, { once: true });
  return {
    signal: controller.signal,
    cancel() { if (!locked) controller.abort(); },
    update(value, nextMessage) {
      if (controller.signal.aborted) throw new DOMException('Operație anulată.', 'AbortError');
      progress.value = value;
      if (nextMessage) text.textContent = nextMessage;
    },
    lock() {
      controller.signal.throwIfAborted();
      locked = true;
      cancel.disabled = true;
      closeHeadBtn.disabled = true;
    },
    finish() {
      if (finished) return;
      finished = true;
      dialog.removeEventListener('close', onClose);
      dialog.removeEventListener('cancel', onCancel);
      dialog.close();
    },
  };
}

export function createPackJobs() {
  return createPackJobController({ createDialog: jobDialog });
}

export async function syncSession(state) {
  const stored = await readSession();
  state.session = stored.session;
  state.sessionRevision = stored.revision;
}

export async function reloadLearning(state) {
  [state.progress, state.selfAssessments, state.bookmarks, state.visited] = await Promise.all([
    getMeta('progress', {}),
    getMeta('selfAssessments', {}),
    getMeta('bookmarks', []),
    getMeta('visited', []),
  ]);
}

export { APP_VERSION };
