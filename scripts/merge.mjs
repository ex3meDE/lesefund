// Führt OpenStreetMap, Wikipedia-Listen und offene Daten zu einer Liste zusammen – ohne Doppelte.
//
// 1. OSM-Dubletten: Ein Schrank ohne Namen und Adresse, der höchstens 25 m neben einem anderen
//    OSM-Schrank steht, ist fast immer derselbe (doppelt eingetragen) → wird in den anderen übernommen.
// 2. Wikipedia ↔ OSM: Paare nach Abstand sortiert, nächstes Paar zuerst.
//    Bis 60 m immer derselbe Schrank. Bis 300 m nur, wenn die Namen nicht widersprechen
//    (OSM ohne Namen oder ähnlicher Name) – Koordinaten in den Wikipedia-Listen sind oft grob.
// 3. Offene Daten ergänzen den nächsten Schrank bis 60 m, sonst kommen sie neu dazu.
// 4. Schränke ohne Namen bekommen den Ort (Dorf, Ortsteil, Stadt) aus data/orte.json als Ortsangabe.

export const MATCH_M = 60, LOOSE_M = 300, DUP_M = 25;

export function dist(a, b) {
  const R = 6371e3, r = Math.PI / 180, dLat = (b.lat - a.lat) * r, dLon = (b.lon - a.lon) * r;
  const x = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * r) * Math.cos(b.lat * r) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(x));
}
// Raster für schnelle Umkreissuche; Zelle 0,005° ≈ 550 m (Nord-Süd) bzw. ≈ 330 m (Ost-West)
export function index(list, cell = 0.005) {
  const g = new Map(), key = (la, lo) => Math.floor(la / cell) + ':' + Math.floor(lo / cell);
  for (const it of list) { const k = key(it.lat, it.lon); if (!g.has(k)) g.set(k, []); g.get(k).push(it); }
  return (p, m) => {
    const res = [], la = Math.floor(p.lat / cell), lo = Math.floor(p.lon / cell);
    for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) for (const it of g.get((la + i) + ':' + (lo + j)) || []) {
      if (it === p) continue;
      const d = dist(p, it); if (d <= m) res.push([d, it]);
    }
    return res.sort((a, b) => a[0] - b[0]);
  };
}

// Namen vergleichen: gemeinsame markante Wörter (ohne „Bücherschrank“ & Co.; Umlaute schon entfernt)
const STOP = /^(b(u|ue)?cher\w*|offen\w*|oeffentlich\w*|der|die|das|des|dem|den|am|an|im|in|auf|bei|vor|und|zum|zur|von|st|tausch\w*|regal|schrank|box|zelle|telefonzelle|lesezelle|minibibliothek|bibliothek|give)$/;
const words = (s) => (s || '').toLowerCase().replace(/ß/g, 'ss').normalize('NFD').replace(/[\u0300-\u036f]/g, '').split(/[^a-z0-9]+/).filter((w) => w.length >= 3 && !STOP.test(w));
const same = (a, b) => a === b || (a.length >= 5 && b.length >= 5 && (a.startsWith(b.slice(0, 5)) && b.startsWith(a.slice(0, 5))));
// Passt ein OSM-Name zu einem Wikipedia-Eintrag? Allgemeine Namen („Öffentlicher Bücherschrank“) passen immer.
// Stimmt nur der Ortsname überein („Bücherschrank Prüm“), reicht das nur bis 150 m – im selben Ort gibt es oft mehrere.
export function compatible(osmName, w, d) {
  const A = words(osmName);
  if (!A.length) return true;
  const place = new Set(words(w.place));
  const shared = words(w.name).filter((x) => A.some((y) => same(x, y)));
  if (!shared.length) return false;
  return shared.some((x) => ![...place].some((p) => same(p, x))) || d <= 150;
}
const bare = (o) => !o.name && !o.addr;

export function merge(osm, wp, od, pages, dsNames, places = []) {
  osm = osm.map((o) => ({ ...o }));   // Rohdaten nicht verändern
  // 1. OSM-Dubletten zusammenlegen
  const aroundOsm = index(osm), gone = new Set();
  for (const o of osm) {
    if (!bare(o) || gone.has(o)) continue;
    const hit = aroundOsm(o, DUP_M).find(([, q]) => !gone.has(q));
    if (!hit) continue;
    const q = hit[1];
    for (const f of ['hours', 'operator', 'note', 'wheelchair', 'books', 'website']) if (!q[f] && o[f]) q[f] = o[f];
    gone.add(o);
  }
  const osmLeft = osm.filter((o) => !gone.has(o));

  // 2. Wikipedia ↔ OSM
  const aroundO = index(osmLeft), pairs = [];
  wp.forEach((w, wi) => {
    for (const [d, o] of aroundO(w, LOOSE_M)) if (d <= MATCH_M || compatible(o.name, w, d)) pairs.push([d, wi, o]);
  });
  pairs.sort((a, b) => a[0] - b[0]);
  const wpTo = new Map(), osmTaken = new Set();
  for (const [, wi, o] of pairs) { if (wpTo.has(wi) || osmTaken.has(o)) continue; wpTo.set(wi, o); osmTaken.add(o); }
  const byOsm = new Map(osmLeft.map((o) => [o, { k: o.osm, lat: o.lat, lon: o.lon, o }]));
  const out = [];
  wp.forEach((w, wi) => {
    const o = wpTo.get(wi);
    if (o) byOsm.get(o).w = w;
    else out.push({ k: 'w:' + w.lat.toFixed(4) + ',' + w.lon.toFixed(4), lat: w.lat, lon: w.lon, w });
  });
  out.push(...byOsm.values());

  // 3. Offene Daten
  const aroundAll = index(out), usedOd = new Set();
  for (const d of od) {
    const m = aroundAll(d, MATCH_M).find(([, x]) => !usedOd.has(x));
    if (m) { usedOd.add(m[1]); m[1].d = d; }
    else out.push({ k: 'o:' + d.lat.toFixed(4) + ',' + d.lon.toFixed(4), lat: d.lat, lon: d.lon, d });
  }

  // 4. Ortsangabe für Schränke ohne Ort
  const placeOf = placeFinder(places);
  return out.map(({ k, lat, lon, o = {}, w = {}, d = {} }) => {
    const t = {};
    const set = (key, v) => { if (v) t[key] = v; };
    set('n', o.name || w.name || d.name); set('a', o.addr || w.addr || d.addr); set('pl', w.place || placeOf({ lat, lon })); set('ty', w.type); set('s', w.since);
    set('o', o.hours || d.hours); set('b', o.operator || d.operator); set('d', o.note || w.note || d.note); set('wc', o.wheelchair); set('bk', o.books); set('web', o.website || d.website);
    set('img', w.img); if (w.page) t.wp = pages.indexOf(w.page); if (o.osm) t.osm = o.osm; if (d.ds) t.od = dsNames.indexOf(d.ds);
    return { k, lat, lon, t };
  });
}

// Orte: [name, lat, lon, art] – art: 1 = Großstadt, 0 = Stadt, 'v' = Dorf, 's' = Ortsteil
const RADIUS = { 1: 12000, 0: 5000, v: 2500, s: 1500 };
export function placeFinder(places) {
  if (!places.length) return () => '';
  const pts = places.map(([name, lat, lon, kind]) => ({ name, lat, lon, kind }));
  const around = index(pts, 0.12);   // ≈ 13 km
  return (p) => {
    const near = around(p, 12000).filter(([d, x]) => d <= (RADIUS[x.kind] ?? 2500));
    if (!near.length) return '';
    // Dörfer und Ortsteile zählen näher als Städte, damit der Ort möglichst genau ist
    const score = ([d, x]) => d * (x.kind === 1 ? 3 : x.kind === 0 ? 2 : 1);
    const best = near.sort((a, b) => score(a) - score(b))[0][1];
    if (best.kind === 's') { const town = near.find(([, x]) => x.kind === 1 || x.kind === 0); if (town && town[1].name !== best.name) return `${best.name}, ${town[1].name}`; }
    return best.name;
  };
}
