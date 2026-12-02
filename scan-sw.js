'use strict';
const prefix='free-df-offline:'+self.registration.scope+':';
const cacheName=prefix+/*SCAN_SHELL_VERSION*/;
const shell=new URL('scan/offline.html',self.registration.scope).href;
self.addEventListener('install',event=>event.waitUntil((async()=>{
  const response=await fetch(shell,{cache:'reload'});
  if(!response.ok)throw Error('Offline reader could not be downloaded.');
  const cache=await caches.open(cacheName);
  await cache.put(shell,response);
  await self.skipWaiting();
})()));
self.addEventListener('activate',event=>event.waitUntil((async()=>{
  for(const name of await caches.keys())if(name.startsWith(prefix)&&name!==cacheName)await caches.delete(name);
  await self.clients.claim();
})()));
self.addEventListener('fetch',event=>{
  if(event.request.mode!=='navigate')return;
  const url=new URL(event.request.url),scope=new URL(self.registration.scope);
  if(url.origin!==scope.origin || ![scope.pathname,scope.pathname+'index.html'].includes(url.pathname))return;
  event.respondWith((async()=>{
    try{const response=await fetch(event.request);if(response.ok||response.status<500)return response}catch{}
    return (await (await caches.open(cacheName)).match(shell))||Response.error();
  })());
});

