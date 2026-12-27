// Keeps the euchre page on the phone so it opens with no connection.
//
// The copy lives in IndexedDB, not in Cache Storage. All the games here share
// one Cache Storage, and Sudoku's service worker deletes every cache but its
// own when it starts up, which would wipe a copy kept there. This worker never
// touches Cache Storage, so Sudoku's offline copy is safe too.
const DB = 'euchre-offline', STORE = 'pages', PAGE = 'index.html';

function store(mode, work) {
    return new Promise((resolve, reject) => {
        const open = indexedDB.open(DB, 1);
        open.onupgradeneeded = () => open.result.createObjectStore(STORE);
        open.onerror = () => reject(open.error);
        open.onsuccess = () => {
            const db = open.result;
            const tx = db.transaction(STORE, mode);
            const request = work(tx.objectStore(STORE));
            tx.oncomplete = () => { db.close(); resolve(request.result); };
            tx.onabort = tx.onerror = () => { db.close(); reject(tx.error); };
        };
    });
}
const load = () => store('readonly', (s) => s.get(PAGE));

// Fetch the newest page and keep it. A failed or odd answer never replaces a good copy.
async function refresh() {
    const response = await fetch(PAGE, { cache: 'no-cache' });
    if (!response.ok) throw new Error('euchre: page answered ' + response.status);
    const html = await response.text();
    if (!html.includes('id="table"')) throw new Error('euchre: not the game page');
    await store('readwrite', (s) => s.put(html, PAGE));
    return html;
}
const page = (html) => new Response(html, { headers: { 'Content-Type': 'text/html; charset=utf-8' } });

self.addEventListener('install', (event) => {
    self.skipWaiting();
    event.waitUntil(refresh());
});
self.addEventListener('activate', (event) => event.waitUntil(self.clients.claim()));

// Opening the game: show the kept copy at once and fetch any update for next time.
self.addEventListener('fetch', (event) => {
    if (event.request.mode !== 'navigate') return;
    const update = refresh();
    event.waitUntil(update.catch(() => {}));
    event.respondWith(
        load().catch(() => undefined).then((html) => html
            ? page(html)
            : update.then(page, () => fetch(event.request)))
    );
});
