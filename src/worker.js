// Lesefund Worker: liefert die statische App aus und kümmert sich um „Neu in deiner Nähe“ (Web Push).
//
// - Schlüssel (VAPID) erzeugt der Worker beim ersten Bedarf selbst und legt sie im KV „lesefund-push“ ab.
// - Anmeldungen: KV-Schlüssel "sub:<hash>", Daten in den Metadaten (Endpunkt, gerundeter Standort, Umkreis).
// - Alle 3 Stunden (nach dem Datenabgleich) schaut der Worker in /data/changes.json nach neuen Schränken
//   und schickt jedem, in dessen Umkreis einer liegt, eine leere Push-Nachricht. Was genau neu ist, holt sich
//   der Service Worker im Browser selbst – so verlassen keine Inhalte den Server und es braucht keine Verschlüsselung.

const PUSH_HOSTS = /(^|\.)(fcm\.googleapis\.com|push\.services\.mozilla\.com|push\.apple\.com|notify\.windows\.com)$/;
const SUBJECT = 'https://lesefund.kowalski.dev';

const json = (data, status = 200) => new Response(JSON.stringify(data), { status, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' } });
const b64u = (buf) => btoa(String.fromCharCode(...new Uint8Array(buf))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const unb64u = (s) => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((s.length + 3) % 4)), (c) => c.charCodeAt(0));
const enc = new TextEncoder();

async function hash(s) { return b64u(await crypto.subtle.digest('SHA-256', enc.encode(s))).slice(0, 32); }

function km(a, b) {
  const r = Math.PI / 180, dLat = (b.lat - a.lat) * r, dLon = (b.lon - a.lon) * r;
  const x = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * r) * Math.cos(b.lat * r) * Math.sin(dLon / 2) ** 2;
  return 12742 * Math.asin(Math.sqrt(x));
}

// VAPID-Schlüssel: einmal erzeugen, dann aus dem KV
async function vapid(env) {
  let v = await env.PUSH.get('vapid', 'json');
  if (!v) {
    const kp = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
    const jwk = await crypto.subtle.exportKey('jwk', kp.privateKey);
    const pub = await crypto.subtle.exportKey('raw', kp.publicKey);
    v = { jwk, pub: b64u(pub) };
    await env.PUSH.put('vapid', JSON.stringify(v));
  }
  return v;
}

async function vapidHeader(env, endpoint) {
  const v = await vapid(env);
  const key = await crypto.subtle.importKey('jwk', v.jwk, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign']);
  const head = b64u(enc.encode(JSON.stringify({ typ: 'JWT', alg: 'ES256' })));
  const body = b64u(enc.encode(JSON.stringify({ aud: new URL(endpoint).origin, exp: Math.floor(Date.now() / 1000) + 12 * 3600, sub: SUBJECT })));
  const sig = await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, key, enc.encode(head + '.' + body));
  return `vapid t=${head}.${body}.${b64u(sig)}, k=${v.pub}`;
}

function validEndpoint(e) {
  try { const u = new URL(e); return u.protocol === 'https:' && PUSH_HOSTS.test(u.hostname) && e.length < 1000; } catch (err) { return false; }
}

async function subscribe(req, env) {
  let b; try { b = await req.json(); } catch (e) { return json({ error: 'Ungültige Anfrage' }, 400); }
  const lat = +b.lat, lon = +b.lon, r = Math.min(25, Math.max(1, Math.round(+b.r || 5)));
  if (!validEndpoint(b.endpoint) || !(lat >= 47 && lat <= 55.2 && lon >= 5.5 && lon <= 15.5)) return json({ error: 'Ungültige Anfrage' }, 400);
  const meta = { e: b.endpoint, lat: Math.round(lat * 100) / 100, lon: Math.round(lon * 100) / 100, r };
  await env.PUSH.put('sub:' + await hash(b.endpoint), String(Date.now()), { metadata: meta });
  return json({ ok: true, lat: meta.lat, lon: meta.lon, r });
}

async function unsubscribe(req, env) {
  let b; try { b = await req.json(); } catch (e) { return json({ error: 'Ungültige Anfrage' }, 400); }
  if (typeof b.endpoint !== 'string') return json({ error: 'Ungültige Anfrage' }, 400);
  await env.PUSH.delete('sub:' + await hash(b.endpoint));
  return json({ ok: true });
}

async function* subscriptions(env) {
  let cursor;
  do {
    const page = await env.PUSH.list({ prefix: 'sub:', cursor });
    for (const k of page.keys) if (k.metadata) yield { key: k.name, ...k.metadata };
    cursor = page.list_complete ? null : page.cursor;
  } while (cursor);
}

async function send(env, s) {
  const res = await fetch(s.e, { method: 'POST', headers: { Authorization: await vapidHeader(env, s.e), TTL: '86400', Urgency: 'normal', 'Content-Length': '0' } });
  if (res.status === 404 || res.status === 410) await env.PUSH.delete(s.key);   // Abo abgelaufen
  return res.ok;
}

// Neue Schränke aus changes.json, die noch nicht gemeldet wurden
async function notifyNew(env, origin) {
  const res = await env.ASSETS.fetch(new Request(origin + '/data/changes.json'));
  if (!res.ok) return { error: 'changes.json fehlt' };
  const chg = await res.json();
  const fresh = chg.slice(0, 10).flatMap((c) => c.added || []);
  const old = await env.PUSH.get('seen', 'json');
  if (!old) { await env.PUSH.put('seen', JSON.stringify(fresh.map((a) => a.k).slice(0, 500))); return { hinweis: 'Erster Lauf: Stand gemerkt' }; }
  const seen = new Set(old);
  const todo = fresh.filter((a) => !seen.has(a.k));
  if (!todo.length) return { neu: 0, gesendet: 0 };
  await env.PUSH.put('seen', JSON.stringify(fresh.map((a) => a.k).slice(0, 500)));
  let sent = 0;
  for await (const s of subscriptions(env)) {
    if (!todo.some((a) => km(s, a) <= s.r + 1)) continue;
    try { if (await send(env, s)) sent++; } catch (e) { /* nächster */ }
  }
  return { neu: todo.length, gesendet: sent };
}

export default {
  async fetch(req, env) {
    const url = new URL(req.url);
    if (url.pathname.startsWith('/api/push/')) {
      if (!env.PUSH) return json({ error: 'Push ist nicht eingerichtet' }, 503);
      if (url.pathname === '/api/push/key' && req.method === 'GET') return json({ key: (await vapid(env)).pub });
      if (req.method === 'POST' && req.headers.get('origin') && req.headers.get('origin') !== url.origin) return json({ error: 'Nicht erlaubt' }, 403);
      if (url.pathname === '/api/push/subscribe' && req.method === 'POST') return subscribe(req, env);
      if (url.pathname === '/api/push/unsubscribe' && req.method === 'POST') return unsubscribe(req, env);
      return json({ error: 'Nicht gefunden' }, 404);
    }
    return env.ASSETS.fetch(req);
  },
  async scheduled(event, env, ctx) {
    if (env.PUSH) ctx.waitUntil(notifyNew(env, 'https://lesefund.kowalski.dev').then((r) => console.log('push', JSON.stringify(r))));
  }
};
