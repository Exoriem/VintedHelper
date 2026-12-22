'use strict';
// Zakładka "Zapisane": wyszukiwania ({name, url}) i zestawy filtrów ({name, params}).

let tab = null; // aktywna karta; url widać tylko dla vinted.pl
let saved = { searches: [], filters: [] };

const sameItem = (a, b) => (a.url ? a.url === b.url : JSON.stringify(a.params) === JSON.stringify(b.params));
const isVinted = () => Boolean(tab?.url);

async function loadSaved() {
    saved = { searches: [], filters: [], ...(await store.get(['searches', 'filters'])) };
}

async function writeSaved(kind, list) {
    saved[kind] = list;
    await store.set({ [kind]: list });
    renderSaved();
}

function go(url) {
    if (isVinted()) chrome.tabs.update(tab.id, { url });
    else chrome.tabs.create({ url });
    window.close();
}

function renderList(kind, emptyText, makeMain) {
    const rows = saved[kind].map(item => {
        const li = document.createElement('li');
        const main = makeMain(item);
        main.textContent = item.name;
        main.title = item.name;
        const del = document.createElement('button');
        del.type = 'button';
        del.className = 'del';
        del.textContent = '✕';
        del.setAttribute('aria-label', `Usuń: ${item.name}`);
        del.onclick = async () => {
            const before = saved[kind];
            await writeSaved(kind, before.filter(x => x !== item));
            say('Usunięto', async () => {
                await writeSaved(kind, before);
                say('');
            });
        };
        li.append(main, del);
        return li;
    });
    if (!rows.length) {
        const li = document.createElement('li');
        li.className = 'empty';
        li.textContent = emptyText;
        rows.push(li);
    }
    $(`#${kind}`).replaceChildren(...rows);
}

function renderSaved() {
    renderList('searches', 'Wyszukaj coś na Vinted i zapisz tutaj.', item => {
        const a = document.createElement('a');
        a.href = item.url;
        a.target = '_blank';
        a.onclick = e => {
            if (e.ctrlKey || e.metaKey || e.shiftKey) return; // zwykłe otwarcie w nowej karcie
            e.preventDefault();
            go(item.url);
        };
        return a;
    });
    renderList('filters', 'Zaznacz filtry na Vinted i zapisz je jako zestaw.', item => {
        const b = document.createElement('button');
        const on = VH.hasFilters(tab?.url, item.params);
        b.type = 'button';
        b.setAttribute('aria-pressed', on);
        b.onclick = () => go(on ? VH.removeFilters(tab.url, item.params) : VH.addFilters(tab?.url, item.params));
        return b;
    });
    const searchable = VH.isSearchUrl(tab?.url);
    $('#add-search').disabled = !searchable;
    $('#add-filter').disabled = !searchable || !VH.filtersOf(tab.url).length;
}

async function openForm(kind) {
    const url = VH.cleanUrl(tab.url);
    const info = await chrome.tabs.sendMessage(tab.id, 'describe').catch(() => null) || { title: '', filters: [] };
    const phrase = url.searchParams.get('search_text') || info.title;
    const words = kind === 'searches' ? [phrase, ...info.filters] : info.filters;
    $('#save-label').textContent = kind === 'searches' ? 'Nazwa wyszukiwania' : 'Nazwa zestawu filtrów';
    $('#save-name').value = words.filter(Boolean).join(', ').slice(0, 80);
    $('#save-form').hidden = false;
    $('#save-name').select();
    $('#save-form').onsubmit = async e => {
        e.preventDefault();
        const name = $('#save-name').value.trim();
        if (!name) return;
        const item = kind === 'searches' ? { name, url: url.href } : { name, params: VH.filtersOf(url.href) };
        $('#save-form').hidden = true;
        await writeSaved(kind, [item, ...saved[kind].filter(x => !sameItem(x, item))]);
        say('Zapisano');
    };
}

// Z pliku eksportu; dopisuje tylko to, czego jeszcze nie ma. Zwraca liczbę dodanych.
async function importSaved(data) {
    const text = v => typeof v === 'string' && v;
    const valid = {
        searches: x => text(x?.name) && VH.isSearchUrl(x.url),
        filters: x => text(x?.name) && Array.isArray(x.params) && x.params.length &&
            x.params.every(p => Array.isArray(p) && p.length === 2 && p.every(text)),
    };
    let added = 0;
    for (const kind of ['searches', 'filters']) {
        const list = Array.isArray(data?.[kind]) ? data[kind] : [];
        const fresh = list.filter(x => valid[kind](x) && !saved[kind].some(y => sameItem(x, y)));
        added += fresh.length;
        if (fresh.length) await writeSaved(kind, [...saved[kind], ...fresh]);
    }
    return added;
}

function showTab(id) {
    for (const t of ['saved', 'options']) {
        $(`#${t}`).hidden = t !== id;
        $(`#tab-${t}`).setAttribute('aria-selected', t === id);
    }
    say('');
}

$('#tab-saved').onclick = () => showTab('saved');
$('#tab-options').onclick = () => showTab('options');
$('#add-search').onclick = () => openForm('searches');
$('#add-filter').onclick = () => openForm('filters');
$('#save-cancel').onclick = () => { $('#save-form').hidden = true; };

showTab('saved');
(async () => {
    [[tab]] = await Promise.all([chrome.tabs.query({ active: true, currentWindow: true }), loadSaved()]);
    renderSaved();
})();
