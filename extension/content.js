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

    const { t: tr } = I18N;
    const root = document.documentElement;
    const store = chrome.storage.local;

    let settings = { ...VH.DEFAULTS };
    // "Widok" to jedna strona wyników. Ogłoszenie zobaczone w bieżącym widoku nie znika
    // sprzed oczu, tylko dopiero w następnym (odświeżenie, kolejna strona, nowe szukanie).
    let view = null; // { key, start, decisions: Map<id, decision>, committed: Set<id>, revealed }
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

    // Po cofnięciu (np. z ogłoszenia do listy) odtwarzamy poprzedni widok: bierzemy jego
    // dawny początek, a to, co widziano od tamtej chwili, nadal jest pokazywane.
    function newView(goingBack = false) {
        epoch++;
        const key = viewKey();
        let starts = {};
        try {
            starts = JSON.parse(sessionStorage.getItem('vh-views')) || {};
        } catch (_) { /* uszkodzone dane pomijamy */ }
        const start = (goingBack && starts[key]) || Date.now();
        delete starts[key];
        const recent = [...Object.entries(starts), [key, start]].slice(-30);
        try {
            sessionStorage.setItem('vh-views', JSON.stringify(Object.fromEntries(recent)));
        } catch (_) { /* brak miejsca: trudno, cofanie ukryje widziane */ }
        view = { key, start, decisions: new Map(), committed: new Set(), revealed: false };
    }

    // ---------- odczyt karty ----------

    let idsCache = new Map(); // ważne tylko w obrębie jednego, synchronicznego przebiegu

    function idsIn(el) {
        if (idsCache.has(el)) return idsCache.get(el);
        const ids = new Set();
        idsCache.set(el, ids);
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
        if (!rec || rec.t >= view.start) return { seen: false };
        const cur = priceOf(card);
        if (settings.priceTracking && cur && rec.p != null && rec.c === cur.c &&
            VH.isDrop(rec.p, cur.p)) {
            return {
                seen: false,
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
        setAttr(card, 'data-vh-promoted', settings.hidePromoted && isPromoted(card));
    }

    function applyRoot() {
        const active = isActive();
        const mode = settings.mode === 'hide' && !view.revealed ? 'hide' : 'dim';
        setAttr(root, 'data-vh-mode', active && mode);
        setAttr(root, 'data-vh-gray', active && settings.grayscale);
        setAttr(root, 'data-vh-promo', active && settings.hidePromoted);
        setAttr(root, 'data-vh-wait', active && (mode === 'hide' || settings.hidePromoted));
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

        idsCache = new Map();
        const own = pageItemId();
        const cards = new Map(); // card -> id
        document.querySelectorAll(LINK).forEach(link => {
            const id = itemIdOf(link.getAttribute('href'));
            if (!id || id === own) return;
            const card = cardOf(link);
            if (card) cards.set(card, id);
        });

        const cells = document.querySelectorAll('[data-testid="grid-item"]');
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

        idsCache = new Map();
        for (const [card, id] of cards) {
            paint(card, id);
            track(card, id);
        }
        // W trakcie wczytywania strony nie wiadomo jeszcze, gdzie kończy się komórka.
        if (document.readyState !== 'loading') markCells(cards.keys());
        cells.forEach(el => setAttr(el, 'data-vh-done', true));
        countCards(cards.keys());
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
        // Przygaszonych nie zaliczamy drugi raz: punktem odniesienia zostaje dawna cena.
        if (view.decisions.get(t.id)?.seen) return;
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
    let count = { seen: 0, fresh: 0 };

    // Bez kart, których i tak nie widać, bo są promowane.
    function countCards(cards) {
        count = { seen: 0, fresh: 0 };
        for (const card of cards) {
            if (settings.hidePromoted &&
                card.closest('[data-vh-promoted], [data-testid^="closet-promotion-"]')) continue;
            count[card.hasAttribute('data-vh-seen') ? 'seen' : 'fresh']++;
        }
    }

    const nextPageLink = () => document.querySelector(
        'a[href][data-testid="catalog-pagination--next-page"]:not([aria-disabled="true"])');

    function updatePill() {
        const total = isActive() && settings.mode === 'hide' ? count.seen : 0;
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
                button[hidden] { display: none; }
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
            const next = document.createElement('button');
            next.type = 'button';
            next.onclick = () => nextPageLink()?.click();
            box.append(label, button, next);
            shadow.append(style, box);
            root.append(host);
            pill = { host, label, button, next };
        }
        const nothingNew = !count.fresh;
        pill.host.style.display = '';
        pill.label.textContent = view.revealed ? tr('pillSeen', total)
            : nothingNew ? tr('pillNothingNew', total) : tr('pillHidden', total);
        pill.button.textContent = tr(view.revealed ? 'hide' : 'show');
        pill.next.textContent = tr('nextPage');
        pill.next.hidden = !nothingNew || !nextPageLink();
    }

    // ---------- uruchamianie ----------

    let scanTimer = 0;
    let scanning = false;
    let again = false;

    function schedule() {
        if (!scanTimer) scanTimer = setTimeout(runScan, 30);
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
            root.removeAttribute('data-vh-wait'); // lepiej pokazać za dużo niż pustą stronę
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
        root.removeAttribute('data-vh-wait');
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
        if (store.getKeys && (await store.getKeys()).length <= VH.MAX_ITEMS) return;
        const items = Object.entries(await store.get(null)).filter(([k]) => k.startsWith(VH.PREFIX));
        if (items.length <= VH.MAX_ITEMS) return;
        items.sort((a, b) => a[1].t - b[1].t);
        await store.remove(items.slice(0, items.length - VH.MAX_ITEMS).map(([k]) => k));
    }

    // Na dysku jest nowsza wersja: rozszerzenie się przeładuje, a my odświeżymy stronę.
    async function checkUpdate() {
        const reply = await chrome.runtime.sendMessage('check-update').catch(() => null);
        if (reply === 'reloading') setTimeout(() => location.reload(), 1500);
    }

    const isTyping = () => document.activeElement?.matches('input, textarea, [contenteditable]');

    async function init() {
        checkUpdate();
        settings = { ...VH.DEFAULTS, ...(await store.get('settings')).settings };
        I18N.use(settings);
        await migrateUserscript();
        newView(performance.getEntriesByType('navigation')[0]?.type === 'back_forward');
        commitPageItem();

        chrome.storage.onChanged.addListener((changes, area) => {
            if (area !== 'local') return;
            // Zaraz przeładuje się rozszerzenie: odśwież stronę, chyba że ktoś coś pisze.
            if (changes.reloadedFor && !document.hidden && !isTyping()) {
                setTimeout(() => location.reload(), 1500);
            }
            if (changes.settings) {
                settings = { ...VH.DEFAULTS, ...changes.settings.newValue };
                I18N.use(settings);
            }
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
            // Karta w tle przegapiła aktualizację rozszerzenia: odśwież ją po powrocie.
            if (!isAlive()) {
                if (!document.hidden && !isTyping()) location.reload();
                return;
            }
            onScreen.forEach(document.hidden ? stopTimer : startTimer);
        });
        document.addEventListener('click', e => {
            if (e.target.closest?.(FAV)) setTimeout(schedule, 400);
        }, true);
        addEventListener('popstate', () => {
            if (view.key !== viewKey()) {
                newView(true);
                commitPageItem();
            }
            schedule();
        });
        document.addEventListener('DOMContentLoaded', schedule);

        mutations.observe(root, { childList: true, subtree: true });
        await runScan();
        prune().catch(() => {});
    }

    // Zanim wczytają się ustawienia, a gdyby coś poszło nie tak, najwyżej na 3 sekundy.
    if (isActive()) root.setAttribute('data-vh-wait', '');
    setTimeout(() => { if (!view) root.removeAttribute('data-vh-wait'); }, 3000);
    init().catch(e => {
        root.removeAttribute('data-vh-wait');
        if (isAlive()) console.error('[Vinted Helper]', e);
    });
})();
