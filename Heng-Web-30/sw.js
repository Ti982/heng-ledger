// The cache contains only this version's static application shell, not ledger data.
const RELEASE='38';
const CACHE='heng-shell-v'+RELEASE;
const documentURL=new URL('./index.html?v=38',self.registration.scope).href;
const scope=new URL(self.registration.scope);
const root=new URL('./',scope).href;
// The full application, its CSS and core artwork are embedded in the document.
// Icons and OS launch images are optional, and never delay application installation.
const OPTIONAL=['./ocr-34.bin','./manifest.webmanifest','./heng-logo-rounded.png','./heng-rounded-48.png','./heng-rounded-180.png','./heng-rounded-192.png','./heng-rounded-512.png','./launch-1206x2622-light.png','./launch-1206x2622-dark.png'];
const optionalURLs=new Set(OPTIONAL.map(p=>new URL(p,scope).href));
async function fetchDocument(){
  const options={cache:'no-store',credentials:'same-origin'};
  if(typeof AbortSignal!=='undefined'&&typeof AbortSignal.timeout==='function')options.signal=AbortSignal.timeout(45000);
  const response=await fetch(documentURL,options);
  const mime=response.headers.get('content-type')||'';
  if(!response.ok||response.redirected||new URL(response.url).origin!==scope.origin||!mime.includes('text/html'))throw Error('Offline document unavailable');
  const html=await response.clone().text();
  if(!html.includes('<meta name="heng-release" content="'+RELEASE+'">')||!html.includes('<script id="heng-app-script">')||!html.includes('<style id="heng-inline-style">')||!html.includes('</html>'))throw Error('Unexpected app document');
  // Cache the validated, static HTML only. Preserve CSP and other security headers.
  const headers=new Headers(response.headers);
  for(const key of ['vary','content-encoding','content-length','transfer-encoding'])headers.delete(key);
  return new Response(html,{headers});
}
async function installShell(){
  const cache=await caches.open(CACHE);
  try{
    const response=await fetchDocument();
    await cache.put(root,response);
  }catch(error){
    // A failed install must not touch the previous active version or ledger.
    // Keep an existing V34 document and OCR cache on a transient network failure.
    try{for(const client of await self.clients.matchAll({type:'window',includeUncontrolled:true}))client.postMessage({type:'HENG_INSTALL_FAILED'})}catch{}
    throw error
  }
}
async function readable(cache){
  const doc=await cache.match(root);
  if(!doc)return false;
  const body=await doc.text();
  return body.includes('<meta name="heng-release" content="'+RELEASE+'">')&&body.includes('<script id="heng-app-script">')&&body.includes('</html>');
}
async function repairShell(){
  const cache=await caches.open(CACHE);
  if(!await readable(cache))await cache.put(root,await fetchDocument());
}
// This recovery release must activate without clicking an update button on a stuck screen.
self.addEventListener('install',e=>e.waitUntil((async()=>{await installShell();await self.skipWaiting()})()));
self.addEventListener('activate',e=>e.waitUntil((async()=>{
  // Preserve previous resources for any open, older client during this recovery release.
  await self.clients.claim();
  // Reuse only the unchanged recognition module if already available offline.
  try{
    const key=new URL('./ocr-34.bin',scope).href;
    const old=await caches.match(key,{cacheName:"heng-shell-v37"})||await caches.match(key,{cacheName:"heng-shell-v36"})||await caches.match(key,{cacheName:"heng-shell-v35"})||await caches.match(key,{cacheName:'heng-shell-v34.1'})||await caches.match(key,{cacheName:'heng-shell-v34'});
    if(old)await (await caches.open(CACHE)).put(key,old);
  }catch{}

})()));
function shellKey(request){
  if(request.method!=='GET')return null;
  const url=new URL(request.url);
  if(url.origin!==scope.origin)return null;
  if(request.mode==='navigate'&&(url.href===documentURL||!url.search||/^\?repair=\d+$/.test(url.search))){
    url.search='';url.hash='';
    if(url.href===root||url.href===new URL('./index.html',scope).href)return root;
  }
  return optionalURLs.has(url.href)?url.href:null;
}
async function loadShell(request,key){
  const cache=await caches.open(CACHE);
  const saved=await cache.match(key);
  if(saved)return saved;
  // A missing document is repaired only by an authenticated, coherent release fetch.
  if(key===root){
    try{const response=await fetchDocument();await cache.put(root,response.clone());return response}
    catch{return fetch(request)}
  }
  if(key===new URL('./ocr-34.bin',scope).href){
    const moduleFile=await fetch(request,{integrity:'sha256-jFHLEeChBukqe0SkKuHZrxKUIIwOFh1MrHvpKGxOhNY=',credentials:'omit',redirect:'error'});
    if(moduleFile.ok)await cache.put(key,moduleFile.clone()).catch(()=>{});
    return moduleFile;
  }
  const response=await fetch(request);
  const mime=response.headers.get('content-type')||'';
  if(response.ok&&!response.redirected&&new URL(response.url).origin===scope.origin&&(mime.startsWith('image/')||mime.includes('json')))await cache.put(key,response.clone()).catch(()=>{});
  return response;
}
self.addEventListener('fetch',e=>{const key=shellKey(e.request);if(key)e.respondWith(loadShell(e.request,key))});
self.addEventListener('message',e=>{
  if(!e.source?.url||new URL(e.source.url).origin!==scope.origin)return;
  if(e.data?.type==='HENG_ACTIVATE_UPDATE'){e.waitUntil(self.skipWaiting());return}
  if(['HENG_OFFLINE_STATUS','HENG_REPAIR_SHELL'].includes(e.data?.type)&&e.ports[0])e.waitUntil((async()=>{
    try{
      if(e.data.type==='HENG_REPAIR_SHELL')await repairShell();
      const cache=await caches.open(CACHE);
      const ready=await readable(cache);
      e.ports[0].postMessage({type:'HENG_OFFLINE_STATUS',release:RELEASE,ready});
      // Legacy clients send REPAIR only on an explicit tap in settings after a version mismatch.
      // Never navigate on automatic checks or while the user is entering a transaction.
      if(ready&&e.data.type==='HENG_REPAIR_SHELL'&&e.source.type==='window'&&e.source.frameType==='top-level'&&
         [root,new URL('./index.html',scope).href].includes(e.source.url)){
        await e.source.navigate(root).catch(()=>{});
      }
    }catch{e.ports[0].postMessage({type:'HENG_OFFLINE_STATUS',release:RELEASE,ready:false})}
  })());
});
