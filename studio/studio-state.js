import { SECTION_LABELS, searchCatalogue, caseTitle, diagnosisRank } from './lib/core.js';
import { LIMITS, validateFiles, validatePack, parseJSON } from './lib/schema.js';
import { packWithoutAnswerBanks } from './lib/pack-compat.js';
import {
  defaultPackBaseUrl, defaultPackAction, fetchDefaultPackManifest, downloadDefaultPack,
  validateDefaultPackContents,
} from './lib/default-pack.js';
import { archiveJob } from './lib/archive.js';
import { el, button, icon, toast, modal } from './lib/dom.js';
import { requestValue } from './draft-storage.js';

export const officialPackKey = 'officialPack';
export const namingPreferenceKey = 'radioeasy-studio-case-naming';

export const skipDeleteKeys = {
  case: 'radioeasy-studio-skip-delete',
  chapter: 'radioeasy-studio-skip-chapter-delete',
  scope: 'radioeasy-studio-skip-scope-delete',
  diagnosis: 'radioeasy-studio-skip-diagnosis-delete',
  image: 'radioeasy-studio-skip-image-delete',
  draft: 'radioeasy-studio-skip-draft-delete',
  rename: 'radioeasy-studio-skip-rename',
};

export const uid = prefix => prefix + '-' + crypto.randomUUID();
export const act = fn => async event => {
  try { return await fn(event); }
  catch (error) { toast(error.message || 'Operația nu a putut fi finalizată.', true); return undefined; }
};

export function txDone(tx) {
  return new Promise((resolve, reject) => {
    tx.oncomplete = resolve;
    tx.onabort = () => reject(tx.error || new Error('Salvarea a eșuat.'));
    tx.onerror = () => {};
  });
}

export function projectFromRecord(record) {
  const files = new Map(record.files.map(({ path, blob }) => [path, blob]));
  try {
    return {
      id: record.id,
      source: record.source,
      storageToken: record.storageToken,
      legacy: Boolean(record.migrationError),
      savedFiles: record.storageToken ? new Map(files) : new Map(),
      pack: packWithoutAnswerBanks(record.pack),
      files,
      conversionError: null,
    };
  } catch (error) {
    return {
      id: record.id,
      source: record.source,
      storageToken: record.storageToken,
      legacy: Boolean(record.migrationError),
      savedFiles: record.storageToken ? new Map(files) : new Map(),
      pack: record.pack,
      files,
      conversionError: error.message,
    };
  }
}

export function sanitiseForExport(pack) {
  const referencedComparisons = new Set();
  for (const item of pack.cases) {
    const validTargets = new Map(pack.cases.map(row => [row.id, new Set(row.images.map(image => image.id))]));
    for (const row of item.comparisons || []) {
      if (validTargets.get(row.caseId)?.has(row.imageId)) referencedComparisons.add(`${row.caseId}|${row.imageId}`);
    }
  }
  for (const item of pack.cases) {
    item.images = item.images.filter(image => image.role !== 'comparison' || referencedComparisons.has(`${item.id}|${image.id}`));
  }
  const caseIndex = new Map(pack.cases.map(row => [row.id, new Set(row.images.map(image => image.id))]));
  for (const item of pack.cases) {
    const validImages = caseIndex.get(item.id);
    const referenced = new Set((item.annotations || []).filter(row => validImages.has(row.imageId)).map(row => row.itemId));
    for (const section of item.sections) {
      section.items = section.items.filter(row => row.text.trim() || referenced.has(row.id));
      section.status = section.items.length ? 'present' : 'missing';
    }
    const itemIds = new Set(item.sections.flatMap(section => section.items.map(row => row.id)));
    item.annotations = (item.annotations || []).filter(row => validImages.has(row.imageId) && itemIds.has(row.itemId));
    const comparisons = (item.comparisons || []).filter(row => caseIndex.get(row.caseId)?.has(row.imageId));
    if (pack.version === 2 || comparisons.length) item.comparisons = comparisons;
    else delete item.comparisons;
    const differentials = item.sections.find(section => section.id === 'differentials');
    for (const row of differentials?.items || []) {
      if (row.targetCaseId && (!caseIndex.has(row.targetCaseId) || row.targetCaseId === item.id)) delete row.targetCaseId;
    }
    const presentSections = item.sections.filter(section => section.items.length);
    item.completeness = Object.keys(SECTION_LABELS).every(id => presentSections.some(section => section.id === id))
      ? 'full'
      : presentSections.length > 0 && presentSections.every(section => section.id === 'diagnosis')
        ? 'diagnosis-only'
        : 'partial';
    if (item.comparisons?.length || item.images.some(image => image.role === 'comparison') ||
      item.annotations.some(row => row.style || row.shape === 'polyline') ||
      differentials?.items.some(row => row.targetCaseId)) pack.version = 2;
  }
}

export function archiveJson(data) {
  if (data.byteLength > LIMITS.json) throw new Error('Fișierul JSON depășește limita de 3 MiB.');
  return parseJSON(new TextDecoder('utf-8', { fatal: true }).decode(data));
}

export function caseNaming(editorPreferences) {
  editorPreferences.naming ??= { mode: 'prefix', prefix: 'Cazul' };
  return editorPreferences.naming;
}

export function saveCaseNaming(editorPreferences) {
  try { localStorage.setItem(namingPreferenceKey, JSON.stringify(caseNaming(editorPreferences))); } catch {}
}

export function loadCaseNaming(editorPreferences) {
  try {
    const saved = JSON.parse(localStorage.getItem(namingPreferenceKey) || 'null');
    if (saved && typeof saved === 'object') {
      editorPreferences.naming = {
        mode: saved.mode === 'diagnosis' ? 'diagnosis' : 'prefix',
        prefix: typeof saved.prefix === 'string' && saved.prefix.trim() ? saved.prefix : 'Cazul',
      };
    }
  } catch {}
}

export function placeholderTitle(draft, editorPreferences, item) {
  const index = draft.pack.cases.indexOf(item);
  if (index < 0) return false;
  const number = String(index + 1).padStart(2, '0');
  const prefixes = new Set([caseNaming(editorPreferences).prefix.trim() || 'Cazul', 'Cazul']);
  return [...prefixes].some(prefix => item.title === `${prefix} ${number}` ||
    (item.title.startsWith(`${prefix} `) && /^\d{2,}$/.test(item.title.slice(prefix.length + 1))));
}

export function renameCaseByDiagnosis(draft, editorPreferences, item) {
  const diagnosis = draft.pack.diagnoses.find(row => row.id === item.diagnosisIds[0]);
  if (!diagnosis || !placeholderTitle(draft, editorPreferences, item)) return;
  item.title = caseTitle(diagnosis, diagnosisRank(draft.pack.cases, item));
}

export function diagnosisGroups(pack, query = '') {
  const { diagnoses, curriculum: { chapters } } = pack;
  const chapterIds = new Set(chapters.map(chapter => chapter.id));
  const ungrouped = new Map();
  const entries = diagnoses.map(diagnosis => {
    if (diagnosis.chapterIds?.some(id => chapterIds.has(id))) return diagnosis;
    ungrouped.set(diagnosis.id, diagnosis);
    return { ...diagnosis, chapterIds: [''] };
  });
  if (!ungrouped.size) return searchCatalogue(diagnoses, chapters, query);
  const groups = searchCatalogue(entries, [...chapters, { id: '', label: 'Fără capitol' }], query);
  const fallback = groups.find(group => group.id === '');
  if (fallback) fallback.items = fallback.items.map(diagnosis => ungrouped.get(diagnosis.id));
  return groups;
}

export function confirmDestructive({ key, title, message, label, iconName = 'trash', stacked = false }) {
  return new Promise(resolve => {
    let skip = false;
    try { skip = localStorage.getItem(key) === 'off'; } catch {}
    if (skip) { resolve(true); return; }
    let answer = false;
    let settled = false;
    const finish = result => {
      if (settled) return;
      settled = true;
      resolve(result);
    };
    const box = /** @type {HTMLInputElement} */ (el('input', { type: 'checkbox' }));
    const dialog = modal(title,
      el('div', { class: 'studio-confirm' }, el('p', {}, message),
        el('label', { class: 'studio-confirm-skip' }, box, el('span', {}, 'Nu mai afișa acest mesaj'))),
      [
        button('Renunță', () => dialog.close(), 'button ghost'),
        button([icon(iconName, 15), label], () => {
          answer = true;
          try { localStorage.setItem(key, box.checked ? 'off' : 'on'); } catch {}
          dialog.close();
        }, `button ${iconName === 'trash' ? 'danger' : 'secondary'}`),
      ], { stacked, onDispose: () => finish(answer) });
    dialog.addEventListener('close', () => finish(answer), { once: true });
  });
}

export async function storedOfficialPack(db) {
  return await requestValue(db.transaction('meta').objectStore('meta').get(officialPackKey)) ?? null;
}

export function courseSummary(record) {
  if (!record) return null;
  const { id, revision, title } = record.pack;
  return { pack: { id, revision, title }, hostedSha256: record.hostedSha256 };
}

export async function officialSummary(db) {
  const meta = db.transaction('meta', 'readwrite').objectStore('meta');
  const summary = await requestValue(meta.get('officialSummary'));
  if (summary !== undefined) return summary;
  const legacy = courseSummary(await requestValue(meta.get(officialPackKey)));
  meta.put(legacy, 'officialSummary');
  return legacy;
}

export async function checkCoursePack(db, getOfficialPack, setOfficialPack, { installIfMissing = true } = {}) {
  const base = defaultPackBaseUrl(location.href);
  const [manifest, installed] = await Promise.all([fetchDefaultPackManifest(base), officialSummary(db)]);
  setOfficialPack(installed);
  if (!manifest) return 'Pachetul de curs nu este disponibil pentru descărcare.';
  const needed = defaultPackAction(manifest, getOfficialPack());
  if (!needed) return 'Pachetul de curs este la zi.';
  if (needed === 'install' && !installIfMissing) return `Pachetul de curs (${manifest.revision}) este disponibil pentru descărcare.`;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 120000);
  let file;
  try { file = await downloadDefaultPack(base, manifest, controller.signal); }
  finally { clearTimeout(timer); }
  const { files } = await archiveJob('read', { file });
  const prepared = await validateFiles(files);
  validateDefaultPackContents(prepared.pack, manifest);
  validatePack(packWithoutAnswerBanks(prepared.pack));

  const tx = db.transaction('meta', 'readwrite');
  const done = txDone(tx);
  const meta = tx.objectStore('meta');
  const current = await requestValue(meta.get('officialSummary'));
  const action = defaultPackAction(manifest, current);
  const next = action ? { pack: prepared.pack, files: prepared.blobs, hostedSha256: manifest.sha256 } : current;
  if (action) {
    meta.put(next, officialPackKey);
    meta.put(courseSummary(next), 'officialSummary');
  }
  await done;
  setOfficialPack(courseSummary(next));
  if (!action) return 'Pachetul de curs este la zi.';
  return action === 'update'
    ? `Pachetul de curs a fost actualizat la versiunea ${manifest.revision}.`
    : `Pachetul de curs, versiunea ${manifest.revision}, a fost descărcat.`;
}
