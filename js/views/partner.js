// App Partenaire : son QR Partenaire enregistre le passage, puis il déclare et paie la commission.
// Sans passage en attente, le même QR ouvre son espace (historique, offre, QR à imprimer).
// Pas de compte : tout passe par le code secret du QR Partenaire, vérifié par la base.
import { startHereLink } from './comecar.js';   // v225
import { t, tRaw, getLang } from '../i18n.js';
import { undoToast, todayIn, esc, money, cents, parseCents, fmtMoment, fmtDay, qrSvg, appLink, readFileAsDataUrl, notify, pixPayload, pixKeyOf, photoToJpeg, confirmTwice, fmtTaxId, locale, phoneField, phoneValue, validTaxId, onlyDigits, weekdayShort } from '../util.js';
import * as store from '../store.js';
import { readReceiptImage } from '../receipt.js';
import { inssBadge, inssTimeline, inssLinesTable, inssCsv, downloadText, openDataUrl } from './admin-inss.js';
import { broadcastGate, broadcastBanners, mountBroadcastBanners } from './broadcast.js';
import { statusBadge, notFound, termsGateView, forgotLink, mountForgot, resetView, lastMonths, shortMonth, monthKeyOf, delta, barChart, appTabs, infoTip, tip } from './shared.js';
import { readPendingStay, clearPendingStay } from './scan.js';
import { helpButton, problemLink, mountHelp, topicLabel, alertStatus } from './help.js';
import { installCard, mountInstallCard, installEnv } from './install.js';
import { startCard, mountStartCard, partnerSteps } from './start.js';
import { blackoutCard, mountBlackoutCard, blackoutToday } from './blackouts.js';
import { plansView, canUse, lockHtml } from './plans.js';
import { planBlock, planPayView } from './plan-pay.js';
import { partnerStatementView, dossierView } from './statements.js';
import { pagePdf, pdfButton } from '../pdf.js';   // v241 : vrais PDF (l'impression ne marche pas dans l'app iPhone)
import { companyEntryCard, companyView, groupInviteView } from './company.js';
import { signupRefBanner, partnerAccountantView } from './accountants.js';
import { rulesCard, mountRulesCard, boostCard, mountBoostCard, loyalCard, mountLoyalCard } from './boosts.js';
import { rulesWizardView } from './rules-wizard.js';
import { simulatorView, currentRulesHtml } from './simulator.js';
import { importView } from './import.js';
import { partnerCampaignsView } from './campaigns.js';
import { partnerRecoView } from './recommend.js';   // v207
import { changeDateField, saveOrSchedule, pendingChangesCard, mountPendingChanges } from './rule-changes.js';   // v211
import { itemsCard, mountItemsCard, xpFormHtml, mountXpForm } from './experience.js';   // v213 : mode Expérience
import { questionnaireView, gradeView } from './questionnaire.js';   // v214
import { ic, bento } from '../icons.js';   // v146 : refonte Bento
import { openFile, saveFile, saveText } from '../fileview.js';   // v208

const MAX_RECEIPT = 1.5 * 1024 * 1024;
export const TERMS_VERSION = 'P-3 · 11/12/2026';   // v229 (P-2 · 16/11/2026 avant, v1 · 30/10/2026 encore avant)
const ME_KEY = 'kombrio-partner';
// v68 : libellé de la commission — « 10 % » ou « R$ 10,00 / cliente » (forfait figé sur le passage, sinon celui du partenaire).
const rateText = (partner, visit, c) => {
  const pp = visit ? (visit.perPersonCents ?? null) : (partner.commissionModel === 'per_person' ? partner.perPersonCents : null);
  const base = pp != null ? tRaw('rate.per_person', { amount: c(pp) }) : `${Math.round(((visit && visit.rate) ?? partner.commissionRate) * 100)} %`;
  const cc = visit ? visit.childCents : (partner.askChildren ? partner.childCents : null);
  const every = visit ? visit.bonusEvery : partner.bonusEvery;
  const withKids = cc != null && pp != null ? base + tRaw('rate.child', { amount: c(cc) }) : base;
  return every > 0 ? withKids + tRaw('rate.bonus', { amount: c((visit ? visit.bonusCents : partner.bonusCents) || 0), n: every }) : withKids;
};
// v70 : offre valable aujourd'hui ? ligne « prix Kombrio » (prix normal → prix Kombrio).
const offerOn = (partner, city) => store.offerActive(partner, todayIn(city.timezone));
const priceLine = (partner, c) => (partner.offerPromoCents ? tRaw('offer.price', { promo: c(partner.offerPromoCents), price: c(partner.offerPriceCents) }) : '');
// v69 : repas offerts au guide présent sur ce passage.
const mealsOf = (visit) => (visit.guidePresent ? (visit.meals || store.mealsFor(visit.mealEvery, visit.peopleServed)) : 0);

// L'app ouverte sans lien (icône sur l'écran d'accueil) : on rouvre l'espace du partenaire de ce téléphone.
// Lien unique https://app.kombrio.com.br/partner/ : le gérant se connecte (ou fait son premier accès) ;
// un téléphone de caisse déjà relié rouvre directement la caisse.
export async function partnerHome(params, ctx) {
  if (store.inRecovery() && await store.hasSession()) return resetView();
  let mine = null;
  try { mine = await store.myPartnerToken(); } catch { /* rien */ }
  if (mine) return { html: '', mount: () => ctx.replace(`p/${mine}`) };
  // v89 : inscrit lui-même, en attente de la validation de Kombrio.
  let pending = null;
  try { pending = await store.myPartnerPending(); } catch { /* rien */ }
  if (pending) return {
    html: `<h1>${t('pm.title')}</h1>
      <div class="card"><h2>${esc(pending.name)}</h2><div class="notice warn">${t('ps.pending')}</div>
      <button type="button" class="btn ghost block" id="ps-out" style="margin-top:12px">${t('ps.logout')}</button></div>`,
    mount(root, c) { root.querySelector('#ps-out').onclick = async () => { await store.signOut(); c.refresh(); }; },
  };
  let me = null;
  try { me = localStorage.getItem(ME_KEY); } catch { /* rien */ }
  if (me) return { html: '', mount: () => ctx.replace(`p/${me}`) };
  return {
    html: `
      <h1>${t('pm.title')}</h1>
      ${startHereLink()}
      <form class="card" id="login">
        <h2>${t('auth.login')}</h2>
        <div class="field"><label for="m-email">${t('auth.email')}</label><input id="m-email" name="email" type="email" required autocomplete="email"></div>
        <div class="field"><label for="m-pass">${t('auth.password')}</label><input id="m-pass" name="password" type="password" required autocomplete="current-password"></div>
        <button class="btn block">${t('auth.login')}</button>
        ${forgotLink()}
      </form>
      <div class="card">
        <h2>${t('ps.home.title')}</h2>
        <p class="hint">${t('ps.home.hint')}</p>
        <a class="btn secondary block" href="#/parceria">${t('ps.home.button')}</a>
      </div>
      ${(() => { const e = installEnv(); return !e.standalone && (e.os === 'ios' || e.os === 'android') ? `<a class="card ia-homelink" href="#/instalar"><img src="../icon.svg" alt=""><span>${t('ia.home.link')}</span><b>›</b></a>` : ''; })()}
      <div class="card">
        <h2>${t('team.home.title')}</h2>
        <p class="hint">${t('team.home.hint')}</p>
        <a class="btn secondary block" href="#/equipe">${t('team.home.button')}</a>
      </div>
      <p class="hint">${t('partner.home')}</p>`,
    mount(root, c) {
      mountForgot(root.querySelector('#login'));
      root.querySelector('#login').onsubmit = async (e) => {
        e.preventDefault();
        const f = Object.fromEntries(new FormData(e.target));
        try { await store.signIn(f.email.trim(), f.password); c.refresh(); } catch { notify(tRaw('auth.err.login')); }
      };
    },
  };
}

// v238 : « Les clients doivent-ils réserver ? » — réponse proposée selon le type, que l'établissement corrige.
// v237 : le numéro de réservation est demandé dès l'inscription, sauf si l'on vient directement ; case « le même que le gérant » cochée.
const modeField = (id, value = '') => `<div class="field"><label for="${id}">${t('bk.mode')}</label><select id="${id}" name="${id}" required>
          <option value="">${t('bk.choose')}</option>${store.BOOKING_MODES.map((k) => `<option value="${k}"${k === value ? ' selected' : ''}>${t(`bk.m.${k}`)}</option>`).join('')}</select></div>`;
const bookingAsk = (x) => `<div id="${x}-bkwrap" hidden><div class="field"><label style="font-weight:400;display:flex;gap:10px;align-items:flex-start"><input type="checkbox" id="${x}-bksame" checked style="width:auto;margin-top:4px">
          <span><b>${t('bk.same.title')}</b><br><span class="hint">${t('bk.same')}</span></span></label></div>
        <div id="${x}-bkbox" hidden>${phoneField(`${x}-bk`, t('bk.label'), t('phone.other'), { optional: true })}<p class="hint" style="margin-top:-6px">${t('bk.other.hint')}</p></div></div>`;
const bookingMount = (root, x) => {
  const q = (k) => root.querySelector(`#${x}-${k}`); const c = q('bksame'); const b = q('bkbox'); const mode = q('bkmode'); const type = q('type');
  const sync = () => { q('bkwrap').hidden = !mode.value || mode.value === 'none'; };
  c.onchange = () => { b.hidden = c.checked; if (!c.checked) b.querySelector('input').focus(); };
  let own = false;   // réponse choisie par la personne : le type ne la change plus
  mode.onchange = () => { own = !!mode.value; sync(); };
  if (type) type.onchange = () => { if (!own) { mode.value = store.BOOKING_FOR[type.value] || ''; sync(); } };
  sync();
};
// { mode, phone }, ou null si le numéro séparé n'est pas valable.
const bookingRead = (form, x, managerPhone) => {
  const mode = form.querySelector(`#${x}-bkmode`).value; if (mode === 'none') return { mode, phone: '' };
  const phone = form.querySelector(`#${x}-bksame`).checked ? managerPhone : phoneValue(form, `${x}-bk`);
  return phone ? { mode, phone } : null;
};

// Premier accès : code d'activation, responsable, e-mail, mot de passe, conditions générales.
export async function activateView([code = ''], ctx) {
  // v111 : plus de code à taper. Sans code dans le lien → inscription du partenaire (#/parceria) ;
  // avec le lien envoyé par l'admin (#/ativar/RIO-KP-…), le code est déjà là et reste caché.
  if (!code) return { html: '', mount: () => ctx.replace('parceria') };
  return {
    html: `
      <a class="ios-back no-print" href="#/"><span aria-hidden="true">‹</span> ${t('pm.title')}</a>
      <form class="card" id="activate">
        <h1>${t('pm.first')}</h1>
        <p class="hint">${t('pm.activate.hint')}</p>
        <input type="hidden" id="a-code" name="code" value="${esc(code)}">
        <div class="grid2">
          <div class="field"><label for="a-name">${t('pm.name')}</label><input id="a-name" name="name" required autocomplete="name"></div>
          ${phoneField('a-phone', t('guide.signup.phone'), t('phone.other'))}
        </div>
        ${modeField('a-bkmode')}
        ${bookingAsk('a')}
        <div class="field"><label for="a-email">${t('auth.email')}</label><input id="a-email" name="email" type="email" required autocomplete="email"></div>
        <div class="grid2">
          <div class="field"><label for="a-pass">${t('auth.password.new')}</label><input id="a-pass" name="password" type="password" required minlength="8" autocomplete="new-password"></div>
        </div>
        <label style="font-weight:400;display:flex;gap:10px;align-items:flex-start;margin:4px 0 14px">
          <input type="checkbox" name="terms" required style="width:auto;margin-top:4px">
          <span>${t('pm.terms.accept')} <a href="#/termos" target="_blank" rel="noopener">${t('pm.terms.link')}</a> (${esc(TERMS_VERSION)}).</span>
        </label>
        <button class="btn block">${t('pm.activate.submit')}</button>
      </form>`,
    mount(root) {
      bookingMount(root, 'a');
      root.querySelector('#activate').onsubmit = async (e) => {
        e.preventDefault();
        const f = Object.fromEntries(new FormData(e.target));
        const phone = phoneValue(e.target, 'a-phone');
        if (!phone) { notify(tRaw('phone.err')); return; }
        const bk = bookingRead(e.target, 'a', phone);
        if (!bk) { notify(tRaw('bk.err')); return; }
        const button = e.target.querySelector('button');
        button.disabled = true;
        try {
          const ready = await store.signUpPartner({
            email: f.email.trim(), password: f.password, code: f.code, name: f.name.trim(), phone, bookingPhone: bk.phone, bookingMode: bk.mode, terms: TERMS_VERSION,
          });
          ctx.go('', tRaw(ready ? 'pm.activate.done' : 'pm.activate.confirm'));
        } catch (err) {
          button.disabled = false;
          notify(tRaw(err.message === 'exists' ? 'auth.err.exists' : 'pm.activate.err'));
        }
      };
    },
  };
}

// v89 : « Devenir partenaire » — l'établissement s'inscrit lui-même (établissement + accès du gérant).
// Il arrive « en attente » : Kombrio le valide dans l'admin avant qu'il n'apparaisse aux clients.
export async function signupView(params, ctx) {
  const cities = await store.listCities().catch(() => []);
  const refb = await signupRefBanner(params && params[0]);   // v144 : inscription par le lien d'un comptable
  return {
    html: `
      <a class="ios-back no-print" href="#/"><span aria-hidden="true">‹</span> ${t('pm.title')}</a>
      <form class="card" id="psignup">
        <h1>${t('np.form.title')}</h1>
        <p class="hint">${t('ps.hint')}</p>
        <h2>${t('ps.place')}</h2>
        <div class="field"><label for="s-pname">${t('np.name')}</label><input id="s-pname" name="partnerName" required maxlength="120"></div>
        <div class="grid2">
          <div class="field"><label for="s-type">${t('np.type')}</label><select id="s-type" name="partnerType" required>
            <option value="">${t('bk.choose')}</option>${store.PARTNER_TYPES.map((k) => `<option value="${k}">${t(`ptype.${k}`)}</option>`).join('')}</select></div>
          <div class="field"><label for="s-city">${t('ps.city')}</label><select id="s-city" name="city" required>
            ${cities.map((c) => `<option value="${esc(c.id)}">${esc(c.name)}</option>`).join('')}</select></div>
        </div>
        <div class="grid2">
          <div class="field"><label for="s-area">${t('ps.area')}</label><input id="s-area" name="area" required maxlength="120"></div>
          <div class="field"><label for="s-tax">${t('ps.taxid')}</label><input id="s-tax" name="taxId" inputmode="numeric" maxlength="20"></div>
        </div>
        ${modeField('s-bkmode')}
        <div class="field"><label for="s-addr">${t('ps.address')}</label><input id="s-addr" name="address" maxlength="200" autocomplete="street-address"></div>
        <h2>${t('ps.manager')}</h2>
        <div class="grid2">
          <div class="field"><label for="s-name">${t('pm.name')}</label><input id="s-name" name="name" required autocomplete="name" maxlength="120"></div>
          ${phoneField('s-phone', t('guide.signup.phone'), t('phone.other'))}
        </div>
        ${bookingAsk('s')}
        <div class="field"><label for="s-email">${t('auth.email')}</label><input id="s-email" name="email" type="email" required autocomplete="email"></div>
        <div class="grid2">
          <div class="field"><label for="s-pass">${t('auth.password.new')}</label><input id="s-pass" name="password" type="password" required minlength="8" autocomplete="new-password"></div>
        </div>
        ${refb.html}
        <label style="font-weight:400;display:flex;gap:10px;align-items:flex-start;margin:4px 0 14px">
          <input type="checkbox" name="terms" required style="width:auto;margin-top:4px">
          <span>${t('pm.terms.accept')} <a href="#/termos" target="_blank" rel="noopener">${t('pm.terms.link')}</a> (${esc(TERMS_VERSION)}).</span>
        </label>
        <button class="btn block">${t('ps.submit')}</button>
      </form>`,
    mount(root) {
      bookingMount(root, 's');
      root.querySelector('#psignup').onsubmit = async (e) => {
        e.preventDefault();
        const f = Object.fromEntries(new FormData(e.target));
        const tax = onlyDigits(f.taxId);
        if (tax && !validTaxId(tax)) { notify(tRaw('ps.err.taxid')); return; }
        const phone = phoneValue(e.target, 's-phone');
        if (!phone) { notify(tRaw('phone.err')); return; }
        const bk = bookingRead(e.target, 's', phone);
        if (!bk) { notify(tRaw('bk.err')); return; }
        const button = e.target.querySelector('button');
        button.disabled = true;
        try {
          const ready = await store.signUpPartnerSelf({
            email: f.email.trim(), password: f.password, partnerName: f.partnerName.trim(), partnerType: f.partnerType, city: f.city,
            area: f.area.trim(), address: f.address.trim(), taxId: tax, name: f.name.trim(), phone, bookingPhone: bk.phone, bookingMode: bk.mode, terms: TERMS_VERSION, lang: getLang(),
            accountantRef: refb.ref, accountantShare: f.accountantShare === 'on',
          });
          ctx.go('', tRaw(ready ? 'ps.done' : 'ps.confirm'));
        } catch (err) {
          button.disabled = false;
          notify(tRaw(err.message === 'exists' ? 'auth.err.exists' : 'ps.err'));
        }
      };
    },
  };
}

// v118 : un jour sans commission, le motif s'affiche en haut des écrans de scan et d'accueil (gérant, caisse, équipe),
// pour que la personne qui scanne informe le client.
let todayBo = '';
export async function partnerView(params, ctx) {
  todayBo = '';
  const view = await partnerViewCore(params, ctx);
  const action = params[1] || '';
  if (!todayBo || !view || !view.html || !['', 'venda', 'conta', 'passage', 'deja', 'lancar', 'corrigir'].includes(action)) return view;
  if (view.html.includes('<!--bc-->')) return { ...view, html: view.html.replace('<!--bc-->', `${todayBo}<!--bc-->`) };
  // v133 : le retour « ‹ » reste tout en haut ; le bandeau du jour vient juste en dessous.
  const back = view.html.match(/^\s*<a class="ios-back[^>]*>[\s\S]*?<\/a>/);
  return { ...view, html: back ? back[0] + todayBo + view.html.slice(back[0].length) : todayBo + view.html };
}
async function partnerViewCore([token, action, visitId], ctx) {
  let space = token && await store.partnerSpace(token);
  if (!space && isStaffKey(token)) return staffNoAccess(token);   // v164 : accès en pause ou retiré
  if (!space) {
    try { if (localStorage.getItem(ME_KEY) === token) localStorage.removeItem(ME_KEY); } catch { /* rien */ }
    return notFound('err.partner');
  }
  try { localStorage.setItem(ME_KEY, token); } catch { /* rien */ }
  space.key = token;
  if (space.role === 'staff') {   // v164 : « Mes lieux » + « Vous êtes bien au … ? » une fois par jour
    space.places = await syncPlaces(token);
    if (!hereToday(token, space.city.timezone)) return hereGate(space, [token, action, visitId]);
  }
  space.loggedIn = space.role === 'manager' && await store.hasSession();
  space.alerts = space.role === 'manager' ? await store.partnerAlerts(token) : [];
  space.closings = space.role === 'manager' ? await store.partnerClosings(token) : [];
  space.nfse = space.role === 'manager' ? await store.partnerNfseList(token) : [];   // v97 : Document B
  if (space.role === 'manager' && action === 'equipe') space.team = await store.staffList(token).catch(() => []);
  if (space.role === 'manager' && action === 'comissao') space.ruleChanges = await store.ruleChangesList(token).catch(() => []);   // v211
  space.blackouts = await store.partnerBlackouts(token).catch(() => null);   // v118 : jours sans commission
  space.boosts = space.role === 'manager' ? await store.partnerBoosts(token).catch(() => null) : null;   // v123 : horaires turbo
  space.items = await store.partnerItems(token).catch(() => []);   // v213 : carte des sorties (mode Expérience)
  // v216 (script 138) : SES chiffres de recommandation du mois (jamais ceux des autres, aucun classement).
  space.recoStats = space.role === 'manager' && !action ? await store.partnerRecoStats(token, monthKeyOf(new Date().toISOString(), space.city.timezone)).catch(() => null) : null;
  todayBo = blackoutToday(space.blackouts, todayIn(space.city.timezone),
    new Intl.DateTimeFormat('en-GB', { timeZone: space.city.timezone, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(new Date()));
  // v95 : loja d'un groupe (ex. Pierim) : tableau du groupe, changement de loja, Pix unique.
  space.group = space.role === 'manager' && space.partner.groupId ? await store.groupSpace(token).catch(() => null) : null;

  // v74 : une nouvelle version des conditions doit être acceptée par le gérant avant de continuer.
  if (space.role === 'manager' && space.partner.status === 'active' && space.partner.termsVersion !== TERMS_VERSION) {
    return termsGateView({ kind: 'partner', version: TERMS_VERSION, title: 'Termos de uso · Parceiro Kombrio',
      accept: () => store.acceptPartnerTerms(token, TERMS_VERSION) });
  }
  // v167 : fin des 30 jours — le gérant choisit son offre avant d'entrer (l'équipe continue à scanner).
  const mp = space.mode2Terms && space.mode2Terms.plan;
  if (space.role === 'manager' && mp && mp.must) return plansView(space, ctx, true);
  space.invoices = space.role === 'manager' && mp && mp.open ? await store.partnerInvoices(token) : [];   // v169
  // v117 : avisos de Kombrio — aviso légal à confirmer avant tout (gérant, équipe, caisse), bandeaux sur l'accueil.
  const bcs = await store.partnerBroadcasts(token);
  const gate = broadcastGate(bcs, (id) => store.partnerBroadcastMark(token, id, true));
  if (gate) return gate;
  const withBc = (view) => {
    const html = broadcastBanners(bcs);
    if (!html) return view;
    return { ...view, html: view.html.includes('<!--bc-->') ? view.html.replace('<!--bc-->', html) : html + view.html, mount(root, ctx) { mountBroadcastBanners(root, (id) => store.partnerBroadcastMark(token, id, false)); if (view.mount) view.mount(root, ctx); } };
  };

  if (!action) {
    const pending = readPendingStay();
    if (pending) {
      clearPendingStay();
      const res = await store.recordVisit(pending, token);
      if (res.ok) {
        // On change d'adresse pour qu'un rechargement n'enregistre pas un second passage.
        return { html: '', mount: () => ctx.replace(`p/${token}/${res.duplicate ? 'deja' : 'passage'}/${res.visitId}`) };
      }
      // v217 (D3) : déjà passé plus tôt aujourd'hui → « nouveau passage ? » (Oui = nouveau ; Non = le passage de tout à l'heure).
      if (res.reason === 'same_day' && res.visitId) {
        return {
          html: `<div class="card"><h2>${t('visit.same.title')}</h2>
            <p>${t('visit.same.text', { time: esc(res.time) })}</p>
            <p class="hint">${t('visit.same.hint', { time: esc(res.time) })}</p>
            <div class="row" style="gap:8px;flex-wrap:wrap"><button class="btn" id="vs-yes">${t('visit.same.yes')}</button>
            <button class="btn secondary" id="vs-no">${t('visit.same.no')}</button></div></div>`,
          mount(root) {
            const yes = root.querySelector('#vs-yes');
            yes.onclick = async () => {
              yes.disabled = true;
              const r2 = await store.recordVisit(pending, token, true).catch(() => null);
              if (r2 && r2.ok) ctx.replace(`p/${token}/${r2.duplicate ? 'deja' : 'passage'}/${r2.visitId}`);
              else { yes.disabled = false; notify(r2 && r2.reason ? tRaw(`visit.err.${r2.reason}`) : tRaw('err.generic')); }
            };
            root.querySelector('#vs-no').onclick = () => ctx.replace(`p/${token}/deja/${res.visitId}`);
          },
        };
      }
      const view = spaceView(space);
      return { ...view, html: `<div class="notice bad">${t(`visit.err.${res.reason}`)}</div>${view.html}` };
    }
    return withBc(spaceView(space));
  }

  // La caisse n'a accès qu'aux passages qu'elle vient d'enregistrer.
  if (action === 'venda' || action === 'conta') return billView(space, visitId || '');
  if (space.role !== 'manager' && !['passage', 'deja', 'lancar', 'corrigir'].includes(action)) return spaceView(space);
  if (['visitas', 'pagamentos', 'equipe', 'config'].includes(action)) { space.sub = action === 'config' ? visitId || '' : ''; return spaceView(space, action); }
  if (action === 'declarar') return declareManyView(space);
  if (action === 'pagar') return payView(space);
  if (action === 'importar') return canUse(space, 'import') ? importView(space, ctx) : lockPage(space, t('aj.import'), 'config', 'pd.tab.config');   // v168
  if (action === 'contador') return partnerAccountantView(space, ctx);   // v144 (lot J)
  if (action === 'recomendar') return partnerRecoView(space);   // v207 : recommandation
  if (action === 'questionario') return questionnaireView(space, ctx);   // v214 : questionnaire de la commission
  if (action === 'grade') return gradeView(space);   // v214 : la grille en PDF
  if (action === 'campanhas') return partnerCampaignsView(space, ctx);   // v142 (lot H)   // v134 : relatório do mês (dossier Pierim)
  if (action === 'grupo' && space.group) return canUse(space, 'consolidation') || space.group.group.payMode === 'single' ? groupView(space) : lockPage(space, t('aj.grupo'), 'config', 'pd.tab.config', 'business');
  if (action === 'plano') return visitId ? planPayView(space, visitId, ctx) : plansView(space, ctx);   // v167, v169
  if (action === 'empresa') return companyView(space, visitId || '', ctx);   // v120 : Minha empresa
  if (action === 'regras') return rulesWizardView(space, ctx);   // v124 : assistente da comissão
  if (action === 'simulador' || action === 'comissao') { space.sub = action === 'comissao' ? visitId || '' : 'sim'; return spaceView(space, 'comissao'); }   // v126 : espaço Comissão
  if (action === 'extrato') return partnerStatementView(space, visitId);   // v171
  if (action === 'dossie') return dossierView(token, visitId, `p/${token}/dossie`, `#/p/${encodeURIComponent(token)}/config/relatorios`);
  if (action === 'relatorio') return reportPage(space, visitId);
  if (action === 'mes') return monthPage(space, visitId, space.closings);
  if (action === 'demonstrativo') return docPage(space, visitId, space.closings, `#/p/${encodeURIComponent(token)}/pagamentos`);
  if (action === 'inss') return inssPage(space.partner, space.city, token, true, `#/p/${encodeURIComponent(token)}/pagamentos`);
  const visit = space.visits.find((v) => v.id === visitId);
  if (!visit) return notFound();
  return scannedView(space, visit, action);
}

// Après le scan (caisse ou gérant) : passage enregistré, offre à accorder, puis saisie de l'addition (v59).
// La caisse peut saisir tout de suite (scan à l'addition) ou plus tard (« Lançar depois », avec le n° de table).
export function scannedView({ partner, city, key, role, visits, items }, visit, action) {
  const lang = getLang();
  const c = (n) => cents(n, city.currency, lang);
  const fresh = action === 'passage';
  const rate = visit.rate ?? partner.commissionRate;
  // v66 : le personnel ne voit jamais la commission ; il corrige son montant 15 min ; photo obligatoire dès 300 R$.
  const staff = role === 'staff';
  const notMgr = role !== 'manager';   // v230 : caisse, serveur ou ancien QR caisse partagé = même règle de commission
  const fixing = staff && action === 'corrigir' && visit.canFix;
  const photoMin = 0;
  const photoNeeded = staff && partner.staffPhotoRequired;
  // v67 : groupe enregistré par son QR client seul → question obligatoire « O guia está com o grupo ? ».
  const ask = visit.status === 'visited' && visit.mode === 1 && !visit.guidePresent && !visit.direct;
  const back = `#/p/${encodeURIComponent(key)}`;
  let offer = '';
  const on = offerOn(partner, city);
  if (on && partner.offerPromoCents) offer += `<div class="notice ok"><b>${esc(priceLine(partner, c))}</b></div>`;
  if (on && partner.offer && fresh) {
    offer += visit.offerGiven
      ? `<div class="notice ok"><b>${t('partner.offer.give')}</b><div class="offer">${esc(partner.offer)}</div></div>`
      : `<div class="notice warn">${t('partner.offer.already')}</div>`;
  }
  const head = action === 'lancar' || action === 'corrigir' ? '' : `<div class="notice ${fresh ? 'ok' : 'warn'}"><b>${t(fresh ? 'partner.visit.saved' : 'partner.visit.duplicate')}</b></div>`;
  const info = `<div class="spread"><h2>${esc(visit.client)}</h2><span class="hint">${esc(store.visitRef(visit))}</span></div>
        <p class="hint">${t('partner.visit.guide', { guide: visit.guideName })} · ${sinceLabel(visit.at, lang, city.timezone)}${visit.guidePresent ? ` · <span class="badge ok">${t('rs.present')}</span>` : ''}</p>`;
  if (visit.status !== 'visited' && !fixing) {
    return {
      html: `${iosBack(back, role === 'manager' ? 'ios.back.home' : staff ? 'staff.tab.today' : 'counter.back')}${head}${offer}<div class="card">${info}
        <p>${t('scan.people', { n: visit.peopleServed })}${visit.tableLabel ? ` · ${t('rs.table.short', { n: visit.tableLabel })}` : ''}</p>
        ${visit.invoiceCents != null ? `<p>${staff ? t('staff.bill.done', { bill: c(visit.invoiceCents) }) : t('rs.bill.done', { bill: c(visit.invoiceCents), com: c(visit.declaredCents || 0) })}</p>` : ''}
        ${staff && visit.canFix ? `<a class="btn secondary small" href="${back}/corrigir/${esc(visit.id)}">${t('staff.fix')}</a>` : ''}
        ${mealsOf(visit) ? `<p><b>${t('meal.due', { n: mealsOf(visit) })}</b></p>` : ''}
        ${visit.guideMeal ? `<p class="hint">${t('rs.meal.done')}</p>` : ''}
        ${role === 'manager' ? `<p style="margin:10px 0 0">${problemLink(visit.id)}</p>` : ''}</div>
        `,
      mount(root) { if (role === 'manager') mountHelp(root, { kind: 'partner', send: (topic, msg, vId, urgent) => store.partnerCreateAlert(key, topic, msg, vId, urgent), label: () => `${visit.client || ''} · ${store.visitRef(visit)}` }); },
    };
  }
  // Autres groupes en attente (16 dernières heures) : même addition partagée.
  const others = fixing ? [] : (visits || []).filter((v) => v.id !== visit.id && v.status === 'visited' && Date.now() - new Date(v.at) < 16 * 36e5);
  const photoField = `<label class="btn ghost small rs-photo-btn" for="rs-ph">${t('rs.photo.btn')}</label>
          <input id="rs-ph" name="photo" type="file" accept="image/*" capture="environment" hidden>
          <span class="hint" id="rs-ph-name">${staff ? (visit.hasPhoto ? t('rs.photo.ok') : t(photoNeeded ? 'staff.photo.hint' : 'staff.photo.opt')) : t('rs.photo.hint')}</span>`;
  const askHtml = ask ? `<div class="notice warn" id="rs-ask"><div id="rs-ask-card" class="bill-card"></div><b>${t('bill.ask')}</b>
          <div class="row" style="gap:8px;margin-top:8px"><button type="button" class="btn ghost small" data-ask="yes">${t('bill.ask.yes')}</button>
            <button type="button" class="btn small" data-ask="no">${t('bill.ask.no')}</button></div>
          <div id="rs-gp" hidden style="margin-top:10px"><label for="rs-g">${t('bill.guide')}</label>
            <div class="row" style="gap:6px;flex-wrap:nowrap"><button type="button" class="btn secondary" id="rs-gscan" aria-label="${esc(tRaw('scan.big'))}">${ic('camera')}</button>
              <input id="rs-g" autocomplete="off" placeholder="${esc(tRaw('bill.guide.code.ph'))}" autocapitalize="characters"></div>
            <p class="hint" style="margin:4px 0 0">${t('bill.ask.yes.hint')}</p></div></div>` : '';
  // Question « O guia está com o grupo ? » (v67), utilisée par la saisie d'addition et par l'embarquement (v213).
  const mountAsk = (root) => {
      let answer = 'no';
    if (ask) {
      store.visitGuideCard(key, visit.id).then((g) => { const el = root.querySelector('#rs-ask-card'); if (el && g) el.innerHTML = guideCardHtml(g); }).catch(() => {});
      root.querySelectorAll('[data-ask]').forEach((b) => { b.onclick = () => {
        answer = b.dataset.ask;
        root.querySelectorAll('[data-ask]').forEach((x) => x.classList.toggle('ghost', x !== b));
        root.querySelector('#rs-gp').hidden = answer !== 'yes';
        if (answer === 'yes') root.querySelector('#rs-g').focus();
      }; });
      root.querySelector('#rs-gscan').onclick = async () => { const txt = await scanQr(); const ref = refOf(txt); if (ref) root.querySelector('#rs-g').value = ref; else if (txt) notify(tRaw('bill.err.qr')); };
    }
    // Avant d'enregistrer : la question est répondue ; « Sim » → le guide est identifié (mode 2).
    const guideStep = async () => {
      if (answer == null) { notify(tRaw('bill.ask.err')); root.querySelector('#rs-ask').scrollIntoView({ block: 'center' }); return false; }
      if (answer !== 'yes') return true;
      const ref = root.querySelector('#rs-g').value.trim();
      if (!ref) { notify(tRaw('bill.ask.guide')); root.querySelector('#rs-g').focus(); return false; }
      const idr = await store.identifyRef(key, ref).catch(() => null);   // v136 : photo du guide avant de le déclarer présent
      if (idr && idr.ok && idr.guide && await confirmGuidePhoto(idr.guide) === 'no') { await photoRefused(key, ref); return false; }
      const r = await store.setVisitGuide(key, visit.id, ref).catch(() => null);
      if (!r || !r.ok) { notify(saveError(r, c, 0)); return false; }
      answer = 'done';
      return true;
    };
    return guideStep;
  };
  // v213 : mode Expérience — l'établissement a une carte des sorties : on choisit la sortie au lieu de taper l'addition.
  if ((items || []).length && !fixing) {
    const backX = `#/p/${encodeURIComponent(key)}`;
    return {
      html: `${iosBack(backX, role === 'manager' ? 'ios.back.home' : staff ? 'staff.tab.today' : 'counter.back')}${head}${offer}
      <form class="card ios-card" id="xpf">${info}${askHtml}${xpFormHtml(items, visit, c, staff)}
        <button class="btn block" id="xp-save">${t('xp.confirm')}</button>
        <div class="ios-links">${role === 'manager' ? problemLink(visit.id) : ''}</div></form>`,
      mount(root, ctx) {
        if (role === 'manager') mountHelp(root, { kind: 'partner', send: (topic, msg, vId, urgent) => store.partnerCreateAlert(key, topic, msg, vId, urgent), label: () => `${visit.client || ''} · ${store.visitRef(visit)}`, onSent: () => ctx.refresh() });
        const guideStep = mountAsk(root);
        const read = mountXpForm(root, items, c, staff);
        const f = root.querySelector('#xpf');
        f.onsubmit = async (e) => {
          e.preventDefault();
          const x = read(); if (!x) return;
          const btn = root.querySelector('#xp-save'); btn.disabled = true;
          try {
            if (!(await guideStep())) { btn.disabled = false; return; }
            const r = await store.declareExperience(key, visit.id, x);
            if (!r || !r.ok) { btn.disabled = false; notify(saveError(r, c, 0)); return; }
            ctx.go(`p/${key}`, staff || x.paidBy === 'guide' ? tRaw(x.paidBy === 'guide' ? 'xp.saved.guide' : 'xp.saved.staff') : tRaw('rs.saved', { com: c(r.declared_cents) }));
          } catch { btn.disabled = false; notify(tRaw('err.generic')); }
        };
      },
    };
  }
  const amount0 = fixing && visit.invoiceCents != null ? (visit.invoiceCents / 100).toFixed(2).replace('.', ',') : '';
  return {
    html: `${iosBack(back, role === 'manager' ? 'ios.back.home' : staff ? 'staff.tab.today' : 'counter.back')}${head}${offer}
      <form class="card ios-card" id="rs">
        ${info}
        ${mealsOf(visit) ? `<div class="notice ok"><b>${t('meal.due', { n: mealsOf(visit) })}</b></div>` : ''}
        ${askHtml}
        <div class="field"><label for="rs-b1">${t('rs.bill')}</label>
          <div id="rs-bills"><input id="rs-b1" class="rs-bill rs-big ios-amount" inputmode="numeric" data-money placeholder="${esc(cents(0, city.currency, getLang()))}" aria-label="${esc(tRaw('rs.bill'))}" value="${amount0}"></div>
          <button type="button" class="btn ghost small" id="rs-add">${t('rs.bill.add')}</button></div>
        ${partner.excludedLabel ? `<div class="field"><label for="rs-ex">${t('rs.excluded', { label: esc(partner.excludedLabel) })}</label>
          <input id="rs-ex" name="ex" inputmode="numeric" data-money placeholder="${esc(cents(0, city.currency, getLang()))}" value="${fixing && visit.excludedCents ? (visit.excludedCents / 100).toFixed(2).replace('.', ',') : ''}">
          <p class="hint" style="margin:4px 0 0">${t('rs.excluded.hint')}</p></div>` : ''}
        ${staff ? `<div class="field">${photoField}</div>` : ''}
        <div class="field" id="rs-note-f" hidden><label for="rs-note">${t('rs.note')}</label><input id="rs-note" name="note" maxlength="200"></div>
        <div class="grid2 rs-keep2">
          <div class="field"><label for="rs-n">${t('rs.people')}</label>
            ${stepper('rs-n', 'n', visit.peopleServed)}</div>
          ${visit.childCents != null || (partner.askChildren && visit.perPersonCents != null) ? `<div class="field"><label for="rs-k">${t('rs.children')}</label><input id="rs-k" name="kids" type="number" min="0" max="500" step="1" inputmode="numeric" value="${visit.children || 0}"></div>` : ''}
          <div class="field"><label for="rs-t">${t('rs.table')}</label>
            <input id="rs-t" name="table" maxlength="20" value="${esc(visit.tableLabel)}" placeholder="${t('rs.table.ph')}"></div>
        </div>
        <details class="rs-more"><summary>${t('rs.more')}</summary>
          <div class="field" style="margin-top:10px"${notMgr && !partner.staffCanLower ? ' hidden' : ''}><label for="rs-c">${t('rs.com', { rate: rateText(partner, visit, c) })}</label>
          <input id="rs-c" name="com" inputmode="decimal" placeholder="—">
          <p class="hint" style="margin:4px 0 0" id="rs-c-hint">${t(notMgr ? 'rs.com.hint.staff' : 'rs.com.hint')}</p></div>
          <label style="font-weight:400;display:flex;gap:10px;align-items:center;margin:10px 0">
            <input type="checkbox" name="meal" style="width:auto"${mealsOf(visit) ? ' checked' : ''}> ${t('rs.meal')}</label>
          ${visit.mealEvery > 0 ? `<p class="hint" style="margin:-4px 0 8px">${t('meal.rule', { n: visit.mealEvery })}</p>` : ''}
          ${staff ? '' : photoField}
          ${others.length ? `<div class="field" style="margin-top:12px"><b>${t('rs.split')}</b>
            <p class="hint" style="margin:2px 0 6px">${t('rs.split.hint')}</p>
            ${others.map((v) => `<label style="font-weight:400;display:flex;gap:8px"><input type="checkbox" name="with" value="${esc(v.id)}" style="width:auto">
              ${esc(v.client || '?')} · ${t('scan.people', { n: v.peopleServed })}${v.tableLabel ? ` · ${t('rs.table.short', { n: v.tableLabel })}` : ''}</label>`).join('')}
          </div>` : ''}
          <p class="hint" style="margin:12px 0 0">${t('bill.rule')}</p>
        </details>
        <button class="btn block" id="rs-save">${t('rs.save')}</button>
        <div class="ios-links">
          <button type="button" class="btn link" id="rs-later"${fixing ? ' hidden' : ''}>${t('rs.later')}</button>
          <button type="button" class="btn link danger" id="rs-zero">${t('rs.zero')}</button>
          ${role === 'manager' ? problemLink(visit.id) : ''}
        </div>
      </form>
      `,
    mount(root, ctx) {
      const f = root.querySelector('#rs');
      mountSteppers(root);
      if (role === 'manager') mountHelp(root, { kind: 'partner', send: (topic, msg, vId, urgent) => store.partnerCreateAlert(key, topic, msg, vId, urgent), label: () => `${visit.client || ''} · ${store.visitRef(visit)}` });
      const b1 = root.querySelector('#rs-b1'); if (b1 && !visit.tableLabel) b1.focus();
      f.photo.onchange = () => { root.querySelector('#rs-ph-name').textContent = f.photo.files[0] ? tRaw('rs.photo.ok') : staff ? tRaw(photoNeeded ? 'staff.photo.hint' : 'staff.photo.opt') : tRaw('rs.photo.hint'); };
      // v67 : réponse à « O guia está com o grupo ? » (obligatoire avant d'enregistrer).
      // v149 : « Não » est la réponse par défaut (« Sim » demande de toute façon le crachá du guide).
      const guideStep = mountAsk(root);   // v213 : partagé avec l'embarquement
      const total = () => { const list = [...f.querySelectorAll('.rs-bill')].map((i) => i.value.trim()).filter(Boolean).map(parseCents);
        return list.some((x) => x == null) ? null : list.length ? list.reduce((a, b) => a + b, 0) : null; };
      const withIds = () => [...f.querySelectorAll('[name=with]:checked')].map((b) => b.value);
      const peopleOf = (id) => (id === visit.id ? Number(f.n.value) || visit.peopleServed : (visits.find((v) => v.id === id) || {}).peopleServed || 1);
      // Part de cette visite si l'addition est partagée (au prorata des personnes ; le reste des centavos va à cette visite).
      const shares = (sum) => {
        const ids = [visit.id, ...withIds()];
        const ppl = ids.reduce((a, id) => a + peopleOf(id), 0);
        const out = ids.map((id) => ({ id, cents: Math.floor((sum * peopleOf(id)) / ppl) }));
        out[0].cents += sum - out.reduce((a, x) => a + x.cents, 0);
        return out;
      };
      let comTouched = false;
      // v123 : part non commissionnable (ex. bebidas), partagée comme l'addition. undefined = montant illisible.
      const exTotal = () => (f.ex && f.ex.value.trim() ? (parseCents(f.ex.value) ?? undefined) : null);
      const exShares = (sum) => { const ex = exTotal(); return ex == null || ex === undefined ? null : shares(Math.min(ex, sum)); };
      const upd = () => {
        const sum = total();
        const mine = sum == null ? null : shares(sum)[0].cents;
        const exMine = sum == null || !exShares(sum) ? null : exShares(sum)[0].cents;
        const calc = mine == null ? null : store.commissionFor(partner, visit, mine, Number(f.n.value) || visit.peopleServed, f.kids ? Number(f.kids.value) || 0 : 0, exMine);
        if (!comTouched) f.com.value = calc == null ? '' : (calc / 100).toFixed(2).replace('.', ',');
        const hint = root.querySelector('#rs-c-hint');
        hint.textContent = calc == null ? tRaw('rs.com.hint') : tRaw('rs.com.calc', { bill: c(mine), com: c(calc) });
        const typed = parseCents(f.com.value);
        root.querySelector('#rs-note-f').hidden = !(calc != null && typed != null && typed !== calc);
      };
      f.addEventListener('input', (e) => { if (e.target === f.com) comTouched = f.com.value.trim() !== ''; upd(); });
      f.addEventListener('change', upd);
      root.querySelector('#rs-add').onclick = () => {
        const i = document.createElement('input'); i.className = 'rs-bill rs-big'; i.inputMode = 'numeric'; i.setAttribute('data-money', ''); i.placeholder = cents(0, city.currency, getLang()); i.style.marginTop = '6px';
        root.querySelector('#rs-bills').appendChild(i); i.focus();
      };
      const people = async () => {
        const n = Number(f.n.value);
        if (!Number.isInteger(n) || n < 1 || n > 500) { notify(tRaw('partner.people.err')); return false; }
        if (n !== visit.peopleServed) await store.setPeopleServed(key, visit.id, n).catch(() => false);
        if (f.kids) {
          const k = Number(f.kids.value) || 0;
          if (!Number.isInteger(k) || k < 0 || k > n) { notify(tRaw('rs.children.err')); return false; }
          if (k !== (visit.children || 0)) await store.setVisitChildren(key, visit.id, k).catch(() => null);
        }
        return true;
      };
      const busy = (on) => f.querySelectorAll('button').forEach((b) => { b.disabled = on; });
      f.onsubmit = async (e) => {
        e.preventDefault();
        const sum = total();
        if (sum == null) { notify(tRaw('rs.err.bill')); return; }
        const parts = shares(sum);
        if (exTotal() === undefined || (exTotal() != null && exTotal() > sum)) { notify(tRaw('rs.excluded.err')); f.ex.focus(); return; }
        const exParts = exShares(sum);
        const calc = store.commissionFor(partner, visit, parts[0].cents, Number(f.n.value) || visit.peopleServed, f.kids ? Number(f.kids.value) || 0 : 0, exParts ? exParts[0].cents : null);
        let com = f.com.value.trim() === '' ? calc : parseCents(f.com.value);
        if (com == null || com < 0 || (notMgr && com > calc)) { notify(tRaw('rs.err.com', { max: c(calc) })); return; }   // v228 : le gérant peut monter
        if ((!notMgr || partner.staffCanLower) && com !== calc && f.note.value.trim().length < 3) { root.querySelector('#rs-note-f').hidden = false; notify(tRaw('rs.err.note')); f.note.focus(); return; }   // v172
        const file = f.photo.files && f.photo.files[0];
        if (photoNeeded && !file && !visit.hasPhoto && parts[0].cents > 0) {
          notify(tRaw('staff.photo.required')); f.photo.click(); return; }
        busy(true);
        try {
          if (!(await guideStep())) { busy(false); return; }
          if (!(await people())) { busy(false); return; }
          let photo = null;
          if (file) photo = await photoToJpeg(file, 1000, 0.7).catch(() => null);
          const r = await store.declareVisit(key, visit.id, { invoiceCents: parts[0].cents, commissionCents: (notMgr && !partner.staffCanLower) || com === calc ? null : com,
            guideMeal: f.meal.checked, table: f.table.value, photo, note: f.note.value, excludedCents: exParts ? exParts[0].cents : (partner.excludedLabel ? 0 : null) });
          if (!r || !r.ok) { busy(false); notify(saveError(r, c, photoMin)); return; }
          for (const [i, x] of parts.entries()) if (i > 0) await store.declareVisit(key, x.id, { invoiceCents: x.cents, table: f.table.value, note: tRaw('rs.split.note'), photo: staff ? photo : null, excludedCents: exParts ? exParts[i].cents : null }).catch(() => null);
          ctx.go(`p/${key}`, staff ? tRaw('staff.saved', { bill: c(r.invoice_cents) }) : tRaw('rs.saved', { com: c(r.declared_cents) }));
        } catch { busy(false); notify(tRaw('err.generic')); }
      };
      root.querySelector('#rs-later').onclick = async () => {
        busy(true);
        try {
          if (!(await guideStep())) { busy(false); return; }
          if (!(await people())) { busy(false); return; }
          if (f.table.value.trim() !== visit.tableLabel) await store.setVisitTable(key, visit.id, f.table.value);
          ctx.go(`p/${key}`, tRaw('rs.later.saved'));
        } catch { busy(false); notify(tRaw('err.generic')); }
      };
      // v149 : plus de fenêtre de confirmation ; « Desfazer » pendant 5 s, puis c'est enregistré.
      root.querySelector('#rs-zero').onclick = () => {
        busy(true);
        undoToast(tRaw('rs.zero.saved'), tRaw('common.undo'), async () => {
          try { await store.visitNoConsumption(key, visit.id); ctx.go(`p/${key}`, tRaw('rs.zero.saved')); }
          catch { busy(false); notify(tRaw('err.generic')); }
        }, () => busy(false));
      };
    },
  };
}

// v63 : « Venda sem QR do cliente » — comme la planilha : le guide et le montant de la vente, pour CETTE boutique.
function saleButton(key, withTabs = false) {
  // design v2 : avec la barre du bas (gérant), le bouton central « Escanear » remplace cette carte sur téléphone.
  return `<div class="card vd-card${withTabs ? ' hide-phone' : ''}"><div class="spread" style="align-items:center"><span><b>${t('bill.button')}</b><br><span class="hint">${t('bill.button.hint')}</span></span>
    <a class="btn" href="#/p/${encodeURIComponent(key)}/conta">${t('bill.new')}</a></div></div>`;
}
// v66 : message d'erreur d'une saisie (addition ou vente directe).
function saveError(r, c, photoMin) {
  const reason = r && r.reason;
  if (reason === 'photo_required') return tRaw('staff.photo.required');
  if (reason === 'elsewhere') return tRaw('bill.err.elsewhere', { place: r.place || '?', n: r.minutes || '' });   // v135
  if (reason === 'no_photo') return tRaw('bill.err.no_photo');   // v136
  if (['quota', 'fix_late'].includes(reason)) return tRaw(`staff.err.${reason}`);
  if (['gg_expired', 'guide', 'guide_status', 'client', 'other_guide', 'mismatch', 'empty', 'expired', 'notyet', 'people'].includes(reason)) return tRaw(`bill.err.${reason}`);
  return tRaw(['amount', 'commission', 'note', 'already', 'counter_late', 'photo'].includes(reason) ? `rs.err.${reason}` : 'err.generic');
}
// v67 : scanner de QR dans l'app (caméra arrière) : BarcodeDetector si le téléphone le permet, sinon jsQR.
const JSQR = new URL('../vendor/jsqr-1.4.0.js', import.meta.url).href;   // v251 : copie dans le dépôt
// v94 : le QR client créé par le guide est « C- » + 24 lettres et chiffres (randomToken), pas seulement de l'hexadécimal :
// avant, le scanner de la fiche le refusait (« Ce QR n'est pas un QR Kombrio »). Les ventes directes restent « C- » + 32 hexa.
export const refOf = (text) => {
  const m = String(text || '').match(/(?:^|[^A-Za-z0-9])(GG-[a-f0-9]{64}|B-[a-f0-9]{32}|C-[A-Za-z0-9]{16,64})(?![A-Za-z0-9])/);
  return m ? m[1] : null;
};
const loadScript = (src) => new Promise((resolve, reject) => {
  if (window.jsQR) { resolve(); return; }
  const el = document.createElement('script'); el.src = src; el.onload = resolve; el.onerror = reject; document.head.appendChild(el);
});
// v127 : opts.manual = bouton « Digitar o código » sous la caméra (résultat '__manual__'), et « Cancelar » rend '__cancel__'
// (au lieu de null, réservé à « caméra indisponible »).
export function scanQr(opts = {}) {
  const box = document.createElement('div'); box.className = 'qr-scan';
  box.innerHTML = `<div class="qr-scan-cam"><video playsinline muted></video><span class="qr-scan-aim" aria-hidden="true"></span></div><p>${esc(tRaw(opts.hint || 'bill.scan.hint'))}</p>${opts.manual ? `<button type="button" class="btn qr-scan-manual" data-manual>${esc(tRaw('scan.manual'))}</button>` : ''}<button type="button" class="btn secondary" data-cancel>${esc(tRaw('bill.scan.cancel'))}</button>`;
  document.body.appendChild(box);
  const video = box.querySelector('video'); let stream = null; let done = false;
  // v133 : quitter la page (geste retour, onglet) éteint aussi la caméra et retire l'écran de scan.
  let onNav = null;
  const stop = () => { done = true; if (stream) stream.getTracks().forEach((x) => x.stop()); box.remove(); if (onNav) window.removeEventListener('hashchange', onNav); };
  return new Promise((resolve) => {
    onNav = () => { if (!done) { stop(); resolve(''); } };   // '' : rien à faire (la personne est déjà ailleurs)
    window.addEventListener('hashchange', onNav);
    box.querySelector('[data-cancel]').onclick = () => { stop(); resolve(opts.manual ? '__cancel__' : null); };
    const man = box.querySelector('[data-manual]'); if (man) man.onclick = () => { stop(); resolve('__manual__'); };
    (async () => {
      try {
        stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' }, audio: false });
        if (done) { stream.getTracks().forEach((x) => x.stop()); return; }
        video.srcObject = stream; await video.play();
        let detector = null;
        if ('BarcodeDetector' in window) { try { detector = new window.BarcodeDetector({ formats: ['qr_code'] }); } catch { detector = null; } }
        if (!detector) await loadScript(JSQR);
        const canvas = document.createElement('canvas'); const g = canvas.getContext('2d', { willReadFrequently: true });
        const tick = async () => {
          if (done) return;
          try {
            let text = null;
            if (video.readyState >= 2) {
              if (detector) { const codes = await detector.detect(video); text = codes[0] && codes[0].rawValue; }
              else {
                canvas.width = video.videoWidth; canvas.height = video.videoHeight; g.drawImage(video, 0, 0);
                const img = g.getImageData(0, 0, canvas.width, canvas.height); const res = window.jsQR(img.data, img.width, img.height); text = res && res.data;
              }
            }
            if (text) { stop(); resolve(text); return; }
          } catch { /* image suivante */ }
          setTimeout(tick, 200);
        };
        tick();
      } catch { stop(); notify(tRaw('bill.scan.err')); resolve(null); }
    })();
  });
}

// v136 : « A pessoa é o guia da foto ? » — grande photo du guide, plein écran. Rend 'yes', 'no' ou 'nophoto'.
export function confirmGuidePhoto(g) {
  return new Promise((resolve) => {
    const shown = (g && (g.badge_name || g.name)) || '?';
    const has = g && g.photo && String(g.photo).startsWith('data:image/');
    // v149 : sans photo validée, plus d'écran à valider : la carte du guide le signale (guideCardHtml).
    if (!has) { resolve('nophoto'); return; }
    const box = document.createElement('div'); box.className = 'qr-scan ph-ask';
    box.innerHTML = has
      ? `<img src="${esc(g.photo)}" alt="" style="width:min(70vw,320px);height:min(70vw,320px);object-fit:cover;border-radius:24px;border:4px solid #fff">
        <p style="font-size:22px;margin:14px 0 2px"><b>${esc(shown)}</b></p><p style="margin:0 0 18px;opacity:.8">${esc((g && g.code) || '')}</p>
        <p style="font-size:20px;margin:0 0 16px;text-align:center"><b>${esc(tRaw('ph.ask'))}</b></p>
        <button type="button" class="btn block" data-a="yes" style="max-width:360px">${esc(tRaw('ph.ask.yes'))}</button>
        <button type="button" class="btn secondary block" data-a="no" style="max-width:360px;margin-top:10px">${esc(tRaw('ph.ask.no'))}</button>`
      : `<p style="font-size:20px;text-align:center;max-width:360px"><b>${esc(shown)}</b><br>${esc(tRaw('ph.ask.nophoto'))}</p>
        <button type="button" class="btn block" data-a="nophoto" style="max-width:360px">${esc(tRaw('ph.ask.ok'))}</button>`;
    document.body.appendChild(box);
    box.querySelectorAll('[data-a]').forEach((b) => { b.onclick = () => { box.remove(); resolve(b.dataset.a); }; });
  });
}
// La caisse a répondu « Não » : rien n'est enregistré, Kombrio est alertée.
async function photoRefused(key, ref) {
  await store.guidePhotoMismatch(key, ref).catch(() => null);
  notify(tRaw('ph.no.done'));
}

// Petite carte : photo, nom et code du guide (pour voir tout de suite s'il est là).
function guideCardHtml(g) {
  if (!g) return '';
  const shown = g.badge_name || g.name || '?';
  const ini = String(shown).split(/\s+/).filter(Boolean).map((w) => w[0]).slice(0, 2).join('').toUpperCase();
  const ph = g.photo && String(g.photo).startsWith('data:image/') ? `<img src="${esc(g.photo)}" alt="">` : `<span class="bill-ini">${esc(ini)}</span>`;
  const noPh = 'photo' in g && !(g.photo && String(g.photo).startsWith('data:image/'));
  return `<div class="bill-guide">${ph}<span><b>${esc(shown)}</b><br><span class="hint">${t('bill.guide.of', { code: g.code || '—' })}</span>${noPh ? `<br><span class="badge warn">${t('ph.card.nophoto')}</span>` : ''}</span></div>`;
}

// v67 : la fiche du serveur. Deux cas : « Guia presente » (mode 2) ou « Só clientes » (mode 1). Scan ou code, puis le montant.
// v127 (refonte iOS) : retour « ‹ » en haut à gauche, et compteur − / + pour le nombre de personnes.
const iosBack = (href, key) => `<a class="ios-back no-print" href="${href}"><span aria-hidden="true">‹</span> ${t(key)}</a>`;
const stepper = (id, name, value) => `<div class="stepper"><button type="button" data-step="-1" aria-label="−">−</button><input id="${id}" name="${name}" type="number" min="1" max="500" step="1" inputmode="numeric" value="${value}"><button type="button" data-step="1" aria-label="+">+</button></div>`;
function mountSteppers(root) {
  root.querySelectorAll('.stepper [data-step]').forEach((b) => { b.onclick = () => {
    const i = b.parentNode.querySelector('input');
    i.value = String(Math.min(500, Math.max(1, (Number(i.value) || 1) + Number(b.dataset.step))));
    i.dispatchEvent(new Event('input', { bubbles: true })); i.dispatchEvent(new Event('change', { bubbles: true }));
  }; });
}
// v127 (refonte iOS, lot 1) : « Escanear » ouvre la caméra tout de suite (téléphone) ; le QR décide du cas
// (crachá ou « Guia + grupo » → guide présent ; QR client → clients, avec la question « O guia está com o grupo ? »).
// Sans QR : « Digitar o código » (code ou nom du guide, ou les 6 lettres du client). Puis le montant en grand, un seul bouton plein.
export function billView({ partner, city, key, role }, preset = '') {
  const lang = getLang();
  const c = (n) => cents(n, city.currency, lang);
  const staff = role === 'staff';
  const notMgr = role !== 'manager';   // v230 : caisse, serveur ou ancien QR caisse partagé = même règle de commission
  const photoNeeded = staff && partner.staffPhotoRequired;
  const back = `#/p/${encodeURIComponent(key)}`;
  const photoField = `<div class="field"><label class="btn ghost small rs-photo-btn" for="b-ph">${t('bill.photo')}</label>
            <input id="b-ph" name="photo" type="file" accept="image/*" capture="environment" hidden>
            <span class="hint" id="b-ph-name">${t(photoNeeded ? 'staff.photo.hint' : 'staff.photo.opt')}</span></div>`;
  return {
    html: `${iosBack(back, role === 'manager' ? 'ios.back.home' : staff ? 'staff.tab.today' : 'counter.back')}
      <div class="ios-head"><h1 class="ios-title">${t('bill.title')}</h1><p class="hint">${esc(partner.name)}</p></div>
      <form id="bill" autocomplete="off">
        <div id="b-scanbox">
          <button type="button" class="ios-scan" data-scan="any"><span class="ios-scan-ico"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 8V5.5A1.5 1.5 0 0 1 5.5 4H8M16 4h2.5A1.5 1.5 0 0 1 20 5.5V8M20 16v2.5a1.5 1.5 0 0 1-1.5 1.5H16M8 20H5.5A1.5 1.5 0 0 1 4 18.5V16"/><path d="M4 12h16"/></svg></span>
            <span><b>${t('scan.big')}</b><small>${t('scan.big.hint')}</small></span></button>
          <h2 class="ios-sec">${t('scan.manual.title')}</h2>
        </div>
        <div class="card ios-card">
          <div id="b-guide">
            <div class="field"><label for="b-g">${t('bill.guide')}</label>
              <input id="b-g" placeholder="${esc(tRaw('bill.guide.ph'))}">
              <div id="b-g-list" class="vd-list"></div></div>
            <div id="b-g-card"></div>
          </div>
          <div id="b-client">
            <div class="field"><label for="b-c">${t('bill.client')} <span class="hint" id="b-c-opt">${t('bill.optional')}</span></label>
              <input id="b-c" maxlength="6" autocapitalize="characters" placeholder="${esc(tRaw('bill.client.ph'))}" style="text-transform:uppercase"></div>
            <div id="b-c-card"></div>
            <div id="b-ask" class="notice warn" hidden><b>${t('bill.ask')}</b>
              <div class="row" style="margin-top:8px"><button type="button" class="btn ghost small" data-ask="yes">${t('bill.ask.yes')}</button>
                <button type="button" class="btn ghost small" data-ask="no" style="margin-left:8px">${t('bill.ask.no')}</button></div></div>
          </div>
        </div>
        <div id="b-rest" class="card ios-card" hidden>
          <div class="field"><label for="b-v">${t('bill.amount')}</label>
            <input id="b-v" name="amount" class="rs-big ios-amount" inputmode="numeric" data-money placeholder="${esc(cents(0, city.currency, getLang()))}">
            ${staff ? '' : `<p class="hint ios-live" id="b-live"></p>`}</div>
          <div class="grid2 rs-keep2">
            <div class="field"><label for="b-n">${t('rs.people')}</label>${stepper('b-n', 'n', 1)}</div>
            <div class="field"><label for="b-t">${t('rs.table')}</label><input id="b-t" name="table" maxlength="20" placeholder="${t('rs.table.ph')}"></div>
            ${partner.askChildren ? `<div class="field"><label for="b-k">${t('rs.children')}</label><input id="b-k" name="kids" type="number" min="0" max="500" step="1" inputmode="numeric" value="0"></div>` : ''}
          </div>
          ${photoNeeded ? photoField : ''}
          ${staff && photoNeeded ? '' : `<details class="rs-more"><summary>${t(staff ? 'bill.photo' : 'bill.com.more')}</summary>
            ${photoNeeded ? '' : photoField}
            ${notMgr && !partner.staffCanLower ? '' : `<div class="field" style="margin-top:8px"><label for="b-com">${t('bill.com', { rate: rateText(partner, null, c) })}</label>
              <input id="b-com" name="com" inputmode="decimal" placeholder="—"><p class="hint" style="margin:4px 0 0">${t(notMgr ? 'bill.com.hint.staff' : 'bill.com.hint')}</p></div>
            <div class="field"><label for="b-note">${t('rs.note')}</label><input id="b-note" name="note" maxlength="200"></div>`}</details>`}
          <button class="btn block" id="b-save">${t('bill.save')}</button>
          <button type="button" class="btn link block" id="b-arrive" hidden>${t('bill.arrive')}</button>
        </div>
      </form>`,
    mount(root, ctx) {
      const f = root.querySelector('#bill');
      const $ = (sel) => root.querySelector(sel);
      mountSteppers(root);
      // État de la fiche : le cas, le guide (QR « Guia + grupo », crachá ou code), le client (QR ou code), la réponse à la question.
      const st = { mode: null, guide: null, client: null, group: null, answer: null };
      const show = () => {
        const guideCase = st.mode === 'guide';
        const known = !!(st.guide || st.client);
        $('#b-scanbox').hidden = known;
        $('#b-guide').hidden = st.mode === 'clients';
        $('#b-client').hidden = guideCase && !!st.group;
        $('#b-c-opt').hidden = !guideCase;
        $('#b-ask').hidden = !(st.mode === 'clients' && st.client);   // v149 : « Não » coché d'avance, « Sim » reste possible
        $('#b-ask').querySelectorAll('[data-ask]').forEach((x) => x.classList.toggle('ghost', x.dataset.ask !== (st.answer || 'no')));
        const ready = guideCase ? !!st.guide : (!!st.client && st.answer === 'no');
        $('#b-rest').hidden = !ready;
        $('#b-arrive').hidden = !(ready && (st.client || st.group));
      };
      const setMode = (m) => { st.mode = m; if (m === 'guide' && st.answer !== 'yes') st.answer = null; show(); };
      const card = (el, html) => { $(el).innerHTML = html; };
      const live = () => {
        const el = $('#b-live'); if (!el) return;
        const sum = parseCents(f.amount.value);
        el.textContent = sum == null || sum <= 0 ? '' : tRaw('bill.com.live', { com: c(store.commissionFor(partner, null, sum, Number(f.n.value) || 1, f.kids ? Number(f.kids.value) || 0 : 0)) });
      };
      f.amount.addEventListener('input', live); f.addEventListener('change', live);
      const setGuide = async (ref, label) => {
        const r = await store.identifyRef(key, ref).catch(() => null);
        if (!r || !r.ok || r.kind === 'client') { notify(saveError(r && r.ok ? { reason: 'guide' } : r, c, 0)); return; }
        if (await confirmGuidePhoto(r.guide) === 'no') { await photoRefused(key, ref); return; }   // v136
        st.guide = ref; st.group = r.kind === 'guide_group' ? r.client : null;
        if (st.mode !== 'guide') setMode('guide');
        $('#b-g').value = label || (r.guide.badge_name || r.guide.name);
        card('#b-g-card', `${guideCardHtml(r.guide)}${st.group ? `<p class="bill-client">✓ ${t('bill.group', { client: st.group.client, n: st.group.people })}</p>` : ''}`);
        if (st.group) { f.n.value = st.group.people; st.client = null; card('#b-c-card', ''); }
        show(); if (!$('#b-rest').hidden) f.amount.focus();
      };
      const setClient = async (ref) => {
        const r = await store.identifyRef(key, ref).catch(() => null);
        if (!r || !r.ok || r.kind !== 'client') { notify(tRaw('bill.err.client')); return; }
        if (!r.client.valid) { notify(tRaw('bill.err.expired')); return; }
        if (st.mode === 'guide' && st.group) { notify(tRaw('bill.err.mismatch')); return; }
        st.client = ref; if (!st.mode) st.mode = 'clients';
        if (st.mode === 'clients' && !st.answer) st.answer = 'no';
        $('#b-c').value = r.client.code || '';
        f.n.value = r.client.people;
        card('#b-c-card', `<p class="bill-client">✓ ${t('bill.group', { client: r.client.client, n: r.client.people })}</p>${st.mode === 'clients' ? guideCardHtml(r.guide) : ''}`);
        show();
      };
      // Scanner : le type du QR décide (crachá ou « Guia + grupo » → guide ; QR client → client).
      const scan = async (auto) => {
        const txt = await scanQr({ manual: true });
        if (txt === '__cancel__') { if (auto) location.hash = back; return; }
        if (txt === '__manual__') { $('#b-g').focus(); return; }
        if (!txt) return;
        const ref = refOf(txt);
        if (!ref) { notify(tRaw('bill.err.qr')); return; }
        if (ref.startsWith('C-')) await setClient(ref); else await setGuide(ref);
      };
      root.querySelectorAll('[data-scan]').forEach((b) => { b.onclick = () => scan(false); });
      // Code ou nom du guide tapé : suggestions (guides validés de la ville).
      let timer = null; const q = $('#b-g'); const list = $('#b-g-list');
      q.addEventListener('input', () => {
        st.guide = null; st.group = null; card('#b-g-card', ''); show(); clearTimeout(timer);
        const v = q.value.trim(); if (v.length < 2) { list.innerHTML = ''; return; }
        timer = setTimeout(async () => {
          const found = await store.findGuides(key, v).catch(() => []);
          list.innerHTML = found.length ? found.map((g) => `<button type="button" class="vd-opt" data-code="${esc(g.code)}" data-label="${esc(`${g.badge_name || g.name} · ${g.code}`)}"><b>${esc(g.badge_name || g.name)}</b> <span class="hint">${esc(g.name)} · ${esc(g.code)}</span></button>`).join('')
            : `<p class="hint" style="margin:6px 0">${t('vd.guide.none')}</p>`;
          list.querySelectorAll('[data-code]').forEach((b) => { b.onclick = () => { list.innerHTML = ''; setGuide(b.dataset.code, b.dataset.label); }; });
        }, 250);
      });
      // Code client tapé (6 lettres).
      $('#b-c').addEventListener('input', (e) => {
        const v = e.target.value.toUpperCase().replace(/[^A-Z]/g, '');
        st.client = null; st.answer = st.mode === 'guide' ? st.answer : null; if (st.mode === 'clients') st.mode = null; card('#b-c-card', ''); show();
        if (v.length === 6) setClient(v);
      });
      root.querySelectorAll('[data-ask]').forEach((b) => { b.onclick = async () => {
        if (b.dataset.ask === 'yes') {
          st.answer = 'yes'; setMode('guide');
          // Le guide est là : on scanne son crachá tout de suite (ou on tape son code).
          const txt = await scanQr({ manual: true, hint: 'bill.ask.guide' });
          if (txt === '') return;   // page quittée pendant le scan
          const ref = refOf(txt || '');
          if (ref && !ref.startsWith('C-')) await setGuide(ref); else { notify(tRaw('bill.ask.yes.hint')); q.focus(); }
        } else { st.answer = 'no'; show(); f.amount.focus(); }
      }; });
      f.photo.onchange = () => { $('#b-ph-name').textContent = f.photo.files[0] ? tRaw('rs.photo.ok') : tRaw(photoNeeded ? 'staff.photo.hint' : 'staff.photo.opt'); };
      const send = async (withAmount) => {
        const sum = withAmount ? parseCents(f.amount.value) : null;
        if (withAmount && (sum == null || sum <= 0)) { notify(tRaw('vd.err.amount')); f.amount.focus(); return; }
        const file = f.photo.files && f.photo.files[0];
        if (withAmount && photoNeeded && !file) { notify(tRaw('staff.photo.required')); f.photo.click(); return; }
        let com = null;
        if (withAmount && f.com && f.com.value.trim()) {
          const calc = store.commissionFor(partner, null, sum, Number(f.n.value) || 1, f.kids ? Number(f.kids.value) || 0 : 0);
          com = parseCents(f.com.value);
          if (com == null || com < 0 || (notMgr && com > calc)) { notify(tRaw('rs.err.com', { max: c(calc) })); return; }   // v228 : le gérant peut monter
          if (com !== calc && f.note.value.trim().length < 3) { notify(tRaw('rs.err.note')); f.note.focus(); return; }   // v172
        }
        const n = Number(f.n.value) || 1;
        const kids = f.kids ? Number(f.kids.value) || 0 : 0;
        if (!Number.isInteger(kids) || kids < 0 || kids > n) { notify(tRaw('rs.children.err')); return; }
        f.querySelectorAll('button').forEach((x) => { x.disabled = true; });
        try {
          const photo = withAmount && file ? await photoToJpeg(file, 1000, 0.7).catch(() => null) : null;
          const data = { guide: st.mode === 'guide' ? st.guide : null, client: st.client, invoiceCents: sum, people: n,
            table: f.table.value || null, photo, note: f.note ? f.note.value || null : null, commissionCents: com };
          let r = await store.recordBill(key, data);
          // v172 : même guide, même montant, il y a quelques minutes.
          if (r && r.reason === 'maybe_duplicate') {
            if (!confirm(tRaw('bill.dup', { bill: c(sum), n: r.minutes || 0 }))) { f.querySelectorAll('button').forEach((x) => { x.disabled = false; }); return; }
            r = await store.recordBill(key, { ...data, force: true });
          }
          // v217 (D3) : ce client est déjà passé plus tôt aujourd'hui. OK = nouveau passage ; Annuler = le passage de tout à l'heure.
          if (r && r.reason === 'same_day' && r.visit_id) {
            if (!confirm(tRaw('visit.same.confirm', { time: r.time || '' }))) { ctx.go(`p/${key}/deja/${r.visit_id}`); return; }
            r = await store.recordBill(key, { ...data, force: true });
          }
          if (!r || !r.ok) { f.querySelectorAll('button').forEach((x) => { x.disabled = false; }); notify(saveError(r, c, 0)); return; }
          if (kids && r.visit_id) await store.setVisitChildren(key, r.visit_id, kids).catch(() => null);
          const groupGuide = r.mode !== 2 && st.mode === 'guide' && !!st.client;   // v159 : guide rattaché, présent dans un groupe d'agence ou de TC
          const msg = tRaw(r.mode === 2 || groupGuide ? 'bill.saved.2' : 'bill.saved.1', { guide: (groupGuide ? $('#b-g').value : r.guide) || '', bill: sum == null ? '' : c(sum) })
            + (r.meals ? ` · ${tRaw('meal.due', { n: r.meals })}` : '');
          if (!r.client) ctx.go(`p/${key}`, msg);
          else ctx.go(`p/${key}/${r.duplicate ? 'deja' : 'passage'}/${r.visit_id}`, msg);
        } catch { f.querySelectorAll('button').forEach((x) => { x.disabled = false; }); notify(tRaw('err.generic')); }
      };
      f.onsubmit = (e) => { e.preventDefault(); send(true); };
      $('#b-arrive').onclick = () => send(false);
      // Arrivée avec un QR déjà lu (crachá depuis la page du guide, QR « Guia + grupo » ouvert par l'appareil photo).
      const pre = refOf(preset);
      if (pre) { if (pre.startsWith('C-')) setClient(pre); else setGuide(pre); }
      show();
      // Téléphone : la caméra s'ouvre tout de suite (sur ordinateur : le gros bouton « Escanear o QR » et la saisie du code).
      let touch = false;
      try { touch = window.matchMedia('(pointer: coarse)').matches; } catch { touch = false; }
      if (!pre && touch) scan(true);
    },
  };
}

// v60 : « há 20 min », « há 2 h », sinon la date et l'heure.
function sinceLabel(iso, lang, tz) {
  const min = Math.round((Date.now() - new Date(iso)) / 6e4);
  if (min < 1) return tRaw('rs.ago.now');
  if (min < 60) return tRaw('rs.ago.min', { n: min });
  if (min < 12 * 60) return tRaw('rs.ago.h', { n: Math.floor(min / 60) });
  return fmtMoment(iso, lang, tz);
}

// v59 : « Pendentes agora » — les groupes scannés sans addition (16 dernières heures), pour la caisse et le gérant.
function pendingCard({ city, visits, key }) {
  const lang = getLang();
  const list = visits.filter((v) => v.status === 'visited' && Date.now() - new Date(v.at) < 16 * 36e5)
    .sort((a, b) => new Date(a.at) - new Date(b.at));
  if (!list.length) return '';
  return `<div class="card rs-pend"><div class="spread"><h2 style="margin:0">${t('rs.pending')}</h2><span class="badge warn">${list.length}</span></div>
    <ul class="list">${list.map((v) => `<li><div class="spread" style="align-items:center">
      <span>${v.tableLabel ? `<b class="rs-table">${t('rs.table.short', { n: v.tableLabel })}</b> · ` : ''}<b>${esc(v.client || '?')}</b>
        <br><span class="hint">${t('scan.people', { n: v.peopleServed })} · ${t('partner.visit.guide', { guide: v.guideName || '?' })} · ${sinceLabel(v.at, lang, city.timezone)}${v.guidePresent ? ` · ${t('rs.present')}` : ''}</span></span>
      <span class="row" style="gap:6px"><a class="btn small" href="#/p/${encodeURIComponent(key)}/lancar/${esc(v.id)}">${t('rs.launch')}</a>
        <button type="button" class="btn ghost small" data-zero="${esc(v.id)}">${t('rs.zero')}</button></span></div></li>`).join('')}</ul></div>`;
}
function mountPending(root, ctx, key) {
  root.querySelectorAll('[data-zero]').forEach((b) => { b.onclick = () => {
    const li = b.closest('li'); if (li) li.hidden = true;
    undoToast(tRaw('rs.zero.saved'), tRaw('common.undo'), async () => {
      try { await store.visitNoConsumption(key, b.dataset.zero); ctx.refresh(tRaw('rs.zero.saved')); } catch { if (li) li.hidden = false; notify(tRaw('err.generic')); }
    }, () => { if (li) li.hidden = false; });
  }; });
  // Mise à jour automatique toutes les 30 s (sauf pendant une saisie).
  clearInterval(window.kbPendTimer);
  const here = location.hash;
  window.kbPendTimer = setInterval(() => {
    if (location.hash !== here) { clearInterval(window.kbPendTimer); return; }
    const a = document.activeElement;
    if (!a || !a.matches('input, textarea, select')) ctx.refresh();
  }, 30000);
}

// Une ligne de transaction dans l'espace du gérant (jamais le partage interne).
function txLine(v, city, lang) {
  const c = (n) => cents(n, city.currency, lang);
  return `<li>
    <div class="spread"><b>${esc(v.client || '?')}</b>${statusBadge(v, 'partner')}</div>
    <div class="hint">${esc(store.visitRef(v))} · ${fmtMoment(v.at, lang, city.timezone)} · ${t('scan.people', { n: v.peopleServed })} · ${t('partner.visit.guide', { guide: v.guideName || '?' })}</div>
    ${v.declaredCents != null ? `<div>${t('partner.visit.declared', { amount: c(v.declaredCents) })}</div>` : ''}
    ${v.statusNote && ['disputed', 'cancelled'].includes(v.status) ? `<div class="hint">${esc(v.statusNote)}</div>` : ''}
  </li>`;
}

// Espace du gérant (v32) : tableau de bord à onglets, visites traitées en groupe (cases à cocher), liste « À faire ».
// v127 (refonte iOS, lot 2) : Hoje · Visitas · [Escanear] · Pagar · Ajustes. Equipe et Comissão s'ouvrent depuis Ajustes.
const PD_TABS = ['painel', 'visitas', 'pagamentos', 'config'];
const ageDays = (iso) => (iso ? Math.floor((Date.now() - new Date(iso)) / 864e5) : 0);
const doneKey = (pid, month) => `kb-todo-${pid}-${month}`;
const readDone = (k) => { try { return new Set(JSON.parse(localStorage.getItem(k) || '[]')); } catch { return new Set(); } };
const saveDone = (k, s) => { try { localStorage.setItem(k, JSON.stringify([...s])); } catch { /* rien */ } };

const longMonth = (ym, lang) => { const x = new Intl.DateTimeFormat(locale(lang), { month: 'long', year: 'numeric', timeZone: 'UTC' }).format(new Date(`${String(ym).slice(0, 7)}-15T12:00:00Z`)); return x.charAt(0).toUpperCase() + x.slice(1); };
export function spaceView(space, tab = 'painel') {
  const { partner, city, visits, payments, adjustments = [], alerts = [], closings = [], key, role, loggedIn } = space;
  if (role === 'staff') return staffView(space);
  if (role !== 'manager') return counterView({ partner, city, visits, key });
  const lang = getLang();
  const c = (n) => cents(n, city.currency, lang);
  const base = `#/p/${encodeURIComponent(key)}`;
  const month = monthOf(new Date().toISOString(), city.timezone);
  const rate = Math.round(partner.commissionRate * 100);
  const rateLbl = rateText(partner, null, c);
  space.simView = null;
  const toDeclare = visits.filter((v) => v.status === 'visited');
  const toPay = visits.filter((v) => v.status === 'declared');
  const extraDue = adjustments.filter((a) => a.partnerStatus === 'extra_due');
  const payCents = toPay.reduce((s, v) => s + (v.dueCents || 0), 0) + extraDue.reduce((s, a) => s + a.deltaCents, 0);
  // v165 : échéance 7 jours après la déclaration ; jours de retard comptés après l'échéance.
  const lt = space.mode2Terms && space.mode2Terms.late;
  const late = !toPay.length ? 0 : lt ? Math.max(lt.days, 0) : Math.max(0, ...toPay.map((v) => ageDays(v.declaredAt) - 7));
  const dueTxt = lt && lt.due && late < 1 ? t('pd.k.due', { date: fmtDay(lt.due, lang) }) : t('pd.k.due7');
  const lastPay = payments[0];
  const rejected = lastPay && lastPay.status === 'rejected' && toPay.length ? lastPay : null;
  const inMonth = visits.filter((v) => monthOf(v.at, city.timezone) === month && v.status !== 'cancelled' && store.isMainVisit(v));
  const paidMonth = payments.filter((y) => y.status === 'verified' && y.verifiedAt && monthOf(y.verifiedAt, city.timezone) === month).reduce((s, y) => s + y.cents, 0);
  const fresh = !visits.length && !payments.length;
  const dk = doneKey(partner.id, month);
  const done = readDone(dk);

  // Bandeaux : suspension, retards (J+7, J+15), paiement refusé, bienvenue.
  let banner = '';
  if (partner.status === 'paused') banner = `<div class="notice bad"><b>${t('pd.susp.title')}</b><br>${t('pd.susp.text', { amount: c(payCents) })}</div>`;
  else if (lt && lt.open && late >= lt.show) banner = `<div class="notice bad"><b>${t('pd.late15.title')}</b><br>${t('pd.late15.text', { amount: c(payCents), date: fmtDay(lt.suspendOn, lang) })}</div>`;
  else if (late >= 1) banner = `<div class="notice warn"><b>${t('pd.late7.title', { n: late })}</b><br>${t('pd.late7.text', { amount: c(payCents) })}${lt && lt.open ? ` ${t('pd.late7.show', { date: fmtDay(lt.showOn, lang) })}` : ''}</div>`;
  if (rejected) banner += `<div class="notice bad"><b>${t('pd.rejected.title', { num: rejected.num })}</b><br>${esc(rejected.note || '')} ${t('pd.rejected.text')}</div>`;
  // v254 : en validation, un seul message ; les messages d'accueil et le suivi des alertes restent sur la page d'accueil.
  const waiting = partner.status === 'pending';
  const homeTab = !tab || tab === 'painel';
  if (waiting) banner += `<div class="notice">${t('ps.pending')}</div>`;
  else if (fresh && homeTab) banner += `<div class="notice">${t('pd.welcome')}</div>`;
  // v91 : bienvenue pendant 14 jours après la validation par Kombrio (dans la langue de l'app).
  if (homeTab && !fresh && partner.validatedAt && ageDays(partner.validatedAt) < 14) banner += `<div class="notice ok"><b>${t('ps.welcome.title', { name: partner.name })}</b><br>${t('ps.welcome.text')}</div>`;
  // Alertes envoyées à Kombrio : en cours, ou résolues depuis moins de 7 jours avec une réponse.
  if (homeTab) alerts.filter((a) => a.status !== 'resolved' || (a.answer && ageDays(a.resolvedAt) < 7)).forEach((a) => {
    banner += `<div class="notice ${a.status === 'resolved' ? 'ok' : ''}"><b>${t('alert.line', { num: a.num, topic: topicLabel('partner', a.topic), status: alertStatus(a.status) })}</b><br>${a.answer ? t('alert.answer', { text: a.answer }) : t('alert.wait')}</div>`;
  });
  const alertOf = (vId) => alerts.find((a) => a.visitId === vId && a.status !== 'resolved');

  // Une ligne de visite : case à cocher si une action est possible, addition à saisir si elle n'est pas déclarée.
  const row = (v) => {
    const can = ['visited', 'declared'].includes(v.status) && partner.status !== 'paused';
    const inv = v.status === 'visited'
      ? `<input class="pd-inv" data-inv="${esc(v.id)}" inputmode="numeric" data-money placeholder="${t('pd.col.bill')}" aria-label="${esc(tRaw('pd.col.bill'))} ${esc(v.client || '')}">${partner.excludedLabel && !v.parentVisitId ? `<input class="pd-inv pd-ex" data-ex="${esc(v.id)}" inputmode="decimal" placeholder="${esc(partner.excludedLabel)}" aria-label="${esc(tRaw('rs.excluded', { label: partner.excludedLabel }))}">` : ''}`
      : `<span class="pd-num">${v.invoiceCents == null ? '—' : c(v.invoiceCents)}</span>`;
    return `<label class="pd-row${v.parentVisitId ? ' pd-child' : ''}" data-v="${v.status}">
      <span class="pd-c">${can ? `<input type="checkbox" data-sel="${esc(v.id)}" data-st="${v.status}" aria-label="${esc(v.client || '')}">` : ''}</span>
      <span class="pd-d">${fmtDay(v.at.slice(0, 10), lang)}</span>
      <span class="pd-who"><b>${esc(v.client || '?')}</b><small><span class="pd-dm">${fmtDay(v.at.slice(0, 10), lang)} · </span>${roleTag(v)}${esc(v.guideName || '?')} · ${v.parentVisitId ? '' : `${t('scan.people', { n: v.peopleServed })} · `}${esc(store.visitRef(v))}${v.tableLabel ? ` · ${t('rs.table.short', { n: v.tableLabel })}` : ''}${v.statusNote && ['disputed', 'cancelled'].includes(v.status) ? ` · ${esc(v.statusNote)}` : ''}</small>${rowTags(v)}${alertOf(v.id) ? `<span class="badge">${t('alert.short', { num: alertOf(v.id).num, status: alertStatus(alertOf(v.id).status) })}</span>` : `<span class="pd-x no-print">${problemLink(v.id)}</span>`}</span>
      <span class="pd-st">${statusBadge(v, 'partner')}</span>
      <span class="pd-i">${inv}</span>
      <span class="pd-num pd-com" data-com="${esc(v.id)}">${v.declaredCents == null ? '—' : c(v.declaredCents)}</span>
    </label>`;
  };
  // v149 : sur téléphone, une ligne épurée par visite (nom, jour court, guide, statut, montant) ; toucher = le détail,
  // où l'on saisit la conta et signale un problème. Le tableau avec cases à cocher reste sur ordinateur.
  const dShort = (iso) => new Intl.DateTimeFormat(locale(lang), { day: '2-digit', month: '2-digit', timeZone: city.timezone }).format(new Date(iso));
  const mrow = (v) => `<a class="pd-mrow${v.parentVisitId ? ' pd-child' : ''}" href="${base}/lancar/${esc(v.id)}" data-v="${v.status}">
      <span class="pd-mw"><b>${esc(v.client || '?')}</b><small>${dShort(v.at)} · ${roleTag(v)}${esc(v.guideName || '?')}${v.parentVisitId ? '' : ` · ${t('scan.people', { n: v.peopleServed })}`}</small>
        <span class="pd-mb">${statusBadge(v, 'partner')}${alertOf(v.id) ? `<span class="badge">${t('alert.short', { num: alertOf(v.id).num, status: alertStatus(alertOf(v.id).status) })}</span>` : ''}</span></span>
      <span class="pd-mv">${v.status === 'visited' ? `<span class="pd-mfill">${t('pd.m.fill')}</span>` : `${v.invoiceCents == null ? '—' : c(v.invoiceCents)}${v.declaredCents != null ? `<small>${c(v.declaredCents)}</small>` : ''}`}</span>
      <span class="ios-chev" aria-hidden="true">›</span></a>`;
  const rowTags = (v) => {
    const tags = [];
    if (v.direct) tags.push(t('vd.tag'));
    if (v.mode === 2) tags.push(v.feeCents ? feeTxt(v, c, lang, 'mode2.tag.fee') : t(v.feeRate === 0 ? 'mode2.tag.free' : 'mode2.tag'));
    if (v.guidePresent && v.mode !== 2) tags.push(t('rs.present'));
    if (v.guideMeal) tags.push(t('rs.meal.tag'));
    if (v.incentive) tags.push(t(v.incentive === 'boost' ? 'bst.tag' : v.incentive === 'loyal' ? 'loyal.tag' : 'tier.tag'));   // v123, v143
    if (v.excludedCents) tags.push(t('rs.excluded.tag', { label: esc(partner.excludedLabel || '—'), amount: c(v.excludedCents) }));
    if (v.computedCents != null && v.declaredCents != null && v.declaredCents < v.computedCents) tags.push(t('rs.reduced', { from: c(v.computedCents) }));
    if (v.computedCents != null && v.declaredCents != null && v.declaredCents > v.computedCents) tags.push(t('rs.raised', { from: c(v.computedCents) }));   // v228
    if (v.declaredBy === 'counter') tags.push(t('rs.by.counter'));
    if (v.billStaff) tags.push(t('staff.tag.bill', { name: v.billStaff }));
    else if (v.scanStaff) tags.push(t('staff.tag.scan', { name: v.scanStaff }));
    const ph = v.hasPhoto ? ` <a href="#" data-photo="${esc(v.id)}">${t('rs.photo.see')}</a>` : '';
    return tags.length || ph ? `<small class="rs-tags">${tags.join(' · ')}${ph}</small>` : '';
  };
  const visitsCard = (title, list, filters) => `<div class="card pd-card">
      <div class="spread" style="padding:12px 14px 6px"><h2 style="margin:0">${title}</h2>
        ${filters ? `<select id="pd-filter" style="width:auto">${['all', 'visited', 'declared', 'verifying', 'paid'].map((f) => `<option value="${f}">${t(`pd.f.${f}`)}</option>`).join('')}</select>` : ''}</div>
      ${list.some((v) => v.status === 'visited') ? `<div style="padding:0 14px 6px">${infoTip(t('bill.rule'), t('ui.billrule'))}</div>` : ''}
      ${list.length ? `<div class="pd-rows"><div class="pd-row pd-head"><span></span><span>${t('pd.col.date')}</span><span>${t('pd.col.who')}</span><span>${t('pd.col.status')}</span><span class="pd-r">${t('pd.col.bill')}</span><span class="pd-r">${t('pd.col.com', { rate: rateLbl })}</span></div>
        ${list.map(row).join('')}</div><div class="pd-mlist">${list.map(mrow).join('')}</div>
        <div class="pd-bar"><span id="pd-sel">${t('pd.sel.none')}</span>
          <span class="row" style="gap:6px"><button class="btn secondary small" id="pd-declare" disabled>${t('pd.declare')}</button><button class="btn small" id="pd-pay" disabled>${t('pd.pay')}</button></span></div>`
      : `<p class="hint" style="padding:0 14px 14px">${t('pd.empty')}</p>`}
    </div>`;

  // v113 : la liste « Para começar » reprend l'offre, le QR et le taux : pas de doublon dans « A fazer ».
  const startHtml = tab === 'painel' ? startCard('partner', partner.id, partnerSteps({ partner, visits, base }), { collapsed: true }) : '';
  const todo = [];
  if (!startHtml && (fresh || !partner.offer)) todo.push(['offer', t('pd.todo.offer')]);
  if (fresh && !startHtml) todo.push(['qr', t('pd.todo.qr')], ['rate', t('pd.todo.rate', { rate: rateLbl })]);
  if (toDeclare.length) todo.push([`decl-${toDeclare.length}`, t('pd.todo.declare', { n: toDeclare.length })]);
  if (payCents > 0) todo.push([`pay-${payCents}`, t('pd.todo.pay', { amount: c(payCents) })]);
  adjustments.filter((a) => a.partnerStatus === 'refund_due').forEach((a) => todo.push([`ref-${a.num}`, t('pd.todo.refund', { amount: c(-a.deltaCents), num: store.adjNum(a.num) })]));
  if (rejected) todo.push([`resend-${rejected.num}`, t('pd.todo.resend')]);
  if (!fresh) todo.push(['report', t('pd.todo.report')]);
  const left = todo.filter(([k]) => !done.has(k)).length;
  const todoCard = `<div class="card"><div class="spread"><h2 style="margin:0">${t('pd.todo.title')}</h2><span class="hint">${t('pd.todo.left', { n: left })}</span></div>
    <div class="pd-todo">${todo.length ? todo.map(([k, l]) => `<label class="${done.has(k) ? 'pd-done' : ''}"><input type="checkbox" data-todo="${esc(k)}"${done.has(k) ? ' checked' : ''}> ${l}</label>`).join('') : `<p class="hint">${t('pd.todo.none')}</p>`}</div></div>`;
  const payBadge = (y) => `<span class="badge ${y.status === 'verified' ? 'ok' : y.status === 'rejected' ? 'bad' : 'warn'}">${y.status === 'submitted' && y.method === 'asaas' ? t('pay.asaas.badge') : t(`payment.${y.status}`)}</span>`;
  const lastCard = `<div class="card"><h2>${t('pd.last')}</h2>${lastPay ? `<div class="spread"><span>${t('partner.payment.line', { num: lastPay.num, amount: c(lastPay.cents) })}<br><span class="hint">${fmtMoment(lastPay.submittedAt, lang, city.timezone)}</span></span>${payBadge(lastPay)}</div>` : `<p class="hint">${t('pd.last.none')}</p>`}</div>`;
  const shortcuts = `<div class="card"><h2>${t('pd.shortcuts')}</h2><div class="pd-links">
      <a href="${base}/config">${t('partner.qr.title')}</a><a href="${base}/config">${t('partner.offer.title')}</a>
      <a href="${base}/pagamentos">${t('dash.docs')}</a><a href="${base}/config">${t('partner.rate.title')}</a></div></div>`;

  // v58 : tableau de bord — le mois en cours comparé au précédent, 6 mois en barres, les 3 gestes.
  const months6 = lastMonths(6, city.timezone);
  const prevMonth = months6[4];
  const stat = (m) => { const l = visits.filter((v) => monthOf(v.at, city.timezone) === m && v.status !== 'cancelled');
    const main = l.filter(store.isMainVisit);   // v102 : les lignes TC/guide d'un groupe d'agence ne sont pas des passages en plus
    return { n: main.length, people: main.reduce((s, v) => s + (v.peopleServed || 0), 0), bills: main.reduce((s, v) => s + (v.invoiceCents || 0), 0), com: l.reduce((s, v) => s + (v.declaredCents || 0), 0) }; };
  const now = stat(month); const before = stat(prevMonth);
  const kpis = `<div class="pd-kpis">
      <div class="pd-kpi"><span>${t('pd.k.visits')}</span><b>${now.n}${delta(now.n, before.n)}</b><em>${t('pd.k.people', { n: now.people })}</em></div>
      <div class="pd-kpi"><span>${t('pd.k.bills')}</span><b>${c(now.bills)}${delta(now.bills, before.bills)}</b><em>${t('dash.vs', { month: esc(monthLabel(prevMonth, lang)) })}</em></div>
      <div class="pd-kpi"><span>${t('dash.k.com')}</span><b>${c(now.com)}${delta(now.com, before.com)}</b><em>${t('pd.k.rate', { rate: rateLbl })}</em></div>
      <div class="pd-kpi ${late >= 15 || partner.status === 'paused' ? 'bad' : payCents > 0 ? 'warn' : ''}"><span>${t('pd.k.topay')}</span><b>${c(payCents)}</b><em>${payCents > 0 ? (late >= 1 ? t('pd.k.late', { n: late }) : dueTxt) : t('pd.k.nothing')}</em></div>
    </div>`;
  const chartCard = `<div class="card"><h2 style="margin:0">${t('dash.6m')}</h2>
      ${barChart(months6.map((m) => { const x = stat(m); return { label: shortMonth(m, lang), value: x.com, text: `${c(x.com)} · ${t('dash.visits', { n: x.n })}` }; }))}</div>`;
  const prevDoc = closings.find((k) => String(k.month).slice(0, 7) === prevMonth && k.latest);
  const steps = `<div class="kb-steps">
      <a class="kb-step ${toDeclare.length ? 'warn' : 'ok'}" href="${base}/visitas"><b>1. ${t('mes.s1')}</b><span>${toDeclare.length ? t('mes.s1.todo', { n: toDeclare.length }) : t('mes.s1.done')}</span></a>
      <a class="kb-step ${payCents > 0 ? 'warn' : 'ok'}" href="${base}/pagamentos"><b>2. ${t('mes.s2')}</b><span>${payCents > 0 ? `${t('mes.s2.total')} : ${c(payCents)}` : t('mes.s2.nothing')}</span></a>
      <a class="kb-step ${prevDoc ? 'ok' : 'warn'}" href="${base}/pagamentos"><b>3. ${t('mes.s3')}</b><span>${prevDoc ? `${esc(prevDoc.doc_code)}` : t('dash.doc.prev', { month: esc(monthLabel(prevMonth, lang)) })}</span></a>
    </div>`;
  // Documents : le relevé figé de chaque mois (Document A), la NFS-e (Document B) et le lien du comptable.
  const docMonths = [...new Set([month, prevMonth, ...closings.map((k) => String(k.month).slice(0, 7))])].sort().reverse().slice(0, 6);
  const docsCard = `<div class="card"><h2>${t('dash.docs')}</h2>
      <ul class="list">${docMonths.map((m) => { const k = closings.find((x) => String(x.month).slice(0, 7) === m && x.latest);
        return `<li><div class="spread"><span><b>${esc(monthLabel(m, lang))}</b><br><span class="hint">${k ? t('mes.s3.doc', { code: k.doc_code, version: k.version, date: fmtMoment(k.created_at, lang, city.timezone) }) : t('mes.s3.nodoc')}</span></span>
          <span class="row" style="gap:6px">${k ? `<a class="btn secondary small" href="${base}/demonstrativo/${m}">${t('doc.open')}</a>` : ''}<button class="btn ghost small" data-close-month="${m}">${t(k ? 'dash.doc.update' : 'dash.doc.make')}</button></span></div></li>`; }).join('')}</ul>
      ${(space.nfse || []).length ? `<h3 style="margin-top:12px">${t('doc.b')}</h3><ul class="list">${space.nfse.slice(0, 6).map((n) => `<li><div class="spread">
          <span><b>${esc(monthLabel(String(n.month).slice(0, 7), lang))}</b><br><span class="hint">${t('docb.p.line', { number: esc(n.number), amount: c(Number(n.amount_cents)) })}</span></span>
          <button type="button" class="btn ghost small" data-nfxml="${esc(String(n.month).slice(0, 7))}">XML</button>
          ${n.has_file ? `<button type="button" class="btn secondary small" data-nfse="${esc(String(n.month).slice(0, 7))}">${t('docb.view')}</button>` : ''}</div></li>`).join('')}</ul>`
        : `<div class="spread" style="margin-top:10px"><span><b>${t('doc.b')}</b><br><span class="hint">${t('doc.b.soon')}</span></span><span class="badge">${t('doc.b.badge')}</span></div>`}
      <p class="hint" style="margin-top:10px">${t('mes.s3.accountant')} <a href="${base}/relatorio">${t('report.share.title')}</a></p></div>`;
  // v84 : INSS retenu au nom du partenaire sur les reversements aux guides CPF — déclarations et preuves, en toute transparence.
  const inssCard = `<div class="card"><h2>${t('pinss.card')}${tip('pinss.card.hint')}</h2>
      <a class="btn secondary small" href="${base}/inss">${t('pinss.open')}</a></div>`;

  const payHistory = `<div class="card"><h2>${t('partner.payments')}${tip('tip.p.payments')}</h2>${payments.length ? `<ul class="list">${payments.map((y) => `<li>
      <div class="spread"><b>${t('partner.payment.line', { num: y.num, amount: c(y.cents) })}</b>${payBadge(y)}</div>
      <div class="hint">${fmtMoment(y.submittedAt, lang, city.timezone)}${y.note ? ` · ${esc(y.note)}` : ''}</div></li>`).join('')}</ul>` : `<p class="hint">${t('pd.last.none')}</p>`}</div>`;

  // v128 (lot 3) : chaque réglage sur sa propre page (Ajustes › … ou Comissão › …), un seul « Salvar » plein.
  const setRate = `<form class="card" id="rate">
        <h2>${t('partner.rate.title')}</h2>
        <div class="field" style="display:grid;gap:6px">
          <label style="font-weight:400;display:flex;gap:10px;align-items:center"><input type="radio" name="model" value="percent" style="width:auto"${partner.commissionModel !== 'per_person' ? ' checked' : ''}> ${t('partner.model.percent')}</label>
          <label style="font-weight:400;display:flex;gap:10px;align-items:center"><input type="radio" name="model" value="per_person" style="width:auto"${partner.commissionModel === 'per_person' ? ' checked' : ''}> ${t('partner.model.per_person')}</label></div>
        <div id="m-percent"${partner.commissionModel === 'per_person' ? ' hidden' : ''}>
        <p class="hint">${t('partner.rate.hint')}</p>
        <div class="field"><select name="rate">${[...(rate === 0 || partner.rateTc > 0 || partner.rateAgency > 0 ? [0] : []), 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 20].map((n) => `<option value="${n / 100}"${rate === n ? ' selected' : ''}>${n} %${n === 10 ? ` (${t('partner.rate.suggested')})` : n === 0 ? ` (${t('partner.rate.zero')})` : ''}</option>`).join('')}</select></div></div>
        <div id="m-pp"${partner.commissionModel === 'per_person' ? '' : ' hidden'}>
          <div class="field"><label for="m-amount">${t('partner.model.amount')}</label>
            <input id="m-amount" name="pp" inputmode="numeric" data-money placeholder="${esc(cents(1000, city.currency, getLang()))}" value="${partner.perPersonCents ? (partner.perPersonCents / 100).toFixed(2).replace('.', ',') : ''}"></div>
          <p class="hint">${t('partner.model.hint')}</p>
          <div class="field"><label for="m-child">${t('partner.model.child')}</label>
            <input id="m-child" name="child" inputmode="numeric" data-money placeholder="${t('partner.model.child.ph')}" value="${partner.childCents ? (partner.childCents / 100).toFixed(2).replace('.', ',') : ''}"></div></div>
        ${changeDateField('rc-taxa', todayIn(city.timezone))}
        <button class="btn block">${t('common.save')}</button>
      </form>${pendingChangesCard(space.ruleChanges, c, ['taxa'])}`;
  const setRoles = `<form class="card" id="roles">
        <h2>${t('roles.title')}${tip('roles.hint')}</h2>
        <div class="grid2 rs-keep2">
          <div class="field"><label for="r-tc">${t('roles.tc')} (%)</label><input id="r-tc" name="tc" inputmode="decimal" value="${partner.rateTc ? String(Math.round(partner.rateTc * 10000) / 100).replace('.', ',') : ''}" placeholder="0"></div>
          <div class="field"><label for="r-ag">${t('roles.agency')} (%)</label><input id="r-ag" name="agency" inputmode="decimal" value="${partner.rateAgency ? String(Math.round(partner.rateAgency * 10000) / 100).replace('.', ',') : ''}" placeholder="5"></div>
        </div>
        <p class="hint" style="margin:0 0 8px">${t('roles.example')}</p>
        ${changeDateField('rc-roles', todayIn(city.timezone))}
        <button class="btn block">${t('common.save')}</button>
      </form>${pendingChangesCard(space.ruleChanges, c, ['roles'])}`;
  const setExtras = `<form class="card" id="extras">
        <h2>${t('partner.extras.title')}${tip('partner.extras.hint')}</h2>
        <div class="grid2 rs-keep2">
          <div class="field"><label for="x-bc">${t('partner.extras.bonus')}</label>
            <input id="x-bc" name="bc" inputmode="numeric" data-money placeholder="0,00" value="${partner.bonusCents ? (partner.bonusCents / 100).toFixed(2).replace('.', ',') : ''}"></div>
          <div class="field"><label for="x-be">${t('partner.extras.every')}</label>
            <input id="x-be" name="be" type="number" min="0" max="50" step="1" inputmode="numeric" value="${partner.bonusEvery || ''}" placeholder="3"></div>
        </div>
        <div class="field"><label for="x-me">${t('partner.extras.meal')}</label>
          <input id="x-me" name="me" type="number" min="0" max="50" step="1" inputmode="numeric" value="${partner.mealEvery || ''}" placeholder="0" style="max-width:120px">
          <p class="hint" style="margin:4px 0 0">${t('partner.extras.meal.hint')}</p></div>
        <button class="btn block">${t('common.save')}</button>
      </form>`;
  const setJ1 = `<div class="card" id="j1card">
        <div class="spread"><h2 style="margin:0">${t('j1.p.title')}</h2><span class="badge ${partner.j1Enabled ? 'ok' : ''}">${t(partner.j1Enabled ? 'j1.p.on.badge' : 'j1.p.off.badge')}</span></div>
        <p style="margin-top:8px">${t(partner.j1Enabled ? 'j1.p.on' : 'j1.p.off')}</p>
        <p class="hint">${t('j1.p.hint')}</p>
        <button type="button" class="btn ${partner.j1Enabled ? 'ghost' : 'secondary'} small" id="j1-toggle" data-on="${partner.j1Enabled ? '1' : ''}">${t(partner.j1Enabled ? 'j1.p.cut' : 'j1.p.enable')}</button>
      </div>`;
  // v235 : numéro de réservation (facultatif, peut être différent de celui du gérant).
  const setBooking = `<form class="card" id="bookform"><h2>${t('bk.title')}</h2>
        ${modeField('bk-mode', partner.bookingMode)}
        <div id="bk-box"${!partner.bookingMode || partner.bookingMode === 'none' ? ' hidden' : ''}><p>${t('bk.text')}</p>
        ${phoneField('bk-phone', t('bk.label'), t('phone.other'), { value: partner.bookingPhone, optional: true })}</div>
        <p class="hint" style="margin:0 0 10px">${t('bk.hint')}</p>
        <button class="btn block">${t('common.save')}</button></form>`;
  const setOffer = `<form class="card" id="offer">
        <h2>${t('partner.offer.title')}${tip('partner.offer.hint')}</h2>
        <div class="field"><input name="offer" value="${esc(partner.offer || '')}" maxlength="120" placeholder="${t('partner.offer.none')}"></div>
        <p class="hint" style="margin:8px 0 4px"><b>${t('offer.price.title')}</b> ${t('offer.price.hint')}</p>
        <div class="grid2 rs-keep2">
          <div class="field"><label for="o-pr">${t('offer.price.normal')}</label><input id="o-pr" name="price" inputmode="numeric" data-money placeholder="75,00" value="${partner.offerPriceCents ? (partner.offerPriceCents / 100).toFixed(2).replace('.', ',') : ''}"></div>
          <div class="field"><label for="o-pm">${t('offer.price.kombrio')}</label><input id="o-pm" name="promo" inputmode="numeric" data-money placeholder="60,00" value="${partner.offerPromoCents ? (partner.offerPromoCents / 100).toFixed(2).replace('.', ',') : ''}"></div>
        </div>
        <div class="grid2 rs-keep2">
          <div class="field"><label for="o-st">${t('offer.start')}</label><input id="o-st" name="start" type="date" value="${esc(partner.offerStart)}"></div>
          <div class="field"><label for="o-en">${t('offer.end')}</label><input id="o-en" name="end" type="date" value="${esc(partner.offerEnd)}"></div>
        </div>
        <p class="hint" style="margin:0 0 8px">${t('offer.dates.hint')}</p>
        <fieldset class="wdays"><legend>${t('offer.days')}</legend>
          ${[1, 2, 3, 4, 5, 6, 7].map((d) => `<label class="wday"><input type="checkbox" name="wd" value="${d}"${!partner.offerDays.length || partner.offerDays.includes(d) ? ' checked' : ''}><span>${esc(weekdayShort(d, getLang()))}</span></label>`).join('')}
        </fieldset>
        <p class="hint" style="margin:0 0 8px">${t('offer.days.hint')}</p>
        <button class="btn block">${t('common.save')}</button>
      </form>`;
  const setQr = `<div class="card" style="text-align:center" id="qrcard">
        <h2>${t('partner.qr.title')}${tip('tip.p.qr')}</h2>
        ${partner.counterEnabled ? '' : `<div class="notice warn">${t('team.counter.off')}</div>`}
        <p class="hint">${t('partner.qr.hint')} ${t('team.counter.see')} <a href="${base}/equipe">${t('pd.tab.equipe')}</a></p>
        <div class="qr">${qrSvg(appLink('partner', `p/${partner.token}`))}</div>
        <button class="btn ghost no-print" id="print">${t('partner.qr.print')}</button>
      </div>`;
  const setReport = `<div class="card no-print" id="repcard"><h2>${t('report.card')}${tip('report.card.hint')}</h2>
        <div class="row" style="gap:8px;flex-wrap:wrap"><a class="btn" href="${base}/extrato">${t('st.open')}</a><a class="btn secondary" href="${base}/dossie">${t('st.dossier')}</a><a class="btn ghost" href="${base}/relatorio">${t('report.open')}</a></div></div>
      <p class="hint no-print">${t('partner.linked', { name: partner.name })} <a href="#" id="unlink">${t('partner.unlink')}</a></p>`;

  // Les groupes de « Pendentes agora » (moins de 16 h) ne sont pas répétés dans « Visitas a tratar ».
  const inPending = (v) => v.status === 'visited' && Date.now() - new Date(v.at) < 16 * 36e5;
  const open = visits.filter((v) => ['visited', 'declared', 'verifying', 'disputed'].includes(v.status) && !inPending(v));
  // v127 (refonte iOS, lot 2) : accueil « Hoje » sur un écran — groupes en attente, la carte « A pagar » (un toucher : tout
  // est coché d'office sur la page Pagar), les visites sans valor, 2 chiffres du mois, « Para começar » replié.
  const grpPay = space.group && space.group.group.payMode === 'single' ? space.group : null;
  const heroList = grpPay ? grpPay.toPay : toPay;
  const heroCents = grpPay ? heroList.reduce((s2, v) => s2 + (v.dueCents || 0), 0) : payCents;
  // v201 : un QR Asaas créé mais pas payé n'est pas « Pix enviado » : il est encore à payer.
  const qrWait = payments.filter((y) => y.status === 'submitted' && y.method === 'asaas');
  const qrWaitCents = qrWait.reduce((s2, y) => s2 + (y.cents || 0), 0);
  const verifying = payments.filter((y) => y.status === 'submitted' && y.method !== 'asaas').reduce((s2, y) => s2 + (y.cents || 0), 0);
  const verifLine = verifying ? t('mes.s2.verifying', { amount: c(verifying) }) : '';
  const qrLine = qrWaitCents ? `<a class="card ios-row" href="${base}/pagar"><span class="badge warn">QR</span><b>${t('pay.asaas.wait.home', { amount: c(qrWaitCents) })}</b><span class="ios-chev" aria-hidden="true">›</span></a>` : '';
  const payHero = heroCents > 0
    ? `<div class="pay-hero${late >= 15 || partner.status === 'paused' ? ' bad' : ''}"><span class="pay-hero-l">${grpPay ? t('hero.topay.group', { name: grpPay.group.name }) : t('hero.topay')}</span>
        <b class="pay-hero-n">${c(heroCents)}</b>
        <span class="pay-hero-l">${late >= 1 ? t('hero.late', { n: late }) : `${t('hero.line', { n: heroList.length })} · ${dueTxt}`}${verifLine ? ` · ${verifLine}` : ''}</span>
        ${heroList.length ? `<a class="btn pay-hero-btn" href="${base}/pagar">${t('hero.pay')}</a>` : ''}</div>`
    : qrLine || waiting ? '' : `<div class="card ios-ok"><span class="ios-ok-ico" aria-hidden="true">✓</span><span><b>${t('hero.ok')}</b><small>${verifLine || t('hero.ok.hint')}</small></span></div>`;
  const oldToDeclare = toDeclare.filter((v) => !inPending(v));
  const declareRow = oldToDeclare.length ? `<a class="card ios-row" href="${base}/visitas"><span class="badge warn">${oldToDeclare.length}</span><b>${t('hoje.todeclare', { n: oldToDeclare.length })}</b><span class="ios-chev" aria-hidden="true">›</span></a>` : '';
  // v212 : le mois en une ligne (les tableaux restent dans Visitas et Relatórios).
  const kpis2 = `<div class="calm-line"><b>${t('hoje.month')}</b><span>${t('hoje.line', { n: now.n, sales: c(now.bills), com: c(now.com), rate: esc(rateLbl) })} ${tip('hoje.line.tip')}</span></div>`;
  // v216 : « Vos recommandations » — une ligne à déplier, ses propres chiffres du mois.
  const rs = space.recoStats;
  const recoLine = rs ? `<details class="card rec-p"><summary class="spread"><b>${t('rec.p.title')}</b><span class="hint">${t('rec.p.short', { n: rs.recs || 0 })}</span></summary>
    <ul class="list">
      <li class="spread"><span>${t('rec.p.recs')}</span><b>${rs.recs || 0}</b></li>
      <li class="spread"><span>${t('rec.p.guides')}</span><b>${rs.guides || 0}</b></li>
      <li class="spread"><span>${t('rec.p.opened')}</span><b>${rs.opened || 0}</b></li>
      <li class="spread"><span>${t('rec.p.maps')}</span><b>${rs.maps || 0}</b></li>
      <li class="spread"><span>${t('rec.p.vrec')}</span><b>${rs.visits_rec || 0}</b></li>
      <li class="spread"><span>${t('rec.p.vspont')}</span><b>${rs.visits_spont || 0}</b></li>
      ${rs.recs ? `<li class="spread"><span>${t('rec.p.avg')}</span><b>${rs.commission_rec ? c(Math.round(rs.commission_rec / rs.recs)) : '—'}</b></li>` : ''}
    </ul><p class="hint" style="margin:8px 0 0">${t('rec.p.hint')}</p></details>` : '';
  // v128 (lot 3) : Ajustes = une liste groupée façon iPhone ; chaque ligne ouvre sa page (#/p/<clé>/config/<page>).
  // Comissão réunit tout : taux et modèle, Tour Companies/agences, bonus, règles et turbo, jours sans commission, simulateur, assistant.
  const ajRow = (attrs, label, value = '') => `<li><a ${attrs}><span class="ios-lbl">${label}</span><span class="ios-val">${value}</span><span class="ios-chev" aria-hidden="true">›</span></a></li>`;
  const pct = (x) => `${String(Math.round(x * 10000) / 100).replace('.', ',')} %`;
  const nBo = (space.blackouts || []).filter((x) => x.day >= todayIn(city.timezone)).length;
  const ajustesList = `<div class="ios-lists no-print">
      <h2 class="ios-sec">${t('aj.sec.shop')}</h2><ul class="ios-list">
        ${ajRow(`href="${base}/comissao"`, t('aj.comissao'), esc(rateLbl))}
        ${ajRow(`href="${base}/config/oferta"`, t('aj.offer'), partner.offer ? esc(partner.offer) : t('aj.offer.none'))}
        ${ajRow(`href="${base}/config/reservas"`, t('bk.title'), partner.bookingMode ? t(`bk.s.${partner.bookingMode}`) : t('bk.todo'))}
        ${ajRow(`href="${base}/comissao/dias"`, t('aj.days'), nBo ? String(nBo) : '')}
        ${ajRow(`href="${base}/config/d1"`, t('aj.d1'), t(partner.j1Enabled ? 'aj.on' : 'aj.off'))}
        ${ajRow(`href="${base}/config/qr"`, t('aj.qr'))}</ul>
      <h2 class="ios-sec">${t('aj.sec.team')}</h2><ul class="ios-list">
        ${space.mode2Terms && space.mode2Terms.plan && space.mode2Terms.plan.open ? ajRow(`href="${base}/plano"`, t('mp.title'), space.mode2Terms.plan.current ? t(`plan.${space.mode2Terms.plan.current.plan}`) : '') : ''}
        ${ajRow(`href="${base}/equipe"`, t('aj.equipe'))}
        ${ajRow(`href="${base}/empresa"`, t('aj.empresa'), space.group ? esc(space.group.group.name) : '')}
        ${space.group ? ajRow(`href="${base}/grupo"`, t('aj.grupo')) : ''}</ul>
      <h2 class="ios-sec">${t('aj.sec.account')}</h2><ul class="ios-list">
        ${ajRow(`href="${base}/importar"`, t('aj.import'))}
        ${ajRow(`href="${base}/config/relatorios"`, t('aj.report'))}
        ${ajRow(`href="${base}/contador"`, t('acc.p.row'))}
        ${ajRow(`href="${base}/recomendar"`, t('reco.title'))}
        ${ajRow('href="#/instalar"', t('aj.install'))}
        ${ajRow('href="#/tuto"', t('aj.tutos'))}
        <li class="ios-lang"><label class="ios-lbl" for="lang-set">${t('common.language')}</label><select id="lang-set" data-lang-set></select></li><li class="ios-lang"><label class="ios-lbl" for="theme-set">${t('common.theme')}</label><select id="theme-set" data-theme-set></select></li>
        ${loggedIn ? `<li><button type="button" class="ios-danger" id="logout">${t('aj.logout')}</button></li>` : ''}</ul></div>`;
  const roleVal = [partner.rateTc > 0 ? `TC ${pct(partner.rateTc)}` : '', partner.rateAgency > 0 ? `${t('aj.agency.short')} ${pct(partner.rateAgency)}` : ''].filter(Boolean).join(' · ');
  const comissaoList = `<div class="ios-lists no-print">
      <h2 class="ios-sec">${t('aj.sec.rules')}</h2><ul class="ios-list">
        ${ajRow(`href="${base}/questionario"`, t('q.row'))}
        ${ajRow(`href="${base}/grade"`, t('q.g.title'))}
        ${ajRow(`href="${base}/comissao/passeios"`, t('xp.title'), (space.items || []).length ? String((space.items || []).length) : '')}
        ${ajRow(`href="${base}/comissao/taxa"`, t('aj.c.taxa'), esc(rateLbl))}
        ${ajRow(`href="${base}/comissao/tc"`, t('aj.c.tc'), esc(roleVal))}
        ${ajRow(`href="${base}/comissao/bonus"`, t('aj.c.bonus'))}
        ${ajRow(`href="${base}/comissao/regras"`, t('cm.sub.rules'))}
        ${ajRow(`href="${base}/comissao/turbo"`, t('cm.sub.turbo'))}
        ${ajRow(`href="${base}/comissao/fiel"`, t('cm.sub.loyal'), t(partner.loyalDays > 0 ? 'aj.on' : 'aj.off'))}
        ${ajRow(`href="${base}/comissao/dias"`, t('aj.days'), nBo ? String(nBo) : '')}
        ${ajRow(`href="${base}/campanhas"`, t('camp.row'))}</ul>
      <h2 class="ios-sec">${t('aj.sec.decide')}</h2><ul class="ios-list">
        ${ajRow(`href="${base}/comissao/sim"`, t('cm.sub.sim'))}
        ${ajRow(`href="${base}/regras"`, t('aj.c.wizard'))}
        ${ajRow('href="#/tuto/rules"', t('cm.sub.tuto'))}</ul></div>`;
  // v146 (refonte Bento) : la grande tuile montre la journée (le bouton central de la barre reste le seul « scanner »),
  // puis commission, rapports, équipe et « Convidar guias » (partage WhatsApp du lien d'inscription des guides).
  const tz = city.timezone;
  const dayFmt = new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' });
  const today = todayIn(tz);
  const todayV = visits.filter((v) => v.status !== 'cancelled' && store.isMainVisit(v) && dayFmt.format(new Date(v.at)) === today)
    .sort((a, b) => (a.at < b.at ? 1 : -1));
  const lastV = todayV[0];
  const hhmm = lastV ? new Intl.DateTimeFormat(locale(lang), { hour: '2-digit', minute: '2-digit', timeZone: tz }).format(new Date(lastV.at)) : '';
  // v212 (écrans calmes, maquette validée par JC) : la carte « À payer » au-dessus, puis quatre tuiles, pas plus.
  // Commission et Recommander restent dans Comissão / Configurações ; les campagnes dans Comissão.
  const partnerBento = bento({
    tiles: [{ href: `${base}/visitas`, icon: 'list', label: t('bt.p.declare'), sub: t('bt.p.declare.sub'), n: toDeclare.length || 0 },
      { href: `${base}/conta`, icon: 'scan', label: t('bt.p.scan'), sub: t('bt.p.scan.sub') },
      { href: `${base}/extrato`, icon: 'file', label: t('bt.p.statement'), sub: t('bt.p.statement.sub') },
      { href: `${base}/equipe`, icon: 'users', label: t('aj.equipe'), sub: t('bt.p.team.sub') }],
  });
  const csub = tab === 'comissao' ? space.sub || '' : '';
  const gsub = tab === 'config' ? space.sub || '' : '';
  const body = {
    painel: `${trialHtml(space.mode2Terms && space.mode2Terms.trial, lang)}${pendingCard({ city, visits, key })}${qrLine}${payHero}${partnerBento}${kpis2}${recoLine}${adjustmentsCard(adjustments, city, lang)}${startHtml}`,
    visitas: visitsCard(t('pd.all'), visits, true),
    pagamentos: `${qrLine}${payHero}${planBlock(space, c, lang)}<a class="card ios-row no-print" href="${base}/importar"><span style="flex:1;min-width:0"><b>${t('aj.import')}</b><br><small class="hint">${t('imp.row.hint')}</small></span><span class="ios-chev" aria-hidden="true">›</span></a><div class="pd-cols"><div class="pd-side">${payHistory}${chartCard}</div><div class="pd-side">${docsCard}${inssCard}${adjustmentsCard(adjustments, city, lang)}</div></div>`,
    equipe: teamHtml(space),
    config: { oferta: setOffer, reservas: setBooking, d1: setJ1, qr: setQr, relatorios: setReport }[gsub] || ajustesList,
    comissao: (() => {   // v126 → v128 : espace « Comissão » en liste, une page par réglage
      if (tab !== 'comissao') return '';
      if (csub === 'sim') return (space.simView = simulatorView(space, null, { embedded: true })).html;
      // v149 : une page par sujet (règles, turbo, cliente fiel) au lieu d'une page de 3,4 écrans.
      if (csub === 'regras') return rulesCard(partner, c, '', !canUse(space, 'tiers'), todayIn(city.timezone)) + pendingChangesCard(space.ruleChanges, c, ['rules']);   // v211
      if (csub === 'turbo') return boostCard(space, c);
      if (csub === 'fiel') return canUse(space, 'loyal') ? loyalCard(partner, c) : lockHtml(space, t('loyal.title'));
      if (csub === 'passeios') return itemsCard(space, c);   // v213
      if (csub === 'taxa') return setRate;
      if (csub === 'tc') return setRoles;
      if (csub === 'bonus') return canUse(space, 'bonus') ? setExtras : lockHtml(space, t('partner.extras.title'));
      if (csub === 'dias') return blackoutCard(space);
      // v157 : conditions du mode « guide présent » qui s'appliquent à cet établissement.
      const m2 = space.mode2Terms;
      const m2Html = m2 ? `<div class="card"><h2 style="margin:0 0 8px">${t('m2.terms.title')}</h2>
        ${trialHtml(m2.trial, lang)}
        <div class="spread" style="gap:12px"><span>${t('m2.terms.present')}</span><b style="white-space:nowrap">${t('m2.terms.rate', { rate: pctTxt(m2.rate, lang) })}</b></div>
        <p class="hint" style="margin:4px 0 10px">${t('m2.terms.text')}${m2.capOwn && m2.capCents != null ? ` ${t('m2.terms.own', { cap: c(m2.capCents) })}` : ''}</p>
        <div class="spread" style="gap:12px"><span>${t('m2.terms.qr')}</span><b style="white-space:nowrap">${t('m2.terms.qr.none')}</b></div>
        <p class="hint" style="margin:4px 0 0">${t('m2.terms.qr.hint')}</p></div>` : '';
      return `${currentRulesHtml(space, c)}${m2Html}${comissaoList}`;
    })(),
  }[tab];
  // Titre et retour des sous-pages : « ‹ Ajustes » (ou « ‹ Comissão ») et leur propre grand titre.
  const SUBT = { oferta: 'aj.offer', reservas: 'bk.title', d1: 'aj.d1', qr: 'aj.qr', relatorios: 'aj.report', sim: 'cm.sub.sim', regras: 'cm.sub.rules', turbo: 'cm.sub.turbo', fiel: 'cm.sub.loyal', taxa: 'aj.c.taxa', tc: 'aj.c.tc', bonus: 'aj.c.bonus', dias: 'aj.days', passeios: 'xp.title' };
  const subHead = tab === 'equipe' ? [`${base}/config`, 'ios.back.settings', 'aj.equipe']
    : tab === 'comissao' ? (SUBT[csub] ? [`${base}/comissao`, 'aj.comissao', SUBT[csub]] : [`${base}/config`, 'ios.back.settings', 'aj.comissao'])
    : tab === 'config' && SUBT[gsub] ? [`${base}/config`, 'ios.back.settings', SUBT[gsub]] : null;
  const counts = { painel: 0, visitas: toDeclare.length, pagamentos: toPay.length + extraDue.length + (space.invoices || []).filter((i) => i.status === 'open').length, config: 0 };
  // v87 : pastilles sur ordinateur, barre fixée en bas sur téléphone (icône + mot court).
  const PD_ICONS = { painel: 'home', visitas: 'list', pagamentos: 'card', config: 'gear' };
  const onTab = ['equipe', 'comissao'].includes(tab) ? 'config' : tab;
  const navItems = PD_TABS.map((k) => ({ href: `${base}${k === 'painel' ? '' : `/${k}`}`, label: t(`pd.tab.${k}`), short: t(`pd.tab.${k}.short`),
    icon: PD_ICONS[k], on: k === onTab, count: counts[k] }));
  // design v2 : « Escanear » au centre de la barre (scanner le QR du client, ou saisir une conta).
  navItems.splice(2, 0, { href: `${base}/conta`, label: t('pd.tab.scan'), short: t('pd.tab.scan'), icon: 'scan', center: true });
  const tabsNav = appTabs(navItems);

  return {
    html: `<div class="dash-wide">
      ${subHead ? `${iosBack(subHead[0], subHead[1])}<div class="ios-head"><h1 class="ios-title">${t(subHead[2])}</h1></div>` : `<div class="spread ios-top"><div class="ios-head">${tab === 'painel' ? `${titleSwitch(space)}
        <p class="hint" style="margin:0">${t(`ptype.${partner.type}`)}${partner.area ? ` · ${esc(partner.area)}` : ''} · ${t('pd.k.rate', { rate: rateLbl })}</p>`
        : `<h1 class="ios-title">${t(`pd.tab.${onTab}`)}</h1><p class="hint" style="margin:0">${esc(partner.name)}</p>`}</div>
        <div class="row">${helpButton()}</div></div>`}
      ${tabsNav}<!--bc-->${banner}${tab === 'painel' && !startHtml ? installCard('partner') : ''}${SUBT[csub] || SUBT[gsub] ? `<div class="ios-sub">${body}</div>` : body}</div>`,
    mount(root, ctx) {
      mountGroupBar(root);
      mountInstallCard(root);
      root.querySelectorAll('[data-goto]').forEach((a) => { a.onclick = (e) => {
        e.preventDefault(); const el = document.getElementById(a.dataset.goto); if (el) { el.scrollIntoView(true); window.scrollBy(0, -70); } }; });
      mountStartCard(root);
      root.querySelectorAll('[data-nfxml]').forEach((b) => { b.onclick = async () => {   // v182
        const x = await store.partnerInvoiceXml(key, b.dataset.nfxml);
        if (!x || !x.xml) { notify(tRaw('docb.noxml')); return; }
        saveText(x.xml, x.name, 'application/xml');   // v208
      }; });
      root.querySelectorAll('[data-nfse]').forEach((b) => { b.onclick = async () => {
        const f = await store.partnerNfseFile(key, b.dataset.nfse).catch(() => null);
        if (!f || !f.data) { notify(tRaw('err.generic')); return; }
        openFile({ src: f.data, type: f.type, name: f.name });   // v208
      }; });
      if (tab === 'painel') mountPending(root, ctx, key);
      if (tab === 'equipe') mountTeam(root, ctx, key);
      mountHelp(root, { kind: 'partner', send: (topic, msg, vId, urgent) => store.partnerCreateAlert(key, topic, msg, vId, urgent),
        findCode: (c) => visits.find((x) => x.code === c)?.id || null,
        label: (vId) => { const v = visits.find((x) => x.id === vId); return v ? `${v.client || ''} · ${fmtDay(v.at.slice(0, 10), getLang())} · ${store.visitRef(v)}` : ''; },
        onSent: () => ctx.refresh() });
      root.querySelectorAll('[data-photo]').forEach((a) => { a.onclick = async (e) => {
        e.preventDefault(); e.stopPropagation();
        const src = await store.visitBillPhoto(key, a.dataset.photo).catch(() => null);
        if (!src) { notify(tRaw('err.generic')); return; }
        openFile({ src, name: 'foto.jpg' });   // v208
      }; });
      const out = root.querySelector('#logout');
      if (out) out.onclick = async () => { await store.signOut(); try { localStorage.removeItem(ME_KEY); } catch { /* rien */ } location.hash = ''; };
      root.querySelectorAll('[data-close-month]').forEach((b) => { b.onclick = async () => {
        b.disabled = true;
        try {
          const r = await store.partnerCloseMonth(key, b.dataset.closeMonth);
          if (!r || !r.ok) { b.disabled = false; notify(tRaw('err.generic')); return; }
          ctx.go(`p/${key}/demonstrativo/${b.dataset.closeMonth}`, tRaw('mes.s3.saved', { code: r.doc_code }));
        } catch { b.disabled = false; notify(tRaw('err.generic')); }
      }; });
      root.querySelectorAll('[data-todo]').forEach((b) => { b.onchange = () => { b.checked ? done.add(b.dataset.todo) : done.delete(b.dataset.todo); saveDone(dk, done); b.parentElement.classList.toggle('pd-done', b.checked); }; });
      const filter = root.querySelector('#pd-filter');
      const PAIDS = ['received', 'payout_pending', 'paid'];
      if (filter) filter.onchange = () => root.querySelectorAll('.pd-row[data-v], .pd-mrow[data-v]').forEach((r) => {
        r.hidden = filter.value !== 'all' && r.dataset.v !== filter.value && !(filter.value === 'paid' && PAIDS.includes(r.dataset.v));
      });
      // Sélection : total de la commission, déclaration groupée, paiement des visites cochées.
      const byId = (id) => visits.find((v) => v.id === id);
      const sel = () => [...root.querySelectorAll('[data-sel]:checked')].map((b) => byId(b.dataset.sel));
      const billOf = (v) => { const el = root.querySelector(`[data-inv="${v.id}"]`); return el && el.value.trim() !== '' ? parseCents(el.value) : null; };
      const exOf = (v) => { const el = root.querySelector(`[data-ex="${v.id}"]`); const x = el && el.value.trim() !== '' ? parseCents(el.value) : null; const b = billOf(v); return x == null || b == null ? null : Math.min(x, b); };
      const refresh = () => {
        const list = sel(); const decl = list.filter((v) => v.status === 'visited'); const pay = list.filter((v) => v.status === 'declared');
        const missing = decl.filter((v) => billOf(v) == null).length;
        const total = pay.reduce((s, v) => s + v.dueCents, 0) + decl.reduce((s, v) => s + (billOf(v) != null ? store.commissionFor(partner, v, billOf(v), v.peopleServed, 0, exOf(v)) : 0), 0);
        const info = root.querySelector('#pd-sel');
        if (info) info.textContent = list.length ? tRaw('pd.sel.n', { n: list.length, amount: c(total) }) + (missing ? ` · ${tRaw('pd.sel.missing', { n: missing })}` : '') : tRaw('pd.sel.none');
        const bd = root.querySelector('#pd-declare'); if (bd) bd.disabled = !decl.length || missing > 0 || pay.length > 0;
        const bp = root.querySelector('#pd-pay'); if (bp) bp.disabled = !pay.length || decl.length > 0;
      };
      root.querySelectorAll('[data-sel]').forEach((b) => { b.onchange = refresh; });
      root.querySelectorAll('[data-inv], [data-ex]').forEach((inp) => {
        inp.oninput = () => {
          const v = byId(inp.dataset.inv || inp.dataset.ex); const cts = billOf(v);
          const box = root.querySelector(`[data-sel="${v.id}"]`); if (box && cts != null) box.checked = true;
          const com = root.querySelector(`[data-com="${v.id}"]`); if (com) com.textContent = cts == null ? '—' : c(store.commissionFor(partner, v, cts, v.peopleServed, 0, exOf(v)));
          refresh();
        };
      });
      const bd = root.querySelector('#pd-declare');
      if (bd) bd.onclick = async (e) => {
        e.preventDefault();
        const items = sel().filter((v) => v.status === 'visited').map((v) => ({ visit: v.id, cents: billOf(v), excluded: exOf(v) || 0 }));
        if (!items.length || items.some((i) => i.cents == null)) { notify(tRaw('pd.sel.missing', { n: 1 })); return; }
        bd.disabled = true;
        try { const n = await store.declareCommissions(key, items); ctx.refresh(tRaw('partner.declare.saved', { n })); } catch { bd.disabled = false; notify(tRaw('err.generic')); }
      };
      const bp = root.querySelector('#pd-pay');
      if (bp) bp.onclick = (e) => {
        e.preventDefault();
        try { sessionStorage.setItem('kb-pay-sel', JSON.stringify(sel().filter((v) => v.status === 'declared').map((v) => v.id))); } catch { /* rien */ }
        ctx.go(`p/${key}/pagar`);
      };
      const rateForm = root.querySelector('#rate');
      if (rateForm) rateForm.querySelectorAll('[name=model]').forEach((r) => { r.onchange = () => {
        const pp = rateForm.model.value === 'per_person';
        rateForm.querySelector('#m-percent').hidden = pp; rateForm.querySelector('#m-pp').hidden = !pp;
        if (pp) rateForm.querySelector('#m-amount').focus();
      }; });
      if (rateForm) rateForm.onsubmit = async (e) => {
        e.preventDefault();
        const fd = new FormData(e.target);
        const today = todayIn(city.timezone);
        if (fd.get('model') === 'per_person') {
          const pp = parseCents(String(fd.get('pp') || ''));
          if (pp == null || pp < 100 || pp > 50000) { notify(tRaw('partner.model.err')); return; }
          const ch = String(fd.get('child') || '').trim() ? parseCents(String(fd.get('child'))) : 0;
          if (ch == null || (ch > 0 && (ch < 100 || ch > 50000))) { notify(tRaw('partner.model.child.err')); return; }
          await saveOrSchedule({ form: e.target, key, today, ctx, kind: 'taxa', payload: { model: 'per_person', pp, child: ch }, applyNow: async () => {   // v211
            if (!(await store.setCommissionModel(key, 'per_person', pp))) { notify(tRaw('err.generic')); return; }
            if (ch !== partner.childCents && !(await store.setChildCents(key, ch))) { notify(tRaw('err.generic')); return; }
            ctx.refresh(tRaw('common.saved'));
          } });
        } else {
          const rt = Number(fd.get('rate'));
          await saveOrSchedule({ form: e.target, key, today, ctx, kind: 'taxa', payload: { model: 'percent', rate: rt }, applyNow: async () => {   // v211
            await store.setCommissionRate(key, rt);
            if (partner.commissionModel === 'per_person') await store.setCommissionModel(key, 'percent');
            ctx.refresh(tRaw('common.saved'));
          } });
        }
      };
      const rolesForm = root.querySelector('#roles');
      if (rolesForm) rolesForm.onsubmit = async (e) => {
        e.preventDefault();
        const pctOf = (v) => { const x = String(v || '').trim().replace(',', '.'); return x === '' ? 0 : Number(x); };
        const tc = pctOf(rolesForm.tc.value); const ag = pctOf(rolesForm.agency.value);
        if (!(tc >= 0 && tc <= 50 && ag >= 0 && ag <= 50)) { notify(tRaw('roles.err')); return; }
        const tcR = Math.round(tc * 100) / 10000, agR = Math.round(ag * 100) / 10000;
        await saveOrSchedule({ form: rolesForm, key, today: todayIn(city.timezone), ctx, kind: 'roles', payload: { tc: tcR, agency: agR }, applyNow: async () => {   // v211
          const ok = await store.setPartnerRoleRates(key, tcR, agR).catch(() => false);
          if (ok) ctx.refresh(tRaw('common.saved')); else notify(tRaw('err.generic'));
        } });
      };
      const extrasForm = root.querySelector('#extras');
      if (extrasForm) extrasForm.onsubmit = async (e) => {
        e.preventDefault();
        const be = Number(extrasForm.be.value) || 0; const me = Number(extrasForm.me.value) || 0;
        const bc = extrasForm.bc.value.trim() ? parseCents(extrasForm.bc.value) : 0;
        const okB = (be === 0 && !bc) || (Number.isInteger(be) && be >= 1 && be <= 50 && bc != null && bc >= 100 && bc <= 50000);
        if (!okB || !Number.isInteger(me) || me < 0 || me > 50) { notify(tRaw('partner.extras.err')); return; }
        if (!(await store.setPartnerExtras(key, be && bc ? be : 0, be && bc ? bc : 0, me))) { notify(tRaw('err.generic')); return; }
        ctx.refresh(tRaw('common.saved'));
      };
      mountBlackoutCard(root, ctx, space);   // v118 : jours sans commission
      mountPendingChanges(root, ctx, key);   // v211
      mountItemsCard(root, ctx, key);   // v213
      mountRulesCard(root, ctx, partner, key); mountLoyalCard(root, ctx, partner, key); mountBoostCard(root, ctx, space, c);   // v123 : règles et horaires turbo
      if (space.simView) space.simView.mount(root, ctx);   // v126 : simulateur dans l'espace Comissão
      const j1b = root.querySelector('#j1-toggle');
      if (j1b) j1b.onclick = async () => {
        const on = !!j1b.dataset.on;
        j1b.disabled = true;
        try { if (!(await store.partnerSetJ1(key, !on))) throw new Error(); ctx.refresh(tRaw(on ? 'j1.p.cut.done' : 'j1.p.enable.done')); }
        catch { j1b.disabled = false; notify(tRaw('err.generic')); }
      };
      const bookForm = root.querySelector('#bookform');   // v235
      if (bookForm) bookForm.querySelector('#bk-mode').onchange = (e) => { bookForm.querySelector('#bk-box').hidden = !e.target.value || e.target.value === 'none'; };
      if (bookForm) bookForm.onsubmit = async (e) => {
        e.preventDefault();
        const mode = bookForm.querySelector('#bk-mode').value;
        const phone = mode === 'none' ? '' : phoneValue(bookForm, 'bk-phone');
        if (mode !== 'none' && !phone) { notify(tRaw('bk.err')); return; }
        const ok = await store.setBooking(key, mode, phone).catch(() => false);
        if (ok) ctx.refresh(tRaw('common.saved')); else notify(tRaw('err.generic'));
      };
      const offerForm = root.querySelector('#offer');
      if (offerForm) offerForm.onsubmit = async (e) => {
        e.preventDefault();
        const f = e.target;
        const price = f.price.value.trim() ? parseCents(f.price.value) : null;
        const promo = f.promo.value.trim() ? parseCents(f.promo.value) : null;
        if ((price == null) !== (promo == null) || (promo != null && (promo <= 0 || promo >= price))) { notify(tRaw('offer.price.err')); return; }
        if (f.start.value && f.end.value && f.end.value < f.start.value) { notify(tRaw('offer.dates.err')); return; }
        const days = [...f.querySelectorAll('input[name=wd]:checked')].map((x) => Number(x.value));
        if (!days.length) { notify(tRaw('offer.days.err')); return; }
        const ok = await store.setPartnerOfferFull(key, { offer: f.offer.value, priceCents: price, promoCents: promo, start: f.start.value, end: f.end.value, days }).catch(() => false);
        if (!ok) { notify(tRaw('err.generic')); return; }
        ctx.refresh(tRaw('common.saved'));
      };
      const pr = root.querySelector('#print'); if (pr) pr.onclick = (e) => pdfButton(e.currentTarget, () => pagePdf(root.querySelector('#qrcard')), 'kombrio-qr.pdf');
      const un = root.querySelector('#unlink');
      if (un) un.onclick = (e) => {
        e.preventDefault();
        try { localStorage.removeItem(ME_KEY); } catch { /* rien */ }
        location.hash = '';
        notify(tRaw('partner.unlinked'));
      };
    },
  };
}

// Étape 1 : déclarer librement la commission de chaque passage (0 = aucune commission).
function declareManyView({ partner, city, visits, key }) {
  const lang = getLang();
  const todo = visits.filter((v) => v.status === 'visited');
  const back = `#/p/${encodeURIComponent(key)}`;
  if (!todo.length) return { html: `<div class="notice">${t('partner.declare.nothing')}</div><a class="btn ghost" href="${back}">${t('partner.space')}</a>` };
  return {
    html: `
      <a class="ios-back no-print" href="${back}"><span aria-hidden="true">‹</span> ${t('ios.back.home')}</a>
      <form class="card" id="declare">
        <h1>${t('partner.declare.title')}</h1>
        <p class="hint">${t('partner.declare.free', { rate: rateText(partner, null, (n) => cents(n, city.currency, lang)) })}</p>
        <p class="hint">${t('bill.rule')}</p>
        <ul class="list">${todo.map((v) => `<li>
          <div class="spread" style="align-items:center">
            <span><b>${esc(v.client || '?')}</b><br><span class="hint">${esc(store.visitRef(v))} · ${fmtDay(v.at.slice(0, 10), lang)} · ${t('scan.people', { n: v.peopleServed })} · ${t('partner.visit.guide', { guide: v.guideName || '?' })}</span></span>
            <span class="row" style="gap:6px;align-items:center">
              <input name="a-${esc(v.id)}" inputmode="numeric" data-money placeholder="${esc(city.currency)}" style="width:110px" aria-label="${t('partner.declare.amount', { currency: city.currency })}">
              <label style="font-weight:400;margin:0;white-space:nowrap"><input type="checkbox" name="z-${esc(v.id)}" style="width:auto"> ${t('partner.declare.zero')}</label>
            </span>
          </div></li>`).join('')}</ul>
        <p class="hint">${t('partner.declare.engage')}</p>
        <button class="btn block">${t('partner.declare.confirm')}</button>
      </form>`,
    mount(root, ctx) {
      const form = root.querySelector('#declare');
      form.onsubmit = async (e) => {
        e.preventDefault();
        const items = [];
        for (const v of todo) {
          const zero = form[`z-${v.id}`].checked;
          const raw = form[`a-${v.id}`].value;
          if (zero) { items.push({ visit: v.id, cents: 0 }); continue; }
          if (raw.trim() === '') continue;
          const cts = parseCents(raw);
          if (cts == null) { notify(tRaw('partner.declare.badamount', { num: store.visitRef(v) })); return; }
          items.push({ visit: v.id, cents: cts });
        }
        if (!items.length) { notify(tRaw('partner.declare.none')); return; }
        const button = form.querySelector('button.block');
        button.disabled = true;
        try {
          const n = await store.declareCommissions(key, items);
          ctx.go(`p/${key}`, tRaw('partner.declare.saved', { n }));
        } catch {
          button.disabled = false;
          notify(tRaw('err.generic'));
        }
      };
    },
  };
}

// Étape 2 : payer les commissions déclarées (un Pix peut en couvrir plusieurs), avec le comprovante.
// v101 : rôle de la ligne de commission (agence, Tour Company, guide d'un groupe d'agence ou de TC).
function roleTag(v) {
  if (!v.actorRole || (v.actorRole === 'guide' && !v.parentVisitId)) return '';
  return `<span class="badge">${t(`role.${v.actorRole}`)}</span> `;
}
// v95 : bandeau du groupe (ex. « Grupo Pierim ») : passer d'une loja à l'autre, ouvrir le tableau du groupe.
function groupBar({ group, key }) {
  if (!group) return '';
  return `<div class="grp-bar no-print"><b>${grpTitle('grp.bar', group.group.name)}</b>
    <select id="grp-switch" aria-label="${esc(tRaw('grp.switch'))}">${group.members.map((m) => `<option value="${esc(m.managerToken)}"${m.managerToken === key ? ' selected' : ''}>${esc(m.name)}</option>`).join('')}</select>
    <a class="btn ghost small" href="#/p/${encodeURIComponent(key)}/grupo">${t('grp.open')}</a>
    <a class="btn ghost small" href="#/p/${encodeURIComponent(key)}/empresa">${t('co.title')}</a></div>`;
}
// v127 : sur l'accueil du gérant, le nom de la loja sert de sélecteur (groupes) : « Vista Mar ⌄ ».
function titleSwitch({ partner, group, key }) {
  if (!group || !group.members || group.members.length < 2) return `<h1 class="ios-title">${esc(partner.name)}</h1>`;
  return `<div class="ios-switch"><h1 class="ios-title">${esc(partner.name)} <span class="ios-caret" aria-hidden="true">⌄</span></h1>
    <select id="grp-switch" aria-label="${esc(tRaw('grp.switch'))}">${group.members.map((m) => `<option value="${esc(m.managerToken)}"${m.managerToken === key ? ' selected' : ''}>${esc(m.name)}</option>`).join('')}</select></div>`;
}
function mountGroupBar(root) {
  const sel = root.querySelector('#grp-switch');
  if (sel) sel.onchange = () => { location.hash = `#/p/${encodeURIComponent(sel.value)}`; };
}
// v254 : « Grupo do Mar » reste « Grupo do Mar », pas « Grupo Grupo do Mar ».
const grpTitle = (key, name) => (/^(grupo|groupe|group|rede)\b/i.test(name) ? esc(name) : t(key, { name }));
function groupView(space) {
  const { group, city, key } = space;
  const lang = getLang();
  const c = (n) => cents(n, city.currency, lang);
  const single = group.group.payMode === 'single';
  const sumOf = (k) => group.members.reduce((s2, m) => s2 + m[k], 0);
  const total = sumOf('toPayCents');
  return {
    html: `<div class="dash-wide"><a class="ios-back no-print" href="#/p/${encodeURIComponent(key)}/config"><span aria-hidden="true">‹</span> ${t('ios.back.settings')}</a>
      ${groupBar(space)}
      <div class="card"><h1 style="margin-bottom:4px">${grpTitle('grp.title', group.group.name)}</h1>
        <p class="hint">${t(single ? 'grp.mode.single' : 'grp.mode.each')}</p>
        <div class="table-wrap"><table>
          <tr><th>${t('grp.col.shop')}</th><th>${t('grp.col.month')}</th><th>${t('grp.col.declare')}</th><th>${t('grp.col.pay')}</th></tr>
          ${group.members.map((m) => `<tr><td><a href="#/p/${encodeURIComponent(m.managerToken)}">${esc(m.name)}</a>${m.area ? `<div class="hint">${esc(m.area)}</div>` : ''}</td>
            <td>${m.monthVisits}</td><td>${m.toDeclare ? `<span class="badge warn">${m.toDeclare}</span>` : '—'}</td>
            <td>${m.toPayCents ? `<b>${c(m.toPayCents)}</b>` : '—'}${m.verifyingCents ? `<div class="hint">${t('grp.verifying', { amount: c(m.verifyingCents) })}</div>` : ''}</td></tr>`).join('')}
          <tr><td><b>${t('grp.total')}</b></td><td><b>${sumOf('monthVisits')}</b></td><td><b>${sumOf('toDeclare') || '—'}</b></td><td><b>${c(total)}</b></td></tr>
        </table></div>
        ${single ? (group.toPay.length ? `<a class="btn block" style="margin-top:12px" href="#/p/${encodeURIComponent(key)}/pagar">${t('grp.pay.go', { amount: c(total) })}</a>` : `<p class="hint" style="margin-top:12px">${t('partner.pay.nothing')}</p>`)
          : `<p class="hint" style="margin-top:12px">${t('grp.each.hint')}</p>`}
        ${sumOf('toDeclare') ? `<p class="hint">${t('grp.declare.hint')}</p>` : ''}
      </div>
      ${(group.franchises || []).length ? `<div class="card"><h2>${t('grp.fr.title')}${tip('grp.fr.hint')}</h2>
        <ul class="list">${group.franchises.map((f) => `<li><b>${esc(f.name)}</b>${f.area ? ` <span class="hint">· ${esc(f.area)}</span>` : ''} <span class="badge">${t('grp.fr.badge')}</span></li>`).join('')}</ul></div>` : ''}
      ${group.payments.length ? `<div class="card"><h2>${t('grp.payments')}</h2><ul class="list">${group.payments.map((y) => `<li><div class="spread"><span>${t('grp.pay.num', { num: y.num })} · ${fmtDay(String(y.submittedAt).slice(0, 10), lang)}</span><b>${c(y.cents)}</b></div>
        <div class="hint">${t(`payment.${y.status}`)}${y.note ? ` · ${esc(y.note)}` : ''}</div></li>`).join('')}</ul></div>` : ''}
    </div>`,
    mount(root) { mountGroupBar(root); },
  };
}

// v201 : QR Pix Asaas en attente : réafficher, copier, abandonner ; l'écran revérifie tout seul (et au retour sur l'app).
function pendingQrView(key, list, back, c) {
  return {
    html: `${iosBack(back, 'ios.back.home')}<div class="ios-head"><h1 class="ios-title">${t('pay.asaas.pending.title')}</h1><p class="hint">${t('pay.asaas.pending.hint')}</p></div>
      ${list.map((q) => `<div class="card ios-card" data-qr="${esc(q.id)}"><div class="spread"><b>${t('partner.payment.line', { num: q.num, amount: c(q.cents) })}</b><span class="badge warn">${t('pay.asaas.badge')}</span></div>
        <div style="text-align:center;margin-top:10px">${q.qr && q.qr.image ? `<img alt="QR Pix" src="data:image/png;base64,${esc(q.qr.image)}" style="width:240px;max-width:100%;image-rendering:pixelated">` : ''}</div>
        <button type="button" class="btn block" data-copy="${esc(q.id)}">${t('partner.pay.copy')}</button>
        <button type="button" class="btn ghost small" data-cancel="${esc(q.id)}" style="margin-top:6px">${t('pay.asaas.cancel')}</button></div>`).join('')}`,
    mount(root, ctx) {
      root.querySelectorAll('[data-copy]').forEach((b) => { b.onclick = async () => {
        const q = list.find((x) => x.id === b.dataset.copy); const p = (q && q.qr && q.qr.payload) || '';
        try { await navigator.clipboard.writeText(p); b.textContent = tRaw('partner.pay.copied'); } catch { prompt('', p); }
      }; });
      root.querySelectorAll('[data-cancel]').forEach((b) => { b.onclick = async () => {
        if (!window.confirm(tRaw('pay.asaas.cancel.q'))) return;
        const r = await store.asaasChargeCancel(key, b.dataset.cancel).catch(() => null);
        ctx.refresh(r && r.ok ? tRaw('pay.asaas.cancelled') : tRaw('err.generic'), r && r.ok ? 'ok' : 'bad');
      }; });
      const check = async () => {
        if (!root.isConnected) return;
        for (const q of list) {
          const st = await store.partnerPaymentState(key, q.id);
          if (st === 'verified') { ctx.go(`p/${key}`, tRaw('pay.asaas.paid')); return; }
          if (st === 'rejected') { ctx.refresh(); return; }
        }
      };
      const timer = setInterval(() => { if (!root.isConnected) clearInterval(timer); else check(); }, 5000);
      const vis = () => { if (!root.isConnected) document.removeEventListener('visibilitychange', vis); else if (!document.hidden) check(); };
      document.addEventListener('visibilitychange', vis);
    },
  };
}

async function payView({ partner, city, visits, key, group }) {
  const lang = getLang();
  const c = (n) => cents(n, city.currency, lang);
  // v95 : groupe à Pix unique : toutes les visites à payer des lojas du groupe, un seul Pix.
  const grp = group && group.group.payMode === 'single' ? group : null;
  const todo = grp ? grp.toPay : visits.filter((v) => v.status === 'declared');
  const pixKey = pixKeyOf(city);
  // Visites cochées dans le tableau de bord (sinon : toutes).
  let pre = null;
  try { pre = JSON.parse(sessionStorage.getItem('kb-pay-sel') || 'null'); sessionStorage.removeItem('kb-pay-sel'); } catch { pre = null; }
  if (pre && !pre.length) pre = null;
  if (grp) pre = null;
  const back = `#/p/${encodeURIComponent(key)}`;
  // v201 : QR Asaas déjà créé mais pas encore payé : on le reprend (réafficher ou abandonner).
  const qrPending = grp ? [] : await store.partnerAsaasPending(key);
  if (!todo.length && !qrPending.length) return { html: `${iosBack(back, 'ios.back.home')}<div class="notice">${t('partner.pay.nothing')}</div>` };
  // Le QR déjà créé passe d'abord (le payer ou l'abandonner) ; les autres passes viennent ensuite.
  if (qrPending.length) return pendingQrView(key, qrPending, back, c);
  // v180 : verrou « fonds de tiers » fermé : pas de QR Pix ni d'envoi, les commissions restent enregistrées.
  if (!(await store.partnerFundsOpen(key))) return { html: `${iosBack(back, 'ios.back.home')}<div class="notice warn">${t('pay.locked')}</div>` };
  // v198 : QR Pix Asaas (montant exact, validé tout seul) ; pas encore pour les groupes à Pix unique.
  const asaasOn = !grp && await store.partnerAsaasOn(key);
  // v127 (lot 1) : tout est coché d'office (décocher = visite contestée) ; 1. copier le Pix, 2. envoyer le comprovante.
  // Le comprovante lisible (ID E2E trouvé, montant juste) part tout seul ; sinon, le bouton « Enviar o pagamento » apparaît.
  return {
    html: `${iosBack(back, 'ios.back.home')}
      <form id="pay">
        <div class="ios-head"><h1 class="ios-title" id="pay-title">${grp ? t('grp.pay.title', { name: grp.group.name }) : t('pay.title', { amount: c(0) })}</h1>
          <p class="hint">${grp ? t('grp.pay.hint') : t('pay.hint')}</p></div>
        <div class="card ios-card">
          <div class="stat" style="margin:0 0 8px"><span>${t('partner.pay.total')}</span><b id="total">${c(0)}</b></div>
          <details class="rs-more pay-list"><summary>${t('pay.list.sum', { n: todo.length })}</summary>
          <ul class="list ios-checks">${todo.map((v) => `<li>
          <label class="spread" style="font-weight:400;align-items:center">
            <span><input type="checkbox" name="sel" value="${esc(v.id)}"${!pre || pre.includes(v.id) ? ' checked' : ''} style="width:auto;margin-right:8px"><b>${esc(v.client || '?')}</b>
              <span class="hint">${v.partnerName ? ` · <b>${esc(v.partnerName)}</b>` : ''}${v.guideName ? ` · ${roleTag(v)}${esc(v.guideName)}` : ''} · ${esc(store.visitRef(v))} · ${fmtDay(v.at.slice(0, 10), lang)}</span></span>
            <b>${c(v.dueCents)}${v.feeCents ? `<br><small class="hint">${feeTxt(v, c, lang, 'mode2.pay.line')}</small>` : v.mode === 2 && v.feeRate === 0 ? `<br><small class="hint">${t('mode2.pay.free')}</small>` : ''}</b>
          </label></li>`).join('')}</ul>
          <p class="hint" style="margin:8px 0 0">${t('pay.contest')}</p></details>
        </div>
        ${asaasOn ? `<div class="card ios-card" id="asaas-card">
          <h2>${t('pay.asaas.title')}</h2><p class="hint" id="asaas-hint">${t('pay.asaas.hint')}</p>
          <button type="button" class="btn block" id="asaas-go">${t('pay.asaas.btn')}</button>
          <div id="asaas-qr" hidden style="text-align:center">
            <img id="asaas-img" alt="QR Pix" style="width:240px;max-width:100%;image-rendering:pixelated">
            <button type="button" class="btn block" id="asaas-copy">${t('partner.pay.copy')}</button>
            <div class="notice" id="asaas-wait" style="margin-top:10px">${t('pay.asaas.wait')}</div>
            <button type="button" class="btn ghost small" id="asaas-cancel" style="margin-top:6px">${t('pay.asaas.cancel')}</button>
          </div></div>
        <details class="rs-more"><summary>${t('pay.asaas.other')}</summary>` : ''}
        <div class="card ios-card">
          <h2>${t('pay.s1')}</h2>
          ${pixKey ? `<p class="hint">${t('pay.s1.hint')}</p><div style="text-align:center"><div class="qr" id="pixqr"></div></div>
            <button type="button" class="btn block" id="copypix">${t('partner.pay.copy')}</button>`
            : `<div class="notice">${t('partner.declare.payto')}<br><b>${t('partner.declare.payto.pending')}</b></div>`}
        </div>
        <div class="card ios-card">
          <h2>${t('pay.s2')}</h2><p class="hint">${t('pay.s2.hint')}</p>
          <label class="btn ${pixKey ? 'secondary' : ''} block" for="p-receipt" id="p-rcpt-btn">${t('pay.receipt.btn')}</label>
          <input id="p-receipt" name="receipt" type="file" accept="image/*,application/pdf" hidden>
          <div class="hint" id="p-rcpt-msg" style="margin-top:8px"></div>
          <details class="rs-more"><summary>${t('pay.more')}</summary>
            <div class="field"${city.methods.length > 1 ? '' : ' hidden'}><label for="p-method">${t('partner.declare.method')}</label>
              <select id="p-method" name="method">${city.methods.map((m) => `<option value="${esc(m)}">${t(`method.${m}`)}</option>`).join('')}</select></div>
            <div class="field"><label for="p-ref">${t('partner.pay.ref')}</label>
              <input id="p-ref" name="pixref" maxlength="64" placeholder="E2E…" autocapitalize="characters"></div>
          </details>
          <button class="btn block" id="p-send" hidden>${t('partner.pay.submit')}</button>
        </div>${asaasOn ? '</details>' : ''}
      </form>`,
    mount(root, ctx) {
      const form = root.querySelector('#pay');
      const chosen = () => todo.filter((v) => form.querySelector(`[value="${v.id}"]`).checked);
      const sendBtn = root.querySelector('#p-send');
      const rcptBtn = root.querySelector('#p-rcpt-btn');
      const rmsg = root.querySelector('#p-rcpt-msg');
      let payload = '';
      const update = () => {
        const total = chosen().reduce((s, v) => s + v.dueCents, 0);
        root.querySelector('#total').textContent = c(total);
        if (!grp) root.querySelector('#pay-title').textContent = tRaw('pay.title', { amount: c(total) });
        if (pixKey) {
          payload = pixPayload({ key: pixKey, amount: total / 100, txid: `KBR${partner.id.replace(/-/g, '').slice(0, 10)}` });
          root.querySelector('#pixqr').innerHTML = total > 0 ? qrSvg(payload) : '';
        }
      };
      form.querySelectorAll('[name=sel]').forEach((b) => { b.onchange = update; });
      update();
      const copy = root.querySelector('#copypix');
      if (copy) {
        copy.onclick = async () => {
          try { await navigator.clipboard.writeText(payload); copy.textContent = tRaw('partner.pay.copied'); } catch { prompt('', payload); }
          // Étape suivante en avant : un seul bouton plein à la fois.
          copy.className = 'btn secondary block'; rcptBtn.className = 'btn block';
        };
      }
      const send = async () => {
        const list = chosen();
        if (!list.length) { notify(tRaw('partner.pay.none')); return; }
        const file = form.receipt.files[0];
        if (!file) { notify(tRaw('partner.pay.err.receipt')); return; }
        sendBtn.disabled = true; rcptBtn.style.pointerEvents = 'none';
        rmsg.className = 'hint'; rmsg.textContent = tRaw('pay.sending');
        try {
          let receipt;
          if (file.type.startsWith('image/')) receipt = { name: file.name, type: 'image/jpeg', data: await photoToJpeg(file, 1400, 0.78) };
          else {
            if (file.size > MAX_RECEIPT) { notify(tRaw('partner.declare.toobig')); sendBtn.disabled = false; rcptBtn.style.pointerEvents = ''; rmsg.textContent = ''; return; }
            receipt = { name: file.name, type: file.type, data: await readFileAsDataUrl(file) };
          }
          const r = await (grp ? store.submitGroupPayment : store.submitPayment)(key, { visitIds: list.map((v) => v.id), method: form.method.value, pixRef: form.pixref.value.trim(), receipt });
          if (!r.ok) { sendBtn.disabled = false; sendBtn.hidden = false; rcptBtn.style.pointerEvents = ''; rmsg.textContent = ''; notify(tRaw(`partner.pay.err.${r.reason}`)); return; }
          ctx.go(`p/${key}`, tRaw('partner.pay.sent', { num: r.num }));
        } catch {
          sendBtn.disabled = false; sendBtn.hidden = false; rcptBtn.style.pointerEvents = ''; rmsg.textContent = '';
          notify(tRaw('err.generic'));
        }
      };
      // v90 : le reçu joint est lu tout de suite : l'ID E2E remplit le champ, le montant est contrôlé.
      form.receipt.addEventListener('change', async () => {
        const file = form.receipt.files[0];
        if (!file) return;
        rcptBtn.textContent = tRaw('pay.receipt.change'); rcptBtn.className = 'btn ghost block';
        const manual = (cls, text) => { rmsg.className = cls; rmsg.textContent = text; sendBtn.hidden = false; };
        if (!file.type.startsWith('image/')) { manual('hint', `${file.name} · ${tRaw('pay.check')}`); return; }
        rmsg.className = 'hint'; rmsg.textContent = tRaw('rc.reading');
        try {
          const r = await readReceiptImage(file);
          if (!r.e2e) { manual('notice warn', tRaw('rc.partner.noe2e')); return; }
          form.pixref.value = r.e2e.e2e;
          const total = chosen().reduce((sum, v) => sum + v.dueCents, 0);
          const got = r.amounts[0];
          if (got != null && got !== total) { manual('notice warn', tRaw('rc.amount.ko', { got: c(got), want: c(total) })); return; }
          rmsg.className = 'notice ok'; rmsg.textContent = tRaw('rc.partner.ok');
          await send();
        } catch { manual('hint', tRaw('pay.check')); }
      });
      form.onsubmit = (e) => { e.preventDefault(); send(); };
      // v198 : QR Pix Asaas : créé pour les passages cochés, puis Kombrio attend l'avis de paiement d'Asaas.
      const go = root.querySelector('#asaas-go');
      if (go) {
        let payId = null; let timer = null; let qrPayload = '';
        const lock = (on) => form.querySelectorAll('[name=sel]').forEach((b) => { b.disabled = on; });
        const watch = () => {
          // v201 : l'iPhone met l'app en pause pendant le paiement dans l'appli bancaire : revérifier dès le retour.
          const back2 = async () => {
            if (!document.body.contains(go)) { document.removeEventListener('visibilitychange', back2); return; }
            if (document.hidden || !payId) return;
            const st = await store.partnerPaymentState(key, payId);
            if (st === 'verified') { clearInterval(timer); ctx.go(`p/${key}`, tRaw('pay.asaas.paid')); }
          };
          document.addEventListener('visibilitychange', back2);
          timer = setInterval(async () => {
            if (!document.body.contains(go)) { clearInterval(timer); return; }
            const st = await store.partnerPaymentState(key, payId);
            if (st === 'verified') { clearInterval(timer); ctx.go(`p/${key}`, tRaw('pay.asaas.paid')); }
            if (st === 'rejected') { clearInterval(timer); ctx.refresh(); }
          }, 5000);
        };
        go.onclick = async () => {
          const list = chosen();
          if (!list.length) { notify(tRaw('partner.pay.none')); return; }
          go.disabled = true; go.textContent = tRaw('pay.asaas.making');
          const r = await store.asaasChargeCreate(key, list.map((v) => v.id)).catch(() => null);
          if (!r || !r.ok || !r.qr) {
            go.disabled = false; go.textContent = tRaw('pay.asaas.btn');
            notify(tRaw(`pay.asaas.err.${r && ['visits', 'tax_id', 'off', 'group'].includes(r.reason) ? r.reason : 'other'}`));
            return;
          }
          payId = r.payment_id; qrPayload = r.qr.payload || '';
          lock(true); go.hidden = true;
          root.querySelector('#asaas-img').src = r.qr.image ? `data:image/png;base64,${r.qr.image}` : '';
          root.querySelector('#asaas-hint').textContent = tRaw('pay.asaas.scan', { amount: c(r.cents) });
          root.querySelector('#asaas-qr').hidden = false;
          watch();
        };
        root.querySelector('#asaas-copy').onclick = async (e) => {
          try { await navigator.clipboard.writeText(qrPayload); e.target.textContent = tRaw('partner.pay.copied'); } catch { prompt('', qrPayload); }
        };
        root.querySelector('#asaas-cancel').onclick = async () => {
          if (!payId || !window.confirm(tRaw('pay.asaas.cancel.q'))) return;
          clearInterval(timer);
          const r = await store.asaasChargeCancel(key, payId).catch(() => null);
          ctx.refresh(r && r.ok ? tRaw('pay.asaas.cancelled') : tRaw('err.generic'), r && r.ok ? 'ok' : 'bad');
        };
      }
    },
  };
}

/* ---------- Relevé mensuel (partenaire et comptable) ---------- */
const monthOf = (iso, tz) => new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit' }).format(new Date(iso));
const monthLabel = (m, lang) => new Intl.DateTimeFormat(locale(lang), { month: 'long', year: 'numeric', timeZone: 'UTC' }).format(new Date(`${m}-15T12:00:00Z`));
const PAID = ['received', 'payout_pending', 'paid'];
const shortMoment = (iso, lang, tz) => new Intl.DateTimeFormat(locale(lang), { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit', timeZone: tz }).format(new Date(iso));

// Corrections après encaissement (contre-écritures) vues par le partenaire.
function adjustmentsCard(adjustments, city, lang, month) {
  const list = month ? adjustments.filter((a) => monthOf(a.createdAt, city.timezone) === month) : adjustments;
  if (!list.length) return '';
  return `<div class="card"><h2>${t('pm.adj.title')}</h2><ul class="list">${list.map((a) => `<li>
      <div class="spread"><b>${esc(store.adjNum(a.num))} · ${esc(store.txNum(a.visitNum))} · ${cents(a.deltaCents, city.currency, lang)}</b>
        <span class="badge ${a.partnerStatus === 'settled' ? 'ok' : 'warn'}">${t(`pm.adj.${a.partnerStatus}`)}</span></div>
      <div class="hint">${fmtMoment(a.createdAt, lang, city.timezone)} · ${esc(a.reason)}</div></li>`).join('')}</ul></div>`;
}

function reportBlock(space0, month, base, accFeat = null) {
  const { partner, city, visits, adjustments = [], payments = [] } = space0;
  const lang = getLang();
  const months = [...new Set([monthOf(new Date().toISOString(), city.timezone), ...visits.map((v) => monthOf(v.at, city.timezone))])].sort().reverse();
  const m = months.includes(month) ? month : months[0];
  const rows = visits.filter((v) => monthOf(v.at, city.timezone) === m).sort((a, b) => a.at.localeCompare(b.at));
  const cur = (n) => cents(n, city.currency, lang);
  const counted = rows.filter((v) => v.status !== 'cancelled');
  const declared = counted.filter((v) => v.declaredCents != null).reduce((s, v) => s + v.declaredCents, 0);
  const paid = counted.filter((v) => PAID.includes(v.status)).reduce((s, v) => s + v.declaredCents, 0);
  const todo = counted.filter((v) => v.status === 'visited').length;
  const pLabel = (v) => tRaw(`pstatus.${{ received: 'paid', payout_pending: 'paid' }[v.status] || v.status}`);
  // v168 : exports (gérant) ou dossier du comptable (lien du relevé), selon l'offre.
  const isAcc = base.startsWith('r/');
  const xlsOk = isAcc ? !accFeat || accFeat.includes('accountant_pack') : canUse(space0, 'exports');
  const pixOk = isAcc ? !accFeat || accFeat.includes('reconciliation') : canUse(space0, 'reconciliation');
  const html = `
    <div class="card">
      <div class="spread">
        <div><h1 style="margin-bottom:2px">${t('report.title')}</h1>
          <div class="hint">${esc(partner.name)}${partner.taxId ? ` · ${t('report.taxid')} ${esc(fmtTaxId(partner.taxId))}` : ''}${partner.area ? ` · ${esc(partner.area)}` : ''}</div></div>
        <select id="month" class="no-print" style="width:auto">${months.map((x) => `<option value="${x}" ${x === m ? 'selected' : ''}>${esc(monthLabel(x, lang))}</option>`).join('')}</select>
      </div>
      <p class="print-only"><b>${esc(monthLabel(m, lang))}</b></p>
      <div class="stats" style="margin-top:12px">
        <div class="stat"><b>${counted.filter(store.isMainVisit).length}</b><span>${t('report.visits')}</span></div>
        <div class="stat"><b>${cur(declared)}</b><span>${t('report.declared')}</span></div>
        <div class="stat"><b>${cur(paid)}</b><span>${t('report.paid')}</span></div>
      </div>
      ${todo ? `<div class="notice">${t('partner.nodeclared', { n: todo })}</div>` : ''}
      ${rows.length ? `<div class="table-wrap"><table>
        <tr><th>${t('report.col.id')}</th><th>${t('report.col.date')}</th><th>${t('report.col.client')}</th><th>${t('report.col.guide')}</th><th>${t('report.col.people')}</th><th>${t('report.col.amount')}</th><th>${t('report.col.status')}</th></tr>
        ${rows.map((v) => `<tr><td style="white-space:nowrap">${esc(store.txNum(v.num))}</td><td style="white-space:nowrap">${shortMoment(v.at, lang, city.timezone)}</td><td>${v.parentVisitId ? '↳ ' : ''}${esc(v.client || '')}</td><td>${roleTag(v)}${esc(v.guideName || '')}</td><td>${v.parentVisitId ? '' : v.peopleServed}</td>
          <td>${v.declaredCents != null ? cur(v.declaredCents) : '—'}</td><td>${statusBadge(v, 'partner')}</td></tr>`).join('')}
        <tr><td colspan="5"><b>${t('report.total')}</b></td><td><b>${cur(declared)}</b></td><td></td></tr>
      </table></div>` : `<p class="hint">${t('report.none')}</p>`}
      <div class="row no-print" style="margin-top:12px">
        ${xlsOk ? `<button type="button" class="btn secondary" id="csv">${t('report.excel')}</button>` : `<span class="hint">🔒 ${t('report.excel')} · ${t('plan.profissional')}</span>`}
        ${pixOk ? `<button type="button" class="btn secondary" id="csv-pix">${t('report.excel.pix')}</button>` : ''}
        <button type="button" class="btn ghost" id="pdf">${t('report.print')}</button>
      </div>
      <p class="hint" style="margin-top:10px">kombrio · ${t('report.generated', { date: fmtDay(new Date().toISOString().slice(0, 10), lang) })}</p>
      <p class="no-print"><a href="#/${base}/../demonstrativo/${m}" data-doc="${m}">${t('doc.open.short')}</a></p>
    </div>
    ${adjustmentsCard(adjustments, city, lang, m)}`;
  const mount = (root, ctx) => {
    const docLink = root.querySelector('[data-doc]');
    // base = « p/<code>/relatorio » (gérant) ou « r/<lien> » (comptable).
    if (docLink) docLink.href = base.startsWith('r/') ? `#/${base}/demonstrativo/${m}` : `#/${base.replace(/\/relatorio$/, '')}/demonstrativo/${m}`;
    root.querySelector('#month').onchange = (e) => ctx.go(`${base}/${e.target.value}`);
    root.querySelector('#pdf').onclick = (e) => pdfButton(e.currentTarget, () => pagePdf(root), `kombrio-relatorio-${month || ''}.pdf`);
    if (xlsOk) root.querySelector('#csv').onclick = () => {
      const num = (n) => (n == null ? '' : (n / 100).toFixed(2).replace('.', ','));
      const cell = (x) => `"${String(x ?? '').replace(/"/g, '""')}"`;
      // v138 (lot D) : colonnes du comptable ajoutées à droite (les 7 premières ne changent pas).
      const head = ['report.col.id', 'report.col.date', 'report.col.client', 'report.col.guide', 'report.col.people', 'report.col.amount', 'report.col.status',
        'report.col.shop', 'report.col.guidecode', 'report.col.ticket', 'report.col.seller', 'report.col.sale', 'report.col.excluded', 'report.col.rate',
        'report.col.fee', 'report.col.due', 'report.col.mode', 'report.col.paynum', 'report.col.paidat'].map((k) => cell(tRaw(k)));
      const pct = (r) => (r == null ? '' : `${String(Math.round(r * 10000) / 100).replace('.', ',')} %`);
      const lines = rows.map((v) => [store.txNum(v.num), shortMoment(v.at, lang, city.timezone), v.client, v.actorRole && (v.parentVisitId || v.actorRole !== 'guide') ? `${v.guideName} (${tRaw(`role.${v.actorRole}`)})` : v.guideName, v.parentVisitId ? '' : v.peopleServed,
        num(v.declaredCents), pLabel(v),
        partner.name, v.guideCode || '', v.extTicket || '', v.extSeller || '', num(v.invoiceCents), num(v.excludedCents), v.perPersonCents != null ? '' : pct(v.rate),
        num(v.feeCents || 0), num(v.dueCents), v.mode === 2 ? tRaw('report.mode.2') : tRaw('report.mode.1'), v.paymentNum ? `nº ${v.paymentNum}` : '', v.paidAt ? shortMoment(v.paidAt, lang, city.timezone) : ''].map(cell));
      lines.push([cell(tRaw('report.total')), '', '', '', '', cell(num(declared)), '', '', '', '', '', '', '', '',
        cell(num(rows.reduce((s, v) => s + (v.feeCents || 0), 0))), cell(num(rows.reduce((s, v) => s + (v.dueCents || 0), 0))), '', '', '']);
      const csv = '﻿' + [head, ...lines].map((r) => r.join(';')).join('\r\n');
      saveText(csv, `kombrio-${partner.name.toLowerCase().replace(/[^a-z0-9]+/g, '-')}-${m}.csv`);   // v208 : dans l'app
    };
    // v138 (lot D) : les Pix envoyés à Kombrio (pour le rapprochement bancaire du comptable), tous mois confondus.
    if (pixOk) root.querySelector('#csv-pix').onclick = () => {
      const num = (n) => (n == null ? '' : (n / 100).toFixed(2).replace('.', ','));
      const cell = (x) => `"${String(x ?? '').replace(/"/g, '""')}"`;
      const head = ['report.pix.num', 'report.pix.sent', 'report.pix.amount', 'report.pix.method', 'report.pix.status', 'report.pix.verified'].map((k) => cell(tRaw(k)));
      const lines = (payments || []).map((y) => [`nº ${y.num}`, y.submittedAt ? shortMoment(y.submittedAt, lang, city.timezone) : '', num(y.cents), y.method || '',
        tRaw(`report.pix.st.${y.status}`), y.verifiedAt ? shortMoment(y.verifiedAt, lang, city.timezone) : ''].map(cell));
      const csv = '\ufeff' + [head, ...lines].map((r) => r.join(';')).join('\r\n');
      saveText(csv, `kombrio-${partner.name.toLowerCase().replace(/[^a-z0-9]+/g, '-')}-pix.csv`);   // v208 : dans l'app
    };
  };
  return { html, mount };
}

// Relevé vu par le partenaire, avec le lien à donner au comptable.
function reportPage(space, month) {
  const { partner, key } = space;
  const base = `p/${key}/relatorio`;
  const block = reportBlock(space, month, base);
  const link = partner.reportToken ? appLink('partner', `r/${partner.reportToken}`) : '';
  return {
    html: `
      <a class="ios-back no-print" href="#/p/${encodeURIComponent(key)}"><span aria-hidden="true">‹</span> ${t('ios.back.home')}</a>
      ${block.html}
      <div class="card no-print">
        <h2>${t('report.share.title')}${tip('report.share.hint')}</h2>
        ${link ? `<input readonly value="${esc(link)}" id="replink" style="margin-bottom:10px">
          <div class="row">
            <button type="button" class="btn" id="copylink">${t('report.share.copy')}</button>
            <a class="btn secondary" target="_blank" rel="noopener" href="https://wa.me/?text=${encodeURIComponent(tRaw('report.share.text', { name: partner.name, link }))}">WhatsApp</a>
            <a class="btn secondary" href="mailto:?subject=${encodeURIComponent(tRaw('report.share.subject', { name: partner.name }))}&body=${encodeURIComponent(tRaw('report.share.text', { name: partner.name, link }))}">E-mail</a>
            <button type="button" class="btn ghost" id="renew">${t('report.share.renew')}</button>
          </div>`
        : `<button type="button" class="btn" id="create">${t('report.share.create')}</button>`}
      </div>`,
    mount(root, ctx) {
      block.mount(root, ctx);
      const create = root.querySelector('#create');
      if (create) create.onclick = async () => { try { await store.renewReportToken(key); ctx.refresh(); } catch { notify(tRaw('err.generic')); } };
      const copy = root.querySelector('#copylink');
      if (copy) copy.onclick = async () => { try { await navigator.clipboard.writeText(link); copy.textContent = tRaw('common.copied'); } catch { prompt('', link); } };
      const renew = root.querySelector('#renew');
      if (renew) confirmTwice(renew, tRaw('report.share.renew.confirm'), async () => { await store.renewReportToken(key); ctx.refresh(); }, tRaw('err.generic'));
    },
  };
}

// Relevé vu par le comptable : lecture seule, à partir de son lien.
export async function reportView([reportToken, month, sub]) {
  const data = reportToken && await store.partnerReport(reportToken);
  if (!data) return notFound('err.report');
  // Document A vu par le comptable : #/r/<lien>/demonstrativo/<AAAA-MM>[.v<n>]
  if (month === 'demonstrativo') return docPage(data, sub, await store.partnerClosings(reportToken), `#/r/${encodeURIComponent(reportToken)}`);
  if (month === 'inss') return inssPage(data.partner, data.city, reportToken, false, `#/r/${encodeURIComponent(reportToken)}`);
  if (month === 'dossie') return dossierView(reportToken, sub, `r/${reportToken}/dossie`, `#/r/${encodeURIComponent(reportToken)}`);   // v171
  const block = reportBlock(data, month, `r/${reportToken}`, await store.reportFeatures(reportToken));
  return { html: `<p class="hint no-print">${t('report.readonly')}</p><p class="no-print"><a class="btn" href="#/r/${encodeURIComponent(reportToken)}/dossie">${t('st.dossier')}</a></p>${block.html}<div class="card no-print"><h2>${t('pinss.card')}${tip('pinss.card.hint')}</h2><a class="btn secondary small" href="#/r/${encodeURIComponent(reportToken)}/inss">${t('pinss.open')}</a></div>`, mount: block.mount };
}

/* ---------- Étape 2 du plan : « Mon mois » en 3 gestes + Document A (v54) ---------- */
const latestOf = (closings, m) => closings.find((k) => String(k.month).slice(0, 7) === m && k.latest);

function monthPage(space, month, closings) {
  const { partner, city, visits, adjustments = [], key } = space;
  const lang = getLang();
  const c = (n) => cents(n, city.currency, lang);
  const base = `#/p/${encodeURIComponent(key)}`;
  const now = monthOf(new Date().toISOString(), city.timezone);
  const months = [...new Set([now, ...visits.map((v) => monthOf(v.at, city.timezone))])].sort().reverse();
  const m = months.includes(month) ? month : months[0];
  const inM = visits.filter((v) => monthOf(v.at, city.timezone) === m && v.status !== 'cancelled');
  const toDeclare = inM.filter((v) => v.status === 'visited');
  const disputed = inM.filter((v) => v.status === 'disputed');
  // Le Pix unique couvre tout ce qui est déclaré et pas encore payé (tous mois confondus), plus les compléments dus.
  const toPay = visits.filter((v) => v.status === 'declared');
  const extra = adjustments.filter((a) => a.partnerStatus === 'extra_due').reduce((s, a) => s + a.deltaCents, 0);
  const payCents = toPay.reduce((s, v) => s + (v.dueCents || 0), 0) + extra;
  const verifying = visits.filter((v) => v.status === 'verifying').reduce((s, v) => s + (v.dueCents || 0), 0);
  const doc = latestOf(closings, m);
  const step = (n, title, ok, body) => `<div class="card"><div class="spread"><h2 style="margin:0">${n}. ${title}</h2>
      <span class="badge ${ok ? 'ok' : 'warn'}">${t(ok ? 'mes.ok' : 'mes.todo')}</span></div>${body}</div>`;
  const html = `<div class="dash-wide">
      <a class="ios-back no-print" href="${base}"><span aria-hidden="true">‹</span> ${t('ios.back.home')}</a>
      <div class="spread"><div><h1 style="margin-bottom:2px">${t('mes.title')}</h1><p class="hint" style="margin:0">${t('mes.hint')}</p></div>
        <select id="mes-month" style="width:auto">${months.map((x) => `<option value="${x}" ${x === m ? 'selected' : ''}>${esc(monthLabel(x, lang))}</option>`).join('')}</select></div>
      ${step(1, t('mes.s1'), !toDeclare.length && !disputed.length, `
        <p>${t('mes.s1.count', { n: inM.filter(store.isMainVisit).length, people: inM.filter(store.isMainVisit).reduce((s, v) => s + v.peopleServed, 0) })}</p>
        ${toDeclare.length ? `<div class="notice warn">${t('mes.s1.todo', { n: toDeclare.length })}</div><a class="btn" href="${base}">${t('mes.s1.go')}</a>` : `<p class="hint">${t('mes.s1.done')}</p>`}
        ${disputed.length ? `<div class="notice bad">${t('mes.s1.disputed', { n: disputed.length })}</div>` : ''}`)}
      ${step(2, t('mes.s2'), payCents <= 0, `
        ${payCents > 0 ? `<div class="stat" style="margin:8px 0"><span>${t('mes.s2.total')}</span><b>${c(payCents)}</b></div>
          <p class="hint">${t('mes.s2.due')}</p>
          <button class="btn" id="mes-pay">${t('mes.s2.go')}</button>`
        : `<p class="hint">${t('mes.s2.nothing')}</p>`}
        ${verifying > 0 ? `<div class="notice">${t('mes.s2.verifying', { amount: c(verifying) })}</div>` : ''}`)}
      ${step(3, t('mes.s3'), !!doc, `
        <div class="spread" style="margin-top:8px"><span><b>${t('doc.a')}</b><br><span class="hint">${doc ? t('mes.s3.doc', { code: doc.doc_code, version: doc.version, date: fmtMoment(doc.created_at, lang, city.timezone) }) : t('mes.s3.nodoc')}</span></span>
          ${doc ? `<a class="btn secondary small" href="${base}/demonstrativo/${m}">${t('doc.open')}</a>` : ''}</div>
        <button class="btn ${doc ? 'ghost' : ''} small" id="mes-close" style="margin-top:8px">${t(doc ? 'mes.s3.update' : 'mes.s3.make')}</button>
        <div class="spread" style="margin-top:14px"><span><b>${t('doc.b')}</b><br><span class="hint">${t('doc.b.soon')}</span></span><span class="badge">${t('doc.b.badge')}</span></div>
        <p class="hint" style="margin-top:12px">${t('mes.s3.accountant')} <a href="${base}/relatorio">${t('report.share.title')}</a></p>`)}
    </div>`;
  return {
    html,
    mount(root, ctx) {
      root.querySelector('#mes-month').onchange = (e) => ctx.go(`p/${key}/mes/${e.target.value}`);
      const pay = root.querySelector('#mes-pay');
      if (pay) pay.onclick = () => {
        try { sessionStorage.setItem('kb-pay-sel', JSON.stringify(toPay.map((v) => v.id))); } catch { /* rien */ }
        ctx.go(`p/${key}/pagar`);
      };
      const close = root.querySelector('#mes-close');
      if (close) close.onclick = async () => {
        close.disabled = true;
        try {
          const r = await store.partnerCloseMonth(key, m);
          if (!r || !r.ok) { close.disabled = false; notify(tRaw('err.generic')); return; }
          ctx.go(`p/${key}/demonstrativo/${m}`, tRaw('mes.s3.saved', { code: r.doc_code }));
        } catch { close.disabled = false; notify(tRaw('err.generic')); }
      };
    },
  };
}

// Document A : « Demonstrativo Consolidado de Comissões e Repasses », lu dans la clôture figée (jamais recalculé à l'écran).
// sel = « AAAA-MM » (dernière version) ou « AAAA-MM.v2 » (une version précise).
function docPage(space, sel, closings, back) {
  const { partner, city } = space;
  const lang = getLang();
  const c = (n) => cents(n ?? 0, city.currency, lang);
  const [m, vtxt] = String(sel || '').split('.v');
  const versions = closings.filter((k) => String(k.month).slice(0, 7) === m);
  const doc = vtxt ? versions.find((k) => String(k.version) === vtxt) : versions.find((k) => k.latest);
  if (!doc) return { html: `<a class="ios-back no-print" href="${back}"><span aria-hidden="true">‹</span> ${t('common.back')}</a><div class="notice">${t('doc.none')}</div>` };
  const T = doc.totals || {};
  const prev = doc.supersedes ? versions.find((k) => k.id === doc.supersedes) : null;
  const pLabel = (st) => tRaw(`pstatus.${{ received: 'paid', payout_pending: 'paid' }[st] || st}`);
  const lines = doc.lines || [];
  const row = (label, val, strong) => `<tr><td>${label}</td><td style="text-align:right">${strong ? `<b>${val}</b>` : val}</td></tr>`;
  const html = `
    <a class="ios-back no-print" href="${back}"><span aria-hidden="true">‹</span> ${t('common.back')}</a>
    <div class="card doc-a">
      <div class="spread"><div><div class="hint">KOMBRIO · ${t('doc.issuer')}</div>
        <h1 style="margin:2px 0">${t('doc.a.title')}</h1>
        <div><b>${esc(doc.doc_code)}</b> · ${t('doc.version', { v: doc.version })}${prev ? ` · ${t('doc.replaces', { code: prev.doc_code })}` : ''}${doc.latest ? '' : ` · <span class="badge bad">${t('doc.superseded')}</span>`}</div></div>
        ${versions.length > 1 ? `<select id="doc-v" class="no-print" style="width:auto">${versions.map((k) => `<option value="${m}.v${k.version}" ${k.id === doc.id ? 'selected' : ''}>${t('doc.version', { v: k.version })}</option>`).join('')}</select>` : ''}</div>
      <div class="table-wrap" style="margin-top:12px"><table>
        ${row(t('doc.period'), esc(monthLabel(m, lang)))}
        ${row(t('doc.partner'), `${esc(partner.name)}${partner.taxId ? ` · ${t('report.taxid')} ${esc(fmtTaxId(partner.taxId))}` : ''}`)}
        ${row(t('doc.issued'), esc(fmtMoment(doc.created_at, lang, city.timezone)))}
      </table></div>
      <h2 style="margin-top:16px">${t('doc.summary')}</h2>
      <div class="table-wrap"><table>
        ${row(t('doc.t.visits'), `${T.visits ?? 0} · ${t('pd.k.people', { n: T.people ?? 0 })}`)}
        ${row(t('doc.t.bills'), c(T.invoice_cents))}
        ${row(t('doc.t.commission'), c(T.commission_cents), true)}
        ${T.fee_cents ? row(t('doc.t.fee'), c(T.fee_cents), true) : ''}
        ${row(t('doc.t.received'), c(T.received_cents))}
        ${row(t('doc.t.guides'), c(T.guide_cents))}
        ${row(t('doc.t.kombrio'), c(T.kombrio_cents))}
        ${T.inss_cents ? row(t('doc.t.inss'), c(T.inss_cents)) : ''}
        ${row(t('doc.t.verifying'), c(T.verifying_cents))}
        ${row(t('doc.t.topay'), c(T.to_pay_cents), true)}
        ${T.adjustments_cents ? row(t('doc.t.adj'), c(T.adjustments_cents)) : ''}
      </table></div>
      ${T.pending_count ? `<div class="notice warn">${t('doc.reserve', { n: T.pending_count })}</div>` : ''}
      <h2 style="margin-top:16px">${t('doc.lines')}</h2>
      ${lines.length ? `<div class="table-wrap"><table>
        <tr><th>${t('report.col.id')}</th><th>${t('report.col.date')}</th><th>${t('report.col.client')}</th><th>${t('report.col.guide')}</th><th>${t('report.col.people')}</th><th>${t('pd.col.bill')}</th><th>${t('doc.col.rate')}</th><th>${t('report.col.amount')}</th><th>${t('report.col.status')}</th></tr>
        ${lines.map((l) => `<tr><td style="white-space:nowrap">${esc(store.visitRef(l))}</td><td style="white-space:nowrap">${esc(fmtDay(String(l.day).slice(0, 10), lang))}</td><td>${esc(l.client || '')}</td><td>${esc(l.guide || '')}</td><td>${l.people ?? ''}</td>
          <td>${l.invoice_cents != null ? c(l.invoice_cents) : '—'}</td><td>${l.per_person_cents != null ? esc(tRaw('rate.per_person', { amount: c(Number(l.per_person_cents)) })) : l.rate != null ? `${Math.round(Number(l.rate) * 100)} %` : '—'}</td><td>${l.commission_cents != null ? c(l.commission_cents) : '—'}${l.fee_cents ? `<br><small>${t('mode2.doc.fee', { fee: c(l.fee_cents) })}</small>` : ''}</td><td>${esc(pLabel(l.status))}</td></tr>`).join('')}
      </table></div>` : `<p class="hint">${t('report.none')}</p>`}
      ${(doc.payments || []).length ? `<h2 style="margin-top:16px">${t('doc.payments')}</h2><div class="table-wrap"><table>
        <tr><th>N°</th><th>${t('common.date')}</th><th>${t('common.amount')}</th><th>Pix</th><th>${t('report.col.status')}</th></tr>
        ${doc.payments.map((y) => `<tr><td>${y.num}</td><td>${esc(fmtMoment(y.submitted_at, lang, city.timezone))}</td><td>${c(y.amount_cents)}</td><td>${esc(y.pix_ref || '')}</td><td>${t(`payment.${y.status}`)}</td></tr>`).join('')}
      </table></div>` : ''}
      ${(doc.adjustments || []).length ? `<h2 style="margin-top:16px">${t('pm.adj.title')}</h2><div class="table-wrap"><table>
        ${doc.adjustments.map((a) => `<tr><td>${esc(store.adjNum(a.num))}</td><td>${esc(store.txNum(a.visit_num))}</td><td>${c(a.delta_cents)}</td><td>${esc(a.reason || '')}</td></tr>`).join('')}
      </table></div>` : ''}
      <p class="hint" style="margin-top:14px"><b>${t('doc.mention')}</b></p>
      <p class="hint">${t('doc.mandate')}</p>
      <p class="hint" style="word-break:break-all">${t('doc.seal')} ${esc(doc.sha256)}</p>
      <div class="row no-print" style="margin-top:12px">
        <button type="button" class="btn" id="doc-pdf">${t('report.print')}</button>
        <button type="button" class="btn secondary" id="doc-csv">${t('report.excel')}</button>
      </div>
    </div>`;
  return {
    html,
    mount(root, ctx) {
      const vs = root.querySelector('#doc-v');
      if (vs) vs.onchange = (e) => { location.hash = `${location.hash.replace(/\/demonstrativo\/.*$/, '')}/demonstrativo/${e.target.value}`; };
      root.querySelector('#doc-pdf').onclick = (e) => pdfButton(e.currentTarget, () => pagePdf(root), 'kombrio-documento.pdf');
      root.querySelector('#doc-csv').onclick = () => {
        const num = (n) => (n == null ? '' : (n / 100).toFixed(2).replace('.', ','));
        const cell = (x) => `"${String(x ?? '').replace(/"/g, '""')}"`;
        const head = [tRaw('report.col.id'), tRaw('report.col.date'), tRaw('report.col.client'), tRaw('report.col.guide'), tRaw('report.col.people'),
          tRaw('pd.col.bill'), tRaw('doc.col.rate'), tRaw('report.col.amount'), tRaw('report.col.status')].map(cell);
        const body = lines.map((l) => [store.visitRef(l), String(l.day).slice(0, 10), l.client, l.guide, l.people, num(l.invoice_cents),
          l.per_person_cents != null ? tRaw('rate.per_person', { amount: (Number(l.per_person_cents) / 100).toFixed(2) }) : l.rate != null ? `${Math.round(Number(l.rate) * 100)}%` : '', num(l.commission_cents), pLabel(l.status)].map(cell));
        const sum = [[tRaw('doc.t.commission'), num(T.commission_cents)], [tRaw('doc.t.fee'), num(T.fee_cents || 0)], [tRaw('doc.t.received'), num(T.received_cents)], [tRaw('doc.t.guides'), num(T.guide_cents)],
          [tRaw('doc.t.kombrio'), num(T.kombrio_cents)], [tRaw('doc.t.inss'), num(T.inss_cents)], [tRaw('doc.t.topay'), num(T.to_pay_cents)]].map(([a, b]) => [cell(a), cell(b)]);
        const csv = '﻿' + [[cell(tRaw('doc.a.title')), cell(doc.doc_code), cell(tRaw('doc.version', { v: doc.version }))], [], head, ...body, [], ...sum, [], [cell(tRaw('doc.mention'))], [cell(`SHA-256 ${doc.sha256}`)]]
          .map((r) => r.join(';')).join('\r\n');
        saveText(csv, `${doc.doc_code}.csv`);   // v208 : dans l'app
      };
    },
  };
}

// Espace de la caisse (QR posé sur la caisse) : relier le téléphone, voir les passages des dernières 24 h et l'offre.
function counterView({ partner, city, visits, key }) {
  const lang = getLang();
  // Les groupes en attente sont déjà dans « Pendentes agora » : ici, seulement ceux déjà lancés.
  const done = visits.filter((v) => store.isMainVisit(v) && !(v.status === 'visited' && Date.now() - new Date(v.at) < 16 * 36e5));
  return {
    html: `
      <div class="spread"><h1>${esc(partner.name)}</h1>${helpButton()}</div>
      <div class="notice ok">${t('counter.ready')}</div>
      ${saleButton(key)}
      ${pendingCard({ city, visits, key })}
      ${offerOn(partner, city) && partner.offerPromoCents ? `<div class="card"><h2>${t('counter.offer')}</h2><div class="offer">${esc(priceLine(partner, (n) => cents(n, city.currency, getLang())))}</div></div>` : ''}
      ${offerOn(partner, city) && partner.offer ? `<div class="card"><h2>${t('counter.offer')}</h2><div class="offer">${esc(partner.offer)}</div><p class="hint" style="margin-top:8px">${t('counter.offer.hint')}</p></div>` : ''}
      <div class="card">
        <h2>${t('counter.today')}</h2>
        ${done.length ? `<ul class="list">${done.map((v) => `<li><div class="spread"><b>${esc(v.client || '?')}</b><span class="hint">${sinceLabel(v.at, lang, city.timezone)}</span></div>
          <div class="hint">${esc(store.visitRef(v))} · ${t('scan.people', { n: v.peopleServed })} · ${t('partner.visit.guide', { guide: v.guideName || '?' })}${v.tableLabel ? ` · ${t('rs.table.short', { n: v.tableLabel })}` : ''}</div>
          ${v.invoiceCents != null ? `<div>${t('rs.bill.done', { bill: cents(v.invoiceCents, city.currency, lang), com: cents(v.declaredCents || 0, city.currency, lang) })}</div>` : ''}</li>`).join('')}</ul>`
          : `<p class="hint">${t('partner.visits.none')}</p>`}
      </div>
      <p class="hint">${t('counter.manager')}</p>
      <p class="hint">${t('partner.linked', { name: partner.name })} <a href="#" id="unlink">${t('partner.unlink')}</a></p>`,
    mount(r, ctx) {
      mountPending(root(), ctx, key);
      mountHelp(root(), { kind: 'partner', send: (topic, msg, vId, urgent) => store.partnerCreateAlert(key, topic, msg, vId, urgent),
        findCode: (c) => visits.find((x) => x.code === c)?.id || null });
      root().querySelector('#unlink').onclick = (e) => {
        e.preventDefault();
        try { localStorage.removeItem(ME_KEY); } catch { /* rien */ }
        location.hash = '';
        notify(tRaw('partner.unlinked'));
      };
    },
  };
}
const root = () => document.getElementById('app');

// v66 : téléphone d'une personne de l'équipe — scan, vente sans QR et passages du jour ; jamais de commission ni de gestion.
function staffView({ partner, city, visits, key, staff, places = [] }) {
  const lang = getLang();
  const c = (n) => cents(n, city.currency, lang);
  const done = visits.filter((v) => store.isMainVisit(v) && !(v.status === 'visited' && Date.now() - new Date(v.at) < 16 * 36e5));
  const me = staff || { name: '', post: 'other' };
  return {
    html: `
      <div class="spread"><div><h1 style="margin-bottom:2px">${esc(partner.name)}</h1>
        <p class="hint" style="margin:0 0 12px">${t('staff.hello', { name: me.name, post: tRaw(`staff.post.${me.post}`) })}</p></div>${helpButton()}</div>
      ${placesHtml(places, key)}<!--bc--><a class="staff-scan" href="#/p/${encodeURIComponent(key)}/conta"><span class="staff-scan-ico"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 8V5.5A1.5 1.5 0 0 1 5.5 4H8M16 4h2.5A1.5 1.5 0 0 1 20 5.5V8M20 16v2.5a1.5 1.5 0 0 1-1.5 1.5H16M8 20H5.5A1.5 1.5 0 0 1 4 18.5V16"/><path d="M4 12h16"/></svg></span>
        <span><b>${t('staff.scan.big')}</b><small>${t('staff.scan.big.hint')}</small></span></a>
      ${installCard('partner')}
      ${pendingCard({ city, visits, key })}
      ${offerOn(partner, city) && partner.offerPromoCents ? `<div class="card"><h2>${t('counter.offer')}</h2><div class="offer">${esc(priceLine(partner, (n) => cents(n, city.currency, getLang())))}</div></div>` : ''}
      ${offerOn(partner, city) && partner.offer ? `<div class="card"><h2>${t('counter.offer')}</h2><div class="offer">${esc(partner.offer)}</div><p class="hint" style="margin-top:8px">${t('counter.offer.hint')}</p></div>` : ''}
      <div class="card">
        <h2>${t('staff.today')}</h2>
        ${done.length ? `<ul class="list">${done.map((v) => `<li><div class="spread"><b>${esc(v.client || '?')}</b><span class="hint">${sinceLabel(v.at, lang, city.timezone)}</span></div>
          <div class="hint">${esc(store.visitRef(v))} · ${t('scan.people', { n: v.peopleServed })} · ${t('partner.visit.guide', { guide: v.guideName || '?' })}${v.tableLabel ? ` · ${t('rs.table.short', { n: v.tableLabel })}` : ''}</div>
          ${v.invoiceCents != null ? `<div class="spread" style="align-items:center"><span>${t('staff.bill.done', { bill: c(v.invoiceCents) })}${v.billStaff ? ` <span class="hint">· ${t('staff.by', { name: v.billStaff })}</span>` : ''}${v.hasPhoto ? ' 📷' : ''}</span>
            ${v.canFix ? `<a class="btn ghost small" href="#/p/${encodeURIComponent(key)}/corrigir/${esc(v.id)}">${t('staff.fix')}</a>` : ''}</div>` : ''}</li>`).join('')}</ul>`
          : `<p class="hint">${t('partner.visits.none')}</p>`}
      </div>
      <p class="hint">${t('staff.manager')}</p>
      <p class="hint">${t('partner.linked', { name: partner.name })} <a href="#" id="unlink">${t('partner.unlink')}</a></p>
      ${appTabs([
        { href: `#/p/${encodeURIComponent(key)}`, label: t('staff.tab.today'), icon: 'today', on: true },
        { href: `#/p/${encodeURIComponent(key)}/conta`, label: t('pd.tab.scan'), icon: 'scan', center: true },
        { href: '#', label: t('staff.tab.help'), icon: 'help', attrs: 'data-help-open=""' }])}`,
    mount(r, ctx) {
      mountPending(root(), ctx, key);
      mountInstallCard(root());
      mountHelp(root(), { kind: 'partner', send: (topic, msg, vId, urgent) => store.partnerCreateAlert(key, topic, msg, vId, urgent),
        findCode: (code) => visits.find((x) => x.code === code)?.id || null });
      root().querySelector('#unlink').onclick = (e) => {
        e.preventDefault();
        if (!confirm(tRaw('staff.unlink.confirm'))) return;
        const rest = dropPlace(key);
        location.hash = rest.length ? `#/p/${encodeURIComponent(rest[0])}` : '';
        notify(tRaw('partner.unlinked'));
      };
    },
  };
}

// v66 : onglet « Equipe » du gérant — ajouter une personne (lien + QR + code, 24 h), renvoyer un lien, retirer ; ancien QR caisse.
const TEAM_POSTS = ['reception', 'waiter', 'cashier', 'other'];
function teamHtml({ partner, city, team = [] }) {
  const lang = getLang();
  const invite = (m) => {
    const link = appLink('partner', `equipe/${m.invite.enroll_token}`);
    const msg = tRaw('team.wa', { name: m.name, partner: partner.name, link, code: m.invite.code });
    return `<div class="team-invite">
      <div class="qr">${qrSvg(link)}</div>
      <div><p style="margin:0 0 4px">${t('team.invite.scan')}</p>
        <p style="margin:0 0 4px">${t('team.invite.code', { code: m.invite.code })}</p>
        <p class="hint" style="margin:0 0 8px">${t('team.invite.until', { at: fmtMoment(m.invite.expires, lang, city.timezone) })}</p>
        <div class="row" style="gap:6px"><a class="btn small" href="https://wa.me/?text=${encodeURIComponent(msg)}" target="_blank" rel="noopener">${t('team.invite.wa')}</a>
          <button type="button" class="btn ghost small" data-copy="${esc(link)}">${t('team.invite.copy')}</button></div></div></div>`;
  };
  const state = (m) => (m.revoked_at ? `<span class="badge">${t('team.st.revoked')}</span>`
    : m.paused ? `<span class="badge warn">${t('team.st.paused')}</span>` : m.active ? `<span class="badge ok">${t('team.st.active')}</span>` : `<span class="badge warn">${t('team.st.waiting')}</span>`);
  const line = (m) => `<li${m.revoked_at ? ' style="opacity:.6"' : ''}>
      <div class="spread"><span><b>${esc(m.name)}</b> <span class="hint">· ${t(`staff.post.${m.post}`)}</span></span>${state(m)}</div>
      <div class="hint">${m.revoked_at ? t('team.revoked.at', { at: fmtMoment(m.revoked_at, lang, city.timezone) })
        : `${m.last_seen ? t('team.seen', { at: fmtMoment(m.last_seen, lang, city.timezone) }) : t('team.seen.never')} · ${t('team.today', { scans: m.scans_today, bills: m.bills_today })}`}</div>
      ${m.granted && !m.revoked_at ? `<div class="hint">${t('team.granted', { shop: m.home || '' })}</div>` : ''}
      ${!m.revoked_at && m.invite ? invite(m) : ''}
      ${m.revoked_at ? '' : `<div class="row" style="gap:6px;margin-top:6px">
        ${m.paused ? `<button type="button" class="btn small" data-react="${esc(m.id)}">${t('team.react')}</button>` : ''}
        ${m.granted ? '' : `<button type="button" class="btn ghost small" data-reinvite="${esc(m.id)}">${t(m.active ? 'team.newphone' : 'team.newlink')}</button>`}
        <button type="button" class="btn ghost small" data-revoke="${esc(m.id)}" data-name="${esc(m.name)}">${t('team.revoke')}</button></div>`}
    </li>`;
  return `<div class="pd-cols"><div class="pd-side">
      <form class="card" id="team-add">
        <h2>${t('team.add')}</h2>
        <p class="hint">${t('team.add.hint')}</p>
        <div class="grid2">
          <div class="field"><label for="tm-name">${t('team.name')}</label><input id="tm-name" name="name" required maxlength="60" autocomplete="off"></div>
          <div class="field"><label for="tm-post">${t('team.post')}</label><select id="tm-post" name="post">${TEAM_POSTS.map((k) => `<option value="${k}">${t(`staff.post.${k}`)}</option>`).join('')}</select></div>
        </div>
        <button class="btn">${t('team.add.button')}</button>
      </form>
      <div class="card"><h2>${t('team.list')}${tip('tip.p.team')}</h2>
        ${team.length ? `<ul class="list">${team.map(line).join('')}</ul>` : `<p class="hint">${t('team.none')}</p>`}</div>
    </div><div class="pd-side">
      <div class="card"><h2>${t('team.sees.title')}</h2>
        <ul class="team-rules"><li>✓ ${t('team.sees.1')}</li><li>✓ ${t('team.sees.2')}</li><li>✓ ${t('team.sees.3')}</li>
          <li>✗ ${t('team.sees.4')}</li><li>✗ ${t('team.sees.5')}</li></ul>
        <p class="hint">${t('team.sees.rules')}</p>
        <p style="margin:10px 0 0"><a href="../demo/caixa.html?lang=${getLang()}" target="_blank" rel="noopener">${t('cx.link')}</a><br><span class="hint">${t('cx.hint')}</span></p></div>
      <div class="card"><h2>${t('team.photo.title')}</h2>
        <p>${partner.staffPhotoRequired ? t('team.photo.on') : t('team.photo.off')}</p>
        <p class="hint">${t('team.photo.hint')}</p>
        <button type="button" class="btn ${partner.staffPhotoRequired ? 'ghost' : 'secondary'} small" id="team-photo" data-on="${partner.staffPhotoRequired ? '1' : ''}">${t(partner.staffPhotoRequired ? 'team.photo.cut' : 'team.photo.restore')}</button></div>
      <div class="card"><h2>${t('team.lower.title')}</h2>
        <p>${partner.staffCanLower ? t('team.lower.on') : t('team.lower.off')}</p>
        <p class="hint">${t('team.lower.hint')}</p>
        <button type="button" class="btn ${partner.staffCanLower ? 'ghost' : 'secondary'} small" id="team-lower" data-on="${partner.staffCanLower ? '1' : ''}">${t(partner.staffCanLower ? 'team.lower.cut' : 'team.lower.allow')}</button></div>
      <div class="card"><h2>${t('team.counter.title')}</h2>
        <p>${partner.counterEnabled ? t('team.counter.on') : t('team.counter.off')}</p>
        <p class="hint">${t('team.counter.hint')}</p>
        <button type="button" class="btn ${partner.counterEnabled ? 'ghost' : 'secondary'} small" id="team-counter" data-on="${partner.counterEnabled ? '1' : ''}">${t(partner.counterEnabled ? 'team.counter.cut' : 'team.counter.restore')}</button></div>
    </div></div>`;
}
function mountTeam(r, ctx, key) {
  const rt = root();
  const f = rt.querySelector('#team-add');
  if (f) f.onsubmit = async (e) => {
    e.preventDefault();
    const b = f.querySelector('button'); b.disabled = true;
    try {
      const res = await store.staffInvite(key, f.name.value.trim(), f.post.value);
      if (!res || !res.ok) { b.disabled = false; notify(tRaw(['name', 'full'].includes(res && res.reason) ? `team.err.${res.reason}` : 'err.generic')); return; }
      ctx.refresh(tRaw('team.added', { name: f.name.value.trim() }));
    } catch { b.disabled = false; notify(tRaw('err.generic')); }
  };
  rt.querySelectorAll('[data-reinvite]').forEach((b) => { b.onclick = async () => {
    b.disabled = true;
    try { const res = await store.staffReinvite(key, b.dataset.reinvite); if (!res || !res.ok) throw new Error(); ctx.refresh(tRaw('team.link.new')); }
    catch { b.disabled = false; notify(tRaw('err.generic')); }
  }; });
  rt.querySelectorAll('[data-react]').forEach((b) => { b.onclick = async () => {
    b.disabled = true;
    try { const res = await store.staffReactivate(key, b.dataset.react); if (!res || !res.ok) throw new Error(); ctx.refresh(tRaw('team.reacted')); }
    catch { b.disabled = false; notify(tRaw('err.generic')); }
  }; });
  rt.querySelectorAll('[data-revoke]').forEach((b) => { b.onclick = async () => {
    if (!confirm(tRaw('team.revoke.confirm', { name: b.dataset.name }))) return;
    b.disabled = true;
    try { const res = await store.staffRevoke(key, b.dataset.revoke); if (!res || !res.ok) throw new Error(); ctx.refresh(tRaw('team.revoked', { name: b.dataset.name })); }
    catch { b.disabled = false; notify(tRaw('err.generic')); }
  }; });
  rt.querySelectorAll('[data-copy]').forEach((b) => { b.onclick = async () => {
    try { await navigator.clipboard.writeText(b.dataset.copy); notify(tRaw('team.copied')); } catch { prompt('', b.dataset.copy); }
  }; });
  const pb = rt.querySelector('#team-photo');
  if (pb) pb.onclick = async () => {
    const on = !!pb.dataset.on;
    pb.disabled = true;
    try { if (!(await store.partnerSetStaffPhoto(key, !on))) throw new Error(); ctx.refresh(tRaw(on ? 'team.photo.cut.done' : 'team.photo.restore.done')); }
    catch { pb.disabled = false; notify(tRaw('err.generic')); }
  };
  const lb = rt.querySelector('#team-lower');   // v228
  if (lb) lb.onclick = async () => {
    const on = !!lb.dataset.on;
    lb.disabled = true;
    try { if (!(await store.partnerSetStaffLower(key, !on))) throw new Error(); ctx.refresh(tRaw(on ? 'team.lower.cut.done' : 'team.lower.allow.done')); }
    catch { lb.disabled = false; notify(tRaw('err.generic')); }
  };
  const cb = rt.querySelector('#team-counter');
  if (cb) cb.onclick = async () => {
    const on = !!cb.dataset.on;
    if (on && !confirm(tRaw('team.counter.confirm'))) return;
    cb.disabled = true;
    try { if (!(await store.partnerSetCounter(key, !on))) throw new Error(); ctx.refresh(tRaw(on ? 'team.counter.cut.done' : 'team.counter.restore.done')); }
    catch { cb.disabled = false; notify(tRaw('err.generic')); }
  };
}

// v120 : lien d'invitation « Minha empresa » (#/grupo/CODE).
export const companyInviteRoute = (params, ctx) => groupInviteView(params, ctx, ME_KEY);

// v67 : QR « Guia + grupo » lu par l'appareil photo du téléphone : la fiche s'ouvre avec le guide et le groupe.
export async function groupQrView([tok = ''], ctx) {
  let me = null;
  try { me = localStorage.getItem(ME_KEY); } catch { /* rien */ }
  if (me && tok) return { html: '', mount: () => ctx.replace(`p/${me}/conta/${tok}`) };
  return { html: `<div class="notice warn">${t('bill.gg.nophone')}</div><p><a class="btn" href="#/">${t('pm.title')}</a></p>` };
}

// v66 : inscription du téléphone d'une personne de l'équipe — par le lien (#/equipe/E-…) ou avec le code à 6 chiffres.
export async function staffEnrollView([ref = ''], ctx) {
  let failed = false;
  if (ref) {
    const r = await store.staffEnroll(ref).catch(() => null);
    if (r && r.ok) {
      addPlace(r.token);
      return { html: '', mount: () => ctx.replace(`p/${r.token}`, tRaw('team.enroll.ok', { name: r.name, partner: r.partner })) };
    }
    failed = r && r.reason === 'busy' ? 'busy' : 'invalid';
  }
  return {
    html: `<a class="ios-back no-print" href="#/"><span aria-hidden="true">‹</span> ${t('pm.title')}</a>
      ${failed ? `<div class="notice bad">${t(`team.enroll.${failed}`)}</div>` : ''}
      <form class="card" id="enroll">
        <h1>${t('team.enroll.title')}</h1>
        <p class="hint">${t('team.enroll.hint')}</p>
        <div class="field"><label for="en-code">${t('team.enroll.code')}</label>
          <input id="en-code" name="code" required inputmode="numeric" pattern="[0-9]{6}" maxlength="6" autocomplete="one-time-code" class="rs-big" placeholder="000000"></div>
        <button class="btn block">${t('team.enroll.button')}</button>
      </form>`,
    mount(rt) {
      const f = rt.querySelector('#enroll');
      f.onsubmit = async (e) => {
        e.preventDefault();
        const code = f.code.value.replace(/\D/g, '');
        if (code.length !== 6) { notify(tRaw('team.enroll.invalid')); return; }
        const b = f.querySelector('button'); b.disabled = true;
        const r = await store.staffEnroll(code).catch(() => null);
        if (!r || !r.ok) { b.disabled = false; notify(tRaw(r && r.reason === 'busy' ? 'team.enroll.busy' : 'team.enroll.invalid')); return; }
        addPlace(r.token);
        ctx.replace(`p/${r.token}`, tRaw('team.enroll.ok', { name: r.name, partner: r.partner }));
      };
    },
  };
}

// Conditions générales du partenaire (brouillon v1, à faire relire par un avocat avant le pilote).
export async function termsView() {
  // Le texte vient de la base (v41) : c'est exactement celui dont l'empreinte est gardée à l'acceptation.
  const tx = await store.termsText('partner', TERMS_VERSION).catch(() => null);
  return {
    html: `<article class="card terms">
      <h1>Termos de uso · Parceiro Kombrio</h1>
      <p class="hint">Versão ${esc(TERMS_VERSION)}</p>
      ${tx && tx.body ? tx.body : `<div class="notice bad">${t('err.generic')}</div>`}
      <p class="hint" style="margin-top:16px">Kombrio · Rio de Janeiro · contato@kombrio.com.br · <a href="${appLink('client', 'privacidade')}" target="_blank" rel="noopener">${t('privacy.link')}</a></p>
      ${tx && tx.sha256 ? `<p class="hint" style="word-break:break-all">${t('terms.sha', { sha: tx.sha256 })}</p>` : ''}
    </article>`,
  };
}

/* ---------- INSS des guides (v84, script 049) : ce que Kombrio retient et déclare au nom du partenaire ---------- */
// Le gérant (isManager) choisit qui déclare ; le comptable (lien du relevé) voit la même chose, en lecture seule.
async function inssPage(partner, city, token, isManager, back) {
  const lang = getLang();
  const d = await store.partnerInss(token);
  if (!d) return { html: `<a class="ios-back no-print" href="${back}"><span aria-hidden="true">‹</span> ${t('common.back')}</a><div class="notice warn">${t('pinss.none')}</div>` };
  const decls = d.declarations || [];
  const rule = (d.rules || []).find((r) => !r.valid_to) || (d.rules || [])[0];
  const brl = (n) => cents(Number(n) || 0, city.currency, lang);
  const who = `<div class="card"><h2>${t('pinss.who')}</h2>
      <p>${t(`pinss.who.${d.filing}`)}</p>
      ${d.filing === 'kombrio' ? `<p class="hint">${d.procuracao_at ? t('pinss.proc.on', { date: fmtDay(d.procuracao_at, lang) }) : t('pinss.proc.howto')}</p>` : `<p class="hint">${t('pinss.accountant.howto')}</p>`}
      ${!d.tax_id ? `<div class="notice warn">${t('pinss.taxid')}</div>` : ''}
      ${isManager ? `<form id="pinss-mode" class="row" style="gap:8px;align-items:flex-end;flex-wrap:wrap">
        <div class="field" style="margin:0"><label>${t('pinss.who.choose')}</label><select name="mode">
          <option value="kombrio"${d.filing === 'kombrio' ? ' selected' : ''}>${t('pinss.mode.kombrio')}</option>
          <option value="accountant"${d.filing === 'accountant' ? ' selected' : ''}>${t('pinss.mode.accountant')}</option></select></div>
        <button class="btn small secondary">${t('common.save')}</button></form>` : ''}</div>`;
  const rates = `<div class="card"><h2>${t('pinss.rates')}</h2>
      ${rule ? `<p>${t('pinss.rate.now', { rate: Math.round(Number(rule.rate) * 10000) / 100, ceiling: rule.ceiling_cents ? brl(rule.ceiling_cents) : '—', from: fmtDay(rule.valid_from, lang) })}</p>` : ''}
      <div class="table-wrap"><table><tr><th>${t('pinss.rate')}</th><th>${t('pinss.ceiling')}</th><th>${t('pinss.period')}</th><th>${t('pinss.source')}</th></tr>
      ${(d.rules || []).map((r) => `<tr><td>${Math.round(Number(r.rate) * 10000) / 100} %</td><td>${r.ceiling_cents ? brl(r.ceiling_cents) : '—'}</td>
        <td>${fmtDay(r.valid_from, lang)} → ${r.valid_to ? fmtDay(r.valid_to, lang) : '…'}</td><td>${esc(r.source || '—')}</td></tr>`).join('')}</table></div>
      <p class="hint">${t('pinss.rates.hint')}</p></div>`;
  const pending = (d.pending || []).length ? `<div class="card"><h2>${t('pinss.pending')}</h2><ul class="list">${d.pending.map((x) => `<li>
      <div class="spread"><b>${esc(longMonth(x.month, lang))}</b><span>${inssBadge('none')} <b>${brl(x.inss_cents)}</b></span></div>
      <div class="hint">${t('pinss.pending.line', { n: x.guides, gross: brl(x.gross_cents), dctf: fmtDay(x.dctf_due, lang), darf: fmtDay(x.darf_due, lang) })}</div></li>`).join('')}</ul></div>` : '';
  const list = `<div class="card"><div class="spread"><h2 style="margin:0">${t('pinss.decls')}</h2>
      ${decls.length ? `<button class="btn small ghost" id="pinss-csv">${t('inss.csv')}</button>` : ''}</div>
      ${decls.length ? `<ul class="list">${decls.map((x) => `<li>
        <div class="spread"><b>${esc(longMonth(x.month, lang))} · ${esc(x.doc_code)}</b><span>${inssBadge(x.status, x.gap)} <b>${brl(x.inss_cents)}</b></span></div>
        <div class="hint">${t('inss.dues', { dctf: fmtDay(x.dctf_due, lang), darf: fmtDay(x.darf_due, lang) })} · ${t(`inss.filing.${x.filing}`)}</div>
        ${inssTimeline(x, lang, city.timezone)}
        <div class="row" style="gap:6px">${x.has_pdf ? `<button class="btn ghost small" data-file="${esc(x.id)}" data-kind="darf">${t('inss.file.darf')}</button>` : ''}
          ${x.has_proof ? `<button class="btn ghost small" data-file="${esc(x.id)}" data-kind="proof">${t('inss.file.proof')}</button>` : ''}</div>
        <details style="margin-top:6px"><summary>${t('inss.lines.title')}</summary>${inssLinesTable(x, lang)}</details></li>`).join('')}</ul>`
        : `<p class="hint">${t('pinss.decls.none')}</p>`}</div>`;
  return {
    html: `<a class="ios-back no-print" href="${back}"><span aria-hidden="true">‹</span> ${t('common.back')}</a><h1>${t('pinss.title')}</h1>
      <p class="hint">${t('pinss.intro', { name: esc(partner.name) })}</p>${who}${pending}${list}${rates}`,
    mount(root, ctx) {
      const f = root.querySelector('#pinss-mode');
      if (f) f.onsubmit = async (e) => {
        e.preventDefault();
        try { const r = await store.partnerSetInssFiling(token, f.mode.value); if (!r || !r.ok) throw new Error('x'); ctx.refresh(tRaw('common.saved')); }
        catch { notify(tRaw('err.generic')); }
      };
      const csv = root.querySelector('#pinss-csv');
      if (csv) csv.onclick = () => downloadText(inssCsv(decls), `kombrio-inss-${partner.name.toLowerCase().replace(/[^a-z0-9]+/g, '-')}.csv`);
      root.querySelectorAll('[data-file]').forEach((b) => { b.onclick = async () => {
        const src = await store.inssFile(token, b.dataset.file, b.dataset.kind).catch(() => null);
        if (src) openDataUrl(src); else notify(tRaw('err.generic'));
      }; });
    },
  };
}

// v159 : « 5 % da comissão » à côté des frais d'un passage (plafond du mois atteint : on le dit au lieu du taux).
function pctTxt(rate, lang) { return (Math.round(rate * 10000) / 100).toLocaleString(lang === 'fr' ? 'fr-FR' : 'pt-BR'); }
function feeTxt(v, c, lang, k) {
  const p = { com: c(v.declaredCents), fee: c(v.feeCents) };
  if (v.feeRate == null) return t(k, { ...p, how: '' });
  const full = Math.abs(v.feeCents - Math.round(v.declaredCents * v.feeRate)) <= 1;
  return t(k, { ...p, how: ` (${full ? tRaw('m2.terms.rate', { rate: pctTxt(v.feeRate, lang) }) : tRaw('mode2.cap')})` });
}
// v160 : gratuité des frais Kombrio (en attente, en cours, derniers jours). Terminée : rien.
function trialHtml(x, lang) {
  if (!x || x.state === 'ended') return '';
  if (x.state === 'waiting') return `<div class="notice" style="margin-bottom:10px">${t('trial.waiting', { n: x.days, date: fmtDay(x.activateBy, lang) })}</div>`;
  return `<div class="notice" style="margin-bottom:10px">${t(x.left <= 7 ? 'trial.last' : 'trial.active', { date: fmtDay(x.until, lang), n: x.left })}</div>`;
}

// v164 : « Mes lieux » — les établissements gardés par ce téléphone (clés S-…), pour le personnel.
const PLACES_KEY = 'kombrio-places', HERE_KEY = 'kombrio-here';
const isStaffKey = (k) => String(k || '').startsWith('S-');
function readPlaces() {
  let l = [];
  try { l = JSON.parse(localStorage.getItem(PLACES_KEY) || '[]'); } catch { /* rien */ }
  let me = null;
  try { me = localStorage.getItem(ME_KEY); } catch { /* rien */ }
  l = (Array.isArray(l) ? l : []).filter(isStaffKey);
  if (isStaffKey(me) && !l.includes(me)) l.push(me);   // téléphone relié avant la v164
  return l.slice(-40);
}
function writePlaces(l) { try { localStorage.setItem(PLACES_KEY, JSON.stringify(l)); } catch { /* rien */ } }
function addPlace(tok) {
  const l = readPlaces();
  if (isStaffKey(tok) && !l.includes(tok)) l.push(tok);
  writePlaces(l);
  try { localStorage.setItem(ME_KEY, tok); } catch { /* rien */ }
}
function dropPlace(tok) {
  const l = readPlaces().filter((x) => x !== tok);
  writePlaces(l);
  try { if (l.length) localStorage.setItem(ME_KEY, l[0]); else localStorage.removeItem(ME_KEY); } catch { /* rien */ }
  return l;
}
// Liste à jour depuis la base (retirés enlevés, lojas ajoutées par le responsável). Hors ligne : rien ne change.
async function syncPlaces(current) {
  const known = readPlaces();
  if (!known.includes(current)) known.push(current);
  const list = await store.staffPlaces(known, current);
  if (!list) return [];
  writePlaces(list.map((x) => x.token));
  return list;
}
const dayIn = (tz) => new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
function hereToday(tok, tz) { try { return localStorage.getItem(HERE_KEY) === `${dayIn(tz)}|${tok}`; } catch { return true; } }
function placesHtml(places, key) {
  const others = places.filter((x) => x.token !== key);
  if (!others.length) return '';
  return `<details class="card"><summary><b>${t('places.change')}</b> <span class="hint">· ${t('places.n', { n: places.length })}</span></summary>
    <ul class="list" style="margin-top:8px">${others.map((x) => `<li class="spread"><span><b>${esc(x.partner)}</b>${x.area ? ` <span class="hint">· ${esc(x.area)}</span>` : ''}</span>
      ${x.paused ? `<span class="badge warn">${t('team.st.paused')}</span>` : `<a class="btn small secondary" href="#/p/${encodeURIComponent(x.token)}">${t('places.go')}</a>`}</li>`).join('')}</ul></details>`;
}
// Une fois par jour et à chaque changement de lieu : la personne confirme l'établissement (une vente va toujours à celui-ci).
function hereGate(space, [token, action, visitId]) {
  const rest = [action, visitId].filter(Boolean).map(encodeURIComponent).join('/');
  return {
    html: `<div class="card" style="text-align:center"><p class="hint" style="margin:0">${t('here.ask')}</p>
        <h1 style="margin:6px 0 4px">${esc(space.partner.name)}</h1>${space.partner.area ? `<p class="hint">${esc(space.partner.area)}</p>` : ''}
        <button type="button" class="btn block" id="here-yes">${t('here.yes')}</button>
        <p class="hint" style="margin:12px 0 0">${t((space.places || []).length > 1 ? 'here.other' : 'here.other.one')}</p></div>
      ${placesHtml(space.places || [], token).replace('<details class="card">', '<details class="card" open>')}`,
    mount(r, ctx) {
      r.querySelector('#here-yes').onclick = () => {
        try { localStorage.setItem(HERE_KEY, `${dayIn(space.city.timezone)}|${token}`); } catch { /* rien */ }
        ctx.refresh();
      };
      if (rest) r.querySelectorAll('a[href^="#/p/S-"]').forEach((a) => { if (action === 'conta') a.href += `/${rest}`; });
    },
  };
}
// Clé du personnel refusée : en pause (le gérant réactive) ou retirée ; les autres lieux restent accessibles.
async function staffNoAccess(token) {
  const list = await store.staffPlaces([...new Set([...readPlaces(), token])], null);
  if (!list) return { html: `<div class="notice warn">${t('places.offline')}</div>` };
  const mine = list.find((x) => x.token === token);
  writePlaces(list.map((x) => x.token));
  const open = list.filter((x) => !x.paused);
  try { if (!mine && localStorage.getItem(ME_KEY) === token) { if (open.length) localStorage.setItem(ME_KEY, open[0].token); else localStorage.removeItem(ME_KEY); } } catch { /* rien */ }
  return { html: `<div class="notice warn">${mine ? t('places.paused', { name: mine.partner }) : t('places.removed')}</div>${placesHtml(list, token).replace('<details class="card">', '<details class="card" open>')}
    ${list.length || mine ? '' : `<p><a class="btn" href="#/">${t('pm.title')}</a></p>`}` };
}
// v168 : page d'une fonction fermée.
function lockPage(space, title, back, backLabel, plan) {
  return { html: `<a class="ios-back no-print" href="#/p/${encodeURIComponent(space.key)}/${back}"><span aria-hidden="true">‹</span> ${t(backLabel)}</a>${lockHtml(space, title, plan)}` };
}
