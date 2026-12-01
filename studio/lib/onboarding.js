import { el, button } from './dom.js';

// Separate per-app/per-phase keys even when both PWAs share an origin.
export const tourKey = (app, phase = 'main') => `radioeasy-tour-v1:${app}:${phase}`;
export function readTour(storage, key) {
  try { return storage?.getItem(key) || null; } catch { return null; }
}
export function writeTour(storage, key, value) {
  try {
    if (value === null) storage?.removeItem(key);
    else storage?.setItem(key, value);
    return Boolean(storage);
  } catch { return false; }
}

/** @typedef {{ title: string, text: string, target?: string }} TourStep */
/** @type {TourStep[]} */
export const studyTour = [
  { title: 'Bine ai venit în RadioEasy Study', text: 'Aici citești radiografii și explicații, îți testezi cunoștințele și urmărești progresul. Nu modifici cazurile aici: pentru editare există RadioEasy Studio.' },
  { title: 'Bibliotecă', target: '[data-tour-target="library"]', text: 'Începe din Bibliotecă. Descarcă pachetul oficial de curs când este disponibil sau alege un pachet deja importat. Deschide toate cazurile, un capitol sau continuă studiul.' },
  { title: 'Importă materiale', target: '[data-tour-target="import-pack"]', text: 'Ai primit un ZIP sau ai editat un pachet în Studio? Alege „Importă pachet” și selectează ZIP-ul. Dacă este o versiune nouă a aceluiași pachet, confirmă înlocuirea după ce termini sesiunea curentă.' },
  { title: 'Recapitulare', target: '[data-tour-target="practice"]', text: 'Exersează diagnosticele și interpretarea. Selectează materia și tipul de exercițiu, apoi răspunde și verifică explicațiile.' },
  { title: 'Simulare', target: '[data-tour-target="exam"]', text: 'Testează-te în condiții de examen. Alege materia și pornește sesiunea; rezultatele sunt disponibile la final.' },
  { title: 'Progres', target: '[data-tour-target="progress"]', text: 'Vezi rezultatele și cazurile parcurse. Progresul, cazurile salvate și materialele sunt păstrate în acest browser, pe acest dispozitiv, nu într-un cont online.' },
  { title: 'Date & setări', target: '[data-tour-target="settings"]', text: 'Aici poți verifica versiunile, instala aplicația, salva sau restaura copii de siguranță și relua acest tur. Salvează o copie completă înainte de a schimba dispozitivul sau a șterge datele browserului.' },
  { title: 'Cum modifici o interpretare?', text: 'Deschide RadioEasy Studio separat. Creează o copie editabilă a cursului sau deschide un ZIP, modifică explicațiile, apoi folosește „Validează și exportă”. Revino în Study și importă ZIP-ul rezultat. Modificările din Studio nu apar automat aici.' },
];
/** @type {TourStep[]} */
export const studioTour = [
  { title: 'Bine ai venit în RadioEasy Studio', text: 'Studio este atelierul de editare: creezi pachete, modifici radiografii, repere și explicații. Pentru citire, exerciții și progres folosești separat RadioEasy Study.' },
  { title: 'Pachet nou', target: '[data-tour-target="new"]', text: 'Creează un pachet personal de la zero. În editor poți adăuga radiografii, capitole, diagnostice și interpretări.' },
  { title: 'Deschide ZIP', target: '[data-tour-target="open"]', text: 'Deschide un ZIP de studiu existent sau alege un pachet dintr-o copie completă Study. Studio lucrează pe o schiță locală, nu modifică fișierul original.' },
  { title: 'Pachet de curs oficial', target: '[data-tour-target="course"]', text: 'Descarcă pachetul oficial, apoi apasă „Creează o copie editabilă”. Modifici copia personală, nu pachetul oficial publicat.' },
  { title: 'Pachete salvate', target: '[data-tour-target="saved"]', text: 'După ce ai creat sau deschis un pachet, îl găsești aici. Modificările se salvează automat în Studio. Așteaptă mesajul „Salvat local” înainte de a închide aplicația; dacă apare „Nesalvat”, nu închide și rezolvă eroarea.' },
  { title: 'Validează și exportă', target: '[data-tour-target="export"]', text: 'După editare, revino la Meniu, selectează pachetul dorit și apasă „Validează și exportă”. Dacă validarea semnalează probleme, corectează-le. Păstrează ZIP-ul exportat ca fișier separat.' },
  { title: 'Transferă în Study', text: 'Deschide RadioEasy Study → Bibliotecă → Importă pachet și alege ZIP-ul exportat. Confirmă înlocuirea dacă este cazul. Salvarea automată în Studio NU sincronizează pachetele din Study; trebuie să repeți exportul și importul după fiecare editare pe care vrei să o vezi în Study.' },
  { title: 'Date & setări', target: '[data-tour-target="settings"]', text: 'Verifică buildurile, instalarea, aspectul și reia turul oricând. Când deschizi prima dată un pachet după acest tur, îți arătăm și meniurile editorului.' },
];
/** @type {TourStep[]} */
export const editorTour = [
  { title: 'Editorul de pachete', target: '[data-tour-target="editor-menu"]', text: 'În acest spațiu editezi pachetul selectat. Butonul Meniu te întoarce la pagina principală, de unde poți exporta ZIP-ul.' },
  { title: 'Cazuri & repere', target: '[data-tour-target="editor-cases"]', text: 'Deschide lista cazurilor, alege o radiografie sau adaugă una într-un capitol. În zona de lucru poți edita imaginile, reperele, observațiile, diagnosticul principal și interpretarea.' },
  { title: 'Diagnostice', target: '[data-tour-target="editor-catalogue"]', text: 'Organizează lista de diagnostice din pachet. Când editezi un caz din "Cazuri & Repere -> Observații -> Detalii caz -> Diagnosticul pozitiv", lista de diagnostice care îți e arătată e luată de aici. Diagnosticul ales în "Detalii Caz" e folosit pentru funcțiile de căutare rapidă a cazului în bibliotecă și generare automată de nume pentru cazuri' },
  { title: 'Programă', target: '[data-tour-target="editor-curriculum"]', text: 'Organizează capitolele și materia de studiu. Un caz trebuie să aparțină unui capitol. De asemenea poți schimba date despre pachet precum Versiunea, Anul universitar, Sursa și drepturile de autor etc' },
  { title: 'Salvare automată', target: '#save-status', text: 'Studio salvează modificările local, automat. Așteaptă „Salvat local”; dacă apare „Nesalvat”, nu închide aplicația. Pentru a vedea schimbările în Study, revino la Meniu, validează și exportă, apoi importă ZIP-ul în Study.' },
];

/** Pure step navigation: no click on the underlying application, no data writes. */
export function tourIndex(index, delta, length) {
  return Math.max(0, Math.min(length - 1, index + delta));
}

/**
 * A modal tour deliberately makes the application inert. The spotlight is a
 * visual reference, not a way to trigger imports/deletes/exports. Next/back and
 * the highlighted area advance the guide; a missing target is explained.
 * @param {{app: string, phase?: string, steps: TourStep[], onEnd?: (result: string) => void}} options
 */
export function createTour({ app, phase = 'main', steps, onEnd = () => {} }) {
  const key = tourKey(app, phase);
  let storage;
  try { storage = globalThis.localStorage; } catch {}
  let result = readTour(storage, key);
  /** @type {HTMLDialogElement | null} */
  let dialog = null;
  let frame = 0;
  let index = 0;
  /** @type {HTMLElement | null} */
  let previousFocus = null;
  let spotlight = null;
  let panel = null;
  let fallback = null;
  let currentTarget = null;
  let observer = null;
  let resizeObserver = null;
  const queuePosition = () => { if (!frame) frame = requestAnimationFrame(position); };
  const cancelFrame = () => { if (frame) cancelAnimationFrame(frame); frame = 0; };
  function dispose() {
    cancelFrame();
    observer?.disconnect();
    resizeObserver?.disconnect();
    observer = resizeObserver = null;
    window.removeEventListener('resize', queuePosition);
    window.removeEventListener('scroll', queuePosition, true);
    window.visualViewport?.removeEventListener('resize', queuePosition);
    const old = dialog;
    dialog = null;
    if (old?.open) old.close();
    old?.remove();
    if (previousFocus?.isConnected) previousFocus.focus({ preventScroll: true });
    else /** @type {HTMLElement | null} */ (document.querySelector('main'))?.focus({ preventScroll: true });
  }
  function finish(value) {
    result = value;
    writeTour(storage, key, value);
    dispose();
    onEnd(value);
  }
  function targetFor(step) {
    if (!step.target) return null;
    const nodes = [...document.querySelectorAll(step.target)];
    return nodes.find(node => {
      const r = node.getBoundingClientRect();
      const style = getComputedStyle(node);
      return r.width > 0 && r.height > 0 && style.visibility !== 'hidden' && style.display !== 'none';
    }) || null;
  }
  function position() {
    frame = 0;
    if (!dialog?.open) return;
    const step = steps[index];
    const target = targetFor(step);
    if (target !== currentTarget) {
      if (currentTarget) resizeObserver?.unobserve(currentTarget);
      currentTarget = target;
      if (target) {
        target.scrollIntoView({ block: 'nearest', inline: 'nearest', behavior: 'instant' });
        resizeObserver?.observe(target);
      }
    }
    const r = target?.getBoundingClientRect();
    const width = dialog.clientWidth, height = dialog.clientHeight;
    const left = Math.max(4, (r?.left ?? 0) - 5);
    const top = Math.max(4, (r?.top ?? 0) - 5);
    const right = Math.min(width - 4, (r?.right ?? 0) + 5);
    const bottom = Math.min(height - 4, (r?.bottom ?? 0) + 5);
    const visible = Boolean(r && right > left && bottom > top);
    spotlight.hidden = !visible;
    fallback.hidden = !step.target || visible;
    if (visible) {
      Object.assign(spotlight.style, { left: `${left}px`, top: `${top}px`, width: `${right-left}px`, height: `${bottom-top}px` });
    }
    const pw = panel.offsetWidth, ph = panel.offsetHeight;
    let x = Math.max(8, (width - pw) / 2), y = Math.max(8, (height - ph) / 2);
    if (visible) {
      const gap = 14;
      if (width - right >= pw + gap + 8) { x = right + gap; y = Math.max(8, Math.min(top, height - ph - 8)); }
      else if (left >= pw + gap + 8) { x = left - pw - gap; y = Math.max(8, Math.min(top, height - ph - 8)); }
      else if (height - bottom >= ph + gap + 8) y = bottom + gap;
      else if (top >= ph + gap + 8) y = top - ph - gap;
      else y = Math.max(8, height - ph - 8);
    }
    Object.assign(panel.style, { left: `${x}px`, top: `${y}px` });
  }
  function move(delta) { index = tourIndex(index, delta, steps.length); draw(); }
  function draw() {
    cancelFrame();
    resizeObserver?.disconnect();
    currentTarget = null;
    const step = steps[index];
    const last = index === steps.length - 1;
    spotlight = button('', () => { if (last) finish('completed'); else move(1); }, 'tour-spotlight', { tabindex: '-1', 'aria-hidden': 'true', 'data-tour-spotlight': '', hidden: true });
    fallback = el('p', { class: 'tour-fallback', hidden: true }, 'Această comandă apare când este disponibilă în meniul tău. Poți continua turul.');
    const title = el('h2', { id: 'radioeasy-tour-title', 'data-tour-title': '', tabindex: '-1' }, step.title);
    panel = el('section', { class: 'tour-panel' },
      el('div', { class: 'tour-counter' }, `Tur ghidat · ${index + 1} / ${steps.length}`),
      title, el('p', { class: 'tour-description' }, step.text), fallback,
      step.target ? el('p', { class: 'tour-fallback' }, 'Apasă zona evidențiată sau butonul de mai jos pentru a continua. Comanda reală rămâne neatinsă.') : null,
      el('p', { class: 'tour-reminder' }, 'Poți relua turul oricând din „Date & setări”.'),
      el('div', { class: 'tour-actions' },
        button('Sari peste', () => finish('skipped'), 'button ghost', { 'data-tour-skip': '' }),
        button('Înapoi', () => move(-1), 'button secondary', { 'data-tour-back': '', disabled: index === 0 }),
        last ? button('Gata', () => finish('completed'), 'button', { 'data-tour-finish': '' })
          : button('Continuă', () => move(1), 'button', { 'data-tour-next': '' })));
    dialog.replaceChildren(spotlight, panel);
    resizeObserver?.observe(panel);
    position();
    queuePosition();
    title.focus({ preventScroll: true });
  }
  function start() {
    if (dialog?.open) return;
    if (document.querySelector('dialog[open]')) return;
    previousFocus = /** @type {HTMLElement | null} */ (document.activeElement);
    index = 0;
    dialog = /** @type {HTMLDialogElement} */ (el('dialog', { class: 'tour-dialog', 'data-tour': `${app}:${phase}`, 'aria-labelledby': 'radioeasy-tour-title' }));
    dialog.addEventListener('cancel', event => { event.preventDefault(); finish('skipped'); });
    dialog.addEventListener('close', () => { if (dialog && !dialog.open) dispose(); });
    document.body.append(dialog);
    dialog.showModal();
    window.addEventListener('resize', queuePosition);
    window.addEventListener('scroll', queuePosition, true);
    window.visualViewport?.addEventListener('resize', queuePosition);
    if (globalThis.MutationObserver) {
      observer = new globalThis.MutationObserver(queuePosition);
      const root = document.getElementById(app === 'study' ? 'app' : 'studio');
      if (root) observer.observe(root, { childList: true, subtree: true, attributes: true, attributeFilter: ['class', 'hidden'] });
    }
    if (globalThis.ResizeObserver) resizeObserver = new globalThis.ResizeObserver(queuePosition);
    draw();
  }
  return {
    start,
    maybeStart: () => { if (!result) start(); },
    get result() { return result; },
    reset() { result = null; writeTour(storage, key, null); },
  };
}
