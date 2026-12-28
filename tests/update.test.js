// Podmiana plików na dysku + odświeżenie strony = nowa wersja, bez utraty historii.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { chromium } = require('playwright');

process.env.LANGUAGE = 'pl'; // język przeglądarki, a więc i rozszerzenia

test('samoczynna aktualizacja', async t => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vh-'));
    fs.cpSync(path.join(__dirname, '../extension'), dir, { recursive: true });
    const ctx = await chromium.launchPersistentContext('', {
        channel: 'chromium', args: [`--disable-extensions-except=${dir}`, `--load-extension=${dir}`],
    });
    t.after(async () => { await ctx.close(); fs.rmSync(dir, { recursive: true }); });
    // Bez trybu dewelopera Chromium wyłącza rozszerzenie po przeładowaniu.
    const ext = await ctx.newPage();
    await ext.goto('chrome://extensions');
    await ext.evaluate(() => chrome.developerPrivate.updateProfileConfiguration({ inDeveloperMode: true }));
    let loads = 0;
    await ctx.route('https://www.vinted.pl/**', r => {
        if (r.request().isNavigationRequest()) loads++;
        return r.fulfill({ contentType: 'text/html', body: '<!doctype html><body><h1>x</h1>' });
    });
    const page = await ctx.newPage();
    const mark = () => page.locator('html').getAttribute('data-test-version');

    await page.goto('https://www.vinted.pl/items/55-x');
    await page.waitForTimeout(800);
    assert.equal(loads, 1, 'bez nowej wersji nic się nie przeładowuje');

    const file = path.join(dir, 'manifest.json');
    const manifest = JSON.parse(fs.readFileSync(file));
    fs.writeFileSync(file, JSON.stringify({ ...manifest, version: '99.0' }));
    fs.appendFileSync(path.join(dir, 'content.js'), `
        chrome.storage.local.get('i:55').then(r => document.documentElement.setAttribute(
            'data-test-version', chrome.runtime.getManifest().version + (r['i:55'] ? ' z historią' : '')));`);

    await page.reload();
    await page.waitForTimeout(4000);
    assert.equal(await mark(), '99.0 z historią');
    assert.equal(loads, 3, 'dokładnie jedno dodatkowe odświeżenie');
});
