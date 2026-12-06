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
  const HEART = '<svg viewBox="0 0 64 56" aria-hidden="true"><path d="M30.5 52C19 42.5 3 33 3 18.5 3 9.5 10 3 18.5 3 24.5 3 28.5 6.5 30.5 11.5z"/><path d="M33.5 52C45 42.5 61 33 61 18.5 61 9.5 54 3 45.5 3 39.5 3 35.5 6.5 33.5 11.5z"/></svg>';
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

  /* ---------- Pins als Bild (Lesezeichen) ---------- */
  // Buchherz: zwei Seiten bilden ein Herz, die Spitze zeigt auf den Schrank
  function pinImage(isNewPin) {
    const W = 64, H = 60, c = document.createElement('canvas'); c.width = W; c.height = H;
    const x = c.getContext('2d'); x.translate(4, 2); x.scale(0.875, 0.875);
    const pages = [new Path2D('M30.5 52C19 42.5 3 33 3 18.5 3 9.5 10 3 18.5 3 24.5 3 28.5 6.5 30.5 11.5z'), new Path2D('M33.5 52C45 42.5 61 33 61 18.5 61 9.5 54 3 45.5 3 39.5 3 35.5 6.5 33.5 11.5z')];
    const ink = isNewPin ? '#E4572E' : '#1B2236';
    x.shadowColor = 'rgba(27,34,54,.35)'; x.shadowBlur = 5; x.shadowOffsetY = 2;
    x.fillStyle = '#F5C518'; for (const p of pages) x.fill(p);
    x.shadowColor = 'transparent';
    x.lineJoin = 'round'; x.lineWidth = isNewPin ? 5.5 : 4.5; x.strokeStyle = ink; for (const p of pages) x.stroke(p);
    x.lineCap = 'round'; x.lineWidth = 3.2;
    x.stroke(new Path2D('M12 20q8-3 15 0M11 28q8.5-3 16 0M37 20q7-3 15 0M37 28q7.5-3 16 0'));
    return x.getImageData(0, 0, W, H);
  }
  function labelFont() {
    const fonts = [...new Set(map.getStyle().layers.flatMap((l) => (l.layout && Array.isArray(l.layout['text-font']) && l.layout['text-font']) || []))];
    return [fonts.find((f) => /bold/i.test(f)) || fonts[0] || 'Noto Sans Regular'];
  }

  // Einheitliches Format: { id, lat, lon, t: { n, a, pl, ty, s, o, b, d, wc, bk, web, img, wp, osm, f } }
  const items = new Map();
  let list = [], pages = [], me = null, meMarker = null, onlyNew = false, pop = null;
  const isNew = (it) => !!it.t.f && it.t.f >= newSince;

  const geo = () => ({
    type: 'FeatureCollection',
    features: list.filter((it) => !onlyNew || isNew(it)).map((it) => ({ type: 'Feature', geometry: { type: 'Point', coordinates: [it.lon, it.lat] }, properties: { i: it.i, n: isNew(it) ? 1 : 0 } }))
  });
  function addOverlay() {
    if (!map.hasImage('pin')) map.addImage('pin', pinImage(false), { pixelRatio: 2 });
    if (!map.hasImage('pin-new')) map.addImage('pin-new', pinImage(true), { pixelRatio: 2 });
    if (!map.getSource('bs')) map.addSource('bs', { type: 'geojson', data: geo(), cluster: true, clusterRadius: 46, clusterMaxZoom: 13 });
    if (map.getLayer('bs-cluster')) return;
    map.addLayer({ id: 'bs-cluster', type: 'circle', source: 'bs', filter: ['has', 'point_count'],
      paint: { 'circle-color': '#1B2236', 'circle-radius': ['step', ['get', 'point_count'], 17, 100, 21, 1000, 25], 'circle-stroke-width': 3, 'circle-stroke-color': '#F5C518' } });
    map.addLayer({ id: 'bs-count', type: 'symbol', source: 'bs', filter: ['has', 'point_count'],
      layout: { 'text-field': ['to-string', ['get', 'point_count']], 'text-font': labelFont(), 'text-size': 13, 'text-allow-overlap': true, 'text-ignore-placement': true },
      paint: { 'text-color': '#F5C518' } });
    map.addLayer({ id: 'bs-pin', type: 'symbol', source: 'bs', filter: ['!', ['has', 'point_count']],
      layout: { 'icon-image': ['case', ['==', ['get', 'n'], 1], 'pin-new', 'pin'], 'icon-anchor': 'bottom', 'icon-allow-overlap': true, 'icon-size': ['interpolate', ['linear'], ['zoom'], 9, 0.75, 14, 1] } });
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
  }

  /* ---------- Daten ---------- */
  async function loadData() {
    setProgress(.1);
    try {
      const res = await fetch('data/bookcases.json', { cache: 'no-cache' });
      if (!res.ok) throw new Error('HTTP ' + res.status);
      const j = await res.json();
      pages = j.pages || [];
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
  function title(it) { return it.t.n || (it.t.ty && it.t.pl ? `${it.t.ty} ${it.t.pl}` : 'Öffentlicher Bücherschrank'); }
  function subline(it) { return it.t.a || it.t.pl || 'Ohne Adressangabe'; }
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
    if (t.wp != null && pages[t.wp]) src.append(link(wpUrl(t.wp), null, 'Wikipedia'));
    if (t.wp != null && t.osm) src.append(' · ');
    if (t.osm) src.append(link('https://www.openstreetmap.org/' + t.osm, null, 'OpenStreetMap'));
    if (t.f) src.append(` · neu seit ${fmtDate(t.f)}`);
    inner.append(src);
    box.append(inner);
    return box;
  }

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

  function openItem(it, zoomIn) {
    if (!map) { window.open(gmaps(it), '_blank', 'noopener'); return; }
    if (mobile()) togglePanel(true);
    const h = map.getContainer().clientHeight, c = covered();
    const top = Math.round(Math.min(380, Math.max(0, (h - c.bottom) * 0.62)));
    map.easeTo({ center: [it.lon, it.lat], zoom: zoomIn ? Math.max(map.getZoom(), 15) : map.getZoom(), padding: { left: c.left, bottom: c.bottom, top, right: 0 }, duration: zoomIn ? 900 : 450 });
    if (pop) pop.remove();
    pop = new maplibregl.Popup({ maxWidth: '310px', offset: [0, -30], focusAfterOpen: false, closeButton: true })
      .setLngLat([it.lon, it.lat]).setDOMContent(popup(it)).addTo(map);
  }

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
    nm.innerHTML = HEART; nm.append(tx);
    nm.addEventListener('click', () => focusItem(it));
    const go = link(gmaps(it), 'go-sm'); go.append(ic('route')); go.setAttribute('aria-label', 'Route zu ' + title(it)); go.title = 'Route planen';
    li.append(nm, el('span', 'dist', right), go);
    return li;
  }

  function renderNear() {
    if (onlyNew) return renderNew();
    const list = [...items.values()].map((it) => ({ it, d: dist(me, it) })).sort((a, b) => a.d - b.d).slice(0, 15);
    nearEl.replaceChildren(...list.map(({ it, d }) => listItem(it, fmtKm(d))));
  }

  function renderNew() {
    const list = [...items.values()].filter(isNew).sort((a, b) => b.t.f.localeCompare(a.t.f) || (me ? dist(me, a) - dist(me, b) : 0)).slice(0, 50);
    nearEl.replaceChildren(...list.map((it) => listItem(it, me ? fmtKm(dist(me, it)) : fmtDate(it.t.f))));
    setStatus(list.length ? `Neu in den letzten ${NEW_DAYS} Tagen:` : 'Keine neuen Bücherschränke in den letzten Wochen.');
  }

  $('newChip').addEventListener('click', () => {
    onlyNew = !onlyNew;
    $('newChip').setAttribute('aria-pressed', String(onlyNew));
    refresh();
    if (onlyNew) renderNew(); else if (me) { renderNear(); setStatus('Die nächsten Bücherschränke:'); } else { nearEl.replaceChildren(); setStatus(`${nf.format(items.size)} Bücherschränke.`); }
  });

  function focusItem(it) { openItem(it, true); }

  function setMe(p, label) {
    me = p;
    if (!map) { /* keine Karte */ } else if (meMarker) meMarker.setLngLat([me.lon, me.lat]);
    else { const d = el('div', 'me'); d.append(el('span')); d.title = 'Du bist hier'; meMarker = new maplibregl.Marker({ element: d }).setLngLat([me.lon, me.lat]).addTo(map); }
    renderNear();
    if (!onlyNew) setStatus(label);
  }

  $('locate').addEventListener('click', () => {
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
  });

  /* ---------- Ortssuche (Nominatim) ---------- */
  $('search').addEventListener('submit', async (ev) => {
    ev.preventDefault();
    const q = $('q').value.trim(); if (!q) return;
    setStatus(`Suche „${q}“ …`);
    try {
      const res = await fetch('https://nominatim.openstreetmap.org/search?format=jsonv2&limit=1&countrycodes=de,at,ch&accept-language=de&q=' + encodeURIComponent(q));
      const [hit] = await res.json();
      if (!hit) { setStatus(`„${q}“ wurde nicht gefunden.`, true); return; }
      const bb = hit.boundingbox.map(Number);
      showBounds([[bb[0], bb[2]], [bb[1], bb[3]]], 15);
      setMe({ lat: Number(hit.lat), lon: Number(hit.lon) }, `Nächste Bücherschränke bei ${hit.display_name.split(',').slice(0, 2).join(',')}:`);
      $('q').blur();
    } catch (e) { setStatus('Die Suche ist gerade nicht erreichbar.', true); }
  });

  /* ---------- Bottom-Sheet am Handy ---------- */
  const panel = $('panel'), grip = $('grip');
  function togglePanel(collapse) {
    const c = collapse ?? !panel.classList.contains('collapsed');
    panel.classList.toggle('collapsed', c); grip.setAttribute('aria-expanded', String(!c));
  }
  grip.addEventListener('click', () => togglePanel());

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
      loadData();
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
    loadData();
  }
  init();
})();
