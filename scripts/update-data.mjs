// 📚 Datenabgleich alle 3 Stunden: Wikipedia-Listen + OpenStreetMap + offene Daten (GovData) → public/data/bookcases.json
// Läuft per GitHub Action (Node 22, ohne Abhängigkeiten). Lokal: node scripts/update-data.mjs
import fs from 'node:fs/promises';
import { merge, index, MATCH_M } from './merge.mjs';

const UA = 'Lesefund/1.0 (https://lesefund.kowalski.dev; Abgleich alle 3 Stunden, nur bei Aenderungen)';
const WP_START = 'Liste öffentlicher Bücherschränke in Deutschland';
const WP_SKIP = /Schweiz|Österreich|Frankreich|Burgenland|Salzburg|Kärnten|Niederösterreich|Oberösterreich|Tirol|Vorarlberg|Wien|Steiermark|^Liste öffentlicher Bücherschränke$/;
const OVERPASS = [
  'https://overpass-api.de/api/interpreter',
  'https://maps.mail.ru/osm/tools/overpass/api/interpreter',
  'https://overpass.private.coffee/api/interpreter'
];
const Q_DE = '[out:json][timeout:240];area["ISO3166-1"="DE"][admin_level=2]->.a;nwr["amenity"="public_bookcase"](area.a);out center tags qt;';
const TODAY = new Date().toISOString().slice(0, 10);
const F = { places: 'data/orte.json', wp: 'data/wikipedia.json', osm: 'data/osm.json', od: 'data/offene-daten.json', out: 'public/data/bookcases.json', chg: 'public/data/changes.json' };

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const readJson = async (p, d) => { try { return JSON.parse(await fs.readFile(p, 'utf8')); } catch { return d; } };
const writeJson = async (p, v, pretty) => { await fs.mkdir(p.split('/').slice(0, -1).join('/'), { recursive: true }); await fs.writeFile(p, JSON.stringify(v, null, pretty ? 1 : 0) + '\n'); };
const log = (...a) => console.log(...a);

/* ---------------- Wikipedia ---------------- */
async function wpApi(params) {
  const url = 'https://de.wikipedia.org/w/api.php?format=json&formatversion=2&maxlag=5&' + params;
  for (let i = 0; i < 5; i++) {
    try { const r = await fetch(url, { headers: { 'User-Agent': UA } }); if (r.ok) { const j = await r.json(); if (!j.error) return j; } } catch {}
    await sleep(3000 * (i + 1));
  }
  throw new Error('Wikipedia-API nicht erreichbar');
}

async function wpPages() {
  const seen = new Set([WP_START]), queue = [WP_START], pages = [];
  while (queue.length) {
    const batch = queue.splice(0, 40);
    let cont = '';
    do {
      const r = await wpApi('action=query&prop=links&pllimit=max&plnamespace=0&titles=' + encodeURIComponent(batch.join('|')) + cont);
      for (const pg of r.query.pages) {
        if (pg.title !== WP_START && !pages.includes(pg.title)) pages.push(pg.title);
        for (const l of pg.links || []) {
          const t = l.title;
          if (t.startsWith('Liste öffentlicher Bücherschränke') && !WP_SKIP.test(t) && !seen.has(t)) { seen.add(t); queue.push(t); }
        }
      }
      cont = r.continue ? '&plcontinue=' + encodeURIComponent(r.continue.plcontinue) : '';
    } while (cont);
  }
  return pages;
}

export function parseWikitext(text, page) {
  const out = [];
  const strip = (s) => (s || '')
    .replace(/<ref[^>]*\/>/g, '').replace(/<ref[\s\S]*?<\/ref>/g, '').replace(/<!--[\s\S]*?-->/g, '').replace(/<!--[\s\S]*$/, '').replace(/\s*<!?\s*$/, '')
    .replace(/\{\{\s*DatumZelle\s*\|([^|}]*)[^}]*\}\}/gi, '$1').replace(/\{\{\s*(?:SortKey|SortDate|nts|Nts)\s*\|[^|}]*\|([^}]*)\}\}/g, '$1')
    .replace(/\{\{[^{}]*\}\}/g, '').replace(/\{\{[^{}]*\}\}/g, '')
    .replace(/\[\[(?:Datei|File|Bild):[^\]]*\]\]/gi, '').replace(/\[\[[^\]|]*\|([^\]]*)\]\]/g, '$1').replace(/\[\[([^\]]*)\]\]/g, '$1')
    .replace(/\[https?:[^\s\]]+\s([^\]]*)\]/g, '$1').replace(/\[https?:[^\]]+\]/g, '').replace(/<br\s*\/?>/gi, ', ').replace(/<[^>]+>/g, '')
    .replace(/'''?/g, '').replace(/&nbsp;/g, ' ').replace(/\s+/g, ' ').replace(/^[\s,;–-]+|[\s,;–-]+$/g, '').trim();
  const dms = (v) => {
    v = String(v ?? '').trim();
    if (/^-?\d+(\.\d+)?$/.test(v)) return +v;
    const p = v.split('/');
    if (p.length >= 2) { const h = p[p.length - 1].trim(); const n = p.filter((x) => /^[\d.]+$/.test(x.trim())).map(Number); const d = (n[0] || 0) + (n[1] || 0) / 60 + (n[2] || 0) / 3600; return /[SW]/i.test(h) ? -d : d; }
    return NaN;
  };
  const coord = (s) => {
    const m = s.match(/\{\{\s*Coordinate\s*\|([^{}]*)\}\}/i); if (!m) return null;
    const kv = {}; for (const part of m[1].split('|')) { const i = part.indexOf('='); if (i > 0) kv[part.slice(0, i).trim()] = part.slice(i + 1).trim(); }
    const lat = dms(kv.NS), lon = dms(kv.EW);
    return isFinite(lat) && isFinite(lon) ? { lat, lon, name: kv.name || '' } : null;
  };
  const img = (s) => { const m = s.match(/\[\[(?:Datei|File|Bild):([^|\]]+)/i); return m ? m[1].trim() : ''; };
  const depthWalk = (str, onPipe) => {
    let depth = 0;
    for (let i = 0; i < str.length; i++) {
      const c = str[i], n = str[i + 1];
      if ((c === '{' && n === '{') || (c === '[' && n === '[')) { depth++; i++; continue; }
      if ((c === '}' && n === '}') || (c === ']' && n === ']')) { depth--; i++; continue; }
      if (c === '|' && depth <= 0 && onPipe(i, n)) return;
    }
  };
  const splitCells = (line) => { const parts = []; let last = 0; depthWalk(line, (i, n) => { if (n === '|') { parts.push(line.slice(last, i)); last = i + 2; } return false; }); parts.push(line.slice(last)); return parts.map((p) => p.replace(/^\|/, '')); };
  const dropAttr = (cell) => { let res = cell; depthWalk(cell, (i) => { const a = cell.slice(0, i); if (/=/.test(a) && !/\[\[|\{\{/.test(a)) res = cell.slice(i + 1); return true; }); return res; };

  const tables = ("\n" + text).split(/\n\{\|/).slice(1).map((t) => t.split(/\n\|\}/)[0]);
  for (const tb of tables) {
    let head = [];
    for (const row of tb.split(/\n\|-[^\n]*/)) {
      const cells = []; let isHead = false;
      for (const ln of row.split('\n')) {
        if (/^\s*!/.test(ln)) { isHead = true; for (const c of ln.replace(/^\s*!/, '').split('!!')) cells.push(dropAttr(c)); }
        else if (/^\s*\|(?![-}+])/.test(ln)) { for (const c of splitCells(ln.replace(/^\s*\|/, ''))) cells.push(dropAttr(c)); }
        else if (cells.length) cells[cells.length - 1] += '\n' + ln;
      }
      if (isHead) { head = cells.map((c) => strip(c).toLowerCase()); continue; }
      if (!cells.length) continue;
      const co = coord(cells.join(' ')); if (!co) continue;
      if (/abgebaut|entfernt/.test(head.join(' '))) continue;      // Tabelle der abgebauten Schränke
      const col = (re) => { const i = head.findIndex((h) => re.test(h)); return i >= 0 && cells[i] != null ? cells[i] : ''; };
      out.push({
        lat: Math.round(co.lat * 1e5) / 1e5, lon: Math.round(co.lon * 1e5) / 1e5,
        name: strip(co.name), type: strip(col(/ausf|art|typ/)),
        place: strip(col(/^(ort|stadtteil|gemeinde|stadt|ortsteil|bezirk|stadtbezirk)/)),
        since: strip(col(/seit|aufgestellt|eröffn/)), note: strip(col(/anmerk|bemerk|hinweis|beschreib/)),
        addr: strip(cells.find((c) => /\{\{\s*Coordinate/i.test(c)) || ''), img: img(cells[0] || ''), page
      });
    }
  }
  return out;
}

// Änderungsstand aller Listen (lastrevid) – billig, damit wir nur bei Änderungen neu einlesen
async function wpRevs(pages) {
  const revs = {};
  for (let i = 0; i < pages.length; i += 50) {
    const r = await wpApi('action=query&prop=info&titles=' + encodeURIComponent(pages.slice(i, i + 50).join('|')));
    for (const pg of r.query.pages) if (pg.lastrevid) revs[pg.title] = pg.lastrevid;
  }
  return revs;
}
async function loadWikipedia(pages) {
  const items = [];
  for (let i = 0; i < pages.length; i += 50) {
    const r = await wpApi('action=query&prop=revisions&rvprop=content&rvslots=main&titles=' + encodeURIComponent(pages.slice(i, i + 50).join('|')));
    for (const pg of r.query.pages) if (pg.revisions) items.push(...parseWikitext(pg.revisions[0].slots.main.content, pg.title));
    await sleep(500);
  }
  // Doppelte (z. B. Landesliste + Kreisliste) entfernen
  const seen = new Set();
  return items.filter((x) => { const k = x.lat.toFixed(4) + ',' + x.lon.toFixed(4); if (seen.has(k)) return false; seen.add(k); return true; });
}

/* ---------------- OpenStreetMap ---------------- */
async function loadOsm() {
  for (let round = 0; round < 3; round++) for (const url of OVERPASS) {
    try {
      const r = await fetch(url, { method: 'POST', headers: { 'User-Agent': UA, 'Content-Type': 'application/x-www-form-urlencoded' }, body: 'data=' + encodeURIComponent(Q_DE), signal: AbortSignal.timeout(260000) });
      const tx = await r.text();
      if (!r.ok || !tx.trimStart().startsWith('{')) throw new Error(url + ' ' + r.status);
      const els = JSON.parse(tx).elements || [];
      return els.map((e) => {
        const lat = e.lat ?? e.center?.lat, lon = e.lon ?? e.center?.lon, g = e.tags || {};
        if (lat == null) return null;
        const addr = [[g['addr:street'], g['addr:housenumber']].filter(Boolean).join(' '), [g['addr:postcode'], g['addr:city']].filter(Boolean).join(' ')].filter(Boolean).join(', ');
        return { osm: e.type + '/' + e.id, lat: Math.round(lat * 1e5) / 1e5, lon: Math.round(lon * 1e5) / 1e5, name: g.name || '', addr, hours: g.opening_hours || '', operator: g.operator || '', note: g.description || g.note || '', wheelchair: g.wheelchair || '', books: g.books || '', website: g.website || g['contact:website'] || '' };
      }).filter(Boolean);
    } catch (e) { log('  Overpass:', e.message); await sleep(10000 * (round + 1)); }
  }
  throw new Error('Overpass nicht erreichbar');
}

// Städte und Orte (für die Stadtseiten): einmal pro Woche
// Städte (für die Stadtseiten) aus OpenStreetMap; scheitert Overpass, bleiben die Städte der letzten Liste.
// Dörfer und Ortsteile (für Schränke ohne Namen) aus GeoNames (CC BY 4.0) – eine feste Datei statt einer
// riesigen Overpass-Abfrage, die die öffentlichen Server nicht schaffen.
const Q_CITIES = '[out:json][timeout:240];area["ISO3166-1"="DE"][admin_level=2]->.a;node["place"~"^(city|town)$"]["name"](area.a);out qt;';
const GEONAMES = 'https://download.geonames.org/export/dump/DE.zip';
const round4 = (x) => Math.round(x * 1e4) / 1e4;
export function parseGeonames(txt) {
  const out = [];
  for (const line of txt.split('\n')) {
    const c = line.split('\t');
    if (c[6] !== 'P' || /^PPL(H|Q|W|CH)$/.test(c[7]) || !c[1]) continue;   // keine historischen/verlassenen Orte
    out.push([c[1], round4(+c[4]), round4(+c[5]), c[7] === 'PPLX' ? 's' : 'v']);
  }
  return out;
}
async function loadCities(prev) {
  const deadline = Date.now() + 8 * 60e3;
  for (let round = 0; round < 2; round++) for (const url of OVERPASS) {
    if (Date.now() > deadline) break;
    try {
      const r = await fetch(url, { method: 'POST', headers: { 'User-Agent': UA, 'Content-Type': 'application/x-www-form-urlencoded' }, body: 'data=' + encodeURIComponent(Q_CITIES), signal: AbortSignal.timeout(Math.max(30000, Math.min(260000, deadline - Date.now()))) });
      const tx = await r.text();
      if (!r.ok || !tx.trimStart().startsWith('{')) throw new Error(url + ' ' + r.status);
      const els = JSON.parse(tx).elements.filter((e) => e.lat && e.tags?.name);
      if (els.length < 1000) throw new Error(url + ' nur ' + els.length);
      return els.map((e) => [e.tags.name, round4(e.lat), round4(e.lon), e.tags.place === 'city' ? 1 : 0]);
    } catch (e) { log('  Städte:', e.message); await sleep(10000); }
  }
  const old = (prev?.items || []).filter((p) => p[3] === 1 || p[3] === 0);
  if (old.length < 1000) throw new Error('Städte nicht abrufbar');
  log('   Städte: Overpass nicht erreichbar – behalte die letzten ' + old.length);
  return old;
}
async function loadVillages(prev) {
  try {
    const r = await fetch(GEONAMES, { headers: { 'User-Agent': UA }, signal: AbortSignal.timeout(120000) });
    if (!r.ok) throw new Error('HTTP ' + r.status);
    const { execFileSync } = await import('node:child_process'), os = await import('node:os'), path = await import('node:path');
    const zip = path.join(os.tmpdir(), 'geonames-DE.zip');
    await fs.writeFile(zip, Buffer.from(await r.arrayBuffer()));
    const list = parseGeonames(execFileSync('unzip', ['-p', zip, 'DE.txt'], { maxBuffer: 256 * 1024 * 1024 }).toString('utf8'));
    if (list.length < 10000) throw new Error('nur ' + list.length + ' Orte');
    return list;
  } catch (e) {
    const old = (prev?.items || []).filter((p) => p[3] === 'v' || p[3] === 's');
    log('  Dörfer/Ortsteile (GeoNames):', e.message, old.length ? '– behalte die letzten ' + old.length : '');
    return old;
  }
}
async function loadPlaces(prev) {
  const cities = await loadCities(prev), villages = await loadVillages(prev);
  log(`   ${cities.length} Städte, ${villages.length} Dörfer und Ortsteile`);
  return [...cities, ...villages].sort((a, b) => a[0].localeCompare(b[0]) || a[1] - b[1]);
}

/* ---------------- Offene Daten der Städte und Länder (GovData) ---------------- */
// Findet Datensätze über die GovData-Suche, nimmt nur offene Lizenzen und keine Kopien von OpenStreetMap.
const OD_QUERIES = ['Bücherschrank', 'Bücherschränke', 'Bücherregal', 'Bücherregale', 'Bücherbox', 'Bücherzelle', 'Give-Box'];
const OD_TITLE = /b[üu]cherschr|b[üu]cherregal|b[üu]cherbox|b[üu]cherzelle|give-?box|b[üu]chertausch/i;
const OD_OPEN = /cc-zero|cc-by|dl-by-de|dl-zero-de|odbl|dl-de\/by|dl-de\/zero/i;
const LIC_NAME = (u) => /cc-zero/.test(u) ? 'CC0' : /cc-by/.test(u) ? 'CC BY' : /odbl/.test(u) ? 'ODbL' : /zero/.test(u) ? 'dl-de/zero-2.0' : 'dl-de/by-2.0';
const stripHtml = (s) => String(s ?? '').replace(/<br\s*\/?>/gi, ' · ').replace(/<[^>]+>/g, '').replace(/&nbsp;/g, ' ').replace(/&uuml;/g, 'ü').replace(/&ouml;/g, 'ö').replace(/&auml;/g, 'ä').replace(/&Uuml;/g, 'Ü').replace(/&Ouml;/g, 'Ö').replace(/&Auml;/g, 'Ä').replace(/&szlig;/g, 'ß').replace(/&amp;/g, '&').replace(/\s+/g, ' ').replace(/^[\s·]+|[\s·]+$/g, '').trim();
function pick(p, re) { for (const [k, v] of Object.entries(p)) if (re.test(k) && v != null && String(v).trim()) return stripHtml(v); return ''; }

function odFeature(f, ds) {
  const g = f.geometry; if (!g) return null;
  let [lon, lat] = g.type === 'Point' ? g.coordinates : g.type === 'MultiPoint' ? g.coordinates[0] : [];
  if (!(lat > 47 && lat < 55.2 && lon > 5.5 && lon < 15.5)) return null;          // nur WGS84 in Deutschland
  const p = f.properties || {};
  const text = Object.values(p).map(stripHtml).join(' ');
  if (/give-?box/i.test(ds.title) && !/b[üu]cher|book/i.test(text)) return null;   // Give-Boxen ohne Bücher weglassen
  const street = pick(p, /^(str_hsnr|strasse|straße|adresse|anschrift|address)/i), ort = pick(p, /^(plz_ort|ort|stadt|gemeinde|city)$/i);
  return {
    lat: Math.round(lat * 1e5) / 1e5, lon: Math.round(lon * 1e5) / 1e5,
    name: pick(p, /^(bezeichnung|bez|name|titel|title)$/i),
    addr: [street, ort && !street.includes(ort) ? ort : ''].filter(Boolean).join(', ').replace(/\s*\(ungefähr\)/, ''),
    hours: pick(p, /öffnung|oeffnung|opening/i), operator: pick(p, /betreiber|träger|operator/i),
    note: pick(p, /bemerk|beschr|hinweis|description/i).replace(/Typ:\s*Offener Bücherschrank\s*·?\s*/i, '').replace(/Öffnungszeiten:\s*[^·]*·?\s*/i, '').trim(),
    website: pick(p, /internet|url|web|link/i), ds: ds.name
  };
}
async function getJson(url) {
  const r = await fetch(url, { headers: { 'User-Agent': UA, Accept: 'application/geo+json, application/json' }, signal: AbortSignal.timeout(60000) });
  if (!r.ok) throw new Error('HTTP ' + r.status);
  return r.json();
}
async function loadOpenData() {
  const found = new Map();
  for (const q of OD_QUERIES) {
    const j = await getJson('https://www.govdata.de/ckan/api/3/action/package_search?rows=100&q=' + encodeURIComponent(q));
    for (const d of j.result.results) if (OD_TITLE.test(d.title) && !/osm/i.test(d.title + ' ' + d.resources.map((r) => r.url).join(' '))) found.set(d.id, d);
    await sleep(300);
  }
  const datasets = [], items = [];
  for (const d of found.values()) {
    const lic = [d.license_id, ...d.resources.map((r) => r.license)].filter(Boolean).join(' ');
    if (!OD_OPEN.test(lic)) { log(`  – ${d.title}: keine offene Lizenz, übersprungen`); continue; }
    // Lesbare Quelle wählen: GeoJSON-Datei oder OGC-API-Features-Sammlung
    const urls = d.resources.map((r) => ({ fmt: String(r.format || '').split('/').pop().toUpperCase(), url: r.url }));
    const cand = [...urls.filter((u) => u.fmt === 'GEOJSON' || /\.geojson(\?|$)/i.test(u.url)).map((u) => u.url),
      ...urls.filter((u) => /\/collections\/[^/?]+\/?$/.test(u.url)).map((u) => u.url.replace(/\/?$/, '/items?f=json&limit=1000'))];
    if (!cand.length) { log(`  – ${d.title}: kein GeoJSON/OGC-API, übersprungen (${urls.map((u) => u.fmt).join(',')})`); continue; }
    const ds = { name: d.name, title: d.title, org: d.organization?.title || '', license: LIC_NAME(lic), url: 'https://www.govdata.de/suche/daten/' + d.name };
    try {
      const j = await getJson(cand[0]);
      const pts = (j.features || []).map((f) => odFeature(f, ds)).filter(Boolean);
      log(`  ✔ ${d.title} (${ds.org}): ${pts.length} Schränke`);
      if (pts.length) { datasets.push({ ...ds, count: pts.length }); items.push(...pts); }
    } catch (e) { log(`  ⚠️ ${d.title}: ${e.message}`); }
  }
  return { datasets, items };
}

/* ---------------- Zusammenführen: siehe scripts/merge.mjs ---------------- */
// Nächster Schrank im Umkreis (für „neu“ und „entfernt“)
function grid(list) {
  const around = index(list);
  return (p, m = MATCH_M) => { const r = around(p, m); return r.length ? r[0][1] : null; };
}

/* ---------------- Ablauf ---------------- */
// Läuft alle 3 Stunden. Wikipedia: jedes Mal prüfen, ob sich eine Liste geändert hat (günstig).
// OpenStreetMap höchstens alle 6 Stunden (schont die öffentlichen Server), offene Daten einmal am Tag.
const HOURS = (iso) => iso ? (Date.now() - Date.parse(iso)) / 3600e3 : Infinity;
const NOW = new Date().toISOString();
const FORCE = process.env.FORCE === '1';
const prevWp = await readJson(F.wp, null), prevOsm = await readJson(F.osm, null), prevOd = await readJson(F.od, null), prevOut = await readJson(F.out, null);

let wp = prevWp, osm = prevOsm, od = prevOd, wpState = 'alter Stand', osmState = 'alter Stand', odState = 'alter Stand';
try {
  log('📖 Wikipedia …');
  const pageList = await wpPages();
  const revs = await wpRevs(pageList);
  const changed = !prevWp?.revs || FORCE || Object.keys(revs).length !== Object.keys(prevWp.revs).length || Object.entries(revs).some(([t, r]) => prevWp.revs[t] !== r);
  if (!changed) { wpState = 'unverändert'; log('   keine Liste geändert'); }
  else {
    const list = await loadWikipedia(pageList);
    if (prevWp && list.length < prevWp.items.length * 0.8) throw new Error(`nur ${list.length} statt ${prevWp.items.length} Einträge – vermutlich kaputte Seite, behalte alten Stand`);
    wp = { updated: TODAY, fetchedAt: NOW, pages: pageList.length, revs, items: list.sort((a, b) => a.page.localeCompare(b.page) || a.lat - b.lat) };
    wpState = '✅ aktualisiert'; log(`   ${wp.items.length} Schränke aus ${pageList.length} Listen`);
  }
} catch (e) { log('⚠️  Wikipedia:', e.message); }
if (!FORCE && HOURS(prevOsm?.fetchedAt) < 5.5) { osmState = 'unverändert (vor < 6 h geprüft)'; }
else try {
  log('🗺️  OpenStreetMap …'); const list = await loadOsm();
  if (prevOsm && list.length < prevOsm.items.length * 0.8) throw new Error(`nur ${list.length} statt ${prevOsm.items.length} – behalte alten Stand`);
  osm = { updated: TODAY, fetchedAt: NOW, items: list.sort((a, b) => a.osm.localeCompare(b.osm)) }; osmState = '✅ aktualisiert';
  log(`   ${osm.items.length} Schränke`);
} catch (e) { log('⚠️  OSM:', e.message); }
if (!FORCE && HOURS(prevOd?.fetchedAt) < 20) { odState = 'unverändert (heute schon geprüft)'; }
else try {
  log('🏛️  Offene Daten (GovData) …'); const r = await loadOpenData();
  od = { updated: TODAY, fetchedAt: NOW, datasets: r.datasets, items: r.items.sort((a, b) => a.ds.localeCompare(b.ds) || a.lat - b.lat) }; odState = '✅ aktualisiert';
} catch (e) { log('⚠️  Offene Daten:', e.message); }

const prevPlaces = await readJson(F.places, null);
if (FORCE || HOURS(prevPlaces?.fetchedAt) > 24 * 7) try {
  log('🏙️  Städte und Orte …'); const list = await loadPlaces(prevPlaces);
  if (list.length > 1000) await writeJson(F.places, { fetchedAt: NOW, items: list }, false);   // höchstens ein Commit pro Woche
  log(`   ${list.length} Städte und Orte`);
} catch (e) { log('⚠️  Orte:', e.message); }

if (!wp && !osm) { log('❌ Keine Daten – Abbruch'); process.exit(1); }
wp ||= { updated: null, items: [] }; osm ||= { updated: null, items: [] }; od ||= { updated: null, datasets: [], items: [] };

const pages = [...new Set(wp.items.map((x) => x.page))].sort();
const dsNames = od.datasets.map((d) => d.name);
const places = (await readJson(F.places, null))?.items || [];
const items = merge(osm.items, wp.items, od.items, pages, dsNames, places);

// Seit wann bekannt? Neu = nicht im alten Stand und auch nichts in der Nähe
const firstRun = !prevOut;
const prevF = new Map((prevOut?.items || []).map((x) => [x[0], x[3]?.f || '']));
const prevNear = grid((prevOut?.items || []).map((x) => ({ k: x[0], lat: x[1], lon: x[2], f: x[3]?.f || '' })));
// Kommt ein Datensatz erstmals dazu, sind seine Schränke nicht „neu aufgestellt“, nur neu für uns – nicht als neu markieren
const knownDs = new Set((prevOut?.datasets || []).map((d) => d.name));
const fromNewSource = (it) => it.t.od != null && !it.t.osm && it.t.wp == null && !knownDs.has(dsNames[it.t.od]);
const added = [];
for (const it of items) {
  if (prevF.has(it.k)) { if (prevF.get(it.k)) it.t.f = prevF.get(it.k); continue; }
  const p = prevNear(it);
  if (p) { if (p.f) it.t.f = p.f; continue; }
  if (!firstRun && !fromNewSource(it)) { it.t.f = TODAY; added.push(it); }
}
const nowNear = grid(items), nowKeys = new Set(items.map((i) => i.k));
const removed = (prevOut?.items || []).filter((x) => !nowKeys.has(x[0]) && !nowNear({ lat: x[1], lon: x[2] }, 300));   // zusammengelegte Doppelte zählen nicht als entfernt

// Rohdaten nur schreiben, wenn sich Inhalte geändert haben (Zeitstempel allein lösen keinen Commit aus)
const sameRaw = (a, b) => JSON.stringify({ ...a, fetchedAt: 0, updated: 0 }) === JSON.stringify({ ...b, fetchedAt: 0, updated: 0 });
const keepTime = (now, prev) => prev && sameRaw(now, prev) ? prev : now;
await writeJson(F.wp, keepTime(wp, prevWp), true);
await writeJson(F.osm, keepTime(osm, prevOsm), true);
await writeJson(F.od, keepTime(od, prevOd), true);
const out = {
  updated: TODAY,
  sources: { osm: { updated: osm.updated, count: osm.items.length }, wikipedia: { updated: wp.updated, count: wp.items.length }, offeneDaten: { updated: od.updated, count: od.items.length } },
  pages,
  datasets: od.datasets.map(({ name, title, org, license, url }) => ({ name, title, org, license, url })),
  items: items.sort((a, b) => a.k.localeCompare(b.k)).map((i) => [i.k, i.lat, i.lon, i.t])
};
// Nur schreiben, wenn sich inhaltlich etwas geändert hat (sonst kein Commit)
const same = prevOut && JSON.stringify({ ...prevOut, updated: 0, sources: 0 }) === JSON.stringify({ ...out, updated: 0, sources: 0 });
if (!same) await writeJson(F.out, out);

if (added.length || removed.length) {
  const chg = await readJson(F.chg, []);
  chg.unshift({ date: TODAY, added: added.map((i) => ({ k: i.k, n: i.t.n || i.t.ty || 'Bücherschrank', pl: i.t.pl || i.t.a || '', lat: i.lat, lon: i.lon })), removed: removed.length });
  await writeJson(F.chg, chg.slice(0, 90), true);
}

const summary = [
  `## 📚 Datenabgleich ${NOW.slice(0, 16).replace('T', ' ')} UTC`, '',
  `| Quelle | Stand | Schränke |`, `|---|---|---:|`,
  `| Wikipedia | ${wpState} | ${wp.items.length} |`,
  `| OpenStreetMap | ${osmState} | ${osm.items.length} |`,
  `| Offene Daten (${od.datasets.length} Datensätze) | ${odState} | ${od.items.length} |`,
  `| **Zusammen (ohne Doppelte)** | | **${items.length}** |`, '',
  firstRun ? 'Erster Lauf: Ausgangsstand gespeichert.' : `✨ Neu: **${added.length}** · entfernt: **${removed.length}**`,
  ...added.slice(0, 50).map((i) => `- ${i.t.n || i.t.ty || 'Bücherschrank'}${i.t.pl ? ' – ' + i.t.pl : ''} ([Karte](https://www.openstreetmap.org/?mlat=${i.lat}&mlon=${i.lon}#map=18/${i.lat}/${i.lon}))`),
  ...od.datasets.map((d) => `- 🏛️ ${d.title} (${d.org}, ${d.license}): ${d.count}`)
].join('\n');
log('\n' + summary);
if (process.env.GITHUB_STEP_SUMMARY) await fs.appendFile(process.env.GITHUB_STEP_SUMMARY, summary + '\n');
if (process.env.GITHUB_OUTPUT) await fs.appendFile(process.env.GITHUB_OUTPUT, `added=${added.length}\nchanged=${same ? 0 : 1}\n`);
