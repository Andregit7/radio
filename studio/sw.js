const VERSION='1.0.3-685e0e360a98',PREFIX=`radioeasy-studio:${self.registration.scope}:`,RETIRED_PREFIX='radia-studio:',CACHE=PREFIX+VERSION;
const FILES=['./','./index.html','./base.css','./studio.css','./landing.css','./annotation-workbench.css','./studio.js','./studio-settings.js','./save-queue.js','./studio-state.js','./studio-editors.js','./studio-actions.js','./draft-storage.js','./landing.js','./annotation-workbench.js','./manifest.webmanifest','./release.json','./icons/icon.svg','./icons/icon-192.png','./icons/icon-512.png','./icons/maskable-512.png','./icons/apple-touch-icon.png','./lib/core.js','./lib/schema.js','./lib/pack-compat.js','./lib/default-pack.js','./lib/zip.js','./lib/archive.js','./lib/archive-worker.js','./lib/dom.js','./lib/credits.js','./lib/annotation-view.js','./lib/appearance.js','./lib/viewer.js','./lib/case-interpretation.js','./lib/sw-client.js','./lib/onboarding.js','./lib/settings-common.js'];
self.addEventListener('install',event=>event.waitUntil((async()=>{
  const cache=await caches.open(CACHE);
  await cache.addAll(FILES.filter(path=>path!=='./release.json').map(path=>new Request(new URL(path,self.registration.scope),{cache:'reload'})));
  try{const res=await fetch(new Request(new URL('./release.json',self.registration.scope),{cache:'reload'}));if(res.ok)await cache.put(new URL('./release.json',self.registration.scope),res);}catch{}
})()));
self.addEventListener('activate',event=>event.waitUntil((async()=>{for(const name of await caches.keys())if((name.startsWith(PREFIX) || name.startsWith(RETIRED_PREFIX)) && name!==CACHE)await caches.delete(name);await self.clients.claim();})()));
self.addEventListener('message',event=>{
  if(event.data?.type==='ACTIVATE_UPDATE')self.skipWaiting();
  if(event.data?.type==='BUILD_ID' && event.ports?.[0])event.ports[0].postMessage({buildId:VERSION.match(/([0-9a-f]{12})$/)?.[1] || VERSION});
});
self.addEventListener('fetch',event=>{const request=event.request,url=new URL(request.url),home=new URL('./',self.registration.scope),index=new URL('./index.html',self.registration.scope);if(request.method!=='GET' || url.origin!==self.location.origin)return;event.respondWith(caches.open(CACHE).then(async cache=>(await cache.match(request)) || (request.mode==='navigate' && (url.pathname===home.pathname || url.pathname===index.pathname)?await cache.match(index):null) || fetch(request)));});
