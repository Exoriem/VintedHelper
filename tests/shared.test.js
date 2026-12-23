const test = require('node:test');
const assert = require('node:assert');
const VH = require('../extension/shared.js');

test('parsePrice', () => {
    const cases = {
        '45,00 zł': [45, 'zł'], '1 234,50 zł': [1234.5, 'zł'], '1\u00a0234,50\u00a0zł': [1234.5, 'zł'],
        '1.234,50 €': [1234.5, '€'], '$1,234.50': [1234.5, '$'], '1.234 €': [1234, '€'], '20 PLN': [20, 'zł'],
    };
    for (const [text, [p, c]] of Object.entries(cases)) assert.deepEqual(VH.parsePrice(text), { p, c }, text);
    for (const text of ['rozmiar 38', 'zł', '', null]) assert.equal(VH.parsePrice(text), null);
});

test('isDrop: od 1 zł w dół', () => {
    assert.ok(VH.isDrop(17.9, 16.9) && VH.isDrop(50, 35));
    assert.ok(!VH.isDrop(50, 49.01) && !VH.isDrop(50, 50) && !VH.isDrop(50, 70));
});

test('normalizeImport: stary skrypt, eksport i śmieci', () => {
    assert.deepEqual(VH.normalizeImport({ 5: { priceNum: 10, currency: 'zł', updatedAt: 7 }, zle: {} }),
        { 'i:5': { t: 7, p: 10, c: 'zł' } });
    assert.deepEqual(VH.normalizeImport(['5']), { 'i:5': { t: 0, p: null, c: 'zł' } });
    assert.deepEqual(VH.normalizeImport({ version: 1, items: { 5: { t: 1, p: 2, c: '€' } } }),
        { 'i:5': { t: 1, p: 2, c: '€' } });
    assert.deepEqual(VH.normalizeImport(null), {});
});
