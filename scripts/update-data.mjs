// 📚 Täglicher Datenabgleich: Wikipedia-Listen + OpenStreetMap → public/data/bookcases.json
// Läuft per GitHub Action (Node 22, ohne Abhängigkeiten). Lokal: node scripts/update-data.mjs
import fs from 'node:fs/promises';

const UA = 'Lesefund/1.0 (https://lesefund.kowalski.dev; taeglicher Abgleich, 1x pro Tag)';
const WP_START = 'Liste öffentlicher Bücherschränke in Deutschland';
const WP_SKIP = /Schweiz|Österreich|Frankreich|Burgenland|Salzburg|Kärnten|Niederösterreich|Oberösterreich|Tirol|Vorarlberg|Wien|Steiermark|^Liste öffentlicher Bücherschränke$/;
const OVERPASS = [
  'https://overpass-api.de/api/interpreter',
  'https://maps.mail.ru/osm/tools/overpass/api/interpreter',
  'https://overpass.private.coffee/api/interpreter'
];
const Q_DE = '[out:json][timeout:240];area["ISO3166-1"="DE"][admin_level=2]->.a;nwr["amenity"="public_bookcase"](area.a);out center tags qt;';
const MATCH_M = 60;          // so nah = derselbe Schrank
const TODAY = new Date().toISOString().slice(0, 10);
const F = { wp: 'data/wikipedia.json', osm: 'data/osm.json', out: 'public/data/bookcases.json', chg: 'public/data/changes.json' };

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
    .replace(/<ref[^>]*\/>/g, '').replace(/<ref[\s\S]*?<\/ref>/g, '').replace(/<!--[\s\S]*?-->/g, '')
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

async function loadWikipedia() {
  const pages = await wpPages();
  const items = [];
  for (let i = 0; i < pages.length; i += 50) {
    const r = await wpApi('action=query&prop=revisions&rvprop=content&rvslots=main&titles=' + encodeURIComponent(pages.slice(i, i + 50).join('|')));
    for (const pg of r.query.pages) if (pg.revisions) items.push(...parseWikitext(pg.revisions[0].slots.main.content, pg.title));
    await sleep(500);
  }
  // Doppelte (z. B. Landesliste + Kreisliste) entfernen
  const seen = new Set();
  return { pages: pages.length, items: items.filter((x) => { const k = x.lat.toFixed(4) + ',' + x.lon.toFixed(4); if (seen.has(k)) return false; seen.add(k); return true; }) };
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

/* ---------------- Zusammenführen ---------------- */
function dist(a, b) {
  const R = 6371e3, r = Math.PI / 180, dLat = (b.lat - a.lat) * r, dLon = (b.lon - a.lon) * r;
  const x = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * r) * Math.cos(b.lat * r) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(x));
}
function grid(list) {
  const g = new Map(), key = (la, lo) => Math.floor(la * 1000) + ':' + Math.floor(lo * 1000);
  for (const it of list) { const k = key(it.lat, it.lon); if (!g.has(k)) g.set(k, []); g.get(k).push(it); }
  return (p, m = MATCH_M) => {
    let best = null, bd = m;
    const la = Math.floor(p.lat * 1000), lo = Math.floor(p.lon * 1000);
    for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) for (const it of g.get((la + i) + ':' + (lo + j)) || []) { const d = dist(p, it); if (d < bd) { bd = d; best = it; } }
    return best;
  };
}

function merge(osm, wp, pages) {
  const near = grid(osm), used = new Set(), out = [];
  const byOsm = new Map(osm.map((o) => [o.osm, { k: o.osm, lat: o.lat, lon: o.lon, o }]));
  for (const w of wp) {
    const o = near(w);
    if (o && !used.has(o.osm)) { used.add(o.osm); byOsm.get(o.osm).w = w; }
    else out.push({ k: 'w:' + w.lat.toFixed(4) + ',' + w.lon.toFixed(4), lat: w.lat, lon: w.lon, w });
  }
  out.push(...byOsm.values());
  return out.map(({ k, lat, lon, o = {}, w = {} }) => {
    const t = {};
    const set = (key, v) => { if (v) t[key] = v; };
    set('n', o.name || w.name); set('a', o.addr || w.addr); set('pl', w.place); set('ty', w.type); set('s', w.since);
    set('o', o.hours); set('b', o.operator); set('d', o.note || w.note); set('wc', o.wheelchair); set('bk', o.books); set('web', o.website);
    set('img', w.img); if (w.page) t.wp = pages.indexOf(w.page); if (o.osm) t.osm = o.osm;
    return { k, lat, lon, t };
  });
}

/* ---------------- Ablauf ---------------- */
const prevWp = await readJson(F.wp, null), prevOsm = await readJson(F.osm, null), prevOut = await readJson(F.out, null);

let wp = prevWp, osm = prevOsm, wpOk = false, osmOk = false;
try {
  log('📖 Wikipedia …'); const r = await loadWikipedia();
  if (prevWp && r.items.length < prevWp.items.length * 0.8) throw new Error(`nur ${r.items.length} statt ${prevWp.items.length} Einträge – vermutlich kaputte Seite, behalte alten Stand`);
  wp = { updated: TODAY, pages: r.pages, items: r.items.sort((a, b) => a.page.localeCompare(b.page) || a.lat - b.lat) }; wpOk = true;
  log(`   ${wp.items.length} Schränke aus ${r.pages} Listen`);
} catch (e) { log('⚠️  Wikipedia:', e.message); }
try {
  log('🗺️  OpenStreetMap …'); const items = await loadOsm();
  if (prevOsm && items.length < prevOsm.items.length * 0.8) throw new Error(`nur ${items.length} statt ${prevOsm.items.length} – behalte alten Stand`);
  osm = { updated: TODAY, items: items.sort((a, b) => a.osm.localeCompare(b.osm)) }; osmOk = true;
  log(`   ${osm.items.length} Schränke`);
} catch (e) { log('⚠️  OSM:', e.message); }

if (!wp && !osm) { log('❌ Keine Daten – Abbruch'); process.exit(1); }
wp ||= { updated: null, items: [] }; osm ||= { updated: null, items: [] };

const pages = [...new Set(wp.items.map((x) => x.page))].sort();
const items = merge(osm.items, wp.items, pages);

// Seit wann bekannt? Neu = nicht im alten Stand und auch nichts in der Nähe
const firstRun = !prevOut;
const prevF = new Map((prevOut?.items || []).map((x) => [x[0], x[3]?.f || '']));
const prevNear = grid((prevOut?.items || []).map((x) => ({ k: x[0], lat: x[1], lon: x[2], f: x[3]?.f || '' })));
const added = [];
for (const it of items) {
  if (prevF.has(it.k)) { if (prevF.get(it.k)) it.t.f = prevF.get(it.k); continue; }
  const p = prevNear(it);
  if (p) { if (p.f) it.t.f = p.f; continue; }
  if (!firstRun) { it.t.f = TODAY; added.push(it); }
}
const nowNear = grid(items), nowKeys = new Set(items.map((i) => i.k));
const removed = (prevOut?.items || []).filter((x) => !nowKeys.has(x[0]) && !nowNear({ lat: x[1], lon: x[2] }));

await writeJson(F.wp, wp, true);
await writeJson(F.osm, osm, true);
const out = {
  updated: TODAY,
  sources: { osm: { updated: osm.updated, count: osm.items.length }, wikipedia: { updated: wp.updated, count: wp.items.length } },
  pages,
  items: items.sort((a, b) => a.k.localeCompare(b.k)).map((i) => [i.k, i.lat, i.lon, i.t])
};
// Nur schreiben, wenn sich inhaltlich etwas geändert hat (sonst kein Commit)
const same = prevOut && JSON.stringify({ ...prevOut, updated: 0 }) === JSON.stringify({ ...out, updated: 0 });
if (!same) await writeJson(F.out, out);

if (added.length || removed.length) {
  const chg = await readJson(F.chg, []);
  chg.unshift({ date: TODAY, added: added.map((i) => ({ k: i.k, n: i.t.n || i.t.ty || 'Bücherschrank', pl: i.t.pl || i.t.a || '', lat: i.lat, lon: i.lon })), removed: removed.length });
  await writeJson(F.chg, chg.slice(0, 90), true);
}

const summary = [
  `## 📚 Datenabgleich ${TODAY}`, '',
  `| Quelle | Stand | Schränke |`, `|---|---|---:|`,
  `| Wikipedia | ${wpOk ? '✅ aktualisiert' : '⚠️ alter Stand'} | ${wp.items.length} |`,
  `| OpenStreetMap | ${osmOk ? '✅ aktualisiert' : '⚠️ alter Stand'} | ${osm.items.length} |`,
  `| **Zusammen (ohne Doppelte)** | | **${items.length}** |`, '',
  firstRun ? 'Erster Lauf: Ausgangsstand gespeichert.' : `✨ Neu: **${added.length}** · entfernt: **${removed.length}**`,
  ...added.slice(0, 50).map((i) => `- ${i.t.n || i.t.ty || 'Bücherschrank'}${i.t.pl ? ' – ' + i.t.pl : ''} ([Karte](https://www.openstreetmap.org/?mlat=${i.lat}&mlon=${i.lon}#map=18/${i.lat}/${i.lon}))`)
].join('\n');
log('\n' + summary);
if (process.env.GITHUB_STEP_SUMMARY) await fs.appendFile(process.env.GITHUB_STEP_SUMMARY, summary + '\n');
if (process.env.GITHUB_OUTPUT) await fs.appendFile(process.env.GITHUB_OUTPUT, `added=${added.length}\nchanged=${same ? 0 : 1}\n`);
