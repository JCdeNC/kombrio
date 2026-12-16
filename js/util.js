import { saveFile } from './fileview.js';   // v208
import { qrMarkup, qrShape } from './qr.js';   // v234
// Petits outils partagés : échappement, formats, dates, QR.

export function esc(value) {
  return String(value ?? '').replace(/[&<>"']/g, (c) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  }[c]));
}

const LOCALES = { pt: 'pt-BR', fr: 'fr-FR', en: 'en-US', es: 'es-ES', de: 'de-DE' };
export const locale = (lang) => LOCALES[lang] || 'pt-BR';
// v92 : nom court d'un jour ISO (1 = lundi … 7 = dimanche) dans la langue, sans texte à traduire (5 janvier 2026 = un lundi).
export const weekdayShort = (iso, lang) => new Intl.DateTimeFormat(locale(lang), { weekday: 'short', timeZone: 'UTC' }).format(new Date(Date.UTC(2026, 0, 4 + iso)));
export const weekdayList = (days, lang) => [...days].sort((a, b) => a - b).map((d) => weekdayShort(d, lang)).join(', ');

export function money(amount, currency, lang) {
  return new Intl.NumberFormat(locale(lang), { style: 'currency', currency }).format(amount || 0);
}

// Montant en centavos (entier) affiché dans la devise de la ville.
export function cents(n, currency, lang) {
  return money((n || 0) / 100, currency, lang);
}
// v202 : saisie des montants à la brésilienne (comme les apps des banques) : on tape seulement des chiffres, les deux
// derniers sont les centavos. 1 → 0,01 ; 1000 → 10,00 ; 123456 → 1.234,56. Champs marqués data-money (voir app.js).
export function maskMoney(el) {
  const d = String(el.value || '').replace(/\D/g, '').replace(/^0+/, '').slice(0, 11);
  if (!d) { el.value = ''; return; }
  const p = d.padStart(3, '0');
  el.value = `${p.slice(0, -2).replace(/\B(?=(\d{3})+(?!\d))/g, '.')},${p.slice(-2)}`;
  try { el.setSelectionRange(el.value.length, el.value.length); } catch (e) { /* champ sans curseur */ }
}

// Saisie « 12,50 » ou « 12.50 » → 1250 centavos. null si la saisie n'est pas un montant.
export function parseCents(text) {
  // v202 : « 1.234,56 » (saisie à la brésilienne) : les points de milliers sont enlevés quand il y a une virgule.
  let t = String(text ?? '').trim().replace(/\s/g, '');
  t = t.includes(',') ? t.replace(/\./g, '').replace(',', '.') : t;
  if (t === '' || !/^\d+(\.\d{0,2})?$/.test(t)) return null;
  const [i, d = ''] = t.split('.');
  return Number(i) * 100 + Number((d + '00').slice(0, 2));
}

// Une date "AAAA-MM-JJ" affichée sans décalage de fuseau.
export function fmtDay(day, lang) {
  if (!day) return '';
  return new Intl.DateTimeFormat(locale(lang), { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' })
    .format(new Date(`${day}T12:00:00Z`));
}
// v149 : dates courtes pour les listes (« 27/11 → 1/12 ») ; l'année seulement si elle n'est pas l'année en cours.
export function fmtDayShort(day, lang) {
  if (!day) return '';
  const opt = { day: 'numeric', month: 'numeric', timeZone: 'UTC' };
  if (day.slice(0, 4) !== String(new Date().getUTCFullYear())) opt.year = '2-digit';
  return new Intl.DateTimeFormat(locale(lang), opt).format(new Date(`${day}T12:00:00Z`));
}
export const dayRange = (a, b, lang) => `${fmtDayShort(a, lang)} → ${fmtDayShort(b, lang)}`;

// Un instant (ISO) affiché à l'heure locale de la ville.
export function fmtMoment(iso, lang, timeZone) {
  if (!iso) return '';
  return new Intl.DateTimeFormat(locale(lang), { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', timeZone })
    .format(new Date(iso));
}

// La date du jour ("AAAA-MM-JJ") dans le fuseau de la ville.
export function todayIn(timeZone) {
  return new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' })
    .format(new Date());
}

export function addDays(day, n) {
  const d = new Date(`${day}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

// Le QR d'un séjour marche jusqu'au dernier jour, 23 h 59, heure locale.
export function stayIsValid(stay, city) {
  return todayIn(city.timezone) <= stay.end;
}

export function randomToken(length = 20) {
  const bytes = crypto.getRandomValues(new Uint8Array(length));
  const alphabet = 'abcdefghijkmnopqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  return Array.from(bytes, (b) => alphabet[b % alphabet.length]).join('');
}

export function initials(name) {
  return String(name || '?').split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0].toUpperCase()).join('');
}

// Racine du site (le dossier qui contient js/), en ligne comme sur le Mac.
const ROOT = new URL('../', import.meta.url).href;
export const APP_DIRS = { hub: '', client: 'client/', partner: 'partner/', guide: 'guide/', admin: 'admin/', verify: 'g/' };

// Lien absolu vers un écran d'une des 4 applications (ex. appLink('partner', 's/abc')).
export function appLink(app, path = '') {
  return `${ROOT}${APP_DIRS[app]}${path ? `#/${path}` : ''}`;
}

export function qrSvg(text) {
  if (typeof window.qrcode !== 'function') return '<p class="hint">QR indisponible (pas de connexion ?)</p>';
  return qrMarkup(text);
}

// Lien Google Maps vers un partenaire (adresse si connue, sinon nom + quartier + ville).
export function mapsLink(p, cityName = '') {
  if (!p.address && p.lat != null && p.lng != null && p.lat !== '') return `https://www.google.com/maps/search/?api=1&query=${p.lat},${p.lng}`;
  return `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(placeQuery(p, cityName))}`;
}
// v245 : texte cherché par les cartes (adresse, sinon nom + quartier + ville), Waze et Plans (iPhone).
export function placeQuery(p, cityName = '') {
  return p.address ? [p.name, p.address].filter(Boolean).join(', ') : [p.name, p.area, cityName].filter(Boolean).join(', ');
}
// Waze trouve mieux une adresse seule (le nom du lieu le perd souvent).
// v246 : avec un point GPS (script 155), Waze et Plans vont droit au bon endroit.
const hasGeo = (p) => p.lat != null && p.lng != null && p.lat !== '' && p.lng !== '';
export const wazeLink = (p, cityName = '') => (hasGeo(p) ? `https://waze.com/ul?ll=${p.lat},${p.lng}&navigate=yes`
  : `https://waze.com/ul?q=${encodeURIComponent(p.address ? [p.address, cityName].filter(Boolean).join(', ') : placeQuery(p, cityName))}&navigate=yes`);
export const appleMapsLink = (p, cityName = '') => (hasGeo(p) ? `https://maps.apple.com/?ll=${p.lat},${p.lng}&q=${encodeURIComponent(p.name || '')}`
  : `https://maps.apple.com/?q=${encodeURIComponent(placeQuery(p, cityName))}`);

// Réduit une photo (fichier) en JPEG d'au plus `max` px de large : ~40 Ko, assez pour une fiche.
export async function photoToJpeg(file, max = 640, quality = 0.72) {
  const url = await readFileAsDataUrl(file);
  const img = await new Promise((resolve, reject) => { const i = new Image(); i.onload = () => resolve(i); i.onerror = reject; i.src = url; });
  const scale = Math.min(1, max / img.width);
  const c = document.createElement('canvas');
  c.width = Math.round(img.width * scale); c.height = Math.round(img.height * scale);
  c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
  return c.toDataURL('image/jpeg', quality);
}

// Image du QR client aux couleurs Kombrio (à partager dans WhatsApp ou à garder dans les photos).
export async function qrCardBlob(text, { title, line1, line2 }) {
  const W = 1080, H = 1350;
  const c = document.createElement('canvas'); c.width = W; c.height = H;
  const g = c.getContext('2d');
  try { await document.fonts.ready; } catch { /* rien */ }
  g.fillStyle = '#F4F7F8'; g.fillRect(0, 0, W, H);
  g.fillStyle = '#102C38'; g.fillRect(0, 0, W, 170);
  const icon = await new Promise((resolve) => { const i = new Image(); i.onload = () => resolve(i); i.onerror = () => resolve(null); i.src = new URL('../icon.svg', import.meta.url).href; });
  if (icon) g.drawImage(icon, 60, 45, 80, 80);
  g.fillStyle = '#fff'; g.font = '800 64px Inter, sans-serif'; g.textBaseline = 'middle';
  g.fillText('kombrio', 160, 88);
  const wWord = g.measureText('kombrio').width;
  g.fillStyle = '#F6B73C'; g.beginPath(); g.arc(160 + wWord + 12, 62, 9, 0, Math.PI * 2); g.fill();
  g.textAlign = 'center'; g.fillStyle = '#102C38';
  g.font = '700 56px Inter, sans-serif'; g.fillText(title, W / 2, 270, W - 120);
  g.font = '500 36px Inter, sans-serif'; g.fillStyle = '#007F65'; g.fillText(line1, W / 2, 340, W - 120);
  const shape = qrShape(text), qs = 800, k = qs / shape.size;
  const x0 = (W - qs) / 2, y0 = 400;
  g.fillStyle = '#fff'; g.beginPath(); if (g.roundRect) g.roundRect(x0 - 20, y0 - 20, qs + 40, qs + 40, 32); else g.rect(x0 - 20, y0 - 20, qs + 40, qs + 40); g.fill();   // v129 : roundRect absent avant iOS 16 / Chrome 99
  g.save(); g.translate(x0, y0); g.scale(k, k); g.fillStyle = '#000'; g.fill(new Path2D(shape.path), 'evenodd'); g.restore();
  if (shape.logo && icon) g.drawImage(icon, x0 + shape.logo.at * k, y0 + shape.logo.at * k, shape.logo.side * k, shape.logo.side * k);
  g.font = '500 34px Inter, sans-serif'; g.fillStyle = '#5B6F78'; g.fillText(line2, W / 2, y0 + qs + 80, W - 120);
  return new Promise((resolve) => c.toBlob(resolve, 'image/png'));
}

// Partage l'image (feuille de partage du téléphone : WhatsApp, Photos…) ou la télécharge sur ordinateur.
export async function shareOrDownload(blob, filename, text) {
  const file = new File([blob], filename, { type: 'image/png' });
  if (navigator.canShare && navigator.canShare({ files: [file] })) {
    try { await navigator.share({ files: [file], text }); return; } catch (e) { if (e && e.name === 'AbortError') return; }
  }
  saveFile({ blob, name: filename });   // v208 : dans l'app, avec « ‹ Fermer »
}

/* ---------- Pix « copia e cola » (BR Code statique, avec montant) ---------- */
const emv = (id, v) => `${id}${String(v.length).padStart(2, '0')}${v}`;
function crc16(s) {
  let c = 0xFFFF;
  for (let i = 0; i < s.length; i += 1) {
    c ^= s.charCodeAt(i) << 8;
    for (let b = 0; b < 8; b += 1) c = ((c & 0x8000) ? ((c << 1) ^ 0x1021) : (c << 1)) & 0xFFFF;
  }
  return c.toString(16).toUpperCase().padStart(4, '0');
}
const ascii = (s) => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toUpperCase();
export function pixPayload({ key, amount, name = 'KOMBRIO', city = 'RIO DE JANEIRO', txid = '' }) {
  const ref = txid.replace(/[^A-Za-z0-9]/g, '').slice(0, 25) || '***';
  const p = emv('00', '01')
    + emv('26', emv('00', 'br.gov.bcb.pix') + emv('01', key.trim()))
    + emv('52', '0000') + emv('53', '986')
    + (amount > 0 ? emv('54', amount.toFixed(2)) : '')
    + emv('58', 'BR') + emv('59', ascii(name).slice(0, 25)) + emv('60', ascii(city).slice(0, 15))
    + emv('62', emv('05', ref)) + '6304';
  return p + crc16(p);
}
// La clé Pix de Kombrio pour une ville (vide tant qu'elle n'est pas définie).
export const pixKeyOf = (city) => (city?.payTo && !/d[ée]finir/i.test(city.payTo) && (city.methods || []).includes('pix') ? city.payTo.trim() : '');

export function readFileAsDataUrl(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(file);
  });
}

// Message d'erreur affiché en haut de la page (les fenêtres alert/confirm ne s'affichent pas partout).
export function notify(message, kind = 'bad') {   // v198 : kind 'ok' = message de réussite (vert)
  const main = document.querySelector('main');
  if (!main) return;
  main.querySelector('.notice.js-notify')?.remove();
  const box = document.createElement('div');
  box.className = `notice ${kind === 'ok' ? 'ok' : 'bad'} js-notify`;
  box.setAttribute('role', 'alert');
  box.textContent = message;
  main.prepend(box);
  window.scrollTo({ top: 0, behavior: 'smooth' });
}

// v149 : action annulable — un bandeau « … · Desfazer » 5 s, puis l'action part (ou tout de suite si on change de page).
export function undoToast(message, undoLabel, commit, onUndo) {
  document.querySelectorAll('.kb-undo').forEach((x) => x.dispatchEvent(new Event('flush')));
  const box = document.createElement('div');
  box.className = 'kb-undo'; box.setAttribute('role', 'status');
  const txt = document.createElement('span'); txt.textContent = message;
  const btn = document.createElement('button'); btn.type = 'button'; btn.textContent = undoLabel;
  box.append(txt, btn); document.body.appendChild(box);
  let done = false;
  const end = () => { done = true; clearTimeout(timer); box.remove(); window.removeEventListener('hashchange', go); };
  const go = () => { if (done) return; end(); commit(); };
  const timer = setTimeout(go, 5000);
  window.addEventListener('hashchange', go);
  box.addEventListener('flush', go);
  btn.onclick = () => { if (done) return; end(); if (onUndo) onUndo(); };
}

// Confirmation en deux clics : le premier affiche la question sur le bouton, le second lance l'action.
export function confirmTwice(button, question, action, errorMessage) {
  const label = button.textContent;
  let armed = false;
  let timer;
  button.onclick = async () => {
    if (!armed) {
      armed = true;
      button.textContent = question;
      button.classList.add('armed');
      timer = setTimeout(() => { armed = false; button.textContent = label; button.classList.remove('armed'); }, 8000);
      return;
    }
    clearTimeout(timer);
    button.disabled = true;
    try { await action(); } catch { button.disabled = false; notify(errorMessage); }
  };
}

/* ---------- CPF / CNPJ (Brésil) ---------- */
export const onlyDigits = (s) => String(s || '').replace(/\D/g, '');

function checkDigits(base, weights) {
  const sum = weights.reduce((s, w, i) => s + Number(base[i]) * w, 0);
  const r = sum % 11;
  return r < 2 ? 0 : 11 - r;
}
export function validCpf(value) {
  const d = onlyDigits(value);
  if (d.length !== 11 || /^(\d)\1+$/.test(d)) return false;
  const d1 = (() => { const s = [...d.slice(0, 9)].reduce((a, n, i) => a + Number(n) * (10 - i), 0); const r = (s * 10) % 11; return r === 10 ? 0 : r; })();
  const d2 = (() => { const s = [...d.slice(0, 10)].reduce((a, n, i) => a + Number(n) * (11 - i), 0); const r = (s * 10) % 11; return r === 10 ? 0 : r; })();
  return d1 === Number(d[9]) && d2 === Number(d[10]);
}
export function validCnpj(value) {
  const d = onlyDigits(value);
  if (d.length !== 14 || /^(\d)\1+$/.test(d)) return false;
  const d1 = checkDigits(d, [5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2]);
  const d2 = checkDigits(d, [6, 5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2]);
  return d1 === Number(d[12]) && d2 === Number(d[13]);
}
// CPF (11 chiffres) ou CNPJ (14 chiffres).
export const validTaxId = (value) => validCpf(value) || validCnpj(value);
// Met en forme un champ CPF / CNPJ pendant la saisie (000.000.000-00 ou 00.000.000/0000-00).
// only : 'cpf', 'cnpj', 'both', ou une fonction qui renvoie l'un des trois (case cochée).
export function maskTaxId(input, onlyOr = 'both') {
  input.addEventListener('input', () => {
    const only = typeof onlyOr === 'function' ? onlyOr() : onlyOr;
    const max = only === 'cpf' ? 11 : 14;
    const d = onlyDigits(input.value).slice(0, max);
    let v = d;
    if (d.length <= 11 && only !== 'cnpj') {
      v = d.replace(/^(\d{3})(\d)/, '$1.$2').replace(/^(\d{3})\.(\d{3})(\d)/, '$1.$2.$3').replace(/\.(\d{3})(\d{1,2})$/, '.$1-$2');
    } else {
      v = d.replace(/^(\d{2})(\d)/, '$1.$2').replace(/^(\d{2})\.(\d{3})(\d)/, '$1.$2.$3')
        .replace(/^(\d{2})\.(\d{3})\.(\d{3})(\d)/, '$1.$2.$3/$4').replace(/\/(\d{4})(\d{1,2})$/, '/$1-$2');
    }
    input.value = v;
  });
}
export function fmtTaxId(value) {
  const d = onlyDigits(value);
  if (d.length === 11) return d.replace(/(\d{3})(\d{3})(\d{3})(\d{2})/, '$1.$2.$3-$4');
  if (d.length === 14) return d.replace(/(\d{2})(\d{3})(\d{3})(\d{4})(\d{2})/, '$1.$2.$3/$4-$5');
  return d;
}

/* ---------- Cadastur (Brésil) ---------- */
// Numéro Cadastur : 11 chiffres, écrit 00.000000.00-0, attribué par le Ministère du Tourisme.
export const fmtCadastur = (v) => {
  const d = onlyDigits(v).slice(0, 14);
  // 12 à 14 chiffres : c'est un CNPJ (guide en société).
  if (d.length > 11) return d.replace(/^(\d{2})(\d{3})(\d{3})(\d{4})(\d{0,2})$/, '$1.$2.$3/$4-$5');
  return d.replace(/^(\d{2})(\d)/, '$1.$2').replace(/^(\d{2})\.(\d{6})(\d)/, '$1.$2.$3').replace(/\.(\d{2})(\d)$/, '.$1-$2');
};
export const validCadastur = (v) => onlyDigits(v).length === 11 || validCnpj(v);
// Le lien du QR Code Cadastur : ouvre directement le certificat officiel du guide.
export const cadasturLink = (v) => (validCadastur(v) ? `https://cadastur.turismo.gov.br/cadastur/#!/public/qrcode/${onlyDigits(v)}` : '');
export function maskCadastur(input) {
  input.addEventListener('input', () => { input.value = fmtCadastur(input.value); });
}

// Forme d'une clé Pix selon son type (la banque reste juge de son existence). Même contrôle que la base.
export function validPixKey(type, key) {
  const k = String(key || '').trim();
  if (type === 'cpf') return validCpf(k);
  if (type === 'cnpj') return validCnpj(k);
  if (type === 'phone') return /^\+?[0-9]{10,13}$/.test(k.replace(/[^0-9+]/g, ''));
  if (type === 'email') return /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(k);
  if (type === 'random') return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(k.toLowerCase());
  return false;
}

/* ---------- Téléphone international (WhatsApp) ---------- */
// Indicatifs proposés (Brésil par défaut). « Outro » : le guide tape lui-même +indicatif.
export const DIAL_CODES = [
  ['BR', '55'], ['AR', '54'], ['UY', '598'], ['PY', '595'], ['CL', '56'], ['BO', '591'], ['PE', '51'], ['CO', '57'],
  ['VE', '58'], ['EC', '593'], ['MX', '52'], ['US', '1'], ['CA', '1'], ['PT', '351'], ['FR', '33'], ['ES', '34'],
  ['IT', '39'], ['DE', '49'], ['GB', '44'], ['BE', '32'], ['CH', '41'], ['NL', '31'], ['IE', '353'], ['IL', '972'],
  ['ZA', '27'], ['AO', '244'], ['MZ', '258'], ['CN', '86'], ['JP', '81'], ['KR', '82'], ['IN', '91'], ['AU', '61'],
];
const flag = (cc) => cc.replace(/./g, (c) => String.fromCodePoint(127397 + c.charCodeAt(0)));
// Champ « indicatif + numéro ». name : nom du champ final (ex. « phone »), lu ensuite avec phoneValue().
// v235 : value (« +55 21900000000 ») préremplit le champ ; optional = peut rester vide.
export function phoneField(id, label, otherLabel = 'Outro', { value = '', optional = false } = {}) {
  const [cc0, num0] = value ? String(value).replace('+', '').split(' ') : ['55', ''];
  const known = DIAL_CODES.some(([, code]) => code === cc0);
  let picked = false;   // +1 est à la fois US et CA : une seule ligne choisie
  return `<div class="field"><label for="${id}">${label}</label>
    <div class="phone-row"><select id="${id}-cc" name="${id}-cc" aria-label="${label}">
      ${DIAL_CODES.map(([cc, code]) => { const on = known && !picked && code === cc0; if (on) picked = true; return `<option value="${code}"${on ? ' selected' : ''}>${flag(cc)} +${code}</option>`; }).join('')}
      <option value=""${known ? '' : ' selected'}>${otherLabel} (+…)</option></select>
    <input id="${id}" name="${id}" type="tel"${optional ? '' : ' required'} autocomplete="${optional ? 'off' : 'tel-national'}" inputmode="tel" placeholder="21 90000-0000" value="${esc(known ? num0 || '' : value)}"></div></div>`;
}
// Numéro au format international « +55 21900000000 », ou '' s'il n'est pas valable (8 à 15 chiffres au total).
export function phoneValue(form, id) {
  const cc = form.querySelector(`#${id}-cc`).value;
  const raw = form.querySelector(`#${id}`).value.trim();
  let code = cc; let num = onlyDigits(raw);
  if (!cc || raw.startsWith('+')) {
    const d = onlyDigits(raw);
    const known = DIAL_CODES.map(([, c]) => c).sort((a, b) => b.length - a.length).find((c) => d.startsWith(c));
    // v235 : indicatif hors liste écrit avec une espace (« +420 123… ») : on garde celui qui est écrit.
    code = known || (raw.match(/^\+(\d{1,4})\s/) || [])[1] || d.slice(0, 2); num = d.slice(code.length);
  }
  // Le 0 national (ex. 06… en France, 021… au Brésil) ne s'écrit pas en international, sauf en Italie.
  if (code !== '39') num = num.replace(/^0+/, '');
  const total = code.length + num.length;
  return code && num.length >= 6 && total >= 8 && total <= 15 ? `+${code} ${num}` : '';
}
// Lien WhatsApp direct vers un numéro enregistré.
export const waLink = (phone) => { const d = onlyDigits(phone); return d.length >= 8 ? `https://wa.me/${d}` : ''; };

// v152 : clé Pix partiellement masquée selon son type (même règle que mask_pix_typed dans la base).
export function maskPixTyped(key, type) {
  const k = String(key || ''); let d = k.replace(/\D/g, '');
  if (!k) return '—';
  if (type === 'cpf' && d.length === 11) return `•••.${d.slice(3, 6)}.${d.slice(6, 9)}-••`;
  if (type === 'cnpj' && d.length === 14) return `••.${d.slice(2, 5)}.${d.slice(5, 8)}/${d.slice(8, 12)}-••`;
  if (type === 'phone' && d.length >= 10) { if (d.length >= 12 && d.startsWith('55')) d = d.slice(2); return `(${d.slice(0, 2)}) •••••-${d.slice(-4)}`; }
  if (type === 'email' && k.indexOf('@') > 0) return `${k[0]}•••@${k.split('@')[1]}`;
  if (type === 'random' && k.length >= 12) return `${k.slice(0, 4)}…${k.slice(-4)}`;
  return k.length < 5 ? '•••' : `${k.slice(0, 2)}•••${k.slice(-3)}`;
}
// v152 : lien WhatsApp (wa.me) avec un message prêt ; un numéro brésilien sans indicatif reçoit « 55 ».
export function waText(phone, text) {
  let d = String(phone || '').replace(/\D/g, '');
  if (!d) return '';
  if (!String(phone).trim().startsWith('+') && (d.length === 10 || d.length === 11)) d = `55${d}`;
  return `https://wa.me/${d}?text=${encodeURIComponent(text)}`;
}
