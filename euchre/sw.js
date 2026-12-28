// Keeps the euchre page on the phone so it opens with no connection.
//
// The copy lives in IndexedDB, not in Cache Storage. All the games here share
// one Cache Storage, and Sudoku's service worker deletes every cache but its
// own when it starts up, which would wipe a copy kept there. This worker never
// touches Cache Storage, so Sudoku's offline copy is safe too.
const DB = 'euchre-offline', STORE = 'pages', PAGE = 'index.html', MOVED = 'show-new-page';
const PATIENCE = 2500; // how long to wait for the newest page before showing the kept copy

function store(mode, work) {
    return new Promise((resolve, reject) => {
        const open = indexedDB.open(DB, 1);
        open.onupgradeneeded = () => open.result.createObjectStore(STORE);
        open.onerror = () => reject(open.error);
        open.onsuccess = () => {
            const db = open.result;
            try {
                const tx = db.transaction(STORE, mode);
                const request = work(tx.objectStore(STORE));
                tx.oncomplete = () => { db.close(); resolve(request.result); };
                tx.onabort = tx.onerror = () => { db.close(); reject(tx.error); };
            } catch (error) { db.close(); reject(error); }
        };
    });
}
const load = (key = PAGE) => store('readonly', (s) => s.get(key));

// The newest page from the site. A failed or odd answer counts as no answer.
async function newest() {
    const response = await fetch(PAGE, { cache: 'no-cache' });
    if (!response.ok) throw new Error('euchre: page answered ' + response.status);
    const html = await response.text();
    if (!html.includes('id="table"')) throw new Error('euchre: not the game page');
    return html;
}
const keep = (html) => store('readwrite', (s) => s.put(html, PAGE));
const page = (html) => new Response(html, { headers: { 'Content-Type': 'text/html; charset=utf-8' } });

// A phone that already had the game may have an old page open. Note that here, and
// show it the new page once this worker takes over. The hand in progress is saved
// after every move, so it carries on.
self.addEventListener('install', (event) => {
    self.skipWaiting();
    event.waitUntil((async () => {
        const had = await load().catch(() => undefined);
        if (!had) return keep(await newest()); // first visit: only ready once the copy is on the phone
        await newest().then(keep).catch(() => {}); // the old copy stays if this fails
        await store('readwrite', (s) => s.put(true, MOVED)).catch(() => {});
    })());
});
self.addEventListener('activate', (event) => event.waitUntil((async () => {
    await self.clients.claim();
    if (!await load(MOVED).catch(() => false)) return;
    await store('readwrite', (s) => s.delete(MOVED));
    // Not awaited: the reloaded page is answered by this worker, which must finish starting first.
    for (const tab of await self.clients.matchAll({ type: 'window' })) tab.navigate(tab.url).catch(() => {});
})()));

// Opening the game: the newest page if it comes quickly, or else the kept copy.
// A late page is still kept for next time, and a page that can't be kept is still shown.
self.addEventListener('fetch', (event) => {
    if (event.request.mode !== 'navigate') return;
    const fresh = newest();
    event.waitUntil(fresh.then(keep).catch(() => {}));
    event.respondWith((async () => {
        const late = new Promise((resolve) => setTimeout(resolve, PATIENCE));
        const html = await Promise.race([fresh.catch(() => undefined), late]) || await load().catch(() => undefined);
        return html ? page(html) : fresh.then(page, () => fetch(event.request));
    })());
});
