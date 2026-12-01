import { assetBlob } from './storage.js';
import { el, button, link, icon } from './dom.js';
import { creditsButton } from './credits.js';
import { themeControl } from './appearance.js';
import { APP_VERSION, activePack, isCoursePack, originLabel, act } from './study-state.js';

export function pct(n, total) {
  return total ? Math.round(n / total * 100) : 0;
}

export function bar(value) {
  const fill = el('span');
  fill.style.width = `${Math.max(0, Math.min(100, value))}%`;
  return el('div', { class: 'thin-progress' }, fill);
}

export function heading(title, description, action = null) {
  return el('header', { class: 'page-head' },
    el('div', {}, el('h1', { tabindex: '-1', 'data-page-heading': '' }, title), description ? el('p', {}, description) : null),
    action);
}

export function stat(label, value, info = null) {
  return el('div', { class: 'stat' },
    el('div', {}, el('div', { class: 'stat-label' }, label, info ? infoTip(info) : null), el('div', { class: 'stat-value' }, value)));
}

// One popover lives outside the page flow so that scroll containers such as
// `.table-wrap` cannot clip it.
let tipPopover = null;
let tipOwner = null;

export function closeTip() {
  if (!tipOwner) return;
  delete tipOwner.dataset.pinned;
  tipOwner.classList.remove('open');
  tipOwner.firstChild.setAttribute('aria-expanded', 'false');
  tipOwner = null;
  if (tipPopover) tipPopover.classList.remove('open');
}

function openTip(owner, { title, text }) {
  if (!tipPopover) {
    tipPopover = el('div', { class: 'info-pop', role: 'note' });
    document.body.append(tipPopover);
  }
  if (tipOwner) closeTip();
  tipPopover.replaceChildren(el('strong', { class: 'info-pop-title' }, title), el('p', { class: 'info-pop-body' }, text));
  tipPopover.classList.add('open');
  const trigger = /** @type {HTMLElement} */ (owner.firstChild).getBoundingClientRect();
  const width = tipPopover.offsetWidth;
  const height = tipPopover.offsetHeight;
  const left = Math.min(Math.max(8, trigger.left + trigger.width / 2 - width / 2), innerWidth - width - 8);
  const below = trigger.bottom + 9;
  const above = trigger.top - height - 9;
  const top = below + height > innerHeight - 8 && above > 8 ? above : below;
  tipPopover.style.left = `${left}px`;
  tipPopover.style.top = `${top}px`;
  tipPopover.style.setProperty('--arrow', `${Math.min(Math.max(12, trigger.left + trigger.width / 2 - left), width - 12)}px`);
  tipPopover.classList.toggle('above', top === above);
  owner.classList.add('open');
  owner.firstChild.setAttribute('aria-expanded', 'true');
  tipOwner = owner;
}

export function infoTip(info) {
  const tip = el('button', { type: 'button', class: 'info-button', 'aria-expanded': 'false', 'aria-label': `Explicație: ${info.title}` }, icon('info', 12));
  const wrap = el('span', { class: 'info-tip' }, tip);
  let lastPointerFocus = 0;
  const pinned = () => tipOwner === wrap && wrap.dataset.pinned === 'true';
  const open = () => openTip(wrap, info);
  const close = () => { if (tipOwner === wrap) closeTip(); };
  tip.addEventListener('click', event => {
    event.preventDefault();
    event.stopPropagation();
    if (pinned()) { close(); return; }
    open();
    wrap.dataset.pinned = 'true';
  });
  tip.addEventListener('keydown', event => {
    if (event.key === 'Escape' && tipOwner === wrap) { event.stopPropagation(); event.preventDefault(); close(); }
  });
  wrap.addEventListener('pointerenter', event => { if (event.pointerType === 'mouse' && !pinned() && tipOwner !== wrap) open(); });
  wrap.addEventListener('pointerleave', event => { if (event.pointerType === 'mouse' && !pinned() && tipOwner === wrap) close(); });
  tip.addEventListener('pointerdown', () => { lastPointerFocus = Date.now(); });
  wrap.addEventListener('focusin', event => {
    if (event.target !== tip) return;
    if (Date.now() - lastPointerFocus < 400) return;
    if (!pinned() && tipOwner !== wrap) open();
  });
  wrap.addEventListener('focusout', event => {
    if (pinned()) return;
    if (tipOwner === wrap && !wrap.contains(/** @type {Node | null} */ (event.relatedTarget))) close();
  });
  return wrap;
}

export function bindTipGlobalListeners() {
  window.addEventListener('keydown', event => { if (event.key === 'Escape') closeTip(); });
  window.addEventListener('pointerdown', event => { if (tipOwner && !tipOwner.contains(/** @type {Node | null} */ (event.target))) closeTip(); });
  window.addEventListener('scroll', closeTip, true);
  window.addEventListener('resize', closeTip);
}

export function imageThumb(record, item, className = '', onCleanup) {
  const img = /** @type {HTMLImageElement} */ (el('img', { alt: `Radiografie: ${item.title}`, class: className, loading: 'lazy' }));
  let disposed = false;
  let url;
  const primary = item.images.find(row => row.role !== 'comparison') || item.images[0];
  assetBlob(record, primary.path).then(blob => {
    if (!disposed && blob) {
      url = URL.createObjectURL(blob);
      img.src = url;
    }
  }).catch(() => {});
  onCleanup(() => {
    disposed = true;
    if (url) URL.revokeObjectURL(url);
  });
  return img;
}

export function caseIdFromRoute(route) {
  try { return { id: decodeURIComponent(route.slice(5)) }; }
  catch { return { error: true }; }
}

export function renderUnknownCase(main) {
  main.append(el('div', { class: 'empty-state' },
    el('h2', {}, 'Cazul nu poate fi deschis.'),
    el('p', {}, 'Adresa acestui caz este incompletă sau invalidă.'),
    link('Înapoi la cazuri', '#cases', 'button')));
}

export function retainControl() {
  const node = document.activeElement;
  if (!node?.closest('#app')) return () => {};
  const controls = 'button,a,input,select,textarea,[tabindex]';
  const key = elem => [
    elem.tagName,
    /** @type {HTMLInputElement} */ (elem).type,
    elem.id,
    elem.getAttribute('href'),
    elem.getAttribute('aria-label'),
    elem.getAttribute('placeholder'),
    elem.matches('button,a') ? elem.textContent.trim() : /** @type {HTMLInputElement} */ (elem).labels?.[0]?.textContent.trim(),
    elem.closest('main,nav,aside,header')?.className,
  ].join('|');
  const identity = key(node);
  const matches = () => [...document.querySelectorAll('#app ' + controls.split(',').join(',#app '))].filter(elem => key(elem) === identity);
  const index = matches().indexOf(node);
  const inputNode = /** @type {HTMLInputElement} */ (node);
  const position = typeof inputNode.selectionStart === 'number' ? inputNode.selectionStart : null;
  const end = typeof inputNode.selectionEnd === 'number' ? inputNode.selectionEnd : null;
  return () => {
    if (document.activeElement !== document.body) return;
    const replacement = /** @type {HTMLElement | undefined} */ (matches()[index]);
    if (!replacement) return;
    replacement.focus({ preventScroll: true });
    if (typeof position === 'number' && typeof /** @type {HTMLInputElement} */ (replacement).setSelectionRange === 'function') {
      /** @type {HTMLInputElement} */ (replacement).setSelectionRange(position, end);
    }
  };
}

const navPreferenceKey = 'radioeasy-study-nav-collapsed';
const narrowNav = matchMedia('(max-width: 950px)');
let navPreference;
try { navPreference = localStorage.getItem(navPreferenceKey); } catch {}

export function showUpdateBanner(ctx) {
  const { sw, onActivateUpdate } = ctx;
  const mainShell = document.querySelector('.main-shell');
  if (!mainShell || !sw.hasWaiting || mainShell.querySelector('.update-banner')) return;
  mainShell.prepend(el('div', { class: 'update-banner' }, el('span', {}, 'O versiune nouă este gata.'),
    button('Actualizează acum', act(() => onActivateUpdate()), 'button secondary')));
}

export function shell(ctx) {
  const { state, sw, registerCleanup, onSelectActivePack, onCheckForUpdates, onActivateUpdate, updateCheckLabel } = ctx;
  const record = activePack(state);
  const routes = [['library', 'Bibliotecă', 'book'], ['practice', 'Recapitulare', 'repeat'], ['exam', 'Simulare', 'exam'], ['progress', 'Progres', 'chart']];
  const current = state.route.startsWith('case/') || state.route === 'cases' ? 'library' : state.route;
  const navLink = (route, label, name) => el('a', {
    href: `#${route}`,
    class: `nav-item ${current === route ? 'active' : ''}`,
    title: label,
    'data-tour-target': route,
    'aria-current': current === route ? 'page' : null,
  }, icon(name), el('span', {}, label));
  const brand = el('a', { href: '#library', class: 'brand', 'aria-label': 'RadioEasy' },
    el('img', { src: './icons/icon.svg', alt: '' }), el('span', { class: 'brand-word' }, 'RadioEasy'));
  const desktopToggle = button(icon('menu', 18), () => {
    navPreference = String(!desktopCollapsed());
    try { localStorage.setItem(navPreferenceKey, navPreference); } catch {}
    updateDesktopMenu();
  }, 'icon-button sidebar-toggle', { 'aria-controls': 'study-sidebar-menu' });
  const packSelect = state.packs.length > 1
    ? el('select', {
      class: 'pack-select',
      'aria-label': 'Pachet activ',
      onchange: act(async event => onSelectActivePack(/** @type {HTMLSelectElement} */ (event.target).value)),
    }, ...state.packs.map(row => el('option', { value: row.id, selected: row.id === record?.id },
      `${originLabel(row)} · ${row.pack.title}${isCoursePack(row) ? ` ${row.pack.revision}` : ''}`)))
    : el('span', { class: 'pack-select' }, record ? `${originLabel(record)} · ${record.pack.curriculum.title}` : 'Spațiul tău de studiu');
  const side = el('aside', { class: 'sidebar', id: 'study-sidebar' },
    el('div', { class: 'sidebar-head' }, brand, desktopToggle),
    el('div', { class: 'sidebar-menu', id: 'study-sidebar-menu' },
      el('nav', { class: 'nav-list', 'aria-label': 'Navigare principală' }, ...routes.map(row => navLink(row[0], row[1], row[2]))),
      el('div', { class: 'sidebar-pack' }, el('span', { class: 'field-label' }, 'Pachet activ'), packSelect),
      el('div', { class: 'sidebar-bottom' }, themeControl(),
        button([icon('refresh'), el('span', { 'aria-live': 'polite' }, updateCheckLabel())],
          act(() => onCheckForUpdates()), 'nav-item update-check', { disabled: state.updateChecking, title: 'Verifică actualizările' }),
        navLink('settings', 'Date & setări', 'settings'),
        creditsButton(),
        el('div', { class: 'sidebar-version' }, `v${APP_VERSION}`))));
  const mobileToggle = button(icon('menu', 21), () => setMobileMenu(mobileToggle.getAttribute('aria-expanded') !== 'true'),
    'icon-button mobile-menu-toggle', { 'aria-controls': 'study-sidebar', 'aria-expanded': 'false', 'aria-label': 'Deschide meniul' });
  const top = el('header', { class: 'study-mobile-header' }, mobileToggle, link([el('img', { src: './icons/icon.svg', alt: '' }), 'RadioEasy'], '#library', 'mobile-brand'));
  const main = el('main', { class: 'content', id: 'main', tabindex: '-1' });
  const update = sw.hasWaiting
    ? el('div', { class: 'update-banner' }, el('span', {}, 'O versiune nouă este gata.'), button('Actualizează acum', act(() => onActivateUpdate()), 'button secondary'))
    : null;
  const mobile = el('nav', { class: 'mobile-nav', 'aria-label': 'Navigare mobilă' },
    ...routes.map(([route, label, name]) => el('a', { href: `#${route}`, class: current === route ? 'active' : '', 'data-tour-target': route }, icon(name), el('span', {}, label))),
    el('a', { href: '#settings', class: current === 'settings' ? 'active' : '', 'data-tour-target': 'settings', 'aria-label': 'Date & setări' }, icon('settings'), el('span', {}, 'Setări')));
  const layout = el('div', { class: 'app-shell' }, top, side, el('div', { class: 'main-shell' }, update, main), mobile);
  const desktopCollapsed = () => (navPreference == null ? narrowNav.matches : navPreference === 'true');
  function updateDesktopMenu() {
    const collapsed = desktopCollapsed();
    const label = collapsed ? 'Extinde meniul' : 'Restrânge meniul';
    layout.classList.toggle('nav-collapsed', collapsed);
    desktopToggle.title = label;
    desktopToggle.setAttribute('aria-label', label);
    desktopToggle.setAttribute('aria-expanded', String(!collapsed));
  }
  function setMobileMenu(open) {
    const label = open ? 'Restrânge meniul' : 'Deschide meniul';
    layout.classList.toggle('mobile-menu-open', open);
    mobileToggle.setAttribute('aria-expanded', String(open));
    mobileToggle.setAttribute('aria-label', label);
  }
  side.addEventListener('click', event => { if (/** @type {Element} */ (event.target).closest('a')) setMobileMenu(false); });
  layout.addEventListener('keydown', event => {
    if (event.key === 'Escape' && layout.classList.contains('mobile-menu-open')) {
      setMobileMenu(false);
      mobileToggle.focus();
    }
  });
  narrowNav.addEventListener('change', updateDesktopMenu);
  registerCleanup(() => narrowNav.removeEventListener('change', updateDesktopMenu));
  updateDesktopMenu();
  document.getElementById('app').replaceChildren(layout);
  return main;
}
