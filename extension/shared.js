// Wspólne dla content scriptu, popupu i testów.
// Każde ogłoszenie ma w chrome.storage.local własny klucz "i:<id>", dzięki czemu
// kilka otwartych kart nie nadpisuje sobie nawzajem historii.
// Rekord: { t: kiedy widziane (ms), p: cena | null, c: waluta | null }
const VH = {
    PREFIX: 'i:',
    MAX_ITEMS: 200000,

    DEFAULTS: {
        enabled: true,
        mode: 'hide', // 'hide' | 'dim'
        grayscale: true,
        dimOpacity: 0.25,
        dwellMs: 1200,
        priceTracking: true,
        hidePromoted: false,
        onProfiles: false,
        language: null, // 'pl' | 'en' | null = według przeglądarki
    },

    parsePrice(raw) {
        const text = String(raw ?? '').replace(/[\u00a0\u202f]/g, ' ');
        const curr = text.match(/zł|PLN|€|EUR|\$/i);
        const digits = text.match(/\d[\d\s.,]*/);
        if (!curr || !digits) return null;
        let num = digits[0].replace(/\s/g, '').replace(/[.,]+$/, '');
        // Ostatni separator z 1-2 cyframi za nim to grosze, pozostałe dzielą tysiące.
        const dec = num.match(/^(.*)[.,](\d{1,2})$/);
        num = dec ? `${dec[1].replace(/[.,]/g, '')}.${dec[2]}` : num.replace(/[.,]/g, '');
        const p = parseFloat(num);
        if (!(p > 0)) return null;
        const c = /€|eur/i.test(curr[0]) ? '€' : curr[0] === '$' ? '$' : 'zł';
        return { p, c };
    },

    // Obniżka o co najmniej 1 zł (w groszach, bo 17.9 - 16.9 to we float mniej niż 1).
    isDrop(before, now) {
        return Math.round((before - now) * 100) >= 100;
    },

    formatPrice(p, c) {
        return `${p.toFixed(2).replace('.', ',')} ${c}`;
    },

    // ---------- wyszukiwania i zestawy filtrów ----------
    // Zestaw filtrów to lista par [parametr, wartość] z adresu, np. ['brand_ids[]', '53'].

    CATALOG: 'https://www.vinted.pl/catalog',

    isSearchUrl(url) {
        return /^https:\/\/(www\.)?vinted\.pl\/(catalog|brand)\b/.test(url || '');
    },

    // Bez numeru strony i parametrów, które Vinted dopisuje sam.
    cleanUrl(url) {
        const u = new URL(url);
        for (const key of ['page', 'time', 'search_id']) u.searchParams.delete(key);
        u.hash = '';
        return u;
    },

    // Marki, rozmiary, stany, kolory itd. oraz cena; bez frazy, kategorii i sortowania.
    filtersOf(url) {
        const pairs = [...new URL(url).searchParams].filter(([k, v]) => v &&
            ((k.endsWith('[]') && !k.startsWith('catalog')) || /^(price_from|price_to|currency)$/.test(k)));
        return pairs.some(([k]) => k !== 'currency') ? pairs : [];
    },

    hasFilters(url, pairs) {
        if (!VH.isSearchUrl(url)) return false;
        const params = new URL(url).searchParams;
        return pairs.every(([k, v]) => k === 'currency' || params.getAll(k).includes(v));
    },

    addFilters(url, pairs) {
        const u = VH.cleanUrl(VH.isSearchUrl(url) ? url : VH.CATALOG);
        for (const [k, v] of pairs) {
            if (!k.endsWith('[]')) u.searchParams.set(k, v);
            else if (!u.searchParams.getAll(k).includes(v)) u.searchParams.append(k, v);
        }
        return u.href;
    },

    removeFilters(url, pairs) {
        const u = VH.cleanUrl(url);
        const drop = new Set(pairs.map(p => p.join('=')));
        const keep = [...u.searchParams].filter(p => !drop.has(p.join('=')));
        u.search = new URLSearchParams(keep).toString();
        return u.href;
    },

    // Przyjmuje eksport rozszerzenia albo dane starego skryptu Tampermonkey
    // (mapa id -> {priceNum|price, currency, updatedAt} lub sama tablica id).
    // Zwraca obiekt gotowy do storage.set().
    normalizeImport(data) {
        const src = data && data.items ? data.items : data;
        if (!src || typeof src !== 'object') return {};
        const pairs = Array.isArray(src) ? src.map(id => [id, {}]) : Object.entries(src);
        const out = {};
        for (const [id, rec] of pairs) {
            if (!/^\d+$/.test(String(id))) continue;
            const r = rec && typeof rec === 'object' ? rec : {};
            let p = r.p ?? r.priceNum ?? null;
            let c = r.c ?? r.currency ?? 'zł';
            if (p == null && r.price != null) ({ p, c } = VH.parsePrice(r.price) || { p: null, c });
            if (typeof p !== 'number' || !Number.isFinite(p)) p = null;
            out[VH.PREFIX + id] = { t: Number(r.t ?? r.updatedAt) || 0, p, c: String(c) };
        }
        return out;
    },
};

if (typeof module !== 'undefined') module.exports = VH;
