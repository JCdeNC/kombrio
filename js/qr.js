// v234 : QR Kombrio — noir, coins arrondis, logo « Net » au centre.
// Correction d'erreurs Q (25 %) au lieu de M (15 %) : le logo ne couvre qu'environ 5 % du dessin, la lecture garde une grande marge.
// QR Pix (« 000201… ») : dessin classique, carré et sans logo, car ce sont les applis des banques qui le lisent.
import { LOGO_ART } from './icons.js';

const isPix = (text) => /^000201/.test(String(text));
const r2 = (v) => Math.round(v * 1000) / 1000;
// Carré arrondi (x, y, côté, rayon) en tracé SVG, dans un sens ou dans l'autre (trou).
const box = (x, y, s, r) => `M${r2(x + r)} ${r2(y)}h${r2(s - 2 * r)}a${r} ${r} 0 0 1 ${r} ${r}v${r2(s - 2 * r)}a${r} ${r} 0 0 1 ${-r} ${r}h${r2(2 * r - s)}a${r} ${r} 0 0 1 ${-r} ${-r}v${r2(2 * r - s)}a${r} ${r} 0 0 1 ${r} ${-r}z`;

// → { size, path, logo } en modules, marge blanche comprise. path : à remplir avec la règle « evenodd ».
export function qrShape(text) {
  const pix = isPix(text), margin = pix ? 4 : 3;
  const qr = window.qrcode(0, pix ? 'M' : 'Q'); qr.addData(text); qr.make();
  const n = qr.getModuleCount(), size = n + 2 * margin;
  const hole = pix ? 0 : 2 * Math.round((n * 0.22 - 1) / 2) + 1;   // nombre impair : le logo tombe pile au centre
  const from = (n - hole) / 2, to = from + hole;
  const eye = (r, c) => (r < 7 && (c < 7 || c >= n - 7)) || (r >= n - 7 && c < 7);
  let path = '';
  for (let r = 0; r < n; r += 1) for (let c = 0; c < n; c += 1) {
    if (!qr.isDark(r, c)) continue;
    if (pix) { path += `M${c + margin} ${r + margin}h1v1h-1z`; continue; }
    if (eye(r, c) || (hole && r >= from && r < to && c >= from && c < to)) continue;
    path += box(c + margin + 0.03, r + margin + 0.03, 0.94, 0.26);
  }
  if (!pix) for (const [x, y] of [[0, 0], [n - 7, 0], [0, n - 7]]) {
    path += box(x + margin, y + margin, 7, 1.8) + box(x + margin + 1, y + margin + 1, 5, 1.1) + box(x + margin + 2, y + margin + 2, 3, 0.8);
  }
  return { size, path, logo: hole ? { at: from + margin + 0.35, side: hole - 0.7 } : null };
}

export function qrMarkup(text) {
  const { size, path, logo } = qrShape(text);
  // Le logo est dans un <g> et non un <svg> : les règles CSS « .qr svg » ne le touchent pas.
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${size} ${size}" width="${size * 6}" height="${size * 6}" preserveAspectRatio="xMidYMid meet"><rect width="${size}" height="${size}" fill="#fff"/><path fill="#000" fill-rule="evenodd" d="${path}"/>${logo ? `<g transform="translate(${r2(logo.at)} ${r2(logo.at)}) scale(${logo.side / 512})">${LOGO_ART}</g>` : ''}</svg>`;
}
