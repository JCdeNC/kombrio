// Point d'entrée commun aux 4 applications : Client, Partenaire, Guide, Administrateur.
// Chaque application a son dossier (client/, partner/, guide/, admin/) et sa page index.html
// qui indique laquelle elle est (window.KOMBRIO_APP). Elle n'ouvre que ses propres écrans.
import { t, tRaw, LANGS, GUIDE_ONLY_LANGS, RICH_APPS, chosenLang, chooseLang, useLang, getLang, browserLang, setLangScope, onLangMissing, percent } from './i18n.js';
import { esc, maskMoney } from './util.js';
import * as store from './store.js';
import { VERSION, RELEASE, VERSION_DATE } from './version.js';
import { captureOrigin } from './origin.js';
import { openFile, inApp } from './fileview.js';   // v208
import { polish, watchPolish } from './polish.js';   // v254
// v250 : chaque écran n'est téléchargé que lorsqu'on l'ouvre (la page touriste ne charge plus l'Admin, le restaurant ni le guide).
const lazy = (path, name) => (...args) => import(path).then((m) => m[name](...args));
const homeView = lazy('./views/home.js', 'homeView');
const guideView = lazy('./views/guide.js', 'guideView');
const clientView = lazy('./views/client.js', 'clientView');
const clientHome = lazy('./views/client.js', 'clientHome');
const privacyView = lazy('./views/client.js', 'privacyView');
const catalogView = lazy('./views/client.js', 'catalogView');
const scanView = lazy('./views/scan.js', 'scanView');
const partnerView = lazy('./views/partner.js', 'partnerView');
const partnerHome = lazy('./views/partner.js', 'partnerHome');
const reportView = lazy('./views/partner.js', 'reportView');
const activateView = lazy('./views/partner.js', 'activateView');
const signupView = lazy('./views/partner.js', 'signupView');
const termsView = lazy('./views/partner.js', 'termsView');
const staffEnrollView = lazy('./views/partner.js', 'staffEnrollView');
const groupQrView = lazy('./views/partner.js', 'groupQrView');
const companyInviteRoute = lazy('./views/partner.js', 'companyInviteRoute');
const simulatorRoute = lazy('./views/simulator.js', 'simulatorRoute');
const calculatorRoute = lazy('./views/calculator.js', 'calculatorRoute');
const accountantSignupView = lazy('./views/accountants.js', 'accountantSignupView');
const accountantSpaceView = lazy('./views/accountants.js', 'accountantSpaceView');
const installView = lazy('./views/install.js', 'installView');
const tutoView = lazy('./views/tuto.js', 'tutoView');
const startHereView = lazy('./views/comecar.js', 'startHereView');   // v225
const adminView = lazy('./views/admin.js', 'adminView');
const verifyView = lazy('./views/verify.js', 'verifyView');

const APP = window.KOMBRIO_APP || 'hub';
const ICON = new URL('../icon.svg', import.meta.url).href;

// routes : premier mot de l'adresse (#/c/…, #/p/…) → écran. "all" : l'écran reçoit toute l'adresse.
const APPS = {
  hub: { routes: { '': homeView }, lang: 'pt' },
  client: { routes: { '': clientHome, c: clientView, l: catalogView, privacidade: privacyView }, lang: 'client' },
  partner: { routes: { '': partnerHome, s: scanView, p: partnerView, r: reportView, ativar: activateView, termos: termsView, parceria: signupView, equipe: staffEnrollView, gg: groupQrView, grupo: companyInviteRoute, instalar: installView, tuto: tutoView, comecar: () => startHereView('partner'), simulador: simulatorRoute, calculadora: calculatorRoute, contador: accountantSignupView, a: accountantSpaceView }, lang: 'pt', langs: ['pt', 'fr'] },   // v156 : en/es pas traduits pour l'établissement (audit 01/12)
  guide: { routes: { '': guideView }, lang: 'pt', all: true },
  admin: { routes: { '': adminView }, lang: 'fr', langs: ['fr', 'pt'], all: true },
  verify: { routes: { '': verifyView }, lang: 'pt', all: true },
};
const conf = APPS[APP] || APPS.hub;
setLangScope(APP);
captureOrigin();   // v175 : lien ?o=…
// v155 : thèmes au choix (Réglages). Fresh par défaut pour tous ; le choix est gardé sur cet appareil.
const THEMES = [['fresh', 'Fresh'], ['solar', 'Solar'], ['pulse', 'Pulse'], ['electric', 'Electric Pop'], ['neon', 'Neon Wave'], ['voltage', 'Voltage']];
function themeActuel() { try { return localStorage.getItem('kombrio-theme') || 'fresh'; } catch (e) { return 'fresh'; } }
function appliquerTheme(th) {
  if (th && th !== 'fresh') document.documentElement.setAttribute('data-theme', th); else document.documentElement.removeAttribute('data-theme');
}
appliquerTheme(themeActuel());

// v202 : montants à la brésilienne dans tous les champs data-money (écoute en premier : les totaux lisent déjà le bon chiffre).
// v205 : bulles d'aide « i » (.itip[data-tip]) : une seule ouverte à la fois, fermée en touchant ailleurs, en défilant ou avec Échap.
let tipOpen = null;
const tipClose = () => { if (!tipOpen) return; tipOpen.pop.remove(); tipOpen.btn.setAttribute('aria-expanded', 'false'); tipOpen = null; };
document.addEventListener('click', (e) => {
  const b = e.target && e.target.closest ? e.target.closest('.itip[data-tip]') : null;
  if (!b) { if (tipOpen && !(e.target.closest && e.target.closest('.itip-pop'))) tipClose(); return; }
  e.preventDefault(); e.stopPropagation();
  if (tipOpen && tipOpen.btn === b) { tipClose(); return; }
  tipClose();
  const pop = document.createElement('div'); pop.className = 'itip-pop'; pop.setAttribute('role', 'tooltip'); pop.textContent = b.getAttribute('data-tip');
  document.body.appendChild(pop);
  const r = b.getBoundingClientRect(); const w = Math.min(300, document.documentElement.clientWidth - 24); pop.style.maxWidth = `${w}px`;
  const pw = pop.offsetWidth; const left = Math.max(12, Math.min(r.left + window.scrollX - 16, window.scrollX + document.documentElement.clientWidth - pw - 12));
  let top = r.bottom + window.scrollY + 10;
  if (r.bottom + pop.offsetHeight + 16 > window.innerHeight && r.top > pop.offsetHeight + 16) { top = r.top + window.scrollY - pop.offsetHeight - 10; pop.classList.add('up'); }
  pop.style.left = `${left}px`; pop.style.top = `${top}px`; pop.style.setProperty('--ax', `${Math.max(8, r.left + window.scrollX - left + 5)}px`);
  b.setAttribute('aria-expanded', 'true'); tipOpen = { btn: b, pop };
}, true);
document.addEventListener('keydown', (e) => { if (e.key === 'Escape') tipClose(); });
window.addEventListener('scroll', tipClose, { passive: true });
window.addEventListener('hashchange', tipClose);
// v208 : un lien « télécharger » (data:/blob:) ouvre le fichier DANS l'app sur téléphone (sinon pas de retour possible).
document.addEventListener('click', (e) => {
  const a = e.target.closest && e.target.closest('a[download]');
  if (!a || !inApp()) return;
  const h = a.getAttribute('href') || '';
  if (!/^(data|blob):/.test(h)) return;
  e.preventDefault();
  openFile({ src: h, name: a.getAttribute('download') || undefined });
}, true);
// v208 : « ‹ Retour » qui revient à l'écran d'avant quand on ne connaît pas son adresse (ex. confidentialité ouverte depuis le QR client).
document.addEventListener('click', (e) => {
  const a = e.target.closest && e.target.closest('[data-hist-back]');
  if (!a || history.length < 2) return;
  e.preventDefault(); history.back();
});
document.addEventListener('input', (e) => { const el = e.target; if (el && el.hasAttribute && el.hasAttribute('data-money')) maskMoney(el); }, true);

let flash = null;   // { text, bad } : message montré en haut de l'écran suivant
const toFlash = (message, kind) => (message ? { text: message, bad: kind === 'bad' } : null);

const ctx = {
  app: APP,
  go(path, message, kind) {
    flash = toFlash(message, kind);
    if (location.hash === `#/${path}`) render(); else location.hash = `/${path}`;
  },
  replace(path, message, kind) {
    flash = toFlash(message, kind);
    history.replaceState(null, '', `#/${path}`);
    render();
  },
  refresh(message, kind) { flash = toFlash(message, kind); render(); },
};

async function render() {
  const parts = location.hash.replace(/^#\/?/, '').split('/').filter(Boolean).map(decodeURIComponent);
  let view = conf.routes[''];
  let params = parts;
  if (!conf.all && conf.routes[parts[0]]) {
    view = conf.routes[parts[0]];
    params = parts.slice(1);
  }
  const langs = conf.langs ? LANGS.filter(([code]) => conf.langs.includes(code))
    : LANGS.filter(([code]) => RICH_APPS.includes(APP) || !GUIDE_ONLY_LANGS.includes(code));
  // v148 : sans choix enregistré, la langue du téléphone ou de l'ordinateur si l'app la propose, sinon celle de l'app.
  const device = (navigator.language || '').slice(0, 2).toLowerCase();
  const fallback = conf.lang === 'client' ? browserLang() : (langs.some(([code]) => code === device) ? device : conf.lang);
  let lang = chosenLang() || fallback;
  if (conf.langs && !conf.langs.includes(lang)) lang = conf.langs[0];
  if (!RICH_APPS.includes(APP) && GUIDE_ONLY_LANGS.includes(lang)) lang = fallback;
  await useLang(lang);   // v250 : télécharge la langue choisie seulement

  const root = document.getElementById('app');
  let out;
  try {
    out = store.pendingOtp() ? otpView() : await view(params, ctx);
  } catch (err) {
    console.error(err);
    out = { html: `<div class="notice bad">${t(err.message === 'storage-full' ? 'err.storage' : 'err.generic')}</div>` };
  }
  const linkError = store.takeLinkError();
  const message = (linkError ? `<div class="notice bad" role="alert">${t(linkError === 'otp_expired' ? 'err.link.expired' : 'err.link')}</div>` : '')
    + (flash ? `<div class="notice ${flash.bad ? 'bad' : 'ok'}" role="${flash.bad ? 'alert' : 'status'}">${esc(flash.text)}</div>` : '');
  flash = null;
  // v60 : sur téléphone, la langue en 2 lettres (« PT ») pour ne pas déborder de l'en-tête.
  const narrow = window.matchMedia('(max-width: 480px)').matches;
  // v131 (lot 6) : une agence ou une Tour Company voit son nom de métier au lieu de « Guia » (window.kbActor, posé par l'app Guide).
  const appName = APP === 'guide' && ['agency', 'tc'].includes(window.kbActor) ? t(`role.${window.kbActor}`) : t(`app.${APP}`);
  document.title = APP === 'hub' ? 'Kombrio' : `Kombrio · ${appName}`;

  root.innerHTML = `
    <header class="top">
      <a class="brand" href="#/"><img src="${ICON}" alt=""><span class="brand-word">kombrio<i></i></span>${APP === 'hub' ? '' : `<span class="brand-app">${narrow && APP === 'admin' ? 'Admin' : appName}</span>`}</a>
      <span class="top-r"><button type="button" class="hdr-help no-print" id="hdr-help" hidden aria-label="${esc(tRaw('help.btn'))}">?</button>
      ${APP === 'client' ? `<select id="lang" aria-label="${t('common.language')}">
        ${langs.map(([code, label]) => `<option value="${code}" ${code === getLang() ? 'selected' : ''}>${narrow ? code.toUpperCase() : label}</option>`).join('')}
      </select>` : ''}</span>
    </header>
    <main>${message}${percent(out.html)}</main>
    <footer class="demo">
      <span title="${VERSION}">Kombrio ${RELEASE} · ${VERSION_DATE}${store.DEMO ? ` · ${t('demo.banner')}` : ''}</span>
      ${APP === 'client' ? '' : `<select class="foot-lang no-print" data-lang-set aria-label="${t('common.language')}"></select>`}
      ${APP === 'admin' ? `<select class="foot-lang no-print" data-theme-set aria-label="${t('common.theme')}"></select>` : ''}
      ${store.DEMO ? `<button class="btn ghost small" id="demo-reset">${t('demo.reset')}</button>` : ''}
    </footer>`;

  // v122 : remplace :has() (interdit : iOS 13.4 / Chrome 80) — tableau de bord large, cartes contenant un tableau.
  const mainEl = root.querySelector('main');
  mainEl.classList.toggle('wide', !!mainEl.querySelector('.dash-wide'));
  mainEl.querySelectorAll('.card, details').forEach((c) => { if (c.querySelector('table')) c.classList.add('has-table'); });
  // v148 : le choix de la langue n'est dans l'en-tête que pour les clients ; ailleurs, dans les réglages de chaque app
  // (Conta, Ajustes) et en petit en bas de page (pages d'entrée et d'inscription, avant d'avoir des réglages).
  const head = document.getElementById('lang');
  if (head) head.onchange = (e) => { chooseLang(e.target.value); render(); };
  root.querySelectorAll('select[data-lang-set]').forEach((sel) => {
    sel.innerHTML = langs.map(([code, label]) => `<option value="${code}" ${code === getLang() ? 'selected' : ''}>${label}</option>`).join('');
    sel.onchange = () => { chooseLang(sel.value); render(); };
  });
  root.querySelectorAll('select[data-theme-set]').forEach((sel) => {
    const cur = themeActuel();
    sel.innerHTML = THEMES.map(([code, label]) => `<option value="${code}" ${code === cur ? 'selected' : ''}>${label}</option>`).join('');
    sel.onchange = () => { try { localStorage.setItem('kombrio-theme', sel.value); } catch (e) {} appliquerTheme(sel.value); };
  });
  const reset = document.getElementById('demo-reset');
  if (reset) {
    reset.onclick = async () => {
      if (!confirm(t('demo.reset.confirm'))) return;
      await store.resetDemo();
      ctx.go('', t('demo.reset.done'));
    };
  }
  root.querySelectorAll('input[type=password]').forEach(addEye);
  // v87 : barre d'onglets fixée en bas sur téléphone → place réservée en bas de page.
  document.body.classList.toggle('has-adm', !!root.querySelector('.adm'));   // v177
  document.body.classList.toggle('has-apptabs', !!root.querySelector('.apptabs'));
  // v127 : refonte iOS (lots 1 et 2) — style façon iPhone, pour l'instant dans l'app Partenaire seulement.
  document.body.classList.toggle('ios', ['partner', 'guide', 'client', 'admin'].includes(APP));   // v129 : Guide ; v130 : Client ; v132 : Admin
  window.scrollTo(0, 0);
  // v62 : barre d'onglets qui défile (téléphone) — l'onglet ouvert toujours entièrement visible, et une ombre
  // à droite ou à gauche tant qu'il reste des onglets cachés.
  root.querySelectorAll('.tabs').forEach((nav) => {
    const on = nav.querySelector('a.on');
    if (on && nav.scrollWidth > nav.clientWidth) nav.scrollLeft = Math.max(0, on.offsetLeft - nav.offsetLeft - (nav.clientWidth - on.offsetWidth) / 2);
    const edge = () => { nav.classList.toggle('more-r', nav.scrollLeft + nav.clientWidth < nav.scrollWidth - 2); nav.classList.toggle('more-l', nav.scrollLeft > 2); };
    edge(); nav.addEventListener('scroll', edge, { passive: true });
  });
  if (out.mount) out.mount(root.querySelector('main'), ctx);
  polish();
  // v64 : sur téléphone, « Ajuda » passe dans l'en-tête (rond « ? ») pour laisser le menu principal en évidence.
  const pageHelp = root.querySelector('main .help-main');
  const hdrHelp = document.getElementById('hdr-help');
  if (pageHelp && hdrHelp) { hdrHelp.hidden = false; hdrHelp.onclick = () => pageHelp.click(); }
}

// Lien reçu par e-mail : un bouton pour le valider (voir store.confirmOtp).
function otpView() {
  const recovery = store.pendingOtp().type === 'recovery';
  return {
    html: `<div class="card" style="text-align:center">
        <h1>${t('auth.link.title')}</h1>
        <p>${t(recovery ? 'auth.link.text.reset' : 'auth.link.text.confirm')}</p>
        <button type="button" class="btn block" id="otp-go">${t('auth.link.button')}</button>
      </div>`,
    mount(root) {
      const b = root.querySelector('#otp-go');
      b.onclick = async () => {
        b.disabled = true;
        try {
          const type = await store.confirmOtp();
          ctx.replace('', type === 'recovery' ? null : t('auth.link.confirmed'));
        } catch (err) {
          ctx.replace('', t(err.message === 'otp_expired' ? 'err.link.expired' : 'err.link'), 'bad');
        }
      };
    },
  };
}

// Œil dans les champs mot de passe : afficher / masquer ce qu'on tape.
const EYE = '<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/></svg>';
const EYE_OFF = '<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 3l18 18M10.6 5.1A10.4 10.4 0 0 1 12 5c6.5 0 10 7 10 7a17 17 0 0 1-3.2 4.1M6.6 6.6A17 17 0 0 0 2 12s3.5 7 10 7a9.8 9.8 0 0 0 5.4-1.6M9.9 9.9a3 3 0 0 0 4.2 4.2"/></svg>';
function addEye(input) {
  const wrap = document.createElement('div');
  wrap.className = 'pw';
  input.parentNode.insertBefore(wrap, input);
  wrap.appendChild(input);
  const b = document.createElement('button');
  b.type = 'button';
  b.className = 'pw-eye';
  b.innerHTML = EYE;
  b.setAttribute('aria-label', t('auth.show'));
  b.onclick = () => {
    const show = input.type === 'password';
    input.type = show ? 'text' : 'password';
    b.innerHTML = show ? EYE_OFF : EYE;
    b.setAttribute('aria-label', t(show ? 'auth.hide' : 'auth.show'));
  };
  wrap.appendChild(b);
}

window.addEventListener('hashchange', render);
watchPolish();   // v254
onLangMissing(() => render());   // v250 : un texte absent de la langue choisie → portugais chargé, écran redessiné
render();

// v15 : service worker (installation propre sur Android, page « sem conexão » hors ligne).
// Toujours le réseau d'abord ; les données Supabase ne passent jamais par le cache.
if ('serviceWorker' in navigator && (location.protocol === 'https:' || location.hostname === 'localhost' || location.hostname === '127.0.0.1')) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register(new URL('../sw.js', import.meta.url), { scope: new URL('../', import.meta.url).pathname }).catch(() => {});
  });
}

// v192 : au retour dans l'app (après 5 minutes ailleurs), une nouvelle version se charge seule — jamais si une saisie est en cours.
let goneAt = 0;
document.addEventListener('visibilitychange', async () => {
  if (document.visibilityState === 'hidden') { goneAt = Date.now(); return; }
  if (!goneAt || Date.now() - goneAt < 5 * 60000) return;
  try {
    const m = /VERSION = '(v\d+)'/.exec(await (await fetch(new URL('./version.js', import.meta.url), { cache: 'no-store' })).text());
    const busy = document.querySelector('.overlay, dialog[open]') || Array.prototype.some.call(document.querySelectorAll('input:not([type=hidden]), textarea'), (x) => (x.type === 'checkbox' || x.type === 'radio' ? x.checked !== x.defaultChecked : x.value !== x.defaultValue));
    if (m && m[1] !== VERSION && !busy) location.reload();
  } catch (e) { /* hors ligne : on garde la version ouverte */ }
});
