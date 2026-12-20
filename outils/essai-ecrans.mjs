// Kombrio · ouvre chaque écran public dans un navigateur automatique (v251, audit du 19/12, point orange 6).
// Lancé par .github/workflows/controles.yml à chaque envoi sur GitHub. En local (si Node et Playwright sont installés) :
//   python3 -m http.server 8851 &   puis   node outils/essai-ecrans.mjs http://127.0.0.1:8851
// Échec si un écran plante (erreur JavaScript, message d'erreur dans la console, fichier introuvable),
// ou s'il appelle un site extérieur autre que la base Supabase et les cartes OpenStreetMap (point orange 5).
import { chromium } from 'playwright';
import { readFileSync } from 'node:fs';

const BASE = (process.argv[2] || 'http://127.0.0.1:8851').replace(/\/$/, '');
const PAGES = ['/', '/client/', '/client/#/privacidade', '/partner/', '/partner/#/comecar', '/partner/#/simulador',
  '/partner/#/calculadora', '/partner/#/instalar', '/guide/', '/guide/#/comecar', '/admin/', '/faq/', '/demo/',
  '/demo/completa.html', '/demo/experiencias.html', '/g/', '/termos/'];
const LANGS = ['pt', 'fr', 'en', 'es', 'de'];   // la page du touriste dans chaque langue
const ALLOWED = [/\.supabase\.co$/, /\.tile\.openstreetmap\.org$/];

// Clés du dictionnaire : si l'une s'affiche telle quelle (« client.filter.all »), c'est un texte non traduit.
const KEYS = new Set([...readFileSync(new URL('../js/lang/pt.js', import.meta.url), 'utf8').matchAll(/^\s*(['"])([^'"]+)\1\s*:/gm)].map((m) => m[2]));
const browser = await chromium.launch();
const problems = [];
async function visit(path, lang) {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 800 }, locale: lang || 'pt-BR' });
  if (lang) await ctx.addInitScript((l) => localStorage.setItem('kombrio-lang-client', l), lang);
  const page = await ctx.newPage();
  const label = lang ? `${path} (${lang})` : path;
  page.on('pageerror', (e) => problems.push(`${label} : erreur JavaScript : ${e.message}`));
  page.on('console', (m) => { if (m.type() === 'error') problems.push(`${label} : console : ${m.text().slice(0, 200)}`); });
  page.on('response', (r) => {
    const u = new URL(r.url());
    if (u.origin === new URL(BASE).origin && r.status() >= 400) problems.push(`${label} : ${r.status()} ${u.pathname}`);
  });
  page.on('request', (r) => {
    const u = new URL(r.url());
    if (!u.protocol.startsWith('http') || u.origin === new URL(BASE).origin) return;
    if (!ALLOWED.some((re) => re.test(u.hostname))) problems.push(`${label} : site extérieur appelé : ${u.hostname}`);
  });
  await page.goto(BASE + path, { waitUntil: 'networkidle', timeout: 30000 });
  await page.waitForTimeout(800);
  const text = (await page.locator('body').innerText()).trim();
  if (text.length < 40) problems.push(`${label} : page presque vide (${text.length} caractères)`);
  const raw = (text.match(/\b[a-z][A-Za-z0-9_]*(?:\.[A-Za-z0-9_]+)+\b/g) || []).filter((k) => KEYS.has(k));
  if (raw.length) problems.push(`${label} : texte non traduit affiché : ${[...new Set(raw)].slice(0, 5).join(', ')}`);
  console.log(`vu  ${label}`);
  await ctx.close();
}
for (const p of PAGES) await visit(p);
for (const l of LANGS) await visit('/client/', l);
await browser.close();

if (problems.length) {
  console.log(`\n${problems.length} problème(s) :`);
  for (const p of problems) console.log(` - ${p}`);
  process.exit(1);
}
console.log(`\nTout est bon : ${PAGES.length + LANGS.length} écrans ouverts sans erreur.`);
