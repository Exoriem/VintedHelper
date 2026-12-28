// Przycisk "Aktualizuj" od początku do końca: pomocnik w PowerShellu, pobranie, przeładowanie.
// Osobno dla folderu z "git clone" i dla zwykłego folderu z rozpakowanego ZIP-a.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const http = require('node:http');
const { execFileSync } = require('node:child_process');
const { chromium } = require('playwright');

process.env.LANGUAGE = 'pl'; // język przeglądarki, a więc i rozszerzenia

for (const kind of ['git', 'zip']) test(`przycisk aktualizacji: ${kind}`, { skip: !process.env.PWSH && 'brak PWSH' }, async t => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'vh-'));
    const at = (...p) => path.join(tmp, ...p);
    const git = (dir, ...a) => execFileSync('git', ['-C', dir, '-c', 'user.name=t', '-c', 'user.email=t@t',
        '-c', 'commit.gpgsign=false', ...a], { stdio: 'pipe' });
    for (const d of ['extension', 'updater']) fs.cpSync(path.join(__dirname, '..', d), at('dev', d), { recursive: true });
    git(at('dev'), 'init', '-qb', 'main');
    git(at('dev'), 'add', '-A');
    git(at('dev'), 'commit', '-qm', '1');
    // Folder użytkownika stoi na branchu, który potem znika z GitHuba.
    git(at('dev'), 'branch', 'stary');
    git(tmp, 'clone', '-q', '-b', 'stary', at('dev'), at('user'));
    git(at('dev'), 'branch', '-D', 'stary');
    if (kind === 'zip') {
        // Lokalny "GitHub": manifest i ZIP z brancha main.
        const server = http.createServer((req, res) => {
            try {
                if (req.url !== '/zip') res.setHeader('Content-Type', 'text/plain');
                res.end(req.url === '/zip'
                    ? execFileSync('git', ['-C', at('dev'), 'archive', '--format=zip', '--prefix=VntdHelper-main/', 'main'])
                    : fs.readFileSync(at('dev/extension/manifest.json')));
            } catch (_) {
                res.writeHead(404).end();
            }
        });
        await new Promise(r => server.listen(0, '127.0.0.1', r));
        t.after(() => server.close());
        const base = `http://127.0.0.1:${server.address().port}`;
        fs.rmSync(at('user/.git'), { recursive: true });
        const hostPs = fs.readFileSync(at('user/updater/host.ps1'), 'utf8')
            .replace(/(\$rawManifest = ).*/, `$1'${base}/manifest'`).replace(/(\$zipUrl = ).*/, `$1'${base}/zip'`);
        // Pomocnik też jest częścią ZIP-a, więc podmieniamy adresy i w źródle.
        for (const d of ['dev', 'user']) fs.writeFileSync(at(d, 'updater/host.ps1'), hostPs);
        git(at('dev'), 'commit', '-qam', 'adresy');
    }

    const origin = fs.readFileSync(at('user/updater/install.ps1'), 'utf8').match(/chrome-extension:\/\/[a-p]{32}\//)[0];
    fs.writeFileSync(at('host.sh'), `#!/bin/sh\nexec "${process.env.PWSH}" -NoProfile -File "${at('user/updater/host.ps1')}"\n`, { mode: 0o755 });
    fs.mkdirSync(at('profile/NativeMessagingHosts'), { recursive: true });
    const hostFile = at('profile/NativeMessagingHosts/com.exoriem.vintedhelper.json');
    const host = JSON.stringify({ name: 'com.exoriem.vintedhelper', description: 'x', path: at('host.sh'),
        type: 'stdio', allowed_origins: [origin] });

    const dir = at('user/extension');
    const launch = () => chromium.launchPersistentContext(at('profile'), {
        channel: 'chromium', args: [`--disable-extensions-except=${dir}`, `--load-extension=${dir}`],
        env: { ...process.env, DOTNET_SYSTEM_GLOBALIZATION_INVARIANT: '1' },
    });
    let ctx = await launch();
    t.after(async () => { await ctx.close(); fs.rmSync(tmp, { recursive: true }); });
    await ctx.route('https://www.vinted.pl/**', r => r.fulfill({ contentType: 'text/html', body: '<!doctype html><body>x' }));

    const popup = await ctx.newPage();
    await popup.goto('chrome://extensions');
    await popup.evaluate(() => chrome.developerPrivate.updateProfileConfiguration({ inDeveloperMode: true }));
    const page = await ctx.newPage();
    await page.goto('https://www.vinted.pl/catalog');

    await popup.goto(`${origin}popup.html`);
    await popup.getByText('uruchom allow_auto_updates.bat').waitFor({ timeout: 5000 });
    fs.writeFileSync(hostFile, host);

    await popup.reload();
    await popup.waitForTimeout(3000);
    assert.equal(await popup.locator('#update').isVisible(), false, 'brak nowej wersji');

    fs.renameSync(at('dev'), at('dev-off'));
    await popup.reload();
    await popup.getByText(/Nie udało się sprawdzić aktualizacji: \S/).waitFor({ timeout: 10000 });
    fs.renameSync(at('dev-off'), at('dev'));

    const mf = at('dev/extension/manifest.json');
    fs.writeFileSync(mf, JSON.stringify({ ...JSON.parse(fs.readFileSync(mf)), version: '99.0' }));
    fs.appendFileSync(at('dev/extension/content.js'),
        `\ndocument.documentElement.setAttribute('data-test-version', chrome.runtime.getManifest().version);`);
    fs.mkdirSync(at('dev/extension/nowy'));
    fs.writeFileSync(at('dev/extension/nowy/plik.txt'), 'x');
    git(at('dev'), 'add', '-A');
    git(at('dev'), 'commit', '-qam', '2');

    await popup.reload();
    await popup.getByText('Jest nowa wersja 99.0').waitFor({ timeout: 10000 });
    if (process.env.SHOTS) await popup.screenshot({ path: `${process.env.SHOTS}/update.png`, clip: { x: 0, y: 0, width: 300, height: 460 } });
    await popup.evaluate(() => document.querySelector('#update-btn').click());
    await page.bringToFront();
    await page.locator('html[data-test-version="99.0"]').waitFor({ timeout: 15000 });

    assert.ok(fs.existsSync(at('user/extension/nowy/plik.txt')), 'nowe pliki też dochodzą');

    // Kolejna wersja wychodzi, gdy przeglądarka jest zamknięta.
    await ctx.close();
    fs.writeFileSync(mf, JSON.stringify({ ...JSON.parse(fs.readFileSync(mf)), version: '100.0' }));
    git(at('dev'), 'commit', '-qam', '3');
    ctx = await launch();
    await ctx.route('https://www.vinted.pl/**', r => r.fulfill({ contentType: 'text/html', body: '<!doctype html><body>x' }));
    const listing = await ctx.newPage();
    await listing.goto('https://www.vinted.pl/catalog');
    await listing.locator('html[data-test-version="100.0"]').waitFor({ timeout: 15000 });
    const after = await ctx.newPage();
    await after.goto(`${origin}popup.html`);
    assert.equal(await after.locator('#version').textContent(), '100.0');
    const state = await after.evaluate(async () => ({
        ...await chrome.storage.local.get('announcedFor'),
        shown: Object.keys(await chrome.notifications.getAll()),
    }));
    assert.deepEqual(state, { announcedFor: '100.0', shown: ['updated'] });
});
