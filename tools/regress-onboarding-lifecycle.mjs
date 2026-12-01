// Evaluated inside the browser; rejects stale DOM during navigation/reload.
export function documentBootStamp(kind,old,expected){
  const stamp=globalThis.performance.timeOrigin;
  const main=document.querySelector(kind==='study'?'#app main#main':'#studio main.studio-landing');
  return stamp!==old&&location.href===expected&&document.readyState!=='loading'&&main?.querySelector('h1')&&document.querySelector('[data-tour-target="settings"]')?stamp:null;
}
