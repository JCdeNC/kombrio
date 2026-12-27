// Espace du guide : connexion, séjours, QR, suivi des passages et de ses gains.
import { startHereView, startHereLink } from './comecar.js';   // v225
import { t, tRaw, getLang } from '../i18n.js';
import { dayRange, fmtDayShort, esc, money, cents, locale, fmtDay, fmtMoment, todayIn, addDays, stayIsValid, qrSvg, appLink, notify, validCpf, validCnpj, onlyDigits, maskCadastur, validCadastur, validPixKey, phoneField, phoneValue, maskPixTyped } from '../util.js';
import { pushCard, mountPush } from '../push.js';
import { guideRecoView } from './recommend.js';   // v207
import { guideItemsHtml } from './experience.js';   // v213
import * as store from '../store.js';
import { validity, statusBadge, guideAmounts, notFound, termsGateView, forgotLink, mountForgot, resetView, lastMonths, shortMonth, monthKeyOf, delta, barChart, appTabs, iosBack, infoTip, tip, addressLine, routeButton, mountRoutes, placesMapHtml, mountPlacesMap } from './shared.js';
import { maskTaxId, fmtTaxId, qrCardBlob, shareOrDownload, photoToJpeg, weekdayList } from '../util.js';
import { helpButton, problemLink, mountHelp, topicLabel, alertStatus } from './help.js';
import { installView, installCard, mountInstallCard, installEnv } from './install.js';
import { startCard, mountStartCard, guideSteps } from './start.js';
import { tutoView } from './tuto.js';
import { guideStatementView } from './statements.js';
import { guideCampaignsView, guideCampaignsCard } from './campaigns.js';
import { blackoutLines, stayBlackoutCard } from './blackouts.js';
import { boostWhen } from './boosts.js';
import { broadcastGate, broadcastBanners, mountBroadcastBanners } from './broadcast.js';
import { WEEKLY_OPTION } from '../config.js';
import { scanQr } from './partner.js';
import { reservationsCard, mountReservations, questionsCard, mountQuestions } from './reservations.js';   // v244
import { ic, bento, LOGO_K } from '../icons.js';   // v146 : refonte Bento   // v131 : scanner du crachá (rattacher un guide à un groupe)
import { openFile, saveFile } from '../fileview.js';   // v208
import { badgePdf, pagePdf, pdfButton } from '../pdf.js';   // v240-v241 : vrais PDF (l'impression ne marche pas dans l'app iPhone)
import { payoutVisitsTable } from './payout-statement.js';   // v219 : relevé ligne par ligne (INSS, net, total)
// Durée maximale d'un séjour : v216 (D4, script 137) réglable dans l'Admin, 14 jours par défaut (store.stayMaxDays ; 7 avant le 137).
// v74 : version des conditions du guide à accepter (texte dans la base, script 047).
export const GUIDE_TERMS_VERSION = 'G-3 · 11/12/2026';

export async function guideView(params, ctx) {
  if (params[0] === 'instalar') return installView(params, ctx, 'guide');   // v112 : assistant d'installation
  if (params[0] === 'tuto') return tutoView(params, ctx, 'guide');   // v114 : tutoriels animés
  if (params[0] === 'comecar') return startHereView('guide');   // v225 : « Comece aqui », sans compte
  // Lien « nouveau mot de passe » : il suffit d'être connecté par le lien, même sans fiche guide complète.
  if (store.inRecovery() && await store.hasSession()) return resetView();
  const me = await store.currentGuide();
  window.kbActor = me ? me.actorKind || 'guide' : null;   // v131 : nom de l'app dans l'en-tête (Agência / Tour Company)
  if (!me) {
    // Connecté, mais pas guide (ex. un compte partenaire) : on l'envoie vers la bonne application.
    if (await store.hasSession()) {
      // Le message dépend du compte connecté : administrateur ou partenaire.
      const who = await store.currentAdmin().catch(() => null);
      // Compte supprimé (plus de profil) : on ferme cette ancienne session et on montre l'inscription.
      if (who && !who.role) { await store.signOut(); return loginView(); }
      const admin = Boolean(who && who.isAdmin);
      return {
        html: `<div class="card"><p>${admin ? t('guide.notguide.admin', { email: who.email }) : t('guide.notguide')}</p>
          <a class="btn block" href="${appLink(admin ? 'admin' : 'partner')}">${t(admin ? 'guide.notguide.goadmin' : 'guide.notguide.go')}</a>
          <button type="button" class="btn block secondary" id="ng-out" style="margin-top:12px">${t(admin ? 'guide.notguide.outsignup' : 'guide.notguide.out')}</button></div>`,
        mount(root, ctx) { root.querySelector('#ng-out').onclick = async () => { await store.signOut(); ctx.refresh(); }; },
      };
    }
    return loginView();
  }
  // v158 : compte fermé (départ du guide) : seulement l'extrait et les virements, sans conditions à accepter.
  if (me.status === 'closed') {
    const city = await store.getCity(me.cityId);
    if (params[0] === 'releve') return guideStatementView(me, city, params[1]);
    if (params[0] === 'repasse' && params[1]) return payoutView(me, city, params[1]);
    return closedView(me, city);
  }
  if (me.termsVersion !== GUIDE_TERMS_VERSION) {
    return termsGateView({ kind: 'guide', version: GUIDE_TERMS_VERSION, title: 'Termos de uso · Guia Kombrio',
      accept: () => store.acceptGuideTerms(GUIDE_TERMS_VERSION), signOut: () => store.signOut() });
  }
  if (me.status !== 'validated') return pendingView(me);
  // v117 : avisos de Kombrio — langue gardée pour l'e-mail, aviso légal à confirmer avant tout, bandeaux à l'accueil.
  if (me.lang !== getLang()) store.guideSetLang(getLang());
  const bcs = await store.guideBroadcasts();
  const gate = broadcastGate(bcs, (id) => store.guideBroadcastMark(id, true));
  if (gate) return gate;
  me.bcHtml = broadcastBanners(bcs);
  const city = await store.getCity(me.cityId);
  if (params[0] === 'sejour' && params[2] === 'recos') return stayRecsView(me, city, params[1]);   // v216
  if (params[0] === 'sejour') return stayView(me, city, params[1]);
  if (params[0] === 'releve') return guideStatementView(me, city, params[1]);
  if (params[0] === 'repasse') return payoutView(me, city, params[1]);
  if (params[0] === 'indicacao') return guideRecoView(`${iosBack('#/conta', 'g.tab.conta')}${guideTabs(me, 'conta')}`);   // v207 : recommandation
  if (params[0] === 'cracha') return badgeView(me, city);
  if (params[0] === 'lugares') return placesView(me, city);   // v140 (lot F)
  if (params[0] === 'campanhas') return guideCampaignsView(city);   // v142 (lot H)
  if (params[0] === 'qr') return qrView(me, city);
  if (['clientes', 'ganhos', 'conta'].includes(params[0])) return dashboardView(me, city, params[0], params[1]);
  return dashboardView(me, city);
}

async function loginView() {
  const cities = await store.listCities();
  return {
    html: `
      <h1>${t('guide.login.title')}</h1>
      ${startHereLink()}
      <form class="card" id="login">
        <h2>${t('auth.login')}</h2>
        <div class="field"><label for="l-email">${t('auth.email')}</label><input id="l-email" name="email" type="email" required autocomplete="email"></div>
        <div class="field"><label for="l-pass">${t('auth.password')}</label><input id="l-pass" name="password" type="password" required autocomplete="current-password"></div>
        <button class="btn block">${t('auth.login')}</button>
        ${forgotLink()}
      </form>
      ${(() => { const e = installEnv(); return !e.standalone && (e.os === 'ios' || e.os === 'android') ? `<a class="card ia-homelink" href="#/instalar"><img src="../icon.svg" alt=""><span>${t('ia.home.link')}</span><b>›</b></a>` : ''; })()}
      ${signupForm('guide', cities)}
      <div class="card" id="co-card"><h2>${t('su.co.card.title')}</h2><p class="hint">${t('su.co.card.text')}</p>
        <button type="button" class="btn secondary block" id="co-open">${t('su.co.open')}</button></div>
      <div id="co-box" hidden>${signupForm('company', cities)}
        <p style="text-align:center"><button type="button" class="link-btn" id="co-close">${t('su.co.close')}</button></p></div>`,
    mount(root, ctx) {
      mountForgot(root.querySelector('#login'));
      root.querySelector('#login').onsubmit = async (e) => {
        e.preventDefault();
        const f = Object.fromEntries(new FormData(e.target));
        try { await store.signIn(f.email.trim(), f.password); ctx.refresh(); } catch { notify(tRaw('auth.err.login')); }
      };
      mountSignup(root.querySelector('#signup-guide'), 'guide', ctx);
      mountSignup(root.querySelector('#signup-company'), 'company', ctx);
      // v103 : l'inscription entreprise (Tour Company ou agence) est à part, pour ne pas mélanger avec le guide.
      const coBox = root.querySelector('#co-box'); const coCard = root.querySelector('#co-card'); const gForm = root.querySelector('#signup-guide');
      const showCo = (on) => { coBox.hidden = !on; coCard.hidden = on; gForm.hidden = on; if (on) coBox.scrollIntoView({ behavior: 'smooth', block: 'start' }); };
      root.querySelector('#co-open').onclick = () => showCo(true);
      root.querySelector('#co-close').onclick = () => showCo(false);
      if (/[?&]empresa\b/.test(location.hash) || /[?&]empresa\b/.test(location.search)) showCo(true);
    },
  };
}

// v103 : formulaire d'inscription — « guide » (personne, CPF, Cadastur) ou « company » (Tour Company / agence :
// entreprise + CNPJ + Cadastur de l'entreprise, puis responsable + CPF).
function signupForm(kind, cities) {
  const co = kind === 'company'; const x = co ? 'c' : 'g';
  const pixDefault = co ? 'cnpj' : 'cpf';
  return `<form class="card" id="signup-${kind}">
        <h2>${t(co ? 'su.role.company.title' : 'guide.signup.title')}</h2>
        ${co ? `<div class="field"><label>${t('su.role.title')}</label>
          <div class="bill-cases">${['tc', 'agency'].map((k) => `<label class="bill-case${k === 'tc' ? ' on' : ''}"><input type="radio" name="actorKind" value="${k}"${k === 'tc' ? ' checked' : ''}><span><b>${t(`role.${k}`)}</b><br><small>${t(`su.role.${k}.hint`)}</small></span></label>`).join('')}</div></div>`
          : '<input type="hidden" name="actorKind" value="guide">'}
        <h3 class="su-step">1. ${t(co ? 'su.co.s.company' : 'su.s.you')}</h3>
        <div class="field"><label for="${x}-name">${t(co ? 'su.role.company.name' : 'guide.signup.name')}</label><input id="${x}-name" name="name" required autocomplete="${co ? 'organization' : 'name'}"></div>
        ${co ? `<div class="grid2">
          <div class="field"><label for="c-cnpj">${t('guide.signup.cnpj')}</label><input id="c-cnpj" name="cnpj" required inputmode="numeric" placeholder="00.000.000/0000-00"></div>
          <div class="field"><label for="c-license">${t('su.co.license')}</label><input id="c-license" name="license" required inputmode="numeric" placeholder="00.000000.00-0"></div>
        </div>` : ''}
        <div class="grid2">
          ${phoneField(`${x}-phone`, t('guide.signup.phone'), t('phone.other'))}
          <div class="field"><label for="${x}-city">${t('guide.signup.city')}</label>
            <select id="${x}-city" name="cityId">${cities.map((c) => `<option value="${esc(c.id)}">${esc(c.name)}</option>`).join('')}</select></div>
        </div>
        ${co ? `<h3 class="su-step">2. ${t('su.co.s.contact')}</h3>
        <div class="grid2">
          <div class="field"><label for="c-contact">${t('su.co.contact')}</label><input id="c-contact" name="contactName" required autocomplete="name"></div>
          <div class="field"><label for="c-cpf">${t('su.role.company.cpf')}</label><input id="c-cpf" name="cpf" required inputmode="numeric" placeholder="000.000.000-00"></div>
        </div>` : `<h3 class="su-step">2. ${t('su.s.id')}</h3>
        <div class="grid2">
          <div class="field"><label for="g-cpf">${t('guide.signup.cpf')}</label><input id="g-cpf" name="cpf" required inputmode="numeric" placeholder="000.000.000-00"></div>
          <div class="field"><label for="g-license">${t('guide.signup.license')}</label><input id="g-license" name="license" required inputmode="numeric" placeholder="00.000000.00-0"></div>
        </div>
        <p class="hint" style="margin-top:-6px">${t('su.lic.hint.v64')}</p>
        <details class="su-cnpj"><summary>${t('su.cnpj.opt')}</summary>
          <p class="hint" style="margin:6px 0">${t('su.cnpj.hint')}</p>
          <div class="field"><label for="g-cnpj">${t('guide.signup.cnpj')}</label><input id="g-cnpj" name="cnpj" inputmode="numeric" placeholder="00.000.000/0000-00"></div>
        </details>
        <p class="hint">${t('su.tax.note')}</p>`}
        <details class="rs-more su-pix"><summary>3. ${t('su.s.pix')} · ${t('su.pix.later')}</summary>
        <div class="grid2" style="margin-top:10px">
          <div class="field"><label for="${x}-ptype">${t('pix.type')}</label><select id="${x}-ptype" name="pixType">${PIX_TYPES.map((k) => `<option value="${k}"${k === pixDefault ? ' selected' : ''}>${t(`pix.type.${k}`)}</option>`).join('')}</select></div>
          <div class="field"><label for="${x}-pix">${t('guide.signup.pix')}</label><input id="${x}-pix" name="pixKey" autocomplete="off"></div>
        </div>
        <div class="field"><label for="${x}-holder">${t('su.pix.holder')}</label><input id="${x}-holder" name="pixHolder" maxlength="120" autocomplete="off"></div>
        <p class="hint" style="margin-top:-6px">${t('su.pix.holder.hint')}</p><p class="hint">${t('pix.resp')}</p></details>
        <h3 class="su-step">4. ${t('su.s.access')}</h3>
        <div class="field"><label for="${x}-email">${t('auth.email')}</label><input id="${x}-email" name="email" type="email" required autocomplete="email"></div>
        <div class="grid2">
          <div class="field"><label for="${x}-pass">${t('auth.password.new')}</label><input id="${x}-pass" name="password" type="password" required minlength="8" autocomplete="new-password"></div>
        </div>
        ${refFromUrl() ? `<p class="notice">${t('su.ref.from', { code: refFromUrl() })}</p><input type="hidden" name="refCode" value="${esc(refFromUrl())}">` : ''}
        <p class="hint">${t('guide.signup.hint')}</p>
        <button class="btn block">${t(co ? 'su.co.open' : 'guide.signup.submit')}</button>
      </form>`;
}

function mountSignup(form, kind, ctx) {
  if (!form) return;
  const co = kind === 'company'; const x = co ? 'c' : 'g';
  const taxIn = form.querySelector(`#${x}-cpf`); const cnpjIn = form.querySelector(`#${x}-cnpj`);
  maskTaxId(taxIn, () => 'cpf'); if (cnpjIn) maskTaxId(cnpjIn, () => 'cnpj');
  maskCadastur(form.querySelector(`#${x}-license`));
  form.querySelectorAll('[name=actorKind][type=radio]').forEach((r) => { r.onchange = () => {
    form.querySelectorAll('.bill-case').forEach((l) => l.classList.toggle('on', l.querySelector('input').checked));
  }; });
  // Clé Pix CPF / CNPJ : reprise du numéro saisi plus haut (modifiable).
  const pType = form.querySelector(`#${x}-ptype`); const pKey = form.querySelector(`#${x}-pix`);
  const fillKey = () => { if (!pKey.value) { if (pType.value === 'cpf') pKey.value = taxIn.value; if (pType.value === 'cnpj' && cnpjIn) pKey.value = cnpjIn.value; } };
  pType.onchange = () => { pKey.value = ''; fillKey(); pKey.placeholder = tRaw(`su.pix.ph.${pType.value}`); };
  pKey.placeholder = tRaw(`su.pix.ph.${pType.value}`);
  pKey.onfocus = fillKey;
  form.onsubmit = async (e) => {
    e.preventDefault();
    const f = Object.fromEntries(new FormData(form));
    const phone = phoneValue(form, `${x}-phone`);
    if (!phone) { notify(tRaw('phone.err')); return; }
    if (co && (f.contactName || '').trim().length < 3) { notify(tRaw('su.co.err.contact')); return; }
    if (!validCpf(f.cpf)) { notify(tRaw('guide.signup.err.cpf')); return; }
    const cnpj = onlyDigits(f.cnpj || '');
    if (co && !cnpj) { notify(tRaw('su.role.err.cnpj')); return; }
    if (cnpj && !validCnpj(cnpj)) { notify(tRaw('guide.signup.err.cnpj')); return; }
    const lic = onlyDigits(f.license);
    if (!((lic.length === 11 && lic !== onlyDigits(f.cpf)) || (lic.length === 14 && validCnpj(lic)))) { notify(tRaw('guide.signup.err.license')); return; }
    // v149 (lot 3) : la clé Pix peut être donnée plus tard (Minha conta) ; si elle est tapée, elle est contrôlée.
    const pixGiven = (f.pixKey || '').trim() !== '';
    if (pixGiven && !validPixKey(f.pixType, f.pixKey)) { notify(tRaw('pix.err.key')); return; }
    if (pixGiven && (f.pixHolder || '').trim().length < 3) { notify(tRaw('su.pix.holder.err')); return; }
    try {
      const ready = await store.signUpGuide({
        email: f.email.trim(), password: f.password, name: f.name.trim(), phone,
        license: f.license.trim(), cityId: f.cityId, cpf: onlyDigits(f.cpf), cnpj: cnpj || null, pixKey: pixGiven ? f.pixKey.trim() : null, pixType: pixGiven ? f.pixType : null, pixHolder: pixGiven ? f.pixHolder.trim().replace(/\s+/g, ' ') : null,
        actorKind: co ? (f.actorKind === 'agency' ? 'agency' : 'tc') : 'guide', contactName: co ? f.contactName.trim().replace(/\s+/g, ' ') : null, refCode: (f.refCode || '').trim(),
      });
      ctx.refresh(tRaw(ready ? 'guide.signup.done' : 'auth.confirm'));
    } catch (err) { notify(tRaw(err.message === 'exists' ? 'auth.err.exists' : err.message === 'cnpj' ? 'su.role.err.cnpj' : err.message === 'contact' ? 'su.co.err.contact' : 'auth.err.signup')); }
  };
}

function logoutButton() {
  return `<button class="btn ghost small" id="logout">${t('common.logout')}</button>`;
}
function mountLogout(root, ctx) {
  const b = root.querySelector('#logout');
  if (b) b.onclick = async () => { await store.signOut(); ctx.go(''); };
}

function closedView(me, city) {
  return {
    html: `<div class="spread"><h1>${t('guide.hello', { name: me.name })}</h1>${logoutButton()}</div>
      <div class="notice warn">${t('guide.closed', { date: me.closedAt ? fmtDay(String(me.closedAt).slice(0, 10), getLang()) : '' })}</div>
      <a class="btn block secondary" href="#/releve">${t('guide.closed.releve')}</a>`,
    mount: mountLogout,
  };
}
// v158 : « Encerrar minha conta » (Conta), double confirmation.
function closeCard() {
  return `<div class="card no-print"><h2>${t('acc.close.title')}</h2><p class="hint">${t('acc.close.hint')}</p>
    <button type="button" class="btn ghost small" id="acc-close">${t('acc.close.btn')}</button><div id="acc-close-msg"></div></div>`;
}
function mountClose(root, ctx) {
  const b = root.querySelector('#acc-close');
  if (!b) return;
  b.onclick = async () => {
    if (!confirm(tRaw('acc.close.confirm'))) return;
    if (!confirm(tRaw('acc.close.confirm2'))) return;
    b.disabled = true;
    const r = await store.closeGuide(null, null).catch(() => null);
    const box = root.querySelector('#acc-close-msg');
    if (r && r.ok) { ctx.refresh(tRaw('acc.close.done')); return; }
    b.disabled = false;
    if (box) box.innerHTML = `<div class="notice bad" style="margin-top:8px">${t(r && r.reason === 'payout' ? 'acc.close.err.payout' : 'err.generic')}</div>`;
  };
}

async function pendingView(me) {
  return {
    html: `
      <div class="spread"><h1>${t('guide.hello', { name: me.name })}</h1>${logoutButton()}</div>
      <div class="notice warn">${t(me.status === 'refused' ? 'guide.refused' : me.status === 'suspended' ? 'guide.suspended' : 'guide.pending')}</div>`,
    mount: mountLogout,
  };
}

// Espace du guide (v33) : onglets Início, Clientes, Ganhos, Conta (+ Indicação). Mêmes données qu'avant, autre présentation.
// Indépendance du guide (Portaria MTur 37/2021, art. 9 VI) : aucun classement des parceiros, aucun objectif de vente.
const G_TABS = ['inicio', 'clientes', 'ganhos', 'conta'];
// v87 : barre d'onglets (pastilles sur ordinateur, barre fixée en bas sur téléphone).
const G_ICONS = { inicio: 'home', clientes: 'users', ganhos: 'wallet', indicacao: 'gift', conta: 'user' };
function guideTabs(me, tab, counts = {}) {
  const tabs = G_TABS;
  const co = me.actorKind && me.actorKind !== 'guide';   // v131 : agence / TC → « Grupos »
  const items = tabs.map((k) => ({ href: `#/${k === 'inicio' ? '' : k}`, label: t(co && k === 'clientes' ? 'g.tab.grupos' : `g.tab.${k}`), short: t(co && k === 'clientes' ? 'g.tab.grupos' : `g.tab.${k}.short`),
    icon: G_ICONS[k], on: k === tab, count: counts[k] }));
  // design v2 : bouton QR au centre de la barre (montrer un QR, créer un client, crachá) — toujours à un pouce.
  items.splice(2, 0, { href: '#/qr', label: t('g.tab.qr'), short: t('g.tab.qr'), icon: 'qr', on: tab === 'qr', center: true });
  return appTabs(items);
}
const LATE_DAYS = 8;   // v165 : échéance 7 jours après la déclaration, en retard à partir du 8e
const ageDays = (iso) => (iso ? Math.floor((Date.now() - new Date(iso)) / 864e5) : 0);
const gDoneKey = (id) => `kb-gtodo-${id}`;
const readDone = (k) => { try { return new Set(JSON.parse(localStorage.getItem(k) || '[]')); } catch { return new Set(); } };
const saveDone = (k, set) => { try { localStorage.setItem(k, JSON.stringify([...set])); } catch { /* rien */ } };
const CASHED = ['received', 'payout_pending', 'paid'];

// Suivi d'une commission, comme un colis : Visita → Declarada → Paga → Recebida → Repassada, avec déviation si retard ou contestation.
const TRK_STEP = { visited: 1, declared: 2, verifying: 3, received: 4, payout_pending: 4, paid: 5 };
function tracker(v) {
  if (v.status === 'zero' || v.status === 'cancelled') return `<div class="g-trk-none">${statusBadge(v)}</div>`;
  const late = v.status === 'declared' && ageDays(v.declaredAt) >= LATE_DAYS;
  const dev = late ? 'bad' : v.status === 'disputed' ? 'wrn' : '';
  const n = v.status === 'disputed' ? 1 : TRK_STEP[v.status] ?? 1;
  const steps = ['visit', 'declared', 'paid', 'cashed', 'repaid'].map((k, i) => {
    let c = 'off'; let mark = String(i + 1); let label = t(`g.trk.${k}`);
    if (i < n) { c = 'on'; mark = '✓'; } else if (i === n) { c = dev || 'now'; mark = '…'; if (dev) { mark = '!'; label = t(late ? 'g.trk.late' : 'g.trk.disputed'); } }
    return `<span class="st ${c}" title="${esc(tRaw(`g.trk.${k}.hint`))}"><span class="c">${mark}</span>${label}</span>`;
  }).join('');
  const msg = late ? `<div class="g-dev bad">${t('g.dev.late', { n: ageDays(v.declaredAt) - 7 })}</div>`
    : v.status === 'disputed' ? `<div class="g-dev wrn">${t('g.dev.disputed')}${v.statusNote ? ` (${esc(v.statusNote)})` : ''}</div>` : '';
  return `<div class="g-trk">${steps}</div>${msg}`;
}
// Part du guide : réelle une fois encaissée, sinon estimée sur la déclaration (part figée au jour de la visite).
const shareOf = (v) => (CASHED.includes(v.status) ? v.guideCents
  : v.declaredCents == null ? null : Math.floor(v.declaredCents * (1 - (v.platformShare ?? 0.2))));

async function loadGuide(me, city) {
  const [stays, visits, adjustments, payouts, pixChecks, partners, alerts] = await Promise.all([
    store.listStays(me.id), store.listVisits({ guideId: me.id }), store.listAdjustments(me.id), store.listPayouts(me.id),
    store.listPixVerifications(me.id), store.publicPartners(city.id), store.listMyAlerts()]);
  const linked = await store.myLinkedStays();   // v100 : groupes d'une agence ou d'un TC auxquels on est rattaché
  const incentives = await store.guideIncentives(city.id).catch(() => []);   // v123 : turbos, paliers, parts non commissionnées
  const ruleChanges = await store.guideRuleChanges(city.id).catch(() => []);   // v211 : changements de commission à venir
  const latePartners = await store.guideLatePartners();   // v165 : paiements en retard (tous les guides validés)
  const inssRate = await store.inssRateNow(city.id).catch(() => null);   // v219 : INSS affiché sous chaque commission (CPF)
  return { stays, visits, adjustments, payouts, pixChecks, partners, alerts, linked, incentives, latePartners, ruleChanges, inssRate };
}

async function dashboardView(me, city, tab = 'inicio', focus = '') {
  const lang = getLang();
  const d = await loadGuide(me, city);
  const { stays, visits, adjustments, payouts, pixChecks, partners, alerts, linked = [] } = d;
  const company = me.actorKind && me.actorKind !== 'guide';
  const today = todayIn(city.timezone);
  const cur = (n) => cents(n, city.currency, lang);
  const pname = (id) => partners.find((p) => p.id === id)?.name || '?';
  // v102 : une ligne de commission d'un groupe d'agence ou de TC renvoie au groupe auquel on est rattaché.
  const stayOf = (id) => stays.find((s) => s.id === id) || linked.find((s) => s.id === id);
  const pick = (st, key) => visits.filter((v) => st.includes(v.status)).reduce((s, v) => s + (v[key] || 0), 0);
  const openAdj = adjustments.filter((a) => !a.payoutId && (a.guideDelta < 0 || a.partnerStatus === 'settled')).reduce((s, a) => s + a.guideDelta, 0);
  const payoutSum = (st) => payouts.filter((p) => p.status === st).reduce((s, p) => s + (p.cents || 0), 0);
  const sum = {
    expected: visits.filter((v) => ['declared', 'verifying', 'disputed'].includes(v.status)).reduce((s, v) => s + (shareOf(v) || 0), 0),
    available: pick(['received'], 'guideCents') + payoutSum('in_progress') + openAdj,
    paid: payoutSum('paid'),
  };
  const live = visits.filter((v) => v.status !== 'cancelled');
  const openCheck = pixChecks.find((c) => c.status === 'sent' && !c.verifiedAt && c.confirmation === 'waiting' && c.keyVersion === me.pixKeyVersion);
  // v152 : plus de confirmation de réception exigée après le virement (le comprovante arrive par WhatsApp) ;
  // à la place, le guide confirme sa clé Pix AVANT le virement (keyChecks).
  const toConfirm = [];
  const pixOk = me.pixStatus === undefined || me.pixStatus === 'verified';
  const keyChecks = payouts.filter((p) => p.status === 'in_progress' && p.keyCheck && !(p.keyCheck === 'confirmed' && p.keyCheckVersion === me.pixKeyVersion));
  const blocked = !pixOk || toConfirm.length > 0;
  const stayState = (s) => (s.start > today ? 'soon' : stayIsValid(s, city) ? 'active' : 'done');
  const soonStays = stays.filter((s) => stayState(s) === 'soon' && !s.archivedAt && !s.direct);
  const soon60 = addDays(today, 60);
  const cad = me.cadasturValidUntil;
  const alertOf = (vId) => alerts.find((a) => a.visitId === vId && a.status !== 'resolved');

  // Bandeaux : clé à confirmer avant un virement, Pix à confirmer, Pix suspendu, Cadastur, alertes en cours.
  let banners = '';
  const waiting = me.verifiedAt === null;   // v254 : compte neuf, en vérification : un seul message calme, rien de « suspendu »
  keyChecks.forEach((p) => {
    banners += pixOk
      ? `<div class="notice warn" id="keycheck-${esc(p.id)}"><b>${t('kc.title', { amount: cur(p.cents) })}</b>
          <div style="margin:8px 0">${t('kc.key')} <b>${esc(maskPixTyped(me.pixKey, me.pixKeyType))}</b>${me.pixKeyType ? ` · ${t(`pix.type.${me.pixKeyType}`)}` : ''}${me.pixHolder ? `<br>${t('su.pix.holder')} : <b>${esc(me.pixHolder)}</b>` : ''}</div>
          <p class="hint" style="margin:0 0 8px">${t('kc.hint')}</p>
          <div class="row" style="gap:6px;flex-wrap:wrap"><button class="btn small" data-key-ok="${esc(p.id)}">${t('kc.yes')}</button>
          <button class="btn small ghost" data-key-no="${esc(p.id)}">${t('kc.no')}</button></div></div>`
      : `<div class="notice warn">${t('kc.newkey', { amount: cur(p.cents) })} <a href="#/conta">${t('g.tab.conta')} →</a></div>`;
  });
  if (openCheck) banners += `<div class="notice warn"><b>${t('pix.sent.msg')}</b><div class="hint">${t('pix.resp.once')}</div>
      <div class="row" style="margin-top:10px"><button class="btn small" data-pix-ok="${esc(openCheck.id)}">${t('pix.confirm')}</button>
      <button class="btn small ghost" data-pix-no="${esc(openCheck.id)}">${t('pix.notreceived')}</button></div></div>`;
  toConfirm.forEach((p) => { banners += `<div class="notice warn">${t('pix.payout.msg', { amount: cur(p.cents), ref: p.reference || '' })} <small class="hint" style="display:block">${t('po.auto.hint')}</small>
      ${answerButtons(p)}</div>`; });
  payouts.filter((p) => p.status === 'paid' && ['not_received', 'wrong_amount'].includes(p.receivedStatus)).forEach((p) => {
    banners += `<div class="notice bad">${t(`po.ans.${p.receivedStatus}.banner`, { num: p.num })} <a href="#/repasse/${esc(p.id)}">${t('po.detail')}</a></div>`; });
  if (me.pixStatus !== undefined && !me.pixKey) banners += `<div class="notice warn">${t('pix.nokey')} <a href="#/conta">${t('g.tab.conta')} →</a></div>`;
  else if (!pixOk && !openCheck && !waiting) banners += `<div class="notice bad">${t('pix.suspended')}</div>`;
  if (me.verifiedAt === null) banners += `<div class="notice">${t('g.verify.pending')}</div>`;   // v103 : actif, virements après validation
  if (!me.cpf) banners += `<div class="notice bad">${t('id.cpf.missing')} <a href="#/conta">${t('g.tab.conta')} →</a></div>`;
  if (cad && cad < today) banners += `<div class="notice bad">${t('g.cad.expired', { date: fmtDay(cad, lang) })}</div>`;
  else if (cad && cad < soon60) banners += `<div class="notice warn">${t('g.cad.soon', { date: fmtDay(cad, lang) })}</div>`;
  alerts.filter((a) => a.status !== 'resolved' || (a.answer && ageDays(a.resolvedAt) < 7)).forEach((a) => {
    banners += `<div class="notice ${a.status === 'resolved' ? 'ok' : ''}"><b>${t('alert.line', { num: a.num, topic: topicLabel('guide', a.topic), status: alertStatus(a.status) })}</b>
      ${a.answer ? `<br>${t('alert.answer', { text: a.answer })}` : `<br>${t('alert.wait')}`}</div>`;
  });

  // v219 : guide payé en CPF : l'INSS qui sera retenu et le net, en petit gris sous le montant (évite les contestations).
  // Taux en vigueur (Admin › INSS) ; la retenue réelle est calculée au virement et figure sur le relevé du virement.
  const inssLine = (v, sh) => {
    const rate = d.inssRate;
    if (!rate || sh == null || sh <= 0 || v.status === 'cancelled' || (v.guideTaxKind || me.taxKind) !== 'cpf') return null;
    const inss = Math.round(sh * rate); const pct = String(Math.round(rate * 10000) / 100).replace('.', lang === 'en' ? '.' : ',');
    const got = CASHED.includes(v.status);
    return { net: t(got ? 'g.net' : 'g.net.est', { net: cur(sh - inss) }), full: t(got ? 'g.inss.line' : 'g.inss.line.est', { rate: pct, inss: cur(inss), net: cur(sh - inss) }) };   // v254 : net sur la ligne, calcul dans le volet
  };
  // Une commission.
  const txRow = (v) => {
    const sh = shareOf(v); const a = alertOf(v.id); const inss = inssLine(v, sh);
    return `<details class="g-tx" data-p="${esc(v.partnerId)}" data-s="${esc(v.status)}">
      <summary class="spread"><span><b>${esc(pname(v.partnerId))}</b> · ${esc(stayOf(v.stayId)?.client || '')}${v.parentVisitId && stayOf(v.stayId)?.owner ? ` <span class="hint">(${t('g.line.via', { name: esc(stayOf(v.stayId).owner) })})</span>` : ''}<br>
        <span class="hint">${fmtDayShort(v.at.slice(0, 10), lang)} · ${esc(store.visitRef(v))} · ${t('stay.people', { n: v.peopleServed })}${v.direct ? ` · ${t('vd.tag')}` : ''}${v.guidePresent ? ` · ${t('rs.present')}` : ''}${v.guideMeal ? ` · ${t('rs.meal.tag')}` : ''}${v.noCommission ? ` · <b class="bo-tag">${t('bo.tag')}</b>${v.noCommissionNote ? ` (${esc(v.noCommissionNote)})` : ''}` : ''}${v.computedCents != null && v.declaredCents != null && v.declaredCents < v.computedCents ? ` · ${t('g.reduced')}` : ''}${v.computedCents != null && v.declaredCents != null && v.declaredCents > v.computedCents ? ` · ${t('g.raised')}` : ''}</span><span class="g-pill">${statusBadge(v)}</span></span>
        <span class="g-amt">${sh == null ? `<span class="hint">${t('g.amt.none')}</span>` : CASHED.includes(v.status) ? `<b>${cur(sh)}</b>` : `<b>≈ ${cur(sh)}</b>${inss ? '' : `<br><span class="hint">${t('g.amt.est')}</span>`}`}${inss ? `<br><span class="g-inss">${inss.net}</span>` : ''}</span></summary>
      ${inss ? `<p class="hint" style="margin:8px 0 0">${inss.full}</p>` : ''}
      ${v.computedCents != null && v.declaredCents != null && v.declaredCents !== v.computedCents && v.status !== 'cancelled' ? `<p class="hint" style="margin:8px 0 0">${t('g.reduced.line', { calc: cur(v.computedCents), dec: cur(v.declaredCents) })}${v.commissionNote ? `<br>${t('g.reduced.why', { text: esc(v.commissionNote) })}` : ''}</p>` : ''}
      ${tracker(v)}
      <div class="g-tx-f">${a ? `<span class="badge">${t('alert.short', { num: a.num, status: alertStatus(a.status) })}</span>` : problemLink(v.id)}</div>
    </details>`;
  };
  const txCard = (title, list, more) => `<div class="card g-card"><div class="spread"><h2 style="margin:0">${title}</h2>${more || ''}</div>
      ${list.length ? list.map(txRow).join('') : `<p class="hint">${t('g.tx.none')}</p>`}</div>`;

  // v61 : un client = une ligne. « ⋯ » (ou glisser vers la gauche sur téléphone) montre Arquivar / Excluir.
  // Archivé = rangé ; un séjour terminé depuis plus de 30 jours est aussi rangé dans « Arquivados ».
  const old30 = addDays(today, -30);
  const isArchived = (s) => Boolean(s.archivedAt) || (stayState(s) === 'done' && s.end < old30);
  const stayItem = (s) => {
    const n = visits.filter((v) => v.stayId === s.id).length; const k = stayState(s);
    return `<li class="sw-row" data-stay="${esc(s.id)}">
      <div class="sw-actions">
        ${s.archivedAt ? `<button type="button" class="sw-btn" data-unarch="${esc(s.id)}">${t('g.stay.unarchive')}</button>`
          : isArchived(s) ? '' : `<button type="button" class="sw-btn" data-arch="${esc(s.id)}">${t('g.stay.archive')}</button>`}
        ${n ? '' : `<button type="button" class="sw-btn sw-del" data-del="${esc(s.id)}">${t('g.stay.delete')}</button>`}
      </div>
      <div class="sw-content"><a href="#/sejour/${encodeURIComponent(s.id)}"><div class="spread"><b>${esc(s.client)}</b>
        <span class="badge ${k === 'active' ? 'ok' : k === 'soon' ? '' : 'mute'}">${t(`g.stay.${k}`)}</span></div>
        <div class="hint">${t('stay.people', { n: s.people })} · ${dayRange(s.start, s.end, lang)} · ${t('stay.visits', { n })}</div></a>
        <button type="button" class="sw-more" data-more aria-label="${esc(tRaw('g.stay.actions'))}">⋯</button></div>
    </li>`;
  };
  const byStart = (a, b) => (a.start < b.start ? -1 : a.start > b.start ? 1 : 0);
  const groupList = (list) => `<ul class="list sw-list">${list.map(stayItem).join('')}</ul>`;
  const staysCard = (all, full) => {
    const list = all.filter((s) => !s.direct);  // v63 : les ventes directes ne sont pas des clients
    const shown = list.filter((s) => !isArchived(s));
    const head = `<div class="spread"><h2 style="margin:0">${t(company ? 'guide.stays.co' : 'guide.stays')}${tip(full ? 'tip.g.stays.full' : 'tip.g.stays')}</h2>${full ? '' : `<a class="btn small" href="#/clientes">${t('g.newqr')}</a>`}</div>`;
    if (!full) return `<div class="card">${head}${shown.length ? groupList(shown) : `<p class="hint">${t('g.stays.none')}</p>`}</div>`;
    const groups = [['active', shown.filter((s) => stayState(s) === 'active').sort(byStart)],
      ['soon', shown.filter((s) => stayState(s) === 'soon').sort(byStart)],
      ['done', shown.filter((s) => stayState(s) === 'done').sort(byStart).reverse()]];
    const archived = list.filter(isArchived).sort(byStart).reverse();
    return `<div class="card">${head}
      ${shown.length ? groups.filter(([, l]) => l.length).map(([k, l]) => `<h3 class="sw-group">${t(`g.group.${k}`)} <span class="hint">${l.length}</span></h3>${groupList(l)}`).join('')
        : `<p class="hint">${t('g.stays.none')}</p>`}
      ${archived.length ? `<details class="sw-arch"><summary>${t('g.group.archived')} <span class="hint">${archived.length}</span></summary>${groupList(archived)}</details>` : ''}
</div>`;
  };

  // À faire (cases à cocher gardées sur l'appareil).
  const dk = gDoneKey(me.id); const done = readDone(dk);
  const startHtml = tab === 'inicio' ? startCard('guide', me.id, guideSteps({ me, stays, pixOk }), { collapsed: true }) : '';
  const campHtml = tab === 'clientes' && me.status === 'validated' ? await guideCampaignsCard() : '';   // v212 : sur Clientes   // v142 (lot H)   // v113 ; v129 : replié
  const todo = [];
  if (!pixOk && !(waiting && !openCheck && me.pixKey)) todo.push([`pix-${me.pixKeyVersion}`, t(openCheck ? 'g.todo.pixconfirm' : 'g.todo.pix')]);
  toConfirm.forEach((p) => todo.push([`po-${p.id}`, t('g.todo.payout', { amount: cur(p.cents) })]));
  keyChecks.forEach((p) => todo.push([`kc-${p.id}-${me.pixKeyVersion}`, t('kc.todo', { amount: cur(p.cents) })]));
  // v96 : guide payé en CNPJ : envoyer les NFS-e du virement en préparation.
  if (me.taxKind === 'cnpj') payouts.filter((p) => p.status === 'in_progress').forEach((p) => todo.push([`nf-${p.id}`, `<a href="#/repasse/${esc(p.id)}">${t('g.todo.nf', { num: p.num })}</a>`]));
  if (!startHtml && !stays.some((s) => !s.direct)) todo.push(['firstqr', t('g.todo.firstqr')]);
  soonStays.forEach((s) => todo.push([`send-${s.id}`, t('g.todo.send', { client: s.client, date: fmtDay(s.start, lang) })]));
  if (cad && cad < soon60) todo.push([`cad-${cad}`, t('g.todo.cad')]);
  const left = todo.filter(([k]) => !done.has(k)).length;
  const todoCard = `<div class="card"><div class="spread"><h2 style="margin:0">${t('pd.todo.title')}</h2><span class="hint">${t('pd.todo.left', { n: left })}</span></div>
    <div class="pd-todo">${todo.length ? todo.map(([k, l]) => `<label class="${done.has(k) ? 'pd-done' : ''}"><input type="checkbox" data-todo="${esc(k)}"${done.has(k) ? ' checked' : ''}> ${l}</label>`).join('') : `<p class="hint">${t('g.todo.none')}</p>`}</div></div>`;

  const pct = me.weeklyPayout ? 75 : 80;
  // v75 : « guide présent » (mode 2) : commission intégrale au guide, virement J+1, affichée à part du virement mensuel.
  const j1Names = partners.filter((p) => p.j1Enabled).map((p) => p.name);
  const presentCents = visits.filter((v) => v.mode === 2 && v.status === 'received').reduce((a, v) => a + (v.guideCents || 0), 0);
  const nextCard = `<div class="card"><div class="spread"><h2 style="margin:0">${t('g.next.title')}${tip('tip.g.next')}</h2>
      <span class="badge ${waiting ? '' : blocked ? 'bad' : sum.available > 0 ? 'ok' : ''}">${t(waiting ? 'g.next.after' : blocked ? 'g.next.blocked' : sum.available > 0 ? 'g.next.planned' : 'g.next.nothing')}</span></div>
      <div class="spread" style="margin-top:8px"><span>${t('g.next.clients', { pct })}</span><b>${cur(Math.max(0, sum.available - presentCents))}</b></div>
      <p class="hint" style="margin:4px 0 0">${t(me.weeklyPayout ? 'g.next.clients.hint.w' : 'g.next.clients.hint', { pct })}</p>
      <div class="spread" style="margin-top:12px;padding-top:10px;border-top:1px solid var(--line)"><span>${t('g.next.present')}</span><b>${cur(presentCents)}</b></div>
      <p class="hint" style="margin:4px 0 0">${t('g.next.present.hint')}</p>
      <p class="hint" style="margin:6px 0 0">${j1Names.length ? t('g.next.j1.list', { names: j1Names.join(', ') }) : t('g.next.j1.none')}</p></div>`;

  const kpis = `<div class="pd-kpis g-kpis">
      <div class="pd-kpi ${sum.available > 0 && !blocked ? 'ok' : ''}"><span>${t('g.k.available')}</span><b>${cur(Math.max(0, sum.available))}</b><em>${t('g.k.available.hint')}</em></div>
      <div class="pd-kpi"><span>${t('g.k.expected')}</span><b>≈ ${cur(sum.expected)}</b><em>${t('g.k.expected.hint')}</em></div>
      <div class="pd-kpi"><span>${t('g.k.paid')}</span><b>${cur(sum.paid)}</b><em>${t('g.k.paid.hint')}</em></div>
      <div class="pd-kpi"><span>${t('g.k.visits')}</span><b>${live.length}</b><em>${t('g.k.visits.hint', { n: new Set(live.map((v) => v.partnerId)).size })}</em></div>
    </div>`;

  // v58 : gains des 6 derniers mois (parts encaissées, par mois de la visite) et répartition par partenaire (ordre alphabétique).
  const months6 = lastMonths(6, city.timezone);
  const earned = (m) => visits.filter((v) => CASHED.includes(v.status) && monthKeyOf(v.at, city.timezone) === m).reduce((s, v) => s + (v.guideCents || 0), 0);
  const visitsIn = (m) => live.filter((v) => monthKeyOf(v.at, city.timezone) === m).length;
  const curM = months6[5]; const prevM = months6[4];
  const chartCard = `<div class="card"><div class="spread"><h2 style="margin:0">${t('dash.6m.guide')}</h2>
      <span class="hint">${t('dash.thismonth')} ${cur(earned(curM))}${delta(earned(curM), earned(prevM))}</span></div>
      ${barChart(months6.map((m) => ({ label: shortMonth(m, lang), value: earned(m), text: `${cur(earned(m))} · ${t('dash.visits', { n: visitsIn(m) })}` })))}</div>`;
  const byPartner = [...new Set(live.map((v) => v.partnerId))].map((id) => {
    const l = live.filter((v) => v.partnerId === id);
    return { name: pname(id), n: l.length, got: l.filter((v) => CASHED.includes(v.status)).reduce((s, v) => s + (v.guideCents || 0), 0),
      wait: l.filter((v) => ['declared', 'verifying', 'disputed'].includes(v.status)).reduce((s, v) => s + (shareOf(v) || 0), 0) };
  }).sort((a, b) => a.name.localeCompare(b.name));
  const partnersCard = byPartner.length ? `<div class="card"><h2 style="margin:0">${t('dash.bypartner')}</h2>
      <div class="table-wrap" style="margin-top:8px"><table><tr><th>${t('guide.col.partner')}</th><th>${t('dash.col.visits')}</th><th>${t('dash.col.got')}</th><th>${t('dash.col.wait')}</th></tr>
      ${byPartner.map((p) => `<tr><td>${esc(p.name)}</td><td>${p.n}</td><td>${cur(p.got)}</td><td>${p.wait ? `≈ ${cur(p.wait)}` : '—'}</td></tr>`).join('')}</table></div></div>` : '';

  // v92 : offres des partenaires et leurs jours, pour conseiller le client. Liste neutre, par ordre alphabétique
  // (indépendance du guide : aucun classement, aucun objectif).
  const withOffer = partners.filter((p) => p.offer || p.offerPromoCents).sort((a, b) => a.name.localeCompare(b.name));
  const offersCard = `<div class="card"><h2 style="margin:0 0 4px">${t('g.offers.title')}</h2><p class="hint">${t('g.offers.hint')}</p>
      ${withOffer.length ? `<ul class="list">${withOffer.map((p) => `<li><b>${esc(p.name)}</b><span class="hint">${p.area ? ` · ${esc(p.area)}` : ''}</span>
        ${p.offerPromoCents ? `<div class="offer"><b>${t('client.price')}</b> ${esc(cur(p.offerPromoCents))} <s class="hint">${esc(cur(p.offerPriceCents))}</s></div>` : ''}
        ${p.offer ? `<div class="offer"><b>${t('client.offer')}</b> ${esc(p.offer)}</div>` : ''}
        <div class="hint"><b>${p.offerDays && p.offerDays.length ? t('client.offer.days', { days: weekdayList(p.offerDays, lang) }) : t('g.offers.everyday')}</b>${p.offerEnd ? ` · ${t('client.offer.until', { day: fmtDay(p.offerEnd, lang) })}` : ''}</div></li>`).join('')}</ul>`
        : `<p class="hint" style="margin:0">${t('g.offers.none')}</p>`}</div>`;
  // v118 : jours sans commission à venir chez les partenaires (le guide le sait avant d'y emmener ses clients).
  const blackList = partners.filter((p) => (p.blackouts || []).length).sort((a, b) => a.blackouts[0].day.localeCompare(b.blackouts[0].day));
  const blackCard = blackList.length ? `<div class="card bo-gcard"><h2 style="margin:0 0 4px">${t('bo.g.title')}</h2><p class="hint">${t('bo.g.hint')}</p>
      <ul class="list">${blackList.map((p) => `<li><b>${esc(p.name)}</b><span class="hint">${p.area ? ` · ${esc(p.area)}` : ''}</span>${blackoutLines(p, 4, true)}</li>`).join('')}</ul></div>` : '';

  // v123 : commissions plus élevées (horaires turbo, palier du mois) et parts non commissionnées, par ordre alphabétique,
  // sans classement (indépendance du guide). Seulement pour le guide connecté : jamais sur la page du client.
  const pName = (id) => (partners.find((p) => p.id === id) || {}).name || '';
  const valOf = (x, rate, pp) => (pp ? tRaw('bst.g.pp', { amount: cur(pp) }) : rate ? `${Math.round(rate * 1000) / 10} %` : '');
  const incList = (d.incentives || []).filter((x) => pName(x.partnerId)).sort((a, b) => pName(a.partnerId).localeCompare(pName(b.partnerId)));
  const lateCard = (d.latePartners || []).length ? `<div class="card"><h2 style="margin:0 0 4px">${t('g.late.title')}</h2><p class="hint">${t('g.late.hint')}</p>
      <ul class="list">${d.latePartners.map((p) => `<li class="spread"><span><b>${esc(p.name)}</b>${p.area ? ` <span class="hint">· ${esc(p.area)}</span>` : ''}</span><span class="badge warn">${t('g.late.badge')}</span></li>`).join('')}</ul></div>` : '';
  // v211 : changements de commission annoncés par les établissements, avec leur date (le guide le sait à l'avance).
  const rcList = (d.ruleChanges || []);
  const rcVal = (x) => (x.kind !== 'taxa' ? tRaw('chg.g.rules') : x.model === 'per_person'
    ? tRaw('bst.g.pp', { amount: cur(Number(x.pp) || 0) }) + (Number(x.child) ? ` · ${tRaw('chg.k.child', { amount: cur(Number(x.child)) })}` : '')
    : `${Math.round(Number(x.rate) * 1000) / 10} %`);
  const rcCard = rcList.length ? `<div class="card"><h2 style="margin:0 0 4px">${t('chg.g.title')}</h2><p class="hint">${t('chg.g.hint')}</p>
      <ul class="list">${rcList.map((x) => `<li><b>${esc(x.name)}</b><div class="bst-line">${t('chg.g.line', { date: fmtDay(x.on, lang), value: esc(rcVal(x)) })}</div></li>`).join('')}</ul></div>` : '';
  const incCard = incList.length ? `<div class="card bst-gcard"><h2 style="margin:0 0 4px">${t('bst.g.title')}</h2><p class="hint">${t('bst.g.hint')}</p>
      <ul class="list">${incList.map((x) => `<li><b>${esc(pName(x.partnerId))}</b> <span class="hint">· ${t('bst.g.base', { value: esc(valOf(x, x.model === 'per_person' ? null : x.rate, x.model === 'per_person' ? x.ppCents : null)) })}</span>
        ${x.boosts.map((b) => `<div class="bst-line"><span class="badge ok">${esc(valOf(x, b.rate, b.ppCents))}</span> ${esc(boostWhen(b, lang))}${b.note ? ` <span class="hint">· ${esc(b.note)}</span>` : ''}</div>`).join('')}
        ${x.tier ? `<div class="bst-line">${t(x.tier.unit === 'sales' ? (x.tier.from ? 'bst.g.tier.ss' : 'bst.g.tier.sm') : (x.tier.from ? 'bst.g.tier.cs' : 'bst.g.tier'), { n: x.tier.clients, date: x.tier.from ? fmtDay(x.tier.from, getLang()) : '', value: esc(valOf(x, x.tier.rate, x.tier.ppCents)) })}</div>` : ''}
        ${x.loyal ? `<div class="bst-line">${t('loyal.g', { n: x.loyal.days, value: esc(valOf(x, x.loyal.rate, x.loyal.ppCents)) })}</div>` : ''}
        ${x.excludedLabel ? `<div class="hint">${t('bst.g.excluded', { label: esc(x.excludedLabel) })}</div>` : ''}</li>`).join('')}</ul></div>` : '';

  // v100 : groupes d'une agence ou d'un TC auxquels ce compte est rattaché.
  const linkedCard = linked.length ? `<div class="card"><h2 style="margin:0 0 6px">${t('grp.mine.title')}</h2><ul class="list">${linked.map((x) => `<li>
      <div class="spread"><b>${esc(x.client)}</b><span class="badge">${t(`role.${x.role}`)}</span></div>
      <div class="hint">${t('grp.mine.owner', { owner: esc(x.owner), kind: t(`role.${x.owner_kind}`) })} · ${t('stay.people', { n: x.people })} · ${dayRange(x.start, x.end, lang)}${x.code ? ` · ${esc(x.code)}` : ''}</div>
      <a class="btn ghost small" target="_blank" rel="noopener" href="${esc(appLink('client', `c/${x.token}`))}">${t('guide.stay.preview')}</a></li>`).join('')}</ul></div>` : '';
  const newStayForm = `<form class="card" id="new-stay">
        <h2>${t(company ? 'stay.group.new' : 'guide.stay.new')}</h2>
        <div class="grid2">
          <div class="field"><label for="s-client">${t(company ? 'stay.group.name' : 'guide.stay.client')}</label><input id="s-client" name="client" required placeholder="${t('guide.stay.client.ph')}"></div>
          <div class="field"><label for="s-people">${t('guide.stay.people')}</label><input id="s-people" name="people" type="number" min="1" max="99" value="2" required></div>
          <div class="field"><label for="s-start">${t('guide.stay.start')}</label><input id="s-start" name="start" type="date" value="${today}" required></div>
          <div class="field"><label for="s-end">${t('guide.stay.end')}</label><input id="s-end" name="end" type="date" value="${addDays(today, 3)}" required></div>
        </div>
        <p class="hint">${t('guide.stay.hint')}</p>
        <button class="btn block">${t('guide.stay.create')}</button>
      </form>`;

  const statuses = ['visited', 'declared', 'verifying', 'received', 'paid', 'disputed', 'zero'].filter((k) => visits.some((v) => v.status === k || (k === 'paid' && v.status === 'payout_pending')));
  const filters = `<div class="g-filters">
      <select id="g-fp" aria-label="${esc(tRaw('g.f.partner'))}"><option value="">${t('g.f.allpartners')}</option>${[...new Set(visits.map((v) => v.partnerId))].map((id) => `<option value="${esc(id)}">${esc(pname(id))}</option>`).join('')}</select>
      <select id="g-fs" aria-label="${esc(tRaw('g.f.status'))}"><option value="">${t('g.f.allstatus')}</option>${statuses.map((k) => `<option value="${k}">${t(`status.${k}`)}</option>`).join('')}</select></div>`;
  const payoutsCard = `<div class="card"><h2>${t('g.payouts')}${tip('tip.g.payouts')}</h2>${payouts.length ? `<ul class="list">${payouts.map((p) => `<li><div class="spread"><b>${t('g.payout.line', { num: p.num, amount: cur(p.cents) })}</b>
      <span class="badge ${p.status === 'paid' ? 'ok' : 'warn'}">${t(p.status === 'paid' ? 'g.payout.paid' : 'status.payout_pending')}</span></div>
      ${p.inssCents ? `<div class="hint">${t('g.payout.inss', { gross: cur(p.grossCents), inss: cur(p.inssCents) })}</div>` : ''}
      <div class="hint">${fmtDay(String(p.paidAt || p.at).slice(0, 10), lang)}${p.reference ? ` · ${esc(p.reference)}` : ''} · <a class="tap" href="#/repasse/${esc(p.id)}">${t('po.detail')}</a></div></li>`).join('')}</ul>` : `<p class="hint">${t('g.payouts.none')}</p>`}</div>`;
  const adjCard = adjustments.length ? `<div class="card"><h2>${t('guide.adj.title')}</h2><ul class="list">${adjustments.map((a) => `<li><div class="spread"><span>${esc(store.adjNum(a.num))} · ${esc(a.reason)}</span><b>${cur(a.guideDelta)}</b></div>
      <div class="hint">${t(a.payoutId ? 'g.adj.done' : 'g.adj.next')}</div></li>`).join('')}</ul></div>` : '';

  // v64 : identification — CPF obligatoire (à compléter s'il manque), CNPJ facultatif.
  const idCard = `<form class="card" id="taxids"><h2>${t('id.title')}${tip('tip.g.id')}</h2>
      ${me.cpf ? `<p style="margin:0 0 8px">CPF <b>${esc(fmtTaxId(me.cpf).replace(/^\d{3}\.\d{3}/, '•••.•••'))}</b></p>`
        : `<div class="notice bad" style="margin:0 0 8px">${t('id.cpf.missing')}</div>
           <div class="field"><label for="id-cpf">CPF</label><input id="id-cpf" name="cpf" inputmode="numeric" placeholder="000.000.000-00" required></div>`}
      <div class="field"><label for="id-cnpj">${t('su.cnpj.opt')}</label><input id="id-cnpj" name="cnpj" inputmode="numeric" placeholder="00.000.000/0000-00" value="${esc(me.cnpj ? fmtTaxId(me.cnpj) : '')}"></div>
      <p class="hint" style="margin:-4px 0 10px">${t(me.cnpj ? 'id.paid.cnpj' : 'id.paid.cpf')}</p>
      ${me.cnpj ? `<div class="field"><label for="id-fs">${t('fs.label')}</label><select id="id-fs" name="fs">
        ${['mei', 'company', 'rep'].map((k) => `<option value="${k}"${me.fiscalStatus === k ? ' selected' : ''}>${t(`fs.${k}`)}</option>`).join('')}</select>
        <p class="hint" style="margin:4px 0 0">${t('fs.hint')}</p></div>` : ''}
      <button class="btn secondary">${t('common.save')}</button></form>`;
  const contaBody = `${pixCard(me, pixChecks, payouts, cur, lang)}${idCard}
      ${WEEKLY_OPTION || me.weeklyPayout ? `<label class="card" style="display:block"><input type="checkbox" id="weekly"${me.weeklyPayout ? ' checked' : ''}> <b>${t('guide.weekly.title')}</b>
        <span class="hint" style="display:block">${t('guide.weekly.hint')}</span></label>` : ''}
      <div class="card"><div class="spread"><h2 style="margin:0">${t('g.cad.title')}${tip('tip.g.cad')}</h2>
        <span class="badge ${!cad ? '' : cad < today ? 'bad' : cad < soon60 ? 'warn' : 'ok'}">${t(!cad ? 'g.cad.unknown' : cad < today ? 'g.cad.st.expired' : cad < soon60 ? 'g.cad.st.soon' : 'g.cad.st.ok')}</span></div>
        <p class="hint" style="margin:6px 0 0">${[esc(me.license || ''), cad ? t('g.cad.until', { date: fmtDay(cad, lang) }) : ''].filter(Boolean).join(' · ')}</p></div>
      <a class="card" href="#/cracha" style="display:block;text-decoration:none;color:inherit"><div class="spread"><b>${t('bdg.card.title')}</b><span>→</span></div>
        <span class="hint" style="display:block">${t('bdg.card.hint')}</span></a>
      <a class="card" href="#/lugares" style="display:block;text-decoration:none;color:inherit"><div class="spread"><b>${t('pick.card.title')}</b><span>→</span></div>
        <span class="hint" style="display:block">${t('pick.card.hint')}</span></a>
      <div class="card"><h2>${t('g.docs')}</h2><ul class="list">
        <li><a class="tap" href="#/releve"><div class="spread"><span>${t('guide.statement.title')}</span><span>→</span></div></a></li></ul>
        <p class="hint">${t('g.docs.hint')}</p></div>
      ${me.code ? `<p class="hint">${t('guide.code')} <b>${esc(me.code)}</b></p>` : ''}`;

  // v129 (refonte iOS, lot 4) : accueil sur un écran — le prochain virement en haut, les clients en séjour (QR en un
  // toucher), les 3 dernières nouvelles, « Para começar » replié. Le détail (suivi, virements, graphiques) est dans Ganhos.
  // v212 (écrans calmes) : la date du prochain virement (lundi dès R$ 100, sinon la dernière semaine du mois) et la clé Pix masquée.
  const monDay = (() => { const d = new Date(`${today}T12:00:00Z`); d.setUTCDate(d.getUTCDate() + ((8 - d.getUTCDay()) % 7)); return d.toISOString().slice(0, 10); })();
  const whenTxt = sum.available >= 10000 ? t('gh.when.monday', { date: fmtDayShort(monDay, lang) }) : t('gh.when.eom');
  const keyTxt = me.pixKey ? `${String(me.pixKey).slice(0, 3)}•••${String(me.pixKey).slice(-2)}` : '';
  const heroG = `<a class="pay-hero g-hero${blocked && !waiting ? ' bad' : ''}" href="#/ganhos"><span class="pay-hero-l">${t('g.next.title')} · ${waiting ? t('g.next.after') : blocked ? t('g.next.blocked') : sum.available > 0 ? whenTxt : t('g.next.nothing')}</span>
      <b class="pay-hero-n">${cur(Math.max(0, sum.available))}</b>
      ${sum.available > 0 && !blocked && keyTxt ? `<span class="gh-key">${t('gh.onkey', { key: esc(keyTxt) })}</span>` : ''}
      ${sum.expected ? `<span class="pay-hero-l">${t('gh.wait', { amount: cur(sum.expected) })}</span>` : ''}
      <span class="pay-hero-more">${t('bt.details')}${ic('chev')}</span></a>`;
  // v149 : sur la page Ganhos, la même carte sans lien (elle renvoyait vers elle-même).
  const heroStatic = heroG.replace(/^<a ([^>]*) href="#\/ganhos">/, '<div $1>').replace(/<span class="pay-hero-more">[\s\S]*?<\/span><\/a>$/, '</div>');
  // v149 (lot 3) : la grande tuile montre la journée (clients en séjour, visites du jour) et ouvre la page du bouton QR
  // (QR des clients en séjour + « Novo cliente ») ; le bouton central reste le geste « nouveau client ».
  const nowStays = stays.filter((s) => !s.direct && !s.archivedAt && stayState(s) === 'active').sort((a, b) => (a.end < b.end ? -1 : 1));
  const dayFmt = new Intl.DateTimeFormat('en-CA', { timeZone: city.timezone, year: 'numeric', month: '2-digit', day: '2-digit' });
  const todayVisits = visits.filter((v) => v.status !== 'cancelled' && dayFmt.format(new Date(v.at)) === today).sort((a, b) => (a.at < b.at ? 1 : -1));
  const lastTv = todayVisits[0];
  const tvAt = lastTv ? new Intl.DateTimeFormat(locale(lang), { hour: '2-digit', minute: '2-digit', timeZone: city.timezone }).format(new Date(lastTv.at)) : '';
  // v212 (écrans calmes) : quatre tuiles, pas plus ; le badge reste sur la page QR, le relevé dans Ganhos.
  const guideBento = bento({
    tiles: [{ href: '#/clientes/novo', icon: 'plus', label: t(company ? 'stay.group.new' : 'g.newqr'), sub: t('gh.t.newqr') },
      { href: '#/clientes', icon: 'users', label: t(company ? 'g.tab.grupos' : 'gh.t.clients'), sub: t(nowStays.length === 1 ? 'gh.t.clients.one' : 'gh.t.clients.n', { n: nowStays.length }), n: soonStays.length || 0 },
      { href: '#/ganhos', icon: 'chart', label: t('g.tab.ganhos'), sub: t('gh.t.month', { amount: cur(earned(curM)) }), n: toConfirm.length || 0 },
      { href: '#/lugares', icon: 'pin', label: t('bt.places'), sub: t('gh.t.places', { n: partners.length }) }],
  });
  // Une seule alerte à la fois (la plus urgente) ; les autres attendent dans « À faire », un toucher plus loin.
  const openTodo = todo.filter(([k]) => !done.has(k));
  const oneAlert = openTodo.length ? `<div class="calm-alert" role="status"><b>!</b><span>${openTodo[0][1]}</span></div>
      ${openTodo.length > 1 ? `<details class="calm-more"><summary>${t('gh.more', { n: openTodo.length - 1 })}</summary>${todoCard}</details>` : ''}` : '';
  const newsList = visits.length ? `<h2 class="ios-sec">${t('gh.news')}</h2><ul class="ios-list">${visits.slice(0, 3).map((v) => { const sh = shareOf(v);
    return `<li><a href="#/ganhos"><span class="ios-lbl">${esc(pname(v.partnerId))} · ${esc(stayOf(v.stayId)?.client || '')}<small class="ios-sub-l">${fmtDayShort(v.at.slice(0, 10), lang)} · ${statusBadge(v)}</small></span>
      <span class="ios-val">${sh == null ? '' : `${CASHED.includes(v.status) ? '' : '≈ '}${cur(sh)}`}</span><span class="ios-chev" aria-hidden="true">›</span></a></li>`; }).join('')}</ul>` : '';
  const refRow = me.status === 'validated' ? `<ul class="ios-list" style="margin-top:14px"><li><a href="#/indicacao"><span class="ios-lbl">${t('reco.row')}<small class="ios-sub-l">${t('reco.row.hint')}</small></span><span class="ios-chev" aria-hidden="true">›</span></a></li></ul>` : '';   // v207
  // v173 : page à montrer au gérant d'un établissement (portugais, le gérant lit).
  const mgrRow = `<ul class="ios-list" style="margin-top:14px"><li><a href="../demo/gerente.html${me.code ? `?o=${encodeURIComponent(me.code)}` : ''}" target="_blank" rel="noopener"><span class="ios-lbl">${t('gm.card.title')}<small class="ios-sub-l">${t('gm.card.hint')}</small></span><span class="ios-chev" aria-hidden="true">›</span></a></li>
    <li><a href="https://wa.me/?text=${encodeURIComponent(tRaw('gm.inv.wa', { link: `${appLink('hub')}demo/gerente.html${me.code ? `?o=${encodeURIComponent(me.code)}` : ''}` }))}" target="_blank" rel="noopener"><span class="ios-lbl">${t('gm.inv.title')}<small class="ios-sub-l">${t('gm.inv.hint')}</small></span><span class="ios-chev" aria-hidden="true">›</span></a></li></ul>`;
  const recent = visits.slice(0, 5);
  const body = {
    inicio: `${photoNag(me)}${heroG}${oneAlert}${guideBento}${startHtml || installCard('guide')}`,   // v212 : écran calme
    clientes: focus === 'novo' ? `<div class="ios-sub">${newStayForm}</div>` : `<div class="pd-cols"><div class="pd-side">${staysCard(stays, true)}${linkedCard}</div><div class="pd-side">${campHtml}${rcCard}${lateCard}${blackCard}${incCard}${offersCard}</div></div>`,
    ganhos: `${heroStatic}<div class="pd-cols"><div class="pd-side"><div class="card g-card"><div class="spread"><h2 style="margin:0">${t('g.all')}</h2>
        ${infoTip(t('guide.sum.note', { pct }))}</div>${filters}<div id="g-list">${visits.length ? visits.map(txRow).join('') : `<p class="hint">${t('g.tx.none')}</p>`}</div>
        <p class="hint" id="g-none" hidden>${t('g.f.none')}</p>
        <button type="button" class="btn block ghost" id="g-more" hidden></button>
        ${visits.length ? `<p class="hint" style="margin:8px 0 0">${t('gh.tap')}</p>` : ''}</div></div>
      <div class="pd-side">${nextCard}${adjCard}${payoutsCard}<a class="card" href="#/releve" style="display:block;text-decoration:none;color:inherit"><b>${t('guide.statement.title')}</b><span class="hint" style="display:block">${t('g.statement.hint')}</span></a>
        <details class="g-charts"><summary class="card">${t('gh.charts')}</summary>${chartCard}${partnersCard}</details></div></div>`,
    conta: `<div class="pd-cols"><div class="pd-side">${contaBody}${refRow}${mgrRow}</div><div class="pd-side"><ul class="ios-list no-print" style="margin-bottom:12px"><li class="ios-lang"><label class="ios-lbl" for="lang-set">${t('common.language')}</label><select id="lang-set" data-lang-set></select></li><li class="ios-lang"><label class="ios-lbl" for="theme-set">${t('common.theme')}</label><select id="theme-set" data-theme-set></select></li></ul>${pushCard()}<div class="card no-print"><h2>${t('g.session')}</h2>${logoutButton()}</div>${closeCard()}</div></div>`,
  }[tab];

  const counts = { inicio: todo.filter(([k]) => !done.has(k)).length, clientes: soonStays.length, ganhos: toConfirm.length + keyChecks.length, conta: !pixOk && !waiting ? 1 : 0 };
  const tabs = G_TABS;
  const nav = guideTabs(me, tab, counts);

  return {
    html: `<div class="dash-wide">
      ${tab === 'clientes' && focus === 'novo' ? `${iosBack('#/clientes', company ? 'g.tab.grupos' : 'g.tab.clientes')}<div class="ios-head"><h1 class="ios-title">${t(company ? 'stay.group.new' : 'guide.stay.new')}</h1></div>`
        : `<div class="spread ios-top"><div class="ios-head"><h1 class="ios-title">${tab === 'inicio' ? t('guide.hello', { name: me.name }) : t(company && tab === 'clientes' ? 'g.tab.grupos' : `g.tab.${tab}`)}</h1>
        ${tab === 'inicio' || tab === 'conta' ? `<p class="hint" style="margin:0">${me.actorKind && me.actorKind !== 'guide' ? `<span class="badge">${t(`role.${me.actorKind}`)}</span> ` : ''}${esc(city.name || '')}${me.code ? ` · ${esc(me.code)}` : ''}</p>` : ''}</div>
        <div class="row">${tab === 'clientes' ? `<a class="ios-plus no-print" href="#/clientes/novo" aria-label="${esc(tRaw(company ? 'stay.group.new' : 'g.qr.new'))}">${ic('plus')}</a>` : ''}${helpButton()}</div></div>`}
      ${nav}${tab === 'inicio' ? me.bcHtml || '' : ''}${tab === 'clientes' ? '' : banners}${body}</div>`,
    mount(root, ctx) {
      mountInstallCard(root);
      mountStartCard(root);
      mountBroadcastBanners(root, (id) => store.guideBroadcastMark(id, false));
      mountLogout(root, ctx);
      mountClose(root, ctx);   // v158
      mountPix(root, ctx);
      mountPush(root);   // v204
      mountStayActions(root, ctx);
      const tf = root.querySelector('#taxids');
      if (tf) {
        if (tf.cpf) maskTaxId(tf.cpf, () => 'cpf');
        maskTaxId(tf.cnpj, () => 'cnpj');
        tf.onsubmit = async (e) => {
          e.preventDefault();
          const cpf = tf.cpf ? onlyDigits(tf.cpf.value) : null; const cnpj = onlyDigits(tf.cnpj.value);
          if (tf.cpf && !validCpf(cpf)) { notify(tRaw('guide.signup.err.cpf')); return; }
          if (cnpj && !validCnpj(cnpj)) { notify(tRaw('guide.signup.err.cnpj')); return; }
          if (cnpj !== (me.cnpj || '') && !confirm(tRaw(cnpj ? 'id.confirm.cnpj' : 'id.confirm.cpf'))) return;
          try {
            const r = await store.setMyTaxIds(cpf, cnpj || null);
            // v96 : statut fiscal (MEI, empresa, representante) quand le guide est payé en CNPJ.
            if (r && r.ok && cnpj && tf.fs && tf.fs.value !== me.fiscalStatus) await store.setMyFiscalStatus(tf.fs.value);
            if (r && r.ok) ctx.refresh(tRaw('common.saved'));
            else notify(tRaw(r && r.reason === 'cpf_locked' ? 'id.err.locked' : 'err.generic'));
          } catch { notify(tRaw('err.generic')); }
        };
      }
      mountHelp(root, { kind: 'guide', send: (topic, msg, vId, urgent) => store.guideCreateAlert(topic, msg, vId, urgent),
        findCode: (c) => visits.find((x) => x.code === c)?.id || null,
        label: (vId) => { const v = visits.find((x) => x.id === vId); return v ? `${pname(v.partnerId)} · ${stayOf(v.stayId)?.client || ''} · ${store.visitRef(v)}` : ''; },
        onSent: () => ctx.refresh() });
      root.querySelectorAll('[data-todo]').forEach((b) => { b.onchange = () => { b.checked ? done.add(b.dataset.todo) : done.delete(b.dataset.todo); saveDone(dk, done); b.parentElement.classList.toggle('pd-done', b.checked); }; });
      const fp = root.querySelector('#g-fp'); const fs = root.querySelector('#g-fs');
      // v254 : 10 lignes d'abord, « Ver mais » pour la suite (avant : toutes les commissions d'un coup).
      let showN = 10;
      const filter = () => {
        const rows = Array.from(root.querySelectorAll('#g-list .g-tx')).filter((r) => {
          r.hidden = true;
          return !((fp.value && r.dataset.p !== fp.value) || (fs.value && r.dataset.s !== fs.value && !(fs.value === 'paid' && r.dataset.s === 'payout_pending')));
        });
        rows.slice(0, showN).forEach((r) => { r.hidden = false; });
        const more = root.querySelector('#g-more'); const rest = rows.length - showN;
        more.hidden = rest <= 0; more.textContent = rest > 0 ? tRaw('g.f.more', { n: rest }) : '';
        root.querySelector('#g-none').hidden = rows.length > 0 || !visits.length;
      };
      if (fp) {
        fp.onchange = () => { showN = 10; filter(); }; fs.onchange = fp.onchange;
        root.querySelector('#g-more').onclick = () => { showN += 20; filter(); };
        filter();
      }
      const weekly = root.querySelector('#weekly');
      if (weekly) weekly.onchange = async (e) => { await store.setWeeklyPayout(e.target.checked); ctx.refresh(tRaw('common.saved')); };
      const form = root.querySelector('#new-stay');
      // design v2 : « Novo cliente » depuis le bouton QR : le formulaire s'ouvre directement, curseur dans le nom.
      if (form && focus === 'novo') setTimeout(() => form.client.focus(), 250);
      if (form) form.onsubmit = async (e) => {
        e.preventDefault();
        const f = Object.fromEntries(new FormData(e.target));
        if (f.end < f.start) { notify(tRaw('guide.stay.err.dates')); return; }
        const maxDays = await store.stayMaxDays();
        if (addDays(f.start, maxDays) < f.end) { notify(tRaw('guide.stay.err.long', { n: maxDays })); return; }
        const go = form.querySelector('button'); if (go.disabled) return; go.disabled = true;   // v254 : un double toucher ne crée plus deux clients
        const s = await store.addStay(me.id, { client: f.client.trim(), people: Number(f.people), start: f.start, end: f.end }).catch(() => null);
        if (!s) { go.disabled = false; notify(tRaw('err.generic')); return; }
        ctx.go(`sejour/${s.id}`, tRaw('guide.stay.created'));
      };
    },
  };
}

// Dados bancários / Pix (v30) : statut de la clé, confirmation du test de 1 R$ et des virements reçus.
// Le 1 R$ n'apparaît jamais dans le solde : c'est une dépense de la Kombrio.
const PIX_TYPES = ['random', 'email', 'phone', 'cpf', 'cnpj'];
function pixCard(me, checks, payouts, cur, lang) {
  if (me.pixStatus === undefined) return '';
  const open = checks.find((c) => c.status === 'sent' && !c.verifiedAt && c.confirmation === 'waiting' && c.keyVersion === me.pixKeyVersion);
  const masked = me.pixKey ? `${me.pixKey.slice(0, 2)}•••${me.pixKey.slice(-3)}` : '—';
  return `<div class="card" id="pix-card">
      <h2>${t('pix.title')}${tip('tip.g.pix')}</h2>
      <div class="spread"><span>${t('pix.key')} <b>${esc(masked)}</b>${me.pixKeyType ? ` · ${t(`pix.type.${me.pixKeyType}`)}` : ''}${me.pixHolder ? `<br><span class="hint">${t('su.pix.holder')} : ${esc(me.pixHolder)}</span>` : ''}</span>
        <span class="badge ${me.pixStatus === 'verified' ? 'ok' : me.pixStatus === 'failed' ? 'bad' : 'warn'}">${t(`pix.st.${me.pixStatus}`)}</span></div>
      ${me.pixStatus === 'verified' && me.pixVerifiedAt ? `<p class="hint">${t('pix.verified.on', { date: fmtDay(me.pixVerifiedAt.slice(0, 10), lang) })}</p>` : ''}
      ${open ? `<p class="hint">${t('g.pix.seebanner')}</p>` : ''}
      <details style="margin-top:8px"${me.pixKey && me.pixStatus !== 'review' ? '' : ' open'}><summary class="hint">${t(me.pixKey ? 'pix.change' : 'pix.add')}</summary>
        <form id="pix-form" style="margin-top:8px">
          <div class="grid2">
            <div class="field"><label for="pix-type">${t('pix.type')}</label><select id="pix-type" name="type">${PIX_TYPES.map((k) => `<option value="${k}"${k === me.pixKeyType ? ' selected' : ''}>${t(`pix.type.${k}`)}</option>`).join('')}</select></div>
            <div class="field"><label for="pix-key">${t('pix.newkey')}</label><input id="pix-key" name="key" required autocomplete="off"></div>
          </div>
          <div class="field"><label for="pix-holder">${t('su.pix.holder')}</label><input id="pix-holder" name="holder" required minlength="3" maxlength="120" autocomplete="off" value="${esc(me.pixHolder || '')}"></div>
          <p class="hint">${t('pix.change.hint')}</p>
          <p class="hint">${t('pix.resp')}</p>
          <button class="btn small">${t('common.save')}</button>
        </form>
      </details>
    </div>`;
}
function mountPix(root, ctx) {
  const card = root;
  const act = async (fn, okMsg) => { try { const r = await fn(); if (r === false || r?.ok === false) { notify(tRaw('err.generic')); return; } ctx.refresh(tRaw(okMsg)); } catch { notify(tRaw('err.generic')); } };
  card.querySelectorAll('[data-pix-ok]').forEach((b) => { b.onclick = () => act(() => store.confirmPixVerification(b.dataset.pixOk, true), 'pix.done.ok'); });
  card.querySelectorAll('[data-pix-no]').forEach((b) => { b.onclick = () => act(() => store.confirmPixVerification(b.dataset.pixNo, false), 'pix.done.no'); });
  mountAnswers(card, ctx);
  // v152 : « É a sua chave? » avant un virement. « Não » → la clé est suspendue et le guide en enregistre une nouvelle.
  card.querySelectorAll('[data-key-ok]').forEach((b) => { b.onclick = async () => {
    b.disabled = true;
    try { const r = await store.guideKeyCheck(b.dataset.keyOk, true); if (r && r.ok) ctx.refresh(tRaw('kc.done.ok')); else { notify(tRaw('err.generic')); b.disabled = false; } }
    catch { notify(tRaw('err.generic')); b.disabled = false; }
  }; });
  card.querySelectorAll('[data-key-no]').forEach((b) => { b.onclick = async () => {
    if (!window.confirm(tRaw('kc.no.q'))) return;
    try { const r = await store.guideKeyCheck(b.dataset.keyNo, false); if (r && r.ok) ctx.go('conta', tRaw('kc.done.no')); else notify(tRaw('err.generic')); }
    catch { notify(tRaw('err.generic')); }
  }; });
  const f = card.querySelector('#pix-form');
  if (f) f.onsubmit = async (e) => {
    e.preventDefault();
    const ok = await store.setMyPixKey(f.key.value.trim(), f.type.value, f.holder.value.trim().replace(/\s+/g, ' ')).catch(() => false);
    if (ok) ctx.refresh(tRaw('pix.changed')); else notify(tRaw('pix.err.key'));
  };
}

// v55 : trois réponses du guide à un virement (déclaration datée, au journal).
function answerButtons(p) {
  return `<div class="row" style="margin-top:10px;gap:6px">
      <button class="btn small" data-po-ok="${esc(p.id)}">${t('pix.payout.ok')}</button>
      <button class="btn small ghost" data-po-no="${esc(p.id)}">${t('po.ans.not_received')}</button>
      <button class="btn small ghost" data-po-wrong="${esc(p.id)}">${t('po.ans.wrong_amount')}</button></div>
    <form class="po-wrong row" data-id="${esc(p.id)}" hidden style="margin-top:8px;gap:6px;align-items:flex-end">
      <div class="field" style="margin:0;flex:1"><label>${t('po.ans.note')}</label><input name="note" maxlength="300" required minlength="3"></div>
      <button class="btn small">${t('po.ans.send')}</button></form>
    <p class="hint" style="margin-top:6px"><a href="#/repasse/${esc(p.id)}">${t('po.detail')}</a></p>`;
}
function mountAnswers(root, ctx) {
  const send = async (id, answer, note) => {
    try {
      const r = await store.guideAnswerPayout(id, answer, note);
      if (!r || !r.ok) { notify(tRaw(r?.reason === 'note' ? 'po.ans.needsnote' : 'err.generic')); return; }
      ctx.refresh(tRaw(`po.ans.${answer}.done`));
    } catch { notify(tRaw('err.generic')); }
  };
  root.querySelectorAll('[data-po-ok]').forEach((b) => { b.onclick = () => send(b.dataset.poOk, 'confirmed'); });
  root.querySelectorAll('[data-po-no]').forEach((b) => { b.onclick = () => send(b.dataset.poNo, 'not_received'); });
  root.querySelectorAll('[data-po-wrong]').forEach((b) => { b.onclick = () => { const f = root.querySelector(`form.po-wrong[data-id="${b.dataset.poWrong}"]`); if (f) { f.hidden = false; f.note.focus(); } }; });
  root.querySelectorAll('form.po-wrong').forEach((f) => { f.onsubmit = (e) => { e.preventDefault(); send(f.dataset.id, 'wrong_amount', f.note.value.trim()); }; });
}

// v55 : détail d'un virement — relevé imprimable et, pour un guide CPF, un reçu d'autônomo (RPA) par partenaire.
async function payoutView(me, city, payoutId) {
  const s = payoutId ? await store.payoutStatement(payoutId).catch(() => null) : null;
  if (!s) return notFound();
  const lang = getLang();
  const P = s.payout; const tz = s.city.timezone;
  const c = (n) => cents(n ?? 0, s.city.currency, lang);
  const day = (iso) => (iso ? fmtDay(String(iso).slice(0, 10), lang) : '—');
  const comp = P.paid_at || P.at;
  const month = new Intl.DateTimeFormat(locale(lang), { month: 'long', year: 'numeric', timeZone: tz }).format(new Date(comp));
  const taxLabel = s.guide.tax_kind === 'cnpj' ? 'CNPJ' : 'CPF';
  const fmtId = (id) => (id ? fmtTaxId(id) : '—');
  const canAnswer = P.status === 'paid' && P.received_status !== 'confirmed';
  const rpa = (s.lines || []).filter((l) => l.tax_kind === 'cpf' && l.gross_cents > 0);
  // v96 : guide payé en CNPJ : une NFS-e par partenaire (tomador), à joindre pour que le virement parte.
  const nfLines = (s.lines || []).filter((l) => l.tax_kind === 'cnpj' && l.gross_cents > 0);
  const nfMissing = nfLines.filter((l) => !l.has_nf).length;
  const nfWait = (l) => l.has_nf && l.nf_check === null;   // v182 : note reçue, pas encore contrôlée
  const nfCards = nfLines.map((l) => `<div class="card no-print"><div class="spread"><h2 style="margin:0">${t('nf.title', { partner: esc(l.partner) })}</h2>
      <span class="badge ${l.has_nf && !nfWait(l) ? 'ok' : 'warn'}">${t(nfWait(l) ? 'nf.wait' : l.has_nf ? 'nf.ok' : 'nf.todo')}</span></div>
      <div class="table-wrap"><table>
        <tr><td>${t('nf.tomador')}</td><td>${esc(l.partner)} · CNPJ/CPF ${esc(l.partner_tax_id ? fmtTaxId(l.partner_tax_id) : '—')}${l.partner_address ? `<div class="hint">${esc(l.partner_address)}</div>` : ''}</td></tr>
        <tr><td>${t('nf.prestador')}</td><td>${esc(s.guide.name)} · CNPJ ${esc(fmtId(s.guide.cnpj || s.guide.tax_id))}</td></tr>
        <tr><td>${t('nf.service')}</td><td>Comissão de indicação · guia de turismo · competência ${esc(month)}</td></tr>
        <tr><td><b>${t('nf.value')}</b></td><td style="text-align:right"><b>${c(l.gross_cents)}</b></td></tr>
      </table></div>
      ${l.has_nf ? `<p class="hint">${t('nf.sent', { number: esc(l.nf_number || ''), date: l.nf_at ? esc(fmtMoment(l.nf_at, lang, tz)) : '' })}
          <a href="#" data-nf-view="${esc(l.partner_id)}">${t('nf.view')}</a></p>` : ''}
      <form class="nf-form" data-partner="${esc(l.partner_id)}" style="margin-top:8px">
        <div class="grid2"><div class="field"><label>${t('nf.number')}</label><input name="number" maxlength="40" value="${esc(l.nf_number || '')}" required></div>
          <div class="field"><label>${t('nf.file')}</label><input name="file" type="file" accept=".xml,text/xml,application/xml,image/*,application/pdf" ${l.has_nf ? '' : 'required'}></div></div><p class="hint">${t('nf.xmlhint')}</p>
        <button class="btn ${l.has_nf ? 'ghost' : ''} small">${t(l.has_nf ? 'nf.replace' : 'nf.send')}</button></form></div>`).join('');
  const html = `
    <a class="ios-back no-print" href="#/ganhos"><span aria-hidden="true">‹</span> ${t('g.tab.ganhos')}</a>
    <div class="card">
      <div class="hint">KOMBRIO</div>
      <h1 style="margin:2px 0">${t('po.title', { num: P.num })}</h1>
      ${nfMissing ? `<div class="notice warn no-print">${t('nf.missing', { n: nfMissing })}</div>` : ''}
      <p class="hint">${esc(s.guide.name)} · ${taxLabel} ${esc(fmtId(s.guide.tax_id))} · Pix ${esc(s.guide.pix_key || '—')}${s.guide.pix_holder ? ` (${esc(s.guide.pix_holder)})` : ''}</p>
      <div class="table-wrap"><table>
        <tr><td>${t('po.status')}</td><td style="text-align:right">${t(P.status === 'paid' ? 'g.payout.paid' : 'status.payout_pending')}${P.paid_at ? ` · ${esc(fmtMoment(P.paid_at, lang, tz))}` : ''}</td></tr>
        <tr><td>${t('po.ref')}</td><td style="text-align:right">${esc(P.reference || '—')}</td></tr>
        <tr><td>${t('po.gross')}</td><td style="text-align:right">${c(P.gross_cents)}</td></tr>
        <tr><td>${t('po.inss')}</td><td style="text-align:right">${P.inss_cents ? `− ${c(P.inss_cents)}` : '—'}</td></tr>
        ${(P.irrf_pf_cents || 0) + (P.irrf_pj_cents || 0) ? `<tr><td>${t('po.irrf')}</td><td style="text-align:right">− ${c((P.irrf_pf_cents || 0) + (P.irrf_pj_cents || 0))}</td></tr>` : ''}
        <tr><td><b>${t('po.net')}</b></td><td style="text-align:right"><b>${c(P.net_cents)}</b></td></tr>
        <tr><td>${t('po.answer')}</td><td style="text-align:right">${P.received_status ? `${t(`po.st.${P.received_status}`)}${P.received_at ? ` · ${esc(fmtMoment(P.received_at, lang, tz))}` : ''}${P.received_note ? `<div class="hint">${esc(P.received_note)}</div>` : ''}` : '—'}</td></tr>
        ${P.status === 'paid' ? `<tr class="no-print"><td>${t('kc.receipt')}</td><td style="text-align:right"><button type="button" class="btn small secondary" id="po-rcpt">${t('kc.receipt.see')}</button></td></tr>` : ''}
      </table></div>
      ${canAnswer ? `<div class="no-print">${answerButtons({ id: P.id })}</div>` : ''}
      <h2 style="margin-top:16px">${t('po.visits')}</h2>
      ${payoutVisitsTable(s, c, lang)}
      ${(s.adjustments || []).length ? `<h2 style="margin-top:16px">${t('guide.adj.title')}</h2><div class="table-wrap"><table>
        ${s.adjustments.map((a) => `<tr><td>${esc(store.adjNum(a.num))}</td><td>${esc(store.txNum(a.visit_num))}</td><td>${esc(a.partner)}</td><td>${c(a.guide_delta)}</td><td>${esc(a.reason || '')}</td></tr>`).join('')}
      </table></div>` : ''}
      <p class="hint" style="margin-top:12px">${t('po.mandate')}</p>
      <div class="row no-print" style="margin-top:10px"><button class="btn secondary" id="po-print">${t('report.print')}</button></div>
    </div>
    ${nfCards}
    ${rpa.map((l) => `<div class="card rpa" style="page-break-before:always">
      <h2 style="margin:0">Recibo de Pagamento a Autônomo (RPA)</h2>
      <p class="hint">${t('po.rpa.ref', { num: P.num, month: esc(month) })}</p>
      <div class="table-wrap"><table>
        <tr><td>Tomador do serviço</td><td>${esc(l.partner)} · CNPJ/CPF ${esc(l.partner_tax_id ? fmtTaxId(l.partner_tax_id) : '—')}${l.partner_address ? `<div class="hint">${esc(l.partner_address)}</div>` : ''}</td></tr>
        <tr><td>Prestador (contribuinte individual)</td><td>${esc(s.guide.name)} · CPF ${esc(fmtId(s.guide.tax_id))}${s.guide.cadastur ? ` · Cadastur ${esc(s.guide.cadastur)}` : ''}</td></tr>
        <tr><td>Serviço</td><td>Comissão de indicação · guia de turismo · competência ${esc(month)}</td></tr>
        <tr><td>Valor bruto</td><td style="text-align:right">${c(l.gross_cents)}</td></tr>
        <tr><td>INSS retido (${Math.round(Number(l.inss_rate) * 10000) / 100} %)</td><td style="text-align:right">− ${c(l.inss_cents)}</td></tr>
        <tr><td><b>Valor líquido</b></td><td style="text-align:right"><b>${c(l.net_cents)}</b></td></tr>
      </table></div>
      <p class="hint">Pagamento efetuado pela Kombrio por conta e ordem do tomador, por Pix (ref. ${esc(P.reference || '—')}${P.paid_at ? `, ${esc(fmtMoment(P.paid_at, lang, tz))}` : ''}).
        ${P.key_check === 'confirmed' && P.key_check_at ? `Chave Pix ${esc(P.key_masked || '')} confirmada pelo prestador no aplicativo em ${esc(fmtMoment(P.key_check_at, lang, tz))}, antes do pagamento.`
          : P.received_status === 'confirmed' ? `Recebimento confirmado pelo prestador no aplicativo em ${esc(fmtMoment(P.received_at, lang, tz))}.` : ''}</p>
    </div>`).join('')}`;
  return {
    html,
    mount(root, ctx) {
      root.querySelector('#po-print').onclick = (e) => pdfButton(e.currentTarget, () => pagePdf(root), `kombrio-pagamento-${payoutId || ''}.pdf`);
      mountAnswers(root, ctx);
      // v152 : comprovante du virement (envoyé aussi par WhatsApp).
      const rc = root.querySelector('#po-rcpt');
      if (rc) rc.onclick = async () => {
        const r = await store.guidePayoutReceipt(payoutId);
        if (!r || !r.data) { notify(tRaw('kc.receipt.none')); return; }
        openFile({ src: r.data, name: /^data:application\/pdf/.test(r.data) ? 'comprovante.pdf' : 'comprovante.jpg' });   // v208
      };
      root.querySelectorAll('.nf-form').forEach((f) => { f.onsubmit = async (e) => {
        e.preventDefault();
        const number = f.number.value.trim(); const file = f.file.files[0];
        if (!number) { notify(tRaw('nf.err.number')); return; }
        const had = nfLines.find((l) => l.partner_id === f.dataset.partner);
        if (!file && !(had && had.has_nf)) { notify(tRaw('nf.err.file')); return; }
        const b = f.querySelector('button'); b.disabled = true;
        try {
          let data;
          if (file) {
            if (file.size > 2000000 && !file.type.startsWith('image/')) { notify(tRaw('nf.err.big')); b.disabled = false; return; }
            data = file.type.startsWith('image/') ? { name: file.name, type: 'image/jpeg', data: await photoToJpeg(file, 1600, 0.8) }
              : { name: file.name, type: file.type, data: await new Promise((ok, ko) => { const r = new FileReader(); r.onload = () => ok(r.result); r.onerror = ko; r.readAsDataURL(file); }) };
          } else data = await store.payoutNfFile(P.id, f.dataset.partner);
          const r = await store.attachPayoutNf(P.id, f.dataset.partner, number, data);
          if (r && r.ok) ctx.refresh(tRaw(r.missing ? 'nf.saved.more' : 'nf.saved.all', { n: r.missing }));
          else { b.disabled = false; notify(r && r.reason === 'check' ? `${tRaw('nf.err.check')}\n${r.problems.map((p) => `• ${tRaw(`nf.p.${p}`)}`).join('\n')}` : tRaw(r && r.reason === 'xml' ? 'nf.err.xml' : 'err.generic')); }
        } catch { b.disabled = false; notify(tRaw('err.generic')); }
      }; });
      root.querySelectorAll('[data-nf-view]').forEach((a) => { a.onclick = async (e) => {
        e.preventDefault();
        const f = await store.payoutNfFile(P.id, a.dataset.nfView).catch(() => null);
        if (!f || !f.data) { notify(tRaw('err.generic')); return; }
        if (/xml/i.test(`${f.type} ${f.name}`)) { saveFile({ src: f.data, name: f.name || 'nfse.xml' }); return; }
        openFile({ src: f.data, type: f.type, name: f.name });   // v208
      }; });
    },
  };
}

// Lien d'invitation : https://app.kombrio.com.br/guide/?ref=RIO-KG-12345
function refFromUrl() {
  try { return (new URLSearchParams(location.search).get('ref') || '').toUpperCase().replace(/[^A-Z0-9-]/g, '').slice(0, 20); } catch { return ''; }
}

async function stayView(me, city, stayId) {
  const stay = await store.getStay(stayId);
  if (!stay || stay.guideId !== me.id) return notFound();
  // v100 : une agence rattache un TC et/ou des guides ; un TC rattache des guides.
  const canLink = me.actorKind === 'agency' || me.actorKind === 'tc';
  const actors = canLink ? await store.stayActors(stay.id) : [];
  const split = canLink ? await store.stayCommissionLines(stay.id) : [];   // v102 : répartition par rôle de chaque passage
  const lang = getLang();
  const valid = stayIsValid(stay, city);
  const visits = await store.listVisits({ stayId: stay.id });
  const partners = await store.publicPartners(city.id);
  const recs = await store.stayRecs(stay.id).catch(() => undefined);   // v216 : recommandations de ce client
  const partnerName = (id) => partners.find((p) => p.id === id)?.name || '?';
  // v244 (script 154) : réservations par WhatsApp pour ce client ; les lieux recommandés au client d'abord.
  const [book, resList, qList] = await Promise.all([store.stayBookable(stay.token), store.stayReservations(stay.token), store.stayQuestions(stay.token)]);   // v248 : questions
  const recOn = new Set((recs && recs.recs ? recs.recs : []).map((r) => r.partner_id));
  const bookList = partners.filter((p) => book[p.id]).sort((a, b) => (recOn.has(b.id) ? 1 : 0) - (recOn.has(a.id) ? 1 : 0) || a.name.localeCompare(b.name));
  const clientLink = appLink('client', `c/${stay.token}`);
  const scanLink = appLink('partner', `s/${stay.token}`);
  const share = tRaw('guide.share.text', { client: stay.client, guide: me.name, link: clientLink });

  const visitItem = (v) => `<li>
    <div class="spread"><b>${esc(partnerName(v.partnerId))}</b>${statusBadge(v)}</div>
    <div class="hint">${fmtMoment(v.at, lang, city.timezone)} · ${t('stay.people', { n: v.people })}</div>
    ${guideAmounts(v, city, lang) ? `<div>${guideAmounts(v, city, lang)}</div>` : ''}
    ${v.mode === 2 && v.status === 'received' && v.receivedAt ? `<div class="hint">${t('guide.j1', { day: fmtDay(store.nextBusinessDay(new Intl.DateTimeFormat('en-CA', { timeZone: city.timezone }).format(new Date(v.receivedAt))), lang) })}</div>` : ''}
  </li>`;

  return {
    html: `
      ${iosBack('#/clientes', canLink ? 'g.tab.grupos' : 'guide.back')}
      <div class="ios-head"><h1 class="ios-title">${esc(stay.client)}</h1>${validity(stay, valid, lang)}</div>
      <div class="card">
        <p class="hint">${t('stay.people', { n: stay.people })} · ${dayRange(stay.start, stay.end, lang)}</p>
        <div class="qr">${qrSvg(scanLink)}</div>
        <p class="hint" style="text-align:center">${t('guide.stay.qr.hint')}${stay.code ? `<br>${t('gg.client.code', { code: stay.code })}` : ''}</p>
        <button type="button" class="btn block" id="gsend">${t('gh.send')}</button>
        <button type="button" class="btn block secondary" id="showcl" style="margin-top:8px">${t('guide.stay.showcl')}</button>
        <div id="clbox" class="gg-box" hidden><div class="qr">${qrSvg(clientLink)}</div>
          <p class="hint" style="text-align:center">${t('guide.stay.showcl.hint')}</p>
          <button type="button" class="btn ghost small" id="clclose">${t('gg.close')}</button></div>
        <details class="rs-more g-more" id="gmore"><summary>${t('gh.more')}</summary>
          ${valid && !stay.direct ? `<button type="button" class="btn block secondary" id="ggopen" style="margin:10px 0">${t('gg.open')}</button>
            <div id="ggbox" class="gg-box" hidden><div class="qr" id="ggqr"></div><p class="hint" id="gghint">${t('gg.hint')}</p>
              <button type="button" class="btn ghost small" id="ggclose">${t('gg.close')}</button></div>` : ''}
          <div class="row act-grid">
            <a class="btn secondary" target="_blank" rel="noopener" href="https://wa.me/?text=${encodeURIComponent(share)}">${t('guide.stay.whatsapp')}</a>
            <button type="button" class="btn secondary" id="sendqr">${t('guide.stay.sendqr')}</button>
            <button type="button" class="btn secondary" id="copy">${t('guide.stay.copy')}</button>
            <a class="btn ghost" target="_blank" rel="noopener" href="${esc(clientLink)}">${t('guide.stay.preview')}</a>
          </div></details>
      </div>
      ${recs ? `<a class="card ios-row" href="#/sejour/${esc(stay.id)}/recos" style="text-decoration:none;color:inherit"><span style="flex:1;min-width:0"><b>${t('rec.g.card', { n: recs.recs.length })}</b><br>
        <small class="hint">${t(valid ? 'rec.g.card.hint' : 'rec.g.card.ended')}</small></span><span class="ios-chev" aria-hidden="true">›</span></a>` : ''}
      ${stayBlackoutCard(partners, stay.start, stay.end, true)}
      <div class="card" id="res-card"><h2>${t('res.title.q')}</h2>
        ${reservationsCard(resList, { asGuide: true })}
        ${questionsCard(qList, { asGuide: true })}
        ${valid && bookList.length ? `<div class="field" style="margin:12px 0 8px"><label for="res-pick">${t('res.g.pick')}</label><select id="res-pick">${bookList.map((p) => `<option value="${esc(p.id)}" data-kind="${esc(book[p.id])}">${recOn.has(p.id) ? '★ ' : ''}${esc(p.name)}</option>`).join('')}</select></div>
          <div class="row"><button type="button" class="btn small" id="res-new" data-book="${esc(bookList[0].id)}" data-kind="${esc(book[bookList[0].id])}">${t('res.g.new')}</button>
          <button type="button" class="btn small secondary" id="q-new" data-ask="${esc(bookList[0].id)}">${t('pq.g.new')}</button></div>`
          : `<p class="hint">${t(valid ? 'res.g.none' : 'res.g.ended')}</p>`}</div>
      ${canLink ? splitCard(split, city, lang) : `<div class="card">
        <h2>${t('guide.stay.visits')}</h2>
        ${visits.length ? `<ul class="list">${visits.map(visitItem).join('')}</ul>` : `<p class="hint">${t('guide.stay.visits.none')}</p>`}
      </div>`}
      ${canLink ? `<div class="card" id="links"><h2>${t('grp.links.title')}</h2><p class="hint">${t(me.actorKind === 'agency' ? 'grp.links.hint.agency' : 'grp.links.hint.tc')}</p>
        ${actors.length ? `<ul class="list">${actors.map((a) => `<li><div class="spread"><span><b>${esc(a.name)}</b> <span class="badge">${t(`role.${a.role}`)}</span><br><span class="hint">${esc(a.code || '')}</span></span>
          <button type="button" class="btn ghost small" data-unlink="${esc(a.actor_id)}">${t('grp.links.remove')}</button></div></li>`).join('')}</ul>` : `<p class="hint">${t('grp.links.none')}</p>`}
        <button type="button" class="btn block secondary" id="lk-scan" style="margin-top:8px">${ic('camera')} ${t('grp.links.scan')}</button>
        <form class="row" id="link-form" style="align-items:flex-end;margin-top:8px">
          <div class="field" style="margin:0;flex:1"><label for="lk-code">${t('grp.links.code')}</label><input id="lk-code" name="code" required autocapitalize="characters" placeholder="RIO-KG-12345 / RIO-KT-12345" style="text-transform:uppercase"></div>
          <button class="btn small secondary" style="margin-left:8px">${t('grp.links.add')}</button></form></div>` : ''}
      ${guideTabs(me, 'clientes')}`,
    mount(root, ctx) {
      const rp = root.querySelector('#res-pick');
      if (rp) rp.onchange = () => { const b = root.querySelector('#res-new'); b.dataset.book = rp.value; b.dataset.kind = rp.selectedOptions[0].dataset.kind; root.querySelector('#q-new').dataset.ask = rp.value; };
      mountReservations(root, { token: stay.token, by: 'guide', stay, city, partners, list: resList, refresh: (m) => ctx.refresh(m) });
      mountQuestions(root, { token: stay.token, by: 'guide', partners, list: qList, refresh: (m) => ctx.refresh(m) });   // v248
      const lf = root.querySelector('#link-form');
      const doLink = async (code) => {
        const r = await store.linkActor(stay.id, code).catch(() => null);
        if (r && r.ok) ctx.refresh(tRaw('grp.links.done', { name: r.name }));
        else notify(tRaw(`link.err.${r && ['code', 'self', 'kind', 'one_tc', 'role', 'ended', 'stay'].includes(r.reason) ? r.reason : 'generic'}`));
      };
      if (lf) lf.onsubmit = (e) => { e.preventDefault(); doLink(lf.code.value.trim()); };
      // v131 (lot 6) : le QR du crachá mène à la page de vérification (B-…), qui donne le code du guide : on le rattache tout de suite.
      const lks = root.querySelector('#lk-scan');
      if (lks) lks.onclick = async () => {
        const txt = await scanQr({ hint: 'grp.links.scan.hint' });
        if (!txt) return;
        const m = String(txt).match(/B-[a-f0-9]{32}/);
        const b = m ? await store.guideBadge(m[0]).catch(() => null) : null;
        if (!b || !b.code) { notify(tRaw('grp.links.badgeerr')); return; }
        lf.code.value = b.code;
        doLink(b.code);
      };
      root.querySelectorAll('[data-unlink]').forEach((b) => { b.onclick = async () => {
        if (!confirm(tRaw('grp.links.remove.confirm'))) return;
        const ok = await store.unlinkActor(stay.id, b.dataset.unlink).catch(() => false);
        if (ok) ctx.refresh(tRaw('common.saved')); else notify(tRaw('err.generic'));
      }; });
      // v67 : QR « Guia + grupo » — renouvelé chaque minute tant qu'il est affiché (preuve que le guide est là).
      const ggOpen = root.querySelector('#ggopen');
      if (ggOpen) {
        let timer = null;
        const box = root.querySelector('#ggbox');
        const refresh = async () => {
          if (!document.body.contains(box) || box.hidden) { clearInterval(timer); return; }
          const r = await store.guideGroupToken(stay.id).catch(() => null);
          if (!r || !r.ok) { root.querySelector('#ggqr').innerHTML = ''; root.querySelector('#gghint').textContent = tRaw('gg.err'); return; }
          root.querySelector('#ggqr').innerHTML = qrSvg(appLink('partner', `gg/${r.token}`));
          root.querySelector('#gghint').textContent = tRaw('gg.hint');
        };
        ggOpen.onclick = () => { box.hidden = false; ggOpen.hidden = true; refresh(); clearInterval(timer); timer = setInterval(refresh, 50000); };
        root.querySelector('#ggclose').onclick = () => { box.hidden = true; ggOpen.hidden = false; clearInterval(timer); };
      }
      // v129 (lot 4) : un seul bouton « Enviar ao cliente » = feuille de partage du téléphone (WhatsApp, e-mail, mensagens…).
      // Sans feuille de partage (ordinateur ancien), « Mais opções » s'ouvre avec les anciens boutons.
      root.querySelector('#gsend').onclick = async () => {
        if (navigator.share) {
          try { await navigator.share({ title: stay.client, text: share }); return; } catch (e) { if (e && e.name === 'AbortError') return; }
        }
        const more = root.querySelector('#gmore'); more.open = true; more.scrollIntoView({ block: 'center' });
      };
      root.querySelector('#sendqr').onclick = async () => {
        const blob = await qrCardBlob(scanLink, {
          title: stay.client, line1: tRaw('client.valid.until', { end: fmtDay(stay.end, lang) }), line2: tRaw('guide.stay.qr.hint'),
        });
        await shareOrDownload(blob, 'kombrio-qr.png', share);
      };
      // v81 : QR de la page du client, à scanner avec l'appareil photo de son téléphone (sans WhatsApp ni e-mail).
      const clBox = root.querySelector('#clbox');
      root.querySelector('#showcl').onclick = () => { clBox.hidden = false; clBox.scrollIntoView({ behavior: 'smooth', block: 'center' }); };
      root.querySelector('#clclose').onclick = () => { clBox.hidden = true; };
      root.querySelector('#copy').onclick = async (e) => {
        try { await navigator.clipboard.writeText(clientLink); e.target.textContent = tRaw('common.copied'); } catch { prompt('', clientLink); }
      };
    },
  };
}

// v102 : agence ou TC — chaque passage du groupe avec ce que touche chaque apporteur (net après la part Kombrio).
function splitCard(split, city, lang) {
  const cur = (n) => cents(n, city.currency, lang);
  const net = (l) => (['received', 'payout_pending', 'paid'].includes(l.status) && l.actor_cents != null ? { v: Number(l.actor_cents), est: false }
    : l.declared_cents == null ? null : { v: Math.floor(Number(l.declared_cents) * (1 - (l.platform_share == null ? 0.2 : Number(l.platform_share)))), est: true });
  const line = (l) => { const n = net(l); return `<li class="split-line"><span><span class="badge">${t(`role.${l.role}`)}</span> ${esc(l.name || '?')}${l.mine ? ` <span class="hint">(${t('grp.split.you')})</span>` : ''}</span>
    <span>${n ? `<b>${n.est ? '≈ ' : ''}${cur(n.v)}</b>` : '<span class="hint">—</span>'} ${statusBadge({ status: l.status })}</span></li>`; };
  return `<div class="card"><h2>${t('grp.split.title')}${tip('grp.split.hint')}</h2>
    ${split.length ? `<ul class="list">${split.map((v) => `<li>
      <div class="spread"><b>${esc(v.partner || '?')}</b>${statusBadge({ status: v.status })}</div>
      <div class="hint">${fmtMoment(v.at, lang, city.timezone)} · ${t('stay.people', { n: v.people })}${v.invoice_cents != null ? ` · ${cur(Number(v.invoice_cents))}` : ''}</div>
      ${(v.lines || []).length ? `<ul class="split-lines">${v.lines.map(line).join('')}</ul>` : ''}</li>`).join('')}</ul>`
      : `<p class="hint">${t('grp.split.none')}</p>`}</div>`;
}

// design v2 : écran du bouton QR central. Ce qu'un guide montre ou crée le plus souvent, en un geste :
// le QR d'un client en séjour, un nouveau client, son crachá.
async function qrView(me, city) {
  const lang = getLang();
  const company = me.actorKind && me.actorKind !== 'guide';
  const stays = await store.listStays(me.id);
  const today = todayIn(city.timezone);
  const active = stays.filter((s) => !s.direct && !s.archivedAt && s.start <= today && stayIsValid(s, city)).sort((a, b) => (a.end < b.end ? -1 : 1));
  const soon = stays.filter((s) => !s.direct && !s.archivedAt && s.start > today).sort((a, b) => (a.start < b.start ? -1 : 1)).slice(0, 3);
  const item = (s, k) => `<a class="qr-pick" href="#/sejour/${encodeURIComponent(s.id)}"><span class="qr-pick-ico"><svg viewBox="0 0 24 24" aria-hidden="true"><rect x="4" y="4" width="6" height="6" rx="1"/><rect x="14" y="4" width="6" height="6" rx="1"/><rect x="4" y="14" width="6" height="6" rx="1"/><path d="M14 14h2v2h-2zM18 18h2v2"/></svg></span>
      <span class="qr-pick-txt"><b>${esc(s.client)}</b><small>${t('stay.people', { n: s.people })} · ${k === 'soon' ? fmtDayShort(s.start, lang) : `${t('g.qr.until')} ${fmtDayShort(s.end, lang)}`}</small></span><span class="qr-pick-go">›</span></a>`;
  return {
    html: `<div class="qr-home">
      <div class="ios-head"><h1 class="ios-title">${t('g.qr.title')}</h1></div>
      ${bento({ main: { href: '#/clientes/novo', icon: 'plus', label: t(company ? 'stay.group.new' : 'g.qr.new'), sub: t('g.qr.new.hint') } })}
      <h2 class="ios-sec">${t('g.qr.active')}</h2>
      ${active.length ? `<div class="qr-list">${active.map((s) => item(s, 'active')).join('')}</div>` : `<p class="hint">${t('g.qr.none')}</p>`}
      ${soon.length ? `<h2 class="ios-sec">${t('g.qr.soon')}</h2><div class="qr-list">${soon.map((s) => item(s, 'soon')).join('')}</div>` : ''}
      <a class="qr-badge" href="#/cracha"><span class="qr-pick-ico badge-ico"><svg viewBox="0 0 24 24" aria-hidden="true"><rect x="5" y="3" width="14" height="18" rx="2.5"/><circle cx="12" cy="10" r="2.6"/><path d="M8.5 16.5c.6-1.8 1.9-2.8 3.5-2.8s2.9 1 3.5 2.8"/></svg></span>
        <span class="qr-pick-txt"><b>${t('bdg.card.title')}</b><small>${t('g.qr.badge.hint')}</small></span><span class="qr-pick-go">›</span></a>
      </div>${guideTabs(me, 'qr')}`,
  };
}

// Relevé du guide : chaque transaction, déclaré ≠ encaissé, parts 80/20 seulement sur l'encaissé, reversement.
// Crachá du guide (v35) : badge au format carte de crédit (54 × 85,6 mm), recto et verso, à imprimer.
// Le QR mène à la page publique de vérification avec un code secret propre au badge (renouvelable si perdu).
async function badgeView(me, city) {
  const lang = getLang();
  const back = `<a class="ios-back no-print" href="#/conta"><span aria-hidden="true">‹</span> ${t('common.back')}</a>`;
  const tok = await store.myBadgeToken();
  if (!tok || !tok.ok) return { html: `${back}<div class="notice warn">${t('bdg.unavailable')}</div>` };
  const link = appLink('verify', tok.token);
  // Nom imprimé : celui choisi par le guide (nom « fantaisie ») ; le nom complet reste sur la page de vérification.
  const shown = me.badgeName || me.name;
  const initials = String(shown || '?').split(/\s+/).filter(Boolean).map((w) => w[0]).slice(0, 2).join('').toUpperCase();
  const photo = me.photo && me.photo.startsWith('data:image/') ? `<img class="bd-photo" src="${esc(me.photo)}" alt="">` : `<div class="bd-photo">${esc(initials)}</div>`;
  // Jamais le numéro saisi à l'inscription (il peut s'agir du CPF) : seulement la validité vérifiée par Kombrio.
  // v252 : le crachá est toujours en portugais (avant, cette ligne suivait la langue de l'app : « valide jusqu'au 27 de dez. »).
  const cad = me.cadasturValidUntil ? `Cadastur válido até ${esc(fmtDay(me.cadasturValidUntil, 'pt'))}` : '';
  const issued = tok.issued_at ? fmtDay(String(tok.issued_at).slice(0, 10), 'pt') : '';
  const front = `<div class="bdg" role="img" aria-label="${esc(tRaw('bdg.front'))}">
      <div class="bd-band"></div><div class="bd-slot"></div>
      <div class="bd-top"><span class="bd-logo">${LOGO_K}kombrio</span><span class="bd-pill">Guia<br>parceiro</span></div>
      ${photo}
      <div class="bd-name${String(shown).length > 16 ? ' long' : ''}">${esc(shown)}</div>
      <div class="bd-sub">Guia de turismo · ${esc(city.name || 'Rio de Janeiro')}</div>
      <div class="bd-code">${esc(me.code || '')}</div>
      ${cad ? `<div class="bd-cad">${cad}</div>` : ''}
      <div class="bd-qr">${qrSvg(link)}</div>
      <div class="bd-qrcap">Escaneie para verificar este guia</div>
      <div class="bd-foot">kombrio.com.br</div>
    </div>`;
  const verso = `<div class="bdg back" role="img" aria-label="${esc(tRaw('bdg.back'))}">
      <div class="bd-topline"></div><div class="bd-slot"></div>
      <div><div class="bd-over">Para o estabelecimento</div><h2>Este guia faz parte da rede Kombrio</h2></div>
      <ol><li><span><b>Escaneie o QR da frente.</b> O perfil verificado do guia abre no celular.</span></li>
        <li><span><b>Confira o nome e a foto</b> com a pessoa à sua frente.</span></li>
        <li><span><b>Registre a visita</b> no aplicativo Kombrio.</span></li></ol>
      <div class="bd-box"><span><b>Perfil suspenso ou QR inválido?</b> Não registre a visita e avise a Kombrio.</span>
        <span>O guia é independente e recomenda livremente. O turista é livre para comprar ou não.</span></div>
      <div class="bd-small"><span>Crachá pessoal e intransferível.</span><span>Encontrou este crachá? contato@kombrio.com.br</span>${issued ? `<span>Emitido em ${esc(issued)}</span>` : ''}</div>
      <div class="bd-foot">kombrio</div>
    </div>`;
  return {
    html: `<style media="print">@page { size: A4 landscape; margin: 0; } html, body { height: 209mm; margin: 0; overflow: hidden; background: #fff; } body * { visibility: hidden; } .badge-sheet, .badge-sheet * { visibility: visible; } .badge-sheet { position: fixed; inset: 0; width: 297mm; height: 209mm; margin: 0; display: flex; flex-wrap: nowrap; gap: 12mm; align-items: center; justify-content: center; } .bdg { flex: none; --u: 1mm; border: .2mm solid #B8C4C9; -webkit-print-color-adjust: exact; print-color-adjust: exact; }</style>${back}
      <div class="ios-head no-print"><h1 class="ios-title">${t('bdg.title')}</h1><p class="hint">${t('bdg.intro')}</p></div>
      <form class="card no-print" id="bdg-name">
        <h2>1. ${t('bdg.name.title')}</h2>
        <p class="hint">${t('bdg.name.hint')}</p>
        <div class="field"><label for="bdg-name-in">${t('bdg.name.label')}</label>
          <input id="bdg-name-in" name="name" required minlength="2" maxlength="32" autocomplete="nickname" value="${esc(me.badgeName || '')}" placeholder="${esc(String(me.name || '').split(/\s+/).filter(Boolean).slice(0, 1).concat(String(me.name || '').split(/\s+/).filter(Boolean).slice(-1)).join(' '))}"></div>
        <button class="btn secondary small">${t('common.save')}</button>
      </form>
      <div class="badge-sheet">${front}${verso}</div>
      <div class="card no-print">
        ${me.badgeName ? '' : `<p class="notice warn">${t('bdg.name.first')}</p>`}
        <div class="row" style="gap:8px"><button class="btn" id="bdg-print"${me.badgeName ? '' : ' disabled'}>${t('bdg.print')}</button>
          <a class="btn secondary" href="${esc(link)}" target="_blank" rel="noopener">${t('bdg.test')}</a></div>
        <p class="hint" style="margin-top:10px">${t('bdg.print.hint')}</p>
      </div>
      <form class="card no-print" id="bdg-photo">
        <h2>${t('bdg.photo.title')}</h2>
        <p class="hint">${t('bdg.photo.hint')}</p>
        ${photoState(me)}
        <div class="field"><input type="file" name="photo" accept="image/*" required></div>
        <button class="btn secondary small">${t('common.save')}</button>
      </form>
      <div class="card no-print"><h2>${t('bdg.lost.title')}</h2><p class="hint">${t('bdg.lost.hint')}</p>
        <button class="btn ghost small" id="bdg-renew">${t('bdg.lost.btn')}</button></div>`,
    mount(root, ctx) {
      root.querySelector('#bdg-print').onclick = (e) => pdfButton(e.currentTarget, () => badgePdf(root.querySelector('.badge-sheet')), `cracha-kombrio-${me.code || 'guia'}.pdf`);
      root.querySelector('#bdg-name').onsubmit = async (e) => {
        e.preventDefault();
        try {
          const r = await store.setMyBadgeName(e.target.name.value);
          if (r && r.ok) ctx.refresh(tRaw('common.saved')); else notify(tRaw('bdg.name.err'));
        } catch { notify(tRaw('bdg.name.err')); }
      };
      root.querySelector('#bdg-photo').onsubmit = async (e) => {
        e.preventDefault();
        const file = e.target.photo.files[0]; if (!file) return;
        try {
          const jpg = await photoToJpeg(file, 480, 0.8);
          const r = await store.setMyPhoto(jpg);
          if (r && r.ok) ctx.refresh(tRaw('ph.sent'));
          else notify(r && r.reason === 'too_soon' ? tRaw('ph.too_soon', { date: fmtDay(String(r.from).slice(0, 10), getLang()) }) : tRaw('bdg.photo.err'));
        } catch { notify(tRaw('bdg.photo.err')); }
      };
      root.querySelector('#bdg-renew').onclick = async () => {
        if (!confirm(tRaw('bdg.lost.confirm'))) return;
        try { await store.renewBadgeToken(); ctx.refresh(tRaw('bdg.lost.done')); } catch { notify(tRaw('err.generic')); }
      };
    },
  };
}

// v61 : actions sur un client (Arquivar / Desarquivar / Excluir) : bouton « ⋯ » ou glisser la ligne vers la gauche.
function mountStayActions(root, ctx) {
  const rows = [...root.querySelectorAll('.sw-row')];
  const closeAll = (except) => rows.forEach((r) => { if (r !== except) r.classList.remove('open'); });
  rows.forEach((row) => {
    const content = row.querySelector('.sw-content');
    const more = row.querySelector('[data-more]');
    if (!row.querySelector('.sw-btn')) { if (more) more.hidden = true; return; }
    row.style.setProperty('--sw-w', `${actionsWidth(row)}px`);
    more.onclick = (e) => { e.preventDefault(); e.stopPropagation(); const o = !row.classList.contains('open'); closeAll(row); row.classList.toggle('open', o); };
    // Glisser (doigt) : on suit le doigt, puis on ouvre si on a tiré assez loin vers la gauche.
    let x0 = null; let y0 = 0; let dx = 0; let moved = false;
    content.addEventListener('touchstart', (e) => { x0 = e.touches[0].clientX; y0 = e.touches[0].clientY; dx = 0; moved = false; }, { passive: true });
    content.addEventListener('touchmove', (e) => {
      if (x0 == null) return;
      const mx = e.touches[0].clientX - x0; const my = e.touches[0].clientY - y0;
      if (!moved && Math.abs(my) > Math.abs(mx)) { x0 = null; return; }  // défilement vertical : on laisse faire
      moved = true; row.classList.add('sw-drag'); dx = Math.min(0, mx) + (row.classList.contains('open') ? -actionsWidth(row) : 0);
      content.style.transition = 'none'; content.style.transform = `translateX(${Math.max(dx, -actionsWidth(row) - 30)}px)`;
    }, { passive: true });
    content.addEventListener('touchend', () => {
      if (x0 == null) return; x0 = null; row.classList.remove('sw-drag'); content.style.transition = ''; content.style.transform = '';
      if (moved) { const o = -dx > actionsWidth(row) * 0.4; closeAll(row); row.classList.toggle('open', o); }
    });
    content.addEventListener('click', (e) => { if (moved || row.classList.contains('open')) { e.preventDefault(); if (!moved) row.classList.remove('open'); moved = false; } }, true);
  });
  root.querySelectorAll('[data-arch]').forEach((b) => { b.onclick = () => archive(b.dataset.arch, true); });
  root.querySelectorAll('[data-unarch]').forEach((b) => { b.onclick = () => archive(b.dataset.unarch, false); });
  root.querySelectorAll('[data-del]').forEach((b) => { b.onclick = async () => {
    if (!confirm(tRaw('g.stay.delete.confirm'))) return;
    b.disabled = true;
    try {
      const r = await store.deleteStay(b.dataset.del);
      if (r && r.ok) ctx.refresh(tRaw('g.stay.deleted'));
      else { b.disabled = false; notify(tRaw(r && r.reason === 'visits' ? 'g.stay.delete.visits' : 'err.generic')); }
    } catch { b.disabled = false; notify(tRaw('err.generic')); }
  }; });
  async function archive(id, on) {
    try {
      if (!(await store.setStayArchived(id, on))) { notify(tRaw('err.generic')); return; }
      ctx.refresh();
      undoToast(tRaw(on ? 'g.stay.archived' : 'g.stay.unarchived'), async () => { await store.setStayArchived(id, !on); ctx.refresh(); });
    } catch { notify(tRaw('err.generic')); }
  }
}
const actionsWidth = (row) => row.querySelector('.sw-actions')?.offsetWidth || 160;
// Petit bandeau en bas de l'écran « Arquivado · Desfazer », quelques secondes.
function undoToast(text, undo) {
  document.querySelector('.kb-toast')?.remove();
  const box = document.createElement('div');
  box.className = 'kb-toast'; box.setAttribute('role', 'status');
  box.innerHTML = `<span></span><button type="button">${esc(tRaw('common.undo'))}</button>`;
  box.querySelector('span').textContent = text;
  box.querySelector('button').onclick = async () => { box.remove(); await undo(); };
  document.body.appendChild(box);
  setTimeout(() => box.remove(), 6000);
}

// v136 : état de la photo (Kombrio la valide ; sans photo validée, pas de « guide présent » à partir de la date de la règle).
function photoState(me) {
  const st = me.photoStatus;
  if (st === undefined) return '';
  if (st === 'validated') return `<p class="notice ok">✓ ${t('ph.st.validated')}</p>`;
  if (st === 'pending') return `<p class="notice warn">${t('ph.st.pending')}</p>`;
  if (st === 'refused') return `<p class="notice bad">${t('ph.st.refused', { why: tRaw(`ph.why.${me.photoReason || 'other'}`) })}</p>`;
  return `<p class="notice bad">${t('ph.st.none')}</p>`;
}

// v136 : rappel en tête de l'accueil tant que la photo n'est pas validée (un toucher ouvre la page du crachá).
function photoNag(me) {
  if (me.photoStatus === undefined || me.photoStatus === 'validated') return '';
  const key = me.photoStatus === 'pending' ? 'ph.nag.pending' : me.photoStatus === 'refused' ? 'ph.nag.refused' : 'ph.nag.none';
  return `<a class="card ios-row" href="#/cracha" style="text-decoration:none;color:inherit"><span style="flex:1;min-width:0"><b>${t('ph.nag.title')}</b><br><small class="hint">${t(key)}</small></span><span class="ios-chev" aria-hidden="true">›</span></a>`;
}

// v216 (scripts 137-138, décisions JC du 09/12) : les recommandations d'UN client, par catégorie.
// Au plus N par catégorie visibles en même temps (réglé dans l'Admin, vérifié par la base) ; on change librement pendant le séjour.
// La liste part de « Mes lieux » (pré-remplie à la création du séjour). Jamais triée selon la commission : ordre du guide, puis alphabétique.
async function stayRecsView(me, city, stayId) {
  const stay = await store.getStay(stayId);
  if (!stay || stay.guideId !== me.id) return notFound();
  const [recs, partners, cats, favs] = await Promise.all([store.stayRecs(stay.id).catch(() => undefined), store.publicPartners(city.id), store.recCategories(), store.myFavorites()]);
  const back = iosBack(`#/sejour/${encodeURIComponent(stay.id)}`, 'guide.back');
  if (!recs) return { html: `${back}<div class="notice warn">${t('rec.g.unavailable')}</div>` };
  const open = stayIsValid(stay, city) || stay.start > todayIn(city.timezone);
  const on = {}; recs.recs.forEach((r) => { on[r.partner_id] = r; });
  const fav = {}; (favs || []).forEach((f, i) => { fav[f.partner_id] = { note: f.note || '', pos: f.position || i }; });
  const catOf = (p) => store.recCategoryOf(cats.list, p.type);
  const groups = cats.list.map((c) => {
    const list = partners.filter((p) => catOf(p) === c.key)
      .sort((a, b) => ((b.id in on) - (a.id in on)) || ((b.id in fav) - (a.id in fav)) || ((fav[a.id] || {}).pos || 0) - ((fav[b.id] || {}).pos || 0) || a.name.localeCompare(b.name));
    const n = list.filter((p) => p.id in on).length;
    return { c, list, n };
  }).filter((g) => g.list.length);
  const row = (p, full) => {
    const r = on[p.id]; const dis = !open || (!r && full);
    return `<li class="pick-row"><input type="checkbox" data-rc="${esc(p.id)}"${r ? ' checked' : ''}${dis ? ' disabled' : ''} aria-label="${esc(p.name)}">
      <div class="pick-body"><b>${esc(p.name)}</b>${p.id in fav ? ` <span class="badge">${t('rec.g.mine')}</span>` : ''}
        <div class="hint">${t(`ptype.${p.type}`)}${p.area ? ` · ${esc(p.area)}` : ''}</div>
        ${addressLine(p)}<div style="margin:4px 0">${routeButton(p, city)}</div>
        ${r && open ? `<input data-rn="${esc(p.id)}" maxlength="140" placeholder="${esc(tRaw('pick.note.ph'))}" value="${esc(r.note || '')}">` : r && r.note ? `<div class="pick-note">${esc(r.note)}</div>` : ''}</div></li>`;
  };
  return {
    html: `${back}
      <div class="ios-head"><h1 class="ios-title">${t('rec.g.title')}</h1><p class="hint">${esc(stay.client)} · ${dayRange(stay.start, stay.end, getLang())}</p></div>
      <div class="card"><p style="margin:0">${t('rec.g.intro')}${tip('rec.g.tip')}</p>
        ${open ? '' : `<div class="notice" style="margin-top:8px">${t('rec.g.ended')}</div>`}
        ${placesMapHtml(partners.filter((p) => p.id in on))}</div>
      ${groups.map(({ c, list, n }) => `<details class="card rec-g"${n ? ' open' : ''}><summary class="spread"><b>${t(`rcat.${c.key}`)}</b>
          <span class="badge${n >= c.max ? ' ok' : ''}">${t('rec.g.count', { n, max: c.max })}</span></summary>
        ${n >= c.max && open ? `<p class="hint">${t('rec.g.full')}</p>` : ''}
        <ul class="list">${list.map((p) => row(p, n >= c.max)).join('')}</ul></details>`).join('') || `<div class="card"><p class="hint">${t('pick.none')}</p></div>`}
      <div class="card"><a href="#/lugares">${t('rec.g.places')}</a></div>`,
    mount(root, ctx) {
      mountRoutes(root);   // v245
      mountPlacesMap(root, partners.filter((p) => p.id in on), city);   // v247
      root.querySelectorAll('[data-rc]').forEach((k) => { k.onchange = async () => {
        k.disabled = true;
        const r = await store.stayRecSet(stay.id, k.dataset.rc, k.checked).catch(() => null);
        if (r && r.ok) { ctx.refresh(tRaw(k.checked ? 'rec.g.added' : 'rec.g.removed')); return; }
        ctx.refresh(tRaw(r && r.reason === 'limit' ? 'rec.g.err.limit' : r && r.reason === 'ended' ? 'rec.g.ended' : 'err.generic', { max: r && r.max }), 'bad');
      }; });
      root.querySelectorAll('[data-rn]').forEach((n) => { n.onchange = async () => {
        const r = await store.stayRecSet(stay.id, n.dataset.rn, true, n.value).catch(() => null);
        notify(tRaw(r && r.ok ? 'common.saved' : 'err.generic'));
      }; });
    },
  };
}

// v140 (lot F) : « Meus lugares » — le guide coche ses établissements préférés (avec un petit mot) ; ils passent en tête sur la
// page de ses clients, et sa page publique (lien + QR) les montre avant le voyage. Rien de payé ni d'enregistré par ce lien.
async function placesView(me, city) {
  const [partners, favs, lateList, xpItems] = await Promise.all([store.publicPartners(me.cityId), store.myFavorites(), store.guideLatePartners(), store.guidePartnerItems(me.cityId).catch(() => [])]);   // v213 : cartes des sorties
  const cur = (n) => cents(n, city.currency, getLang());
  const isLate = new Set(lateList.map((x) => x.id));
  if (favs === null) return { html: `${iosBack('#/', 'g.tab.inicio')}<div class="notice warn">${t('pick.unavailable')}</div>` };
  const fav = {}; favs.forEach((f) => { fav[f.partner_id] = f.note || ''; });
  const list = [...partners].sort((a, b) => ((b.id in fav) - (a.id in fav)) || a.name.localeCompare(b.name));
  const tok = me.status === 'validated' ? await store.myCatalogToken().catch(() => null) : null;
  const link = tok ? appLink('client', `l/${tok}`) : '';
  const stats = await store.guideRecoStats(monthKeyOf(new Date().toISOString(), city.timezone)).catch(() => null);   // v216 : ses chiffres du mois
  return {
    html: `${iosBack('#/', 'g.tab.inicio')}
      <div class="ios-head"><h1 class="ios-title">${t('pick.title')}</h1><p class="hint">${t('pick.intro')}</p></div>
      <div class="card"><p class="hint" style="margin:0">${t('rec.g.places.hint')}</p>${stats ? `<p style="margin:8px 0 0">${t('rec.g.stats', { opened: stats.opened || 0, stays: stats.stays || 0, visits: stats.visits_rec || 0 })}</p>` : ''}</div>
      ${link ? `<div class="card"><h2>${t('pick.share.title')}${tip('pick.share.hint')}</h2>
        <div class="qr" style="max-width:220px;margin:8px auto">${qrSvg(link)}</div>
        <div class="row" style="gap:8px;flex-wrap:wrap"><button type="button" class="btn small" id="pk-copy">${t('pick.share.copy')}</button>
          <a class="btn secondary small" target="_blank" rel="noopener" href="https://wa.me/?text=${encodeURIComponent(tRaw('pick.share.text', { link }))}">WhatsApp</a>
          <a class="btn ghost small" target="_blank" rel="noopener" href="${esc(link)}">${t('pick.share.open')}</a>
          <button type="button" class="btn ghost small" id="pk-renew">${t('pick.share.renew')}</button></div></div>` : `<div class="notice">${t('pick.share.later')}</div>`}
      <div class="card"><h2>${t('pick.list.title', { n: favs.length })}</h2>
        ${placesMapHtml(list)}
        ${list.length ? `<ul class="list">${list.map((p) => `<li class="pick-row"><input type="checkbox" data-pk="${esc(p.id)}"${p.id in fav ? ' checked' : ''} aria-label="${esc(p.name)}">
          <div class="pick-body"><b>${esc(p.name)}</b>${isLate.has(p.id) ? ` <span class="badge warn">${t('g.late.badge')}</span>` : ''}<div class="hint">${t(`ptype.${p.type}`)}${p.area ? ` · ${esc(p.area)}` : ''}${p.offer ? ` · ${esc(p.offer)}` : ''}</div>
          ${addressLine(p)}<div style="margin:4px 0">${routeButton(p, city)}</div>
          ${guideItemsHtml(xpItems.filter((i) => i.partner_id === p.id), cur)}
          <input data-note="${esc(p.id)}" maxlength="140" placeholder="${esc(tRaw('pick.note.ph'))}" value="${esc(fav[p.id] || '')}"${p.id in fav ? '' : ' hidden'}></div></li>`).join('')}</ul>`
          : `<p class="hint">${t('pick.none')}</p>`}</div>`,
    mount(root, ctx) {
      mountRoutes(root);   // v245
      mountPlacesMap(root, list, city);   // v247 : tous les lieux de la ville qui ont un point
      const save = async (id, on, note) => { try { await store.setFavorite(id, on, note); } catch { notify(tRaw('err.generic')); } };
      root.querySelectorAll('[data-pk]').forEach((k) => { k.onchange = async () => {
        const n = root.querySelector(`[data-note="${k.dataset.pk}"]`); n.hidden = !k.checked;
        await save(k.dataset.pk, k.checked, n.value); notify(tRaw(k.checked ? 'pick.added' : 'pick.removed'));
        if (k.checked) n.focus();
      }; });
      root.querySelectorAll('[data-note]').forEach((n) => { n.onchange = () => save(n.dataset.note, true, n.value); });
      const cp = root.querySelector('#pk-copy');
      if (cp) cp.onclick = async () => { try { await navigator.clipboard.writeText(link); notify(tRaw('pick.share.copied')); } catch { window.prompt('', link); } };
      const rn = root.querySelector('#pk-renew');
      if (rn) rn.onclick = async () => { if (!window.confirm(tRaw('pick.share.renew.confirm'))) return; try { await store.myCatalogToken(true); ctx.refresh(); } catch { notify(tRaw('err.generic')); } };
    },
  };
}
