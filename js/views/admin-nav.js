// v177 : navigation de l'Admin. UN SEUL endroit à modifier pour ajouter ou déplacer une page :
//   1. ajouter sa clé dans une rubrique de SECTIONS ; 2. son écran dans VIEWS (admin.js) ; 3. ses textes admin.tab.* et admin.desc.*
// Ordinateur : colonne à gauche (rubrique ouverte = ses pages). Téléphone : barre en bas (rubriques) + pages de la rubrique en haut.
// Les adresses (#/payments, #/partners…) ne changent pas : les anciens liens et les e-mails restent bons.
import { t, tRaw } from '../i18n.js';
import { esc, cents } from '../util.js';

export const SECTIONS = [
  { k: 'home', icon: 'home', tabs: ['dashboard', 'evolucao', 'alertas', 'avisos'] },
  { k: 'money', icon: 'money', tabs: ['dinheiro', 'payments', 'payouts'], more: { transactions: 'dinheiro', pix: 'dinheiro', inss: 'dinheiro', releve: 'dinheiro' } },
  { k: 'network', icon: 'people', tabs: ['rede', 'partners', 'validations', 'recos'], more: { accountants: 'rede', origins: 'rede' } },
  { k: 'company', icon: 'company', tabs: ['societe', 'documentos', 'prazos', 'financas', 'empresa'],   // v189 : version calme ; « more » = pages détaillées, rangées sous leur page simple
    more: { agenda: 'prazos', declaracoes: 'prazos', factures: 'financas', simples: 'financas', optim: 'financas', compta: 'financas', cofre: 'documentos', provas: 'documentos', veille: 'empresa', comunicacoes: 'empresa', regles: 'empresa', ltda: 'empresa', pilotage: 'empresa' } },
  { k: 'manage', icon: 'gear', tabs: ['ajustes'], more: { plans: 'ajustes', trends: 'ajustes', cities: 'ajustes', journal: 'ajustes' } },
];
export const TABS = SECTIONS.reduce((l, s) => l.concat(s.tabs, Object.keys(s.more || {})), []);
export const parentOf = (tab) => { const s = SECTIONS.find((x) => x.more && x.more[tab]); return s ? s.more[tab] : ''; };
// Ordre de « À faire maintenant » : ce qui bloque l'argent ou une personne d'abord.
export const PRIORITY = ['alertas', 'payments', 'payouts', 'pix', 'transactions', 'partners', 'validations', 'plans', 'accountants', 'inss', 'agenda'];

const I = {
  home: '<path d="M3 10.5 12 3l9 7.5V20a1 1 0 0 1-1 1h-5v-6H9v6H4a1 1 0 0 1-1-1Z"/>',
  money: '<rect x="2.5" y="5" width="19" height="14" rx="2.5"/><circle cx="12" cy="12" r="2.8"/><path d="M6 9.5v5M18 9.5v5"/>',
  people: '<path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M22 21v-2a4 4 0 0 0-3-3.87"/><path d="M16 3.13a4 4 0 0 1 0 7.75"/>',
  company: '<path d="M3 21h18M5 21V10M9 21V10M15 21V10M19 21V10M12 3 3 8h18Z"/>',
  gear: '<path d="M4 6h9M17 6h3M4 12h3M11 12h9M4 18h11M19 18h1"/><circle cx="15" cy="6" r="2"/><circle cx="9" cy="12" r="2"/><circle cx="17" cy="18" r="2"/>',
  find: '<circle cx="11" cy="11" r="7"/><path d="m20 20-3.8-3.8"/>',
};
const svg = (n) => `<svg class="adi" viewBox="0 0 24 24" aria-hidden="true" focusable="false">${I[n] || ''}</svg>`;
const href = (k) => (k === 'dashboard' ? '#/' : `#/${k}`);
const count = (n) => (n ? `<span class="adb" aria-label="${esc(tRaw('admin.todo.hint'))} : ${n}">${n > 99 ? '99+' : n}</span>` : '');
export const sectionOf = (tab) => SECTIONS.find((s) => s.tabs.indexOf(tab) >= 0 || (s.more && s.more[tab])) || SECTIONS[0];
// Rubrique touchée : sa première page qui a quelque chose à faire, sinon sa première page (l'Accueil reste l'Accueil).
// v193 : chaque rubrique s'ouvre sur sa page simple.
const entry = (s) => s.tabs[0];
const sum = (s, todo) => s.tabs.concat(Object.keys(s.more || {})).reduce((n, k) => n + (k === 'agenda' ? 0 : todo[k] || 0), 0);

export function adminShell({ tab, todo, email, html, bare }) {
  const cur = sectionOf(tab); const up = parentOf(tab);
  const page = (k, cls) => `<a href="${href(k)}" class="${cls}${k === tab || k === up ? ' on' : ''}"${k === tab ? ' aria-current="page"' : ''}><span>${t(`admin.tab.${k}`)}</span>${count(todo[k])}</a>`;
  return `<div class="adm">
    <aside class="adm-side no-print">
      <button type="button" class="adm-find" data-adm-find>${svg('find')}<span>${t('admin.find')}</span><kbd>/</kbd></button>
      <nav aria-label="${esc(tRaw('admin.menu'))}">${SECTIONS.map((s) => `<div class="adm-sec${s === cur ? ' open' : ''}">
        <a class="adm-sec-a" href="${href(entry(s, todo))}">${svg(s.icon)}<span>${t(`admin.sec.${s.k}`)}</span>${s === cur ? '' : count(sum(s, todo))}</a>
        ${s === cur ? `<div class="adm-pages">${s.tabs.map((k) => page(k, 'adm-page')).join('')}</div>` : ''}</div>`).join('')}</nav>
      <div class="adm-me"><span class="hint">${esc(email)}</span><button type="button" class="btn ghost small" data-logout>${t('common.logout')}</button></div>
    </aside>
    <div class="adm-main">
      <div class="adm-head${bare ? ' adm-bare' : ''}"><div>${up ? `<a class="sc-back" href="#/${up}">← ${t(`admin.tab.${up}`)}</a>` : `<p class="adm-crumb">${t(`admin.sec.${cur.k}`)}</p>`}<h1>${t(`admin.tab.${tab}`)}</h1><p class="hint adm-desc">${t(`admin.desc.${tab}`)}</p></div>
        <button type="button" class="adm-find-m no-print" data-adm-find aria-label="${esc(tRaw('admin.find'))}">${svg('find')}</button></div>
      <nav class="adm-sub no-print" aria-label="${esc(tRaw(`admin.sec.${cur.k}`))}">${cur.tabs.length > 1 ? cur.tabs.map((k) => page(k, 'adm-pill')).join('') : ''}</nav>
      ${html}
      <div class="adm-me adm-me-m no-print"><span class="hint">${esc(email)}</span><button type="button" class="btn ghost small" data-logout>${t('common.logout')}</button></div>
    </div>
    <nav class="tabs apptabs adm-bar no-print" aria-label="${esc(tRaw('admin.menu'))}">${SECTIONS.map((s) => `<a href="${href(entry(s, todo))}" class="${s === cur ? 'on' : ''}"${s === cur ? ' aria-current="true"' : ''}>
      <svg class="ati" viewBox="0 0 24 24" aria-hidden="true">${I[s.icon]}</svg><span class="ats">${t(`admin.sec.${s.k}`)}</span>${sum(s, todo) ? `<span class="todo">${sum(s, todo)}</span>` : ''}</a>`).join('')}</nav>
  </div>`;
}

// Recherche : pages, établissements, guides, transactions (par numéro). Touche « / » sur ordinateur.
const norm = (s) => String(s || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
export function searchItems(data, visitRef) {
  const l = TABS.map((k) => ({ kind: 'page', name: tRaw(`admin.tab.${k}`), sub: tRaw(`admin.desc.${k}`), tab: k, words: `${tRaw(`admin.tab.${k}`)} ${tRaw(`admin.desc.${k}`)} ${tRaw(`admin.sec.${sectionOf(k).k}`)}` }));
  (data.partnerList || []).forEach((p) => l.push({ kind: 'partner', name: p.name, sub: [p.area, p.managerName].filter(Boolean).join(' · '), tab: `partners/${p.id}`, direct: true, words: `${p.name} ${p.area || ''} ${p.managerName || ''} ${p.managerEmail || ''} ${p.taxId || ''}` }));
  (data.guides || []).forEach((g) => l.push({ kind: 'guide', name: g.name, sub: [g.code, g.email].filter(Boolean).join(' · '), tab: `validations/${g.id}`, direct: true, words: `${g.name} ${g.badgeName || ''} ${g.code || ''} ${g.email || ''} ${g.phone || ''}` }));
  (data.visits || []).slice(0, 2000).forEach((v) => { const r = visitRef(v); l.push({ kind: 'tx', name: r, sub: v.declaredCents != null ? cents(v.declaredCents, 'BRL', 'pt') : '', tab: 'transactions', words: `${r} ${v.code || ''} ${v.num || ''}`, find: r }); });
  return l.map((x) => ({ ...x, n: norm(x.words) }));
}
export function searchIn(items, q) {
  const w = norm(q).split(/\s+/).filter(Boolean);
  if (!w.length) return items.filter((x) => x.kind === 'page');
  const rank = (x) => (norm(x.name).indexOf(w[0]) === 0 ? 0 : 1) + ({ page: 0, partner: 0.1, guide: 0.2, tx: 0.3 })[x.kind];
  return items.filter((x) => w.every((y) => x.n.indexOf(y) >= 0)).sort((a, b) => rank(a) - rank(b)).slice(0, 25);
}

let keyHandler = null;
export function mountAdminShell(root, ctx, { data, visitRef, logout }) {
  root.querySelectorAll('[data-logout]').forEach((b) => { b.onclick = logout; });
  let items = null;
  const open = () => {
    if (document.querySelector('.adm-search')) return;
    items = items || searchItems(data, visitRef);
    const o = document.createElement('div');
    o.className = 'overlay adm-search';
    o.innerHTML = `<div class="sheet" role="dialog" aria-modal="true" aria-label="${esc(tRaw('admin.find'))}"><div class="adm-s-head">${svg('find')}<input type="search" placeholder="${esc(tRaw('admin.find.ph'))}" aria-label="${esc(tRaw('admin.find'))}" autocomplete="off"><button type="button" class="btn ghost small">${t('common.close')}</button></div><div class="adm-s-list"></div></div>`;
    document.body.appendChild(o);
    const inp = o.querySelector('input'); const list = o.querySelector('.adm-s-list');
    let res = []; let at = 0;
    const close = () => o.remove();
    const go = (x) => {
      close();
      if (x.kind !== 'page' && !x.direct) { try { sessionStorage.setItem('kb-adm-find', x.find || x.name); } catch (e) { /* rien */ } }
      ctx.go(x.tab === 'dashboard' ? '' : x.tab);
    };
    const draw = () => {
      res = searchIn(items, inp.value); at = Math.min(at, Math.max(0, res.length - 1));
      list.innerHTML = res.length ? res.map((x, i) => `<button type="button" class="adm-s-row${i === at ? ' on' : ''}" data-i="${i}"><span><b>${esc(x.name)}</b>${x.sub ? `<small>${esc(x.sub)}</small>` : ''}</span><em>${t(`admin.find.${x.kind}`)}</em></button>`).join('') : `<p class="hint">${t('admin.find.none')}</p>`;
      list.querySelectorAll('[data-i]').forEach((b) => { b.onclick = () => go(res[Number(b.dataset.i)]); });
    };
    inp.oninput = () => { at = 0; draw(); };
    o.onkeydown = (e) => {
      if (e.key === 'Escape') close();
      else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault(); at = Math.max(0, Math.min(res.length - 1, at + (e.key === 'ArrowDown' ? 1 : -1))); draw();
        const on = list.querySelector('.on'); if (on) on.scrollIntoView({ block: 'nearest' });
      } else if (e.key === 'Enter' && res[at]) { e.preventDefault(); go(res[at]); }
    };
    o.onclick = (e) => { if (e.target === o) close(); };
    o.querySelector('.btn').onclick = close;
    draw(); inp.focus();
  };
  root.querySelectorAll('[data-adm-find]').forEach((b) => { b.onclick = open; });
  if (keyHandler) document.removeEventListener('keydown', keyHandler);
  keyHandler = (e) => {
    if (!document.querySelector('.adm')) return;
    const el = document.activeElement; const typing = el && (/^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName) || el.isContentEditable);
    if ((e.key === '/' && !typing && !e.metaKey && !e.ctrlKey) || ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k')) { e.preventDefault(); open(); }
  };
  document.addEventListener('keydown', keyHandler);
  // Téléphone : la page ouverte reste visible dans la ligne qui défile.
  const pill = root.querySelector('.adm-sub .on'); if (pill) { const n = pill.parentNode; n.scrollLeft = Math.max(0, pill.offsetLeft - n.offsetLeft - 60); }
  // Après une recherche : aller à la personne et l'entourer un instant.
  let want = '';
  try { want = sessionStorage.getItem('kb-adm-find') || ''; sessionStorage.removeItem('kb-adm-find'); } catch (e) { /* rien */ }
  if (want) setTimeout(() => {
    const el = Array.prototype.find.call(root.querySelectorAll('.adm-main b, .adm-main td, .adm-main h3, .adm-main summary'), (x) => norm(x.textContent).indexOf(norm(want)) >= 0);
    if (!el) return;
    for (let p = el.parentElement; p; p = p.parentElement) if (p.tagName === 'DETAILS') p.open = true;
    const box = el.closest('li, tr, details') || el;
    // Ligne repliée par « Voir plus » : on déplie la liste pour la montrer.
    const cut = el.closest('.kb-cut'); if (cut) { const l = cut.closest('table, ul'); l.dataset.cap = '9999'; Array.prototype.forEach.call(l.querySelectorAll('.kb-cut'), (x) => x.classList.remove('kb-cut')); }
    box.scrollIntoView({ block: 'center' }); box.classList.add('adm-hit'); setTimeout(() => box.classList.remove('adm-hit'), 2600);
  }, 60);
}

// v193 : sur les pages détaillées, chaque carte devient un volet. La première est ouverte ; ce qu'on ouvre reste ouvert après un enregistrement.
// Les cartes sont déplacées, pas recréées : leurs boutons et formulaires gardent leurs gestes. À appeler après le mount de la page.
export function foldCards(root, tab, waiting) {
  const main = root.querySelector('.adm-main'); if (!main) return;
  const cards = Array.prototype.filter.call(main.querySelectorAll('.card'), (c) => { const p = c.parentNode; return c.tagName !== 'DETAILS' && c.tagName !== 'A' && !c.closest('details, .overlay') && (p === main || /pf-cols|pd-cols|adm-home/.test(p.className) || (p.parentNode && /pf-cols|adm-home/.test(p.parentNode.className))) && c.querySelector('h2'); });
  if (cards.length < 2) return;
  const key = `kb-fold-${tab}`; let saved = null; try { saved = JSON.parse(sessionStorage.getItem(key) || 'null'); } catch (e) { saved = null; }
  cards.forEach((c, i) => {
    const h = c.querySelector('h2'); const d = document.createElement('details'); d.className = 'sc-fold kb-fold'; const s = document.createElement('summary');
    const name = document.createElement('b'); name.innerHTML = h.innerHTML; s.appendChild(name);
    const head = h.parentNode; const badge = head !== c && !name.querySelector('.badge') ? head.querySelector('.badge') : null; if (badge) { s.appendChild(badge.cloneNode(true)); badge.classList.add('kb-h'); }   // une seule fois : dans le titre du volet
    d.appendChild(s); c.parentNode.insertBefore(d, c); d.appendChild(c); h.classList.add('kb-h');
    if (c.id) d.setAttribute('data-for', c.id);
    const id = `${i}:${name.textContent.replace(/\d+/g, '').trim().slice(0, 40)}`;
    d.open = saved && id in saved ? saved[id] : i === 0;
    // Quelque chose attend : les cartes qui portent une action restent ouvertes, rien d'urgent n'est caché. Une alerte rouge non plus.
    if ((waiting && c.querySelector('li .btn:not(.ghost), tr .btn:not(.ghost), li form .btn')) || c.querySelector('.notice.bad, .badge.bad')) d.open = true;
    d.addEventListener('toggle', () => { try { const o = JSON.parse(sessionStorage.getItem(key) || '{}'); o[id] = d.open; sessionStorage.setItem(key, JSON.stringify(o)); } catch (e) { /* rien */ } });
  });
}
