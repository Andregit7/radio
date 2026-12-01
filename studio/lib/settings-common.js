import { el, button, icon } from './dom.js';
import { activeBuildId, latestRelease } from './sw-client.js';

// Only the explicit Pages-shaped loopback preview rewrites companion links.
// Ordinary dev servers and the public deployment keep their existing URLs.
export function counterpartHref(href, pageUrl = globalThis.location?.href) {
  if (!pageUrl) return href;
  const page = new URL(pageUrl), target = new URL(href);
  if (page.protocol === 'http:' && page.hostname === '127.0.0.1' &&
      /^\/radio\/(?:studio\/)?(?:index\.html)?$/.test(page.pathname) &&
      target.origin === 'https://andregit7.github.io' &&
      ['/radio/', '/radio/studio/'].includes(target.pathname)) {
    return new URL(target.pathname + target.search + target.hash, page.origin).href;
  }
  return href;
}

export function tourSettings(onReplay, counterpart, href) {
  return el('section', { class: 'settings-card full' }, el('h2', {}, icon('info', 19), 'Ghid de utilizare'),
    el('p', {}, 'Parcurge meniurile și află cum se transferă pachetele între cele două aplicații.'),
    el('div', { class: 'button-row' }, button('Reia turul', onReplay, 'button', { 'data-tour-replay': '' }),
      el('a', { class: 'button secondary', href: counterpartHref(href), target: '_blank', rel: 'noopener noreferrer' }, `Deschide RadioEasy ${counterpart}`)));
}

export function installationGuide(app, dataDescription) {
  return el('div', {},
    el('p', {}, `Deschide RadioEasy ${app} direct în Safari, Chrome sau Edge. Instalarea este opțională: poți folosi aplicația și în browser.`),
    el('ol', { class: 'install-steps' },
      el('li', {}, 'iPhone / iPad: Safari → Partajează → Adaugă pe ecranul principal.'),
      el('li', {}, 'Android: Chrome → meniu → Instalează / Adaugă pe ecranul principal.'),
      el('li', {}, 'Windows: Chrome sau Edge → pictograma de instalare din bara de adrese sau meniul browserului.'),
      el('li', {}, 'macOS: Safari → Fișier → Adaugă în Dock; sau instalare din Chrome/Edge.')),
    el('p', { class: 'field-help' }, 'După instalare, deschide aplicația de la pictograma nouă. Dacă datele nu apar, revino în browserul vechi și exportă o copie înainte de a importa materialele în aplicația instalată.'),
    el('p', { class: 'field-help' }, dataDescription),
    el('details', { class: 'help-details' }, el('summary', {}, 'Ai deschis linkul din Discord sau altă aplicație?'),
      el('p', {}, 'Copiază linkul și deschide-l în Safari sau Chrome, nu în browserul intern al aplicației.')));
}

/** Shared version display, using the existing worker identity and network manifest. */
export function buildDetails() {
  const active = el('strong', { 'data-build-active': '' }, 'Se verifică…');
  const latest = el('strong', { 'data-build-latest': '' }, 'Se verifică…');
  const renderActive = () => activeBuildId().then(current => {
    active.textContent = current.state === 'known' ? current.buildId
      : current.state === 'uncontrolled' ? 'Neactivat încă (reîncarcă pagina)' : 'Nu poate fi identificat';
  }).catch(() => { active.textContent = 'Nu poate fi identificat'; });
  renderActive();
  latestRelease().then(value => { latest.textContent = value?.buildId || 'Nu poate fi verificat'; })
    .catch(() => { latest.textContent = 'Nu poate fi verificat'; });
  // First control can arrive shortly after boot. Do not retain listeners on a
  // removed settings view: a single ready continuation suffices, with a bound wait.
  if (globalThis.navigator?.serviceWorker && !navigator.serviceWorker.controller) {
    const worker = navigator.serviceWorker;
    const changed = () => { clearTimeout(timer); worker.removeEventListener('controllerchange', changed); if (active.isConnected) renderActive(); };
    const timer = setTimeout(() => worker.removeEventListener('controllerchange', changed), 10000);
    worker.addEventListener('controllerchange', changed, { once: true });
  }
  return el('div', {}, el('div', { class: 'detail-row' }, el('span', {}, 'Build activ'), active),
    el('div', { class: 'detail-row' }, el('span', {}, 'Ultimul build publicat'), latest));
}
