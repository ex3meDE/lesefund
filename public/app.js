// Bücherschränke – Karte aller öffentlichen Bücherschränke
// Daten: /data/bookcases.json (täglich aus Wikipedia + OpenStreetMap, siehe scripts/update-data.mjs)
// Fallback ohne Datei: live aus OpenStreetMap (Overpass)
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
  const BOOKMARK = '<svg viewBox="0 0 32 40" aria-hidden="true"><path d="M5 2.5h22a2.5 2.5 0 0 1 2.5 2.5v32.2L16 28.6 2.5 37.2V5A2.5 2.5 0 0 1 5 2.5z"/><circle cx="16" cy="14" r="4.6"/></svg>';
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

  if (!window.L) { setStatus('Die Karte konnte nicht geladen werden. Bitte Seite neu laden.', true); return; }

  /* ---------- Karte ---------- */
  const map = L.map('map', { zoomControl: false, worldCopyJump: true }).setView([51.16, 10.45], 6);
  L.control.zoom({ position: 'bottomright' }).addTo(map);
  L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
    maxZoom: 19,
    attribution: '© <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>-Mitwirkende · Listen: <a href="https://de.wikipedia.org/wiki/Liste_%C3%B6ffentlicher_B%C3%BCcherschr%C3%A4nke_in_Deutschland">Wikipedia</a> (CC BY-SA 4.0)'
  }).addTo(map);

  const mkIcon = (isNew) => L.divIcon({ className: 'pin' + (isNew ? ' new' : ''), html: BOOKMARK, iconSize: [26, 33], iconAnchor: [13, 32], popupAnchor: [0, -30] });
  const pinIcon = mkIcon(false), newIcon = mkIcon(true);
  const meIcon = L.divIcon({ className: 'me', html: '<span></span>', iconSize: [18, 18] });
  const cluster = L.markerClusterGroup({
    chunkedLoading: true, showCoverageOnHover: false, maxClusterRadius: 55, spiderfyOnMaxZoom: true,
    iconCreateFunction: (c) => {
      const n = c.getChildCount();
      return L.divIcon({ className: 'cl' + (n >= 100 ? ' big' : ''), html: `<span>${n >= 1000 ? (Math.round(n / 100) / 10).toString().replace('.', ',') + ' T' : n}</span>`, iconSize: [50, 50] });
    }
  });
  map.addLayer(cluster);

  // Infobox nicht hinter der Liste verstecken: links Platz fürs Panel lassen (am Handy unten fürs Bottom-Sheet)
  const popupOpts = () => {
    const wide = !matchMedia('(max-width: 760px)').matches;
    return { maxWidth: 300, autoPanPaddingTopLeft: [wide ? $('panel').getBoundingClientRect().right + 16 : 12, 16], autoPanPaddingBottomRight: [16, 24] };
  };

  // Einheitliches Format: { id, lat, lon, t: { n, a, pl, ty, s, o, b, d, wc, bk, web, img, wp, osm, f } }
  const items = new Map();
  let pages = [], me = null, meMarker = null, onlyNew = false;
  const isNew = (it) => !!it.t.f && it.t.f >= newSince;

  function addItems(list) {
    const fresh = [];
    for (const it of list) {
      if (items.has(it.id)) continue;
      it.marker = L.marker([it.lat, it.lon], { icon: isNew(it) ? newIcon : pinIcon, title: title(it) }).bindPopup(() => popup(it), popupOpts());
      items.set(it.id, it); fresh.push(it.marker);
    }
    cluster.addLayers(fresh);
    updateCount();
    return fresh.length;
  }
  function updateCount() {
    countEl.textContent = nf.format(items.size) + ' Schränke';
    countEl.title = nf.format(items.size) + ' Bücherschränke auf der Karte';
    const n = [...items.values()].filter(isNew).length;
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
      // Ohne Datendatei (z. B. lokal): sichtbaren Ausschnitt live aus OpenStreetMap laden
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
    if (!live || map.getZoom() < 11 || loadedBoxes.some((x) => x.contains(map.getBounds()))) return;
    const b = map.getBounds().pad(0.2);
    setStatus('Lade Bücherschränke in diesem Ausschnitt …'); setProgress(.1);
    try {
      const n = addItems(fromOsm(await overpass(qBox([b.getSouth(), b.getWest(), b.getNorth(), b.getEast()].map((v) => v.toFixed(5)).join(',')))));
      loadedBoxes.push(b);
      setStatus(n ? `${n} Bücherschränke in diesem Ausschnitt geladen.` : 'Hier sind keine Bücherschränke eingetragen.');
      if (me) renderNear();
    } catch (e) { setStatus('Ausschnitt gerade nicht abrufbar (Server ausgelastet). Verschieb die Karte, um es erneut zu versuchen.', true); }
    setProgress(1);
  }
  map.on('moveend', () => { clearTimeout(autoTimer); autoTimer = setTimeout(loadView, 600); });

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
  function covered() {
    const p = $('panel'), r = p.getBoundingClientRect(), m = $('map').getBoundingClientRect();
    if (matchMedia('(max-width: 760px)').matches) return { left: 0, bottom: Math.max(0, m.bottom - r.top) };
    return { left: Math.max(0, r.right - m.left), bottom: 0 };
  }
  function showPoint(latlng, zoom) {
    const c = covered();
    map.setView(latlng, zoom, { animate: false });
    map.panBy([-c.left / 2, c.bottom / 2], { animate: false });
  }
  function showBounds(bounds, maxZoom) {
    const c = covered();
    map.fitBounds(bounds, { maxZoom, paddingTopLeft: [c.left + 16, 16], paddingBottomRight: [16, c.bottom + 16] });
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
    nm.innerHTML = BOOKMARK; nm.append(tx);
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
    cluster.clearLayers();
    cluster.addLayers([...items.values()].filter((it) => !onlyNew || isNew(it)).map((it) => it.marker));
    if (onlyNew) renderNew(); else if (me) { renderNear(); setStatus('Die nächsten Bücherschränke:'); } else { nearEl.replaceChildren(); setStatus(`${nf.format(items.size)} Bücherschränke.`); }
  });

  function focusItem(it) {
    if (matchMedia('(max-width: 760px)').matches) togglePanel(true);
    cluster.zoomToShowLayer(it.marker, () => it.marker.openPopup());
  }

  function setMe(p, label) {
    me = p;
    if (meMarker) meMarker.setLatLng([me.lat, me.lon]);
    else meMarker = L.marker([me.lat, me.lon], { icon: meIcon, title: 'Du bist hier', zIndexOffset: 1000, keyboard: false, interactive: false }).addTo(map);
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
  map.on('popupopen', () => { if (matchMedia('(max-width: 760px)').matches) togglePanel(true); });

  loadData();
})();
