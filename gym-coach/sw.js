// Service worker: l'app funziona anche offline (palestra senza campo!).
const VERSION = 'v54';
const CORE = ['./', 'index.html', 'css/fonts.css', 'css/style.css', 'css/theme.css', 'js/app.js', 'js/store.js', 'js/ui.js', 'js/ai.js', 'js/plans.js', 'js/training.js', 'js/coach.js', 'js/nutrition.js', 'js/progress.js', 'js/reminders.js', 'js/lock.js', 'js/account.js', 'js/theme.js', 'js/sound.js', 'js/fx.js', 'js/chats.js', 'js/bio.js', 'js/install.js', 'js/salute.js', 'js/voice.js', 'js/risveglio.js', 'js/schede.js', 'js/cardio.js', 'js/diario.js', 'js/nutri.js',
  'data/exercises.json', 'data/risveglio.json', 'data/cardio.json', 'manifest.webmanifest', 'icons/icon.svg', 'img/risveglio-sole.webp', 'icons/icon-192.png', 'icons/apple-touch-icon.png',
  'fonts/HTxwL3I-JCGChYJ8VI-L6OO_au7B46r2z3bWuYMBYro.woff2', 'fonts/HTxwL3I-JCGChYJ8VI-L6OO_au7B47b1z3bWuYMBYro.woff2', 'fonts/HTxwL3I-JCGChYJ8VI-L6OO_au7B4873z3bWuYMBYro.woff2', 'fonts/UcC73FwrK3iLTeHuS_nVMrMxCp50SjIa1ZL7W0Q5nw.woff2'];

// Le immagini degli esercizi stanno in una cache che NON cambia a ogni versione: si scaricano una volta sola.
// (Prima ogni aggiornamento riscaricava ~10 MB di immagini e, se chiudevi l'app prima della fine, l'aggiornamento restava a metà.)
const IMG = 'img';

self.addEventListener('install', (e) => {
  e.waitUntil((async () => {
    const c = await caches.open(VERSION);
    await c.addAll(CORE);                   // solo i file essenziali: l'aggiornamento è veloce
    self.skipWaiting();
  })());
});

// Scarica in anticipo le immagini che mancano (per l'uso offline), a richiesta dell'app e senza bloccare gli aggiornamenti
async function prefetchImages() {
  try {
    const c = await caches.open(IMG);
    const lib = await (await fetch('data/exercises.json')).json();
    const rv = await (await fetch('data/risveglio.json')).json();
    const todo = [];
    for (const u of new Set([...lib, ...rv.items].flatMap(x => x.img))) if (!(await c.match(u))) todo.push(u);
    for (let i = 0; i < todo.length; i += 6) await Promise.all(todo.slice(i, i + 6).map(u => c.add(u).catch(() => {})));
  } catch {}
}
self.addEventListener('message', (e) => { if (e.data === 'prefetch') e.waitUntil(prefetchImages()); });

self.addEventListener('activate', (e) => {
  e.waitUntil((async () => {
    for (const k of await caches.keys()) if (k !== VERSION && k !== IMG) await caches.delete(k);
    await self.clients.claim();
  })());
});

// cache-first per i file dell'app; richieste esterne (Gemini, foto dei piatti) mai toccate
self.addEventListener('fetch', (e) => {
  const u = new URL(e.request.url);
  if (e.request.method !== 'GET' || u.origin !== location.origin) return;
  const isImg = /\/img\//.test(u.pathname);
  e.respondWith((async () => {
    const hit = await caches.match(e.request, { ignoreSearch: true });
    if (hit) { if (!isImg) fetch(e.request).then(r => r.ok && caches.open(VERSION).then(c => c.put(e.request, r))).catch(() => {}); return hit; }
    try {
      const r = await fetch(e.request);
      if (isImg && r.ok) { const cl = r.clone(); caches.open(IMG).then(c => c.put(e.request, cl)); }
      return r;
    } catch { return caches.match('index.html'); }
  })());
});
