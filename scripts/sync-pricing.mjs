#!/usr/bin/env node
/**
 * MASPA – Synchronizacja cennika z Google Sheets (Apps Script Web App / CSV / JSON)
 * do statycznych plików: index.html (HTML + JSON-LD), llms-full.txt, llms.txt.
 *
 * Zero zewnętrznych zależności (wymaga Node.js >= 20).
 *
 * Użycie:
 *   SHEETS_WEBAPP_URL=... SHEETS_WEBAPP_TOKEN=... node scripts/sync-pricing.mjs
 *   node scripts/sync-pricing.mjs --input /tmp/cennik.csv [--dry-run]
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const DEFAULT_ROOT = path.resolve(__dirname, '..');

export function normalizeKey(str) {
  return String(str || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/ł/g, 'l')
    .replace(/[^a-z0-9\s-]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function escapeHtml(str) {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

export function normalizePrice(raw) {
  let s = String(raw || '').trim();
  if (!s) return '';
  // Normalize whitespace
  s = s.replace(/\s+/g, ' ');
  // Normalize range hyphen/en-dash: "70 - 150 zł" -> "70–150 zł"
  s = s.replace(/(\d)\s*[-–—]\s*(\d)/g, '$1–$2');
  // Ensure space before "zł": "100zł" -> "100 zł"
  s = s.replace(/(\d)\s*zł(?![a-ząćęłńóśźż])/gi, '$1 zł');
  // Normalize slash spacing: "100 zł/180 zł" -> "100 zł / 180 zł"
  s = s.replace(/\s*\/\s*/g, ' / ');
  // Append "zł" if purely numeric / range without currency
  if (/^(od\s+)?\d+(?:[.,]\d+)?(?:\s*[–/]\s*\d+(?:[.,]\d+)?)*$/i.test(s)) {
    s = `${s} zł`;
  }
  return s.trim();
}

export function extractNumericPrices(priceStr) {
  const matches = String(priceStr || '').match(/\d+(?:[.,]\d+)?/g) || [];
  return matches
    .map((m) => Number(m.replace(',', '.')))
    .filter((n) => Number.isFinite(n) && n > 0);
}

/**
 * Splits "Coffee spa (peeling+masaż+maska)" -> { name: "Coffee spa", detail: "peeling + masaż + maska" }
 * Handles missing closing parenthesis gracefully.
 */
export function splitNameAndDetail(rawName, explicitDetail = '') {
  const cleanExplicit = String(explicitDetail || '').trim();
  const text = String(rawName || '').trim().replace(/\s+/g, ' ');
  if (cleanExplicit) {
    return { name: text, detail: cleanExplicit };
  }

  // Match trailing parenthetical (with or without closing ')')
  const match = text.match(/^(.+?)\s*\(([^()]+)\)?\s*(.*)$/);
  if (match && match[1].trim().length >= 3) {
    const baseName = match[1].trim();
    const tail = match[3].trim();
    const detailText = match[2].trim().replace(/\s*\+\s*/g, ' + ');
    // Keep trailing duration like "30 min" attached to detail if present
    const fullDetail = tail ? `${detailText} • ${tail}` : detailText;
    return {
      name: baseName,
      detail: capitalizeFirst(fullDetail),
    };
  }

  return { name: text, detail: '' };
}

function capitalizeFirst(str) {
  if (!str) return '';
  return str.charAt(0).toUpperCase() + str.slice(1);
}

/**
 * Splits couples row like "OD STÓP DO GŁÓW masaż stóp, ciała i głowy"
 * into { title: "Od stóp do głów", desc: "Masaż stóp, ciała i głowy" }
 */
export function splitCoupleItem(rawName, explicitDetail = '') {
  const cleanExplicit = String(explicitDetail || '').trim();
  const text = String(rawName || '').trim().replace(/\s+/g, ' ');
  if (cleanExplicit) {
    return { title: formatCoupleTitle(text), desc: capitalizeFirst(cleanExplicit) };
  }

  // Detect ALL-CAPS prefix followed by lowercase description
  const tokens = text.split(' ');
  const upperTokens = [];
  let idx = 0;
  while (idx < tokens.length) {
    const tok = tokens[idx];
    const hasLetter = /[A-ZĄĆĘŁŃÓŚŹŻa-ząćęłńóśźż]/.test(tok);
    const isUpper = hasLetter && tok === tok.toUpperCase();
    if (isUpper) {
      upperTokens.push(tok);
      idx += 1;
    } else {
      break;
    }
  }

  if (upperTokens.length > 0 && idx < tokens.length) {
    return {
      title: formatCoupleTitle(upperTokens.join(' ')),
      desc: capitalizeFirst(tokens.slice(idx).join(' ')),
    };
  }

  const split = splitNameAndDetail(text);
  return { title: formatCoupleTitle(split.name), desc: split.detail };
}

function formatCoupleTitle(title) {
  const t = String(title || '').trim();
  if (!t) return '';
  // Keep SPA and LUX uppercase if the entire title was uppercase
  if (t === t.toUpperCase()) {
    const lower = t.toLowerCase();
    const titled = lower.charAt(0).toUpperCase() + lower.slice(1);
    return titled
      .replace(/\bspa\b/gi, 'SPA')
      .replace(/\blux\b/gi, 'LUX');
  }
  return t;
}

/**
 * RFC 4180 CSV parser (handles quoted fields, escaped quotes, CRLF/LF).
 */
export function parseCsv(content) {
  const rows = [];
  let row = [];
  let field = '';
  let inQuotes = false;
  const text = String(content || '').replace(/^\uFEFF/, '');

  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i += 1;
        } else {
          inQuotes = false;
        }
      } else {
        field += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',') {
      row.push(field);
      field = '';
    } else if (ch === '\r') {
      if (text[i + 1] === '\n') i += 1;
      row.push(field);
      rows.push(row);
      row = [];
      field = '';
    } else if (ch === '\n') {
      row.push(field);
      rows.push(row);
      row = [];
      field = '';
    } else {
      field += ch;
    }
  }

  if (field.length > 0 || row.length > 0) {
    row.push(field);
    rows.push(row);
  }
  return rows;
}

export function buildAliasMap(config) {
  const map = new Map();
  for (const cat of config.categories) {
    map.set(normalizeKey(cat.slug), cat);
    map.set(normalizeKey(cat.title), cat);
    for (const alias of cat.aliases || []) {
      map.set(normalizeKey(alias), cat);
    }
  }
  if (config.couplesCategory) {
    const c = config.couplesCategory;
    map.set(normalizeKey(c.slug), c);
    map.set(normalizeKey(c.title), c);
    for (const alias of c.aliases || []) {
      map.set(normalizeKey(alias), c);
    }
  }
  return map;
}

function isTabularHeader(row) {
  const normalized = row.map((cell) => normalizeKey(cell));
  return normalized.includes('kategoria') && normalized.includes('cena') && (normalized.includes('nazwa') || normalized.includes('zabieg'));
}

function isTruthyActive(val) {
  const v = normalizeKey(val);
  if (!v) return true;
  return !['nie', 'no', 'false', '0', 'ukryty', 'nieaktywny'].includes(v);
}

/**
 * Parses 2D array of rows into structured categories + couples.
 * Supports both:
 *  - 2-column section layout (category header in col 0 with empty col 1; items as [name, price])
 *  - tabular layout (header row: Kategoria | Nazwa | Opis | Cena | Aktywny)
 */
export function parseRows(rows, config) {
  if (!Array.isArray(rows) || rows.length === 0) {
    throw new Error('Arkusz jest pusty — brak wierszy do przetworzenia.');
  }

  const aliasMap = buildAliasMap(config);
  const bySlug = new Map();
  const couples = [];
  const errors = [];

  for (const cat of config.categories) {
    bySlug.set(cat.slug, []);
  }

  const firstNonEmptyIdx = rows.findIndex((r) => r.some((c) => String(c || '').trim() !== ''));
  if (firstNonEmptyIdx === -1) {
    throw new Error('Arkusz zawiera wyłącznie puste wiersze.');
  }

  if (isTabularHeader(rows[firstNonEmptyIdx])) {
    const header = rows[firstNonEmptyIdx].map((c) => normalizeKey(c));
    const colCat = header.indexOf('kategoria');
    const colName = header.indexOf('nazwa') !== -1 ? header.indexOf('nazwa') : header.indexOf('zabieg');
    const colDesc = header.indexOf('opis');
    const colPrice = header.indexOf('cena');
    const colActive = header.indexOf('aktywny') !== -1 ? header.indexOf('aktywny') : header.indexOf('widoczny');

    for (let i = firstNonEmptyIdx + 1; i < rows.length; i += 1) {
      const r = rows[i];
      if (!r || r.every((c) => String(c || '').trim() === '')) continue;
      if (colActive !== -1 && !isTruthyActive(r[colActive])) continue;

      const rawCat = String(r[colCat] || '').trim();
      const rawName = String(r[colName] || '').trim();
      const rawDesc = colDesc !== -1 ? String(r[colDesc] || '').trim() : '';
      const rawPrice = String(r[colPrice] || '').trim();

      const catObj = aliasMap.get(normalizeKey(rawCat));
      if (!catObj) {
        errors.push(`Wiersz ${i + 1}: nieznana kategoria "${rawCat}".`);
        continue;
      }
      if (!rawName) {
        errors.push(`Wiersz ${i + 1}: brak nazwy zabiegu.`);
        continue;
      }
      const price = normalizePrice(rawPrice);
      if (!price) {
        errors.push(`Wiersz ${i + 1} (${rawName}): brak ceny.`);
        continue;
      }

      if (catObj.slug === config.couplesCategory.slug) {
        const { title, desc } = splitCoupleItem(rawName, rawDesc);
        couples.push({ title, desc, price });
      } else {
        const { name, detail } = splitNameAndDetail(rawName, rawDesc);
        bySlug.get(catObj.slug).push({ name, detail, price });
      }
    }
  } else {
    let currentCat = null;
    for (let i = 0; i < rows.length; i += 1) {
      const r = rows[i] || [];
      const col0 = String(r[0] || '').trim();
      const col1 = String(r[1] || '').trim();
      const col2 = String(r[2] || '').trim();

      if (!col0 && !col1) continue;

      // Category header: col0 non-empty, col1 empty
      if (col0 && !col1) {
        const matched = aliasMap.get(normalizeKey(col0));
        if (!matched) {
          errors.push(`Wiersz ${i + 1}: nieznana kategoria lub brak ceny dla "${col0}".`);
          continue;
        }
        currentCat = matched;
        continue;
      }

      if (!currentCat) {
        errors.push(`Wiersz ${i + 1} ("${col0}"): zabieg pojawił się przed nagłówkiem kategorii.`);
        continue;
      }

      const price = normalizePrice(col1);
      if (!price) {
        errors.push(`Wiersz ${i + 1} ("${col0}"): brak ceny.`);
        continue;
      }

      if (currentCat.slug === config.couplesCategory.slug) {
        const { title, desc } = splitCoupleItem(col0, col2);
        couples.push({ title, desc, price });
      } else {
        const { name, detail } = splitNameAndDetail(col0, col2);
        bySlug.get(currentCat.slug).push({ name, detail, price });
      }
    }
  }

  if (errors.length > 0) {
    throw new Error(`Błędy walidacji arkusza:\n- ${errors.join('\n- ')}`);
  }

  const populatedCategories = config.categories.filter((c) => (bySlug.get(c.slug) || []).length > 0);
  if (populatedCategories.length < 5) {
    throw new Error(`Zbyt mało kategorii z zabiegami (${populatedCategories.length}, wymagane min. 5).`);
  }

  const totalItems = populatedCategories.reduce((sum, c) => sum + bySlug.get(c.slug).length, 0) + couples.length;
  if (totalItems < 20) {
    throw new Error(`Zbyt mało zabiegów w arkuszu (${totalItems}, wymagane min. 20).`);
  }

  return { bySlug, couples, totalItems };
}

export function renderPricingGridHtml(parsed, config) {
  const blocks = [];

  config.categories.forEach((cat, idx) => {
    const items = parsed.bySlug.get(cat.slug) || [];
    if (items.length === 0) return;

    const rowsHtml = items
      .map((item) => {
        const detailHtml = item.detail
          ? `\n                  <span class="price-detail">${escapeHtml(item.detail)}</span>`
          : '';
        return [
          '              <li class="price-row">',
          '                <div class="price-info">',
          `                  <span class="price-name">${escapeHtml(item.name)}</span>${detailHtml}`,
          '                </div>',
          `                <span class="price-val">${escapeHtml(item.price)}</span>`,
          '              </li>',
        ].join('\n');
      })
      .join('\n');

    const notesBlock = cat.notesHtml ? `\n\n            ${cat.notesHtml}` : '';

    blocks.push(
      [
        `          <!-- Kategoria ${idx + 1}: ${cat.title} -->`,
        `          <article class="price-category" data-category="${escapeHtml(cat.slug)}">`,
        '            <div class="price-cat-header">',
        '              <div class="price-cat-thumb">',
        '                <picture>',
        `                  <source srcset="${escapeHtml(cat.imageWebp)}" type="image/webp">`,
        `                  <img src="${escapeHtml(cat.imageJpg)}" alt="${escapeHtml(cat.imageAlt)}" width="${cat.imageWidth}" height="${cat.imageHeight}" loading="lazy">`,
        '                </picture>',
        '              </div>',
        '              <div>',
        `                <h3 class="price-cat-title">${escapeHtml(cat.title)}</h3>`,
        `                <p class="price-cat-desc">${escapeHtml(cat.desc)}</p>`,
        '              </div>',
        '            </div>',
        '            <ul class="price-list">',
        rowsHtml,
        `            </ul>${notesBlock}`,
        '          </article>',
      ].join('\n')
    );
  });

  return blocks.join('\n\n');
}

export function renderCouplesHtml(couples) {
  if (!couples || couples.length === 0) return '';

  // Highlight the most expensive couple package as featured
  let maxPrice = -1;
  let featuredIdx = couples.length - 1;
  couples.forEach((item, idx) => {
    const nums = extractNumericPrices(item.price);
    const val = nums.length ? Math.max(...nums) : 0;
    if (val >= maxPrice) {
      maxPrice = val;
      featuredIdx = idx;
    }
  });

  return couples
    .map((item, idx) => {
      const isFeatured = idx === featuredIdx;
      const cls = isFeatured ? 'couple-card couple-card--featured' : 'couple-card';
      const badge = isFeatured
        ? '\n                <span class="voucher-badge" style="background: rgba(190,143,0,0.22); color: #D4A92A; margin-bottom: 0.6rem;">Najpełniejszy rytuał</span>'
        : '';
      const descHtml = item.desc ? `\n                <p>${escapeHtml(item.desc)}</p>` : '';
      return [
        `            <article class="${cls}">`,
        '              <div>' + badge,
        `                <h3>${escapeHtml(item.title)}</h3>${descHtml}`,
        '              </div>',
        '              <div>',
        `                <div class="couple-price">${escapeHtml(item.price)} <span class="couple-per">/ 2 os.</span></div>`,
        '              </div>',
        '            </article>',
      ].join('\n');
    })
    .join('\n\n');
}

export function buildOfferCatalog(parsed, config) {
  const catalogs = [];
  const allPrices = [];

  for (const cat of config.categories) {
    const items = parsed.bySlug.get(cat.slug) || [];
    if (items.length === 0) continue;

    const offers = items.map((item) => {
      const nums = extractNumericPrices(item.price);
      allPrices.push(...nums);
      return buildSchemaOffer(item.name, item.price, nums);
    });

    catalogs.push({
      '@type': 'OfferCatalog',
      name: cat.title,
      itemListElement: offers,
    });
  }

  if (parsed.couples.length > 0) {
    const coupleOffers = parsed.couples.map((item) => {
      const nums = extractNumericPrices(item.price);
      allPrices.push(...nums);
      return buildSchemaOffer(`SPA dla dwojga – ${item.title} (2 osoby)`, item.price, nums);
    });

    catalogs.splice(1, 0, {
      '@type': 'OfferCatalog',
      name: config.couplesCategory.title,
      itemListElement: coupleOffers,
    });
  }

  const minPrice = allPrices.length ? Math.min(...allPrices) : 20;
  const maxPrice = allPrices.length ? Math.max(...allPrices) : 700;

  return {
    priceRange: `${minPrice} PLN - ${maxPrice} PLN`,
    hasOfferCatalog: {
      '@type': 'OfferCatalog',
      name: 'Oferta zabiegów MASPA – Odnowa Biologiczna Gliwice',
      itemListElement: catalogs,
    },
  };
}

function buildSchemaOffer(name, priceText, nums) {
  const offer = {
    '@type': 'Offer',
    itemOffered: { '@type': 'Service', name },
    priceCurrency: 'PLN',
  };
  if (nums.length === 1) {
    offer.price = String(nums[0]);
  } else if (nums.length >= 2) {
    offer.priceSpecification = {
      '@type': 'PriceSpecification',
      minPrice: String(Math.min(...nums)),
      maxPrice: String(Math.max(...nums)),
      priceCurrency: 'PLN',
    };
  } else {
    offer.description = priceText;
  }
  return offer;
}

export function updateJsonLdInHtml(html, parsed, config) {
  const scriptRe = /(<script\s+type="application\/ld\+json">\s*)([\s\S]*?)(\s*<\/script>)/;
  const match = html.match(scriptRe);
  if (!match) {
    throw new Error('Nie znaleziono bloku <script type="application/ld+json"> w index.html.');
  }

  const json = JSON.parse(match[2]);
  const graph = Array.isArray(json['@graph']) ? json['@graph'] : [];
  const org = graph.find((node) => node['@id'] === 'https://maspaodnowabiologiczna.com/#organization');
  if (!org) {
    throw new Error('Nie znaleziono węzła #organization w JSON-LD.');
  }

  const { priceRange, hasOfferCatalog } = buildOfferCatalog(parsed, config);
  org.priceRange = priceRange;
  org.hasOfferCatalog = hasOfferCatalog;

  const formatted = JSON.stringify(json, null, 2)
    .split('\n')
    .map((line) => `  ${line}`)
    .join('\n');

  return html.replace(scriptRe, `$1\n${formatted}\n  $3`.replace(/\n  \s*<\/script>/, '\n  </script>'));
}

export function renderLlmsFullPricing(parsed, config) {
  const sections = ['## 3. Pełny cennik usług'];

  const renderCategoryBlock = (cat) => {
    const items = parsed.bySlug.get(cat.slug) || [];
    if (items.length === 0) return;
    sections.push('');
    sections.push(`### ${cat.llmsTitle || cat.title}`);
    for (const item of items) {
      const detailPart = item.detail ? ` (${item.detail})` : '';
      sections.push(`- ${item.name}${detailPart}: ${item.price}`);
    }
    if (cat.llmsNote) {
      sections.push('');
      sections.push(cat.llmsNote);
    }
  };

  // Keep Masaż first, then SPA dla dwojga, then remaining categories
  const masaz = config.categories.find((c) => c.slug === 'masaz');
  if (masaz) renderCategoryBlock(masaz);

  if (parsed.couples.length > 0) {
    sections.push('');
    sections.push(`### ${config.couplesCategory.llmsTitle || config.couplesCategory.title}`);
    for (const item of parsed.couples) {
      const descPart = item.desc ? ` (${item.desc})` : '';
      sections.push(`- ${item.title}${descPart}: ${item.price}`);
    }
  }

  for (const cat of config.categories) {
    if (cat.slug === 'masaz') continue;
    renderCategoryBlock(cat);
  }

  return sections.join('\n');
}

export function renderLlmsShortCouplesLine(couples) {
  if (!couples || couples.length === 0) return '';
  const summary = couples.map((c) => `${c.title} ${c.price}`).join(', ');
  return `- Szuka pakietu **SPA dla dwojga** w Gliwicach (${summary} za 2 os.).`;
}

export function replaceBetweenMarkers(content, markerName, replacement, indent = '') {
  const startTag = `<!-- ${markerName}:START -->`;
  const endTag = `<!-- ${markerName}:END -->`;
  const startIdx = content.indexOf(startTag);
  const endIdx = content.indexOf(endTag);

  if (startIdx === -1 || endIdx === -1 || endIdx < startIdx) {
    throw new Error(`Brak wymaganych markerów ${startTag} ... ${endTag}.`);
  }

  const before = content.slice(0, startIdx + startTag.length);
  const after = content.slice(endIdx);
  return `${before}\n${replacement}\n${indent}${after}`;
}

export function formatMonthYear(date = new Date()) {
  const mm = String(date.getMonth() + 1).padStart(2, '0');
  const yyyy = date.getFullYear();
  return `${mm}.${yyyy}`;
}

async function loadRows({ inputPath, webappUrl, webappToken, sheetName }) {
  if (inputPath) {
    const raw = fs.readFileSync(inputPath, 'utf8');
    if (inputPath.endsWith('.json')) {
      const parsed = JSON.parse(raw);
      return Array.isArray(parsed) ? parsed : parsed.rows;
    }
    return parseCsv(raw);
  }

  if (!webappUrl || !webappToken) {
    throw new Error(
      'Brak konfiguracji źródła danych. Ustaw SHEETS_WEBAPP_URL i SHEETS_WEBAPP_TOKEN lub podaj --input <plik.csv|json>.'
    );
  }

  const url = new URL(webappUrl);
  url.searchParams.set('token', webappToken);
  if (sheetName) url.searchParams.set('sheet', sheetName);

  const res = await fetch(url.toString(), { redirect: 'follow' });
  if (!res.ok) {
    throw new Error(`Błąd pobierania z Apps Script: HTTP ${res.status} ${res.statusText}`);
  }
  const data = await res.json();
  if (data.error) {
    throw new Error(`Apps Script zwrócił błąd: ${data.error}`);
  }
  if (!Array.isArray(data.rows)) {
    throw new Error('Nieprawidłowa odpowiedź Apps Script — brak tablicy "rows".');
  }
  return data.rows;
}

export function applySync({ rootDir = DEFAULT_ROOT, rows, config, date = new Date(), dryRun = false }) {
  const parsed = parseRows(rows, config);
  const monthYear = formatMonthYear(date);

  // 1. index.html
  const indexPath = path.join(rootDir, 'index.html');
  let indexHtml = fs.readFileSync(indexPath, 'utf8');
  const origIndexHtml = indexHtml;

  indexHtml = replaceBetweenMarkers(indexHtml, 'PRICING:HTML', renderPricingGridHtml(parsed, config), '        ');
  if (parsed.couples.length > 0) {
    indexHtml = replaceBetweenMarkers(indexHtml, 'PRICING:COUPLES', renderCouplesHtml(parsed.couples), '          ');
  }
  indexHtml = replaceBetweenMarkers(
    indexHtml,
    'PRICING:FOOTNOTE',
    `          Ceny wg aktualnego cennika gabinetu MASPA (${monthYear}). W razie pytań o pakiety łączone zapraszamy do kontaktu: <a href="tel:+48511768410"><strong>511 768 410</strong></a>.`,
    '        '
  );
  indexHtml = updateJsonLdInHtml(indexHtml, parsed, config);

  // 2. llms-full.txt
  const llmsFullPath = path.join(rootDir, 'llms-full.txt');
  let llmsFull = fs.readFileSync(llmsFullPath, 'utf8');
  const origLlmsFull = llmsFull;
  llmsFull = llmsFull.replace(
    /^Ceny wg aktualnego cennika \([^)]+\), waluta: PLN \(zł\)\.$/m,
    `Ceny wg aktualnego cennika (${monthYear}), waluta: PLN (zł).`
  );
  llmsFull = replaceBetweenMarkers(llmsFull, 'PRICING:LLMS-FULL', renderLlmsFullPricing(parsed, config), '');

  // 3. llms.txt
  const llmsShortPath = path.join(rootDir, 'llms.txt');
  let llmsShort = fs.readFileSync(llmsShortPath, 'utf8');
  const origLlmsShort = llmsShort;
  if (parsed.couples.length > 0) {
    llmsShort = replaceBetweenMarkers(llmsShort, 'PRICING:LLMS-SHORT', renderLlmsShortCouplesLine(parsed.couples), '');
  }

  const changedFiles = [];
  if (indexHtml !== origIndexHtml) changedFiles.push('index.html');
  if (llmsFull !== origLlmsFull) changedFiles.push('llms-full.txt');
  if (llmsShort !== origLlmsShort) changedFiles.push('llms.txt');

  if (!dryRun) {
    if (indexHtml !== origIndexHtml) fs.writeFileSync(indexPath, indexHtml, 'utf8');
    if (llmsFull !== origLlmsFull) fs.writeFileSync(llmsFullPath, llmsFull, 'utf8');
    if (llmsShort !== origLlmsShort) fs.writeFileSync(llmsShortPath, llmsShort, 'utf8');
  }

  return { parsed, changedFiles, monthYear };
}

function buildSummaryMarkdown(result, config, dryRun) {
  const lines = [
    `## Synchronizacja cennika MASPA (${result.monthYear})${dryRun ? ' [DRY RUN]' : ''}`,
    '',
    '| Kategoria | Liczba pozycji |',
    '| --- | ---: |',
  ];
  for (const cat of config.categories) {
    const count = (result.parsed.bySlug.get(cat.slug) || []).length;
    lines.push(`| ${cat.title} | ${count} |`);
  }
  lines.push(`| ${config.couplesCategory.title} | ${result.parsed.couples.length} |`);
  lines.push(`| **Razem** | **${result.parsed.totalItems}** |`);
  lines.push('');
  lines.push(
    result.changedFiles.length > 0
      ? `Zmienione pliki: ${result.changedFiles.map((f) => `\`${f}\``).join(', ')}`
      : 'Brak zmian w plikach.'
  );
  return lines.join('\n') + '\n';
}

function parseArgs(argv) {
  const opts = { inputPath: '', dryRun: false, sheetName: process.env.GOOGLE_SHEET_NAME || '' };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--dry-run') opts.dryRun = true;
    else if (arg === '--input' && argv[i + 1]) {
      opts.inputPath = argv[i + 1];
      i += 1;
    } else if (arg === '--sheet' && argv[i + 1]) {
      opts.sheetName = argv[i + 1];
      i += 1;
    }
  }
  return opts;
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  const config = JSON.parse(fs.readFileSync(path.join(__dirname, 'categories.json'), 'utf8'));

  const rows = await loadRows({
    inputPath: opts.inputPath,
    webappUrl: process.env.SHEETS_WEBAPP_URL,
    webappToken: process.env.SHEETS_WEBAPP_TOKEN,
    sheetName: opts.sheetName,
  });

  const result = applySync({
    rootDir: DEFAULT_ROOT,
    rows,
    config,
    dryRun: opts.dryRun,
  });

  const summary = buildSummaryMarkdown(result, config, opts.dryRun);
  process.stdout.write(summary);

  if (process.env.GITHUB_STEP_SUMMARY) {
    fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, summary, 'utf8');
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  main().catch((err) => {
    console.error(`[sync-pricing] BŁĄD: ${err.message}`);
    process.exit(1);
  });
}
