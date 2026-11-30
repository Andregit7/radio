import { SECTION_LABELS, normalise, caseLabel } from './lib/core.js';
import { el, button, icon, badge, toast, modal } from './lib/dom.js';
import { imageViewer } from './lib/viewer.js';
import { caseComparisonLayers, caseInterpretation } from './lib/case-interpretation.js';
import {
  uid, diagnosisGroups, renameCaseByDiagnosis, caseNaming, sanitiseForExport,
} from './studio-state.js';

let pendingFocus = null;
const fieldChecks = new WeakMap();
export const focusField = id => { pendingFocus = id; };

export function applyPendingFocus() {
  if (!pendingFocus) return;
  const node = /** @type {HTMLInputElement | null} */ (document.querySelector(`[data-field-id="${pendingFocus}"]`));
  pendingFocus = null;
  if (node) { node.focus(); node.select(); }
}

export function syncChapterLabel(id, label) {
  for (const node of document.querySelectorAll(`[data-chapter-label="${id}"]`)) {
    node.textContent = label || 'Capitol fără nume';
  }
}

function syncCaseTitle(id, title) {
  const label = title || 'Caz fără titlu';
  for (const node of document.querySelectorAll(`[data-case-title="${id}"]`)) node.textContent = label;
}

function syncPackTitle(title) {
  const heading = document.querySelector('.studio-workspace-pack strong');
  if (heading) {
    heading.textContent = title || 'Pachet fără titlu';
    heading.setAttribute('title', title || '');
  }
}

export function editableField(ctx, label, value, apply, { textarea = false, help = '', controlId = null, maxlength = undefined, validate = null } = {}) {
  const errorNode = validate ? el('small', { class: 'studio-field-error', role: 'status' }) : null;
  const check = text => {
    if (!validate || !errorNode) return;
    const message = validate(text) || '';
    errorNode.textContent = message;
    errorNode.hidden = !message;
    input.classList.toggle('studio-field-invalid', Boolean(message));
    input.setAttribute('aria-invalid', message ? 'true' : 'false');
  };
  const input = el(textarea ? 'textarea' : 'input', {
    ...(textarea ? {} : { type: 'text' }),
    value,
    maxlength,
    'data-field-id': controlId,
    oninput: event => {
      if (!ctx.draft) return;
      const next = /** @type {HTMLInputElement} */ (event.target).value;
      ctx.undo.snapshotFor(controlId || `field:${label}`, ctx.draft);
      apply(next);
      check(next);
      ctx.changed();
    },
    onblur: () => ctx.undo.resetEditGroup(),
  });
  check(value);
  const field = el('label', { class: 'studio-field' }, el('span', {}, label), input, errorNode, help ? el('small', { class: 'field-help' }, help) : null);
  fieldChecks.set(field, check);
  return field;
}

export function selectField(label, rows, value, onChange) {
  return el('label', { class: 'studio-field' }, el('span', {}, label),
    el('select', { value, onchange: event => onChange(/** @type {HTMLSelectElement} */ (event.target).value) },
      ...rows.map(row => el('option', { value: row.id, selected: row.id === value }, row.label))));
}

export function undoControl(ctx) {
  return button('Anulează ultima editare', () => ctx.undoEdit(), 'button ghost', { id: 'studio-undo', disabled: !ctx.undo.available });
}

export function showCasePreview(ctx, selected, initialImageId, initialComparisonId) {
  const pack = structuredClone(ctx.draft.pack);
  const files = ctx.draft.files;
  sanitiseForExport(pack);
  function show(item, imageId = undefined, comparisonId = undefined, depth = 0) {
    const notes = caseInterpretation(item, id => viewer.selectItem(id), { pack, onOpenCase: target => show(target, undefined, undefined, depth + 1) });
    const viewer = imageViewer(null, item, {
      initialImageId: imageId,
      initialComparisonId: comparisonId,
      loadAsset: path => files.get(path),
      comparisons: caseComparisonLayers(pack, item),
      onSelect: id => notes.select(id, true),
    });
    try {
      const dialog = modal(`Previzualizare Study · ${item.title}`,
        el('div', { class: 'reader-grid studio-study-preview' }, viewer.node, el('section', { class: 'reader-notes' }, notes.node)),
        [button(depth > 0 ? 'Înapoi la previzualizare' : 'Înapoi la editare', () => dialog.close(), 'button secondary')],
        { stacked: depth > 0, className: 'studio-preview-dialog', onDispose: () => viewer.destroy() });
    } catch (error) {
      viewer.destroy();
      throw error;
    }
  }
  show(pack.cases.find(row => row.id === selected.id), initialImageId, initialComparisonId);
}

function diagnosisChapter(chapter, content, { open = true, onToggle = undefined } = {}) {
  return el('details', { class: 'diagnosis-chapter', open, ontoggle: onToggle },
    el('summary', {}, chapter.label || 'Capitol fără nume'), content);
}

function positiveDiagnosisField(ctx, item) {
  const labels = (item.diagnosisIds || [])
    .map(id => ctx.draft.pack.diagnoses.find(row => row.id === id)?.label)
    .filter(Boolean);
  const choose = button([icon('search', 16),
    el('span', { id: 'positive-diagnosis-value' }, labels.join('; ') || 'Alege un diagnostic'), icon('chevron-down', 14)],
  () => openPositiveDiagnosisPicker(ctx, item),
  'button secondary diagnosis-picker-trigger', { 'aria-haspopup': 'dialog', 'aria-labelledby': 'positive-diagnosis-label positive-diagnosis-value' });
  return el('div', { class: 'studio-field' }, el('span', { id: 'positive-diagnosis-label' }, 'Diagnosticul pozitiv'), choose);
}

function openPositiveDiagnosisPicker(ctx, item) {
  const initialIds = [...(item.diagnosisIds || [])];
  const selectedIds = new Set(initialIds);
  const results = el('div', { class: 'diagnosis-picker-results', id: 'positive-diagnosis-results' });
  const search = /** @type {HTMLInputElement} */ (el('input', { type: 'search', autofocus: true, 'aria-controls': results.id, oninput: refreshResults }));
  const buttons = new Map();
  function syncButtons() {
    for (const [id, list] of buttons) {
      const active = selectedIds.has(id);
      for (const btn of list) {
        btn.setAttribute('aria-pressed', String(active));
        btn.querySelector('svg')?.replaceWith(active ? icon('check', 16) : el('span'));
      }
    }
  }
  function refreshResults() {
    buttons.clear();
    const groups = diagnosisGroups(ctx.draft.pack, search.value);
    results.replaceChildren(...groups.map(group => diagnosisChapter(group,
      el('div', { class: 'diagnosis-chapter-content' }, ...group.items.map(diagnosis => {
        const selected = selectedIds.has(diagnosis.id);
        const btn = button([el('span', {}, diagnosis.label || 'Diagnostic fără denumire'), selected ? icon('check', 16) : el('span')],
          () => {
            if (selectedIds.has(diagnosis.id)) selectedIds.delete(diagnosis.id);
            else selectedIds.add(diagnosis.id);
            syncButtons();
          }, 'button secondary diagnosis-picker-option', { 'aria-pressed': String(selected) });
        if (!buttons.has(diagnosis.id)) buttons.set(diagnosis.id, []);
        buttons.get(diagnosis.id).push(btn);
        return btn;
      })))));
    if (!groups.length) {
      results.append(el('p', { class: 'studio-note', role: 'status' },
        search.value.trim() ? 'Niciun diagnostic găsit.' : 'Catalogul nu conține diagnostice.'));
    }
    results.scrollTop = 0;
  }
  function apply(nextIds) {
    dialog.close();
    if (item !== ctx.currentCase()) return;
    if (nextIds.length === initialIds.length && nextIds.every((id, index) => id === initialIds[index])) return;
    ctx.changeCase(current => {
      current.diagnosisIds = nextIds;
      for (const diagnosis of ctx.draft.pack.diagnoses) {
        if (nextIds.includes(diagnosis.id) && !diagnosis.chapterIds.includes(current.chapterId)) {
          diagnosis.chapterIds.push(current.chapterId);
        }
      }
      const section = current.sections.find(row => row.id === 'diagnosis');
      if (nextIds.length && !section.items.length) {
        for (const id of nextIds) {
          const diagnosis = ctx.draft.pack.diagnoses.find(row => row.id === id);
          if (diagnosis) section.items.push({ id: uid('point'), text: diagnosis.label });
        }
      }
      if (caseNaming(ctx.editorPreferences).mode === 'diagnosis') renameCaseByDiagnosis(ctx.draft, ctx.editorPreferences, current);
    });
    ctx.render();
    /** @type {HTMLElement | null} */ (document.querySelector('.diagnosis-picker-trigger'))?.focus({ preventScroll: true });
  }
  refreshResults();
  const dialog = modal('Alege diagnosticul pozitiv', el('div', { class: 'diagnosis-picker' },
    el('label', { class: 'studio-field' }, el('span', {}, 'Caută după denumire sau cuvinte-cheie'), search), results), [
    initialIds.length ? button('Elimină selecția', () => apply([]), 'button ghost') : null,
    button('Renunță', () => dialog.close(), 'button secondary'),
    button('Confirmă', () => apply([...selectedIds])),
  ], { stacked: true });
  const title = dialog.querySelector('.modal-head h2');
  title.id = 'positive-diagnosis-picker-title';
  dialog.setAttribute('aria-labelledby', title.id);
  search.focus();
}

export function renderCaseNotes(ctx, item, { observationControls, removeObservation, refreshObservationOrder }) {
  const notes = document.createDocumentFragment();
  const state = ctx.caseView();
  notes.append(el('details', {
    class: 'studio-form-section studio-notes-details',
    open: state.caseDetailsOpen,
    ontoggle: event => { state.caseDetailsOpen = /** @type {HTMLDetailsElement} */ (event.target).open; },
  }, el('summary', {}, 'Detalii caz'),
  editableField(ctx, 'Numele cazului', item.title, value => {
    item.title = value;
    syncCaseTitle(item.id, value);
    const pic = document.querySelector('.studio-workbench-canvas img');
    if (pic && !ctx.caseView().comparisonId) pic.setAttribute('alt', `Radiografie: ${value}`);
  }, { controlId: `case-title:${item.id}`, maxlength: 200 }),
  selectField('Capitol', ctx.draft.pack.curriculum.chapters, item.chapterId, value => {
    ctx.changeCase(c => {
      c.chapterId = value;
      for (const id of c.diagnosisIds) {
        const diagnosis = ctx.draft.pack.diagnoses.find(row => row.id === id);
        if (diagnosis && !diagnosis.chapterIds.includes(value)) diagnosis.chapterIds.push(value);
      }
    });
    (ctx.editorPreferences.chapters ??= {})[value] = true;
    ctx.renderCaseList?.();
  }),
  positiveDiagnosisField(ctx, item),
  el('p', { class: 'studio-note' }, 'Adaugă sau redenumește diagnosticele din fila „Diagnostice”. Scrie explicațiile în notițele cazului. În Study, fiecare notiță poate fi autoevaluată separat.')));

  for (const [sectionId, labelText] of Object.entries(SECTION_LABELS)) {
    let section = item.sections.find(s => s.id === sectionId);
    if (!section) { section = { id: sectionId, label: labelText, items: [], status: 'missing' }; item.sections.push(section); }
    const group = el('section', { class: 'studio-form-section' }, el('h2', {}, labelText));
    for (const [entryIndex, entry] of section.items.entries()) {
      const input = el('textarea', {
        value: entry.text,
        maxlength: 20000,
        'data-field-id': entry.id,
        'aria-label': labelText,
        oninput: event => {
          ctx.undo.snapshotFor(`note:${entry.id}`, ctx.draft);
          entry.text = /** @type {HTMLTextAreaElement} */ (event.target).value;
          ctx.changed();
        },
        onblur: () => ctx.undo.resetEditGroup(),
      });
      const toolsRow = el('div', { class: 'studio-item-tools' });
      if (sectionId === 'differentials') {
        const target = el('select', {
          class: 'select',
          'aria-label': 'Cazul diagnosticului diferențial',
          onchange: event => {
            ctx.changeCase(() => {
              const value = /** @type {HTMLSelectElement} */ (event.target).value;
              if (value) { entry.targetCaseId = value; ctx.affectsV2(); }
              else delete entry.targetCaseId;
            });
          },
        }, el('option', { value: '' }, 'Fără legătură către un caz'),
        ...ctx.draft.pack.cases.filter(row => row.id !== item.id).map(row =>
          el('option', { value: row.id, selected: entry.targetCaseId === row.id }, caseLabel(ctx.draft.pack, row))));
        toolsRow.append(target);
      }
      group.append(el('div', { class: 'studio-item studio-observation-entry', 'data-observation-id': entry.id },
        el('div', { class: 'studio-observation-fields' }, input, toolsRow),
        observationControls(entry),
        el('div', { class: 'studio-observation-tools' },
          button(icon('close', 13), () => {
            const linkedCount = (item.annotations || []).filter(row => row.itemId === entry.id).length;
            const performDelete = () => {
              const fallback = section.items[entryIndex + 1]?.id || section.items[entryIndex - 1]?.id || `add-note:${sectionId}`;
              ctx.changeCase(c => {
                section.items = section.items.filter(p => p.id !== entry.id);
                c.annotations = c.annotations.filter(row => row.itemId !== entry.id);
              });
              removeObservation(entry.id);
              focusField(fallback);
              ctx.render();
            };
            if (!linkedCount) { performDelete(); return; }
            const dialog = modal('Ștergi observația?',
              el('p', { class: 'modal-body' }, `Această observație are ${linkedCount === 1 ? '1 reper vizual legat' : `${linkedCount} repere vizuale legate`}. Ștergerea ei elimină și reperele legate.`),
              [
                button('Renunță', () => dialog.close(), 'button secondary'),
                button('Șterge observația', () => { dialog.close(); performDelete(); }, 'button danger'),
              ]);
          }, 'icon-button studio-remove-observation', { 'aria-label': 'Șterge notița' }),
          button(icon('grip', 22), null, 'icon-button studio-drag-observation', {
            'aria-label': 'Mută observația',
            title: 'Ține apăsat și trage pentru a schimba ordinea în secțiune.',
            disabled: section.items.length < 2,
          }))));
    }
    group.append(button([icon('plus', 13), 'Adaugă notiță'], () => {
      const added = { id: uid('point'), text: '' };
      ctx.changeCase(() => section.items.push(added));
      focusField(added.id);
      ctx.render();
    }, 'button ghost', { 'data-field-id': `add-note:${sectionId}` }));
    if (section.items.length > 1) {
      observationReorder(group, (from, to) => {
        ctx.changeCase(() => {
          const [entry] = section.items.splice(from, 1);
          section.items.splice(to, 0, entry);
        });
        refreshObservationOrder();
      });
    }
    notes.append(group);
  }
  if (item.referenceText) {
    notes.append(el('details', { class: 'studio-source' }, el('summary', {}, 'Transcrierea sursă păstrată'), item.referenceText));
  }
  return notes;
}

function observationReorder(group, onReorder) {
  const motion = matchMedia('(prefers-reduced-motion: no-preference)');
  const animations = new WeakMap();
  let drag = null;
  let frame = 0;

  function snap(to) {
    if (to === drag.to) return;
    const { row, peers, after } = drag;
    const starts = motion.matches ? peers.map(peer => peer.getBoundingClientRect().top) : [];
    group.insertBefore(row, peers[to] || after);
    drag.to = to;
    if (!motion.matches) return;
    for (const peer of peers) animations.get(peer)?.cancel();
    peers.forEach((peer, index) => {
      const offset = starts[index] - peer.getBoundingClientRect().top;
      if (Math.abs(offset) < 1) return;
      animations.set(peer, peer.animate([{ transform: `translateY(${offset}px)` }, { transform: 'none' }], { duration: 150, easing: 'ease-out' }));
    });
  }

  function place() {
    const { x, y, offsetX, offsetY, preview, peers } = drag;
    preview.style.transform = `translate3d(${x - offsetX}px,${y - offsetY}px,0)`;
    const inside = group.contains(document.elementFromPoint(x, y));
    group.classList.toggle('is-drop-valid', inside);
    if (!inside) return false;
    const groupTop = group.getBoundingClientRect().top + group.clientTop;
    const to = peers.findIndex(row => y < groupTop + row.offsetTop + row.offsetHeight / 2);
    snap(to < 0 ? peers.length : to);
    return true;
  }

  function animate() {
    if (!group.isConnected) { finish(false); return; }
    const { x, y, scroller } = drag;
    if (scroller) {
      const pane = scroller.getBoundingClientRect();
      const section = group.getBoundingClientRect();
      const top = Math.max(pane.top, 0);
      const bottom = Math.min(pane.bottom, window.innerHeight);
      const edge = 32;
      if (x >= section.left && x <= section.right && y >= top && y <= bottom) {
        if (y < top + edge && section.top < top) scroller.scrollTop -= Math.ceil((top + edge - y) / 3);
        else if (y > bottom - edge && section.bottom > bottom) scroller.scrollTop += Math.ceil((y - bottom + edge) / 3);
      }
    }
    place();
    frame = requestAnimationFrame(animate);
  }

  function finish(commit) {
    const { row, preview, pointerId, controller, from, to } = drag;
    if (preview && !commit && group.isConnected) snap(from);
    const floating = preview?.getBoundingClientRect();
    drag = null;
    cancelAnimationFrame(frame);
    controller.abort();
    if (group.hasPointerCapture(pointerId)) group.releasePointerCapture(pointerId);
    preview?.remove();
    row.classList.remove('is-drop-slot');
    group.classList.remove('is-reordering', 'is-drop-valid');
    if (!floating || !group.isConnected) return;
    if (commit && from !== to) onReorder(from, to);
    if (motion.matches) {
      const target = row.getBoundingClientRect();
      animations.set(row, row.animate([
        { transform: `translate(${floating.left - target.left}px,${floating.top - target.top}px)`, opacity: .85, zIndex: 2 },
        { transform: 'none', opacity: 1, zIndex: 2 },
      ], { duration: 160, easing: 'ease-out' }));
    }
  }

  group.addEventListener('pointerdown', event => {
    const handle = /** @type {Element} */ (event.target).closest('.studio-drag-observation');
    if (!handle || drag || !event.isPrimary || event.button !== 0) return;
    const row = /** @type {HTMLElement} */ (handle.closest('[data-observation-id]'));
    const rows = /** @type {HTMLElement[]} */ ([...group.querySelectorAll(':scope > [data-observation-id]')]);
    const from = rows.indexOf(row);
    const bounds = row.getBoundingClientRect();
    const controller = new AbortController();
    drag = {
      row, from, to: from, peers: rows.filter(peer => peer !== row), after: rows.at(-1).nextElementSibling,
      scroller: group.closest('.studio-notes-body'), pointerId: event.pointerId, controller,
      startX: event.clientX, startY: event.clientY, offsetX: event.clientX - bounds.left, offsetY: event.clientY - bounds.top,
    };
    event.preventDefault();
    group.setPointerCapture(event.pointerId);
    window.addEventListener('blur', () => finish(false), { signal: controller.signal });
    window.addEventListener('keydown', keyEvent => {
      if (keyEvent.key !== 'Escape') return;
      keyEvent.preventDefault();
      keyEvent.stopPropagation();
      finish(false);
    }, { capture: true, signal: controller.signal });
  });
  group.addEventListener('pointermove', event => {
    if (drag?.pointerId !== event.pointerId) return;
    drag.x = event.clientX;
    drag.y = event.clientY;
    if (drag.preview || Math.hypot(drag.x - drag.startX, drag.y - drag.startY) < 5) return;
    const { row } = drag;
    const preview = /** @type {HTMLElement} */ (row.cloneNode(true));
    preview.removeAttribute('data-observation-id');
    preview.classList.add('studio-observation-ghost');
    preview.setAttribute('aria-hidden', 'true');
    preview.inert = true;
    preview.style.width = `${row.getBoundingClientRect().width}px`;
    const controls = preview.querySelectorAll('textarea, select');
    row.querySelectorAll('textarea, select').forEach((input, index) => {
      /** @type {HTMLTextAreaElement} */ (controls[index]).value = /** @type {HTMLTextAreaElement} */ (input).value;
    });
    drag.preview = preview;
    animations.get(row)?.cancel();
    row.classList.add('is-drop-slot');
    group.classList.add('is-reordering');
    document.body.append(preview);
    animate();
  });
  group.addEventListener('pointerup', event => {
    if (drag?.pointerId !== event.pointerId) return;
    drag.x = event.clientX;
    drag.y = event.clientY;
    finish(Boolean(drag.preview && place()));
  });
  for (const type of ['pointercancel', 'lostpointercapture']) {
    group.addEventListener(type, event => { if (drag?.pointerId === /** @type {PointerEvent} */ (event).pointerId) finish(false); });
  }
}

export function renderCatalogue(ctx, work) {
  const collapsed = ctx.editorPreferences.collapsedDiagnosisChapters ??= new Set();
  const pack = ctx.draft.pack;
  const chapters = pack.curriculum.chapters;
  work.append(el('div', { class: 'studio-title' }, el('h1', {}, 'Catalogul de diagnostice'), badge(`${pack.diagnoses.length} INTRĂRI`)),
    el('p', { class: 'studio-note' }, 'Asociază diagnosticele din catalog cu cazurile. În Study, studenții le văd ca referință când își verifică răspunsul.'));
  const name = /** @type {HTMLInputElement} */ (el('input', { type: 'text', maxlength: 400, placeholder: 'Denumirea completă', 'aria-label': 'Diagnostic nou' }));
  const chapter = /** @type {HTMLSelectElement} */ (el('select', { 'aria-label': 'Capitolul diagnosticului' }, ...chapters.map(c => el('option', { value: c.id }, c.label))));
  work.append(el('section', { class: 'studio-form-section' }, el('h2', {}, 'Diagnostic nou'),
    el('label', { class: 'studio-field' }, el('span', {}, 'Denumire'), name),
    el('label', { class: 'studio-field' }, el('span', {}, 'Capitol'), chapter),
    button('Adaugă în catalog', () => {
      const label = name.value.trim();
      if (!label) { toast('Completează denumirea.', true); return; }
      if (pack.diagnoses.some(d => normalise(d.label) === normalise(label))) { toast('Diagnosticul există deja în catalog.', true); return; }
      if (!chapter.value) { toast('Adaugă un capitol în fila „Programă”.', true); return; }
      const diagnosis = { id: uid('diagnosis'), label, chapterIds: [chapter.value] };
      ctx.remember();
      pack.diagnoses.push(diagnosis);
      collapsed.delete(chapter.value);
      focusField(diagnosis.id);
      ctx.changed();
      ctx.render();
    })));

  const list = el('div', { class: 'studio-panel-list' });
  const filterQuery = ctx.editorPreferences.catalogueQuery || '';
  const filterInput = /** @type {HTMLInputElement} */ (el('input', {
    type: 'search',
    class: 'studio-catalogue-search',
    placeholder: 'Caută în catalogul de diagnostice…',
    'aria-label': 'Caută în catalogul de diagnostice',
    value: filterQuery,
    oninput: () => {
      ctx.editorPreferences.catalogueQuery = filterInput.value;
      paintCatalogue();
    },
  }));
  if (pack.diagnoses.length > 6) {
    work.append(el('div', { class: 'studio-field' }, filterInput));
  }
  const inputsByDiagnosis = new Map();
  const rowsByChapter = new Map();
  const pendingReorder = new Set();
  let pointerDown = false;
  let reorderFrame = 0;

  function scheduleReorder() {
    if (pointerDown || reorderFrame || !pendingReorder.size) return;
    reorderFrame = requestAnimationFrame(() => {
      reorderFrame = 0;
      if (pointerDown || !list.isConnected) return;
      for (const group of diagnosisGroups(pack, ctx.editorPreferences.catalogueQuery || '')) {
        const entry = rowsByChapter.get(group.id);
        if (!entry) continue;
        const { content, rows } = entry;
        let next = null;
        for (let index = group.items.length - 1; index >= 0; index--) {
          const itemId = group.items[index].id;
          const row = rows.get(itemId);
          if (row && pendingReorder.has(itemId) && row.nextElementSibling !== next) content.insertBefore(row, next);
          if (row) next = row;
        }
      }
      pendingReorder.clear();
    });
  }

  work.addEventListener('pointerdown', event => {
    const focused = document.activeElement;
    if (!event.isPrimary || event.target === focused || !list.contains(focused) || !focused.matches('input[type="text"]')) return;
    pointerDown = true;
    const listeners = new AbortController();
    const release = end => {
      if (end.type !== 'blur' && end.pointerId !== event.pointerId) return;
      listeners.abort();
      pointerDown = false;
      scheduleReorder();
    };
    for (const eventName of ['pointerup', 'pointercancel', 'blur']) {
      window.addEventListener(eventName, release, { signal: listeners.signal });
    }
  });

  function paintCatalogue() {
    list.replaceChildren();
    inputsByDiagnosis.clear();
    rowsByChapter.clear();
    const query = (ctx.editorPreferences.catalogueQuery || '').trim();
    const groups = diagnosisGroups(pack, query);
    if (!groups.length && query) {
      list.append(el('p', { class: 'studio-note', role: 'status' }, 'Niciun diagnostic nu corespunde căutării.'));
      return;
    }
    for (const group of groups) {
      const content = el('div', { class: 'diagnosis-chapter-content' });
      const rows = new Map();
      rowsByChapter.set(group.id, { content, rows });
      for (const diagnosis of group.items) {
        const nameField = editableField(ctx, 'Denumire completă', diagnosis.label, value => {
          diagnosis.label = value;
          for (const other of inputsByDiagnosis.get(diagnosis.id) || []) {
            if (other.input !== input) {
              other.input.value = value;
              other.syncCheck?.(value);
            }
          }
        }, {
          controlId: diagnosis.id,
          maxlength: 400,
          validate: value => {
            if (!value.trim()) return 'Denumirea diagnosticului este obligatorie.';
            if (pack.diagnoses.some(other => other.id !== diagnosis.id && normalise(other.label) === normalise(value))) {
              return 'Există deja un diagnostic cu această denumire.';
            }
            return '';
          },
        });
        const input = /** @type {HTMLInputElement} */ (nameField.querySelector('input'));
        if (!inputsByDiagnosis.has(diagnosis.id)) inputsByDiagnosis.set(diagnosis.id, []);
        inputsByDiagnosis.get(diagnosis.id).push({ input, syncCheck: fieldChecks.get(nameField) });
        input.addEventListener('change', () => {
          pendingReorder.add(diagnosis.id);
          scheduleReorder();
        });
        const row = el('section', { class: 'studio-catalogue-row' }, nameField,
          el('div', { class: 'studio-checks studio-catalogue-tools' }, ...chapters.map(c => {
            const checkbox = /** @type {HTMLInputElement} */ (el('input', {
              type: 'checkbox',
              checked: (diagnosis.chapterIds ?? []).includes(c.id),
              onchange: () => {
                const chapterIds = diagnosis.chapterIds ?? [];
                if (!checkbox.checked && pack.cases.some(item => item.chapterId === c.id && item.diagnosisIds.includes(diagnosis.id))) {
                  checkbox.checked = true;
                  toast('Acest diagnostic este folosit de un caz din capitol.', true);
                  return;
                }
                if (!checkbox.checked && chapterIds.length <= 1) {
                  checkbox.checked = true;
                  toast('Diagnosticul are nevoie de cel puțin un capitol.', true);
                  return;
                }
                ctx.remember();
                diagnosis.chapterIds = checkbox.checked ? [...new Set([...chapterIds, c.id])] : chapterIds.filter(id => id !== c.id);
                ctx.changed();
                ctx.render();
              },
            }));
            return el('label', {}, checkbox, c.label);
          }), button([icon('trash', 14), 'Șterge diagnosticul'], () => ctx.actions.deleteDiagnosis(diagnosis), 'button ghost studio-danger-text')));
        rows.set(diagnosis.id, row);
        content.append(row);
      }
      list.append(diagnosisChapter(group, content, {
        open: Boolean(query) || !collapsed.has(group.id),
        onToggle: event => {
          const target = /** @type {HTMLDetailsElement} */ (event.target);
          if (!target.isConnected || query) return;
          if (target.open) collapsed.delete(group.id);
          else collapsed.add(group.id);
        },
      }));
    }
  }
  paintCatalogue();
  work.append(list);
}

export function renderCurriculum(ctx, work) {
  const pack = ctx.draft.pack;
  work.append(el('div', { class: 'studio-title' }, el('h1', {}, 'Pachet & programă')));
  const form = el('div', { class: 'studio-main-form' }, el('section', { class: 'studio-form-section' },
    editableField(ctx, 'Numele pachetului', pack.title || '', value => { pack.title = value; syncPackTitle(value); },
      { maxlength: 200, validate: value => value.trim() ? '' : 'Numele pachetului este obligatoriu.' }),
    editableField(ctx, 'Versiunea pachetului', pack.revision || '', value => { pack.revision = value; },
      { maxlength: 60, help: 'La publicarea unei corecturi, schimbă versiunea. Identificatorii cazurilor rămân stabili.',
        validate: value => value.trim() ? '' : 'Versiunea pachetului este obligatorie.' }),
    editableField(ctx, 'Descriere', pack.description || '', value => { pack.description = value; }, { textarea: true, maxlength: 3000 }),
    editableField(ctx, 'Materia / programa', pack.curriculum.title || '', value => { pack.curriculum.title = value; }, { maxlength: 200 }),
    editableField(ctx, 'Ediție / an universitar', pack.curriculum.edition || '', value => { pack.curriculum.edition = value; }, { maxlength: 100 }),
    editableField(ctx, 'Sursa și dreptul de distribuire', pack.source?.note || '',
      value => { (pack.source ??= { document: '', note: '' }).note = value; },
      { textarea: true, maxlength: 3000, help: 'Pachetul și aplicația au distribuții separate. Include doar imagini și texte pe care le poți distribui.' }),
    el('p', { class: 'studio-note' }, `Identificator stabil: ${pack.id}`)));

  const chapters = el('section', { class: 'studio-form-section' }, el('h2', {}, 'Capitole'));
  for (const chapter of pack.curriculum.chapters) {
    chapters.append(el('div', { class: 'studio-entity-row' },
      editableField(ctx, 'Titlul capitolului', chapter.label, value => { chapter.label = value; syncChapterLabel(chapter.id, value); },
        { controlId: chapter.id, maxlength: 120, validate: value => value.trim() ? '' : 'Titlul capitolului este obligatoriu.' }),
      button(icon('trash', 16), () => ctx.actions.deleteChapter(chapter), 'icon-button studio-danger-icon',
        { 'aria-label': `Șterge capitolul ${chapter.label || ''}`, title: 'Șterge capitolul' })));
  }
  chapters.append(button('Adaugă capitol', () => {
    ctx.remember();
    const chapter = { id: uid('chapter'), label: '' };
    pack.curriculum.chapters.push(chapter);
    for (const scope of pack.curriculum.scopes || []) {
      if (scope.id === 'all' || normalise(scope.label) === 'toata materia') {
        scope.chapterIds = [...new Set([...scope.chapterIds, chapter.id])];
      }
    }
    focusField(chapter.id);
    ctx.changed();
    ctx.render();
  }, 'button secondary'));
  form.append(chapters);

  form.append(el('h2', {}, 'Domenii de examen'), el('p', { class: 'studio-note' }, 'Definește explicit capitolele unui colocviu sau ale examenului final. Aplicația nu presupune unde sunt limitele programei.'));
  for (const scope of pack.curriculum.scopes || []) {
    form.append(el('section', { class: 'studio-scope' },
      el('div', { class: 'studio-entity-row' },
        editableField(ctx, 'Numele evaluării', scope.label, value => { scope.label = value; },
          { controlId: scope.id, maxlength: 160, validate: value => value.trim() ? '' : 'Numele evaluării este obligatoriu.' }),
        button(icon('trash', 16), () => ctx.actions.deleteScope(scope), 'icon-button studio-danger-icon',
          { 'aria-label': `Șterge domeniul ${scope.label || ''}`, title: 'Șterge domeniul' })),
      el('div', { class: 'studio-checks' }, ...pack.curriculum.chapters.map(c => {
        const input = /** @type {HTMLInputElement} */ (el('input', {
          type: 'checkbox',
          checked: scope.chapterIds.includes(c.id),
          onchange: () => {
            if (!input.checked && scope.chapterIds.length <= 1) {
              input.checked = true;
              toast('Domeniul are nevoie de cel puțin un capitol.', true);
              return;
            }
            ctx.remember();
            scope.chapterIds = input.checked ? [...new Set([...scope.chapterIds, c.id])] : scope.chapterIds.filter(id => id !== c.id);
            ctx.changed();
          },
        }));
        return el('label', {}, input, el('span', { 'data-chapter-label': c.id }, c.label || 'Capitol fără nume'));
      }))));
  }
  form.append(button('Adaugă domeniu de examen', () => {
    ctx.remember();
    const scope = { id: uid('scope'), label: '', chapterIds: pack.curriculum.chapters.map(c => c.id) };
    (pack.curriculum.scopes ??= []).push(scope);
    focusField(scope.id);
    ctx.changed();
    ctx.render();
  }, 'button secondary'));
  work.append(form);
}
