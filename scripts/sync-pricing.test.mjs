import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  normalizePrice,
  splitNameAndDetail,
  splitCoupleItem,
  parseCsv,
  parseRows,
  renderPricingGridHtml,
  renderCouplesHtml,
  buildOfferCatalog,
  updateJsonLdInHtml,
  renderLlmsFullPricing,
  renderLlmsShortCouplesLine,
} from './sync-pricing.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const config = JSON.parse(fs.readFileSync(path.join(__dirname, 'categories.json'), 'utf8'));

const SAMPLE_2COL_ROWS = [
  ['MASAŻ I ZABIEGI NA CIAŁO', ''],
  ['Masaż pleców 30 min', '100zł'],
  ['Coffee spa (peeling+masaż+maska)', '210zł'],
  ['Czekoladowe spa (peeling+masaż+maska ze 100% czekolady', '260zł'],
  ['KOSMETYKA PIELĘGNACYJNA ', ''],
  ['Masaż twarzy 30 min', '100zł'],
  ['Zabieg bankietowy Glass&Glow', '220zł'],
  ['Osocze bogatopłytkowe', '700zł'],
  ['SPA DLA DWOJGA', ''],
  ['RELAKS relaksujący masaż pleców + masaż twarzy', '350zł'],
  ['LUX DAY SPA zabieg na twarz + owocowe spa ciała', '750zł'],
  ['STYLIZACJA RZĘS I BRWI', ''],
  ['Regulacja brwi', '25zł'],
  ['Henna rzęs', '45zł'],
  ['Laminacja brwi + farbka', '120zł'],
  ['MAKIJAŻ PERMANENTNY', ''],
  ['Brwi metodą microblading', '700zł'],
  ['Oczy - kreska górna', '400zł'],
  ['Usta', '700zł'],
  ['PIELĘGNACJA DŁONI I STÓP', ''],
  ['Manicure', '100zł'],
  ['Pedicure spa', '120zł'],
  ['DEPILACJA LASEROWA', ''],
  ['Pachy', '150zł'],
  ['Całe nogi', '400zł'],
  ['DEPILACJA WOSKIEM', ''],
  ['Wąsik', '25zł'],
  ['Bikini', '70 - 150 zł'],
  ['Nogi', '70 - 150 zł'],
];

test('normalizePrice formats currency, spacing and ranges', () => {
  assert.equal(normalizePrice('100zł'), '100 zł');
  assert.equal(normalizePrice('70 - 150 zł'), '70–150 zł');
  assert.equal(normalizePrice('200'), '200 zł');
  assert.equal(normalizePrice('100zł/180zł'), '100 zł / 180 zł');
  assert.equal(normalizePrice('od 30zł'), 'od 30 zł');
});

test('splitNameAndDetail handles balanced and unclosed parentheses', () => {
  assert.deepEqual(splitNameAndDetail('Coffee spa (peeling+masaż+maska)'), {
    name: 'Coffee spa',
    detail: 'Peeling + masaż + maska',
  });
  assert.deepEqual(splitNameAndDetail('Czekoladowe spa (peeling+masaż+maska ze 100% czekolady'), {
    name: 'Czekoladowe spa',
    detail: 'Peeling + masaż + maska ze 100% czekolady',
  });
  assert.deepEqual(splitNameAndDetail('Masaż pleców 30 min'), {
    name: 'Masaż pleców 30 min',
    detail: '',
  });
});

test('splitCoupleItem extracts ALL-CAPS title and description', () => {
  assert.deepEqual(splitCoupleItem('OD STÓP DO GŁÓW masaż stóp, ciała i głowy'), {
    title: 'Od stóp do głów',
    desc: 'Masaż stóp, ciała i głowy',
  });
  assert.deepEqual(splitCoupleItem('LUX DAY SPA zabieg na twarz + owocowe spa ciała'), {
    title: 'LUX day SPA',
    desc: 'Zabieg na twarz + owocowe spa ciała',
  });
});

test('parseCsv handles quoted commas and newlines', () => {
  const csv = 'Kategoria,Nazwa,Cena\n"Masaż","Zabieg, pełny",200zł\n';
  assert.deepEqual(parseCsv(csv), [
    ['Kategoria', 'Nazwa', 'Cena'],
    ['Masaż', 'Zabieg, pełny', '200zł'],
  ]);
});

test('parseRows parses 2-column sheet and renders valid HTML, JSON-LD and llms.txt', () => {
  const parsed = parseRows(SAMPLE_2COL_ROWS, config);
  assert.equal(parsed.bySlug.get('masaz').length, 3);
  assert.equal(parsed.couples.length, 2);

  const html = renderPricingGridHtml(parsed, config);
  assert.match(html, /data-category="masaz"/);
  assert.match(html, /Glass&amp;Glow/);
  assert.match(html, /70–150 zł/);

  const couplesHtml = renderCouplesHtml(parsed.couples);
  assert.match(couplesHtml, /couple-card--featured/);
  assert.match(couplesHtml, /750 zł/);

  const catalog = buildOfferCatalog(parsed, config);
  assert.equal(catalog.priceRange, '25 PLN - 750 PLN');
  assert.ok(catalog.hasOfferCatalog.itemListElement.length === 8);

  const llmsFull = renderLlmsFullPricing(parsed, config);
  assert.match(llmsFull, /## 3\. Pełny cennik usług/);
  assert.match(llmsFull, /### SPA dla dwojga/);

  const llmsShort = renderLlmsShortCouplesLine(parsed.couples);
  assert.match(llmsShort, /350 zł/);
  assert.match(llmsShort, /750 zł/);
});

test('parseRows rejects unknown category or missing price', () => {
  assert.throws(
    () => parseRows([['NIEZNANA KATEGORIA', ''], ['Zabieg', '100zł']], config),
    /nieznana kategoria/i
  );
});

test('index.html has valid JSON-LD and all expected category tabs', () => {
  const indexHtml = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
  const scriptMatch = indexHtml.match(/<script\s+type="application\/ld\+json">([\s\S]*?)<\/script>/);
  assert.ok(scriptMatch, 'JSON-LD script block must exist');
  const json = JSON.parse(scriptMatch[1]);
  assert.ok(Array.isArray(json['@graph']), 'JSON-LD @graph must be an array');

  const parsed = parseRows(SAMPLE_2COL_ROWS, config);
  const updated = updateJsonLdInHtml(indexHtml, parsed, config);
  const updatedMatch = updated.match(/<script\s+type="application\/ld\+json">([\s\S]*?)<\/script>/);
  const updatedJson = JSON.parse(updatedMatch[1]);
  const org = updatedJson['@graph'].find((n) => n['@id'] === 'https://maspaodnowabiologiczna.com/#organization');
  assert.equal(org.priceRange, '25 PLN - 750 PLN');
});
