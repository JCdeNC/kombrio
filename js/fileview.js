// v208 (demande de JC, 08/12/2026) : les fichiers s'ouvrent DANS l'app, avec « ‹ Fermer » et « Enregistrer ».
// Sur l'écran d'accueil d'un iPhone (app installée), une page ouverte à part (PDF, photo, Excel) n'a aucun bouton
// pour revenir : il fallait fermer l'app et la rouvrir. Sur ordinateur, rien ne change (nouvel onglet ou téléchargement).
import { tRaw } from './i18n.js';

const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const standalone = () => (window.matchMedia && window.matchMedia('(display-mode: standalone)').matches) || navigator.standalone === true;
const touch = () => /iPhone|iPad|iPod|Android/i.test(navigator.userAgent || '') || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
export const inApp = () => standalone() || touch();

// data:…;base64 → Blob, sans attendre (le partage du téléphone exige le geste de l'utilisateur, sans délai).
function dataToBlob(src) {
  const i = src.indexOf(',');
  const head = src.slice(5, i); const type = head.split(';')[0] || 'application/octet-stream';
  const body = src.slice(i + 1);
  if (/;base64/i.test(head)) {
    const bin = atob(body); const u = new Uint8Array(bin.length);
    for (let k = 0; k < bin.length; k += 1) u[k] = bin.charCodeAt(k);
    return new Blob([u], { type });
  }
  return new Blob([decodeURIComponent(body)], { type });
}
const kindOf = (type, name) => (/^image\//.test(type || '') ? 'img' : /pdf/i.test(`${type || ''} ${name || ''}`) ? 'pdf' : 'file');
const extOf = (type) => ({ 'application/pdf': 'pdf', 'image/png': 'png', 'image/jpeg': 'jpg', 'application/xml': 'xml', 'text/xml': 'xml', 'text/csv': 'csv' })[String(type || '').split(';')[0]] || 'bin';

function download(href, name) {
  const a = document.createElement('a'); a.href = href; a.download = name || 'kombrio'; a.rel = 'noopener';
  document.body.appendChild(a); a.click(); a.remove();
}

// Partage (iPhone / Android : « Enregistrer dans Fichiers », WhatsApp…) ; sinon téléchargement classique.
async function shareBlob(blob, name) {
  try {
    const file = new File([blob], name, { type: blob.type || 'application/octet-stream' });
    if (navigator.canShare && navigator.canShare({ files: [file] })) { await navigator.share({ files: [file] }); return true; }
  } catch (e) { if (e && e.name === 'AbortError') return true; }
  return false;
}

// Fenêtre dans l'app : « ‹ Fermer » en haut, « Enregistrer » à côté. Le bouton retour d'Android la ferme aussi.
let openBox = null;
function closeBox(fromPop) {
  if (!openBox) return;
  const b = openBox; openBox = null;
  b.box.remove(); document.documentElement.classList.remove('fv-lock');
  window.removeEventListener('popstate', b.onPop); window.removeEventListener('hashchange', b.onHash);
  if (b.url) setTimeout(() => URL.revokeObjectURL(b.url), 60000);
  if (!fromPop && history.state && history.state.kbFile) history.back();
}
function showBox(blob, src, name, type) {
  closeBox(true);
  const kind = kindOf(type, name);
  const url = blob ? URL.createObjectURL(blob) : src;
  const box = document.createElement('div');
  box.className = 'fv'; box.setAttribute('role', 'dialog'); box.setAttribute('aria-modal', 'true');
  box.innerHTML = `<div class="fv-bar"><button type="button" class="fv-close">‹ ${esc(tRaw('fv.close'))}</button>
      <span class="fv-name">${esc(name || '')}</span>
      <button type="button" class="fv-save">${esc(tRaw('fv.save'))}</button></div>
    <div class="fv-body">${kind === 'img' ? `<img src="${esc(url)}" alt="">`
      : kind === 'pdf' ? `<iframe src="${esc(url)}" title="${esc(name || 'PDF')}"></iframe>`
      : `<div class="fv-file"><b>${esc(name || '')}</b><p>${esc(tRaw('fv.file'))}</p></div>`}</div>`;
  document.body.appendChild(box); document.documentElement.classList.add('fv-lock');
  const state = { box, url: blob ? url : null };
  state.onPop = () => closeBox(true);
  state.onHash = () => closeBox(true);
  openBox = state;
  history.pushState({ kbFile: 1 }, '');
  window.addEventListener('popstate', state.onPop); window.addEventListener('hashchange', state.onHash);
  box.querySelector('.fv-close').onclick = () => closeBox(false);
  box.querySelector('.fv-save').onclick = async () => {
    let b = blob;
    if (!b) { try { b = /^data:/.test(src) ? dataToBlob(src) : await (await fetch(src)).blob(); } catch { b = null; } }
    if (b && await shareBlob(b, name)) return;
    download(url, name);
  };
  box.querySelector('.fv-close').focus();
}

// Ouvre un fichier pour le regarder (photo, PDF…). src : data:, blob:, https: — ou blob directement.
export function openFile({ src, blob, name, type }) {
  if (!src && !blob) return;
  const t = type || (blob && blob.type) || (/^data:([^;,]+)/.exec(src || '') || [])[1] || '';
  const n = name || `kombrio.${extOf(t)}`;
  if (inApp()) { showBox(blob || (/^data:/.test(src) ? dataToBlob(src) : null), src, n, t); return; }
  const href = blob ? URL.createObjectURL(blob) : src;
  if (/^data:/.test(href)) {   // les navigateurs bloquent l'ouverture directe d'un data: dans un onglet
    const w = window.open(); if (!w) { download(href, n); return; }
    w.document.title = 'Kombrio'; w.document.body.style.margin = '0';
    const el = w.document.createElement(kindOf(t, n) === 'img' ? 'img' : 'iframe');
    el.src = href; el.style.cssText = kindOf(t, n) === 'img' ? 'max-width:100%' : 'border:0;width:100%;height:100vh';
    w.document.body.appendChild(el);
    return;
  }
  window.open(href, '_blank', 'noopener');
}

// Enregistre un fichier (Excel, CSV, XML…). Sur téléphone : feuille de partage, sinon la fenêtre de l'app.
export async function saveFile({ src, blob, name, type }) {
  let b = blob || (src && /^data:/.test(src) ? dataToBlob(src) : null);
  if (!b && src && /^blob:/.test(src)) { try { b = await (await fetch(src)).blob(); } catch { b = null; } }
  const t = type || (b && b.type) || '';
  const n = name || `kombrio.${extOf(t)}`;
  if (inApp()) {
    if (b && await shareBlob(b, n)) return;
    showBox(b, src, n, t);   // le partage demande un geste frais : le bouton « Enregistrer » de la fenêtre le donne
    return;
  }
  const href = b ? URL.createObjectURL(b) : src;
  download(href, n);
  if (b) setTimeout(() => URL.revokeObjectURL(href), 60000);
}
export const saveText = (text, name, type = 'text/csv;charset=utf-8') => saveFile({ blob: new Blob([text], { type }), name });
