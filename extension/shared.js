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

    formatPrice(p, c) {
        return `${p.toFixed(2).replace('.', ',')} ${c}`;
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
