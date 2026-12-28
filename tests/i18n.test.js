// Język: wykrywanie, przełączanie w ustawieniach, kompletność tłumaczeń.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const { chromium } = require('playwright');
const I18N = require('../extension/i18n.js');

const EXT = path.join(__dirname, '../extension');
const POPUP = 'chrome-extension://bdpbpnhddfbceeamihefmigjhkcadhhg/popup.html';
const read = f => fs.readFileSync(path.join(EXT, f), 'utf8');

test('oba języki mają te same klucze i kod używa tylko istniejących', () => {
    const { pl, en } = I18N.texts;
    assert.deepEqual(Object.keys(pl), Object.keys(en));
    for (const k of Object.keys(pl)) assert.deepEqual(pl[k].match(/\{\d\}/g), en[k].match(/\{\d\}/g), k);
    const used = [...read('popup.html').matchAll(/data-i18n(?:-[a-z-]+)?="(\w+)"/g),
        ...['popup.js', 'saved.js', 'content.js', 'background.js'].flatMap(f => [...read(f).matchAll(/\b(?:tr|I18N\.t)\('(\w+)'/g)])].map(m => m[1]);
    assert.ok(used.length > 40);
    for (const k of used) assert.ok(k in pl, k);
    for (const f of ['popup.html', 'popup.js', 'saved.js', 'content.js']) {
        const code = read(f).replace(/^\s*\/\/.*$|\/\/ .*$|\/\*.*?\*\//gm, '').replace('Język / Language', '');
        assert.deepEqual(code.match(/[^\n]*[ąćęłńóśźż][^\n]*/gi)?.filter(l => !/ulubion|promowan|usuń/.test(l)) || [], [], f);
    }
});

test('wykrywanie: polski tylko dla polskiego', () => {
    assert.deepEqual(['pl', 'pl-PL', 'en-US', 'de', 'plx'].map(I18N.detect), ['pl', 'pl', 'en', 'en', 'en']);
});

for (const [ui, first, second] of [['pl', 'pl', 'en'], ['de', 'en', 'pl']]) test(`przeglądarka ${ui}`, async t => {
    const ctx = await chromium.launchPersistentContext('', {
        channel: 'chromium', viewport: { width: 340, height: 600 }, env: { ...process.env, LANGUAGE: ui },
        args: [`--disable-extensions-except=${EXT}`, `--load-extension=${EXT}`],
    });
    t.after(() => ctx.close());
    await ctx.route('https://www.vinted.pl/**', r => r.fulfill({ contentType: 'text/html',
        body: '<!doctype html><meta charset=utf-8><body><div data-testid="grid-item"><a href="/items/1-x">x</a></div><div data-testid="grid-item"><a href="/items/2-x">x</a></div>' }));
    const popup = await ctx.newPage();
    await popup.goto(POPUP);
    await popup.evaluate(() => chrome.storage.local.set({ 'i:1': { t: 1, p: null, c: 'zł' } }));
    const page = await ctx.newPage();
    await page.goto('https://www.vinted.pl/catalog');
    await popup.locator('#tab-options').click();

    const check = async lang => {
        const T = I18N.texts[lang];
        assert.equal(await popup.locator('#language').inputValue(), lang);
        assert.equal(await popup.locator('#tab-options').textContent(), T.tabOptions);
        assert.equal(await popup.locator('#searches .empty').textContent(), T.noSearches);
        await popup.getByText(T.errNoHelper).waitFor({ timeout: 5000 });
        const empty = await popup.evaluate(() => [...document.querySelectorAll('[data-i18n]')].filter(e => !e.textContent).length);
        assert.equal(empty, 0);
        await page.locator('#vh-pill span', { hasText: T.pillHidden.replace('{0}', '1') }).waitFor({ timeout: 5000 });
    };
    await check(first);
    if (process.env.SHOTS) await popup.screenshot({ path: `${process.env.SHOTS}/lang-${first}.png`, fullPage: true });
    await popup.locator('#language').selectOption(second);
    await check(second);
    await popup.reload();
    await popup.locator('#tab-options').click();
    await check(second);
    assert.equal(await popup.locator('.author a').getAttribute('href'), 'https://github.com/Exoriem');
});
