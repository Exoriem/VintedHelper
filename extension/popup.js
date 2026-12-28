'use strict';

const $ = sel => document.querySelector(sel);
const store = chrome.storage.local;
const { t: tr } = I18N;
let settings = { ...VH.DEFAULTS };
let clearArmed = 0;

// Komunikat na dole, opcjonalnie z przyciskiem "Cofnij".
function say(text, undo = null) {
    $('#msg').textContent = text;
    $('#undo').hidden = !undo;
    $('#undo').onclick = undo;
}

async function allItems() {
    const all = await store.get(null);
    return Object.fromEntries(Object.entries(all).filter(([k]) => k.startsWith(VH.PREFIX)));
}

// Same klucze czyta się wielokrotnie szybciej niż całą historię (getKeys: Chrome 130+).
async function itemKeys() {
    const keys = store.getKeys ? await store.getKeys() : Object.keys(await store.get(null));
    return keys.filter(k => k.startsWith(VH.PREFIX));
}

async function showCount() {
    $('#count').textContent = (await itemKeys()).length.toLocaleString(I18N.lang);
}

function render() {
    document.querySelectorAll('[data-setting]').forEach(el => { el.checked = settings[el.dataset.setting]; });
    document.querySelectorAll('[name=mode]').forEach(el => { el.checked = el.value === settings.mode; });
    $('#dim-options').hidden = settings.mode !== 'dim';
    $('#opacity').value = Math.round(settings.dimOpacity * 100);
    $('#opacity-out').textContent = `${Math.round(settings.dimOpacity * 100)}%`;
    $('#dwell').value = settings.dwellMs / 1000;
    $('#dwell-out').textContent = `${(settings.dwellMs / 1000).toLocaleString(I18N.lang, { minimumFractionDigits: 1 })} s`;
    $('#language').value = I18N.lang;
}

// Wszystkie teksty w wybranym języku; elementy mają klucze w atrybutach data-i18n*.
function translate() {
    I18N.use(settings);
    document.documentElement.lang = I18N.lang;
    document.querySelectorAll('[data-i18n]').forEach(el => { el.textContent = tr(el.dataset.i18n); });
    document.querySelectorAll('[data-i18n-title]').forEach(el => { el.title = tr(el.dataset.i18nTitle); });
    document.querySelectorAll('[data-i18n-aria-label]').forEach(el => {
        el.setAttribute('aria-label', tr(el.dataset.i18nAriaLabel));
    });
    renderUpdate();
}

function change(patch) {
    settings = { ...settings, ...patch };
    render();
    store.set({ settings });
}

document.querySelectorAll('[data-setting]').forEach(el => {
    el.onchange = () => change({ [el.dataset.setting]: el.checked });
});
document.querySelectorAll('[name=mode]').forEach(el => {
    el.onchange = () => change({ mode: el.value });
});
$('#language').onchange = e => {
    settings.language = e.target.value;
    translate();
    change({});
    renderSaved();
    showCount();
    say('');
};
$('#opacity').oninput = e => change({ dimOpacity: e.target.value / 100 });
$('#dwell').oninput = e => change({ dwellMs: Math.round(e.target.value * 1000) });

$('#export').onclick = async () => {
    const items = Object.fromEntries(
        Object.entries(await allItems()).map(([k, v]) => [k.slice(VH.PREFIX.length), v]));
    const saved = await store.get(['searches', 'filters']);
    const url = URL.createObjectURL(new Blob([JSON.stringify({ version: 1, items, ...saved })], { type: 'application/json' }));
    const a = document.createElement('a');
    a.href = url;
    a.download = `vinted-helper-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 10000);
    say(tr('exported'));
};

$('#import').onclick = () => $('#file').click();
$('#file').onchange = async e => {
    const file = e.target.files[0];
    e.target.value = '';
    if (!file) return;
    try {
        const data = JSON.parse(await file.text());
        const incoming = VH.normalizeImport(data);
        const n = Object.keys(incoming).length;
        const added = await importSaved(data);
        if (!n && !added) return say(tr('importEmpty'));
        // Przy powtórkach wygrywa nowszy wpis.
        const current = await allItems();
        for (const [k, rec] of Object.entries(incoming)) {
            if (current[k] && current[k].t >= rec.t) delete incoming[k];
        }
        await store.set({ ...incoming, dataRev: Date.now() });
        await showCount();
        say(added ? tr('importedSaved', n, added) : tr('imported', n));
    } catch (_) {
        say(tr('importFailed'));
    }
};

$('#clear').onclick = async e => {
    if (!clearArmed) {
        e.target.textContent = tr('clearSure');
        clearArmed = setTimeout(() => {
            clearArmed = 0;
            e.target.textContent = tr('clear');
        }, 3000);
        return;
    }
    clearTimeout(clearArmed);
    clearArmed = 0;
    e.target.textContent = tr('clear');
    await store.remove(await itemKeys());
    await store.set({ dataRev: Date.now() });
    await showCount();
    say(tr('cleared'));
};

$('#version').textContent = chrome.runtime.getManifest().version;

const UPDATE_ERRORS = { 'no-git': 'errNoGit', 'no-helper': 'errNoHelper', fetch: 'errFetch', pull: 'errPull' };
let updateText = () => ''; // funkcja, żeby po zmianie języka tekst dało się odświeżyć

function renderUpdate() {
    const text = updateText();
    $('#update').hidden = !text;
    $('#update-text').textContent = text;
}

function showUpdate(text, button = false) {
    updateText = text;
    $('#update-btn').hidden = !button;
    renderUpdate();
}

const updateError = (res, fallback) => () => {
    const text = tr(UPDATE_ERRORS[res?.error] || UPDATE_ERRORS[fallback]);
    return res?.detail ? `${text}: ${res.detail}` : text;
};

async function checkRemote() {
    const res = await chrome.runtime.sendMessage('remote-check');
    if (!res?.ok || !res.latest) return showUpdate(updateError(res, 'fetch'));
    const isNew = res.latest !== chrome.runtime.getManifest().version;
    showUpdate(() => (isNew ? tr('updateReady', res.latest) : ''), isNew);
}

$('#update-btn').onclick = async () => {
    showUpdate(() => tr('updating'));
    const res = await chrome.runtime.sendMessage('remote-update');
    // Po udanej aktualizacji rozszerzenie się przeładuje i zamknie to okno.
    showUpdate(res?.ok ? () => tr('updateDone') : updateError(res, 'pull'));
};

// saved.js czeka na to, żeby znać język.
const ready = (async () => {
    settings = { ...settings, ...(await store.get('settings')).settings };
    translate();
    render();
    showCount();
    checkRemote();
})();
