const CACHE_NAME='ai-dev-studio-v15';
const APP_SHELL=['./','./index.html','./style.css','./script.js','./manifest.json','./icon-192.png','./icon-512.png'];
self.addEventListener('install',event=>event.waitUntil(caches.open(CACHE_NAME).then(cache=>cache.addAll(APP_SHELL)).then(()=>self.skipWaiting())));
self.addEventListener('activate',event=>event.waitUntil(caches.keys().then(keys=>Promise.all(keys.filter(key=>key.startsWith('ai-dev-studio-')&&key!==CACHE_NAME).map(key=>caches.delete(key)))).then(()=>self.clients.claim())));
self.addEventListener('fetch',event=>{
  const request=event.request;if(request.method!=='GET')return;
  const url=new URL(request.url);
  if(url.hostname.includes('generativelanguage.googleapis.com'))return;
  if(url.origin!==self.location.origin)return;
  event.respondWith(fetch(request).then(response=>{if(response.ok){const copy=response.clone();caches.open(CACHE_NAME).then(cache=>cache.put(request,copy)).catch(()=>{})}return response}).catch(()=>caches.open(CACHE_NAME).then(cache=>cache.match(request)).then(cached=>cached||new Response('Offline resource unavailable',{status:503,headers:{'Content-Type':'text/plain'}}))));
});
self.addEventListener('message',event=>{
  const data=event.data||{};
  if(data.type==='SKIP_WAITING')self.skipWaiting();
  if(data.type==='SHOW_NOTIFICATION'&&self.registration.showNotification)event.waitUntil(self.registration.showNotification(data.title||'A.I Dev Studio',{body:data.body||'',tag:data.tag||'ai-dev-studio',requireInteraction:Boolean(data.requireInteraction),silent:Boolean(data.silent),data:{url:'./index.html'}}));
});
self.addEventListener('notificationclick',event=>{
  event.notification.close();
  event.waitUntil(self.clients.matchAll({type:'window',includeUncontrolled:true}).then(clients=>{
    for(const client of clients){if('focus'in client){client.focus();return}}
    if(self.clients.openWindow)return self.clients.openWindow('./index.html');
  }));
});
