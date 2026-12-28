// Powrót z ogłoszenia, brak mignięcia, pusta strona, tryb przygaszania.
const test = require('node:test');
const assert = require('node:assert');
const path = require('node:path');
const { chromium } = require('playwright');

process.env.LANGUAGE = 'pl'; // język przeglądarki, a więc i rozszerzenia

const EXT = path.join(__dirname, '../extension');
const POPUP = 'chrome-extension://bdpbpnhddfbceeamihefmigjhkcadhhg/popup.html';
let price = '50,00 zł';
const card = id => `<div data-testid="grid-item"><div data-testid="product-item-id-${id}"><a href="/items/${id}-x"><div class="img"></div></a>
  <p data-testid="product-item-id-${id}--price-text">${price}</p></div></div>`;
const html = url => {
    const p = Number(url.searchParams.get('page') || 1);
    const body = url.pathname.startsWith('/items/') ? '<h1>x</h1>'
        : `<div class="grid">${[...Array(8)].map((_, i) => card(p * 100 + i)).join('')}</div>
           <a data-testid="catalog-pagination--next-page" href="/catalog?page=${p + 1}">dalej</a>`;
    return `<!doctype html><meta charset=utf-8><style>body{margin:0}.grid{display:grid;grid-template-columns:repeat(4,1fr)}.img{height:200px;background:#cbd}</style><body>${body}`;
};

test('codzienne używanie', async t => {
    const ctx = await chromium.launchPersistentContext('', { channel: 'chromium', viewport: { width: 1200, height: 700 },
        args: [`--disable-extensions-except=${EXT}`, `--load-extension=${EXT}`] });
    t.after(() => ctx.close());
    await ctx.route('https://www.vinted.pl/**', r => r.fulfill({ contentType: 'text/html', body: html(new URL(r.request().url())) }));
    const popup = await ctx.newPage();
    await popup.goto(POPUP);
    const page = await ctx.newPage();
    // W każdej klatce sprawdza, czy widać kartę 100 (już widzianą).
    await page.addInitScript(() => {
        window.flash = 0;
        const tick = () => {
            const el = document.querySelector('[data-testid="product-item-id-100"]');
            if (el?.checkVisibility({ visibilityProperty: true })) window.flash++;
            requestAnimationFrame(tick);
        };
        requestAnimationFrame(tick);
    });
    const open = async u => { await page.goto(`https://www.vinted.pl${u}`); await page.waitForTimeout(300); };
    const shown = () => page.locator('[data-testid="grid-item"]:visible').count();
    const next = page.locator('#vh-pill button', { hasText: 'Następna' });

    await t.test('powrót z ogłoszenia odtwarza listę, odświeżenie ukrywa', async () => {
        await open('/catalog');
        await page.waitForTimeout(1500);
        await page.locator('a[href^="/items/102"]').click();
        await page.waitForURL(/items/);
        await page.waitForTimeout(300);
        await page.goBack();
        await page.waitForTimeout(500);
        assert.equal(await shown(), 8);
        await page.reload();
        await page.waitForTimeout(300);
        assert.equal(await shown(), 0);
    });

    await t.test('widziane nie migają przed ukryciem', async () => {
        assert.equal(await page.evaluate(() => window.flash), 0);
    });

    await t.test('pusta strona proponuje następną', async () => {
        await next.click();
        await page.waitForURL(/page=2/);
        await page.waitForTimeout(300);
        assert.equal(await shown(), 8);
        assert.equal(await next.count(), 0);
    });

    await t.test('przygaszone nie zmieniają zapamiętanej ceny', async () => {
        await popup.evaluate(() => chrome.storage.local.set({ settings: { ...VH.DEFAULTS, mode: 'dim' } }));
        price = '70,00 zł';
        await open('/catalog');
        await page.waitForTimeout(1500);
        const rec = await popup.evaluate(() => chrome.storage.local.get('i:100'));
        assert.equal(rec['i:100'].p, 50);
        assert.equal(await shown(), 8);
    });
});
