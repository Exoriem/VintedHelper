// Zapisane wyszukiwania i zestawy filtrów. LIVE=1 sprawdza na prawdziwym Vinted.
const test = require('node:test');
const assert = require('node:assert');
const path = require('node:path');
const { chromium } = require('playwright');

process.env.LANGUAGE = 'pl'; // język przeglądarki, a więc i rozszerzenia
const VH = require('../extension/shared.js');

const EXT = path.join(__dirname, '../extension');
const ORIGIN = 'chrome-extension://bdpbpnhddfbceeamihefmigjhkcadhhg/';

test('adresy: dodawanie i zdejmowanie filtrów', () => {
    const src = 'https://www.vinted.pl/catalog?search_text=buty&catalog[]=5&brand_ids[]=53&size_ids[]=7&price_to=100&currency=PLN&order=newest_first&page=3&time=1';
    const set = VH.filtersOf(src);
    assert.deepEqual(set, [['brand_ids[]', '53'], ['size_ids[]', '7'], ['price_to', '100'], ['currency', 'PLN']]);
    const start = 'https://www.vinted.pl/catalog/5-mezczyzni?search_text=kurtka&brand_ids[]=14&brand_ids[]=53&price_to=20&page=2';
    const url = VH.addFilters(start, set);
    const q = new URL(url).searchParams;
    assert.equal(new URL(url).pathname, '/catalog/5-mezczyzni');
    assert.deepEqual([q.get('search_text'), q.getAll('brand_ids[]'), q.get('price_to'), q.get('page')], ['kurtka', ['14', '53'], '100', null]);
    assert.ok(VH.hasFilters(url, set) && !VH.hasFilters(start, set));
    assert.equal(decodeURIComponent(VH.removeFilters(url, set)), 'https://www.vinted.pl/catalog/5-mezczyzni?search_text=kurtka&brand_ids[]=14');
    assert.ok(VH.addFilters(undefined, set).startsWith('https://www.vinted.pl/catalog?'));
    assert.deepEqual(VH.filtersOf('https://www.vinted.pl/catalog?search_text=x&currency=PLN'), []);
});

test('popup: zapis, wczytanie, dołożenie filtrów', async t => {
    const ctx = await chromium.launchPersistentContext('', {
        channel: 'chromium', locale: 'pl-PL', viewport: { width: 1300, height: 900 },
        args: [`--disable-extensions-except=${EXT}`, `--load-extension=${EXT}`],
    });
    t.after(() => ctx.close());
    const chip = (id, s) => `<span data-testid="catalog--selected-filter-${id}--text">${s}</span>`;
    if (!process.env.LIVE) await ctx.route('https://www.vinted.pl/**', r => r.fulfill({ contentType: 'text/html',
        body: `<!doctype html><meta charset=utf-8><body><h1>Przedmioty</h1>${r.request().url().includes('53')
            ? chip('query-buty', 'buty') + chip('brandIds-53', 'Nike') + chip('statusIds-2', 'Bardzo dobry') : ''}` }));
    const page = await ctx.newPage();
    const open = u => page.goto(`https://www.vinted.pl${u}`, { waitUntil: 'domcontentloaded' });
    const popup = await ctx.newPage();
    // Popup otwarty jako karta sam byłby aktywny, więc wskazujemy mu kartę Vinted.
    await popup.addInitScript(() => {
        const query = chrome.tabs.query.bind(chrome.tabs);
        chrome.tabs.query = () => query({ url: 'https://www.vinted.pl/*' });
        window.close = () => {};
    });
    const show = async () => { await popup.goto(`${ORIGIN}popup.html`); await popup.locator('#searches li').first().waitFor(); };

    await open('/catalog?search_text=buty&brand_ids[]=53&status_ids[]=2&page=2');
    await page.waitForTimeout(process.env.LIVE ? 3000 : 500);
    await show();
    await popup.locator('#add-search').click();
    await popup.locator('#save-form').waitFor();
    assert.equal(await popup.locator('#save-name').inputValue(), 'buty, Nike, Bardzo dobry');
    await popup.getByRole('button', { name: 'Zapisz', exact: true }).click();
    await popup.locator('#searches a').waitFor();
    await popup.locator('#add-filter').click();
    await popup.locator('#save-form').waitFor();
    assert.equal(await popup.locator('#save-name').inputValue(), 'Nike, Bardzo dobry');
    await popup.locator('#save-name').fill('Mój zestaw');
    await popup.locator('#save-name').press('Enter');
    const set = popup.locator('#filters li button').first();
    await set.waitFor();
    assert.equal(await set.getAttribute('aria-pressed'), 'true');
    if (process.env.SHOTS) await popup.screenshot({ path: `${process.env.SHOTS}/saved.png`, clip: { x: 0, y: 0, width: 340, height: 400 } });

    await open('/catalog?search_text=kurtka&brand_ids[]=14');
    await show();
    assert.equal(await set.getAttribute('aria-pressed'), 'false');
    await set.click();
    await page.waitForURL(/status_ids/, { waitUntil: 'domcontentloaded' });
    const q = new URL(page.url()).searchParams;
    assert.deepEqual([q.get('search_text'), q.getAll('brand_ids[]'), q.getAll('status_ids[]')], ['kurtka', ['14', '53'], ['2']]);
    if (process.env.LIVE) {
        await page.locator('[data-testid="catalog--selected-filter-brandIds-53"]').first().waitFor({ state: 'attached' });
        await page.locator('[data-testid="catalog--selected-filter-statusIds-2"]').first().waitFor({ state: 'attached' });
    }

    await show();
    await popup.locator('#searches a').click();
    await page.waitForURL(/search_text=buty/, { waitUntil: 'domcontentloaded' });
    assert.ok(!page.url().includes('page='));

    await popup.locator('#searches .del').click();
    await popup.locator('#searches .empty').waitFor();
    await popup.locator('#undo').click();
    await popup.locator('#searches a').waitFor();
    const added = await popup.evaluate(() => importSaved({ searches: [{ name: 'zły', url: 'javascript:alert(1)' }, { name: 'ok', url: 'https://www.vinted.pl/catalog?search_text=x' }] }));
    assert.equal(added, 1, 'import odrzuca obce adresy');
});
