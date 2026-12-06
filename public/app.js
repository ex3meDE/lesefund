// Bücherschränke – Karte aller öffentlichen Bücherschränke
// Daten: /data/bookcases.json (täglich aus Wikipedia + OpenStreetMap, siehe scripts/update-data.mjs)
// Fallback ohne Datei: live aus OpenStreetMap (Overpass)
// Karte: MapLibre + OpenFreeMap (Lesefund-Farben), Ausweich: basemap.de (BKG)
(() => {
  const $ = (id) => document.getElementById(id);
  const statusEl = $('status'), countEl = $('count'), nearEl = $('near'), progress = $('progress');
  const NEW_DAYS = 30;

  const ENDPOINTS = [
    'https://maps.mail.ru/osm/tools/overpass/api/interpreter',
    'https://overpass-api.de/api/interpreter',
    'https://overpass.private.coffee/api/interpreter'
  ];
  const qBox = (b) => `[out:json][timeout:60];nwr["amenity"="public_bookcase"](${b});out center tags qt;`;
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

  /* ---------- Theme ---------- */
  const root = document.documentElement;
  const isDark = () => root.dataset.theme ? root.dataset.theme === 'dark' : matchMedia('(prefers-color-scheme: dark)').matches;
  $('theme').addEventListener('click', () => {
    const next = isDark() ? 'light' : 'dark';
    root.dataset.theme = next;
    try { localStorage.setItem('theme', next); } catch (e) {}
  });

  /* ---------- Symbole (eigene, Strich-Stil) ---------- */
  const BOOK = '<svg class="bk" viewBox="0 0 64 68" aria-hidden="true"><path class="bk-cover" d="M1 13V47.5C12 45.5 24 46.5 32 51.5 40 46.5 52 45.5 63 47.5V13"/><path class="bk-stack" d="M31 49C23 44 11 43 2.5 45M33 49C41 44 53 43 61.5 45"/><path class="bk-page" d="M31 46C23 41 12 40 4 42V11C12 9 23 10 31 15z"/><path class="bk-page" d="M33 46C41 41 52 40 60 42V11C52 9 41 10 33 15z"/><path class="bk-line" d="M9 19q9-1.5 17 1M9 26q9-1.5 17 1M9 33q8-1 14 1M38 20q9-2.5 17-1M38 27q9-2.5 17-1M41 34q7-2 14-1"/><path class="bk-rib" d="M30.5 40V55h3V40z"/><path class="bk-rib" d="M32 66c-4-3-7-5.5-7-8.5a3.5 3.5 0 0 1 7-1.2 3.5 3.5 0 0 1 7 1.2c0 3-3 5.5-7 8.5z"/></svg>';
  const ICONS = {
    clock: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3.2 2"/>',
    tag: '<path d="M3 12.5V4h8.5l9 9-8.5 8.5z"/><circle cx="7.6" cy="8" r="1.4"/>',
    access: '<circle cx="12" cy="4.2" r="1.8"/><path d="M10 8.5v5.5h5.5l2.5 6M10 11h5.5"/><path d="M8 11.8a5.2 5.2 0 1 0 7.6 6"/>',
    note: '<path d="M4 5h16v11H9l-5 4z"/>',
    cal: '<rect x="3.5" y="5" width="17" height="15.5" rx="2.5"/><path d="M3.5 10h17M8 3v4M16 3v4"/>',
    shelf: '<rect x="5" y="3" width="14" height="18" rx="1.5"/><path d="M5 9.5h14M5 15.5h14M9 6.5v0M9 12.5v0"/>',
    book: '<path d="M4 19.5V5.5A2.5 2.5 0 0 1 6.5 3H20v15H6.5A2.5 2.5 0 0 0 4 20.5 1.5 1.5 0 0 0 5.5 22H20"/>',
    route: '<path d="M3.5 11 20.5 3.5 13 20.5l-2-7.5z"/>',
    walk: '<circle cx="13.5" cy="4" r="1.9"/><path d="m9 21 2.6-6.4 3 2.6V22M11.6 14.6l-.8-5.1 4 1.6 2.7 2.4M10.8 9.5 7.5 12"/>',
    pin: '<path d="M12 21s-7-6.1-7-11.2a7 7 0 0 1 14 0C19 14.9 12 21 12 21z"/><circle cx="12" cy="9.8" r="2.4"/>',
    link: '<path d="M10 14a4.2 4.2 0 0 0 6 0l3-3a4.2 4.2 0 0 0-6-6l-1 1M14 10a4.2 4.2 0 0 0-6 0l-3 3a4.2 4.2 0 0 0 6 6l1-1"/>',
    heart: '<path d="M12 20.5c-5.5-4-9-7-9-11a4.7 4.7 0 0 1 9-2 4.7 4.7 0 0 1 9 2c0 4-3.5 7-9 11z"/>',
    share: '<path d="M12 3v12M7.5 7.5 12 3l4.5 4.5"/><path d="M5 12v6.5A2.5 2.5 0 0 0 7.5 21h9a2.5 2.5 0 0 0 2.5-2.5V12"/>',
    back: '<path d="M15 5l-7 7 7 7"/>',
    locate: '<circle cx="12" cy="12" r="7"/><path d="M12 2v3M12 19v3M2 12h3M19 12h3"/><circle cx="12" cy="12" r="2.2" fill="currentColor" stroke="none"/>',
    flag: '<path d="M5 21V4M5 4h11l-2 4 2 4H5"/>',
    check: '<path d="M4.5 12.5l5 5 10-11"/>',
    stamp: '<path d="M9 3.5h6l-1 6.5h-4zM5 13.5h14v3.5H5zM4 20.5h16"/><path d="M8 10h8l1 3.5H7z"/>',
    spark: '<path d="M12 3.5 13.9 9l5.6 2-5.6 2L12 18.5 10.1 13l-5.6-2 5.6-2z"/>'
  };
  const ic = (name) => { const s = document.createElement('span'); s.innerHTML = `<svg viewBox="0 0 24 24" aria-hidden="true">${ICONS[name]}</svg>`; return s.firstChild; };

  /* ---------- Helfer ---------- */
  const setStatus = (t, err) => { statusEl.textContent = t; statusEl.classList.toggle('err', !!err); };
  const setProgress = (p) => { progress.classList.toggle('done', p >= 1); progress.style.transform = `scaleX(${Math.min(1, p)})`; };
  const fmtKm = (m) => m < 1000 ? `${Math.round(m / 10) * 10} m` : `${(m / 1000).toFixed(m < 10000 ? 1 : 0).replace('.', ',')} km`;
  const nf = new Intl.NumberFormat('de-DE');
  const localDate = (d = new Date()) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  const fmtDate = (s) => { const [y, m, d] = s.split('-'); return `${+d}.${+m}.${y}`; };
  const newSince = (() => { const d = new Date(); d.setDate(d.getDate() - NEW_DAYS); return localDate(d); })();
  function el(tag, cls, text) { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; }
  function link(href, cls, text) { const a = el('a', cls, text); a.href = href; a.target = '_blank'; a.rel = 'noopener'; return a; }
  const safeUrl = (u) => /^https?:\/\//i.test(u) ? u : (/^www\./i.test(u) ? 'https://' + u : '');

  /* ---------- Kartenstil: OpenFreeMap „Positron“ in Lesefund-Farben; Ausweich: basemap.de ---------- */
  const OFM_STYLE = 'https://tiles.openfreemap.org/styles/positron';
  const BKG_STYLE = 'https://sgx.geodatenzentrum.de/gdz_basemapde_vektor/styles/bm_web_gry.json';
  const PALETTE = {
    light: { bg: '#F3EEE2', res: '#EDE6D5', park: '#DDE5C9', water: '#BBD3E0', waterLine: '#A3C0D3', waterText: '#5C84A0', building: '#E5DCCA', aero: '#E9E2D3', path: '#D9CFBB', minor: '#FFFDF8', major: '#FFF1C4', majorCase: '#E2CF9C', motorway: '#FADD8B', motorwayCase: '#D4B565', rail: '#C6BDA9', boundary: '#A79D88', text: '#55596A', textStrong: '#1B2236', halo: '#F3EEE2' },
    dark: { bg: '#141824', res: '#181D2A', park: '#162320', water: '#0E2132', waterLine: '#17354C', waterText: '#5E8DB0', building: '#1E2333', aero: '#1C2130', path: '#262C3D', minor: '#242B3C', major: '#30374A', majorCase: '#1A1F2D', motorway: '#4D4227', motorwayCase: '#2F2A19', rail: '#2C3244', boundary: '#3D445A', text: '#959BAD', textStrong: '#EEEAE0', halo: '#141824' }
  };
  function colorFor(l, P) {
    const id = l.id;
    if (l.type === 'background') return { 'background-color': P.bg };
    if (l.type === 'fill') {
      const c = /water/.test(id) ? P.water : /park|wood|glacier|ice/.test(id) ? P.park : /residential/.test(id) ? P.res : /building/.test(id) ? P.building : /aeroway|pier/.test(id) ? P.aero : null;
      return c && { 'fill-color': c };
    }
    if (l.type === 'line') {
      const c = /waterway/.test(id) ? P.waterLine : /motorway.*casing/.test(id) ? P.motorwayCase : /motorway/.test(id) ? P.motorway
        : /major.*casing|runway-casing/.test(id) ? P.majorCase : /major|runway|taxiway/.test(id) ? P.major : /minor|pier/.test(id) ? P.minor
        : /path/.test(id) ? P.path : /rail/.test(id) ? P.rail : /boundary/.test(id) ? P.boundary : null;
      return c && { 'line-color': c };
    }
    if (l.type === 'symbol') return { 'text-color': /water/.test(id) ? P.waterText : /city|town|country|state/.test(id) ? P.textStrong : P.text, 'text-halo-color': P.halo };
    return null;
  }
  const themeName = () => isDark() ? 'dark' : 'light';
  let map, baseIds = new Set(), usingFallback = false;

  async function baseStyle() {
    try {
      const r = await fetch(OFM_STYLE, { signal: AbortSignal.timeout(8000) });
      if (!r.ok) throw new Error('HTTP ' + r.status);
      const st = await r.json();
      baseIds = new Set(st.layers.map((l) => l.id));
      const P = PALETTE[themeName()];
      for (const l of st.layers) { const c = colorFor(l, P); if (c) l.paint = { ...(l.paint || {}), ...c }; }
      return st;
    } catch (e) { usingFallback = true; return BKG_STYLE; }
  }
  function applyTheme() {
    if (!map || usingFallback || !map.isStyleLoaded()) return;
    const P = PALETTE[themeName()];
    for (const l of map.getStyle().layers) {
      if (!baseIds.has(l.id)) continue;
      const c = colorFor(l, P); if (!c) continue;
      for (const [k, v] of Object.entries(c)) map.setPaintProperty(l.id, k, v);
    }
  }
  $('theme').addEventListener('click', () => setTimeout(applyTheme, 0));
  matchMedia('(prefers-color-scheme: dark)').addEventListener('change', applyTheme);

  /* ---------- Pins als Bild ---------- */
  // Pin: offenes Buch, das Lesebändchen-Herz zeigt auf den Schrank
  function pinImage(kind) {
    const W = 64, H = 70, c = document.createElement('canvas'); c.width = W; c.height = H;
    const x = c.getContext('2d'); x.translate(4, 2); x.scale(0.875, 0.875);
    x.lineJoin = 'round'; x.lineCap = 'round';
    x.shadowColor = 'rgba(27,34,54,.35)'; x.shadowBlur = 5; x.shadowOffsetY = 2;
    x.fillStyle = kind === 'new' ? '#E4572E' : kind === 'been' ? '#2F7D5B' : '#1B2236'; x.fill(new Path2D('M1 13V47.5C12 45.5 24 46.5 32 51.5 40 46.5 52 45.5 63 47.5V13C52 9 41 9.5 32 13.5 23 9.5 12 9 1 13z'));
    x.shadowColor = 'transparent';
    x.strokeStyle = '#E3B10A'; x.lineWidth = 2.2; x.stroke(new Path2D('M31 49C23 44 11 43 2.5 45M33 49C41 44 53 43 61.5 45'));
    x.fillStyle = '#F5C518'; x.fill(new Path2D('M31 46C23 41 12 40 4 42V11C12 9 23 10 31 15z')); x.fill(new Path2D('M33 46C41 41 52 40 60 42V11C52 9 41 10 33 15z'));
    x.strokeStyle = '#1B2236'; x.lineWidth = 2.6; x.stroke(new Path2D('M10 21q8-1.5 15 1M10 29q8-1.5 15 1M39 22q8-2.5 15-1M39 30q8-2.5 15-1'));
    x.fillStyle = '#E4572E'; x.fill(new Path2D('M30.5 40V55h3V40z')); x.fill(new Path2D('M32 66c-4-3-7-5.5-7-8.5a3.5 3.5 0 0 1 7-1.2 3.5 3.5 0 0 1 7 1.2c0 3-3 5.5-7 8.5z'));
    x.strokeStyle = '#FFFDF8'; x.lineWidth = 1.6; x.stroke(new Path2D('M32 66c-4-3-7-5.5-7-8.5a3.5 3.5 0 0 1 7-1.2 3.5 3.5 0 0 1 7 1.2c0 3-3 5.5-7 8.5z'));
    return x.getImageData(0, 0, W, H);
  }
  function labelFont() {
    const fonts = [...new Set(map.getStyle().layers.flatMap((l) => (l.layout && Array.isArray(l.layout['text-font']) && l.layout['text-font']) || []))];
    return [fonts.find((f) => /bold/i.test(f)) || fonts[0] || 'Noto Sans Regular'];
  }

  // Einheitliches Format: { id, lat, lon, t: { n, a, pl, ty, s, o, b, d, wc, bk, web, img, wp, osm, f } }
  const items = new Map();
  let datasets = [], list = [], pages = [], me = null, meMarker = null, mode = 'all', current = null;
  const isNew = (it) => !!it.t.f && it.t.f >= newSince;
  // Merkliste (nur auf diesem Gerät)
  const FAV = new Set((() => { try { return JSON.parse(localStorage.getItem('lesefund-fav') || '[]'); } catch (e) { return []; } })());
  const isFav = (it) => FAV.has(it.id);
  const saveFav = () => { try { localStorage.setItem('lesefund-fav', JSON.stringify([...FAV])); } catch (e) {} };
  const store = (k, d) => { try { return JSON.parse(localStorage.getItem(k) || d); } catch (e) { return JSON.parse(d); } };
  const GONE = new Set(store('lesefund-weg', '[]'));               // „für mich ausblenden“
  const REPORTED = store('lesefund-gemeldet', '{}');                // id -> { date, note }
  const saveGone = () => { try { localStorage.setItem('lesefund-weg', JSON.stringify([...GONE])); } catch (e) {} };
  const saveReported = () => { try { localStorage.setItem('lesefund-gemeldet', JSON.stringify(REPORTED)); } catch (e) {} };
  const BEEN = store('lesefund-besucht', '{}');                     // id -> Datum (Stempelheft)
  const saveBeen = () => { try { localStorage.setItem('lesefund-besucht', JSON.stringify(BEEN)); } catch (e) {} };
  const FILTER = new Set(store('lesefund-filter', '[]'));
  const saveFilter = () => { try { localStorage.setItem('lesefund-filter', JSON.stringify([...FILTER])); } catch (e) {} };
  const TESTS = {
    h24: (it) => it.t.o === '24/7',
    wc: (it) => it.t.wc === 'yes' || it.t.wc === 'limited',
    kids: (it) => /child|kinder/i.test((it.t.bk || '') + ' ' + (it.t.n || '') + ' ' + (it.t.d || '')),
    img: (it) => !!it.t.img
  };
  const passes = (it) => { for (const f of FILTER) if (TESTS[f] && !TESTS[f](it)) return false; return true; };
  const shown = (it) => (mode === 'fav' ? isFav(it) : mode === 'been' ? !!BEEN[it.id] : !GONE.has(it.id) && (mode === 'all' || isNew(it))) && passes(it);

  const geo = () => ({
    type: 'FeatureCollection',
    features: list.filter(shown).map((it) => ({ type: 'Feature', geometry: { type: 'Point', coordinates: [it.lon, it.lat] }, properties: { i: it.i, n: isNew(it) ? 1 : 0, v: BEEN[it.id] ? 1 : 0 } }))
  });
  function addOverlay() {
    if (!map.hasImage('pin')) map.addImage('pin', pinImage(''), { pixelRatio: 2 });
    if (!map.hasImage('pin-new')) map.addImage('pin-new', pinImage('new'), { pixelRatio: 2 });
    if (!map.hasImage('pin-been')) map.addImage('pin-been', pinImage('been'), { pixelRatio: 2 });
    if (!map.getSource('bs')) map.addSource('bs', { type: 'geojson', data: geo(), cluster: true, clusterRadius: 46, clusterMaxZoom: 13 });
    if (map.getLayer('bs-cluster')) return;
    map.addLayer({ id: 'bs-cluster', type: 'circle', source: 'bs', filter: ['has', 'point_count'],
      paint: { 'circle-color': '#1B2236', 'circle-radius': ['step', ['get', 'point_count'], 17, 100, 21, 1000, 25], 'circle-stroke-width': 3, 'circle-stroke-color': '#F5C518' } });
    map.addLayer({ id: 'bs-count', type: 'symbol', source: 'bs', filter: ['has', 'point_count'],
      layout: { 'text-field': ['to-string', ['get', 'point_count']], 'text-font': labelFont(), 'text-size': 13, 'text-allow-overlap': true, 'text-ignore-placement': true },
      paint: { 'text-color': '#F5C518' } });
    map.addLayer({ id: 'bs-pin', type: 'symbol', source: 'bs', filter: ['!', ['has', 'point_count']],
      layout: { 'icon-image': ['case', ['==', ['get', 'v'], 1], 'pin-been', ['==', ['get', 'n'], 1], 'pin-new', 'pin'], 'icon-anchor': 'bottom', 'icon-allow-overlap': true, 'icon-size': ['interpolate', ['linear'], ['zoom'], 9, 0.75, 14, 1] } });
    // ausgewählter Schrank: größer und obenauf
    map.addLayer({ id: 'bs-sel', type: 'symbol', source: 'bs', filter: ['==', ['get', 'i'], current ? current.i : -1],
      layout: { 'icon-image': ['case', ['==', ['get', 'v'], 1], 'pin-been', ['==', ['get', 'n'], 1], 'pin-new', 'pin'], 'icon-anchor': 'bottom', 'icon-allow-overlap': true, 'icon-size': 1.35 } });
  }
  const refresh = () => { const s = map && map.getSource('bs'); if (s) s.setData(geo()); };

  function addItems(arr) {
    let n = 0;
    for (const it of arr) { if (items.has(it.id)) continue; it.i = list.length; items.set(it.id, it); list.push(it); n++; }
    refresh(); updateCount();
    return n;
  }
  function updateCount() {
    countEl.textContent = nf.format(items.size) + ' Schränke';
    countEl.title = nf.format(items.size) + ' Bücherschränke auf der Karte';
    const n = list.filter(isNew).length;
    $('newChip').hidden = !n;
    $('newChip').replaceChildren(ic('spark'), `${n} neu`);
    $('favChip').replaceChildren(ic('heart'), FAV.size ? `Gemerkt (${FAV.size})` : 'Gemerkt');
    const nb = Object.keys(BEEN).length;
    $('beenChip').replaceChildren(ic('stamp'), nb ? `Stempelheft (${nb})` : 'Stempelheft');
  }

  /* ---------- Daten ---------- */
  async function loadData() {
    setProgress(.1);
    try {
      const res = await fetch('data/bookcases.json', { cache: 'no-cache' });
      if (!res.ok) throw new Error('HTTP ' + res.status);
      const j = await res.json();
      pages = j.pages || []; datasets = j.datasets || [];
      addItems(j.items.map(([id, lat, lon, t]) => ({ id, lat, lon, t })));
      setProgress(1);
      setStatus(`${nf.format(items.size)} Bücherschränke · Stand ${fmtDate(j.updated)}. Zoom hinein oder such einen Ort.`);
    } catch (e) {
      setProgress(1);
      live = true;
      setStatus('Such einen Ort oder zoom hinein – ich lade die Bücherschränke im sichtbaren Ausschnitt.');
    }
  }

  async function overpass(query) {
    let lastErr;
    for (let round = 0; round < 2; round++) for (const url of ENDPOINTS) {
      try {
        const res = await fetch(url, { method: 'POST', signal: AbortSignal.timeout(30000), body: 'data=' + encodeURIComponent(query), headers: { 'Content-Type': 'application/x-www-form-urlencoded' } });
        const tx = await res.text();
        if (!res.ok || !tx.trimStart().startsWith('{')) throw new Error('Server ausgelastet');
        return JSON.parse(tx).elements || [];
      } catch (e) { lastErr = e; await sleep(1500 * (round + 1)); }
    }
    throw lastErr;
  }
  const fromOsm = (els) => els.map((e) => {
    const lat = e.lat ?? e.center?.lat, lon = e.lon ?? e.center?.lon, g = e.tags || {};
    if (lat == null) return null;
    const a = [[g['addr:street'], g['addr:housenumber']].filter(Boolean).join(' '), [g['addr:postcode'], g['addr:city']].filter(Boolean).join(' ')].filter(Boolean).join(', ');
    const t = { n: g.name, a, o: g.opening_hours, b: g.operator, d: g.description || g.note, wc: g.wheelchair, bk: g.books, web: g.website || g['contact:website'], osm: e.type + '/' + e.id };
    for (const k in t) if (!t[k]) delete t[k];
    return { id: e.type + '/' + e.id, lat, lon, t };
  }).filter(Boolean);

  let live = false, autoTimer = null;
  const loadedBoxes = [];
  async function loadView() {
    if (!live || !map || map.getZoom() < 10) return;
    const b = map.getBounds(), v = { s: b.getSouth(), w: b.getWest(), n: b.getNorth(), e: b.getEast() };
    if (loadedBoxes.some((x) => x.s <= v.s && x.w <= v.w && x.n >= v.n && x.e >= v.e)) return;
    const dy = (v.n - v.s) * .2, dx = (v.e - v.w) * .2, p = { s: v.s - dy, w: v.w - dx, n: v.n + dy, e: v.e + dx };
    setStatus('Lade Bücherschränke in diesem Ausschnitt …'); setProgress(.1);
    try {
      const n = addItems(fromOsm(await overpass(qBox([p.s, p.w, p.n, p.e].map((x) => x.toFixed(5)).join(',')))));
      loadedBoxes.push(p);
      setStatus(n ? `${n} Bücherschränke in diesem Ausschnitt geladen.` : 'Hier sind keine Bücherschränke eingetragen.');
      if (me) renderNear();
    } catch (e) { setStatus('Ausschnitt gerade nicht abrufbar (Server ausgelastet). Verschieb die Karte, um es erneut zu versuchen.', true); }
    setProgress(1);
  }

  /* ---------- Texte ---------- */
  function title(it) { return it.t.n || (it.t.ty && it.t.pl ? `${it.t.ty} ${it.t.pl}` : it.t.pl ? `Bücherschrank in ${it.t.pl}` : 'Öffentlicher Bücherschrank'); }
  // Unterzeile: Adresse; sonst der Ort, falls er nicht schon im Titel steht; sonst was wir wissen
  function subline(it) { const t = it.t; return t.a || (t.n && t.pl) || (t.o === '24/7' ? 'Rund um die Uhr geöffnet' : '') || (t.b ? 'Betreut von ' + t.b : '') || 'Genaue Adresse unbekannt'; }
  const mapcomplete = (lat, lon, osmId) => `https://mapcomplete.org/bookcases?z=19&lat=${(+lat).toFixed(6)}&lon=${(+lon).toFixed(6)}&language=de${osmId ? '#' + osmId : ''}`;
  const gmaps = (it, mode) => `https://www.google.com/maps/dir/?api=1&destination=${it.lat},${it.lon}${mode ? '&travelmode=' + mode : ''}`;
  const wpUrl = (i) => 'https://de.wikipedia.org/wiki/' + encodeURIComponent((pages[i] || '').replace(/ /g, '_'));
  const imgUrl = (f, w) => 'https://de.wikipedia.org/wiki/Spezial:Dateipfad/' + encodeURIComponent(f) + '?width=' + w;
  const hours = (o) => !o ? '' : o === '24/7' ? 'Rund um die Uhr geöffnet' : 'Geöffnet: ' + o.replace(/\bSu\b/g, 'So').replace(/\bTu\b/g, 'Di').replace(/\bWe\b/g, 'Mi').replace(/\bTh\b/g, 'Do');

  function popup(it) {
    const t = it.t, box = el('div', 'pp');
    if (t.img) {
      const fig = link('https://de.wikipedia.org/wiki/Datei:' + encodeURIComponent(t.img.replace(/ /g, '_')), 'ph');
      const im = el('img'); im.src = imgUrl(t.img, 600); im.alt = 'Foto: ' + title(it); im.loading = 'lazy'; im.width = 290; im.height = 181;
      im.addEventListener('error', () => fig.remove());
      fig.append(im, el('span', null, 'Foto: Wikimedia Commons'));
      box.append(fig);
    }
    const inner = el('div', 'in');
    const h = el('h2', null, title(it));
    if (isNew(it)) h.append(el('span', 'badge', 'Neu'));
    inner.append(h);
    const sub = [t.a, t.a && t.pl && !t.a.includes(t.pl) ? t.pl : (!t.a ? t.pl : '')].filter(Boolean).join(' · ');
    if (sub) inner.append(el('p', 'adr', sub));
    if (me) { const km = el('p', 'km'); km.append(el('span', 'dist', fmtKm(dist(me, it)) + ' entfernt')); inner.append(km); }
    const meta = el('ul', 'meta');
    const row = (icon, txt) => { if (!txt) return; const li = el('li'); li.append(ic(icon), el('span', null, txt)); meta.append(li); };
    row('shelf', t.ty && t.n ? t.ty : '');
    row('clock', hours(t.o));
    row('book', t.bk && 'Bücher: ' + t.bk.replace(/;/g, ', ').replace('children', 'Kinder').replace('adults', 'Erwachsene'));
    row('tag', t.b && 'Betreut von ' + t.b);
    row('access', { yes: 'Barrierefrei erreichbar', limited: 'Eingeschränkt barrierefrei', no: 'Nicht barrierefrei' }[t.wc]);
    row('note', t.d);
    row('cal', t.s && 'Seit ' + t.s);
    if (meta.childElementCount) inner.append(meta); else inner.append(el('div', 'meta'));
    const acts = el('div', 'acts');
    const go = link(gmaps(it), 'btn go'); go.append(ic('route'), 'Route planen');
    const walk = link(gmaps(it, 'walking'), 'btn ghost'); walk.append(ic('walk')); walk.title = 'Zu Fuß hin'; walk.setAttribute('aria-label', 'Zu Fuß hin');
    acts.append(go, walk);
    inner.append(acts);
    const web = safeUrl(t.web || '');
    if (web) { const w = link(web, 'web'); w.append(ic('link'), 'Website'); inner.append(w); }
    const src = el('p', 'src'); src.append('Quelle: ');
    const parts = [];
    if (t.wp != null && pages[t.wp]) parts.push(link(wpUrl(t.wp), null, 'Wikipedia'));
    if (t.osm) parts.push(link('https://www.openstreetmap.org/' + t.osm, null, 'OpenStreetMap'));
    if (t.od != null && datasets[t.od]) { const d = datasets[t.od]; const a = link(d.url, null, 'Offene Daten ' + (d.org || '')); a.title = d.title + ' (' + d.license + ')'; parts.push(a); }
    parts.forEach((p, i) => { if (i) src.append(' · '); src.append(p); });
    if (t.f) src.append(` · neu seit ${fmtDate(t.f)}`);
    inner.append(src);
    const fix = link(mapcomplete(it.lat, it.lon, t.osm), 'fix'); fix.append(ic('note'), t.osm ? 'Angaben korrigieren' : 'Fehlt in OpenStreetMap – dort eintragen');
    inner.append(fix, goneBox(it));
    box.append(inner);
    return box;
  }

  /* ---------- „Gibt es nicht mehr“ melden: als öffentlicher Hinweis in OpenStreetMap ---------- */
  // Freiwillige prüfen solche Hinweise vor Ort und entfernen den Schrank aus OSM – dann verschwindet er auch hier.
  const OSM_API = 'https://api.openstreetmap.org/api/0.6/notes';
  const REASONS = [['weg', 'Der Schrank ist weg'], ['woanders', 'Er steht jetzt woanders'], ['zu', 'Er ist dauerhaft geschlossen oder leer']];
  function goneBox(it) {
    const box = el('section', 'gone');
    const known = el('p', 'gone-known'); known.hidden = true; box.append(known);
    loadNotes(it, known);
    const mine = REPORTED[it.id];
    if (mine) {
      const p = el('p', 'gone-done'); p.append(ic('check'), `Du hast diesen Schrank am ${fmtDate(mine.date)} gemeldet. `);
      if (mine.note) p.append(link('https://www.openstreetmap.org/note/' + mine.note, null, 'Meldung ansehen'));
      box.append(p, hideButton(it));
      return box;
    }
    const open = el('button', 'gone-open'); open.type = 'button'; open.append(ic('flag'), 'Gibt es nicht mehr? Melden');
    const form = el('form', 'gone-form'); form.hidden = true;
    const fs = el('fieldset'); fs.append(el('legend', null, 'Was ist los?'));
    REASONS.forEach(([v, label], i) => {
      const l = el('label', 'radio'); const r = el('input'); r.type = 'radio'; r.name = 'grund-' + it.i; r.value = v; r.checked = i === 0;
      l.append(r, el('span', null, label)); fs.append(l);
    });
    const ta = el('textarea'); ta.rows = 2; ta.maxLength = 500; ta.placeholder = 'Was hast du gesehen? (freiwillig, z. B. neuer Standort)';
    const lab = el('label', 'sr', 'Hinweis'); 
    const info = el('p', 'gone-info', 'Die Meldung geht als öffentlicher Hinweis an OpenStreetMap – ohne deinen Namen. Freiwillige prüfen sie vor Ort.');
    const acts = el('div', 'gone-acts');
    const send = el('button', 'btn go'); send.type = 'submit'; send.textContent = 'Meldung senden';
    const cancel = el('button', 'btn ghost'); cancel.type = 'button'; cancel.textContent = 'Abbrechen';
    const msg = el('p', 'gone-msg'); msg.setAttribute('role', 'status');
    acts.append(send, cancel);
    form.append(fs, lab, ta, info, acts, msg);
    open.addEventListener('click', () => { open.hidden = true; form.hidden = false; form.scrollIntoView({ block: 'nearest', behavior: 'smooth' }); if (mobile() && sheet !== 'full') setSheet('full'); });
    cancel.addEventListener('click', () => { form.hidden = true; open.hidden = false; });
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      if (!navigator.onLine) { msg.textContent = 'Du bist offline. Bitte später noch einmal senden.'; return; }
      const reason = REASONS.find(([v]) => v === form.querySelector('input:checked').value)[1];
      const t = it.t, lines = [
        `Lesefund-Meldung: ${reason}.`,
        `Öffentlicher Bücherschrank: ${title(it)}${t.a ? ', ' + t.a : ''}`,
        t.osm ? `OSM: https://www.openstreetmap.org/${t.osm}` : 'Dieser Schrank fehlt in OSM, steht aber in einer anderen Quelle:',
        t.wp != null && pages[t.wp] ? `Wikipedia-Liste: ${wpUrl(t.wp)}` : '',
        t.od != null && datasets[t.od] ? `Offene Daten: ${datasets[t.od].url}` : '',
        ta.value.trim() ? `Hinweis: ${ta.value.trim()}` : '',
        '#lesefund #bücherschrank'
      ].filter(Boolean);
      send.disabled = true; send.textContent = 'Wird gesendet …'; msg.textContent = '';
      try {
        const r = await fetch(OSM_API + '.json', { method: 'POST', body: new URLSearchParams({ lat: it.lat.toFixed(6), lon: it.lon.toFixed(6), text: lines.join('\n') }) });
        if (r.status === 403) throw new Error('In diesem Gebiet nimmt OpenStreetMap gerade keine anonymen Hinweise an.');
        if (!r.ok) throw new Error('OpenStreetMap hat die Meldung nicht angenommen (Fehler ' + r.status + ').');
        const j = await r.json().catch(() => ({}));
        REPORTED[it.id] = { date: localDate(), note: j?.properties?.id || '' }; saveReported();
        const done = el('p', 'gone-done'); done.append(ic('check'), 'Danke! Deine Meldung ist bei OpenStreetMap angekommen. ');
        if (REPORTED[it.id].note) done.append(link('https://www.openstreetmap.org/note/' + REPORTED[it.id].note, null, 'Meldung ansehen'));
        form.replaceWith(done); done.after(hideButton(it));
        navigator.vibrate?.(20);
      } catch (err) {
        send.disabled = false; send.textContent = 'Meldung senden';
        msg.textContent = err.message || 'Senden hat nicht geklappt. Bitte später noch einmal versuchen.';
      }
    });
    box.append(open, form);
    return box;
  }
  function hideButton(it) {
    const b = el('button', 'btn ghost gone-hide'); b.type = 'button';
    const paint = () => { b.textContent = GONE.has(it.id) ? 'Wieder auf der Karte zeigen' : 'Für mich ausblenden'; };
    paint();
    b.addEventListener('click', () => {
      if (GONE.has(it.id)) GONE.delete(it.id); else GONE.add(it.id);
      saveGone(); paint(); refresh(); updateHidden();
      toast(GONE.has(it.id) ? 'Ausgeblendet – nur auf diesem Gerät' : 'Wieder sichtbar');
    });
    return b;
  }
  // Offene Hinweise in der Nähe anzeigen (z. B. „Schrank ist weg“ von anderen)
  async function loadNotes(it, target) {
    if (!navigator.onLine) return;
    const d = 0.0007, bbox = [it.lon - d, it.lat - d / 1.6, it.lon + d, it.lat + d / 1.6].map((x) => x.toFixed(6)).join(',');
    try {
      const j = await fetch(`${OSM_API}.json?bbox=${bbox}&closed=0&limit=5`).then((r) => r.ok ? r.json() : null);
      const n = (j?.features || []).find((f) => /b[üu]cher|bookcase|lesefund/i.test(f.properties?.comments?.[0]?.text || ''));
      if (!n) return;
      const c = n.properties.comments[0];
      target.replaceChildren(ic('flag'), el('span', null, `Offene Meldung vom ${fmtDate(String(c.date).slice(0, 10))}: „${String(c.text).split('\n')[0].slice(0, 140)}“ `), link('https://www.openstreetmap.org/note/' + n.properties.id, null, 'ansehen'));
      target.hidden = false;
    } catch (e) {}
  }
  function updateHidden() {
    const b = $('unhide'); b.hidden = !GONE.size;
    b.textContent = `${GONE.size} ausgeblendete${GONE.size === 1 ? 'n Schrank' : ' Schränke'} wieder zeigen`;
  }
  $('unhide').addEventListener('click', () => { GONE.clear(); saveGone(); refresh(); updateHidden(); if (me) renderNear(); toast('Alle wieder sichtbar'); });
  updateHidden();

  /* ---------- Sichtbarer Kartenteil (ohne Liste) ---------- */
  // Am Rechner verdeckt das Panel links einen Streifen, am Handy das Bottom-Sheet unten.
  const mobile = () => matchMedia('(max-width: 760px)').matches;
  function covered() {
    const r = $('panel').getBoundingClientRect(), m = $('map').getBoundingClientRect();
    if (mobile()) return { left: 0, bottom: Math.max(0, m.bottom - r.top) };
    return { left: Math.max(0, r.right - m.left), bottom: 0 };
  }
  const pad = (extra = 0, top = extra) => { const c = covered(); return { left: c.left + extra, bottom: c.bottom + extra, top, right: extra }; };
  function showPoint(latlng, zoom) { if (map) map.easeTo({ center: [latlng[1], latlng[0]], zoom, padding: pad(), duration: 800 }); }
  function showBounds(bounds, maxZoom) { if (map) map.fitBounds([[bounds[0][1], bounds[0][0]], [bounds[1][1], bounds[1][0]]], { maxZoom, padding: pad(24), duration: 800 }); }

  // Detailansicht: im Panel (Handy: im Bottom-Sheet), Karte rückt den Schrank in den freien Bereich
  function openItem(it, zoomIn, fromHistory) {
    current = it;
    const v = $('detail');
    v.replaceChildren(detailHead(it), popup(it));
    $('list').hidden = true; v.hidden = false; panel.classList.add('is-detail'); v.scrollTop = 0; $('pbody').scrollTop = 0;
    if (mobile()) setSheet('half');
    if (!fromHistory) { try { history.pushState({ s: it.id }, '', '/?s=' + encodeURIComponent(it.id)); } catch (e) {} }
    if (!map) return;
    if (map.getLayer('bs-sel')) map.setFilter('bs-sel', ['==', ['get', 'i'], it.i]);
    const c = covered();
    map.easeTo({ center: [it.lon, it.lat], zoom: zoomIn ? Math.max(map.getZoom(), 15) : map.getZoom(), padding: { left: c.left, bottom: c.bottom, top: 40, right: 0 }, duration: zoomIn ? 900 : 450 });
  }
  function closeItem(fromHistory) {
    if (!current) return;
    current = null;
    $('detail').hidden = true; $('list').hidden = false; panel.classList.remove('is-detail');
    if (map && map.getLayer('bs-sel')) map.setFilter('bs-sel', ['==', ['get', 'i'], -1]);
    if (!fromHistory) { try { history.pushState({}, '', '/'); } catch (e) {} }
  }
  window.addEventListener('popstate', () => {
    const id = new URLSearchParams(location.search).get('s');
    const it = id && items.get(id);
    if (it) openItem(it, true, true); else closeItem(true);
  });
  function detailHead(it) {
    const bar = el('div', 'dbar');
    const back = el('button', 'dback'); back.type = 'button'; back.append(ic('back'), 'Liste');
    back.addEventListener('click', () => { if (history.state && history.state.s) history.back(); else closeItem(); });
    const fav = el('button', 'dicon'); fav.type = 'button';
    const paintFav = () => { fav.replaceChildren(ic('heart')); fav.classList.toggle('on', isFav(it)); fav.setAttribute('aria-label', isFav(it) ? 'Von der Merkliste nehmen' : 'Merken'); fav.title = fav.getAttribute('aria-label'); };
    paintFav();
    fav.addEventListener('click', () => { if (isFav(it)) FAV.delete(it.id); else FAV.add(it.id); saveFav(); paintFav(); updateCount(); refresh(); if (mode === 'fav') renderMode(); navigator.vibrate?.(12); });
    const share = el('button', 'dicon'); share.type = 'button'; share.append(ic('share')); share.setAttribute('aria-label', 'Teilen'); share.title = 'Teilen';
    share.addEventListener('click', async () => {
      const url = location.origin + '/s/' + slugId(it.id) + '/';   // Teilen-Seite mit Vorschaubild
      const data = { title: title(it) + ' – Lesefund', text: 'Bücherschrank: ' + title(it) + (it.t.a ? ', ' + it.t.a : ''), url };
      try { if (navigator.share) await navigator.share(data); else { await navigator.clipboard.writeText(url); toast('Link kopiert'); } } catch (e) {}
    });
    const been = el('button', 'dstamp'); been.type = 'button';
    const paintBeen = () => { const on = !!BEEN[it.id]; been.classList.toggle('on', on); been.replaceChildren(ic(on ? 'check' : 'stamp'), on ? 'Gestempelt' : 'Hier gewesen'); been.setAttribute('aria-pressed', String(on)); };
    paintBeen();
    been.addEventListener('click', () => {
      if (BEEN[it.id]) { delete BEEN[it.id]; saveBeen(); paintBeen(); refresh(); updateCount(); if (mode === 'been') renderMode(); return; }
      BEEN[it.id] = localDate(); saveBeen(); paintBeen(); refresh(); updateCount();
      const n = Object.keys(BEEN).length, b = BADGES.find((x) => x[0] === n);
      toast(b ? `Neues Abzeichen: ${b[1]} – ${n} ${n === 1 ? 'Schrank' : 'Schränke'} gestempelt!` : `Stempel Nr. ${n} im Stempelheft`);
      navigator.vibrate?.([14, 40, 14]);
    });
    bar.append(back, el('span', 'grow'), been, fav, share);
    return bar;
  }
  let toastTimer;
  function toast(t) { const n = $('toast'); n.textContent = t; n.hidden = false; clearTimeout(toastTimer); toastTimer = setTimeout(() => { n.hidden = true; }, 2200); }

  /* ---------- Entfernung & Nähe ---------- */
  function dist(a, b) {
    const R = 6371e3, r = Math.PI / 180;
    const dLat = (b.lat - a.lat) * r, dLon = (b.lon - a.lon) * r;
    const x = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * r) * Math.cos(b.lat * r) * Math.sin(dLon / 2) ** 2;
    return 2 * R * Math.asin(Math.sqrt(x));
  }

  function listItem(it, right) {
    const li = el('li');
    const nm = el('button', 'nm' + (isNew(it) ? ' new' : '')); nm.type = 'button';
    const tx = el('span');
    const b = el('b', null, title(it)); if (isNew(it)) b.append(el('span', 'badge', 'Neu'));
    tx.append(b, el('small', null, subline(it)));
    nm.innerHTML = BOOK; nm.append(tx);
    nm.addEventListener('click', () => focusItem(it));
    const go = link(gmaps(it), 'go-sm'); go.append(ic('route')); go.setAttribute('aria-label', 'Route zu ' + title(it)); go.title = 'Route planen';
    li.append(nm, el('span', 'dist', right), go);
    return li;
  }

  function renderNear() {
    if (mode !== 'all') return renderMode();
    const l = [...items.values()].filter((it) => !GONE.has(it.id) && passes(it)).map((it) => ({ it, d: dist(me, it) })).sort((a, b) => a.d - b.d).slice(0, 20);
    nearEl.replaceChildren(...l.map(({ it, d }) => listItem(it, fmtKm(d))));
    renderTour(l);
    $('stamps').hidden = true;
    paintPush();
  }
  // Bücherschrank-Tour: vom Standort aus immer zum nächsten Schrank, max. 5 Stopps im Umkreis von 3 km, zu Fuß
  function renderTour(l) {
    const t = $('tour'), pool = l.filter((x) => x.d <= 3000).map((x) => x.it);
    if (!me || pool.length < 2) { t.hidden = true; return; }
    const stops = []; let at = me, len = 0;
    while (stops.length < 5 && pool.length) {
      let bi = 0; pool.forEach((it, i) => { if (dist(at, it) < dist(at, pool[bi])) bi = i; });
      const it = pool.splice(bi, 1)[0]; len += dist(at, it); stops.push(it); at = it;
    }
    const ll = (it) => it.lat.toFixed(6) + ',' + it.lon.toFixed(6), last = stops[stops.length - 1];
    t.href = `https://www.google.com/maps/dir/?api=1&origin=${me.lat.toFixed(6)},${me.lon.toFixed(6)}&destination=${ll(last)}` +
      (stops.length > 1 ? '&waypoints=' + encodeURIComponent(stops.slice(0, -1).map(ll).join('|')) : '') + '&travelmode=walking';
    t.replaceChildren(ic('walk'), el('span', null, `Tour zu ${stops.length} Schränken · ${fmtKm(len * 1.25)} zu Fuß`));
    t.hidden = false;
  }
  /* ---------- Push: „Neu in deiner Nähe“ ---------- */
  const pushOk = 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
  const iosBrowser = /iPhone|iPad|iPod/.test(navigator.userAgent) && !matchMedia('(display-mode: standalone)').matches && !navigator.standalone;
  let PUSHCFG = store('lesefund-push', 'null');
  const savePushCfg = async (cfg) => {
    PUSHCFG = cfg;
    try { if (cfg) localStorage.setItem('lesefund-push', JSON.stringify(cfg)); else localStorage.removeItem('lesefund-push'); } catch (e) {}
    try { const c = await caches.open('lesefund-push'); if (cfg) await c.put('/__push', new Response(JSON.stringify({ lat: cfg.lat, lon: cfg.lon, r: cfg.r }))); else await c.delete('/__push'); } catch (e) {}
  };
  function paintPush() {
    const b = $('push');
    if ((!pushOk && !iosBrowser) || (!me && !PUSHCFG) || mode !== 'all') { b.hidden = true; return; }
    b.hidden = false;
    b.classList.toggle('on', !!PUSHCFG);
    const txt = el('span');
    if (PUSHCFG) txt.append(el('b', null, 'Benachrichtigung an.'), ` Neue Schränke im Umkreis von ${PUSHCFG.r} km. Tippen zum Ausschalten.`);
    else txt.append(el('b', null, 'Neu in deiner Nähe?'), ' Ich sag Bescheid, wenn ein Schrank dazukommt.');
    b.replaceChildren(ic(PUSHCFG ? 'check' : 'spark'), txt);
  }
  async function togglePush() {
    if (iosBrowser && !pushOk) { toast('Auf dem iPhone: erst „Zum Home-Bildschirm“, dann in der App einschalten'); return; }
    if (!pushOk) return;
    const reg = await navigator.serviceWorker.ready;
    if (PUSHCFG) {
      try { const sub = await reg.pushManager.getSubscription(); if (sub) { await fetch('/api/push/unsubscribe', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ endpoint: sub.endpoint }) }); await sub.unsubscribe(); } } catch (e) {}
      await savePushCfg(null); paintPush(); toast('Benachrichtigungen aus'); return;
    }
    if (!me) { toast('Tippe erst auf „In meiner Nähe“'); return; }
    try {
      if (await Notification.requestPermission() !== 'granted') { toast('Benachrichtigungen sind blockiert'); return; }
      const { key } = await (await fetch('/api/push/key')).json();
      const sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: Uint8Array.from(atob(key.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((key.length + 3) % 4)), (c) => c.charCodeAt(0)) });
      const res = await fetch('/api/push/subscribe', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ endpoint: sub.endpoint, lat: me.lat, lon: me.lon, r: 5 }) });
      const j = await res.json(); if (!res.ok) throw new Error(j.error);
      await savePushCfg({ lat: j.lat, lon: j.lon, r: j.r }); paintPush(); toast('Ich sag Bescheid, wenn in deiner Nähe ein Schrank dazukommt');
    } catch (e) { toast('Hat nicht geklappt – bitte später nochmal'); }
  }
  $('push').addEventListener('click', togglePush);
  paintPush();
  // Erlaubnis entzogen oder Abo abgelaufen? Dann Schalter wieder auf „aus“
  if (PUSHCFG && pushOk) navigator.serviceWorker.ready.then((reg) => reg.pushManager.getSubscription()).then(async (sub) => {
    if (!sub || Notification.permission !== 'granted') { await savePushCfg(null); paintPush(); }
  }).catch(() => {});

  const BADGES = [[1, 'Erster Fund'], [5, 'Bücherwurm'], [10, 'Leseratte'], [25, 'Schrankkenner'], [50, 'Regalprofi'], [100, 'Lesefund-Legende']];
  function renderStamps() {
    const box = $('stamps'), ids = Object.keys(BEEN), n = ids.length;
    const places = new Set(ids.map((id) => items.get(id)).filter(Boolean).map((it) => it.t.pl || it.t.a || '').filter(Boolean)).size;
    const next = BADGES.find((b) => b[0] > n);
    const head = el('div', 'st-head');
    head.append(el('b', 'st-num', nf.format(n)), el('span', null, n === 1 ? 'Schrank gestempelt' : 'Schränke gestempelt'));
    if (places) head.append(el('small', null, places === 1 ? 'an 1 Ort' : `an ${places} Orten`));
    const row = el('ol', 'badges');
    for (const [k, name] of BADGES) { const li = el('li', n >= k ? 'got' : ''); li.append(ic('stamp'), el('b', null, name), el('small', null, k === 1 ? '1 Schrank' : `${k} Schränke`)); li.title = n >= k ? 'Erreicht' : `Noch ${k - n}`; row.append(li); }
    box.replaceChildren(head, row, el('p', 'st-next', next ? `Noch ${next[0] - n} bis „${next[1]}“. Tippe bei einem Schrank auf „Hier gewesen“.` : 'Alle Abzeichen gesammelt – Respekt!'));
    box.hidden = false;
  }
  function renderMode() {
    $('tour').hidden = true; $('push').hidden = true;
    if (mode === 'been') renderStamps(); else $('stamps').hidden = true;
    const l = [...items.values()].filter(shown).sort((a, b) => me ? dist(me, a) - dist(me, b) : (b.t.f || '').localeCompare(a.t.f || '')).slice(0, 80);
    nearEl.replaceChildren(...l.map((it) => listItem(it, me ? fmtKm(dist(me, it)) : (mode === 'new' ? fmtDate(it.t.f) : ''))));
    const flt = FILTER.size ? ' (mit Filter)' : '';
    if (mode === 'been') setStatus(l.length ? 'Deine Stempel' + flt + ':' : FILTER.size ? 'Kein gestempelter Schrank passt zum Filter.' : '');
    else if (mode === 'new') setStatus(l.length ? `Neu in den letzten ${NEW_DAYS} Tagen${flt}:` : 'Keine neuen Bücherschränke in den letzten Wochen' + flt + '.');
    else setStatus(l.length ? 'Deine gemerkten Bücherschränke:' : 'Noch nichts gemerkt. Tippe bei einem Schrank auf das Herz.');
  }
  function setMode(m) {
    mode = mode === m ? 'all' : m;
    $('newChip').setAttribute('aria-pressed', String(mode === 'new'));
    $('favChip').setAttribute('aria-pressed', String(mode === 'fav'));
    $('beenChip').setAttribute('aria-pressed', String(mode === 'been'));
    closeItem(); refresh();
    if (mode !== 'all') renderMode(); else if (me) { renderNear(); setStatus('Die nächsten Bücherschränke:'); } else { nearEl.replaceChildren(); setStatus(`${nf.format(items.size)} Bücherschränke. Such einen Ort oder tippe auf „In meiner Nähe“.`); }
    if (mobile() && sheet === 'peek') setSheet('half');
  }
  $('newChip').addEventListener('click', () => setMode('new'));
  const report = $('report');
  const setReport = () => { const c = map ? map.getCenter() : me ? { lat: me.lat, lng: me.lon } : { lat: 51.16, lng: 10.45 }; report.href = mapcomplete(c.lat, c.lng); };
  report.addEventListener('pointerdown', setReport); report.addEventListener('focus', setReport); report.addEventListener('click', setReport);
  $('favChip').addEventListener('click', () => setMode('fav'));
  $('beenChip').addEventListener('click', () => setMode('been'));
  const paintFilters = () => document.querySelectorAll('.fchip').forEach((b) => b.setAttribute('aria-pressed', String(FILTER.has(b.dataset.f))));
  paintFilters();
  document.querySelectorAll('.fchip').forEach((b) => b.addEventListener('click', () => {
    const f = b.dataset.f; if (FILTER.has(f)) FILTER.delete(f); else FILTER.add(f);
    saveFilter(); paintFilters(); refresh();
    const n = list.filter(shown).length;
    if (mode !== 'all') renderMode(); else if (me) renderNear();
    toast(FILTER.size ? `${nf.format(n)} Schränke passen` : 'Filter aus – alle Schränke');
  }));

  function focusItem(it) { openItem(it, true); }

  function setMe(p, label) {
    me = p;
    if (!map) { /* keine Karte */ } else if (meMarker) meMarker.setLngLat([me.lon, me.lat]);
    else { const d = el('div', 'me'); d.append(el('span')); d.title = 'Du bist hier'; meMarker = new maplibregl.Marker({ element: d }).setLngLat([me.lon, me.lat]).addTo(map); }
    closeItem(); renderNear();
    if (mode === 'all') setStatus(label);
  }

  function locate() {
    const btn = $('locate');
    if (!navigator.geolocation) { setStatus('Dein Browser kann den Standort nicht ermitteln. Such stattdessen einen Ort.', true); return; }
    btn.disabled = true; setStatus('Ermittle deinen Standort …');
    navigator.geolocation.getCurrentPosition((pos) => {
      btn.disabled = false;
      setMe({ lat: pos.coords.latitude, lon: pos.coords.longitude }, 'Die nächsten Bücherschränke bei dir:');
      const fifth = [...items.values()].map((it) => dist(me, it)).sort((a, b) => a - b)[4];
      showPoint([me.lat, me.lon], fifth && fifth < 3000 ? 15 : fifth && fifth < 15000 ? 13 : 12);
    }, (err) => {
      btn.disabled = false;
      setStatus(err.code === 1 ? 'Standort nicht freigegeben. Erlaube den Zugriff oder such einen Ort.' : 'Standort konnte nicht ermittelt werden. Such stattdessen einen Ort.', true);
    }, { enableHighAccuracy: true, timeout: 12000, maximumAge: 60000 });
  }
  $('locate').addEventListener('click', locate);
  $('fab').addEventListener('click', locate);

  /* ---------- Ortssuche (Nominatim) ---------- */
  $('search').addEventListener('submit', async (ev) => {
    ev.preventDefault();
    const q = $('q').value.trim(); if (!q) return;
    if (!navigator.onLine) { setStatus('Die Ortssuche braucht Internet. „In meiner Nähe“ klappt auch offline.', true); return; }
    setStatus(`Suche „${q}“ …`);
    try {
      const res = await fetch('https://nominatim.openstreetmap.org/search?format=jsonv2&limit=1&countrycodes=de,at,ch&accept-language=de&q=' + encodeURIComponent(q));
      const [hit] = await res.json();
      if (!hit) { setStatus(`„${q}“ wurde nicht gefunden.`, true); return; }
      const bb = hit.boundingbox.map(Number);
      showBounds([[bb[0], bb[2]], [bb[1], bb[3]]], 15);
      setMe({ lat: Number(hit.lat), lon: Number(hit.lon) }, `Nächste Bücherschränke bei ${hit.display_name.split(',').slice(0, 2).join(',')}:`);
      $('q').blur();
      if (mobile()) setSheet('half');
    } catch (e) { setStatus('Die Suche ist gerade nicht erreichbar.', true); }
  });

  /* ---------- Bottom-Sheet am Handy: ziehen zwischen klein / halb / groß ---------- */
  const panel = $('panel'), grip = $('grip');
  let sheet = 'half';
  // Standort-Knopf schwebt über dem Sheet; bei ganz geöffnetem Sheet ausblenden
  const placeFab = (h) => { const f = $('fab'), s = snaps(); f.style.bottom = (h + 14) + 'px'; f.style.opacity = h > s.half + 40 ? '0' : '1'; f.style.pointerEvents = h > s.half + 40 ? 'none' : ''; };
  const snaps = () => { const H = $('app').clientHeight; return { peek: Math.min(206, H * 0.4), half: Math.round(H * 0.52), full: H - 10 }; };
  function setSheet(state, instant) {
    if (!mobile()) { panel.style.height = ''; return; }
    sheet = state;
    panel.classList.toggle('dragging', !!instant);
    panel.style.height = snaps()[state] + 'px';
    panel.dataset.sheet = state;
    placeFab(snaps()[state]);
    grip.setAttribute('aria-expanded', String(state !== 'peek'));
  }
  grip.addEventListener('click', () => setSheet(sheet === 'peek' ? 'half' : sheet === 'half' ? 'full' : 'peek'));
  {
    let y0 = 0, h0 = 0, t0 = 0, drag = false, moved = false;
    const start = (e) => {
      if (!mobile() || e.target.closest('input,button:not(#grip),a,form')) return;
      drag = true; moved = false; y0 = e.clientY; h0 = panel.getBoundingClientRect().height; t0 = performance.now();
      panel.classList.add('dragging');
    };
    const move = (e) => {
      if (!drag) return;
      const dy = e.clientY - y0; if (Math.abs(dy) > 4) moved = true;
      const s = snaps(), h = Math.max(s.peek - 40, Math.min(s.full, h0 - dy)); panel.style.height = h + 'px'; placeFab(h);
    };
    const end = (e) => {
      if (!drag) return; drag = false; panel.classList.remove('dragging');
      if (!moved) { setSheet(sheet); return; }
      const h = panel.getBoundingClientRect().height, v = (y0 - e.clientY) / Math.max(1, performance.now() - t0), s = snaps();
      let best = Object.entries(s).sort((a, b) => Math.abs(a[1] - h) - Math.abs(b[1] - h))[0][0];
      if (v > 0.6) best = sheet === 'peek' ? 'half' : 'full'; else if (v < -0.6) best = sheet === 'full' ? 'half' : 'peek';
      setSheet(best);
    };
    panel.addEventListener('pointerdown', (e) => { if (e.target.closest('.grip,.hero,.dbar')) start(e); });
    window.addEventListener('pointermove', move, { passive: true });
    window.addEventListener('pointerup', end); window.addEventListener('pointercancel', end);
    grip.addEventListener('click', (e) => { if (moved) e.stopImmediatePropagation(); }, true);
  }
  matchMedia('(max-width: 760px)').addEventListener('change', () => setSheet(sheet, true));
  window.addEventListener('resize', () => { if (mobile()) setSheet(sheet, true); });
  setSheet('half', true);

  /* ---------- Installieren, offline ---------- */
  const standalone = matchMedia('(display-mode: standalone)').matches || navigator.standalone;
  const dismissed = (() => { try { return localStorage.getItem('lesefund-install') === 'nein'; } catch (e) { return false; } })();
  let installEvt = null;
  function showInstall(ios) {
    if (standalone || dismissed) return;
    $('instTxt').textContent = ios ? 'Tippe unten auf „Teilen“ und dann auf „Zum Home-Bildschirm“.' : 'Mit einem Tipp auf deinen Startbildschirm – startet wie eine App und klappt auch offline.';
    $('instGo').hidden = ios; $('install').hidden = false;
  }
  window.addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); installEvt = e; showInstall(false); });
  $('instGo').addEventListener('click', async () => { if (!installEvt) return; installEvt.prompt(); await installEvt.userChoice.catch(() => {}); installEvt = null; $('install').hidden = true; });
  $('instNo').addEventListener('click', () => { $('install').hidden = true; try { localStorage.setItem('lesefund-install', 'nein'); } catch (e) {} });
  if (/iphone|ipad|ipod/i.test(navigator.userAgent) && !standalone) setTimeout(() => showInstall(true), 4000);
  window.addEventListener('appinstalled', () => { $('install').hidden = true; toast('Lesefund ist installiert 📚'); });
  const net = () => { document.body.classList.toggle('offline', !navigator.onLine); if (!navigator.onLine) toast('Offline – du siehst die gespeicherten Bücherschränke'); };
  window.addEventListener('online', net); window.addEventListener('offline', net);
  if ('serviceWorker' in navigator) window.addEventListener('load', () => navigator.serviceWorker.register('/sw.js').catch(() => {}));

  /* ---------- Start ---------- */
  async function init() {
    if (!window.maplibregl) { setStatus('Die Karte konnte nicht geladen werden. Bitte Seite neu laden.', true); return; }
    const style = await baseStyle();
    try {
    map = new maplibregl.Map({
      container: 'map', style, bounds: [[5.6, 47.2], [15.2, 55.1]], fitBoundsOptions: { padding: pad(20) },
      attributionControl: false, dragRotate: false, pitchWithRotate: false, touchPitch: false, maxPitch: 0, cooperativeGestures: false
    });
    } catch (e) {
      // Ohne WebGL keine Karte – Suche und Liste funktionieren trotzdem
      map = null;
      const n = el('div', 'nomap'); n.append(el('b', null, 'Die Karte kann hier nicht angezeigt werden.'), el('span', null, 'Dein Browser hat die Grafikbeschleunigung (WebGL) abgeschaltet. Suche und Liste funktionieren trotzdem.'));
      $('map').append(n);
      await loadData(); net(); openFromUrl();
      return;
    }
    map.touchZoomRotate.disableRotation();
    map.addControl(new maplibregl.NavigationControl({ showCompass: false }), 'bottom-right');
    map.addControl(new maplibregl.AttributionControl({ compact: true, customAttribution: 'Listen: <a href="https://de.wikipedia.org/wiki/Liste_%C3%B6ffentlicher_B%C3%BCcherschr%C3%A4nke_in_Deutschland">Wikipedia</a> (CC BY-SA 4.0)' + (usingFallback ? ' · © <a href="https://www.bkg.bund.de">BKG</a> basemap.de' : '') }), 'bottom-right');
    map.on('style.load', addOverlay);
    // Fällt OpenFreeMap während der Nutzung aus, auf die amtliche Karte von basemap.de umschalten
    let tileErrors = 0;
    map.on('error', (e) => {
      if (usingFallback || !e.sourceId || e.sourceId === 'bs') return;
      if (++tileErrors >= 6) { usingFallback = true; map.setStyle(BKG_STYLE); }
    });
    map.on('click', 'bs-cluster', async (e) => {
      const f = e.features[0];
      const z = await map.getSource('bs').getClusterExpansionZoom(f.properties.cluster_id);
      map.easeTo({ center: f.geometry.coordinates, zoom: z + 0.3, padding: pad(), duration: 600 });
    });
    map.on('click', 'bs-pin', (e) => { const it = list[e.features[0].properties.i]; if (it) openItem(it, false); });
    for (const id of ['bs-cluster', 'bs-pin']) {
      map.on('mouseenter', id, () => { map.getCanvas().style.cursor = 'pointer'; });
      map.on('mouseleave', id, () => { map.getCanvas().style.cursor = ''; });
    }
    map.on('moveend', () => { clearTimeout(autoTimer); autoTimer = setTimeout(loadView, 600); });
    map.on('click', (e) => { if (!map.queryRenderedFeatures(e.point, { layers: ['bs-pin', 'bs-cluster', 'bs-sel'].filter((l) => map.getLayer(l)) }).length && mobile() && sheet !== 'peek') setSheet('peek'); });
    map.on('dragstart', () => { if (mobile() && sheet === 'full') setSheet('half'); });
    await loadData(); net();
    map.once('idle', openFromUrl);
  }
  const slugId = (k) => k.replace('/', '-').replace(':', '-').replace(',', '_');
  function openFromUrl() {
    const q = new URLSearchParams(location.search), m = location.pathname.match(/^\/s\/([^/]+)\/?$/);
    const id = q.get('s'), it = (id && items.get(id)) || (m && list.find((x) => slugId(x.id) === decodeURIComponent(m[1])));
    const bb = (q.get('bbox') || '').split(',').map(Number);
    if (!it && bb.length === 4 && bb.every(isFinite)) showBounds([[bb[1], bb[0]], [bb[3], bb[2]]], 15);
    if (it) openItem(it, true, true);
    else if (q.get('aktion') === 'naehe') locate();
    else if (q.get('aktion') === 'gemerkt') setMode('fav');
    else if (q.get('aktion') === 'neu') setMode('new');
  }
  init();
})();
