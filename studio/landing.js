import {initAppearance,themeControl} from './lib/appearance.js';
import {el,button,icon,modal} from './lib/dom.js';
import {creditsButton} from './lib/credits.js';

initAppearance();

function draftSourceLabel(source){
  if(source==='course-copy')return 'Copie a pachetului de curs';
  if(source==='backup-course')return 'Copie a pachetului de curs din backup';
  if(source==='backup-personal')return 'Copie din backup';
  return 'Pachet personal';
}

function packChoice(title,detail,onChoose){
  return button([
    icon('book',18),
    el('span',{},el('strong',{},title || 'Pachet fără titlu'),el('small',{},detail)),
    icon('chevron',15),
  ],onChoose,'studio-draft-choice');
}

function chooseDraft(drafts,activeId,onOpenDraft,onDeleteDraft){
  const list=el('div',{class:'studio-draft-picker'},...drafts.map(draft=>el('div',{class:'studio-draft-row'},
    packChoice(draft.title,`${draftSourceLabel(draft.source)} · v${draft.revision}${draft.id===activeId?' · Deschis ultima dată':''}`,()=>{
      dialog.close();
      return onOpenDraft(draft.id);
    }),
    onDeleteDraft?button(icon('trash',16),()=>onDeleteDraft(draft,dialog),'icon-button studio-draft-delete',{'aria-label':`Șterge pachetul ${draft.title || ''}`,title:'Șterge pachetul'}):null)));
  const dialog=modal('Pachete salvate',list,[button('Înapoi',()=>dialog.close(),'button secondary')]);
}

export function chooseBackupPack(packs,onChoose){
  const list=el('div',{class:'studio-draft-picker'},...packs.map(({entry,title,official})=>
    packChoice(title,`${official?'Pachet de curs din backup':'Pachet personal din backup'} · v${entry.revision}`,()=>{
      dialog.close();
      return onChoose(entry);
    })));
  const dialog=modal('Alege pachetul din backup',list,[button('Renunță',()=>dialog.close(),'button secondary')]);
}

export function studioLanding({drafts,activeId,onNew,onOpenZip,onOpenDraft,onDeleteDraft,onExport,onUpdate,updateChecking,updateLabel,onSettings,
  officialPack,onDownloadCourse,onCopyCourse,courseChecking}){
  const active=drafts.find(row=>row.id===activeId);
  const saved=drafts.length?button([icon('book',18),'Pachete salvate'],()=>chooseDraft(drafts,activeId,onOpenDraft,onDeleteDraft),'button secondary',{'data-tour-target':'saved'}):null;
  return el('main', { class: 'studio-landing', id: 'studio-main', tabindex: '-1' },
    el('section',{class:'studio-launch-card','aria-labelledby':'studio-launch-title'},
      el('div',{class:'studio-launch-brand'},
        el('img',{src:'./icons/icon.svg',alt:'',width:56,height:56}),
        el('h1',{id:'studio-launch-title'},'RadioEasy Studio')),
      el('div',{class:'studio-launch-actions'},
        button([icon('plus',18),'Pachet nou'],onNew,'button',{'data-tour-target':'new'}),
        button([icon('upload',18),'Deschide ZIP'],onOpenZip,'button secondary',{'data-tour-target':'open'}),
        saved,
        button([icon('download',18),'Validează și exportă'],onExport,'button secondary',{disabled:!active,'aria-describedby':'studio-launch-pack','data-tour-target':'export'}),
        button([icon('refresh',18),el('span',{'aria-live':'polite'},updateLabel)],onUpdate,'button secondary update-check',{disabled:updateChecking||courseChecking}),
        button([icon('settings',18),'Date & setări'],onSettings,'button secondary',{'data-tour-target':'settings'})),
      el('section',{class:'studio-course-pack','aria-labelledby':'studio-course-title','data-tour-target':'course'},
        el('div',{},el('h2',{id:'studio-course-title'},'Pachet de curs oficial'),
          officialPack?el('p',{},`${officialPack.title} · v${officialPack.revision}`):null),
        button(officialPack?[icon('plus',16),'Creează o copie editabilă']:[icon('download',16),'Descarcă pachetul de curs'],
          officialPack?onCopyCourse:onDownloadCourse,'button secondary studio-course-action',{disabled:updateChecking||courseChecking})),
      el('footer',{class:'studio-launch-preferences'},
        el('div',{class:'studio-launch-preferences-row'},
          themeControl(),
          el('p',{class:'studio-launch-current',id:'studio-launch-pack'},active?['Pachet selectat: ',el('strong',{},active.title || 'Pachet fără titlu')]:'Deschide un pachet pentru a-l valida și exporta.'),
          creditsButton('button secondary')),
        el('span',{class:'studio-launch-status',id:'save-status',role:'status'}))));
}

export function studioWorkspaceHeader({title,source,onMenu,status}){
  return el('header',{class:'studio-workspace-header'},
    button([icon('back',16),'Meniu'],onMenu,'button secondary',{'data-tour-target':'editor-menu'}),
    el('div',{class:'studio-workspace-pack'},
      el('strong',{title},title || 'Pachet fără titlu'),
      source?el('span',{class:'studio-workspace-source'},draftSourceLabel(source)):null,
      el('span',{class:'save-status',id:'save-status','aria-live':'polite'},status)));
}
