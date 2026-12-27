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

// Accord selon le nombre : les textes écrits « {n} visita(s) », « comissão(ões) », « Falta(m) {n} » s'affichent
// « 1 visita » ou « 3 visitas ». Le nombre qui compte est celui collé au mot, sinon le dernier rencontré, sinon le suivant.
const PLURAL = /(\p{L}[\p{L}-]*)\((s|x|ões|ns|es|is|eis|m|n|en|e|r)\)/gu;
const IS_YEAR = /^(19|20)\d\d$/;
const numbers = (txt) => (txt.replace(/<[^>]*>/g, ' ').match(/\d[\d.,\u00a0\u202f]*/g) || []).map((x) => x.replace(/\D+$/, '')).filter((x) => !IS_YEAR.test(x));
function endings(word, end) {
  if (current === 'pt') {
    if (end === 'ões') return word.replace(/ão$/, 'ões');
    if (end === 'ns') return word.replace(/m$/, 'ns');
    if (end === 'eis') return word.replace(/il$/, 'eis');
    if (end === 'is') return word.replace(/l$/, 'is');
    if (end === 'es') return word.replace(/ês$/, 'es') + 'es';   // mês → meses, vez → vezes
  }
  return word + end;
}
// « 10 % » en français, espagnol et allemand ; « 10% » en portugais du Brésil et en anglais (les écrans écrivent « 10 % »).
export function percent(text) {
  return current === 'pt' || current === 'en' ? text.replace(/(\d)[ \u00a0\u202f]%/g, '$1%') : text.replace(/(\d) %/g, '$1\u00a0%');
}
export function agree(text) {
  if (!text.includes('(')) return text;
  let used = null;   // le nombre du mot précédent, dans la même phrase
  return text.replace(PLURAL, (all, word, end, at) => {
    if ((current === 'fr' || current === 'pt' || current === 'es') && (end === 'e' || end === 'r')) return all;   // « ajouté(e) » : c'est le genre
    const before = text.slice(0, at).replace(/<[^>]*>/g, '');
    const near = /(\d[\d.,\u00a0\u202f]*)[\s\u00a0\u202f]+(?:[\p{L}’'()-]+[\s\u00a0\u202f]+){0,2}$/u.exec(before);
    if (near && !IS_YEAR.test(near[1].replace(/\D+$/, ''))) used = near[1];
    const n = used ?? numbers(before).pop() ?? numbers(text.slice(at))[0];
    if (n == null) return all;
    used = n;
    const v = Number(String(n).replace(/\D/g, ''));
    return (current === 'fr' ? v < 2 : v === 1) ? word : endings(word, end);
  });
}

// « de octobre », « de Eduardo » : en français, « de » et « que » s'élident devant une valeur qui commence par une voyelle.
const fill = (key, val) => lookup(key).replace(/(\b(?:[Dd]|[Qq]u))e \{(\w+)\}|\{(\w+)\}/g, (all, el, a, b) => {
  const v = val(a || b);
  if (!el) return v;
  return current === 'fr' && /^[aeiouyàâéèêëîïôûAEIOUYÀÂÉÈÊËÎÏÔÛ]/.test(v.replace(/^(<[^>]*>)+/, '')) ? `${el}’${v}` : `${el}e ${v}`;
});

// Texte traduit pour du HTML : les valeurs insérées sont échappées.
export function t(key, vars = {}) {
  return percent(agree(fill(key, (k) => String(esc(vars[k] ?? '')))));
}

// Texte traduit brut (pour un message WhatsApp, une alerte…).
export function tRaw(key, vars = {}) {
  return percent(agree(fill(key, (k) => String(vars[k] ?? ''))));
}
