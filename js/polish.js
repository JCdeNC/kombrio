// v254 : finitions communes à tous les écrans, y compris ce qui arrive après l'affichage (listes chargées, volets, fenêtres).
// Chaque champ a un nom lisible par un lecteur d'écran, « 15 % » s'écrit comme dans la langue, les tableaux trop larges se
// lisent en fiches sur téléphone, et une fenêtre ouverte prend le curseur et se ferme avec Échap.
import { getLang, percent, t } from './i18n.js';
import { fitTables } from './tables.js';

const FIELDS = 'input:not([type=hidden]):not([type=submit]):not([type=button]), select, textarea';
let seq = 0;
const clean = (s) => (s || '').replace(/\s+/g, ' ').trim();

function nameFields(root) {
  root.querySelectorAll(FIELDS).forEach((f) => {
    if (f.hasAttribute('aria-label') || f.hasAttribute('aria-labelledby') || (f.labels && f.labels.length)) return;
    const box = f.closest('.field');
    const label = box && box.querySelectorAll(FIELDS).length === 1 && box.querySelector('label:not([for])');
    if (label && !label.contains(f)) { if (!f.id) { seq += 1; f.id = `kb-f${seq}`; } label.setAttribute('for', f.id); return; }
    const card = f.closest('form, .card, li, details');
    const title = card && card.querySelector('h1, h2, h3, summary, b');
    const name = clean((box && box.querySelector('label') || {}).textContent) || clean(f.getAttribute('placeholder')) || clean((title || {}).textContent);
    if (name) f.setAttribute('aria-label', name.slice(0, 120));
  });
}
// Espaces de la langue : « Prix : 10 000 R$ » ne se coupe jamais avant « : », « R$ » ou les milliers en français ;
// les autres langues collent les deux-points au mot.
function spaces(v) {
  if (getLang() !== 'fr') return v.replace(/(\S) : /g, '$1: ').replace(/^ : /, ': ');
  return v.replace(/ ([:;!?»])(?=\s|$)/g, '\u00a0$1').replace(/« /g, '«\u00a0').replace(/(\d) (?=\d{3}(\D|$))/g, '$1\u00a0').replace(/(\d) R\$/g, '$1\u00a0R$').replace(/mois-ci/g, 'mois\u2011ci');
}
function percents(root) {
  const walk = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, null);
  for (let n = walk.nextNode(); n; n = walk.nextNode()) {
    const v = n.nodeValue;
    if (/[%:;!?»«]|mois-ci|\d R\$|\d \d{3}/.test(v) && !/^(TEXTAREA|SCRIPT|STYLE|CODE|PRE)$/.test(n.parentNode.nodeName) && !n.parentNode.isContentEditable) {
      const w = spaces(v.includes('%') ? percent(v) : v); if (w !== v) n.nodeValue = w;
    }
  }
}
// Fenêtres : le curseur y entre à l'ouverture ; Échap appuie sur leur bouton « fermer ».
function dialogs() {
  document.querySelectorAll('[role=dialog]').forEach((d) => {
    if (d.dataset.kbDlg) return;
    d.dataset.kbDlg = '1'; d.setAttribute('aria-modal', 'true');
    if (!d.hasAttribute('aria-label') && !d.hasAttribute('aria-labelledby')) { const h = d.querySelector('h1, h2, h3, b'); if (h) d.setAttribute('aria-label', clean(h.textContent)); }
    if (!d.contains(document.activeElement)) { d.tabIndex = -1; d.focus({ preventScroll: true }); }
  });
}
document.addEventListener('keydown', (e) => {
  if (e.key !== 'Escape' || e.defaultPrevented) return;
  const d = Array.from(document.querySelectorAll('[role=dialog]')).pop();
  if (!d) return;
  const x = d.classList.contains('qr-full') ? d : d.querySelector('[data-h=close], [data-rclose], #rf-cancel, #qf-cancel, .fv-close');
  if (x) { e.preventDefault(); x.click(); }
});

// Admin : une liste de plus de 15 lignes montre les 10 premières, puis « Voir plus ». La recherche et les filtres comptent
// sur toute la liste (ils cachent des lignes avec « hidden », on recalcule). À l'impression et dans les PDF : tout.
function shortLists(main) {
  const adm = main.querySelector('.adm-main') || main.closest('.adm-main');
  main.querySelectorAll(adm ? 'table, ul.list' : '.kb-short').forEach((box) => {
    if (box.closest('.st-sheet, .kb-full') || box.parentElement.closest('table')) return;
    const all = box.tagName === 'TABLE' ? Array.from(box.rows).slice(1) : Array.from(box.children);
    const few = adm ? 10 : 5;
    if (all.length <= few + (adm ? 5 : 2) || (box.tagName === 'TABLE' && /^total/i.test(all[all.length - 1].textContent.trim()))) return;
    const cap = Number(box.dataset.cap) || few; const seen = all.filter((x) => !x.hidden);
    seen.forEach((x, i) => { const cut = i >= cap; if (x.classList.contains('kb-cut') !== cut) x.classList.toggle('kb-cut', cut); });
    const left = Math.max(0, seen.length - cap); const host = box.closest('.table-wrap') || box;
    let b = host.nextElementSibling && host.nextElementSibling.classList.contains('kb-more') ? host.nextElementSibling : null;
    if (!b && left) {
      b = document.createElement('button'); b.type = 'button'; b.className = 'btn ghost small kb-more no-print';
      b.onclick = () => { box.dataset.cap = String((Number(box.dataset.cap) || few) + (adm ? 30 : 10)); shortLists(main); fitTables(main); };
      host.parentNode.insertBefore(b, host.nextSibling);
    }
    if (b) { const label = t('list.more', { n: left }); if (b.textContent !== label) b.textContent = label; if (b.hidden !== !left) b.hidden = !left; }
  });
}

let queued = false;
export function polish() {
  const main = document.querySelector('main');
  if (main) { nameFields(main); percents(main); shortLists(main); fitTables(main); }
  document.querySelectorAll('[role=dialog]').forEach((d) => { nameFields(d); percents(d); });
  dialogs();
}
export function watchPolish() {
  new MutationObserver(() => {
    if (queued) return;
    queued = true;
    setTimeout(() => { queued = false; polish(); }, 60);
  }).observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ['hidden'] });
}
