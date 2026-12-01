import { caseCount, SECTION_LABELS, caseTitles } from './lib/core.js';
import {
  LIMITS, ARCHIVE_LIMIT_LABEL, validatePack, validateFiles, imageDimensions, requireThat, studyBackupPacks, coursePackId,
} from './lib/schema.js';
import { packWithoutAnswerBanks } from './lib/pack-compat.js';
import { archiveJob } from './lib/archive.js';
import { el, button, toast, modal } from './lib/dom.js';
import { loadDraft, writeDraft, eraseDraft, draftSummary, requestValue } from './draft-storage.js';
import { chooseBackupPack } from './landing.js';
import {
  uid, act, skipDeleteKeys, confirmDestructive, projectFromRecord, storedOfficialPack,
  caseNaming, sanitiseForExport, archiveJson,
} from './studio-state.js';

export function createStudioActions(ctx) {
  const db = () => ctx.ensureDb();
  let busy = false;
  async function exclusive(fn) {
    if (busy) { toast('Așteaptă finalizarea operației curente.'); return undefined; }
    busy = true;
    try { return await fn(); }
    finally { busy = false; }
  }

  async function commitMutation(mutate) {
    const draft = ctx.draft;
    if (!draft) return;
    const backup = {
      pack: structuredClone(draft.pack),
      files: new Map(draft.files),
      caseId: ctx.caseId,
      tab: ctx.tab,
      view: ctx.caseId && ctx.caseViews.has(ctx.caseId) ? structuredClone(ctx.caseViews.get(ctx.caseId)) : null,
      undo: ctx.undo.capture(),
      dirty: ctx.saveQueue.snapshotDirty(draft.id),
    };
    ctx.remember();
    mutate();
    ctx.changed();
    try {
      await ctx.saveQueue.saveNow(draft.id, { throughGeneration: ctx.saveQueue.snapshotDirty(draft.id) });
    } catch (error) {
      draft.pack = backup.pack;
      draft.files = backup.files;
      ctx.caseId = backup.caseId;
      ctx.tab = backup.tab;
      if (backup.caseId && backup.view) ctx.caseViews.set(backup.caseId, backup.view);
      ctx.undo.restoreCapture(backup.undo);
      ctx.saveQueue.revertTouch(draft.id, backup.dirty);
      ctx.render();
      throw error;
    }
    ctx.render();
  }
  function removeCases(ids) {
    const set = new Set(ids);
    const removed = ctx.draft.pack.cases.filter(row => set.has(row.id));
    ctx.draft.pack.cases = ctx.draft.pack.cases.filter(row => !set.has(row.id));
    for (const row of ctx.draft.pack.cases) {
      if (row.comparisons) row.comparisons = row.comparisons.filter(comparison => !set.has(comparison.caseId));
      const differentials = row.sections.find(section => section.id === 'differentials');
      for (const entry of differentials?.items || []) if (set.has(entry.targetCaseId)) delete entry.targetCaseId;
    }
    const used = new Set(ctx.draft.pack.cases.flatMap(row => row.images.map(image => image.path)));
    for (const item of removed) {
      for (const image of item.images) if (!used.has(image.path)) ctx.draft.files.delete(image.path);
    }
    for (const id of ids) ctx.caseViews.delete(id);
  }

  function nextCaseTitle() {
    const naming = caseNaming(ctx.editorPreferences);
    const placeholder = { id: 'pending', chapterId: '', diagnosisIds: [], sections: [], annotations: [], images: [] };
    return caseTitles({ cases: [...ctx.draft.pack.cases, placeholder], diagnoses: ctx.draft.pack.diagnoses },
      { mode: naming.mode, prefix: naming.prefix }).at(-1);
  }

  async function newPack() {
    if (ctx.draft) await ctx.saveQueue.flushSaves(ctx.draft.id);
    const id = uid('local');
    const chapters = [
      { id: 'respiratory', label: 'Respirator' },
      { id: 'digestive', label: 'Digestiv' },
      { id: 'renal', label: 'Renal' },
      { id: 'bone', label: 'Osos' },
    ];
    const pack = {
      format: 'radiology-study-pack', version: 1, id, revision: '1.0.0', title: 'Pachet nou', description: '', language: 'ro',
      source: { document: '', note: '' },
      curriculum: { id: uid('curriculum'), title: 'Radiologie', edition: '', chapters, scopes: [{ id: 'all', label: 'Toată materia', chapterIds: chapters.map(c => c.id) }] },
      diagnoses: [], cases: [],
    };
    ctx.openWorkspace({ id, pack, files: new Map() });
    ctx.changed();
    await ctx.saveQueue.saveNow(id);
    ctx.render();
  }

  async function openDraft(id) {
    if (ctx.draft) await ctx.saveQueue.flushSaves(ctx.draft.id);
    const database = await db();
    const record = await loadDraft(database, id);
    requireThat(record, 'Pachetul nu mai este disponibil.');
    await requestValue(database.transaction('meta', 'readwrite').objectStore('meta').put(id, 'activeId'));
    // Opening a legacy draft may migrate it and assign its first token.
    ctx.drafts = [...ctx.drafts.filter(row => row.id !== id), draftSummary(record)];
    ctx.openWorkspace(projectFromRecord(record), { persistedId: id });
    if (record.migrationError) toast('Imaginile rămân în schița originală. Migrarea va fi reîncercată.', true);
    ctx.render();
  }

  async function copyCoursePack() {
    requireThat(ctx.officialPack, 'Descarcă mai întâi pachetul de curs oficial.');
    if (ctx.draft) await ctx.saveQueue.flushSaves(ctx.draft.id);
    const stored = await storedOfficialPack(await db());
    requireThat(stored, 'Pachetul de curs nu mai este disponibil local. Descarcă-l din nou.');
    const next = projectFromRecord({ id: `~course-copy:${crypto.randomUUID()}`, source: 'course-copy', pack: structuredClone(stored.pack), files: stored.files });
    ctx.openWorkspace(next);
    ctx.changed();
    await ctx.saveQueue.saveNow(next.id);
    ctx.render();
    toast('Copia editabilă a pachetului de curs a fost creată.');
  }

  async function renameAllCases() {
    if (!ctx.draft || !ctx.draft.pack.cases.length) { toast('Nu există cazuri de redenumit.'); return; }
    const naming = caseNaming(ctx.editorPreferences);
    const count = ctx.draft.pack.cases.length;
    if (!await confirmDestructive({
      key: skipDeleteKeys.rename,
      iconName: 'refresh',
      title: 'Redenumește toate cazurile',
      label: 'Redenumește cazurile',
      message: `Toate cele ${count} ${count === 1 ? 'caz primește' : 'cazuri primesc'} un nume generat, iar numele scrise de tine se pierd. ` +
        (naming.mode === 'diagnosis'
          ? 'Numărul urmează diagnosticul pozitiv; cazurile fără diagnostic primesc prefixul ales.'
          : 'Numerele urmează ordinea cazurilor din listă.'),
    })) return;
    await commitMutation(() => {
      const titles = caseTitles(ctx.draft.pack, { mode: naming.mode, prefix: naming.prefix });
      ctx.draft.pack.cases.forEach((item, index) => { item.title = titles[index]; });
    });
    toast('Numele cazurilor au fost regenerate.');
  }

  async function deleteCase(item) {
    if (!ctx.draft || !item) return;
    const index = ctx.draft.pack.cases.findIndex(row => row.id === item.id);
    if (index < 0) return;
    if (!await confirmDestructive({
      key: skipDeleteKeys.case,
      title: 'Șterge cazul',
      label: 'Șterge cazul',
      message: `Ștergi definitiv „${item.title}”? Se elimină imaginile, reperele și notițele acestui caz.`,
    })) return;
    await commitMutation(() => {
      removeCases([item.id]);
      ctx.caseId = (ctx.draft.pack.cases[index] || ctx.draft.pack.cases[index - 1])?.id || null;
      ctx.tab = 'case';
    });
    toast('Cazul a fost șters.');
  }

  async function deleteChapter(chapter) {
    if (!ctx.draft) return;
    const chapters = ctx.draft.pack.curriculum.chapters;
    if (chapters.length <= 1) { toast('Păstrează cel puțin un capitol: fiecare caz are nevoie de unul.', true); return; }
    const ids = ctx.draft.pack.cases.filter(item => item.chapterId === chapter.id).map(item => item.id);
    if (ids.length && !await confirmDestructive({
      key: skipDeleteKeys.chapter,
      title: 'Șterge capitolul',
      label: 'Șterge capitolul',
      message: `Capitolul „${chapter.label || 'fără nume'}” are ${caseCount(ids.length)}. Ștergerea capitolului șterge și ${ids.length === 1 ? 'acest caz' : 'aceste cazuri'}, împreună cu reperele și notițele lor.`,
    })) return;
    await commitMutation(() => {
      removeCases(ids);
      ctx.draft.pack.curriculum.chapters = chapters.filter(row => row.id !== chapter.id);
      for (const scope of ctx.draft.pack.curriculum.scopes || []) scope.chapterIds = scope.chapterIds.filter(id => id !== chapter.id);
      ctx.draft.pack.curriculum.scopes = (ctx.draft.pack.curriculum.scopes || []).filter(scope => scope.chapterIds.length);
      if (!ctx.draft.pack.curriculum.scopes.length) {
        ctx.draft.pack.curriculum.scopes = [{ id: uid('scope'), label: 'Toată materia', chapterIds: ctx.draft.pack.curriculum.chapters.map(row => row.id) }];
      }
      const surviving = new Map(ctx.draft.pack.cases.map(item => [item.id, item.chapterId]));
      for (const diagnosis of ctx.draft.pack.diagnoses) {
        diagnosis.chapterIds = diagnosis.chapterIds.filter(id => id !== chapter.id);
        const referring = [...new Set(ctx.draft.pack.cases.filter(item => item.diagnosisIds.includes(diagnosis.id)).map(item => surviving.get(item.id)))];
        if (referring.length) diagnosis.chapterIds = [...new Set([...diagnosis.chapterIds, ...referring])];
      }
      ctx.draft.pack.diagnoses = ctx.draft.pack.diagnoses.filter(diagnosis => diagnosis.chapterIds.length);
      if (ctx.caseId && !ctx.currentCase()) ctx.caseId = null;
    });
    toast('Capitolul a fost șters.');
  }

  async function deleteScope(scope) {
    if (!ctx.draft) return;
    const scopes = ctx.draft.pack.curriculum.scopes;
    if (scopes.length <= 1) { toast('Păstrează cel puțin un domeniu de examen.', true); return; }
    if (!await confirmDestructive({
      key: skipDeleteKeys.scope,
      title: 'Șterge domeniul',
      label: 'Șterge domeniul',
      message: `Ștergi domeniul „${scope.label || 'fără nume'}”? Capitolele și cazurile rămân neschimbate.`,
    })) return;
    await commitMutation(() => {
      ctx.draft.pack.curriculum.scopes = scopes.filter(row => row.id !== scope.id);
    });
    toast('Domeniul a fost șters.');
  }

  async function deleteDiagnosis(diagnosis) {
    if (!ctx.draft) return;
    const used = ctx.draft.pack.cases.filter(item => item.diagnosisIds.includes(diagnosis.id)).length;
    if (used && !await confirmDestructive({
      key: skipDeleteKeys.diagnosis,
      title: 'Șterge diagnosticul',
      label: 'Șterge diagnosticul',
      message: `Diagnosticul „${diagnosis.label}” este folosit de ${caseCount(used)}. Se elimină și din ${used === 1 ? 'acel caz' : 'acele cazuri'}.`,
    })) return;
    await commitMutation(() => {
      ctx.draft.pack.diagnoses = ctx.draft.pack.diagnoses.filter(row => row.id !== diagnosis.id);
      for (const item of ctx.draft.pack.cases) item.diagnosisIds = item.diagnosisIds.filter(id => id !== diagnosis.id);
    });
    toast('Diagnosticul a fost șters.');
  }

  async function deleteImage(imageId) {
    const item = ctx.currentCase();
    if (!item || !imageId) return;
    if (!ctx.canLeaveCase()) return;
    const image = item.images.find(row => row.id === imageId);
    if (!image) { toast('Imaginea nu mai există în acest caz.', true); return; }
    if (item.images.length <= 1) { toast('Cazul are nevoie de cel puțin o imagine.', true); return; }
    const primaryCount = item.images.filter(row => row.role !== 'comparison').length;
    if (image.role !== 'comparison' && primaryCount <= 1) {
      toast('Cazul are nevoie de cel puțin o imagine principală.', true);
      return;
    }
    if (!await confirmDestructive({
      key: skipDeleteKeys.image,
      title: 'Șterge imaginea',
      label: 'Șterge imaginea',
      message: 'Ștergi imaginea selectată? Reperele desenate pe ea se șterg.',
    })) return;
    await commitMutation(() => {
      item.images = item.images.filter(row => row.id !== imageId);
      item.annotations = (item.annotations || []).filter(row => row.imageId !== imageId);
      for (const row of ctx.draft.pack.cases) {
        if (row.comparisons) row.comparisons = row.comparisons.filter(comparison => !(comparison.caseId === item.id && comparison.imageId === imageId));
      }
      const used = new Set(ctx.draft.pack.cases.flatMap(row => row.images.map(candidate => candidate.path)));
      if (!used.has(image.path)) ctx.draft.files.delete(image.path);
      const viewState = ctx.caseView();
      viewState.imageId = (item.images.find(row => row.role !== 'comparison') || item.images[0]).id;
      viewState.comparisonId = null;
    });
    toast('Imaginea a fost ștearsă.');
  }

  async function deleteDraft(entry, pickerDialog = null) {
    if (!entry) return;
    if (!await confirmDestructive({
      key: skipDeleteKeys.draft,
      title: 'Șterge pachetul',
      label: 'Șterge pachetul',
      message: `Ștergi pachetul „${entry.title || 'fără titlu'}”? Se elimină schița locală, cu cazurile, imaginile și notițele ei. Exportă-l mai întâi dacă vrei să îl păstrezi.`,
      stacked: Boolean(pickerDialog),
    })) return;
    const isActive = ctx.draft?.id === entry.id;
    ctx.saveQueue.clearTimer(entry.id);
    // Do not discard dirty work if a flush failed, including quota or abort.
    await ctx.saveQueue.flushSaves(entry.id);
    const expectedToken = ctx.projects.get(entry.id)?.storageToken ?? entry.storageToken ?? null;
    await eraseDraft(await db(), entry.id, expectedToken);
    ctx.saveQueue.markDeleted(entry.id);
    if (ctx.selectedDraftId === entry.id) ctx.selectedDraftId = null;
    ctx.projects.delete(entry.id);
    if (isActive) {
      ctx.draft = null;
      ctx.caseId = null;
      ctx.showStudioMenu = true;
      ctx.scrollMemory.clear();
      ctx.undo.clear();
    }
    ctx.drafts = ctx.drafts.filter(row => row.id !== entry.id);
    if (pickerDialog?.open) pickerDialog.close();
    ctx.render();
    toast('Pachetul a fost șters.');
  }

  async function addImage(file, chapterId = ctx.pendingChapterId) {
    ctx.pendingChapterId = null;
    const draft = ctx.draft;
    requireThat(draft, 'Creează sau deschide mai întâi un pachet.');
    requireThat(file.size <= LIMITS.entry, 'Imaginea depășește limita de 12 MiB.');
    const chapters = draft.pack.curriculum.chapters;
    const chapter = chapters.some(row => row.id === chapterId) ? chapterId : chapters[0]?.id;
    requireThat(chapter, 'Adaugă mai întâi un capitol în fila „Programă”.');
    const bytes = new Uint8Array(await file.arrayBuffer());
    const dims = imageDimensions(bytes);
    requireThat(dims.width * dims.height <= LIMITS.pixels, 'Imaginea depășește 12 megapixeli.');
    const sha256 = Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)), b => b.toString(16).padStart(2, '0')).join('');
    requireThat(ctx.draft === draft && draft.pack.curriculum.chapters.some(row => row.id === chapter),
      'Proiectul s-a schimbat. Alege din nou imaginea.');
    const id = uid('case');
    const path = `images/${id}.${dims.mime === 'image/png' ? 'png' : 'jpeg'}`;
    await commitMutation(() => {
      draft.files.set(path, new Blob([bytes], { type: dims.mime }));
      draft.pack.cases.push({
        id, title: nextCaseTitle(), chapterId: chapter, diagnosisIds: [],
        images: [{ id: 'primary', path, width: dims.width, height: dims.height, sha256 }],
        sections: Object.entries(SECTION_LABELS).map(([secId, label]) => ({ id: secId, label, items: [], status: 'missing' })),
        annotations: [], referenceText: '', source: { document: '', page: null }, completeness: 'partial',
      });
      ctx.caseId = id;
      ctx.tab = 'case';
      ctx.editorPreferences.caseListOpen = true;
      (ctx.editorPreferences.chapters ??= {})[chapter] = true;
    });
  }

  async function addCaseImage(file, upload) {
    const { role, caseId: targetId, project } = upload;
    const item = project.pack.cases.find(row => row.id === targetId);
    requireThat(ctx.draft === project && item, 'Selectează mai întâi un caz.');
    requireThat(file.size <= LIMITS.entry, 'Imaginea depășește limita de 12 MiB.');
    const bytes = new Uint8Array(await file.arrayBuffer());
    const dims = imageDimensions(bytes);
    requireThat(dims.width * dims.height <= LIMITS.pixels, 'Imaginea depășește 12 megapixeli.');
    const sha256 = Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)), b => b.toString(16).padStart(2, '0')).join('');
    const id = uid('image');
    const path = `images/${uid('img')}.${dims.mime === 'image/png' ? 'png' : 'jpeg'}`;
    requireThat(ctx.draft === project && project.pack.cases.includes(item), 'Proiectul s-a schimbat. Alege din nou imaginea.');
    await commitMutation(() => {
      project.files.set(path, new Blob([bytes], { type: dims.mime }));
      item.images.push({ id, path, width: dims.width, height: dims.height, sha256, ...(role === 'comparison' || ctx.draft.pack.version === 2 ? { role } : {}) });
      const viewState = ctx.caseView(targetId);
      if (role === 'comparison') {
        ctx.affectsV2();
        viewState.comparisonId = uid('comparison');
        item.comparisons = item.comparisons || [];
        const label = file.name.replace(/\.(png|jpe?g)$/i, '').trim().slice(0, 120) || 'Comparație locală';
        item.comparisons.push({ id: viewState.comparisonId, label, caseId: item.id, imageId: id });
      } else {
        viewState.imageId = id;
        viewState.comparisonId = null;
      }
    });
    toast(role === 'comparison' ? 'Imaginea de comparație a fost adăugată.' : 'Imaginea a fost adăugată cazului.');
  }

  async function openImportedDraft(prepared, { id = prepared.pack.id, source = undefined } = {}) {
    const hadStructured = Boolean(prepared.bank || prepared.pack.curriculum.chapterBanks?.length ||
      prepared.pack.cases.some(item => item.structured));
    const pack = packWithoutAnswerBanks(prepared.pack);
    validatePack(pack);
    if (ctx.draft) await ctx.saveQueue.flushSaves(ctx.draft.id);
    const existing = await loadDraft(await db(), id);
    const next = projectFromRecord({ id, source, pack, files: prepared.blobs });
    const use = async () => {
      if (ctx.draft) await ctx.saveQueue.flushSaves(ctx.draft.id);
      const database = await db();
      const record = { ...next, storageToken: existing?.storageToken, legacy: Boolean(existing?.migrationError), updatedAt: Date.now() };
      const previousFiles = existing?.storageToken ? new Map(existing.files.map(({ path, blob }) => [path, blob])) : new Map();
      next.storageToken = await writeDraft(database, record, next.files, previousFiles);
      next.savedFiles = new Map(next.files);
      ctx.drafts = [...ctx.drafts.filter(row => row.id !== id), draftSummary({ ...record, storageToken: next.storageToken })];
      ctx.openWorkspace(next, { persistedId: id });
      ctx.status('Salvat local');
      ctx.render();
      toast(hadStructured
        ? 'Pachet deschis în Studio. Datele structurate vechi au fost transformate în notițe editabile.'
        : 'Pachet deschis în Studio.');
    };
    if (!existing) { await use(); return; }
    ctx.status('Salvat local');
    const dialog = modal('Înlocuiești proiectul local?', el('p', { class: 'modal-body' },
      'Există deja o schiță cu același identificator. Exportă schița curentă înainte, dacă vrei să păstrezi ambele versiuni.'), [
      button('Renunță', () => dialog.close(), 'button secondary'),
      button('Înlocuiește', act(async event => {
        /** @type {HTMLButtonElement} */ (event.currentTarget).disabled = true;
        dialog.close();
        await use();
      })),
    ]);
  }

  async function openBackupPack(entry) {
    const prepared = await validateFiles(entry.files);
    requireThat(prepared.pack.id === entry.packId && prepared.pack.revision === entry.revision, 'Identificare de pachet contradictorie în backup.');
    const id = entry.id === entry.packId ? entry.packId : `~backup:${crypto.randomUUID()}`;
    const source = entry.id === coursePackId(entry.packId) ? 'backup-course' : 'backup-personal';
    await openImportedDraft(prepared, { id, source });
  }

  function backupPackTitle(entry) {
    try {
      const { title } = archiveJson(entry.files.get('pack.json')) ?? {};
      if (typeof title === 'string' && title.trim() && title.length <= 200) return title;
    } catch {}
    return entry.packId;
  }

  async function importDraft(file) {
    requireThat(file.size <= LIMITS.archive, `Arhiva depășește limita de ${ARCHIVE_LIMIT_LABEL}.`);
    if (ctx.draft) await ctx.saveQueue.flushSaves(ctx.draft.id);
    ctx.status('Se verifică arhiva.');
    try {
      const result = await archiveJob('read', { file });
      const files = new Map(result.files.map(({ name, data }) => [name, data]));
      if (!files.has('backup.json')) {
        await openImportedDraft(await validateFiles(files));
        return;
      }
      const entries = studyBackupPacks(archiveJson(files.get('backup.json')), files);
      requireThat(entries.length, 'Copia de siguranță conține doar progres. Deschide un ZIP care include materiale.');
      if (entries.length === 1) { await openBackupPack(entries[0]); return; }
      ctx.status('Salvat local');
      chooseBackupPack(entries.map(entry => ({
        entry, title: backupPackTitle(entry), official: entry.id === coursePackId(entry.packId),
      })), act(entry => exclusive(() => openBackupPack(entry))));
    } catch (error) {
      ctx.status('Importul nu a reușit.');
      throw error;
    }
  }

  async function exportDraft() {
    let target = ctx.draft;
    if (!target && ctx.selectedDraftId) {
      const record = await loadDraft(await db(), ctx.selectedDraftId);
      requireThat(record, 'Schița nu mai este disponibilă.');
      target = projectFromRecord(record);
    }
    requireThat(target, 'Nu există un pachet deschis.');
    if (ctx.draft === target) await ctx.saveQueue.flushSaves(target.id);
    const safeName = target.pack.id.replace(/[:/\\]/g, '-');
    if (target.conversionError) {
      const files = [{ name: 'pack.json', data: JSON.stringify(target.pack, null, 2) }];
      for (const [path, blob] of target.files) files.push({ name: path, data: blob });
      ctx.status('Se exportă originalul…');
      try {
        const result = await archiveJob('write', { files }, p => ctx.status(`Se exportă originalul (${Math.round(p * 100)}%)…`));
        const url = URL.createObjectURL(result.blob);
        const a = el('a', { href: url, download: `${safeName}-${target.pack.revision}-original.study.zip` });
        document.body.append(a);
        a.click();
        a.remove();
        setTimeout(() => URL.revokeObjectURL(url), 30000);
        ctx.status('Salvat local');
        toast('Originalul a fost exportat pentru recuperare.');
      } catch (error) {
        ctx.status('Exportul a eșuat.');
        throw error;
      }
      return;
    }
    const packSnapshot = structuredClone(target.pack);
    const assets = target.files;
    sanitiseForExport(packSnapshot);
    const { pack } = validatePack(packSnapshot);
    const used = new Set(pack.cases.flatMap(item => item.images.map(image => image.path)));
    /** @type {Array<{ name: string, data: string | Blob }>} */
    const files = [{ name: 'pack.json', data: JSON.stringify(pack, null, 2) }];
    for (const path of used) {
      requireThat(assets.has(path), `Imagine lipsă: ${path}`);
      files.push({ name: path, data: assets.get(path) });
    }
    const pairs = await Promise.all(files.map(async f => /** @type {[string, Uint8Array]} */ ([
      f.name,
      typeof f.data === 'string' ? new TextEncoder().encode(f.data) : new Uint8Array(await f.data.arrayBuffer()),
    ])));
    const check = await validateFiles(new Map(pairs));
    const dialog = modal('Pachet valid pentru Study', el('div', { class: 'studio-validate' },
      `${caseCount(check.pack.cases.length)} · ${check.pack.diagnoses.length} diagnostice\n${check.pack.cases.reduce((n, c) => n + c.annotations.length, 0)} repere vizuale\n\nImaginile și referințele au fost verificate. Exportul nu include progresul niciunui student.`), [
      button('Înapoi', () => dialog.close(), 'button secondary'),
      button('Descarcă ZIP', act(async event => {
        const trigger = /** @type {HTMLButtonElement} */ (event.currentTarget);
        trigger.disabled = true;
        ctx.status('Se exportă…');
        try {
          const result = await archiveJob('write', { files }, p => ctx.status(`Se exportă (${Math.round(p * 100)}%)…`));
          const url = URL.createObjectURL(result.blob);
          const a = el('a', { href: url, download: `${safeName}-${pack.revision}.study.zip` });
          document.body.append(a);
          a.click();
          a.remove();
          setTimeout(() => URL.revokeObjectURL(url), 30000);
          dialog.close();
          ctx.status('Salvat local');
          toast('Exportul pachetului a fost pornit.');
        } catch (error) {
          ctx.status('Exportul a eșuat.');
          trigger.disabled = false;
          throw error;
        }
      })),
    ]);
  }

  return {
    newPack: () => exclusive(newPack),
    openDraft: id => exclusive(() => openDraft(id)),
    copyCoursePack: () => exclusive(copyCoursePack),
    renameAllCases,
    deleteCase, deleteChapter, deleteScope, deleteDiagnosis, deleteImage,
    deleteDraft: (entry, pickerDialog) => exclusive(() => deleteDraft(entry, pickerDialog)),
    addImage: (file, chapterId) => exclusive(() => addImage(file, chapterId)),
    addCaseImage: (file, upload) => exclusive(() => addCaseImage(file, upload)),
    importDraft: file => exclusive(() => importDraft(file)),
    exportDraft: () => exclusive(exportDraft),
  };
}
