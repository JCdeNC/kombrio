// Traductions. Ajouter une langue = ajouter un fichier dans js/lang/ et une ligne dans LANGS.
import { esc } from './util.js';
// v250 : une langue n'est téléchargée que lorsqu'on en a besoin (avant : les 5, environ 885 Ko, pour chaque page).
// Le portugais (puis le français) sert de secours : il n'est chargé que si un texte manque dans la langue choisie.
const LOADERS = {
  pt: () => import('./lang/pt.js'), fr: () => import('./lang/fr.js'), en: () => import('./lang/en.js'),
  es: () => import('./lang/es.js'), de: () => import('./lang/de.js'),
};
// v251 : la page du touriste charge d'abord son petit dictionnaire (js/lang/touriste/, 10 à 13 Ko au lieu de 70 à 336 Ko),
// fabriqué par outils/construire-langues-touriste.py. S'il manque un texte, le dictionnaire complet arrive en secours.
const LITE = {
  pt: () => import('./lang/touriste/pt.js'), fr: () => import('./lang/touriste/fr.js'), en: () => import('./lang/touriste/en.js'),
  es: () => import('./lang/touriste/es.js'), de: () => import('./lang/touriste/de.js'),
};
let lite = false;
const DICTS = {};
const loading = {};
const full = {};   // langues dont le dictionnaire complet est arrivé
function load(lang, small = false) {
  if (small && !full[lang]) {
    const k = `lite-${lang}`;
    if (!loading[k]) loading[k] = LITE[lang]().then((m) => { if (!full[lang]) DICTS[lang] = m.default; }).catch(() => load(lang));
    return loading[k];
  }
  if (!loading[lang]) loading[lang] = LOADERS[lang]().then((m) => { DICTS[lang] = m.default; full[lang] = true; });
  return loading[lang];
}
let missingCb = null;
// L'app redessine l'écran quand une langue de secours vient d'arriver.
export function onLangMissing(cb) { missingCb = cb; }
function askFallback() {
  // v251 : d'abord le dictionnaire complet de la langue choisie (page du touriste), puis le portugais, puis le français.
  const next = !full[current] ? current : !full.pt ? 'pt' : !full.fr ? 'fr' : null;
  if (!next || loading[next]) return;
  load(next).then(() => { if (missingCb) missingCb(); }).catch(() => {});
}
export const LANGS = [['pt', 'Português'], ['fr', 'Français'], ['en', 'English'], ['es', 'Español'], ['de', 'Deutsch']];
// v79 : langues traduites seulement pour l'app Guide et la page du touriste (ailleurs, elles ne sont pas proposées).
export const GUIDE_ONLY_LANGS = ['de'];
export const RICH_APPS = ['guide', 'client'];
let storeKey = 'kombrio-lang';

// Chaque application garde sa propre langue sur l'appareil.
export function setLangScope(app) { storeKey = `kombrio-lang-${app}`; lite = app === 'client'; }

let current = 'pt';

export function chosenLang() {
  try { return localStorage.getItem(storeKey); } catch { return null; }
}

export function chooseLang(lang) {
  try { localStorage.setItem(storeKey, lang); } catch { /* navigation privée */ }
  useLang(lang);
}

export async function useLang(lang) {
  current = LOADERS[lang] ? lang : 'pt';
  await load(current, lite);
  document.documentElement.lang = current;
}

export const getLang = () => current;

// Langue du téléphone si on la parle, sinon l'anglais (pour les clients).
export function browserLang() {
  const code = (navigator.language || 'en').slice(0, 2);
  return LOADERS[code] ? code : 'en';
}

function lookup(key) {
  const v = DICTS[current]?.[key] ?? DICTS.pt?.[key] ?? DICTS.fr?.[key];
  if (v != null) return v;
  askFallback();
  return key;
}

// Texte traduit pour du HTML : les valeurs insérées sont échappées.
export function t(key, vars = {}) {
  return lookup(key).replace(/\{(\w+)\}/g, (_, k) => esc(vars[k] ?? ''));
}

// Texte traduit brut (pour un message WhatsApp, une alerte…).
export function tRaw(key, vars = {}) {
  return lookup(key).replace(/\{(\w+)\}/g, (_, k) => String(vars[k] ?? ''));
}
