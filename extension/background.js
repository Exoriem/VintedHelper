// Rozszerzenie wczytane z folderu czyta pliki prosto z dysku, więc po "git pull"
// manifest na dysku ma nowszą wersję niż ta, która działa. Wtedy się przeładowujemy.
async function checkUpdate() {
    const running = chrome.runtime.getManifest().version;
    const res = await fetch(chrome.runtime.getURL('manifest.json'), { cache: 'no-store' });
    const { version } = await res.json();
    if (version === running) return null;
    // Jedna próba na wersję, żeby nigdy nie wpaść w pętlę przeładowań.
    const { reloadedFor } = await chrome.storage.local.get('reloadedFor');
    if (reloadedFor === version) return null;
    await chrome.storage.local.set({ reloadedFor: version });
    setTimeout(() => chrome.runtime.reload(), 200);
    return 'reloading';
}

// Pomocnik z folderu updater/ (instaluj.bat) robi "git fetch" i "git pull".
// Po kolei, bo dwa polecenia git naraz w jednym repozytorium się blokują.
let queue = Promise.resolve();
function helper(cmd) {
    queue = queue.then(() => chrome.runtime.sendNativeMessage('com.exoriem.vintedhelper', { cmd })
        .catch(() => ({ ok: false, error: 'no-helper' })));
    return queue;
}

async function update() {
    const res = await helper('update');
    if (res.ok) await checkUpdate();
    return res;
}

const handlers = {
    'check-update': checkUpdate,
    'remote-check': () => helper('check'),
    'remote-update': update,
};

chrome.runtime.onMessage.addListener((msg, _sender, reply) => {
    if (!Object.hasOwn(handlers, msg)) return false;
    handlers[msg]().then(reply, () => reply(null));
    return true;
});

// Raz na uruchomienie przeglądarki aktualizujemy się sami, a po przeładowaniu dajemy znać.
// Pusty onStartup budzi ten skrypt od razu przy starcie; w razie czego obudzi go wejście na Vinted.
chrome.runtime.onStartup.addListener(() => {});

async function updateOncePerSession() {
    const { checked } = await chrome.storage.session.get('checked');
    if (checked) return;
    await chrome.storage.session.set({ checked: true });
    await update();
}
updateOncePerSession().catch(() => {});

async function announce() {
    const { version } = chrome.runtime.getManifest();
    const { reloadedFor, announcedFor } = await chrome.storage.local.get(['reloadedFor', 'announcedFor']);
    if (reloadedFor !== version || announcedFor === version) return;
    await chrome.storage.local.set({ announcedFor: version });
    await chrome.notifications.create('updated', {
        type: 'basic',
        iconUrl: 'icons/128.png',
        title: 'Vinted Helper zaktualizowany',
        message: `Działa już wersja ${version}.`,
    });
}
announce().catch(() => {});
