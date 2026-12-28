// Keeps the euchre page on the phone so it opens with no connection.
//
// The copy lives in IndexedDB, not in Cache Storage. All the games here share
// one Cache Storage, and Sudoku's service worker deletes every cache but its
// own when it starts up, which would wipe a copy kept there. This worker never
// touches Cache Storage, so Sudoku's offline copy is safe too.
const DB = 'euchre-offline', STORE = 'pages', PAGE = 'index.html';
const PATIENCE = 2500; // how long to wait for the newest page before showing the kept copy
const STUCK = 3000; // a phone's storage can hang without ever answering: count that as a failure

function store(mode, work) {
    return new Promise((resolve, reject) => {
        setTimeout(() => reject(new Error('euchre: storage did not answer')), STUCK);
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
const load = () => store('readonly', (s) => s.get(PAGE));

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

// When this replaces an earlier worker, an old page may still be open. Nothing may
// stop the takeover then, not even broken storage, and the open page is loaded again.
// The hand in progress is saved after every move, so it carries on.
let replacing = false;
self.addEventListener('install', (event) => {
    self.skipWaiting();
    replacing = !!self.registration.active;
    if (!replacing) event.waitUntil(newest().then(keep)); // a first visit is only ready once the copy is on the phone
});
self.addEventListener('activate', (event) => event.waitUntil((async () => {
    await self.clients.claim();
    if (!replacing) return;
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
