import { caseCount, dateLabel, bytesLabel } from './core.js';
import {
  LIMITS, ARCHIVE_LIMIT_LABEL, parseJSON, requireThat, validateFiles, safePath, coursePackId, studyBackupPacks,
} from './schema.js';
import {
  getMeta, setMeta, installPacks, removePack, learningSnapshot, learningVersion, validateLearning,
  restoreLearningFile, clearLearning, restoreStudyBackup, coherentBackup,
} from './storage.js';
import { archiveJob } from './archive.js';
import { el, button, icon, badge, toast, modal } from './dom.js';
import {
  defaultPackAction, defaultPackBaseUrl, downloadDefaultPack, fetchDefaultPackManifest,
  validateDefaultPackContents,
} from './default-pack.js';
import { activeBuildId, latestRelease } from './sw-client.js';
import {
  activePack, isCoursePack, courseRecord, originLabel, act, friendlyError,
  listStudyPacks, preflightConversion, filesForPack, syncSession, reloadLearning,
  activeSelectionAfterInstall,
} from './study-state.js';
import { heading } from './study-ui.js';

let defaultPackRequest = 0;

export function updateCheckLabel(state) {
  return state.updateChecking ? 'Se verifică…' : 'Verifică actualizări';
}

export function refreshUpdateControls(state) {
  for (const node of document.querySelectorAll('.update-check')) {
    /** @type {HTMLButtonElement} */ (node).disabled = state.updateChecking;
    const label = node.querySelector('span');
    if (label) label.textContent = updateCheckLabel(state);
  }
  for (const node of document.querySelectorAll('.default-pack-action')) {
    /** @type {HTMLButtonElement} */ (node).disabled = state.updateChecking;
  }
}

function download(blob, name) {
  const url = URL.createObjectURL(blob);
  const a = el('a', { href: url, download: name });
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 30_000);
}

async function recordExport(state, render) {
  await setMeta('lastExportAt', Date.now());
  toast('Copia a fost descărcată. Păstreaz-o într-un loc sigur.');
  if (state.route === 'settings') await render();
}

export async function exportProgress(ctx) {
  const { state, packJobs, render } = ctx;
  const job = packJobs.begin('Se exportă progresul', 'Se citesc rezultatele și cazurile salvate.');
  if (!job) return;
  try {
    const snapshot = await learningSnapshot(state.packs);
    validateLearning(snapshot);
    const text = JSON.stringify(snapshot);
    requireThat(new TextEncoder().encode(text).byteLength <= LIMITS.json,
      `Backupul de progres depășește limita de ${bytesLabel(LIMITS.json)} și nu ar putea fi restaurat.`);
    job.lock();
    download(new Blob([text], { type: 'application/json' }),
      `radioeasy-progres-${new Date().toISOString().slice(0, 10)}.json`);
    await recordExport(state, render);
  } catch (error) {
    if (error.name !== 'AbortError') throw error;
  } finally {
    packJobs.end(job);
  }
}

export async function exportPack(ctx, record) {
  const { packJobs } = ctx;
  const job = packJobs.begin('Se pregătește pachetul', 'Imaginile și explicațiile sunt împachetate pe acest dispozitiv.');
  if (!job) return;
  try {
    const files = await filesForPack(record);
    const result = await archiveJob('write', { files }, p => job.update(p), job.signal);
    job.lock();
    const safeName = record.pack.id.replace(/[:/\\]/g, '-');
    download(result.blob, `${safeName}-${record.pack.revision}.study.zip`);
    toast('Exportul pachetului a fost pornit.');
  } catch (error) {
    if (error.name !== 'AbortError') throw error;
  } finally {
    packJobs.end(job);
  }
}

export async function exportFull(ctx) {
  const { state, packJobs, render } = ctx;
  const job = packJobs.begin('Se pregătește copia completă', 'Materialele și progresul sunt citite local.');
  if (!job) return;
  try {
    job.update(.05, 'Se citesc materialele și progresul…');
    const snapshot = await coherentBackup();
    const files = [];
    const packFolders = [];
    for (const [i, row] of snapshot.packs.entries()) {
      const folder = `packs/${String(i).padStart(3, '0')}/`;
      const record = { ...row.record, originalPack: row.record.pack, pack: row.record.pack };
      packFolders.push({ folder, id: record.id, packId: record.originalPack.id, revision: record.originalPack.revision });
      files.push(...await filesForPack(record, { prefix: folder, preserveLegacy: true, files: row.files }));
      job.update(.05 + (i + 1) / snapshot.packs.length * .2);
    }
    const progress = snapshot.learning.progress;
    const selfAssessments = snapshot.learning.selfAssessments;
    const backup = {
      format: 'radiology-learning-backup', version: learningVersion(progress, selfAssessments), createdAt: Date.now(),
      packs: snapshot.packs.map(row => ({ id: row.record.id, revision: row.record.pack.revision })),
      progress, selfAssessments, bookmarks: snapshot.learning.bookmarks, visited: snapshot.learning.visited, packFolders,
    };
    validateLearning(backup);
    const backupText = JSON.stringify(backup);
    requireThat(new TextEncoder().encode(backupText).byteLength <= LIMITS.json,
      `Progresul depășește limita de ${bytesLabel(LIMITS.json)} pentru un backup care poate fi restaurat.`);
    files.unshift({ name: 'backup.json', data: backupText });
    const result = await archiveJob('write', { files }, p => job.update(.25 + p * .75, 'Se scrie arhiva de backup…'), job.signal);
    job.lock();
    download(result.blob, `radioeasy-backup-complet-${new Date().toISOString().slice(0, 10)}.zip`);
    await recordExport(state, render);
  } catch (error) {
    if (error.name !== 'AbortError') throw error;
  } finally {
    packJobs.end(job);
  }
}

function confirmReplace(prepared, existing, job) {
  return new Promise(resolve => {
    let settled = false;
    const confirm = /** @type {HTMLButtonElement} */ (button('Înlocuiește', () => { confirm.disabled = true; settled = true; dialog.close(); resolve(true); }));
    const dialog = modal('Înlocuiește pachetul?',
      el('p', { class: 'modal-body' }, `${prepared.pack.title}, versiunea ${prepared.pack.revision}, conține ${caseCount(prepared.pack.cases.length)}. Va înlocui versiunea ${existing.pack.revision}. Progresul compatibil și cazurile salvate rămân păstrate.`),
      [button('Renunță', () => job.cancel(), 'button secondary'), confirm],
      { stacked: true });
    const cancelled = () => { dialog.close(); resolve(false); };
    dialog.addEventListener('cancel', () => job.cancel(), { once: true });
    dialog.querySelector('.modal-head button').addEventListener('click', () => job.cancel(), { once: true });
    job.signal.addEventListener('abort', cancelled, { once: true });
    dialog.addEventListener('close', () => {
      job.signal.removeEventListener('abort', cancelled);
      if (!settled) resolve(false);
    }, { once: true });
  });
}

async function commitPack(ctx, prepared, expectedToken = null) {
  const { state, render } = ctx;
  preflightConversion(prepared);
  await installPacks([prepared], null, null, { expectedToken, select: prepared.pack.id });
  state.packs = await listStudyPacks();
  state.activeId = prepared.pack.id;
  await syncSession(state);
  await reloadLearning(state);
  state.chapter = 'all';
  state.page = 0;
  state.query = '';
  state.onlyBookmarks = false;
  location.hash = 'library';
  await render();
  toast(`Pachet disponibil pe dispozitiv: ${caseCount(prepared.pack.cases.length)}.`);
}

export async function importPackFile(ctx, file, owner = undefined) {
  const { state, packJobs } = ctx;
  const job = owner || packJobs.begin('Se importă pachetul', 'Se verifică arhiva și imaginile…');
  if (!job) return;
  try {
    requireThat(file.size <= LIMITS.archive, `Pachetul depășește limita de ${ARCHIVE_LIMIT_LABEL}. Împarte colecția în pachete mai mici.`);
    const result = await archiveJob('read', { file }, p => job.update(p * .45), job.signal);
    const prepared = await validateFiles(result.files, p => job.update(.45 + p * .5, 'Se verifică integritatea imaginilor…'));
    job.update(.94, 'Se pregătesc notițele pentru citire…');
    preflightConversion(prepared);
    job.update(.95, 'Se salvează pachetul pe dispozitiv…');
    const existing = state.packs.find(row => row.id === prepared.pack.id);
    let expectedToken = null;
    if (existing) {
      expectedToken = existing.token;
      if (state.session?.packId === existing.id && !state.session.finished) {
        throw new Error('Încheie sesiunea acestui pachet înainte de a-l înlocui. Răspunsurile tale sunt păstrate.');
      }
      job.update(.95, 'Aștept confirmarea înlocuirii…');
      if (!await confirmReplace(prepared, existing, job)) return;
    }
    job.lock();
    await commitPack(ctx, prepared, expectedToken);
  } catch (error) {
    if (error.name !== 'AbortError') throw error;
  } finally {
    packJobs.end(job);
  }
}

export async function restoreBackup(ctx, file, owner = undefined) {
  const { state, packJobs, render } = ctx;
  const job = owner || packJobs.begin('Se restaurează copia', 'Se verifică fișierul de backup.');
  if (!job) return;
  try {
    if (file.name.toLowerCase().endsWith('.json')) {
      await restoreLearningFile(file, () => job.lock());
      await reloadLearning(state);
      await render();
      toast('Progresul și cazurile salvate au fost restaurate.');
      return;
    }
    requireThat(file.size <= LIMITS.archive, `Backupul depășește limita de ${ARCHIVE_LIMIT_LABEL}.`);
    const result = await archiveJob('read', { file }, p => job.update(p * .4), job.signal);
    const files = new Map(result.files.map(f => [f.name, f.data]));
    requireThat(files.has('backup.json'), 'Acesta este un pachet de studiu. Folosește „Importă pachet” din Bibliotecă.');
    let raw;
    try { raw = parseJSON(new TextDecoder('utf-8', { fatal: true }).decode(files.get('backup.json'))); }
    catch { throw new Error('backup.json nu este un fișier text UTF-8 valid.'); }
    const incoming = validateLearning(raw);
    const entries = studyBackupPacks(raw, files);
    for (const [i, entry] of entries.entries()) {
      entry.prepared = await validateFiles(entry.files, p => job.update(.4 + (i + p) / Math.max(1, entries.length) * .5));
      requireThat(entry.prepared.pack.id === entry.packId && entry.prepared.pack.revision === entry.revision,
        'Identificare de pachet contradictorie în backup.');
    }
    job.update(.95, 'Se salvează toate datele…');
    job.lock();
    const outcome = await restoreStudyBackup(entries, incoming, preflightConversion);
    state.packs = await listStudyPacks();
    if (outcome) state.activeId = outcome.activeId;
    await syncSession(state);
    await reloadLearning(state);
    await render();
    toast('Materialele și progresul au fost restaurate.');
  } catch (error) {
    if (error.name !== 'AbortError') throw error;
  } finally {
    packJobs.end(job);
  }
}

function confirmRemove(ctx, record) {
  const { state, packJobs, render } = ctx;
  modal('Elimini materialul de pe acest dispozitiv?',
    el('p', { class: 'modal-body' }, `Imaginile și explicațiile din „${record.pack.title}” vor fi eliminate. Progresul și cazurile salvate rămân păstrate pentru o eventuală reimportare. Exportă pachetul sau o copie completă înainte, dacă nu ai altă copie.`), [
      button('Renunță', () => /** @type {HTMLDialogElement} */ (document.getElementById('modal')).close(), 'button secondary'),
      button('Elimină materialul', act(async event => {
        if (packJobs.current) return;
        const action = /** @type {HTMLButtonElement} */ (event.currentTarget);
        action.disabled = true;
        try {
          const previousActive = activePack(state)?.id;
          await removePack(record, record.token);
          state.packs = await listStudyPacks();
          state.activeId = await getMeta('activeId');
          if (previousActive !== activePack(state)?.id) {
            state.page = 0;
            state.chapter = 'all';
            state.query = '';
            state.onlyBookmarks = false;
          }
          if (state.session?.packId === record.id) await syncSession(state);
          /** @type {HTMLDialogElement} */ (document.getElementById('modal')).close();
          await render();
          toast('Material eliminat. Progresul a fost păstrat.');
        } finally { action.disabled = false; }
      }), 'button danger'),
    ]);
}

function confirmResetLearning(ctx) {
  const { state, packJobs, render } = ctx;
  modal('Resetezi progresul?', el('div', { class: 'modal-body' },
    el('p', {}, 'Se șterg răspunsurile, autoevaluările, istoricul cazurilor citite sau exersate și sesiunea în curs.'),
    el('p', {}, 'Materialele instalate și cazurile salvate rămân pe dispozitiv. Progresul poate fi recuperat doar dintr-o copie de siguranță.')), [
    button('Renunță', () => /** @type {HTMLDialogElement} */ (document.getElementById('modal')).close(), 'button secondary'),
    button('Resetează progresul', act(async () => {
      if (packJobs.current) return;
      state.sessionRevision = await clearLearning();
      state.progress = {};
      state.selfAssessments = {};
      state.visited = [];
      state.session = null;
      /** @type {HTMLDialogElement} */ (document.getElementById('modal')).close();
      toast('Progresul a fost resetat.');
      await render();
    }), 'button danger'),
  ]);
}

export async function loadStarter(ctx) {
  const { state, packJobs } = ctx;
  requireThat(state.starter && safePath(state.starter.path) && state.starter.path.startsWith('packs/'), 'Pachetul de curs nu este configurat.');
  const job = packJobs.begin('Se descarcă pachetul', 'Se citesc materialele de curs.');
  if (!job) return;
  try {
    const response = await fetch(new URL(state.starter.path, document.baseURI), { signal: job.signal });
    requireThat(response.ok, 'Pachetul de curs nu poate fi descărcat. Importă fișierul ZIP original.');
    await importPackFile(ctx, new File([await response.blob()], 'radiografii-explicate.study.zip'), job);
  } catch (error) {
    if (error.name !== 'AbortError') throw error;
  } finally {
    packJobs.end(job);
  }
}

export async function refreshDefaultPack(state) {
  const request = ++defaultPackRequest;
  const manifest = await fetchDefaultPackManifest(defaultPackBaseUrl(location.href));
  if (request === defaultPackRequest) state.defaultPack = manifest;
  return state.defaultPack;
}

function courseSessionOpen(state, id) {
  return state.session?.packId === id && !state.session.finished;
}

async function loadDefaultPack(ctx, manifest, previous, owner = undefined) {
  const { state, packJobs, render } = ctx;
  const job = owner || packJobs.begin(
    previous ? 'Se actualizează pachetul de curs' : 'Se descarcă pachetul de curs',
    `${manifest.title} · ${bytesLabel(manifest.bytes)}`);
  if (!job) return;
  const base = defaultPackBaseUrl(location.href);
  try {
    const file = await downloadDefaultPack(base, manifest, job.signal, p => job.update(p * .55));
    const result = await archiveJob('read', { file }, p => job.update(.55 + p * .2, 'Se verifică arhiva.'), job.signal);
    const prepared = await validateFiles(result.files, p => job.update(.75 + p * .2, 'Se verifică integritatea imaginilor.'));
    validateDefaultPackContents(prepared.pack, manifest);
    preflightConversion(prepared);
    job.update(.95, 'Se salvează pachetul pe dispozitiv.');
    job.lock();
    await installPacks([prepared], null, { expectedToken: previous?.token ?? null, sha256: manifest.sha256 },
      { select: activeSelectionAfterInstall(previous, state.activeId, coursePackId(manifest.id)) });
    state.packs = await listStudyPacks();
    state.activeId = (await getMeta('activeId')) ?? state.packs[0]?.id ?? null;
    await syncSession(state);
    await reloadLearning(state);
    if (!previous) {
      state.page = 0;
      state.chapter = 'all';
      state.query = '';
      state.onlyBookmarks = false;
      if (state.route !== 'library') location.hash = 'library';
    }
    await render();
    toast(previous ? `${manifest.title} a fost actualizat la versiunea ${manifest.revision}.`
      : `Pachet disponibil pe dispozitiv: ${caseCount(manifest.cases)}.`);
  } catch (error) {
    if (error.name !== 'AbortError') throw error;
  } finally {
    if (!owner) packJobs.end(job);
  }
}

export async function offerDefaultPack(ctx, manifest, owner = undefined) {
  const { state } = ctx;
  const previous = courseRecord(state, manifest);
  const action = defaultPackAction(manifest, previous);
  if (!action) return;
  if (courseSessionOpen(state, coursePackId(manifest.id))) {
    toast('Încheie sesiunea pachetului de curs înainte de actualizare.');
    return;
  }
  await loadDefaultPack(ctx, manifest, previous, owner);
}

export async function checkForUpdates(ctx) {
  const { state, packJobs, sw, render } = ctx;
  if (state.updateChecking) return;
  const job = packJobs.begin('Verifică actualizări', 'Se verifică aplicația și pachetul de curs.');
  if (!job) return;
  state.updateChecking = true;
  refreshUpdateControls(state);
  try {
    const [appResult, packResult] = await Promise.allSettled([sw.checkAppUpdate(), refreshDefaultPack(state)]);
    job.signal.throwIfAborted();
    const manifest = packResult.status === 'fulfilled' ? packResult.value : null;
    const record = courseRecord(state, manifest);
    const action = defaultPackAction(manifest, record);
    let packError = packResult.status === 'rejected' ? packResult.reason : null;
    if (action === 'update') {
      try { await offerDefaultPack(ctx, manifest, job); }
      catch (error) { packError = error; }
    }
    job.signal.throwIfAborted();
    if (appResult.status === 'fulfilled' && (appResult.value === 'waiting' || appResult.value === 'reload')) {
      if (state.session && !state.session.finished) {
        toast('Poți actualiza aplicația după ce închei sesiunea.');
        await render();
      } else if (appResult.value === 'waiting') {
        toast('Se actualizează aplicația.');
        await sw.activateUpdate();
      } else if (navigator.onLine) {
        await sw.forceRefresh();
      } else {
        toast('Reconectează-te la internet și încearcă din nou.', true);
      }
      return;
    }
    if (state.route === 'library' || state.route === 'settings') await render();
    if (packError) { toast(friendlyError(packError), true); return; }
    if (appResult.status === 'rejected') { toast('Nu am putut verifica aplicația. Verifică conexiunea și încearcă din nou.', true); return; }
    if (action === 'update') return;
    const status = appResult.status === 'fulfilled' ? appResult.value : null;
    if (status === 'unavailable') toast('Verificarea aplicației nu este disponibilă în acest browser.', true);
    else if (status === 'unknown') toast('Nu am putut identifica versiunea instalată. Reîncarcă pagina și încearcă din nou.', true);
    else if (status === 'offline') toast('Reconectează-te la internet și încearcă din nou.', true);
    else if (status === 'uncontrolled') toast('Aplicația nu rulează încă din memoria offline. Reîncarcă pagina o dată, apoi verifică din nou.', true);
    else if (action === 'install') toast('Pachetul oficial de curs este disponibil pentru descărcare în Bibliotecă.');
    else toast('Ai deja cele mai recente versiuni.');
  } catch (error) {
    if (error.name !== 'AbortError') throw error;
  } finally {
    packJobs.end(job);
    state.updateChecking = false;
    refreshUpdateControls(state);
  }
}

export async function renderSettings(ctx, main, token, isCurrentRender) {
  const { state, sw, render, onPickBackup } = ctx;
  main.append(heading('Date & instalare', 'Copie de siguranță, instalare și materiale.'));
  const installedPack = state.packs.find(row => isCoursePack(row));
  const lastExportValue = el('strong', {}, 'Se verifică…');
  const buildValue = el('strong', {}, 'Se inițializează');
  const latestValue = el('strong', {}, 'Se verifică…');
  const latestPackValue = el('strong', {}, state.defaultPack ? `versiunea ${state.defaultPack.revision}` : 'Se verifică…');

  const backup = el('section', { class: 'settings-card' }, el('h2', {}, icon('download', 19), 'Copie de siguranță'),
    el('p', {}, 'Salvează progresul într-un fișier. Pentru imagini și explicații, folosește copia completă.'),
    el('div', { class: 'detail-row' }, el('span', {}, 'Ultima copie'), lastExportValue),
    el('div', { class: 'detail-row' }, el('span', {}, 'Build activ'), buildValue),
    el('div', { class: 'detail-row' }, el('span', {}, 'Ultimul build publicat'), latestValue),
    el('div', { class: 'detail-row' }, el('span', {}, 'Pachet de curs instalat'), el('strong', {}, installedPack ? `versiunea ${installedPack.pack.revision}` : 'Neinstalat')),
    el('div', { class: 'detail-row' }, el('span', {}, 'Ultimul pachet publicat'), latestPackValue),
    el('div', { class: 'button-row' },
      button([icon('download', 15), 'Salvează progresul'], act(() => exportProgress(ctx))),
      button('Salvează tot, cu imagini', act(() => exportFull(ctx)), 'button secondary', { disabled: !state.packs.length })),
    el('div', { class: 'button-row' }, button([icon('upload', 15), 'Restaurează dintr-o copie'], () => onPickBackup(), 'button ghost')),
    el('p', { class: 'field-help' }, 'Fișierul de progres nu include imaginile. Copia completă le include.'));

  const install = el('section', { class: 'settings-card' }, el('h2', {}, icon('plus', 19), 'Instalează RadioEasy'),
    el('p', {}, 'Deschide linkul direct în browser, apoi adaugă aplicația. Importă materialele din aplicația instalată pentru a păstra studiul în același loc.'),
    button([icon('refresh', 15), el('span', { 'aria-live': 'polite' }, updateCheckLabel(state))],
      act(() => checkForUpdates(ctx)), 'button secondary update-check', { disabled: state.updateChecking }),
    button('Reîncarcă forțat', act(async () => {
      if (state.session && !state.session.finished) { toast('Încheie sesiunea înainte de repararea actualizării.', true); return; }
      if (!navigator.onLine) { toast('Conectează-te la internet înainte de reparare.', true); return; }
      await sw.forceRefresh();
    }), 'button ghost', { title: 'Resetează workerul și reîncarcă din rețea; materialele și progresul rămân salvate' }),
    el('p', { class: 'field-help' }, 'Verifică aplicația și pachetul de curs. Actualizările păstrează materialele și progresul compatibil.'),
    state.prompt ? button('Instalează aplicația', act(async () => { await state.prompt.prompt(); state.prompt = null; await render(); })) : null,
    el('ol', { class: 'install-steps' },
      el('li', {}, 'iPhone / iPad: Safari → Partajează → Adaugă pe ecranul principal.'),
      el('li', {}, 'Android: Chrome → meniu → Instalează / Adaugă pe ecranul principal.'),
      el('li', {}, 'Windows: Chrome sau Edge → pictograma de instalare din bara de adrese.'),
      el('li', {}, 'macOS: Safari → Fișier → Adaugă în Dock; sau instalare din Chrome/Edge.')),
    el('details', { class: 'help-details' }, el('summary', {}, 'Ai deschis linkul din Discord sau altă aplicație?'),
      el('p', {}, 'Deschide meniul linkului și alege Safari sau Chrome. Dacă opțiunea lipsește, copiază linkul și lipește-l în browser.')));

  const privacy = el('section', { class: 'settings-card' }, el('h2', {}, icon('shield', 19), 'Datele rămân pe dispozitiv'),
    el('p', {}, 'Fără cont, reclame sau trimiterea materialelor către un server. Materialele, răspunsurile și progresul sunt salvate local.'));
  const reset = el('section', { class: 'settings-card' }, el('h2', {}, icon('refresh', 19), 'Resetează progresul'),
    el('p', {}, 'Șterge răspunsurile, autoevaluările și istoricul cazurilor parcurse. Materialele instalate și cazurile salvate rămân pe dispozitiv.'),
    el('div', { class: 'button-row' }, button('Resetează progresul', () => confirmResetLearning(ctx), 'button danger')));

  const packs = el('section', { class: 'settings-card full' }, el('h2', {}, icon('book', 19), 'Materiale pe acest dispozitiv'));
  if (!state.packs.length) packs.append(el('p', {}, 'Niciun material importat încă.'));
  for (const record of state.packs) {
    packs.append(el('div', { class: 'detail-row' },
      el('div', {}, el('strong', {}, record.pack.title),
        el('div', { class: 'button-row pack-origin' }, badge(originLabel(record), isCoursePack(record) ? 'green' : ''),
          el('span', { class: 'field-help' }, `versiunea ${record.pack.revision} · ${caseCount(record.pack.cases.length)}`)),
        record.id === state.activeId ? el('p', { class: 'field-help' }, 'Pachet activ') : null,
        record.conversionError ? el('p', { class: 'field-help' }, 'Necesită recuperare: notițele vechi depășesc o secțiune. Salvează o copie completă, apoi reimportă pachetul.') : null),
      el('div', { class: 'button-row' },
        record.id !== state.activeId ? button('Folosește', act(async () => {
          state.activeId = record.id;
          await setMeta('activeId', record.id);
          state.page = 0;
          state.chapter = 'all';
          state.query = '';
          state.onlyBookmarks = false;
          await render();
        }), 'button ghost') : null,
        record.conversionError ? button('Recuperează', act(() => exportFull(ctx)), 'button secondary')
          : button('Salvează pachetul', act(() => exportPack(ctx, record)), 'button secondary'),
        button('Elimină', () => confirmRemove(ctx, record), 'button danger'))));
  }
  main.append(el('div', { class: 'settings-grid' }, backup, install, privacy, reset, packs));

  getMeta('lastExportAt', 0).then(lastExport => {
    if (isCurrentRender(token)) lastExportValue.textContent = dateLabel(lastExport);
  }).catch(() => {
    if (isCurrentRender(token)) lastExportValue.textContent = dateLabel(0);
  });
  activeBuildId().then(currentBuild => {
    if (!isCurrentRender(token)) return;
    buildValue.textContent = currentBuild?.state === 'known' ? currentBuild.buildId
      : currentBuild?.state === 'uncontrolled' ? 'Neactivat încă (reîncarcă pagina)'
        : 'Se inițializează';
  }).catch(() => {});
  latestRelease().then(latest => {
    if (isCurrentRender(token)) latestValue.textContent = latest?.buildId || 'Nu poate fi verificat';
  }).catch(() => {
    if (isCurrentRender(token)) latestValue.textContent = 'Nu poate fi verificat';
  });
  refreshDefaultPack(state).then(packManifest => {
    if (isCurrentRender(token)) latestPackValue.textContent = packManifest ? `versiunea ${packManifest.revision}` : 'Nu poate fi verificat';
  }).catch(() => {
    if (isCurrentRender(token)) latestPackValue.textContent = state.defaultPack ? `versiunea ${state.defaultPack.revision}` : 'Nu poate fi verificat';
  });
}
