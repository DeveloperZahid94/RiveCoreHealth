// Makes a clinic's portal open quickly and explain itself without a connection.
// It keeps the app's own files and nothing else: no answer of the API is ever stored,
// so no appointment or record stays on a phone that is lent or lost (P-10).
const FILES = 'rc-portal-files-1';
const SHELL = '/index.html';
const MOST = 120;

self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(FILES).then((c) => c.add(new Request(SHELL, { cache: 'reload' }))).then(() => self.skipWaiting()));
});
self.addEventListener('activate', (event) => {
  event.waitUntil(caches.keys().then((names) => Promise.all(names.filter((n) => n.startsWith('rc-portal-') && n !== FILES).map((n) => caches.delete(n)))).then(() => self.clients.claim()));
});

self.addEventListener('fetch', (event) => {
  const { request } = event, url = new URL(request.url);
  if (request.method !== 'GET' || url.origin !== location.origin || url.pathname.startsWith('/api/')) return;
  if (request.mode === 'navigate') event.respondWith(page(request));
  // Built files have their content in the name: one that was kept is never out of date.
  else if (/-[\w-]{8}\.(js|css|woff2)$/.test(url.pathname)) event.respondWith(file(request));
});

/** The newest page; the kept one only without a connection. */
async function page(request) {
  const cache = await caches.open(FILES);
  try {
    const answer = await fetch(request);
    if (answer.ok && answer.headers.get('content-type')?.startsWith('text/html')) await cache.put(SHELL, answer.clone());
    return answer;
  } catch (error) {
    const kept = await cache.match(SHELL);
    if (kept) return kept;
    throw error;
  }
}
async function file(request) {
  const cache = await caches.open(FILES);
  const kept = await cache.match(request);
  if (kept) return kept;
  const answer = await fetch(request);
  if (answer.ok) {
    await cache.put(request, answer.clone());
    const all = await cache.keys(); // files of old versions go first
    await Promise.all(all.filter((r) => new URL(r.url).pathname !== SHELL).slice(0, -MOST).map((r) => cache.delete(r)));
  }
  return answer;
}
