// Kopiert Schriften (Fraunces + Figtree) und MapLibre aus npm nach public/ und schreibt public/fonts.css.
// Läuft vor jedem Deploy: alles liegt auf der eigenen Domain, ohne Google-Server oder CDN.
import fs from 'node:fs/promises';

const FONTS = [
  { family: 'Fraunces', pkg: '@fontsource-variable/fraunces', weight: '100 900', prefer: ['full', 'wght'] },
  { family: 'Figtree', pkg: '@fontsource-variable/figtree', weight: '300 900', prefer: ['wght'] }
];
await fs.mkdir('public/fonts', { recursive: true });
let css = '/* automatisch erzeugt von scripts/fonts.mjs */\n';
for (const f of FONTS) {
  const dir = `node_modules/${f.pkg}/files`;
  let files = [];
  try { files = await fs.readdir(dir); } catch { console.warn(`⚠️  ${f.pkg} fehlt – npm install?`); continue; }
  for (const style of ['normal', 'italic']) {
    const pick = f.prefer.map((axis) => files.find((x) => x.endsWith(`-latin-${axis}-${style}.woff2`))).find(Boolean);
    if (!pick) continue;
    await fs.copyFile(`${dir}/${pick}`, `public/fonts/${pick}`);
    css += `@font-face{font-family:"${f.family}";font-style:${style};font-weight:${f.weight};font-display:swap;src:url("/fonts/${pick}") format("woff2-variations"),url("/fonts/${pick}") format("woff2");unicode-range:U+0000-00FF,U+0131,U+0152-0153,U+02BB-02BC,U+02C6,U+02DA,U+02DC,U+0304,U+0308,U+0329,U+2000-206F,U+20AC,U+2122,U+2191,U+2193,U+2212,U+2215,U+FEFF,U+FFFD}\n`;
    console.log(`✔ ${f.family} ${style}: ${pick}`);
  }
}
await fs.writeFile('public/fonts.css', css);

// MapLibre (Karte)
await fs.mkdir('public/vendor', { recursive: true });
for (const f of ['maplibre-gl.js', 'maplibre-gl.css']) {
  await fs.copyFile(`node_modules/maplibre-gl/dist/${f}`, `public/vendor/${f}`);
  console.log(`✔ ${f}`);
}
