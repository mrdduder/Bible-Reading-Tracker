/* Newest version first; the saved copy when there is no signal (or it takes over 3 seconds). */
const C='bible-files-v2',F=['./','index.html','manifest.webmanifest','open-bible-180.png','open-bible-192.png','open-bible-512.png'];
self.addEventListener('install',e=>{e.waitUntil(caches.open(C).then(c=>c.addAll(F.map(u=>new Request(u,{cache:'reload'})))).then(()=>self.skipWaiting()))});
self.addEventListener('activate',e=>{e.waitUntil(caches.keys().then(k=>Promise.all(k.filter(x=>x.startsWith('bible-')&&x!==C).map(x=>caches.delete(x)))).then(()=>self.clients.claim()))});
self.addEventListener('fetch',e=>{
  const r=e.request;if(r.method!=='GET'||new URL(r.url).origin!==location.origin||r.url.includes('/remind/'))return; // calendar files go straight to the iPhone
  const net=fetch(r.url,{cache:'no-cache'}).then(async x=>{if(x.ok){const k=x.clone();await(await caches.open(C)).put(r,k)}return x});
  e.waitUntil(net.catch(()=>{}));
  const saved=()=>caches.open(C).then(async c=>await c.match(r,{ignoreSearch:true})||(r.mode==='navigate'?c.match('index.html'):undefined));
  const slow=new Promise(ok=>setTimeout(ok,3000)).then(saved).then(x=>x||net);
  e.respondWith(Promise.race([net,slow]).catch(()=>saved().then(x=>x||Response.error())));
});
