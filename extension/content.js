(() => {
    'use strict';

    const LINK = 'a[href*="/items/"]';
    const FAV = 'button[aria-label*="ulubion" i], [data-testid*="favourite"]';
    const CARD_SELECTORS = [
        '[data-testid="grid-item"]',
        // Vinted dokleja do klas zmienny przedrostek, np. "HmDNda_feed-grid__item".
        '[class$="feed-grid__item"], [class*="feed-grid__item "]',
        '[class*="new-item-box__container"]',
        'article',
    ];
    // Tu ukrywanie tylko by przeszkadzało.
    const EXCLUDED = /favourite|^\/(inbox|settings|checkout|transaction|wallet|items\/new)/;

    const root = document.documentElement;
    const store = chrome.storage.local;

    let settings = { ...VH.DEFAULTS };
    // "Widok" to jedna strona wyników. Ogłoszenie zobaczone w bieżącym widoku nie znika
    // sprzed oczu, tylko dopiero w następnym (odświeżenie, kolejna strona, nowe szukanie).
    let view = null; // { key, decisions: Map<id, decision>, committed: Set<id>, revealed }
    let epoch = 0;

    const itemIdOf = href => (String(href || '').match(/\/items\/(\d+)/) || [])[1] || null;
    const pageItemId = () => itemIdOf(location.pathname);
    const isAlive = () => Boolean(chrome.runtime?.id);

    function isActive() {
        if (!settings.enabled || EXCLUDED.test(location.pathname)) return false;
        return settings.onProfiles || !location.pathname.startsWith('/member/');
    }

    function viewKey() {
        const q = new URLSearchParams(location.search);
        // Vinted sam dopisuje te parametry po załadowaniu listy.
        q.delete('time');
        q.delete('search_id');
        return `${location.pathname}?${q}`;
    }

    function newView() {
        epoch++;
        view = { key: viewKey(), decisions: new Map(), committed: new Set(), revealed: false };
    }

    // ---------- odczyt karty ----------

    function idsIn(el) {
        const ids = new Set();
        el.querySelectorAll(LINK).forEach(a => {
            const id = itemIdOf(a.getAttribute('href'));
            if (id) ids.add(id);
        });
        return ids;
    }

    function cardOf(link) {
        for (const sel of CARD_SELECTORS) {
            const el = link.closest(sel);
            // Element z kilkoma ogłoszeniami (np. blok szafy) to nie pojedyncza karta.
            if (el && idsIn(el).size === 1) return el;
        }
        const parent = link.parentElement;
        return parent && parent !== document.body && idsIn(parent).size === 1 ? parent : null;
    }

    // Komórka siatki: najwyższe opakowanie, w którym jest tylko ta karta. Ukrycie samej
    // karty zostawiałoby po niej puste miejsce.
    function cellOf(card) {
        const own = idsIn(card).size;
        let cell = card;
        for (let up = cell.parentElement; up && up !== document.body; up = up.parentElement) {
            if (idsIn(up).size > own) return cell;
            const alone = [...up.children].every(el => el === cell ||
                (!el.textContent.trim() && !el.querySelector('img, svg, button, input')));
            if (!alone) return cell;
            cell = up;
        }
        return card;
    }

    function markCells(cards) {
        const cells = new Map();
        for (const card of cards) {
            if (card.hasAttribute('data-vh-promoted')) cells.set(cellOf(card), 'promo');
            else if (card.hasAttribute('data-vh-seen')) cells.set(cellOf(card), 'seen');
        }
        if (settings.hidePromoted) {
            document.querySelectorAll('[data-testid^="closet-promotion-"]').forEach(el => {
                if (!el.parentElement.closest('[data-testid^="closet-promotion-"]')) cells.set(cellOf(el), 'promo');
            });
        }
        // Strona mogła użyć opakowania ponownie dla czegoś innego.
        document.querySelectorAll('[data-vh-cell]').forEach(el => {
            if (!cells.has(el)) el.removeAttribute('data-vh-cell');
        });
        cells.forEach((kind, el) => setAttr(el, 'data-vh-cell', kind));
    }

    function priceOf(card) {
        const main = card.querySelector('[data-testid$="--price-text"]');
        const fromMain = main && VH.parsePrice(main.textContent);
        if (fromMain) return fromMain;
        for (const el of card.querySelectorAll('[data-testid*="price"], [class*="price" i], p, span')) {
            const text = el.textContent.trim();
            if (!text || text.length > 40) continue;
            const price = VH.parsePrice(text);
            if (price) return price;
        }
        return null;
    }

    function isFavourite(card) {
        return [...card.querySelectorAll(FAV)].some(el =>
            el.getAttribute('aria-pressed') === 'true' ||
            (el.getAttribute('aria-label') || '').toLowerCase().includes('usuń'));
    }

    function isPromoted(card) {
        if (card.querySelector('[data-testid*="promoted"], [data-testid*="promo"]')) return true;
        return [...card.querySelectorAll('span, div, p, button')].some(el =>
            !el.children.length && /^(promowane|promoted|wyróżnione)$/i.test(el.textContent.trim()));
    }

    // ---------- decyzje i oznaczanie ----------

    function decide(card, rec) {
        if (!rec) return { seen: false };
        const cur = priceOf(card);
        if (settings.priceTracking && cur && rec.p != null && rec.c === cur.c &&
            Math.abs(cur.p - rec.p) >= 0.05) {
            return {
                seen: false,
                drop: cur.p < rec.p,
                price: `${VH.formatPrice(rec.p, rec.c)} → ${VH.formatPrice(cur.p, cur.c)}`,
            };
        }
        return { seen: true };
    }

    function setAttr(el, name, value) {
        if (value == null || value === false) {
            if (el.hasAttribute(name)) el.removeAttribute(name);
        } else {
            const v = value === true ? '' : value;
            if (el.getAttribute(name) !== v) el.setAttribute(name, v);
        }
    }

    function paint(card, id) {
        const d = view.decisions.get(id);
        if (!d) return;
        // Ulubione zawsze zostają widoczne, także po odznaczeniu w tym samym widoku.
        if (d.seen && isFavourite(card)) d.seen = false;
        setAttr(card, 'data-vh-seen', d.seen);
        setAttr(card, 'data-vh-price', settings.priceTracking && d.price);
        setAttr(card, 'data-vh-drop', Boolean(d.drop));
        setAttr(card, 'data-vh-promoted', settings.hidePromoted && isPromoted(card));
    }

    function applyRoot() {
        const active = isActive();
        const mode = settings.mode === 'hide' && !view.revealed ? 'hide' : 'dim';
        setAttr(root, 'data-vh-mode', active && mode);
        setAttr(root, 'data-vh-gray', active && settings.grayscale);
        setAttr(root, 'data-vh-promo', active && settings.hidePromoted);
        root.style.setProperty('--vh-opacity', settings.dimOpacity);
    }

    async function scan() {
        if (!isAlive()) return shutdown();
        if (view.key !== viewKey()) {
            newView();
            commitPageItem();
        }
        applyRoot();
        if (!isActive()) return updatePill();

        const own = pageItemId();
        const cards = new Map(); // card -> id
        document.querySelectorAll(LINK).forEach(link => {
            const id = itemIdOf(link.getAttribute('href'));
            if (!id || id === own) return;
            const card = cardOf(link);
            if (card) cards.set(card, id);
        });

        const missing = [...new Set(cards.values())].filter(id => !view.decisions.has(id));
        if (missing.length) {
            const startedAt = epoch;
            const recs = await store.get(missing.map(id => VH.PREFIX + id));
            if (startedAt !== epoch) return schedule();
            const fill = {};
            for (const [card, id] of cards) {
                if (view.decisions.has(id)) continue;
                const rec = recs[VH.PREFIX + id];
                view.decisions.set(id, decide(card, rec));
                // Np. import samych id: uzupełnij cenę, żeby było z czym porównać później.
                const cur = rec && rec.p == null && priceOf(card);
                if (cur) fill[VH.PREFIX + id] = { ...rec, ...cur };
            }
            if (Object.keys(fill).length) await store.set(fill);
        }

        for (const [card, id] of cards) {
            paint(card, id);
            track(card, id);
        }
        markCells(cards.keys());
        updatePill();
    }

    // ---------- zaliczanie jako widziane ----------

    const tracked = new WeakMap(); // card -> { id, timer }
    const onScreen = new Set();

    const observer = new IntersectionObserver(entries => {
        for (const { target, isIntersecting } of entries) {
            if (isIntersecting) {
                onScreen.add(target);
                startTimer(target);
            } else {
                onScreen.delete(target);
                stopTimer(target);
            }
        }
    }, { threshold: 0.5 });

    function track(card, id) {
        const t = tracked.get(card);
        if (!t) {
            tracked.set(card, { id, timer: 0 });
            observer.observe(card);
        } else if (t.id !== id) {
            // Strona użyła tego samego elementu dla innego ogłoszenia.
            stopTimer(card);
            t.id = id;
            if (onScreen.has(card)) startTimer(card);
        } else if (onScreen.has(card) && !t.timer) {
            startTimer(card);
        }
    }

    function startTimer(card) {
        const t = tracked.get(card);
        if (!t || t.timer || document.hidden || !isActive() || view.committed.has(t.id)) return;
        t.timer = setTimeout(() => {
            t.timer = 0;
            if (card.isConnected && isActive()) commit(t.id, priceOf(card));
        }, settings.dwellMs);
    }

    function stopTimer(card) {
        const t = tracked.get(card);
        if (!t) return;
        clearTimeout(t.timer);
        t.timer = 0;
    }

    async function commit(id, price) {
        if (!isAlive() || view.committed.has(id)) return;
        view.committed.add(id);
        const key = VH.PREFIX + id;
        const prev = price ? null : (await store.get(key))[key];
        await store.set({
            [key]: { t: Date.now(), p: price?.p ?? prev?.p ?? null, c: price?.c ?? prev?.c ?? null },
        });
    }

    // Otwarcie ogłoszenia (także z linku) też liczy się jako zobaczenie.
    function commitPageItem() {
        const id = pageItemId();
        if (id && settings.enabled) commit(id, null);
    }

    // ---------- pasek "Ukryto N" ----------

    let pill = null;

    function updatePill() {
        const total = isActive() && settings.mode === 'hide'
            ? document.querySelectorAll('[data-vh-seen]').length : 0;
        if (!total) {
            if (pill) pill.host.style.display = 'none';
            return;
        }
        if (!pill) {
            const host = document.createElement('div');
            host.id = 'vh-pill';
            const shadow = host.attachShadow({ mode: 'open' });
            const style = document.createElement('style');
            style.textContent = `
                div { position: fixed; left: 16px; bottom: 16px; z-index: 2147483000;
                    display: flex; align-items: center; gap: 10px; padding: 7px 8px 7px 14px;
                    background: #14181f; color: #e6edf3; border-radius: 999px;
                    box-shadow: 0 6px 20px rgba(0,0,0,.3); font: 500 13px system-ui, sans-serif; }
                button { border: 0; border-radius: 999px; padding: 5px 12px; cursor: pointer;
                    background: #007782; color: #fff; font: inherit; }
                button:hover { background: #008e9b; }`;
            const box = document.createElement('div');
            const label = document.createElement('span');
            const button = document.createElement('button');
            button.type = 'button';
            button.onclick = () => {
                view.revealed = !view.revealed;
                applyRoot();
                updatePill();
            };
            box.append(label, button);
            shadow.append(style, box);
            root.append(host);
            pill = { host, label, button };
        }
        const nothingNew = [...view.decisions.values()].every(d => d.seen);
        pill.host.style.display = '';
        pill.label.textContent = view.revealed ? `Widziane: ${total}`
            : nothingNew ? `Nic nowego – ukryto ${total}` : `Ukryto widziane: ${total}`;
        pill.button.textContent = view.revealed ? 'Ukryj' : 'Pokaż';
    }

    // ---------- uruchamianie ----------

    let scanTimer = 0;
    let scanning = false;
    let again = false;

    function schedule() {
        if (!scanTimer) scanTimer = setTimeout(runScan, 60);
    }

    async function runScan() {
        scanTimer = 0;
        if (scanning) {
            again = true;
            return;
        }
        scanning = true;
        try {
            await scan();
        } catch (e) {
            if (!isAlive()) shutdown();
            else console.error('[Vinted Helper]', e);
        } finally {
            scanning = false;
            if (again) {
                again = false;
                schedule();
            }
        }
    }

    const mutations = new MutationObserver(schedule);

    // Po przeładowaniu rozszerzenia stary skrypt zostaje na stronie bez dostępu do pamięci.
    function shutdown() {
        mutations.disconnect();
        observer.disconnect();
        clearTimeout(scanTimer);
        onScreen.forEach(stopTimer);
    }

    // Jednorazowo przejmij historię ze skryptu Tampermonkey (localStorage strony).
    async function migrateUserscript() {
        if ((await store.get('migrated')).migrated) return;
        let old = {};
        for (const key of ['vinted_seen_items_v1', 'vinted_seen_items_v2']) {
            try {
                Object.assign(old, VH.normalizeImport(JSON.parse(localStorage.getItem(key))));
            } catch (_) { /* uszkodzone dane pomijamy */ }
        }
        await store.set({ ...old, migrated: true });
    }

    async function prune() {
        const { prunedAt = 0 } = await store.get('prunedAt');
        if (Date.now() - prunedAt < 86400000) return;
        await store.set({ prunedAt: Date.now() });
        const items = Object.entries(await store.get(null)).filter(([k]) => k.startsWith(VH.PREFIX));
        if (items.length <= VH.MAX_ITEMS) return;
        items.sort((a, b) => a[1].t - b[1].t);
        await store.remove(items.slice(0, items.length - VH.MAX_ITEMS).map(([k]) => k));
    }

    // Na dysku jest nowsza wersja: rozszerzenie się przeładuje, a my odświeżymy stronę.
    async function updating() {
        const reply = await chrome.runtime.sendMessage('check-update').catch(() => null);
        if (reply !== 'reloading') return false;
        setTimeout(() => location.reload(), 1500);
        return true;
    }

    async function init() {
        if (await updating()) return;
        settings = { ...VH.DEFAULTS, ...(await store.get('settings')).settings };
        await migrateUserscript();
        newView();
        commitPageItem();

        chrome.storage.onChanged.addListener((changes, area) => {
            if (area !== 'local') return;
            // Zaraz przeładuje się rozszerzenie: odśwież stronę, chyba że ktoś coś pisze.
            if (changes.reloadedFor && !document.hidden &&
                !document.activeElement?.matches('input, textarea, [contenteditable]')) {
                setTimeout(() => location.reload(), 1500);
            }
            if (changes.settings) settings = { ...VH.DEFAULTS, ...changes.settings.newValue };
            if (changes.dataRev) newView(); // wyczyszczono lub zaimportowano historię
            if (changes.settings || changes.dataRev) schedule();
        });
        // Popup pyta o nazwy wybranych filtrów, żeby podpowiedzieć nazwę zapisu.
        chrome.runtime.onMessage.addListener((msg, _sender, reply) => {
            if (msg !== 'describe') return;
            const chips = document.querySelectorAll(
                '[data-testid^="catalog--selected-filter-"][data-testid$="--text"]');
            reply({
                title: document.querySelector('h1')?.textContent.trim() || '',
                filters: [...chips]
                    .filter(el => !/-filter-(query|catalogIds)-/.test(el.dataset.testid))
                    .map(el => el.textContent.trim()),
            });
        });
        document.addEventListener('visibilitychange', () => {
            onScreen.forEach(document.hidden ? stopTimer : startTimer);
        });
        document.addEventListener('click', e => {
            if (e.target.closest?.(FAV)) setTimeout(schedule, 400);
        }, true);
        addEventListener('popstate', schedule);

        mutations.observe(document.body, { childList: true, subtree: true });
        await runScan();
        prune().catch(() => {});
    }

    init().catch(e => console.error('[Vinted Helper]', e));
})();
