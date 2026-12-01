import { caseCount, caseSearchText, matches, progressKey, bytesLabel, matchingProgress, SECTION_LABELS } from './core.js';
import { toggleBookmark, recordVisit } from './storage.js';
import { el, button, link, badge, icon, toast, modal } from './dom.js';
import { imageViewer } from './viewer.js';
import { caseComparisonLayers, caseInterpretation } from './case-interpretation.js';
import { SECTION_ORDER, interpretationExercise } from './exercises.js';
import { defaultPackAction } from './default-pack.js';
import {
  DUE_LABEL, DUE_INFO, activePack, isCoursePack, courseRecord, visitKey,
  chapterLabel, act, setViewerMode, noPack, packRecovery,
} from './study-state.js';
import { heading, stat, bar, pct, imageThumb } from './study-ui.js';
import { progressData, progressTotals, openCasePractice, openLastAssessment, referenceDiagnoses } from './study-practice.js';

function coverageLabel(item) {
  return item.completeness === 'diagnosis-only' ? 'Doar diagnostic'
    : item.completeness === 'full' ? 'Explicație completă'
      : 'Explicație parțială';
}

function defaultPackOffer(ctx) {
  const { state, onOfferDefaultPack } = ctx;
  const manifest = state.defaultPack;
  const record = courseRecord(state, manifest);
  const action = defaultPackAction(manifest, record);
  if (!action) return null;
  return {
    manifest,
    size: `${caseCount(manifest.cases)} · ${bytesLabel(manifest.bytes)}`,
    button: button(
      [icon('download', 17), action === 'install' ? 'Descarcă pachetul de curs' : 'Actualizează pachetul de curs'],
      act(() => onOfferDefaultPack(manifest)),
      'button default-pack-action',
      { disabled: state.updateChecking },
    ),
  };
}

export function renderLibrary(ctx, main) {
  const { state, registerCleanup, onPickPack, onLoadStarter, onExportFull } = ctx;
  const record = activePack(state);
  const offer = defaultPackOffer(ctx);
  main.append(heading('Biblioteca mea', null, button([icon('plus', 17), 'Importă pachet'], () => onPickPack(), 'button', { 'data-tour-target': 'import-pack' })));
  if (/FBAN|FBAV|Instagram|Discord|; wv\)/i.test(navigator.userAgent)) {
    main.append(el('div', { class: 'embedded-banner' },
      el('span', {}, 'Pentru instalare și date păstrate în același loc, deschide RadioEasy în Safari sau Chrome.'),
      link('Vezi instrucțiunile', '#settings', 'button secondary')));
  }
  if (!record) {
    const importButton = button([icon('upload', 17), 'Alege un pachet ZIP'], () => onPickPack(), offer ? 'button secondary' : 'button');
    main.append(el('section', { class: 'empty-library' }, el('div', { class: 'round-icon' }, icon('book', 28)),
      el('h2', {}, offer?.manifest.title || 'Atlasul tău începe aici.'),
      el('p', {}, offer ? 'Descarcă atlasul de curs direct pe acest dispozitiv pentru a studia și fără internet.' : 'Importă un pachet ZIP primit de la colegi. Imaginile, explicațiile și exercițiile vor fi disponibile pe acest dispozitiv.'),
      el('div', { class: 'button-row' }, offer?.button, importButton, !offer && state.starter ? button('Adaugă pachetul de curs', act(onLoadStarter), 'button secondary') : null),
      offer ? el('div', { class: 'starter-footnote' }, offer.size) : state.starter ? el('div', { class: 'starter-footnote' }, `${caseCount(state.starter.cases)} din notițele tale`) : null));
    main.append(el('section', { class: 'panel privacy-panel' }, el('h3', {}, 'Materialele rămân pe acest dispozitiv.'), el('p', {}, 'Aplicația citește fișierul ales local și nu îl trimite către un server.')));
    return;
  }
  if (offer) {
    main.append(el('section', { class: 'panel review-teaser' }, el('div', { class: 'round-icon' }, icon('book', 24)),
      el('div', {}, el('h3', {}, offer.manifest.title), el('p', {}, `Versiunea ${offer.manifest.revision} · ${offer.size}`),
        isCoursePack(record) ? null : el('p', {}, 'Pachetul de curs se instalează separat, cu propriul progres. Pachetul personal rămâne activ până îl alegi pe cel de curs.')),
      offer.button));
  }
  if (record.conversionError) { main.append(packRecovery(record, onExportFull)); return; }
  const pack = record.pack;
  const learned = pack.cases.filter(item => state.visited.includes(visitKey(record, item))).length;
  const { diagnoses, assessed } = progressData(state, record);
  const { attempts, correct, due } = progressTotals(diagnoses, assessed);
  main.append(el('div', { class: 'stats-row' },
    stat('Cazuri disponibile', pack.cases.length),
    stat('Cazuri citite', learned),
    stat('Diagnostice corecte', attempts ? `${pct(correct, attempts)}%` : '-'),
    stat(DUE_LABEL, due, DUE_INFO)));
  const next = pack.cases.find(item => !state.visited.includes(visitKey(record, item))) || pack.cases[0];
  main.append(el('section', { class: 'hero-pack' },
    el('div', { class: 'hero-copy' },
      el('h2', {}, pack.title),
      el('p', {}, `Cazuri în pachet: ${pack.cases.length} · Capitole: ${pack.curriculum.chapters.length}.`),
      el('div', { class: 'button-row' }, link(['Continuă studiul', icon('arrow', 16)], `#case/${next.id}`, 'button'), link('Toate cazurile', '#cases', 'button ghost'))),
    el('a', { href: `#case/${next.id}`, class: 'hero-image' }, imageThumb(record, next, '', registerCleanup))));
  main.append(el('div', { class: 'section-head' }, el('h2', {}, 'Explorează pe capitole')));
  main.append(el('div', { class: 'chapter-grid' }, ...pack.curriculum.chapters.map(chapter => {
    const items = pack.cases.filter(item => item.chapterId === chapter.id);
    const seen = items.filter(item => state.visited.includes(visitKey(record, item))).length;
    return el('a', { href: '#cases', class: 'chapter-card', onclick: () => { state.chapter = chapter.id; state.query = ''; state.page = 0; } },
      el('div', { class: 'chapter-image' }, items[0] ? imageThumb(record, items[0], '', registerCleanup) : null),
      el('div', { class: 'chapter-copy' }, el('div', { class: 'chapter-title' }, el('h3', {}, chapter.label)),
        el('p', {}, `${caseCount(items.length)}`), bar(pct(seen, items.length)), el('div', { class: 'chapter-progress-label' }, `${seen} din ${items.length} citite`)));
  })));
  main.append(el('section', { class: 'panel review-teaser' }, el('div', { class: 'round-icon' }, icon('repeat', 24)),
    el('div', {}, el('h3', {}, due ? 'Ai exerciții de recapitulat.' : 'Nimic de recapitulat acum.'),
      el('p', {}, due ? `${due} exerciții sunt pregătite pentru o nouă trecere.` : 'Continuă cu material nou sau verifică progresul.'),
      link(['Începe o recapitulare', icon('arrow', 14)], '#practice', 'text-link'))));
}

export function renderCases(ctx, main) {
  const { state, registerCleanup, onExportFull } = ctx;
  const record = activePack(state);
  if (!record) { main.append(noPack()); return; }
  if (record.conversionError) { main.append(packRecovery(record, onExportFull)); return; }
  const pack = record.pack;
  main.append(heading('Toate cazurile', pack.title));
  const results = el('div');
  const search = /** @type {HTMLInputElement} */ (el('input', { type: 'search', placeholder: 'Caută în cazuri și explicații…', value: state.query, 'aria-label': 'Caută în cazuri' }));
  let thumbnails = [];
  registerCleanup(() => { for (const dispose of thumbnails) dispose(); thumbnails = []; });
  let timer;
  search.addEventListener('input', () => {
    clearTimeout(timer);
    timer = setTimeout(() => { state.query = search.value; state.page = 0; draw(); }, 120);
  });
  registerCleanup(() => clearTimeout(timer));
  const filters = el('div', { class: 'filter-bar' }, el('label', { class: 'search-field' }, icon('search', 17), search));
  const chips = [];
  for (const chapter of [{ id: 'all', label: 'Toate' }, ...pack.curriculum.chapters]) {
    const chip = button(chapter.label, () => {
      state.chapter = chapter.id;
      state.page = 0;
      chips.forEach(([b, id]) => b.classList.toggle('active', id === state.chapter));
      draw();
    }, `chip ${state.chapter === chapter.id ? 'active' : ''}`);
    chips.push([chip, chapter.id]);
    filters.append(chip);
  }
  const bookmarked = button([icon('bookmark', 14), 'Salvate'], () => {
    state.onlyBookmarks = !state.onlyBookmarks;
    bookmarked.classList.toggle('active', state.onlyBookmarks);
    state.page = 0;
    draw();
  }, `chip ${state.onlyBookmarks ? 'active' : ''}`);
  filters.append(bookmarked);
  main.append(filters, results);
  function draw() {
    for (const dispose of thumbnails) dispose();
    thumbnails = [];
    const diagnosisIndex = new Map(pack.diagnoses.map(d => [d.id, d]));
    const candidates = pack.cases.filter(item =>
      (state.chapter === 'all' || item.chapterId === state.chapter) &&
      (!state.onlyBookmarks || state.bookmarks.includes(visitKey(record, item))) &&
      matches(caseSearchText(pack, item, diagnosisIndex), state.query));
    state.page = Math.min(state.page, Math.max(0, Math.ceil(candidates.length / 12) - 1));
    const start = state.page * 12;
    const items = candidates.slice(start, start + 12);
    results.replaceChildren(items.length
      ? el('div', { class: 'case-grid' }, ...items.map(item => link([
        el('div', { class: 'case-photo' }, imageThumb(record, item, '', dispose => thumbnails.push(dispose)), badge(chapterLabel(pack, item.chapterId))),
        el('div', { class: 'case-card-copy' }, el('h3', {}, item.title),
          el('p', {}, (item.diagnosisIds || []).map(id => diagnosisIndex.get(id)?.label).filter(Boolean).join('; ') || 'Interpretare din notițe'),
          el('div', { class: 'case-meta' }, el('span', {}, coverageLabel(item)), state.visited.includes(visitKey(record, item)) ? icon('check', 14) : el('span', {}, 'Deschide →'))),
      ], `#case/${item.id}`, 'case-card')))
      : el('div', { class: 'no-results' }, 'Niciun caz nu corespunde filtrelor.'));
    if (candidates.length > 12) {
      results.append(el('div', { class: 'pagination' },
        button('Înapoi', () => { state.page--; draw(); results.scrollIntoView({ block: 'start' }); }, 'button secondary', { disabled: state.page === 0 }),
        el('span', {}, `${start + 1}–${Math.min(start + 12, candidates.length)} din ${candidates.length}`),
        button('Înainte', () => { state.page++; draw(); results.scrollIntoView({ block: 'start' }); }, 'button secondary', { disabled: start + 12 >= candidates.length })));
    }
  }
  draw();
}

export function openCasePreview(ctx, record, target) {
  const { state, assetLoader } = ctx;
  const diagnosis = referenceDiagnoses(record, target).join('; ') || 'Neprecizat în sursă';
  const sections = SECTION_ORDER.map(sectionId => {
    const section = target.sections.find(row => row.id === sectionId);
    return { id: sectionId, label: SECTION_LABELS[sectionId], items: section?.items.filter(item => item.text.trim()) ?? [] };
  });
  const viewer = imageViewer(record, target, { mode: state.viewerMode, loadAsset: assetLoader(record) });
  const body = el('div', { class: 'case-preview' },
    el('div', { class: 'case-preview-head' }, viewer.node, badge(chapterLabel(record.pack, target.chapterId), 'green')),
    el('p', { class: 'case-preview-note' }, 'Previzualizare comparativă. Cazul principal rămâne deschis; închide fereastra pentru a reveni.'),
    el('div', { class: 'diagnosis-line' }, el('span', {}, 'Diagnostic pozitiv'), el('strong', {}, diagnosis)),
    ...sections.map(section => el('section', { class: 'explanation-section' }, el('h3', {}, section.label),
      section.items.length ? el('ul', {}, ...section.items.map(item => el('li', {}, item.text))) : el('p', { class: 'missing' }, 'Nu este precizat în notițele sursă.'))));
  let dialog;
  try {
    dialog = modal(target.title, body, [button('Înapoi la caz', () => dialog.close(), 'button secondary')],
      { stacked: true, className: 'explanation-modal', onDispose: () => viewer.destroy() });
  } catch (error) {
    viewer.destroy();
    throw error;
  }
}

export async function renderReader(ctx, main, id) {
  const { state, registerCleanup, assetLoader, onExportFull } = ctx;
  const record = activePack(state);
  if (!record) { main.append(noPack()); return; }
  if (record.conversionError) { main.append(packRecovery(record, onExportFull)); return; }
  const pack = record.pack;
  const item = pack.cases.find(row => row.id === id);
  if (!item) { main.append(el('div', { class: 'empty-state' }, el('h2', {}, 'Cazul nu este în acest pachet.'), link('Înapoi la cazuri', '#cases', 'button'))); return; }
  const key = visitKey(record, item);
  const comparisons = caseComparisonLayers(pack, item);
  if (!state.visited.includes(key)) {
    recordVisit(key).then(rows => {
      if (rows) state.visited = [...new Set([...state.visited, ...rows])];
    }).catch(error => toast(error?.message || 'Operația nu a putut fi finalizată.', true));
  }
  const saved = state.bookmarks.includes(key);
  const bookmark = button(icon('bookmark', 17), act(async () => {
    const rows = await toggleBookmark(key);
    state.bookmarks = rows;
    const exists = rows.includes(key);
    bookmark.classList.toggle('active', exists);
    bookmark.setAttribute('aria-pressed', String(exists));
    toast(exists ? 'Caz salvat.' : 'Caz eliminat din salvate.');
  }), `icon-button ${saved ? 'active' : ''}`, { 'aria-label': 'Salvează cazul', 'aria-pressed': String(saved) });
  const exercise = interpretationExercise(item);
  const assessment = exercise && matchingProgress(state.selfAssessments[progressKey(record.id, exercise.id, exercise.kind)], exercise);
  const lastAssessment = assessment?.scores?.length
    ? button('Ultima autoevaluare', () => openLastAssessment(item, assessment), 'button ghost')
    : null;
  main.classList.add('reader-page');
  const chapter = badge(chapterLabel(pack, item.chapterId), 'green');
  const coverage = item.completeness !== 'full' ? badge(coverageLabel(item), 'orange') : null;
  main.append(el('header', { class: 'reader-header' },
    el('div', { class: 'reader-top', role: 'group', tabindex: '0', 'aria-label': 'Bara cazului' },
      link([icon('back', 14), 'Toate cazurile'], '#cases', 'button ghost'),
      chapter,
      el('h1', { tabindex: '-1', 'data-page-heading': '' }, item.title),
      bookmark,
      button([icon('exam', 15), 'Exersează cazul'], act(() => openCasePractice(ctx, record, item)), 'button secondary'))));
  const notes = caseInterpretation(item, itemId => viewer.selectItem(itemId), { pack, onOpenCase: target => openCasePreview(ctx, record, target) });
  const notesPane = el('section', { class: 'reader-notes', tabindex: '0', 'aria-label': 'Observații' },
    coverage || lastAssessment ? el('div', { class: 'reader-meta' }, coverage, lastAssessment) : null,
    notes.node);
  const viewer = imageViewer(record, item, {
    comparisons,
    mode: state.viewerMode,
    onModeChange: mode => setViewerMode(state, mode),
    onSelect: itemId => notes.select(itemId, true),
    loadAsset: assetLoader(record),
  });
  registerCleanup(() => viewer.destroy());
  main.append(el('div', { class: 'reader-grid' },
    el('div', { class: 'reader-image' }, viewer.node), notesPane));
  const index = pack.cases.indexOf(item);
  main.append(el('nav', { class: 'reader-pager', 'aria-label': 'Navigare între cazuri' },
    index > 0 ? link([icon('back', 15), 'Cazul anterior'], `#case/${pack.cases[index - 1].id}`, 'button secondary') : null,
    index < pack.cases.length - 1 ? link(['Cazul următor', icon('arrow', 15)], `#case/${pack.cases[index + 1].id}`, 'button') : link('Toate cazurile', '#cases', 'button')));
}
