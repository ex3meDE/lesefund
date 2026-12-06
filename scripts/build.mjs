// Erzeugt beim Deploy die statischen Seiten: Stadt- und Regionsseiten, Teilen-Seiten je Schrank (/s/…),
// Impressum, Datenschutz, sitemap.xml, robots.txt und status.json. Nichts davon wird ins Repo eingecheckt.
import fs from 'node:fs/promises';

const SITE = (process.env.SITE_URL || 'https://lesefund.kowalski.dev').replace(/\/$/, '');
const OUT = 'public';
const data = JSON.parse(await fs.readFile('public/data/bookcases.json', 'utf8'));
let places = [];
try { places = JSON.parse(await fs.readFile('data/orte.json', 'utf8')).items || []; } catch { console.warn('⚠️  data/orte.json fehlt – Städte nur aus Adressen'); }
const tpl = await fs.readFile('public/index.html', 'utf8');

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const slug = (s) => String(s).toLowerCase().replace(/ä/g, 'ae').replace(/ö/g, 'oe').replace(/ü/g, 'ue').replace(/ß/g, 'ss').normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
export const slugId = (k) => k.replace('/', '-').replace(':', '-').replace(',', '_');
const nf = new Intl.NumberFormat('de-DE');
const write = async (path, content) => { await fs.mkdir(`${OUT}/${path}`.split('/').slice(0, -1).join('/'), { recursive: true }); await fs.writeFile(`${OUT}/${path}`, content); };
const title = (t) => t.n || (t.ty && t.pl ? `${t.ty} ${t.pl}` : t.pl ? `Bücherschrank in ${t.pl}` : 'Öffentlicher Bücherschrank');
const imgUrl = (f, w) => 'https://de.wikipedia.org/wiki/Spezial:Dateipfad/' + encodeURIComponent(f) + '?width=' + w;
const items = data.items.map(([k, lat, lon, t]) => ({ k, lat, lon, t, s: slugId(k) }));

// Alte erzeugte Seiten wegräumen
for (const d of ['s', 'stadt', 'region', 'orte', 'impressum', 'datenschutz']) await fs.rm(`${OUT}/${d}`, { recursive: true, force: true });

/* ---------- Stadt je Schrank ---------- */
function dist(a, b) { const R = 6371e3, r = Math.PI / 180, dLat = (b[1] - a.lat) * r, dLon = (b[2] - a.lon) * r; const x = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * r) * Math.cos(b[1] * r) * Math.sin(dLon / 2) ** 2; return 2 * R * Math.asin(Math.sqrt(x)); }
const grid = new Map(); for (const p of places) { if (p[3] !== 1 && p[3] !== 0) continue; /* nur Städte, keine Dörfer/Ortsteile */ const g = Math.floor(p[1] * 10) + ':' + Math.floor(p[2] * 10); if (!grid.has(g)) grid.set(g, []); grid.get(g).push(p); }
function nearestPlace(it) {
  let best = null, bd = Infinity; const la = Math.floor(it.lat * 10), lo = Math.floor(it.lon * 10);
  for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) for (const p of grid.get((la + i) + ':' + (lo + j)) || []) {
    const d = dist(it, p), max = p[3] ? 12000 : 5000;   // Großstadt 12 km, Stadt 5 km
    if (d < max && d < bd) { bd = d; best = p; }
  }
  return best;
}
for (const it of items) {
  const p = nearestPlace(it), m = (it.t.a || '').match(/\b\d{5}\s+([A-ZÄÖÜ][^,()/]+?)(?:\s*[-–(,]|$)/);
  it.city = p ? p[0] : (m && m[1].trim()) || '';
  it.cityKey = p ? `${p[0]}|${p[1]},${p[2]}` : it.city;
}

/* ---------- Seitengerüst ---------- */
const shell = ({ title: tt, desc, path, body, image, robots }) => `<!DOCTYPE html>
<html lang="de">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<title>${esc(tt)}</title>
<meta name="description" content="${esc(desc)}">
${robots ? `<meta name="robots" content="${robots}">` : ''}
<link rel="canonical" href="${SITE}${path}">
<meta property="og:type" content="website"><meta property="og:site_name" content="Lesefund">
<meta property="og:title" content="${esc(tt)}"><meta property="og:description" content="${esc(desc)}">
<meta property="og:url" content="${SITE}${path}"><meta property="og:image" content="${esc(image || SITE + '/og.png')}">
<meta name="twitter:card" content="summary_large_image">
<meta name="theme-color" content="#1B2236">
<link rel="icon" href="/favicon.svg" type="image/svg+xml"><link rel="manifest" href="/manifest.webmanifest"><link rel="apple-touch-icon" href="/icons/apple-touch-icon.png">
<link rel="stylesheet" href="/fonts.css"><link rel="stylesheet" href="/site.css"><link rel="stylesheet" href="/page.css">
<script src="/theme.js"></script>
</head>
<body class="page">
<header class="bar"><a class="brand" href="/" aria-label="Lesefund – zur Karte">${tpl.match(/<svg class="mark"[\s\S]*?<\/svg>/)[0]}<span class="word">lese<i>fund</i></span></a><span class="tag">Bücherschränke finden</span><div class="bar-r"><a class="count" href="/">Zur Karte</a></div></header>
<div class="shelf" aria-hidden="true"></div>
<main class="doc">
${body}
</main>
<footer class="pfoot"><a href="/">Karte</a> · <a href="/orte/">Alle Orte</a> · <a href="/impressum/">Impressum</a> · <a href="/datenschutz/">Datenschutz</a><br>Daten: <a href="https://de.wikipedia.org/wiki/Liste_%C3%B6ffentlicher_B%C3%BCcherschr%C3%A4nke_in_Deutschland">Wikipedia</a> (CC BY-SA 4.0), <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> (ODbL), offene Daten über <a href="https://www.govdata.de">GovData</a>, Ortsnamen: <a href="https://www.geonames.org">GeoNames</a> (CC BY 4.0) · Stand ${esc(data.updated.split('-').reverse().join('.'))}</footer>
</body>
</html>
`;

const row = (it) => `<li><a href="/s/${esc(it.s)}/"><b>${esc(title(it.t))}</b><small>${esc(it.t.a || it.t.pl || '')}${it.t.o === '24/7' ? ' · rund um die Uhr' : ''}</small></a></li>`;
const bboxOf = (list) => { const la = list.map((i) => i.lat), lo = list.map((i) => i.lon); return [Math.min(...lo), Math.min(...la), Math.max(...lo), Math.max(...la)].map((x) => x.toFixed(4)).join(','); };
const listPage = (where, list, path) => shell({
  title: `${nf.format(list.length)} Bücherschränke ${where} – Lesefund`,
  desc: `Alle ${nf.format(list.length)} öffentlichen Bücherschränke ${where} mit Adresse, Öffnungszeiten und Route. Bücher kostenlos tauschen – laufend aktualisiert.`,
  path,
  image: (list.find((i) => i.t.img) || {}).t?.img ? imgUrl(list.find((i) => i.t.img).t.img, 1200) : null,
  body: `<p class="crumbs"><a href="/orte/">Alle Orte</a></p>
<h1>Bücherschränke ${esc(where)}</h1>
<p class="lede">${nf.format(list.length)} offene Bücherschränke, Tauschregale und Bücherboxen. Nimm ein Buch mit, stell eins rein – kostenlos, ohne Anmeldung.</p>
<p><a class="btn primary" href="/?bbox=${bboxOf(list)}">Auf der Karte ansehen</a></p>
<ol class="plist">${list.sort((a, b) => title(a.t).localeCompare(title(b.t), 'de')).map(row).join('')}</ol>`
});

/* ---------- Stadtseiten (ab 3 Schränken) ---------- */
// Gleichnamige Orte (Fürth, Hamm, Brühl …) getrennt halten und mit Region unterscheiden
const byKey = new Map();
for (const it of items) if (it.city) { if (!byKey.has(it.cityKey)) byKey.set(it.cityKey, []); byKey.get(it.cityKey).push(it); }
const big = [...byKey.values()].filter((l) => l.length >= 3);
const nameCount = {}; for (const l of big) nameCount[l[0].city] = (nameCount[l[0].city] || 0) + 1;
const regionOf = (l) => { const c = {}; for (const it of l) if (it.t.wp != null) c[it.t.wp] = (c[it.t.wp] || 0) + 1; const top = Object.entries(c).sort((a, b) => b[1] - a[1])[0]; return top ? data.pages[top[0]].replace(/^Liste öffentlicher Bücherschränke (in |im )?(der |dem )?/, '').replace(/^Landkreis /, 'Kreis ') : ''; };
const used = new Set();
const cities = big.map((l) => {
  let name = l[0].city;
  if (nameCount[name] > 1) { const r = regionOf(l); name = r && r !== name ? `${name} (${r})` : name; }
  while (used.has(slug(name))) name += ' ·';
  used.add(slug(name));
  for (const it of l) it.city = name;
  return [name, l];
}).sort((a, b) => a[0].localeCompare(b[0], 'de'));
for (const [name, list] of cities) await write(`stadt/${slug(name)}/index.html`, listPage('in ' + name, list, `/stadt/${slug(name)}/`));

/* ---------- Regionsseiten (je Wikipedia-Liste) ---------- */
const regions = data.pages.map((p, i) => [p.replace(/^Liste öffentlicher Bücherschränke /, '').replace(/^(in|im) (der )?/, ''), p, items.filter((it) => it.t.wp === i)]).filter(([, , l]) => l.length);
for (const [name, page, list] of regions) await write(`region/${slug(name)}/index.html`, listPage(page.replace(/^Liste öffentlicher Bücherschränke /, ''), list, `/region/${slug(name)}/`));

/* ---------- Übersicht aller Orte ---------- */
await write('orte/index.html', shell({
  title: 'Bücherschränke nach Orten – Lesefund',
  desc: `${nf.format(items.length)} öffentliche Bücherschränke in ${nf.format(cities.length)} Städten und Orten in Deutschland.`,
  path: '/orte/',
  body: `<h1>Bücherschränke nach Orten</h1>
<p class="lede">${nf.format(items.length)} Bücherschränke in Deutschland, sortiert nach Städten und Regionen.</p>
<h2>Bundesländer, Kreise und Städte</h2>
<ul class="chips-list">${regions.map(([name, page, l]) => `<li><a href="/region/${slug(name)}/">${esc(page.replace(/^Liste öffentlicher Bücherschränke (in |im )?(der )?/, ''))} <span>${l.length}</span></a></li>`).join('')}</ul>
<h2>Städte und Orte</h2>
<ul class="chips-list">${cities.map(([name, l]) => `<li><a href="/stadt/${slug(name)}/">${esc(name)} <span>${l.length}</span></a></li>`).join('')}</ul>`
}));

/* ---------- Teilen-Seiten je Schrank: Vorschau in WhatsApp & Co., öffnen die App ---------- */
for (const it of items) {
  const t = it.t, tl = title(t), tt = `${tl}${/b[üu]cher/i.test(tl) ? '' : ' – Bücherschrank'}${it.city && !tl.includes(it.city.replace(/ \(.*$/, '')) ? ' in ' + it.city : ''}`;
  const desc = [t.a, t.o === '24/7' ? 'Rund um die Uhr geöffnet' : t.o ? 'Geöffnet: ' + t.o : '', 'Bücher kostenlos tauschen – mit Route und Karte auf Lesefund.'].filter(Boolean).join(' · ');
  const img = t.img ? imgUrl(t.img, 1200) : SITE + '/og.png', app = '/?s=' + encodeURIComponent(it.k);
  // Schlanke Seite: Vorschau für WhatsApp & Co., Menschen landen sofort in der App
  await write(`s/${it.s}/index.html`, `<!DOCTYPE html><html lang="de"><head><meta charset="utf-8">
<title>${esc(tt)}</title><meta name="description" content="${esc(desc)}"><meta name="robots" content="noindex, follow">
<meta property="og:type" content="place"><meta property="og:site_name" content="Lesefund"><meta property="og:locale" content="de_DE">
<meta property="og:title" content="${esc(tt)}"><meta property="og:description" content="${esc(desc)}">
<meta property="og:url" content="${SITE}/s/${esc(it.s)}/"><meta property="og:image" content="${esc(img)}"><meta name="twitter:card" content="summary_large_image">
<meta name="theme-color" content="#1B2236"><link rel="icon" href="/favicon.svg" type="image/svg+xml">
<meta http-equiv="refresh" content="0; url=${esc(app)}"><script src="/go.js"></script>
</head><body><a href="${esc(app)}">${esc(title(t))} in Lesefund öffnen</a></body></html>
`);
}

/* ---------- 404 ---------- */
await write('404.html', shell({ title: 'Seite nicht gefunden – Lesefund', desc: 'Diese Seite gibt es nicht.', path: '/404.html', robots: 'noindex', body: `<h1>Hier steht kein Buch.</h1>
<p class="lede">Diese Seite gibt es nicht (mehr). Vielleicht wurde der Schrank umbenannt oder die Adresse ist falsch.</p>
<p><a class="btn primary" href="/">Zur Karte</a> oder <a href="/orte/">alle Orte ansehen</a></p>` }));

/* ---------- Impressum und Datenschutz ---------- */
const name = process.env.IMPRESSUM_NAME?.trim(), addr = process.env.IMPRESSUM_ANSCHRIFT?.trim(), mail = process.env.IMPRESSUM_EMAIL?.trim();
const contact = name && addr && mail
  ? `<p>${esc(name)}<br>${esc(addr).replace(/\s*(\\n|\n|;)\s*/g, '<br>')}</p><p>E-Mail: <a href="mailto:${esc(mail)}">${esc(mail)}</a></p>`
  : '<p class="todo">Die Angaben werden gerade ergänzt.</p>';
await write('impressum/index.html', shell({ title: 'Impressum – Lesefund', desc: 'Impressum von Lesefund.', path: '/impressum/', robots: 'noindex', body: `<h1>Impressum</h1>
<h2>Angaben gemäß § 5 DDG</h2>${contact}
<h2>Verantwortlich für den Inhalt</h2><p>${esc(name || 'siehe oben')}</p>
<h2>Daten und Haftung</h2><p>Lesefund zeigt Bücherschränke aus offenen Quellen: den Wikipedia-Listen öffentlicher Bücherschränke (CC BY-SA 4.0), OpenStreetMap (ODbL) und offenen Daten von Städten und Ländern (Lizenz jeweils beim Schrank). Ortsnamen für Schränke ohne Adresse stammen aus OpenStreetMap und <a href="https://www.geonames.org">GeoNames</a> (CC BY 4.0). Die Angaben werden regelmäßig abgeglichen, können aber unvollständig oder veraltet sein. Für Inhalte verlinkter Seiten sind deren Betreiber verantwortlich.</p>
<p>Die Karte stammt von <a href="https://openfreemap.org">OpenFreeMap</a> auf Basis von OpenStreetMap, ersatzweise von <a href="https://basemap.de">basemap.de</a> (© BKG).</p>` }));

await write('datenschutz/index.html', shell({ title: 'Datenschutz – Lesefund', desc: 'Datenschutzerklärung von Lesefund.', path: '/datenschutz/', robots: 'noindex', body: `<h1>Datenschutz</h1>
<p class="lede">Kurz gesagt: Lesefund braucht kein Konto, setzt keine Cookies und verfolgt dich nicht. Deine Merkliste, Stempel und Einstellungen bleiben auf deinem Gerät.</p>
<h2>Verantwortlich</h2>${contact}
<h2>Aufruf der Seite</h2><p>Lesefund wird über Cloudflare (Cloudflare, Inc., USA) ausgeliefert. Beim Aufruf werden technisch notwendige Daten wie IP-Adresse, Zeitpunkt und aufgerufene Adresse verarbeitet, um die Seite auszuliefern und vor Angriffen zu schützen (Art. 6 Abs. 1 lit. f DSGVO). Cloudflare ist unter dem EU-US Data Privacy Framework zertifiziert.</p>
<h2>Karte</h2><p>Die Kartenbilder lädt dein Browser direkt von OpenFreeMap (tiles.openfreemap.org), ersatzweise von basemap.de (Bundesamt für Kartographie und Geodäsie). Dabei wird deine IP-Adresse an diese Dienste übermittelt. OpenFreeMap verwendet nach eigenen Angaben keine Cookies und kein Tracking.</p>
<h2>Standort</h2><p>„In meiner Nähe“ fragt deinen Standort nur nach deiner Zustimmung ab. Er wird ausschließlich in deinem Browser verwendet, um Entfernungen zu berechnen, und nicht an uns gesendet – außer du abonnierst Benachrichtigungen (siehe unten).</p>
<h2>Ortssuche</h2><p>Suchbegriffe werden an Nominatim der OpenStreetMap Foundation (Vereinigtes Königreich) gesendet, um Orte zu finden. Dabei wird deine IP-Adresse übermittelt.</p>
<h2>Fotos</h2><p>Fotos von Bücherschränken lädt dein Browser von Wikimedia Commons (Wikimedia Foundation, USA).</p>
<h2>„Gibt es nicht mehr?“ melden</h2><p>Wenn du einen Schrank meldest, sendet dein Browser den Text der Meldung und den Standort des Schranks als öffentlichen, anonymen Hinweis an OpenStreetMap (OpenStreetMap Foundation). Der Hinweis ist für alle sichtbar; dein Name wird nicht übermittelt, deine IP-Adresse schon. Schreibe deshalb keine persönlichen Daten in den Hinweis.</p>
<h2>Benachrichtigungen</h2><p>Wenn du „Neu in deiner Nähe“ einschaltest, speichern wir die technische Adresse deines Browsers für Push-Nachrichten, einen gerundeten Standort (ca. 1 km genau) und den gewählten Umkreis bei Cloudflare. Damit benachrichtigen wir dich über neue Bücherschränke in diesem Umkreis. Du kannst das jederzeit in der App ausschalten; dann werden die Daten gelöscht. Die Nachricht selbst stellt der Push-Dienst deines Browsers zu (z. B. Google, Apple oder Mozilla).</p>
<h2>Auf deinem Gerät</h2><p>Merkliste, Stempelheft, ausgeblendete Schränke, Hell/Dunkel und gespeicherte Daten für die Offline-Nutzung liegen nur im Speicher deines Browsers und werden nicht übertragen. Du kannst sie über die Browser-Einstellungen löschen.</p>
<h2>Route</h2><p>„Route planen“ öffnet Google Maps. Ab dann gilt die Datenschutzerklärung von Google.</p>
<h2>Deine Rechte</h2><p>Du hast das Recht auf Auskunft, Berichtigung, Löschung, Einschränkung der Verarbeitung, Datenübertragbarkeit und Widerspruch sowie das Recht, dich bei einer Datenschutz-Aufsichtsbehörde zu beschweren.</p>` }));

/* ---------- sitemap.xml, robots.txt, status.json ---------- */
const urls = ['/', '/orte/', ...regions.map(([n]) => `/region/${slug(n)}/`), ...cities.map(([n]) => `/stadt/${slug(n)}/`)];
await write('sitemap.xml', `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls.map((u) => `<url><loc>${SITE}${u}</loc><lastmod>${data.updated}</lastmod></url>`).join('\n')}\n</urlset>\n`);
await write('robots.txt', `User-agent: *\nAllow: /\nDisallow: /s/\nSitemap: ${SITE}/sitemap.xml\n`);
await write('status.json', JSON.stringify({ ok: true, updated: data.updated, items: items.length, sources: data.sources }) + '\n');

console.log(`✔ ${cities.length} Stadtseiten, ${regions.length} Regionsseiten, ${items.length} Teilen-Seiten, Impressum${name ? '' : ' (ohne Angaben – Repo-Variablen IMPRESSUM_* setzen)'}, Datenschutz, Sitemap (${urls.length} Adressen)`);
