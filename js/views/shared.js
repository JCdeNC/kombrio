// Morceaux d'écran communs à plusieurs pages.
import { bookButton, askButton } from './reservations.js';   // v244
import { blackoutLines } from './blackouts.js';
import { t, tRaw, getLang } from '../i18n.js';
import { esc, initials, fmtDay, money, cents, notify, mapsLink, wazeLink, appleMapsLink, locale, appLink, weekdayList } from '../util.js';
import * as store from '../store.js';
import { loadLeaflet, osmTiles } from '../map.js';   // v247
import { ic } from '../icons.js';


export function guideCard(guide, city) {
  const photo = guide.photo ? `<img src="${esc(guide.photo)}" alt="">` : esc(initials(guide.name));
  return `
    <div class="person">
      <div class="avatar">${photo}</div>
      <div>
        <h2 style="margin:0">${esc(guide.name)}</h2>
        <div class="hint">${t('common.guide')} · ${esc(city.licenseLabel)} ${esc(guide.license || '')}</div>
        ${guide.status === 'validated' ? `<span class="badge ok">${t('common.verified')}</span>` : ''}
      </div>
    </div>`;
}

export function validity(stay, valid, lang) {
  return valid
    ? `<span class="badge ok">${t('stay.valid.until', { day: fmtDay(stay.end, lang) })}</span>`
    : `<span class="badge bad">${t('stay.expired', { day: fmtDay(stay.end, lang) })}</span>`;
}

const STATUS_CLASS = {
  visited: '', zero: '', declared: 'warn', verifying: 'warn', received: 'ok', payout_pending: 'ok', paid: 'ok', disputed: 'bad', cancelled: 'bad',
};
// Le partenaire ne voit pas le reversement au guide : pour lui, tout ce qui est encaissé est « payé ».
const PARTNER_STATUS = { received: 'paid', payout_pending: 'paid' };

export function statusBadge(visit, audience = 'all') {
  const st = audience === 'partner' ? (PARTNER_STATUS[visit.status] || visit.status) : visit.status;
  const key = audience === 'partner' ? `pstatus.${st}` : `status.${st}`;
  return `<span class="badge ${STATUS_CLASS[visit.status] ?? ''}">${t(key)}</span>`;
}

// Ligne de montants vue par le guide : jamais « gagné » tant que Kombrio n'a pas encaissé.
export function guideAmounts(visit, city, lang) {
  const c = (n) => cents(n, city.currency, lang);
  if (visit.status === 'zero') return t('visit.g.zero');
  if (visit.declaredCents == null) return '';
  if (['received', 'payout_pending', 'paid'].includes(visit.status)) {
    return t('visit.g.received', { declared: c(visit.declaredCents), share: c(visit.guideCents) });
  }
  return t('visit.g.expected', { declared: c(visit.declaredCents) });
}

// v74 : écran d'acceptation obligatoire d'une nouvelle version des conditions (guide ou gérant du partenaire).
// accept() renvoie true quand la base a enregistré l'acceptation (version, date, empreinte du texte).
export async function termsGateView({ kind, version, title, accept, signOut }) {
  const tx = await store.termsText(kind, version).catch(() => null);
  return {
    html: `<article class="card terms">
      <h1>${esc(title)}</h1>
      <div class="notice">${t('terms.gate.intro')}</div>
      <p class="hint">${t('terms.gate.version', { v: version })}</p>
      ${tx && tx.body ? tx.body : `<div class="notice bad">${t('err.generic')}</div>`}
      <p class="hint" style="margin-top:16px"><a href="${appLink('client', 'privacidade')}" target="_blank" rel="noopener">${t('privacy.link')}</a></p>
      ${tx && tx.sha256 ? `<p class="hint" style="word-break:break-all">${t('terms.sha', { sha: tx.sha256 })}</p>` : ''}
      ${tx && tx.body ? `<form id="tg" style="margin-top:16px">
        <label style="display:flex;gap:8px;align-items:flex-start;margin-bottom:12px">
          <input type="checkbox" name="ok" required style="width:auto;margin-top:4px"><span>${t('terms.gate.check')}</span></label>
        <button class="btn block">${t('terms.gate.accept')}</button>
        <p class="hint tg-err" style="display:none;color:var(--bad)">${t('err.generic')}</p>
      </form>` : ''}
      ${signOut ? `<button type="button" class="btn block secondary" id="tg-out" style="margin-top:12px">${t('terms.gate.out')}</button>` : ''}
    </article>`,
    mount(root, ctx) {
      const f = root.querySelector('#tg');
      if (f) f.onsubmit = async (e) => {
        e.preventDefault();
        const b = f.querySelector('button');
        b.disabled = true;
        const ok = await accept().catch(() => false);
        if (ok) return ctx.refresh();
        b.disabled = false;
        f.querySelector('.tg-err').style.display = '';
      };
      const o = root.querySelector('#tg-out');
      if (o && signOut) o.onclick = async () => { await signOut(); ctx.refresh(); };
    },
  };
}

export function notFound(key = 'err.notfound', help = '') {   // v254 : dire aussi quoi faire
  return { html: `<div class="card"><h1>${t(key)}</h1>${help ? `<p>${t(help)}</p>` : ''}<a class="btn secondary" href="#/">${t('common.home')}</a></div>` };
}

// Lien « mot de passe oublié » sous un formulaire de connexion (il réutilise l'e-mail saisi).
export function forgotLink() {
  return `<p class="hint" style="margin-top:10px"><a href="#" class="forgot">${t('auth.forgot')}</a></p>`;
}
export function mountForgot(form) {
  form.querySelector('.forgot').onclick = async (e) => {
    e.preventDefault();
    const email = form.querySelector('input[type=email]').value.trim();
    if (!email) { notify(tRaw('auth.forgot.need')); return; }
    try { await store.sendPasswordReset(email); } catch { /* même message : on ne dit pas si le compte existe */ }
    notify(tRaw('auth.forgot.sent'));
  };
}

// Écran affiché après le lien « nouveau mot de passe » reçu par e-mail.
export function resetView() {
  return {
    html: `
      <form class="card" id="reset">
        <h2>${t('auth.reset.title')}</h2>
        <div class="field"><label for="r-pass">${t('auth.password.new')}</label><input id="r-pass" name="password" type="password" required minlength="8" autocomplete="new-password"></div>
        <button class="btn block">${t('auth.reset.submit')}</button>
      </form>`,
    mount(root, ctx) {
      root.querySelector('#reset').onsubmit = async (e) => {
        e.preventDefault();
        const f = Object.fromEntries(new FormData(e.target));
        try { await store.setNewPassword(f.password); ctx.go('', tRaw('auth.reset.done')); } catch { notify(tRaw('auth.reset.err')); }
      };
    },
  };
}

// Vitrine des partenaires (page du client) : fiches avec photo, offre, itinéraire, et filtres par type.
const TYPE_ICON = {
  restaurant: '<svg viewBox="0 0 24 24" width="34" height="34" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M7 3v8M4 3v5a3 3 0 0 0 6 0V3M7 11v10M17 3c-2 2-3 5-3 8h3v10"/></svg>',
  shop: '<svg viewBox="0 0 24 24" width="34" height="34" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M5 8h14l-1 12H6L5 8z"/><path d="M9 8V6a3 3 0 0 1 6 0v2"/></svg>',
  // v210 : activités (script 132)
  activity: '<svg viewBox="0 0 24 24" width="34" height="34" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="9"/><path d="m15.5 8.5-2 5-5 2 2-5z"/></svg>',
  boat: '<svg viewBox="0 0 24 24" width="34" height="34" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 3v12M12 4l6 10h-6M3 17h18l-2 3H5z"/></svg>',
  flight: '<svg viewBox="0 0 24 24" width="34" height="34" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 7h14M10 7v3M5 10h11a3 3 0 0 1 3 3v1H7l-2-4zM8 17h10M10 14v3M16 14v3"/></svg>',
  transport: '<svg viewBox="0 0 24 24" width="34" height="34" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 6h12l4 5v5H3z"/><path d="M15 6v5h4"/><circle cx="7" cy="17" r="2"/><circle cx="16" cy="17" r="2"/></svg>',
  // v216 (script 137) : bar, bijouterie, bien-être, spectacle, autre.
  bar: '<svg viewBox="0 0 24 24" width="34" height="34" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 4h16l-8 9z"/><path d="M12 13v7M8 20h8"/></svg>',
  jewelry: '<svg viewBox="0 0 24 24" width="34" height="34" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M6 3h12l3 6-9 12L3 9z"/><path d="M3 9h18M9 3l3 6 3-6M12 9v12"/></svg>',
  wellness: '<svg viewBox="0 0 24 24" width="34" height="34" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 21c-4-3-7-6-7-10a4 4 0 0 1 7-2.6A4 4 0 0 1 19 11c0 4-3 7-7 10z"/></svg>',
  show: '<svg viewBox="0 0 24 24" width="34" height="34" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 5h16v6a8 8 0 0 1-16 0z"/><path d="M9 10h.01M15 10h.01M9 14c1.5 1.5 4.5 1.5 6 0"/></svg>',
  other: '<svg viewBox="0 0 24 24" width="34" height="34" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="9"/><path d="M12 8v8M8 12h8"/></svg>',
};
export function partnerShowcase(partners, city, notes = null, opts = {}) {
  const list = notes ? [...partners] : [...partners].sort((a, b) => (b.offer || b.offerPromoCents ? 1 : 0) - (a.offer || a.offerPromoCents ? 1 : 0) || a.name.localeCompare(b.name));
  const types = [...new Set(list.map((p) => p.type))];
  const chips = types.length > 1 && opts.chips !== false
    ? `<div class="chips">${['all', ...types].map((k, i) => `<button type="button" class="chip${i ? '' : ' on'}" data-f="${esc(k)}">${k === 'all' ? t('client.filter.all') : t(`ptype.${k}.many`)}</button>`).join('')}</div>`
    : '';
  const photo = (p) => (p.photo && p.photo.startsWith('data:image/') ? `<img src="${esc(p.photo)}" alt="" loading="lazy">` : TYPE_ICON[p.type] || '');
  return `${chips}<div class="pcards">${list.map((p) => `<article class="pcard" data-type="${esc(p.type)}">
      <div class="pphoto">${photo(p)}</div>
      <div class="pbody">
        <h3>${esc(p.name)}</h3>
        ${notes && notes[p.id] ? `<div class="pick-note">${ic('chat', 'ic-s')} ${esc(notes[p.id])}</div>` : ''}
        <div class="hint">${t(`ptype.${p.type}`)}${p.area ? ` · ${esc(p.area)}` : ''}</div>
        ${addressLine(p)}
        ${p.offerPromoCents ? `<div class="offer"><b>${t('client.price')}</b> ${esc(cents(p.offerPromoCents, city.currency, getLang()))} <s class="hint">${esc(cents(p.offerPriceCents, city.currency, getLang()))}</s></div>` : ''}
        ${p.offer ? `<div class="offer"><b>${t('client.offer')}</b> ${esc(p.offer)}</div>` : ''}
        ${p.offerDays && p.offerDays.length && (p.offer || p.offerPromoCents) ? `<div class="hint"><b>${t('client.offer.days', { days: weekdayList(p.offerDays, getLang()) })}</b></div>` : ''}
        ${p.offerEnd && (p.offer || p.offerPromoCents) ? `<div class="hint">${t('client.offer.until', { day: fmtDay(p.offerEnd, getLang()) })}</div>` : ''}
        ${blackoutLines(p, 3)}
        <div class="row" style="gap:8px;flex-wrap:wrap">${opts.book && opts.book[p.id] ? bookButton(p.id, opts.book[p.id]) + askButton(p.id) : ''}
        ${routeButton(p, city)}</div>
      </div>
    </article>`).join('')}</div>`;
}
// v216 (script 137) : les recommandations du guide, rangées par catégorie (ordre des catégories, puis ordre du guide).
// picks = [{ partner_id, note, category }] ; cats = store.recCategories().list.
// v244 : book = { [partnerId]: 'table' | 'experience' } → bouton « Réserver » sur la fiche (lien client).
export function recGroupsHtml(picks, partners, cats, city, book = null) {
  const notes = {}; picks.forEach((x) => { notes[x.partner_id] = x.note || ''; });
  const byCat = {};
  picks.forEach((x) => {
    const p = partners.find((q) => q.id === x.partner_id);
    if (!p) return;
    const k = x.category || (cats.find((c) => c.types.includes(p.type)) || { key: 'other' }).key;
    (byCat[k] = byCat[k] || []).push(p);
  });
  return cats.filter((c) => byCat[c.key]).map((c) => `<section class="rec-group"><h3 class="rec-cat">${t(`rcat.${c.key}`)}</h3>
    ${partnerShowcase(byCat[c.key], city, notes, { chips: false, book })}</section>`).join('');
}
// v216 (D1) : les autres partenaires, repliés, noms et quartier seulement (ni photo ni offre), par ordre alphabétique.
export function othersFolded(list) {
  if (!list.length) return '';
  const l = [...list].sort((a, b) => a.name.localeCompare(b.name));
  return `<details class="rec-others"><summary>${t('rec.c.others', { n: l.length })}</summary>
    <ul class="list">${l.map((p) => `<li><b>${esc(p.name)}</b>${p.area ? ` <span class="hint">· ${esc(p.area)}</span>` : ''}</li>`).join('')}</ul></details>`;
}
// v245 : adresse en clair et bouton « Itinéraire » → petite fenêtre (Google Maps, Waze, Plans, copier, montrer au chauffeur).
export const addressLine = (p) => (p.address ? `<div class="paddr">${ic('pin', 'ic-s')} ${esc(p.address)}</div>` : '');
export function routeButton(p, city) {
  return `<button type="button" class="btn ghost small" data-map="${esc(p.id)}" data-route="${esc(p.id)}" data-rname="${esc(p.name)}"
    data-raddr="${esc(p.address || '')}" data-rarea="${esc(p.area || '')}" data-rcity="${esc(city.name || '')}" data-rlat="${p.lat != null ? esc(String(p.lat)) : ''}" data-rlng="${p.lng != null ? esc(String(p.lng)) : ''}">${t('client.directions')}</button>`;
}
function openRoute(b) {
  const p = { name: b.dataset.rname, address: b.dataset.raddr, area: b.dataset.rarea, lat: b.dataset.rlat || null, lng: b.dataset.rlng || null };
  const cityName = b.dataset.rcity;
  const full = [p.address || p.area, cityName].filter(Boolean).join(' · ');
  const copyText = [p.name, p.address || [p.area, cityName].filter(Boolean).join(', ')].filter(Boolean).join(', ');
  const box = document.createElement('div');
  box.className = 'overlay';
  box.setAttribute('role', 'dialog');
  const link = (href, label) => `<a class="btn block secondary" target="_blank" rel="noopener" href="${esc(href)}">${label}</a>`;
  box.innerHTML = `<div class="card route-sheet" style="width:min(420px,100%);max-height:92vh;overflow:auto;margin:0">
    <h2 style="margin:0 0 4px">${esc(p.name)}</h2>
    ${full ? `<p class="hint" style="margin:0 0 12px">${esc(full)}</p>` : ''}
    <div class="route-btns">
      ${link(mapsLink(p, cityName), 'Google Maps')}
      ${link(wazeLink(p, cityName), 'Waze')}
      ${document.body.classList.contains('ios') || /iPhone|iPad|Macintosh/.test(navigator.userAgent) ? link(appleMapsLink(p, cityName), tRaw('route.apple')) : ''}
      <button type="button" class="btn block" data-rdriver>${t('route.driver')}</button>
      <button type="button" class="btn block ghost" data-rcopy>${t('route.copy')}</button>
      <button type="button" class="btn block ghost" data-rclose>${t('route.close')}</button>
    </div></div>`;
  document.body.appendChild(box);
  const close = () => box.remove();
  box.onclick = (e) => { if (e.target === box) close(); };
  box.querySelector('[data-rclose]').onclick = close;
  box.querySelector('[data-rcopy]').onclick = async () => { try { await navigator.clipboard.writeText(copyText); notify(tRaw('route.copied'), 'ok'); } catch { window.prompt('', copyText); } };
  box.querySelector('[data-rdriver]').onclick = () => {
    // Toujours en portugais : c'est le chauffeur (taxi, Uber) qui lit.
    box.innerHTML = `<div class="driver-card" role="document">
      <p class="driver-ask">Por favor, me leve até:</p>
      <p class="driver-name">${esc(p.name)}</p>
      ${p.address ? `<p class="driver-addr">${esc(p.address)}</p>` : ''}
      <p class="driver-area">${esc([p.area, cityName].filter(Boolean).join(' · '))}</p>
      <p class="driver-thanks">Obrigado!</p>
      <p class="hint">${t('route.driver.hint')}</p>
      <button type="button" class="btn block ghost" data-rclose>${t('route.close')}</button></div>`;
    box.querySelector('[data-rclose]').onclick = close;
  };
}
// v247 : petite carte des lieux (ceux qui ont un point GPS, script 155). Bouton d'abord : la carte ne se charge qu'au toucher.
const withGeo = (list) => list.filter((p) => p.lat != null && p.lng != null);
export function placesMapHtml(list) {
  const n = withGeo(list).length;
  if (!n) return '';
  return `<div class="places-map-wrap"><button type="button" class="btn ghost small" data-pmap>${ic('pin', 'ic-s')} ${t('map.show', { n })}</button>
    <div class="places-map" hidden></div>
    <div class="row places-map-tools" hidden style="gap:8px;margin-top:8px"><button type="button" class="btn ghost small" data-pme>${t('map.me')}</button>
      <button type="button" class="btn ghost small" data-phide>${t('map.hide')}</button></div></div>`;
}
export function mountPlacesMap(root, list, city, { onRoute } = {}) {
  const wrap = root.querySelector('.places-map-wrap');
  if (!wrap) return;
  const pts = withGeo(list);
  const btn = wrap.querySelector('[data-pmap]'); const box = wrap.querySelector('.places-map'); const tools = wrap.querySelector('.places-map-tools');
  let map = null; let L = null;
  btn.onclick = async () => {
    btn.disabled = true;
    try { L = await loadLeaflet(); } catch { btn.disabled = false; notify(tRaw('map.err')); return; }
    btn.hidden = true; box.hidden = false; tools.hidden = false;
    if (map) { map.invalidateSize(); return; }
    map = L.map(box, { scrollWheelZoom: false });
    osmTiles(L).addTo(map);
    const tmp = document.createElement('div');
    pts.forEach((p) => {
      tmp.innerHTML = routeButton(p, city);
      const pop = `<b>${esc(p.name)}</b><br><span class="hint">${t(`ptype.${p.type}`)}${p.area ? ` · ${esc(p.area)}` : ''}</span><div style="margin-top:6px">${tmp.innerHTML}</div>`;
      L.marker([Number(p.lat), Number(p.lng)], { title: p.name }).addTo(map).bindPopup(pop);
    });
    map.on('popupopen', (e) => {
      const b = e.popup.getElement().querySelector('[data-route]');
      if (b) b.onclick = () => { if (onRoute) onRoute(b.dataset.route); openRoute(b); };
    });
    const bounds = L.latLngBounds(pts.map((p) => [Number(p.lat), Number(p.lng)]));
    if (pts.length === 1) map.setView(bounds.getCenter(), 16); else map.fitBounds(bounds, { padding: [30, 30], maxZoom: 16 });
  };
  wrap.querySelector('[data-phide]').onclick = () => { box.hidden = true; tools.hidden = true; btn.hidden = false; btn.disabled = false; };
  // « Où suis-je ? » : la position reste dans le téléphone, rien n'est envoyé ni enregistré.
  wrap.querySelector('[data-pme]').onclick = () => {
    if (!navigator.geolocation || !map) { notify(tRaw('map.me.err')); return; }
    navigator.geolocation.getCurrentPosition((pos) => {
      const me = [pos.coords.latitude, pos.coords.longitude];
      L.circleMarker(me, { radius: 8, color: '#fff', weight: 3, fillColor: '#1a73e8', fillOpacity: 1 }).addTo(map).bindTooltip(tRaw('map.me.here'));
      map.fitBounds(L.latLngBounds([me, ...pts.map((p) => [Number(p.lat), Number(p.lng)])]), { padding: [30, 30], maxZoom: 16 });
    }, () => notify(tRaw('map.me.err')), { enableHighAccuracy: true, timeout: 10000 });
  };
}
export function mountRoutes(root) {
  root.querySelectorAll('[data-route]').forEach((b) => { b.addEventListener('click', () => openRoute(b)); });
}
export function mountShowcase(root) {
  mountRoutes(root);
  root.querySelectorAll('.chip').forEach((b) => {
    b.onclick = () => {
      root.querySelectorAll('.chip').forEach((x) => x.classList.toggle('on', x === b));
      root.querySelectorAll('.pcard').forEach((c) => { c.hidden = b.dataset.f !== 'all' && c.dataset.type !== b.dataset.f; });
    };
  });
}

/* ---------- v58 : tableaux de bord (mois et petit graphique en barres, sans bibliothèque) ---------- */
// Mois « AAAA-MM » d'une date, dans le fuseau de la ville.
export const monthKeyOf = (iso, tz) => new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit' }).format(new Date(iso));
// Les n derniers mois, du plus ancien au plus récent (le mois en cours est le dernier).
export function lastMonths(n, tz) {
  const [y, m] = monthKeyOf(new Date().toISOString(), tz).split('-').map(Number);
  const out = [];
  for (let i = n - 1; i >= 0; i -= 1) { const d = new Date(Date.UTC(y, m - 1 - i, 15)); out.push(d.toISOString().slice(0, 7)); }
  return out;
}
export const shortMonth = (m, lang) => new Intl.DateTimeFormat(locale(lang), { month: 'short', timeZone: 'UTC' }).format(new Date(`${m}-15T12:00:00Z`));
// Variation par rapport au mois précédent : « +20 % », « −5 % » ou « nouveau ».
export function delta(now, before) {
  if (!before) return now ? `<span class="kb-delta up">${t('dash.new')}</span>` : '';
  const p = Math.round(((now - before) / before) * 100);
  return `<span class="kb-delta ${p > 0 ? 'up' : p < 0 ? 'down' : ''}">${p > 0 ? '+' : p < 0 ? '−' : ''}${Math.abs(p)} %</span>`;
}
// rows = [{ label, value, text }] : une barre horizontale par ligne, proportionnelle à la plus grande valeur.
export function barChart(rows) {
  const max = Math.max(1, ...rows.map((r) => r.value || 0));
  return `<div class="kb-bars">${rows.map((r) => `<div class="kb-bar"><span class="kb-bar-l">${esc(r.label)}</span>
      <span class="kb-bar-t"><span class="kb-bar-f" style="width:${Math.round(((r.value || 0) / max) * 100)}%"></span></span>
      <span class="kb-bar-v">${r.text}</span></div>`).join('')}</div>`;
}

/* ---------- v87 : barre d'onglets des apps Guide et Partenaire ---------- */
// Ordinateur : les pastilles habituelles. Téléphone : barre fixée en bas (icône + mot court), à portée du pouce,
// toujours visible pendant le défilement. Les icônes sont dessinées au trait, en currentColor (thème clair ou sombre).
const ICON_PATHS = {
  home: '<path d="M3 11.5 12 4l9 7.5"/><path d="M5.5 10v9.5h13V10"/><path d="M10 19.5v-5h4v5"/>',
  users: '<circle cx="9" cy="8.5" r="3.2"/><path d="M3.5 19c.6-3.2 2.8-5 5.5-5s4.9 1.8 5.5 5"/><circle cx="17" cy="9.5" r="2.4"/><path d="M15.8 14.2c2.4.1 4.1 1.7 4.7 4.3"/>',
  wallet: '<rect x="3" y="6" width="18" height="13" rx="2.5"/><path d="M3 10h18"/><circle cx="16.5" cy="14.5" r="1.2"/>',
  gift: '<rect x="3.5" y="9" width="17" height="11" rx="1.5"/><path d="M3.5 13h17M12 9v11"/><path d="M12 9c-1.5-3.5-5.5-3.5-5.5-1 0 1.5 2.5 1 5.5 1zM12 9c1.5-3.5 5.5-3.5 5.5-1 0 1.5-2.5 1-5.5 1z"/>',
  user: '<circle cx="12" cy="8.5" r="3.8"/><path d="M4.5 20c.9-4 3.8-6.2 7.5-6.2s6.6 2.2 7.5 6.2"/>',
  grid: '<rect x="3.5" y="3.5" width="7" height="7" rx="1.5"/><rect x="13.5" y="3.5" width="7" height="7" rx="1.5"/><rect x="3.5" y="13.5" width="7" height="7" rx="1.5"/><rect x="13.5" y="13.5" width="7" height="7" rx="1.5"/>',
  list: '<path d="M9 6.5h11M9 12h11M9 17.5h11"/><path d="m3.5 6.5 1.3 1.3L7 5.5M3.5 12l1.3 1.3L7 11M3.5 17.5l1.3 1.3L7 16.5"/>',
  card: '<rect x="2.5" y="5.5" width="19" height="13" rx="2.5"/><path d="M2.5 10h19M6 15h4"/>',
  team: '<circle cx="12" cy="7.5" r="3"/><path d="M6.5 19c.5-3.3 2.7-5.3 5.5-5.3s5 2 5.5 5.3"/><circle cx="5" cy="10" r="2"/><circle cx="19" cy="10" r="2"/>',
  percent: '<circle cx="7.5" cy="7.5" r="2.5"/><circle cx="16.5" cy="16.5" r="2.5"/><path d="M18.5 5.5l-13 13"/>',
  gear: '<circle cx="12" cy="12" r="3"/><path d="M12 2.8v2.4M12 18.8v2.4M2.8 12h2.4M18.8 12h2.4M5.5 5.5l1.7 1.7M16.8 16.8l1.7 1.7M5.5 18.5l1.7-1.7M16.8 7.2l1.7-1.7"/>',
  // design v2 : bouton central (QR du guide, scanner du partenaire).
  qr: '<rect x="4" y="4" width="6" height="6" rx="1"/><rect x="14" y="4" width="6" height="6" rx="1"/><rect x="4" y="14" width="6" height="6" rx="1"/><path d="M14 14h2v2h-2zM18 14h2M14 18h2M18 18h2v2M16 16h2v2"/>',
  scan: '<path d="M4 8V5.5A1.5 1.5 0 0 1 5.5 4H8M16 4h2.5A1.5 1.5 0 0 1 20 5.5V8M20 16v2.5a1.5 1.5 0 0 1-1.5 1.5H16M8 20H5.5A1.5 1.5 0 0 1 4 18.5V16"/><path d="M4 12h16"/>',
  help: '<circle cx="12" cy="12" r="8.5"/><path d="M9.6 9.4a2.5 2.5 0 0 1 4.8.9c0 1.6-2.4 2.1-2.4 3.6"/><path d="M12 17h.01"/>',
  today: '<rect x="3.5" y="5" width="17" height="15" rx="2.5"/><path d="M3.5 9.5h17M8 3v4M16 3v4"/><path d="m9 14.5 2 2 4-4"/>',
};
// items : [{ href, label, short, icon, on, count, center, desk, attrs }] (attrs : attributs en plus, ex. data-help-open)
// design v2 : center = gros bouton rond au milieu de la barre (comme « Pagar » des apps de transport) pour l'action QR.
// v130 (lot 5) : texte d'aide replié derrière un petit « ⓘ » (le détail reste à un toucher).
export const infoTip = (html, title = '') => `<details class="ios-info no-print"><summary aria-label="${esc(tRaw('ui.info'))}"><span class="ios-i" aria-hidden="true">i</span>${title ? ` ${title}` : ''}</summary><div class="ios-info-t">${html}</div></details>`;
// v205 : bulle d'aide « i » à côté d'un titre : tip('clé') ou tip('clé', { vars }). Le texte s'ouvre au toucher (js/app.js).
export const tip = (key, vars) => `<button type="button" class="itip no-print" data-tip="${esc(tRaw(key, vars))}" aria-label="${esc(tRaw('ui.info'))}" aria-expanded="false">i</button>`;
// v129 : retour façon iOS, en haut à gauche (« ‹ Clientes »).
export const iosBack = (href, key) => `<a class="ios-back no-print" href="${href}"><span aria-hidden="true">‹</span> ${t(key)}</a>`;
export function appTabs(items) {
  return `<nav class="tabs apptabs no-print">${items.map((x) => `<a href="${x.href}" class="${x.on ? 'on' : ''}${x.center ? ' at-center' : ''}${x.desk ? ' at-desk' : ''}"${x.on ? ' aria-current="page"' : ''}${x.attrs ? ` ${x.attrs}` : ''}>
    ${x.center ? `<span class="atc"><svg viewBox="0 0 24 24" aria-hidden="true">${ICON_PATHS[x.icon] || ''}</svg></span>` : `<svg class="ati" viewBox="0 0 24 24" aria-hidden="true">${ICON_PATHS[x.icon] || ''}</svg>`}<span class="atl">${x.label}</span><span class="ats">${x.short || x.label}</span>${x.count ? `<span class="todo">${x.count}</span>` : ''}</a>`).join('')}</nav>`;
}
