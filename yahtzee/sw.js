// Keeps the scorecard on the phone so it opens with no connection.
//
// With a connection the newest page is always shown. The kept copy is only the
// fallback, so a phone can't get stuck on an old version.
//
// The copy lives in IndexedDB, not in Cache Storage. All the games here share one
// Cache Storage, and Sudoku's service worker deletes every cache but its own when
// it starts up. This worker never touches Cache Storage, so Sudoku's copy is safe too.
const DB = 'yahtzee-offline', STORE = 'pages', PAGE = 'index.html';
const PATIENCE = 2500; // how long to wait for the newest page before showing the kept copy
const STUCK = 3000; // a phone's storage can hang without ever answering: count that as a failure

function store(mode, work) {
    return new Promise((resolve, reject) => {
        setTimeout(() => reject(new Error('yahtzee: storage did not answer')), STUCK);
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
const keep = (html) => store('readwrite', (s) => s.put(html, PAGE));

// The newest page from the site. A failed or odd answer, like a Wi-Fi login page, counts as no answer.
async function newest() {
    const response = await fetch(PAGE, { cache: 'no-cache' });
    if (!response.ok) throw new Error('yahtzee: page answered ' + response.status);
    const html = await response.text();
    if (!html.includes('<title>Yahtzee scorecard</title>')) throw new Error('yahtzee: not the scorecard');
    return html;
}
const page = (html) => new Response(html, { headers: { 'Content-Type': 'text/html; charset=utf-8' } });

self.addEventListener('install', (event) => {
    self.skipWaiting();
    // A first visit is only ready once the copy is on the phone. An update must never wait
    // for storage, or broken storage could keep an old worker in charge.
    if (!self.registration.active) event.waitUntil(newest().then(keep));
});
self.addEventListener('activate', (event) => event.waitUntil(self.clients.claim()));

self.addEventListener('fetch', (event) => {
    if (event.request.mode !== 'navigate') return;
    const fresh = newest();
    event.waitUntil(fresh.then(keep).catch(() => {})); // also when it comes too late to show
    event.respondWith((async () => {
        const late = new Promise((resolve) => setTimeout(resolve, PATIENCE));
        const html = await Promise.race([fresh.catch(() => undefined), late]) || await load().catch(() => undefined);
        return html ? page(html) : fresh.then(page, () => fetch(event.request));
    })());
});
