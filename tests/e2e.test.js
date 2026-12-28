// Prawdziwy Chromium z załadowanym rozszerzeniem na atrapie strony Vinted.
const test = require('node:test');
const assert = require('node:assert');
const path = require('node:path');
const { chromium } = require('playwright');

process.env.LANGUAGE = 'pl'; // język przeglądarki, a więc i rozszerzenia

const EXT = path.join(__dirname, '../extension');
let prices = {};

const card = (id, { fav = false, promo = false } = {}) => `
  <div data-testid="grid-item" class="feed-grid__item"><div class="new-item-box__container" data-testid="product-item-id-${id}">
    <a href="https://www.vinted.pl/items/${id}-rzecz" data-testid="product-item-id-${id}--overlay-link"><div class="img"></div></a>
    <button aria-label="${fav ? 'Usuń z ulubionych' : 'Dodaj do ulubionych'}" aria-pressed="${fav}">♥</button>
    ${promo ? '<p>Promowane</p>' : ''}<p data-testid="product-item-id-${id}--price-text">${prices[id] || '50,00 zł'}</p>
  </div></div>`;

// Jedna szafa w komórce siatki, druga luzem.
const closetBox = n => `<div class="closet" data-testid="closet-promotion-${n}"><h3>Szafa</h3>
  ${[1, 2, 3].map(i => `<div><a href="/items/${n}${i}-x">x</a></div>`).join('')}</div>`;
const closet = `<div data-testid="grid-item" class="Ab_feed-grid__item" id="row">${closetBox(901)}</div>${closetBox(902)}`;

function html(url) {
    let body;
    if (url.pathname.startsWith('/items/')) body = '<h1>Ogłoszenie</h1>';
    else if (url.pathname === '/wrapped') {
        // Karty w dodatkowych opakowaniach, jak na koncie zalogowanym.
        body = `<div class="grid">${[...Array(12)].map((_, i) =>
            `<div class="cell"><div>${card(300 + i)}</div><span></span></div>`).join('')}<div class="cell"><div>${closetBox(903)}</div></div>${card(320)}</div>`;
    } else {
        const base = url.searchParams.get('page') === '2' ? 200 : 100;
        body = `<div class="grid">${[...Array(12)].map((_, i) =>
            card(base + i, { fav: i === 1, promo: i === 2 })).join('')}${closet}</div>`;
    }
    return `<!doctype html><meta charset=utf-8><style>body{margin:0}.grid{display:grid;grid-template-columns:repeat(4,1fr);gap:10px}
      .img{height:240px;background:#cbd}.closet{height:200px}.cell{min-height:300px}</style><body>${body}`;
}

test('rozszerzenie', async t => {
    const ctx = await chromium.launchPersistentContext('', {
        channel: 'chromium', viewport: { width: 1200, height: 640 },
        args: [`--disable-extensions-except=${EXT}`, `--load-extension=${EXT}`],
    });
    t.after(() => ctx.close());
    await ctx.route('https://www.vinted.pl/**', r =>
        r.fulfill({ contentType: 'text/html', body: html(new URL(r.request().url())) }));

    const page = await ctx.newPage();
    const errors = [];
    page.on('console', m => m.type() === 'error' && m.text().includes('Vinted Helper') && errors.push(m.text()));
    const open = async (p = '/catalog') => { await page.goto(`https://www.vinted.pl${p}`); await page.waitForTimeout(500); };
    const visible = id => page.locator(`[data-testid="product-item-id-${id}"]`).isVisible();

    const ext = await ctx.newPage();
    await ext.goto('chrome://extensions');
    const extId = await ext.evaluate(async () => (await chrome.management.getAll()).find(e => e.name.startsWith('Vinted Helper'))?.id)
        .catch(() => null) || await ext.locator('extensions-item').first().getAttribute('id');
    const popup = ext;
    await popup.goto(`chrome-extension://${extId}/popup.html`);
    const db = () => popup.evaluate(() => chrome.storage.local.get(null));
    const set = patch => popup.evaluate(async p => {
        const { settings } = await chrome.storage.local.get('settings');
        await chrome.storage.local.set({ settings: { ...VH.DEFAULTS, ...settings, ...p } });
    }, patch);
    await page.bringToFront();

    await t.test('historia starego skryptu jest przejmowana', async () => {
        await page.addInitScript(() => localStorage.setItem('vinted_seen_items_v2',
            JSON.stringify({ 111: { priceNum: 50, currency: 'zł', updatedAt: 5 } })));
        await open();
        await popup.evaluate(() => chrome.storage.local.remove(['migrated', 'i:111']));
        await open();
        assert.equal((await db())['i:111'].p, 50);
        assert.equal(await visible(111), false);
    });

    await t.test('zobaczone nie znika od razu, dopiero po odświeżeniu', async () => {
        assert.equal((await db())['i:100'], undefined, 'za krótko na ekranie');
        await page.waitForTimeout(1400);
        assert.equal((await db())['i:100'].p, 50);
        assert.equal(await visible(100), true);
        assert.equal((await db())['i:108'], undefined, 'poza ekranem się nie liczy');
        await open();
        assert.equal(await visible(100), false);
        assert.equal(await visible(108), true);
        assert.equal(await visible(101), true, 'ulubione zostaje');
    });

    await t.test('pasek pokazuje i chowa ukryte', async () => {
        await page.locator('#vh-pill button').first().click();
        assert.equal(await visible(100), true);
        if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/lista.png` });
        await page.locator('#vh-pill button').first().click();
        assert.equal(await visible(100), false);
    });

    await t.test('obniżka ceny przywraca ogłoszenie z plakietką, podwyżka nie', async () => {
        prices[100] = '70,00 zł';
        await open();
        assert.equal(await visible(100), false, 'podwyżka');
        prices[100] = '49,01 zł';
        await open();
        assert.equal(await visible(100), false, 'obniżka poniżej 1 zł');
        prices[100] = '35,00 zł';
        await open();
        assert.equal(await visible(100), true);
        assert.equal(await page.locator('[data-vh-price]').getAttribute('data-vh-price'), '50,00 zł → 35,00 zł');
        if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/cena.png` });
        await page.waitForTimeout(1400);
        await open();
        assert.equal(await visible(100), false, 'nowa cena już widziana');
    });

    await t.test('nawigacja bez przeładowania i dopisane search_id', async () => {
        await open('/catalog?page=2');
        await page.waitForTimeout(1400);
        const redraw = u => page.evaluate(url => {
            history.replaceState(null, '', url);
            document.querySelector('.grid').append(document.createElement('i'));
        }, u);
        await redraw('/catalog?page=2&search_id=77&time=1');
        await page.waitForTimeout(300);
        assert.equal(await visible(200), true, 'ten sam widok');
        await redraw('/catalog?page=2&order=newest_first');
        await page.waitForTimeout(300);
        assert.equal(await visible(200), false, 'nowy widok');
    });

    await t.test('promowane i promowane szafy', async () => {
        const closets = () => page.evaluate(() => [...document.querySelectorAll('.closet, #row')].map(e => e.offsetHeight > 0));
        await open('/catalog?page=2');
        assert.deepEqual(await closets(), [true, true, true]);
        await set({ hidePromoted: true, mode: 'dim' });
        await page.waitForTimeout(300);
        assert.deepEqual(await closets(), [false, false, false]);
        assert.equal(await visible(202), false);
        assert.equal(await visible(200), true, 'przygaszone, nie ukryte');
        await set({ hidePromoted: false });
        await page.waitForTimeout(300);
        assert.deepEqual(await closets(), [true, true, true]);
        assert.equal(await visible(202), true);
    });

    await t.test('po ukrytych nie zostają puste miejsca', async () => {
        await popup.evaluate(() => chrome.storage.local.set(Object.fromEntries(
            [300, 301, 302, 304, 305, 307, 308, 309].map(id => [`i:${id}`, { t: 1, p: 50, c: 'zł' }]))));
        await set({ hidePromoted: true, mode: 'hide' });
        await open('/wrapped');
        const left = () => page.evaluate(() => [...document.querySelectorAll('.grid > *')]
            .filter(e => e.offsetHeight).map(e => `${Math.round(e.offsetLeft / 300)},${Math.round(e.offsetTop / 300)}`));
        assert.deepEqual(await left(), ['0,0', '1,0', '2,0', '3,0', '0,1'], '303, 306, 310, 311, 320');
        await page.locator('#vh-pill button').first().click();
        assert.equal((await left()).length, 13, 'podgląd ukrytych, bez szafy');
        await set({ hidePromoted: false, mode: 'dim' });
    });

    await t.test('otwarcie ogłoszenia liczy się jako widziane', async () => {
        await open('/items/109-rzecz');
        assert.ok((await db())['i:109']);
    });

    await t.test('wyłączenie i popup', async () => {
        await set({ mode: 'hide', enabled: false });
        await open();
        assert.equal(await visible(111), true);
        await popup.reload();
        await popup.locator('#tab-options').click();
        if (process.env.SHOTS) await popup.screenshot({ path: `${process.env.SHOTS}/popup.png`, clip: { x: 0, y: 0, width: 340, height: 480 } });
        await popup.locator('header .switch').click();
        await page.waitForTimeout(300);
        assert.equal(await visible(111), false, 'działa od razu, bez odświeżania');
        await popup.locator('#file').setInputFiles({ name: 'a.json', mimeType: 'application/json',
            buffer: Buffer.from(JSON.stringify({ 110: { priceNum: 50, currency: 'zł', updatedAt: 1 } })) });
        await page.waitForTimeout(400);
        assert.equal(await visible(110), false, 'import');
        await popup.locator('#clear').click();
        await popup.locator('#clear').click();
        await page.waitForTimeout(400);
        assert.equal(await visible(111), true, 'po wyczyszczeniu');
    });

    assert.deepEqual(errors, []);
});
