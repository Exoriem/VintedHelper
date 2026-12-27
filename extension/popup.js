'use strict';

const $ = sel => document.querySelector(sel);
const store = chrome.storage.local;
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
    $('#count').textContent = (await itemKeys()).length.toLocaleString('pl-PL');
}

function render() {
    document.querySelectorAll('[data-setting]').forEach(el => { el.checked = settings[el.dataset.setting]; });
    document.querySelectorAll('[name=mode]').forEach(el => { el.checked = el.value === settings.mode; });
    $('#dim-options').hidden = settings.mode !== 'dim';
    $('#opacity').value = Math.round(settings.dimOpacity * 100);
    $('#opacity-out').textContent = `${Math.round(settings.dimOpacity * 100)}%`;
    $('#dwell').value = settings.dwellMs / 1000;
    $('#dwell-out').textContent = `${(settings.dwellMs / 1000).toFixed(1).replace('.', ',')} s`;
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
    say('Zapisano plik z historią');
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
        if (!n && !added) return say('W pliku nie ma żadnych ogłoszeń');
        // Przy powtórkach wygrywa nowszy wpis.
        const current = await allItems();
        for (const [k, rec] of Object.entries(incoming)) {
            if (current[k] && current[k].t >= rec.t) delete incoming[k];
        }
        await store.set({ ...incoming, dataRev: Date.now() });
        await showCount();
        say(`Wczytano ogłoszenia: ${n}${added ? `, zapisane: ${added}` : ''}`);
    } catch (_) {
        say('Nie udało się odczytać pliku');
    }
};

$('#clear').onclick = async e => {
    if (!clearArmed) {
        e.target.textContent = 'Na pewno?';
        clearArmed = setTimeout(() => {
            clearArmed = 0;
            e.target.textContent = 'Wyczyść';
        }, 3000);
        return;
    }
    clearTimeout(clearArmed);
    clearArmed = 0;
    e.target.textContent = 'Wyczyść';
    await store.remove(await itemKeys());
    await store.set({ dataRev: Date.now() });
    await showCount();
    say('Historia wyczyszczona, zapisane zostały');
};

$('#version').textContent = chrome.runtime.getManifest().version;

const UPDATE_ERRORS = {
    'no-git': 'Aktualizacje: nie znaleziono programu Git',
    'no-helper': 'Aby aktualizować stąd, uruchom instaluj.bat',
    fetch: 'Nie udało się sprawdzić aktualizacji',
    pull: 'Nie udało się pobrać aktualizacji',
};

function updateError(res, fallback) {
    const text = UPDATE_ERRORS[res?.error] || UPDATE_ERRORS[fallback];
    return res?.detail ? `${text}: ${res.detail}` : text;
}

function showUpdate(text, button = false) {
    $('#update').hidden = !text;
    $('#update-text').textContent = text;
    $('#update-btn').hidden = !button;
}

async function checkRemote() {
    const res = await chrome.runtime.sendMessage('remote-check');
    if (!res?.ok || !res.latest) return showUpdate(updateError(res, 'fetch'));
    const isNew = res.latest !== chrome.runtime.getManifest().version;
    showUpdate(isNew ? `Jest nowa wersja ${res.latest}` : '', isNew);
}

$('#update-btn').onclick = async () => {
    showUpdate('Pobieram…');
    const res = await chrome.runtime.sendMessage('remote-update');
    // Po udanej aktualizacji rozszerzenie się przeładuje i zamknie to okno.
    showUpdate(res?.ok ? 'Pobrano, uruchamiam nową wersję…' : updateError(res, 'pull'));
};

checkRemote();

(async () => {
    settings = { ...settings, ...(await store.get('settings')).settings };
    render();
    showCount();
})();
