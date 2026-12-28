// W Chrome to service worker z jednym plikiem; Firefox bierze listę z manifestu.
if (typeof importScripts === 'function') importScripts('i18n.js');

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

// Pomocnik z folderu updater/ (allow_auto_updates.bat) pobiera nową wersję z GitHuba.
// Po kolei, bo dwie aktualizacje naraz weszłyby sobie w drogę.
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
// Pusty onStartup budzi ten skrypt od razu przy starcie; w razie czego obudzi go wejście na Vntd.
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
    const { reloadedFor, announcedFor, settings } =
        await chrome.storage.local.get(['reloadedFor', 'announcedFor', 'settings']);
    if (reloadedFor !== version || announcedFor === version) return;
    await chrome.storage.local.set({ announcedFor: version });
    I18N.use(settings);
    await chrome.notifications.create('updated', {
        type: 'basic',
        iconUrl: 'icons/128.png',
        title: I18N.t('updatedTitle'),
        message: I18N.t('updatedText', version),
    });
}
announce().catch(() => {});
