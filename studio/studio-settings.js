import { el, button, icon, toast } from './lib/dom.js';
import { themeControl } from './lib/appearance.js';
import { buildDetails, installationGuide, tourSettings } from './lib/settings-common.js';
import { defaultPackBaseUrl, fetchDefaultPackManifest } from './lib/default-pack.js';
import { creditsButton } from './lib/credits.js';

export function studioSettings({ onBack, onReplay, onUpdate, onRefresh, updateChecking, updateLabel, officialPack, prompt, onInstall }) {
  const latestPack = el('strong', {}, 'Se verifică…');
  fetchDefaultPackManifest(defaultPackBaseUrl(location.href)).then(manifest => {
    latestPack.textContent = manifest ? `versiunea ${manifest.revision}` : 'Nedisponibil';
  }).catch(() => { latestPack.textContent = 'Nu poate fi verificat'; });
  return el('main', { class: 'studio-settings-page', id: 'studio-main', tabindex: '-1' },
    el('header', { class: 'page-head' }, el('div', {}, el('h1', {}, 'Date & setări'), el('p', {}, 'Ghid de utilizare, actualizări, instalare și preferințe.')),
      button([icon('back', 16), 'Meniu'], onBack, 'button secondary')),
    el('div', { class: 'settings-grid' },
      tourSettings(onReplay, 'Study', 'https://andregit7.github.io/radio/#library'),
      el('section', { class: 'settings-card' }, el('h2', {}, icon('refresh', 19), 'Versiuni și actualizări'),
        buildDetails(),
        el('div', { class: 'detail-row' }, el('span', {}, 'Pachet de curs descărcat'), el('strong', {}, officialPack ? `versiunea ${officialPack.revision}` : 'Nedescărcat')),
        el('div', { class: 'detail-row' }, el('span', {}, 'Ultimul pachet publicat'), latestPack),
        el('div', { class: 'button-row' },
          button([icon('refresh', 15), el('span', { 'aria-live': 'polite' }, updateLabel)], onUpdate, 'button secondary update-check', { disabled: updateChecking }),
          button('Reîncarcă forțat', () => { if (!navigator.onLine) { toast('Conectează-te la internet înainte de reparare.', true); return; } return onRefresh(); }, 'button ghost')),
        el('p', { class: 'field-help' }, 'Verificarea actualizează aplicația și copia de curs disponibilă pentru editare. Schițele personale nu sunt înlocuite.')),
      el('section', { class: 'settings-card' }, el('h2', {}, icon('plus', 19), 'Instalează RadioEasy Studio'),
        prompt ? button('Instalează aplicația', onInstall) : null,
        installationGuide('Studio', 'Pentru transferul unui pachet între dispozitive sau către Study, folosește „Validează și exportă”, apoi deschide ZIP-ul în Studio sau importă-l în Study.')),
      el('section', { class: 'settings-card' }, el('h2', {}, icon('shield', 19), 'Datele rămân pe dispozitiv'),
        el('p', {}, 'Schițele sunt salvate automat în acest browser. Așteaptă mesajul „Salvat local”. Nu sunt sincronizate cu Study sau cu alte dispozitive.'),
        el('p', {}, 'Păstrează ZIP-urile exportate înainte de a șterge datele browserului sau a schimba dispozitivul.')),
      el('section', { class: 'settings-card' }, el('h2', {}, icon('settings', 19), 'Aspect și informații'), themeControl(), creditsButton('button secondary'))));
}
