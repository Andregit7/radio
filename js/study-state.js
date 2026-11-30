import { APP_VERSION } from './core.js';
import { validatePack, coursePackId } from './schema.js';
import { listPacks, packAssets, getMeta, setMeta, readSession } from './storage.js';
import { packWithoutAnswerBanks } from './pack-compat.js';
import { el, button, icon, toast, modal } from './dom.js';
import { createPackJobController } from './pack-job.js';

export const SESSION_VERSION = 2;

// A session is hand-editable and survives across app versions, so boot must not
// assume its shape. Returning a reason also keeps the check testable.
export function sessionProblem(session) {
  if (!session || typeof session !== 'object') return 'missing';
  if (session.version !== SESSION_VERSION) return 'version';
  if (typeof session.packId !== 'string' || typeof session.revision !== 'string') return 'identity';
  if (session.mode !== 'review' && session.mode !== 'exam') return 'mode';
  if (!Array.isArray(session.questions) || !session.questions.length) return 'questions';
  if (!session.questions.every(q => q && typeof q.id === 'string' && typeof q.caseId === 'string' && typeof q.kind === 'string')) return 'question';
  if (!Array.isArray(session.answers)) return 'answers';
  if (!Number.isInteger(session.index) || session.index < 0 || session.index >= session.questions.length) return 'index';
  if (typeof session.finished !== 'boolean') return 'finished';
  return null;
}

export function sameSessionContent(a, b) {
  if (!a || !b) return a === b;
  if (a.index !== b.index || a.questions.length !== b.questions.length) return false;
  return a.questions.every((q, index) => {
    const other = b.questions[index];
    return q.id === other.id && q.caseId === other.caseId && q.kind === other.kind &&
      q.noteDigest === other.noteDigest && q.diagnosisReference === other.diagnosisReference &&
      JSON.stringify(q.referenceNotes ?? null) === JSON.stringify(other.referenceNotes ?? null);
  });
}

// Drop only the questions whose case no longer exists, preserving the answers
// and the current position for the questions that survive.
export function reconcileSession(session, questions) {
  if (!session) return null;
  const byKey = new Map(questions.map(q => [`${q.kind}|${q.caseId}|${q.id}`, q]));
  const kept = [], answers = [];
  let index = 0;
  session.questions.forEach((q, original) => {
    const match = byKey.get(`${q.kind}|${q.caseId}|${q.id}`);
    if (!match) return;
    if (original < session.index) index++;
    kept.push({ ...q, ...(match.diagnosisReference ? { diagnosisReference: match.diagnosisReference } : {}), ...(match.referenceNotes ? { referenceNotes: match.referenceNotes } : {}),
      ...(match.noteDigest ? { noteDigest: match.noteDigest } : {}) });
    answers.push(session.answers[original] ?? null);
  });
  if (!kept.length) return null;
  return { ...session, questions: kept, answers, index: Math.min(index, kept.length - 1) };
}

export const DUE_LABEL = 'De repetat acum';
export const DUE_INFO = {
  title: 'Ce înseamnă „De repetat acum”',
  text: 'Exerciții (Diagnostic / Interpretare completă) deja făcute care ar trebui repetate pentru a nu uita materia. La Diagnostic contează dacă ai ales «Corect» sau «De revăzut»; la Interpretare completă, cazul intră la «De revăzut» dacă media notelor tale este sub pragul ales de tine. Un rezultat «De revăzut» revine în 10 minute și resetează seria; un rezultat reușit crește intervalul: una = 1 zi, două = 3 zile, apoi se dublează (6, 12, 24, 48), până la 90 de zile.',
};
export const VERIFIED_INFO = {
  title: 'Ce înseamnă „cazuri de verificat”',
  text: 'Exerciții la care ai răspuns, dar încă nu ai comparat răspunsul cu explicația. Deschide cazul și salvează verificarea pentru ca rezultatul să intre în statistici.\n\nCazurile sărite nu sunt numărate.',
};

export const METHOD_COPY = Object.freeze({
  catalogue: 'Scrii diagnosticul și îl verifici comparându-l cu răspunsul de referință.',
  interpretation: 'Interpretezi radiografia, îți dai o notă de la 0 la 10 pentru fiecare punct și alegi pragul de promovare.',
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
    interpretationTarget: 8,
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

export function activeSelectionAfterInstall(previous, activeId, courseId) {
  // Updating the course keeps the current selection. A first install selects the
  // course only when the student has no active pack of their own.
  return previous || activeId ? null : courseId;
}

export function createPackJobs(options = {}) {
  return createPackJobController({ createDialog: jobDialog, ...options });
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
