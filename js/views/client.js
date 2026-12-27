// App Client : son QR à montrer, son guide, et les partenaires (avec leur offre s'ils en ont une).
import { stayBlackoutCard } from './blackouts.js';
import { t, tRaw, getLang } from '../i18n.js';
import { esc, fmtDay, stayIsValid, qrSvg, appLink, qrCardBlob, shareOrDownload } from '../util.js';
import * as store from '../store.js';
import { faqList } from '../faq.js';
import { SUPABASE_URL, SUPABASE_KEY, WALLET_GOOGLE } from '../config.js';
import { guideCard, validity, notFound, mountShowcase, recGroupsHtml, othersFolded, placesMapHtml, mountPlacesMap } from './shared.js';
import { reservationsCard, mountReservations, questionsCard, mountQuestions } from './reservations.js';   // v244

const LAST_KEY = 'kombrio-client-stay';

// L'app ouverte sans lien (icône sur l'écran d'accueil) : on rouvre le dernier séjour reçu sur ce téléphone.
export async function clientHome(params, ctx) {
  let last = null;
  try { last = localStorage.getItem(LAST_KEY); } catch { /* rien */ }
  if (last) return { html: '', mount: () => ctx.replace(`c/${last}`) };
  return { html: `<div class="card"><h1>Kombrio</h1><p>${t('client.home')}</p></div>` };
}

// v74 : politique de confidentialité (texte de la base, en portugais), ouverte depuis toutes les applications.
export async function privacyView() {
  const tx = await store.termsText('privacy').catch(() => null);
  return {
    html: `<a class="ios-back no-print" href="#/" data-hist-back><span aria-hidden="true">‹</span> ${t('common.back')}</a>
      <article class="card terms">
      <h1>Política de privacidade · Kombrio</h1>
      ${getLang() !== 'pt' ? `<p class="hint">${t('privacy.ptonly')}</p>` : ''}
      ${tx ? `<p class="hint">Versão ${esc(tx.version)}</p>${tx.body}` : `<div class="notice bad">${t('err.generic')}</div>`}
    </article>`,
  };
}

export async function clientView([token]) {
  const data = token && await store.stayPublic(token);
  if (!data) {
    try { localStorage.removeItem(LAST_KEY); } catch { /* rien */ }
    return notFound('err.qr', 'err.qr.client');
  }
  try { localStorage.setItem(LAST_KEY, token); } catch { /* rien */ }
  const { stay, guide, city } = data;
  const [partners, picks, cats] = await Promise.all([store.publicPartners(city.id), store.stayGuidePicks(token), store.recCategories()]);
  const lang = getLang();
  const valid = stayIsValid(stay, city);
  // v143 (lot I) : séjour terminé, mais certains établissements gardent le client fidèle à son guide.
  const loyal = valid ? [] : await store.stayLoyalPlaces(token).catch(() => []);
  const showQr = valid || loyal.length > 0;
  // v216 (décisions JC du 09/12) : seulement les recommandations de SON guide, par catégorie (au plus N par catégorie,
  // réglé dans l'Admin) ; les autres partenaires sont repliés, noms seulement (D1). Le QR marche chez tous.
  const picked = new Set(picks.map((x) => x.partner_id));
  // v244 (script 154) : « Réserver » sur les lieux recommandés qui prennent les réservations par Kombrio ; suivi des demandes.
  const [book, resList, qList] = valid ? await Promise.all([store.stayBookable(token), store.stayReservations(token), store.stayQuestions(token)]) : [{}, [], []];   // v248 : questions
  const recHtml = recGroupsHtml(picks, partners, cats.list, city, book);
  const others = partners.filter((p) => !picked.has(p.id));
  const first = guide.name.split(/\s+/)[0];
  const recPlaces = partners.filter((p) => picked.has(p.id));   // v247 : carte des lieux recommandés

  return {
    html: `
      <div class="card" style="text-align:center">
        <h1>${t('client.title', { client: stay.client })}</h1>
        <p>${validity(stay, valid, lang)}</p>
        ${!valid && loyal.length ? `<div class="notice ok" style="text-align:left"><b>${t('loyal.c.title')}</b><ul style="margin:6px 0 0;padding-left:18px">${loyal.map((x) => `<li>${esc(x.name)} · ${t('loyal.c.until', { day: fmtDay(x.until, lang) })}</li>`).join('')}</ul></div>` : ''}
        ${showQr ? `<button type="button" class="qr qr-tap" id="qrbig" aria-label="${esc(tRaw('client.qr.tap'))}">${qrSvg(appLink('partner', `s/${stay.token}`))}</button>
          <p class="hint qr-tap-hint">${t('client.qr.tap')}</p>
          <p><b>${t('client.show')}</b></p>
          ${stay.code ? `<p class="client-code">${t('client.code', { code: stay.code })}</p>` : ''}
          ${valid ? `<p class="hint">${t('client.people', { n: stay.people, end: fmtDay(stay.end, lang) })}</p>` : ''}
          ${keepQrHtml()}`
          : `<p>${t('client.expired')}</p>`}
      </div>
      ${valid ? stayBlackoutCard(partners, stay.start, stay.end) : ''}
      <div class="card">
        <p class="hint">${t('client.yourguide')}</p>
        ${guideCard(guide, city)}
      </div>
      ${resList.length || qList.length ? `<div class="card" id="res-card"><h2>${t('res.title.q')}</h2>${reservationsCard(resList)}${questionsCard(qList)}</div>` : ''}
      ${recHtml || showQr ? `<div class="card pick-card"><h2>${t('rec.c.title', { guide: first })}</h2>
        ${recHtml ? `<p class="hint">${t('rec.c.update', { guide: first })}</p>${placesMapHtml(recPlaces)}${recHtml}` : `<p class="hint">${t('rec.c.none', { guide: first })}</p>`}
        ${partners.some((p) => (p.offer || p.offerPromoCents) && picked.has(p.id)) ? `<p class="hint">${t('client.partners.hint')}</p>` : ''}</div>` : ''}
      <div class="card">
        ${showQr ? `<p class="hint" style="margin-top:0">${t('client.onlylist')}</p>
        ${othersFolded(others)}` : ''}
        <p class="hint" style="margin:12px 0 0;padding:10px 12px;background:var(--bg);border-radius:10px">${t('client.disclosure')}
          ${t('client.data')} <a href="#/privacidade">${t('privacy.link')}</a></p>
      </div>
      <div class="card"><h2>${t('help.faq.title')}</h2>${faqList('client', lang)}</div>`,
    mount(root, ctx) {
      mountShowcase(root);
      mountPlacesMap(root, recPlaces, city, { onRoute: (id) => store.stayTrack(token, 'map', id) });   // v247
      mountReservations(root, { token, by: 'client', stay, city, partners, list: resList, refresh: (m) => ctx.refresh(m) });
      mountQuestions(root, { token, by: 'client', partners, list: qList, refresh: (m) => ctx.refresh(m) });   // v248
      // v216 (script 138) : mesure sans donnée personnelle — page ouverte, « Itinéraire » touché.
      store.stayTrack(token, 'open');
      root.querySelectorAll('[data-map]').forEach((a) => { a.addEventListener('click', () => store.stayTrack(token, 'map', a.dataset.map)); });
      // v130 (lot 5) : QR en plein écran au toucher (comme une carte d'embarquement), fond blanc, toucher pour fermer.
      const big = root.querySelector('#qrbig');
      if (big) big.onclick = () => {
        const box = document.createElement('div'); box.className = 'qr-full'; box.setAttribute('role', 'dialog');
        box.innerHTML = `<div class="qr-full-in">${big.innerHTML}<b>${esc(stay.client)}</b>${stay.code ? `<span>${esc(tRaw('client.code', { code: stay.code }).replace(/<[^>]+>/g, ''))}</span>` : ''}<small>${esc(tRaw('client.qr.close'))}</small></div>`;
        box.onclick = () => box.remove();
        document.body.appendChild(box);
      };
      const b = root.querySelector('#saveqr');
      if (b) {
        b.onclick = async () => {
          const blob = await qrCardBlob(appLink('partner', `s/${stay.token}`), {
            title: stay.client, line1: tRaw('client.valid.until', { end: fmtDay(stay.end, lang) }), line2: tRaw('client.show'),
          });
          await shareOrDownload(blob, 'kombrio-qr.png', tRaw('client.show'));
        };
      }
      const gw = root.querySelector('#gwallet');
      if (gw) gw.onclick = () => openGoogleWallet(gw, stay.token, lang);
      const ih = root.querySelector('#ioshome');
      if (ih) {
        // L'icône rouvre CE séjour : client/index.html ne charge pas le manifeste sur iPhone.
        ih.onclick = () => {
          const steps = root.querySelector('#ioshome-steps');
          steps.hidden = !steps.hidden;
          ih.setAttribute('aria-expanded', String(!steps.hidden));
        };
      }
    },
  };
}

// v149 : un seul bouton pour garder le QR, adapté au téléphone (Android : Google Wallet ; sinon : dans les photos) ;
// les autres façons sont dans « Outras opções ».
function keepQrHtml() {
  const save = (cls) => `<button type="button" class="btn block${cls}" id="saveqr">${t('client.saveqr')}</button>`;
  const wallet = showGoogleWallet() ? `<button type="button" class="btn block wallet-google" id="gwallet">${t('client.wallet.google')}</button>` : '';
  const more = [wallet ? save(' secondary') : '', showIosHome() ? iosHomeHtml() : ''].filter(Boolean).join('');
  return `${wallet || save('')}
    <p class="hint" style="margin-top:8px">${t('client.saveqr.hint')}</p>
    ${more ? `<details class="rs-more keep-more"><summary>${t('client.more')}</summary>${more}</details>` : ''}`;
}

// iPhone/iPad dans Safari (pas déjà ouvert depuis l'icône) : Apple ne permet pas d'ajouter
// l'icône pour le client, on lui montre les deux gestes.
function showIosHome() {
  const ios = /iPhone|iPad|iPod/i.test(navigator.userAgent)
    || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  return ios && !navigator.standalone;
}

const SHARE_ICON = `<svg class="ios-share" viewBox="0 0 24 24" width="18" height="18" aria-hidden="true"><path d="M12 3v12M7.5 7.5 12 3l4.5 4.5M6 11H5v10h14V11h-1" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>`;

function iosHomeHtml() {
  return `<button type="button" class="btn block secondary" id="ioshome" aria-expanded="false" aria-controls="ioshome-steps" style="margin-top:12px">${t('client.ioshome')}</button>
    <ol class="ios-steps" id="ioshome-steps" hidden>
      <li>${t('client.ioshome.step0')}</li>
      <li>${t('client.ioshome.step1')} ${SHARE_ICON}</li>
      <li>${t('client.ioshome.step2')}</li>
    </ol>`;
}

// Carteira do Google : pas sur iPhone/iPad (la Carteira da Apple viendra à sa place).
function showGoogleWallet() {
  return WALLET_GOOGLE && !/iPhone|iPad|iPod/i.test(navigator.userAgent);
}

// La fonction Supabase signe le pass, puis on ouvre la page Google qui l'ajoute à la carteira.
async function openGoogleWallet(button, token, lang) {
  button.disabled = true;
  try {
    const r = await fetch(`${SUPABASE_URL}/functions/v1/carteira-google?token=${encodeURIComponent(token)}&lang=${lang}`, {
      headers: { apikey: SUPABASE_KEY },
    });
    const d = await r.json();
    if (!d.url) throw new Error(d.error || 'wallet');
    window.location.href = d.url;
  } catch {
    alert(tRaw('client.wallet.error'));
  } finally {
    button.disabled = false;
  }
}

// v140 (lot F) : page publique du guide (#/l/<L-…>) : sa carte et les lieux qu'il recommande, à envoyer avant le voyage.
// N'enregistre rien : pour que l'établissement compte la visite, le client montre le QR de séjour créé par son guide.
export async function catalogView([token]) {
  const data = token && await store.guideCatalog(token);
  if (!data) return notFound('err.qr', 'err.qr.client');
  const city = { id: data.city.id, name: data.city.name, currency: data.city.currency, timezone: data.city.timezone };
  const [partners, cats] = await Promise.all([store.publicPartners(city.id), store.recCategories()]);
  // v216 (D5) : mêmes limites par catégorie que sur la page du client (appliquées par la base, script 137).
  const recHtml = recGroupsHtml(data.picks || [], partners, cats.list, city);
  const g = data.guide; const shown = g.badge_name || g.name;
  const ph = g.photo ? `<img src="${esc(g.photo)}" alt="">` : esc(String(shown || '?').split(/\s+/).map((w) => w[0]).slice(0, 2).join('').toUpperCase());
  return {
    html: `<div class="card"><div class="person"><div class="avatar">${ph}</div><div>
        <h1 style="margin:0">${esc(shown)}</h1><div class="hint">${t('pick.pub.role', { city: city.name })} · ${esc(g.code || '')}</div></div></div>
        <p style="margin-top:12px">${t('pick.pub.intro')}</p></div>
      <div class="card pick-card"><h2>${t('pick.pub.title')}</h2>${recHtml || `<p class="hint">${t('pick.pub.none')}</p>`}</div>
      <div class="card"><p class="hint" style="margin:0">${t('pick.pub.qr')}</p></div>`,
    mount(root) { mountShowcase(root); },
  };
}
