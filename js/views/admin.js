// Administration (français, passable en portugais) : validations, paiements, reversements, partenaires, villes.
// Accès réservé au compte qui a le rôle « admin » dans la base (le tout premier créé ici).
import { t, tRaw, getLang, LANGS } from '../i18n.js';
import { esc, money, cents, parseCents, fmtMoment, fmtDay, qrSvg, appLink, notify, confirmTwice, validTaxId, fmtTaxId, onlyDigits, phoneField, phoneValue } from '../util.js';
import { releveAdmin } from './admin-releve.js';
import { payoutVisitsTable } from './payout-statement.js';   // v219 : relevé d'un virement ligne par ligne
import * as store from '../store.js';
import { loadLeaflet, RIO, osmTiles } from '../map.js';   // v247
import { receiptZone, mountReceipts } from '../receipt.js';
import { forgotLink, mountForgot, resetView, statusBadge, lastMonths, shortMonth, monthKeyOf, barChart, tip } from './shared.js';
import { maskTaxId, photoToJpeg, fmtCadastur, maskCadastur, cadasturLink, waLink, waText, maskPixTyped } from '../util.js';
import { topicLabel, alertStatus } from './help.js';
import { alertHtml, alertRule } from '../alert-text.js';
import { GUIDE_TERMS_VERSION } from './guide.js';
import { TERMS_VERSION } from './partner.js';
import { inssAdmin } from './admin-inss.js';
import { agendaAdmin, agendaTodo, isMine } from './admin-agenda.js';
import { trendsAdmin } from './admin-trends.js';
import { originsAdmin } from './admin-origins.js';
import { recosAdmin } from './admin-recos.js';   // v216
import { evolutionAdmin } from './admin-evolution.js';   // v223
import { optimAdmin, reviewsCard } from './admin-optim.js';
import { filingsAdmin } from './admin-filings.js';
import { calmMoneyIn, calmNetwork, calmSettings, dateRow, daysTo, fold, heroHtml, mountDone, calmHome, calmDocs, calmDates, calmMoney, calmCompany } from './admin-calm.js';
import { proofsAdmin } from './admin-proofs.js';
import { watchAdmin } from './admin-watch.js';
import { billingAdmin, saveFile } from './admin-billing.js';
import { simplesAdmin } from './admin-simples.js';
import { companyAdmin, vaultAdmin, rulesAdmin, dteAdmin } from './admin-company.js';
import { bankBadge, bankImportHtml, mountBankImport, confirmWithBank } from './pix-check.js';
import { accountantsAdmin } from './accountants.js';
import { avisosAdmin } from './admin-avisos.js';
import { contadorInviteView, contadorView, contadoresAdmin } from './contador.js';
import { comptaAdmin } from './admin-compta.js';
import { plansAdmin } from './admin-plans.js';

import { TABS, PRIORITY, adminShell, mountAdminShell, foldCards } from './admin-nav.js';
import { openFile } from '../fileview.js';   // v208
import { pagePdf, pdfButton } from '../pdf.js';   // v242 : vrais PDF (l'impression ne marche pas dans l'app iPhone)

// v201 : retour sur l'Admin après 15 s ailleurs (banque, Asaas, Authenticator) : les écrans d'argent se rechargent seuls,
// sauf si une saisie est en cours (champ actif ou modifié). Plus besoin de fermer l'app pour voir le nouvel état.
const AUTO_TABS = ['dashboard', 'alertas', 'dinheiro', 'payments', 'payouts', 'transactions', 'pix'];
let autoCtx = null; let hiddenAt = 0;
document.addEventListener('visibilitychange', () => {
  if (document.hidden) { hiddenAt = Date.now(); return; }
  if (!autoCtx || !hiddenAt || Date.now() - hiddenAt < 15000) return;
  const main = document.querySelector('main');
  if (!main) return;
  const fields = [...main.querySelectorAll('input:not([type=checkbox]):not([type=radio]):not([type=hidden]):not([type=search]), textarea, select')];
  const busy = fields.some((el) => el === document.activeElement || (el.tagName === 'SELECT' ? [...el.options].some((o) => o.selected !== o.defaultSelected) : el.value !== el.defaultValue));
  if (!busy) autoCtx.refresh();
});

export async function adminView([tab = 'dashboard', ...rest]) {
  autoCtx = null;
  if (store.inRecovery() && await store.hasSession()) return resetView();
  // v150 : lien d'invitation du comptable de la LTDA (sans compte).
  if (tab === 'contador' && rest[0]) return contadorInviteView(rest[0]);
  const me = await store.currentAdmin();
  if (!me) return loginView();
  // v150 : le comptable de la LTDA n'a que son module, en lecture seule (la base refuse tout le reste).
  if (me.role === 'contador') return contadorView(tab === 'dashboard' ? [] : [tab, ...rest], me, mountLogout);
  if (!me.isAdmin) {
    return {
      html: `<div class="notice bad">${t('admin.notadmin', { email: me.email })}</div>
        <button class="btn ghost" id="logout">${t('common.logout')}</button>`,
      mount: mountLogout,
    };
  }
  // v199 : double authentification. Activée : le code est demandé à chaque connexion. Pas encore : bandeau pour l'activer.
  const mfa = await store.mfaState().catch(() => ({ on: false, ok: false }));
  if (mfa.on && !mfa.ok) return mfaCodeView();
  if (tab === 'mfa') return mfaEnrollView(mfa);
  if (!TABS.includes(tab)) tab = 'dashboard';
  const data = await loadAll();
  const todo = todoCounts(data);
  data.todo = todo;
  data.rest = rest;   // v152 : sous-pages (#/compta/banque…)
  const view = await ({ releve: releveAdmin, dinheiro: calmMoneyIn, rede: calmNetwork, ajustes: calmSettings, dashboard, agenda: agendaAdmin, avisos: avisosAdmin, trends: trendsAdmin, origins: originsAdmin, recos: recosAdmin, evolucao: evolutionAdmin, societe: calmHome, documentos: calmDocs, prazos: calmDates, financas: calmMoney, empresa: calmCompany, pilotage: companyAdmin, simples: simplesAdmin, factures: billingAdmin, declaracoes: filingsAdmin, veille: watchAdmin, provas: proofsAdmin, optim: optimAdmin, cofre: vaultAdmin, regles: rulesAdmin, comunicacoes: dteAdmin, accountants: accountantsAdmin, alertas, validations, payments, payouts, inss: inssAdmin, pix: pixAdmin, referral, transactions, partners, plans: plansAdmin, cities, journal, ltda: ltdaAdmin, compta: comptaAdmin })[tab](data);
  return {
    html: adminShell({ tab, todo, email: me.email, html: (mfa.on || !['dashboard', 'dinheiro', 'payments', 'payouts', 'pix'].includes(tab) ? '' : `<div class="notice warn no-print">${t('mfa.banner')} <a href="#/mfa">${t('mfa.banner.go')}</a></div>`) + view.html, bare: view.bare }),
    mount(root, ctx) {
      mountAdminShell(root, ctx, { data, visitRef: store.visitRef, logout: async () => { await store.signOut(); ctx.go(''); } });
      autoCtx = AUTO_TABS.includes(tab) && !rest.length ? ctx : null;
      if (view.mount) view.mount(root, ctx);
      if (!view.bare && !CALM.includes(tab) && !(['partners', 'validations', 'veille', 'payouts'].includes(tab) && rest.length)) foldCards(root, tab, tab !== 'inss' && !!todo[tab]);
    },
  };
}
const CALM = ['dashboard', 'evolucao', 'dinheiro', 'rede', 'ajustes', 'societe', 'documentos', 'prazos', 'financas', 'empresa'];

function mountLogout(root, ctx) {
  root.querySelector('#logout').onclick = async () => { await store.signOut(); ctx.go(''); };
}

// v199 : code à 6 chiffres après le mot de passe.
function mfaCodeView() {
  return {
    html: `<h1>${t('admin.title')}</h1>
      <form class="card" id="mfa-code">
        <h2>${t('mfa.code.title')}</h2><p class="hint">${t('mfa.code.hint')}</p>
        <div class="field"><label for="m-code">${t('mfa.code.label')}</label>
          <input id="m-code" name="code" inputmode="numeric" autocomplete="one-time-code" pattern="[0-9 ]{6,7}" maxlength="7" required autofocus></div>
        <button class="btn block">${t('mfa.code.ok')}</button>
        <button type="button" class="btn ghost block" id="logout">${t('common.logout')}</button>
      </form>`,
    mount(root, ctx) {
      mountLogout(root, ctx);
      root.querySelector('#mfa-code').onsubmit = async (e) => {
        e.preventDefault();
        const b = e.target.querySelector('button'); b.disabled = true;
        try { await store.mfaVerify(e.target.code.value); ctx.refresh(); } catch { b.disabled = false; notify(tRaw('mfa.code.bad')); }
      };
    },
  };
}
// v199 : activer la double authentification (une fois) : scanner le QR dans Google Authenticator, taper le premier code.
function mfaEnrollView(mfa) {
  if (mfa.on) return { html: `<div class="notice ok">${t('mfa.on')}</div><a class="btn" href="#/">${t('mfa.back')}</a>` };
  return {
    html: `<h1>${t('mfa.enroll.title')}</h1>
      <div class="card" id="mfa-en"><p class="hint">${t('mfa.enroll.hint')}</p>
        <button class="btn block" id="m-start">${t('mfa.enroll.start')}</button>
        <form id="m-finish" hidden>
          <div style="text-align:center"><img id="m-qr" alt="QR" style="width:220px;max-width:100%"></div>
          <p class="hint">${t('mfa.enroll.secret')} <code id="m-secret"></code></p>
          <div class="field"><label for="m-first">${t('mfa.code.label')}</label>
            <input id="m-first" name="code" inputmode="numeric" autocomplete="one-time-code" maxlength="7" required></div>
          <button class="btn block">${t('mfa.enroll.finish')}</button>
        </form></div>
      <a class="btn ghost" href="#/">${t('mfa.back')}</a>`,
    mount(root, ctx) {
      let factorId = null;
      root.querySelector('#m-start').onclick = async (e) => {
        e.target.disabled = true;
        try {
          const r = await store.mfaEnrollStart();
          factorId = r.factorId;
          root.querySelector('#m-qr').src = r.qr;
          root.querySelector('#m-secret').textContent = r.secret;
          e.target.hidden = true; root.querySelector('#m-finish').hidden = false;
        } catch { e.target.disabled = false; notify(tRaw('err.generic')); }
      };
      root.querySelector('#m-finish').onsubmit = async (e) => {
        e.preventDefault();
        const b = e.target.querySelector('button'); b.disabled = true;
        try { await store.mfaEnrollFinish(factorId, e.target.code.value); ctx.go('', tRaw('mfa.enroll.done')); } catch { b.disabled = false; notify(tRaw('mfa.code.bad')); }
      };
    },
  };
}

function loginView() {
  return {
    html: `
      <h1>${t('admin.title')}</h1>
      <form class="card" id="login">
        <h2>${t('auth.login')}</h2>
        <div class="field"><label for="a-email">${t('auth.email')}</label><input id="a-email" name="email" type="email" required autocomplete="email"></div>
        <div class="field"><label for="a-pass">${t('auth.password')}</label><input id="a-pass" name="password" type="password" required autocomplete="current-password"></div>
        <button class="btn block">${t('auth.login')}</button>
        ${forgotLink()}
      </form>
      <details class="card">
        <summary>${t('admin.first')}</summary>
        <form id="first" style="margin-top:12px">
          <p class="hint">${t('admin.first.hint')}</p>
          <div class="field"><label for="f-email">${t('auth.email')}</label><input id="f-email" name="email" type="email" required autocomplete="email"></div>
          <div class="field"><label for="f-pass">${t('auth.password.new')}</label><input id="f-pass" name="password" type="password" required minlength="8" autocomplete="new-password"></div>
          <button class="btn secondary block">${t('admin.first.create')}</button>
        </form>
      </details>`,
    mount(root, ctx) {
      mountForgot(root.querySelector('#login'));
      root.querySelector('#login').onsubmit = async (e) => {
        e.preventDefault();
        const f = Object.fromEntries(new FormData(e.target));
        try { await store.signIn(f.email.trim(), f.password); ctx.refresh(); } catch { notify(tRaw('auth.err.login')); }
      };
      root.querySelector('#first').onsubmit = async (e) => {
        e.preventDefault();
        const f = Object.fromEntries(new FormData(e.target));
        try {
          const ready = await store.signUpAdmin(f.email.trim(), f.password);
          ctx.refresh(tRaw(ready ? 'admin.first.done' : 'auth.confirm'));
        } catch (err) { notify(tRaw(err.message === 'exists' ? 'auth.err.exists' : 'auth.err.signup')); }
      };
    },
  };
}

// « 1 guide actif » / « 2 guides actifs ».
const plural = (key, n) => tRaw(`${key}.${n === 1 ? 'one' : 'other'}`, { n });

async function loadAll() {
  const [cityList, guides, partnerList, visits, payoutList, paymentList, adjustments, pixChecks, expenses, cadChecks, alerts, inssTodo, agenda, dups, accs, invTodo] = await Promise.all([
    store.listCities(), store.listGuides(), store.listPartners(), store.listVisits(), store.listPayouts(), store.listPayments(),
    store.listAdjustments(), store.listPixVerifications(), store.listExpenses(), store.listCadasturChecks(), store.adminListAlerts(),
    store.adminInssTodo(), store.adminAgenda(new Date().toISOString().slice(0, 7)), store.adminGuideDuplicates(), store.adminAccountants().catch(() => null), store.countInvoicesTodo(),
  ]);
  const city = (id) => cityList.find((c) => c.id === id);
  const guide = (id) => guides.find((g) => g.id === id);
  const partner = (id) => partnerList.find((p) => p.id === id);
  const cur = (n, cityId) => cents(n, city(cityId)?.currency || 'BRL', getLang());
  return { cityList, guides, partnerList, visits, payoutList, paymentList, adjustments, pixChecks, expenses, cadChecks, alerts, inssTodo: inssTodo || [], agenda, dups: dups || [], accs: accs || [], invTodo: invTodo || 0, city, guide, partner, cur };
}
// Corrections pas encore reversées et déjà dues au guide : une baisse tout de suite, une hausse une fois le complément reçu.
const openAdjustments = (adjustments, guideId) => adjustments.filter((a) => (!guideId || a.guideId === guideId) && !a.payoutId
  && (a.guideDelta < 0 || a.partnerStatus === 'settled'));

// Pastilles des onglets : nombre de tâches qui attendent une action de l'admin.
function todoCounts({ guides, payoutList, paymentList, visits, adjustments, pixChecks, partnerList, alerts, inssTodo = [], agenda = null, dups = [], accs = [], invTodo = 0 }) {
  const openPix = (g) => pixChecks.some((c) => c.guideId === g.id && ['pending', 'sent'].includes(c.status) && !c.verifiedAt);
  const late = new Set(visits.filter((v) => v.status === 'declared' && v.declaredAt && Date.now() - new Date(v.declaredAt) > 30 * 864e5).map((v) => v.partnerId));
  return {
    alertas: alerts.filter((a) => a.status === 'new').length,
    // v84 : déclarations INSS des mois passés pas encore payées (ou en écart).
    inss: inssTodo.length,
    // v85 : échéances en retard ou dans les 3 jours.
    agenda: agendaTodo(agenda),
    validations: guides.filter(toVerify).length + guides.filter((g) => g.photoStatus === 'pending' && g.photo).length + dups.length,   // v136 : photos ; v137 : comptes en double
    payments: paymentList.filter((p) => p.status === 'submitted').length,
    payouts: payoutList.filter((p) => p.status === 'in_progress').length
      + guides.filter((g) => visits.some((v) => v.guideId === g.id && v.status === 'received') && !blockReason(g, payoutList)).length,
    pix: guides.filter((g) => g.status === 'validated' && g.pixStatus !== undefined
      && (g.pixStatus === 'review' || pixChecks.some((c) => c.guideId === g.id && c.status === 'pending') || (g.pixStatus !== 'verified' && g.pixKey && !openPix(g)))).length,
    transactions: visits.filter((v) => v.status === 'disputed').length + adjustments.filter((a) => a.partnerStatus !== 'settled').length,
    // v89 : inscriptions de partenaires à valider, en plus des partenaires en retard de paiement.
    plans: invTodo,   // v169 : reçus d'abonnement à vérifier
    accountants: accs.filter((a) => a.status === 'pending').length,   // v144 : comptables à valider
    partners: partnerList.filter((p) => (p.status === 'active' && late.has(p.id)) || p.status === 'pending').length,
  };
}

// v91 : réponses types aux alertes, dans la langue de l'auteur. Les modifier ici si besoin.
const REPLY_TPL = {
  pt: { taken: 'Olá! Recebemos a sua mensagem e já estamos verificando. Voltamos a falar com você em breve.\nEquipe Kombrio', done: 'Olá! O seu pedido foi resolvido. Obrigado pela confiança.\nEquipe Kombrio' },
  fr: { taken: 'Bonjour ! Nous avons bien reçu votre message et nous regardons tout de suite. Nous revenons vers vous très vite.\nL’équipe Kombrio', done: 'Bonjour ! Votre demande est réglée. Merci de votre confiance.\nL’équipe Kombrio' },
  en: { taken: 'Hello! We received your message and are looking into it. We will get back to you shortly.\nThe Kombrio team', done: 'Hello! Your request has been resolved. Thank you for your trust.\nThe Kombrio team' },
  es: { taken: '¡Hola! Recibimos su mensaje y ya lo estamos revisando. Le responderemos muy pronto.\nEquipo Kombrio', done: '¡Hola! Su solicitud fue resuelta. Gracias por su confianza.\nEquipo Kombrio' },
  de: { taken: 'Hallo! Wir haben Ihre Nachricht erhalten und kümmern uns darum. Wir melden uns in Kürze.\nIhr Kombrio-Team', done: 'Hallo! Ihr Anliegen ist erledigt. Vielen Dank für Ihr Vertrauen.\nIhr Kombrio-Team' },
};
const replyLang = (a) => (a.authorKind === 'partner' && REPLY_TPL[a.partnerLang] ? a.partnerLang : 'pt');
const langName = (code) => (LANGS.find(([c]) => c === code) || [code, code])[1];

// Alertes (v33) : envoyées par les guides et les partenaires quand la FAQ ne suffit pas. L'autre partie ne les voit jamais.
async function alertas({ alerts }) {
  const lang = getLang();
  const monthStart = new Date(); monthStart.setDate(1); monthStart.setHours(0, 0, 0, 0);
  const faq = await store.adminFaqSolvedSince(monthStart.toISOString());
  const c = (st) => alerts.filter((a) => a.status === st).length;
  const resolvedMonth = alerts.filter((a) => a.status === 'resolved' && a.resolvedAt && new Date(a.resolvedAt) >= monthStart).length;
  const order = { new: 0, in_progress: 1, resolved: 2 };
  // v116 : parmi les alertes du même statut, les urgentes d'abord.
  const list = [...alerts].sort((a, b) => order[a.status] - order[b.status] || (b.urgent - a.urgent) || new Date(b.createdAt) - new Date(a.createdAt));
  const item = (a) => {
    const kind = a.authorKind;
    return `<li><div class="spread"><b>nº ${a.num} · ${esc(topicLabel(kind, a.topic))}</b>
        <span class="badge ${a.status === 'resolved' ? 'ok' : a.status === 'new' ? 'bad' : 'warn'}">${esc(alertStatus(a.status))}</span></div>
      <div class="hint">${a.internal ? '' : `<span class="badge ${a.urgent ? 'bad' : 'ok'}">${t(a.urgent ? 'admin.al.urgent' : 'admin.al.wait')}</span> `}<span class="badge">${t(kind === 'guide' ? 'admin.al.guide' : 'admin.al.partner')}</span>
        ${esc(kind === 'guide' ? a.guideName : a.partnerName)} · ${fmtMoment(a.createdAt, lang, 'America/Sao_Paulo')}${a.visitNum ? ` · ${esc(store.fmtCode(a.visitCode) || store.txNum(a.visitNum))}` : ''}</div>
      <p style="margin:6px 0">${a.message ? alertHtml(a.message, lang) : `<span class="hint">${t('admin.al.empty')}</span>`}</p>
      ${a.internal ? `<form class="al-form" data-id="${esc(a.id)}"><p class="hint" style="margin:0 0 6px"><span class="badge">${t('admin.al.internal')}</span> ${t(kind === 'guide' ? 'admin.al.internal.hint.g' : ['signup', 'co.shop'].includes((alertRule(a.message) || {}).key) ? 'admin.al.internal.hint' : 'admin.al.internal.hint.o')}</p>
        <div class="row" style="gap:6px"><a class="btn small" href="${kind === 'guide' ? '#/payouts' : '#/partners'}">${t(kind === 'guide' ? 'admin.al.internal.go.g' : 'admin.al.internal.go')}</a>
          ${a.status !== 'resolved' ? `<button class="btn small ghost" data-st="resolved">${t('admin.al.close')}</button>` : ''}</div></form></li>` : `
      <form class="al-form" data-id="${esc(a.id)}">
        <div class="field" style="margin:0 0 6px"><label>${t('admin.al.answer')} <span class="hint">· ${esc(langName(replyLang(a)))}</span></label><textarea name="answer" rows="2" maxlength="1000" style="width:100%">${esc(a.answer)}</textarea></div>
        <div class="row" style="gap:6px;margin-bottom:6px">
          <button type="button" class="btn small ghost" data-tpl="taken" data-lang="${replyLang(a)}">${t('admin.al.tpl.taken')}</button>
          <button type="button" class="btn small ghost" data-tpl="done" data-lang="${replyLang(a)}">${t('admin.al.tpl.done')}</button>
        </div>
        <div class="row" style="gap:6px">
          ${a.status === 'new' ? `<button class="btn small" data-st="in_progress">${t('admin.al.take')}</button>` : ''}
          ${a.status !== 'resolved' ? `<button class="btn small secondary" data-st="${a.status}">${t('admin.al.save')}</button><button class="btn small ghost" data-st="resolved">${t('admin.al.close')}</button>`
            : `<button class="btn small ghost" data-st="in_progress">${t('admin.al.reopen')}</button>`}
          ${a.visitId ? `<button type="button" class="btn small ghost" data-bphoto="${esc(a.visitId)}">${t('admin.al.photo')}</button>` : ''}
        </div></form></li>`}`;
  };
  return {
    html: `<div class="pd-kpis">
        <div class="pd-kpi ${c('new') ? 'bad' : ''}"><span>${t('admin.al.new')}</span><b>${c('new')}</b><em>${t('admin.al.new.hint')}</em></div>
        <div class="pd-kpi ${c('in_progress') ? 'warn' : ''}"><span>${t('admin.al.progress')}</span><b>${c('in_progress')}</b><em>${t('admin.al.progress.hint')}</em></div>
        <div class="pd-kpi ok"><span>${t('admin.al.faq')}</span><b>${faq}</b><em>${t('admin.al.faq.hint')}</em></div>
        <div class="pd-kpi"><span>${t('admin.al.resolved')}</span><b>${resolvedMonth}</b><em>${t('admin.al.resolved.hint')}</em></div>
      </div>
      <div class="card"><h2>${t('admin.al.list')}</h2>${list.length ? `<ul class="list">${list.map(item).join('')}</ul>` : `<p class="hint">${t('admin.al.none')}</p>`}</div>`,
    mount(root, ctx) {
      // v91 : réponse type dans la langue de l'auteur (partenaire : langue d'inscription ; guide : portugais).
      root.querySelectorAll('[data-tpl]').forEach((b) => { b.onclick = () => {
        const area = b.closest('form').answer;
        area.value = REPLY_TPL[b.dataset.lang]?.[b.dataset.tpl] || REPLY_TPL.pt[b.dataset.tpl];
        area.focus();
      }; });
      // v66 : photo de l'addition, seulement dans un litige (consultation notée au journal).
      root.querySelectorAll('[data-bphoto]').forEach((b) => { b.onclick = async (e) => {
        e.preventDefault();
        const src = await store.adminBillPhoto(b.dataset.bphoto).catch(() => null);
        if (!src) { notify(tRaw('admin.al.nophoto')); return; }
        openFile({ src, name: 'foto.jpg' });   // v208
      }; });
      root.querySelectorAll('.al-form').forEach((f) => {
        f.querySelectorAll('[data-st]').forEach((b) => {
          b.onclick = async (e) => {
            e.preventDefault(); b.disabled = true;
            try { await store.adminSetAlert(f.dataset.id, b.dataset.st, f.answer ? f.answer.value : null); ctx.refresh(tRaw('common.saved')); }
            catch { b.disabled = false; notify(tRaw('err.generic')); }
          };
        });
      });
    },
  };
}

const sumOf = (list, key) => list.reduce((s, v) => s + (v[key] || 0), 0);
const IN = (v, ...st) => st.includes(v.status);

export async function dashboard({ guides, partnerList, visits, adjustments, cur, cityList, todo = {}, agenda = null, paymentList = [], payoutList = [], alerts = [] }) {
  const cityId = cityList[0]?.id;
  const lang = getLang(); const tz = cityList[0]?.timezone || 'America/Sao_Paulo';
  const months6 = lastMonths(6, tz);
  const live = visits.filter((v) => v.status !== 'cancelled');
  const declared = live.filter((v) => IN(v, 'declared', 'verifying', 'received', 'payout_pending', 'paid'));
  const cashed = live.filter((v) => IN(v, 'received', 'payout_pending', 'paid'));
  // v59 : établissements qui veulent devenir partenaires (formulaire « Devenir partenaire »).
  const leads = await store.adminLeads().catch(() => []);
  const openLeads = leads.filter((l) => l.status === 'new' || l.status === 'contacted');
  const leadsCard = leads.length ? `<div class="card" id="lead-card"><div class="spread"><h2 style="margin:0">${t('lead.title')}</h2><span class="badge ${openLeads.length ? 'warn' : ''}">${openLeads.length}</span></div>
      <ul class="list">${leads.slice(0, 20).map((l) => `<li><div class="spread"><span><b>${esc(l.name)}</b> · ${esc(l.contact)}${l.type ? ` · ${t(`ptype.${l.type}`)}` : ''}
        <br><span class="hint">${[l.phone, l.email].filter(Boolean).map(esc).join(' · ')} · ${esc(new Date(l.created_at).toLocaleDateString(lang === 'pt' ? 'pt-BR' : 'fr-FR'))}</span>
        ${l.message ? `<br><span class="hint">${esc(l.message)}</span>` : ''}</span>
        <select data-lead="${esc(l.id)}" style="width:auto">${['new', 'contacted', 'won', 'lost'].map((k) => `<option value="${k}"${l.status === k ? ' selected' : ''}>${t(`lead.${k}`)}</option>`).join('')}</select></div></li>`).join('')}</ul></div>` : '';
  // v191 : les 14 prochains jours qui le concernent vraiment (ni les contrôles automatiques, ni ce qui n'a pas commencé).
  const ags = agenda ? [...(agenda.overdue || []), ...(agenda.items || [])].filter((x) => ['late', 'soon', 'todo'].includes(x.status) && isMine(x, agenda) && daysTo(x.due) <= 14).sort((x, y) => x.due.localeCompare(y.due)) : [];
  // v254 : ce qui est déjà dans la liste des tâches (Pix à vérifier, virements, clés, alertes) n'est pas compté une deuxième fois.
  const TWIN = { pix_verify: 'payments', pix_payouts: 'payouts', pix_j1: 'payouts', pix_checks: 'pix', alerts: 'alertas' };
  const dates = []; ags.forEach((x) => { if (TWIN[x.kind] && todo[TWIN[x.kind]]) return; if (!(x.code === 'dte_sn' && dates.some((y) => y.code === 'dte_sn'))) dates.push(x); });
  const hot = dates.filter((x) => daysTo(x.due) <= 3);
  // v132 (refonte iOS, lot 7) : boîte « Aujourd'hui » — une ligne par tâche, les premiers éléments en clair et le bouton
  // d'action sur la même ligne (il ouvre l'onglet qui fait le geste : vérifier un Pix, lancer un virement, valider…).
  const pName = (id) => (partnerList.find((x) => x.id === id) || {}).name || '';
  const few = (l) => l.filter(Boolean).slice(0, 3).join(' · ') + (l.filter(Boolean).length > 3 ? ' …' : '');
  const detail = {
    alertas: few(alerts.filter((a) => a.status === 'new').map((a) => `nº ${a.num}`)),
    payments: few(paymentList.filter((y) => y.status === 'submitted').map((y) => `nº ${y.num} · ${esc(pName(y.partnerId))} · ${cur(y.cents, cityId)}`)),
    payouts: few(guides.filter((g) => visits.some((v) => v.guideId === g.id && v.status === 'received')).map((g) => esc(g.name))),
    validations: few([...guides.filter(toVerify).map((g) => esc(g.name)), ...guides.filter((g) => g.photoStatus === 'pending' && g.photo).map((g) => `📷 ${esc(g.badgeName || g.name)}`)]),
    partners: few(partnerList.filter((x) => x.status === 'pending').map((x) => esc(x.name))),
    transactions: few(visits.filter((v) => v.status === 'disputed').map((v) => esc(store.visitRef(v)))),
  };
  const ACT = { alertas: 'admin.do.answer', payments: 'admin.do.verify', payouts: 'admin.do.payout', validations: 'admin.do.validate', partners: 'admin.do.validate',
    inss: 'admin.do.declare', pix: 'admin.do.check', transactions: 'admin.do.solve', agenda: 'admin.do.see' };
  // L'INSS d'un mois passé a sa date dans la liste des échéances : il ne compte ici que lorsqu'elle approche.
  const keys = PRIORITY.filter((k) => todo[k] && k !== 'agenda' && (k !== 'inss' || !agenda || hot.some((x) => /^inss/.test(x.kind)) || !dates.some((x) => /^inss/.test(x.kind))));
  const task = (k, n, label, det, href, act, goto) => `<details class="sc-row"><summary><span class="sc-n">${n}</span><b>${label}</b><i aria-hidden="true"></i></summary><div class="sc-bub"><p>${t(`sc.hw.${k}`)}</p>${det ? `<p class="sc-mut">${det}</p>` : ''}<p class="sc-acts"><a class="btn small" href="${href}"${goto ? ` data-goto="${goto}"` : ''}>${t(act)}</a></p></div></details>`;
  const rows = keys.map((k) => task(k, todo[k], t(todo[k] > 1 && tRaw(`sc.hn.${k}`) !== `sc.hn.${k}` ? `sc.hn.${k}` : `sc.h.${k}`), detail[k], `#/${k === 'validations' ? 'validations/validar' : k}`, ACT[k] || 'admin.do.see'));
  if (openLeads.length) rows.push(task('leads', openLeads.length, t('lead.title'), few(openLeads.map((l) => esc(l.name))), '#', 'admin.do.see', 'lead-card'));
  const count = rows.length + hot.length;
  const go4 = [['payments', 'green', 'admin.q.bank'], ['payouts', 'yellow', 'admin.q.payout'], ['origins', 'blue', 'admin.q.invite'], ['avisos', 'violet', 'admin.q.aviso']];
  return {
    bare: true,
    html: `
      ${heroHtml(agenda ? count : -1)}
      ${rows.length || hot.length ? `<div class="sc-fold sc-flatfold">${rows.join('')}${hot.map((x) => dateRow(x)).join('')}</div>` : ''}
      <div class="sc-tiles sc-quick no-print">${go4.map(([k, c, l]) => `<a class="sc-tile sc-${c}" href="#/${k}"><b>${t(l)}</b></a>`).join('')}</div>
      ${leadsCard}
      ${fold(t('sc.soon'), dates.filter((x) => !hot.includes(x)).map((x) => dateRow(x)).join(''), dates.length - hot.length, true)}
      <details class="sc-fold"><summary><b>${t('admin.figures')}</b></summary>
      <div class="stats">
        <div class="stat"><b>${live.filter(store.isMainVisit).length}</b><span>${t('admin.stat.visits')}</span></div>
        <div class="stat"><b>${live.filter((v) => IN(v, 'zero')).length}</b><span>${t('admin.stat.zero')}</span></div>
        <div class="stat"><b>${live.filter((v) => IN(v, 'disputed')).length}</b><span>${t('admin.stat.disputed')}</span></div>
      </div>
      <div class="stats">
        <div class="stat"><b>${cur(sumOf(declared, 'declaredCents'), cityId)}</b><span>${t('admin.stat.declared')}</span></div>
        <div class="stat"><b>${cur(sumOf(cashed, 'receivedCents'), cityId)}</b><span>${t('admin.stat.cashed')}</span></div>
        <div class="stat"><b>${cur(sumOf(live.filter((v) => IN(v, 'declared', 'verifying')), 'declaredCents'), cityId)}</b><span>${t('admin.stat.awaiting')}</span></div>
      </div>
      <div class="stats">
        <div class="stat"><b>${cur(sumOf(cashed, 'kombrioCents') + sumOf(adjustments, 'kombrioDelta'), cityId)}</b><span>${t('admin.stat.platform')}</span></div>
        <div class="stat"><b>${cur(sumOf(live.filter((v) => IN(v, 'received')), 'guideCents') + sumOf(openAdjustments(adjustments), 'guideDelta'), cityId)}</b><span>${t('admin.stat.topay')}</span></div>
        <div class="stat"><b>${cur(sumOf(live.filter((v) => IN(v, 'paid')), 'guideCents'), cityId)}</b><span>${t('admin.stat.guidepaid')}</span></div>
      </div>
      <div class="card">
        <p>${t('admin.stat.people', { guides: plural('admin.stat.guides', guides.filter((g) => g.status === 'validated').length), pending: guides.filter(toVerify).length, partners: plural('admin.stat.partners', partnerList.length) })}</p>
      </div></details>
      <details class="sc-fold"><summary><b>${t('dash.6m.admin')}</b></summary><div class="card">
        ${barChart(months6.map((m) => { const l = live.filter((v) => monthKeyOf(v.at, tz) === m);
          return { label: shortMonth(m, lang), value: sumOf(l, 'declaredCents'), text: `${cur(sumOf(l, 'declaredCents'), cityId)} · Kombrio ${cur(sumOf(l.filter((v) => IN(v, 'received', 'payout_pending', 'paid')), 'kombrioCents'), cityId)} · ${t('dash.visits', { n: l.filter(store.isMainVisit).length })}` }; }))}</div></details>
      <details class="sc-fold"><summary><b>${t('dash.rank.title')}</b></summary><div class="card"><div class="spread">
        <span class="row" style="gap:6px"><select id="rank-role" style="width:auto" aria-label="${esc(tRaw('admin.role.filter'))}">${['', 'guide', 'tc', 'agency'].map((k) => `<option value="${k}">${k ? t(`role.${k}`) : t('admin.role.all')}</option>`).join('')}</select>
        <select id="rank-period" style="width:auto">${['month', '3m', 'all'].map((k) => `<option value="${k}">${t(`dash.rank.${k}`)}</option>`).join('')}</select></span></div>
        <p class="hint">${t('dash.rank.hint')}</p>
        <div class="pd-cols"><div class="pd-side" id="rank-guides"></div><div class="pd-side" id="rank-partners"></div></div></div></details>`,
    mount(root, ctx) {
      mountDone(root, ctx);
      root.querySelectorAll('[data-goto]').forEach((a) => { a.onclick = (e) => { e.preventDefault(); const el = document.getElementById(a.dataset.goto); if (el) { el.scrollIntoView(true); window.scrollBy(0, -70); } }; });
      root.querySelectorAll('[data-lead]').forEach((x) => { x.onchange = async () => {
        try { await store.adminSetLead(x.dataset.lead, x.value); notify(tRaw('common.saved')); } catch { notify(tRaw('err.generic')); }
      }; });
      const sel = root.querySelector('#rank-period');
      const draw = () => {
        const p = sel.value; const keep = p === 'month' ? months6.slice(5) : p === '3m' ? months6.slice(3) : null;
        const role = root.querySelector('#rank-role').value;
        const roleOf = (v) => v.actorRole || guides.find((g) => g.id === v.guideId)?.actorKind || 'guide';
        const l = live.filter((v) => (!keep || keep.includes(monthKeyOf(v.at, tz))) && (!role || roleOf(v) === role));
        const table = (key, nameOf, title) => {
          const rows = [...new Set(l.map((v) => v[key]))].map((id) => { const x = l.filter((v) => v[key] === id);
            return { name: nameOf(id), n: key === 'partnerId' ? x.filter(store.isMainVisit).length : x.length, com: sumOf(x, 'declaredCents'), kb: sumOf(x.filter((v) => IN(v, 'received', 'payout_pending', 'paid')), 'kombrioCents') }; })
            .sort((a, b) => b.com - a.com || b.n - a.n).slice(0, 10);
          return `<h3>${title}</h3>${rows.length ? `<div class="table-wrap"><table class="kb-rank"><tr><th>#</th><th>${t('dash.col.name')}</th><th>${t('dash.col.visits')}</th><th>${t('dash.col.com')}</th><th>Kombrio</th></tr>
            ${rows.map((r, i) => `<tr><td>${i + 1}</td><td>${esc(r.name)}</td><td>${r.n}</td><td>${cur(r.com, cityId)}</td><td>${cur(r.kb, cityId)}</td></tr>`).join('')}</table></div>` : `<p class="hint">—</p>`}`;
        };
        root.querySelector('#rank-guides').innerHTML = table('guideId', (id) => guides.find((g) => g.id === id)?.name || '?', t('dash.rank.guides'));
        root.querySelector('#rank-partners').innerHTML = table('partnerId', (id) => partnerList.find((p) => p.id === id)?.name || '?', t('dash.rank.partners'));
      };
      sel.onchange = draw; root.querySelector('#rank-role').onchange = draw; draw();
    },
  };
}

// Fenêtre intérieure : le site du Cadastur ou une capture, sans quitter l'app.
const CADASTUR_URL = 'https://cadastur.turismo.gov.br/hotsite/#!/public/sou-turista/inicio';
function openSheet(title, inner) {
  const o = document.createElement('div');
  o.className = 'overlay';
  o.innerHTML = `<div class="sheet"><div class="sheet-head"><b>${title}</b><span class="row" style="gap:6px">
    <a class="btn ghost small" href="${CADASTUR_URL}" target="_blank" rel="noopener">${t('admin.cad.newwin')}</a>
    <button class="btn small" data-close>${t('admin.cad.close')}</button></span></div>${inner}</div>`;
  const close = () => o.remove();
  o.querySelector('[data-close]').onclick = close;
  o.onclick = (e) => { if (e.target === o) close(); };
  document.body.appendChild(o);
}
const lastCheck = (cadChecks, gId) => cadChecks.find((c) => c.guideId === gId);

// v179 : #/validations = liste ; /validar = à valider (photos, comptes, doublons) ; /cadastur ; /encerrados ; /<id> = fiche.
async function validations({ guides, city, cadChecks, dups = [], visits = [], cur, rest = [] }) {
  const sub = rest[0] || '';
  const one = guides.find((g) => g.id === sub) || null;
  const pending = guides.filter(toVerify);
  const lang = getLang();
  const today = new Date().toISOString().slice(0, 10);
  const soon = new Date(Date.now() + 60 * 864e5).toISOString().slice(0, 10);
  const expiring = guides.filter((g) => g.status === 'validated' && g.cadasturValidUntil !== undefined && (!g.cadasturValidUntil || g.cadasturValidUntil < soon));
  // Guide en attente : un seul bouton « Enregistrer et valider » (vérification Cadastur puis validation).
  const cadBlock = (g, validate = false) => {
    const c = lastCheck(cadChecks, g.id);
    const pre = fmtCadastur(g.cadasturNumber || g.license);
    return `<div class="cad-box">
      <p class="hint" style="margin:0 0 8px">${c ? `${t('admin.cad.done', { date: fmtDay(c.checkedAt.slice(0, 10), lang), until: fmtDay(c.validUntil, lang) })}${c.number ? ` · nº ${esc(c.number)}` : ''}
          <button class="link-btn" data-cad-proof="${esc(c.id)}">${t('admin.cad.proof')}</button>` : t('admin.cad.none')}</p>
      <form class="cadform" data-id="${esc(g.id)}"${validate ? ' data-validate="1"' : ''}>
        <div class="field"><label>1. ${t('admin.cad.number')}</label>
          <div class="cad-num"><input name="number" maxlength="14" required inputmode="numeric" autocomplete="off" placeholder="00.000000.00-0" value="${esc(pre)}">
            <button type="button" class="btn small" data-cad-cert="${esc(g.id)}">${t('admin.cad.cert')}</button></div>
          <p class="hint" style="margin:4px 0 0">${t('admin.cad.num.hint')} <button type="button" class="link-btn" data-cad-open="${esc(g.id)}">${t('admin.cad.open')}</button></p></div>
        <div class="field"><label>2. ${t('admin.cad.until')}</label><input type="date" name="until" min="${today}" required></div>
        <div class="field"><label>3. ${t('admin.cad.shot')}</label><input type="file" name="shot" accept="image/*" required></div>
        <button class="btn block">${t(validate ? 'admin.cad.saveval' : 'admin.cad.save')}</button>
      </form></div>`;
  };
  // v136 : photos des guides à valider (la photo fait foi à la caisse : « A pessoa é o guia da foto? »).
  const photos = guides.filter((g) => g.photoStatus === 'pending' && g.photo && g.photo.startsWith('data:image/'));
  const photoCard = photos.length ? `<div class="card" id="ph-card"><h2>${t('ph.admin.title')} <span class="badge warn">${photos.length}</span></h2><p class="hint">${t('ph.admin.hint')}</p>
      <ul class="list">${photos.map((g) => `<li><div class="row" style="gap:12px;align-items:center">
        <img src="${esc(g.photo)}" alt="" style="width:110px;height:110px;object-fit:cover;border-radius:14px;flex:none">
        <span style="flex:1;min-width:0"><b>${esc(g.badgeName || g.name)}</b><br><span class="hint">${esc(g.name)} · ${esc(g.code || '')}</span>
          <div class="row" style="gap:6px;margin-top:8px;flex-wrap:wrap"><button class="btn small" data-ph-ok="${esc(g.id)}">${t('ph.admin.ok')}</button>
          <select data-ph-why="${esc(g.id)}" style="width:auto">${['not_face', 'blurry', 'hidden', 'other'].map((k) => `<option value="${k}">${t(`ph.why.${k}`)}</option>`).join('')}</select>
          <button class="btn ghost small" data-ph-no="${esc(g.id)}">${t('ph.admin.no')}</button></div></span></div></li>`).join('')}</ul></div>` : '';
  // v137 (lot A) : comptes qui partagent une clé Pix, un CPF ou un CNPJ (rien n'est bloqué ; « C'est normal » les range).
  const dupCard = dups.length ? `<div class="card" id="dup-card"><h2>${t('dup.title')} <span class="badge bad">${dups.length}</span></h2><p class="hint">${t('dup.hint')}</p>
      <ul class="list">${dups.map((d) => `<li><div class="spread"><b>${t(`dup.kind.${d.kind}`)} · ${esc(d.kind === 'pix' ? d.shown : fmtTaxId(d.shown))}</b><span class="badge warn">${d.guides.length}</span></div>
        <ul class="hint" style="margin:6px 0">${d.guides.map((g) => `<li>${esc(g.name)} · ${esc(g.code || '—')} · ${esc(t(`dup.st.${g.status}`))}${g.is_test ? ' · test' : ''}</li>`).join('')}</ul>
        <div class="row" style="gap:6px"><input data-dup-note="${esc(d.kind)}|${esc(d.key)}" placeholder="${esc(tRaw('dup.note'))}" style="flex:1">
        <button class="btn ghost small" data-dup-ok="${esc(d.kind)}|${esc(d.key)}">${t('dup.ok')}</button></div></li>`).join('')}</ul></div>` : '';
  // --- Liste ---
  const stOf = (g) => (g.status === 'refused' ? 'ref' : toVerify(g) ? 'pending' : isOn('guide', g) ? 'on' : 'off');
  const people = guides.filter((g) => g.status !== 'closed');
  const photoWait = (g) => g.photoStatus === 'pending' && g.photo;
  const cadBad = (g) => expiring.indexOf(g) >= 0;
  const flags = (g) => (['ref', 'off'].includes(stOf(g)) ? [] : [photoWait(g) ? 'admin.gf.photo' : '', cadBad(g) ? 'admin.gf.cad' : '', !g.pixKey ? 'admin.gf.nopix' : ''].filter(Boolean));
  const stBadge = (g) => `<span class="badge ${{ pending: 'warn', on: 'ok', off: '', ref: 'bad' }[stOf(g)]}">${t(`admin.gf.st.${stOf(g)}`)}</span>`;
  const nSt = (k) => people.filter((g) => stOf(g) === k).length;
  const roleTag = (g) => t(`role.${g.actorKind || 'guide'}`);
  const todoN = new Set([...pending, ...photos].map((g) => g.id)).size + dups.length;
  const sorted = [...people].sort((a, b) => Number(stOf(b) === 'pending') - Number(stOf(a) === 'pending') || flags(b).length - flags(a).length || a.name.localeCompare(b.name));
  const row = (g) => `<li data-st="${stOf(g)}" data-role="${esc(g.actorKind || 'guide')}" data-q="${esc(`${g.name} ${g.badgeName || ''} ${g.code || ''} ${g.email || ''} ${g.phone || ''} ${g.cpf || ''} ${g.cnpj || ''}`.toLowerCase())}"><a href="#/validations/${esc(g.id)}"><span class="ios-lbl"><b>${esc(g.name)}</b>
      <small class="ios-sub-l">${[roleTag(g), esc(g.code || ''), esc(city(g.cityId)?.name || '')].filter(Boolean).join(' · ')}</small>
      ${flags(g).length ? `<small class="ios-sub-l bad-t">${flags(g).map((k) => t(k)).join(' · ')}</small>` : ''}</span>${stBadge(g)}<span class="ios-chev" aria-hidden="true">›</span></a></li>`;
  const closed = guides.filter((g) => g.status === 'closed');
  const nTag = (n) => (n ? ` <span class="adb">${n}</span>` : '');
  const subNav = `<nav class="adm-in no-print">${[['', 'admin.pf.tab', 0], ['validar', 'admin.gf.todo', todoN], ['cadastur', 'admin.gf.cadtab', expiring.length], ['encerrados', 'admin.gf.closed', 0]].map(([k, l, n]) => `<a href="#/validations${k ? `/${k}` : ''}" class="${!one && sub === k ? 'on' : ''}">${t(l)}${nTag(n)}</a>`).join('')}</nav>`;
  const listHtml = `<div class="row adm-filter"><input type="search" id="gf-q" placeholder="${esc(tRaw('admin.gf.search'))}" aria-label="${esc(tRaw('admin.gf.search'))}">
      <select id="gf-st" aria-label="${esc(tRaw('admin.col.status'))}"><option value="">${t('admin.pf.all', { n: people.length })}</option>${['pending', 'on', 'off', 'ref'].map((k) => `<option value="${k}">${t(`admin.gf.st.${k}`)} (${nSt(k)})</option>`).join('')}</select>
      <select id="gf-role" aria-label="${esc(tRaw('admin.role.filter'))}"><option value="">${t('admin.role.all')}</option>${['guide', 'tc', 'agency'].map((k) => `<option value="${k}">${t(`role.${k}`)}</option>`).join('')}</select></div>
    ${people.length ? `<ul class="ios-list" id="gf-list">${sorted.map(row).join('')}</ul>` : ''}<p class="hint" id="gf-none"${people.length ? ' hidden' : ''}>${t('admin.find.none')}</p>`;
  // --- Fiche ---
  const fiche = (g) => {
    const vs = visits.filter((v) => v.guideId === g.id && v.status !== 'cancelled');
    const last = vs.map((v) => v.at).sort().pop();
    const money = (...st) => cur(sumOf(vs.filter((v) => st.includes(v.status)), 'guideCents'), g.cityId);
    const ver = toVerify(g);
    const steps = [['admin.gf.c.mail', g.status !== 'pending'], ['admin.gf.c.verified', !ver && g.status !== 'refused'], ['admin.gf.c.photo', ['ok', 'validated'].includes(g.photoStatus)], ['admin.gf.c.pix', g.pixStatus === 'verified'], ['admin.gf.c.first', vs.length > 0]];
    const card = (title, inner) => `<div class="card"><h2>${title}</h2>${inner}</div>`;
    const photo = g.photo && g.photo.startsWith('data:image/') ? `<img src="${esc(g.photo)}" alt="" class="gf-photo">` : '';
    return `<a class="ios-back no-print" href="#/validations"><span aria-hidden="true">‹</span> ${t('admin.tab.validations')}</a>
      <div class="card pf-top"><div class="spread"><h2 style="margin:0">${esc(g.name)} <span class="badge">${roleTag(g)}</span></h2>${['validated', 'suspended'].includes(g.status) ? activeToggle('guide', g) : stBadge(g)}</div>
        <p class="hint" style="margin:4px 0 0">${[esc(g.code || ''), esc(g.email || ''), waLink(g.phone) ? `<a href="${waLink(g.phone)}" target="_blank" rel="noopener">${esc(g.phone)}</a>` : esc(g.phone || ''), esc(city(g.cityId)?.name || '')].filter(Boolean).join(' · ')}</p>
        ${g.contactName ? `<p class="hint" style="margin:2px 0 0">${t('admin.val.contact')} : <b>${esc(g.contactName)}</b></p>` : ''}
        <p class="hint" style="margin:2px 0 0">${t('admin.gf.stats', { n: vs.length, last: last ? fmtDay(last.slice(0, 10), lang) : '—', due: money('received'), paid: money('paid') })}</p>
        ${steps.every(([, ok]) => ok) ? '' : `<ul class="pf-steps">${steps.map(([k, ok]) => `<li class="${ok ? 'ok' : ''}"><span aria-hidden="true">${ok ? '✓' : '○'}</span> ${t(k)}</li>`).join('')}</ul>`}</div>
      <div class="pf-cols"><div>
        ${card(t('admin.gf.check'), g.status === 'closed' ? `<p class="hint">${t('admin.gf.closed')}</p>` : ver ? `${(() => { const c = lastCheck(cadChecks, g.id); return c && c.validUntil >= today
          // Cadastur déjà vérifié et valide : il ne reste qu'à valider.
          ? `<p class="hint" style="margin:8px 0">${t('admin.cad.done', { date: fmtDay(c.checkedAt.slice(0, 10), lang), until: fmtDay(c.validUntil, lang) })}</p>
             <button class="btn block" data-ok="${esc(g.id)}">${t('admin.val.accept')}</button>`
          : cadBlock(g, true); })()}
        <div class="row" style="margin-top:8px"><button class="btn ghost small" data-no="${esc(g.id)}">${t('admin.val.refuse')}</button></div>` : `<p class="hint" style="margin:0 0 6px">Cadastur ${esc(fmtCadastur(g.cadasturNumber || g.license))}${g.cadasturValidUntil ? ` · ${t('admin.cad.until.short', { date: fmtDay(g.cadasturValidUntil, lang) })}` : ''}</p>
        <details class="pf-more"${cadBad(g) ? ' open' : ''}><summary>${t('admin.gf.cadnew')}</summary>${cadBlock(g)}</details>`)}
        ${card(t('admin.gf.photocard'), `${photo || `<p class="hint">${t('admin.gf.nophoto')}</p>`}${photoWait(g) ? `<div class="row" style="gap:6px;margin-top:8px;flex-wrap:wrap"><button class="btn small" data-ph-ok="${esc(g.id)}">${t('ph.admin.ok')}</button>
          <select data-ph-why="${esc(g.id)}" style="width:auto">${['not_face', 'blurry', 'hidden', 'other'].map((k) => `<option value="${k}">${t(`ph.why.${k}`)}</option>`).join('')}</select>
          <button class="btn ghost small" data-ph-no="${esc(g.id)}">${t('ph.admin.no')}</button></div>` : ''}`)}
      </div><div>
        ${card(t('admin.gf.identity'), `<p class="hint" style="margin:0">CPF ${g.cpf ? esc(fmtTaxId(g.cpf)) : `<b>${t('admin.missing')}</b>`}${g.cnpj ? `<br>CNPJ ${esc(fmtTaxId(g.cnpj))} (${t('id.paid.short')})` : ''}<br>${t('admin.val.pix')} ${g.pixKey ? esc(g.pixKey) : `<b>${t('admin.missing')}</b>`}${g.pixHolder ? `<br>${t('su.pix.holder')} : <b>${esc(g.pixHolder)}</b>` : ''}</p>
        <p class="row" style="gap:6px;flex-wrap:wrap;margin:10px 0 0"><a class="btn small secondary" href="#/pix">${t('admin.tab.pix')}</a><a class="btn small secondary" href="#/payouts">${t('admin.tab.payouts')}</a></p>
        <p class="hint" style="margin:10px 0 0" data-push-dev="${esc(g.id)}"></p>`)}
        ${card(t('admin.gf.network'), `${termsLine('guide', g)}${g.status === 'validated' || g.status === 'suspended' ? `<div class="row" style="gap:6px;flex-wrap:wrap;margin-top:8px"><button type="button" class="btn small ${g.isTest ? 'secondary' : 'ghost'}" data-test-kind="guide" data-test-id="${esc(g.id)}" data-test-on="${g.isTest ? '' : '1'}">${t(g.isTest ? 'so.test.off' : 'so.test.on')}</button></div>` : ''}`)}
      </div></div>
      ${g.status === 'validated' || g.status === 'suspended' ? `<details class="card pf-more pf-close"><summary>${t('admin.gclose.zone')}</summary>
        <p class="hint">${t('admin.gclose.zone.hint')}</p>
        <button type="button" class="btn small ghost" data-close-guide="${esc(g.id)}" data-name="${esc(g.name)}">${t('admin.gclose.btn')}</button></details>` : ''}`;
  };
  const toValidate = `${dupCard}${photoCard}<div class="card">
      <h2>${t('admin.val.title')}</h2>
      ${pending.length ? `<ul class="list">${pending.map((g) => `<li>
        <div class="spread"><b>${esc(g.name)}${g.actorKind && g.actorKind !== 'guide' ? ` <span class="badge warn">${t(`role.${g.actorKind}`)}</span>` : ''}</b><span class="hint">${g.status === 'validated' ? `<span class="badge ok">${t('admin.val.active')}</span>` : `<span class="badge">${t('admin.val.noemail')}</span>`} ${esc(city(g.cityId)?.name || '')}</span></div>
        ${g.contactName ? `<div class="hint">${t('admin.val.contact')} : <b>${esc(g.contactName)}</b></div>` : ''}
        <div class="hint">${esc(g.email || '')} · ${waLink(g.phone) ? `<a href="${waLink(g.phone)}" target="_blank" rel="noopener">${esc(g.phone)}</a>` : esc(g.phone || '')} · ${esc(city(g.cityId)?.licenseLabel || '')} ${esc(g.license || '')}</div>
        <div class="hint">CPF ${g.cpf ? esc(fmtTaxId(g.cpf)) : `<b>${t('admin.missing')}</b>`}${g.cnpj ? ` · CNPJ ${esc(fmtTaxId(g.cnpj))} (${t('id.paid.short')})` : ''} · ${t('admin.val.pix')} ${g.pixKey ? esc(g.pixKey) : `<b>${t('admin.missing')}</b>`}${g.pixHolder ? ` · ${t('su.pix.holder')} : <b>${esc(g.pixHolder)}</b>` : ''}</div>
        ${(() => { const c = lastCheck(cadChecks, g.id); return c && c.validUntil >= today
          // Cadastur déjà vérifié et valide : il ne reste qu'à valider.
          ? `<p class="hint" style="margin:8px 0">${t('admin.cad.done', { date: fmtDay(c.checkedAt.slice(0, 10), lang), until: fmtDay(c.validUntil, lang) })}</p>
             <button class="btn block" data-ok="${esc(g.id)}">${t('admin.val.accept')}</button>`
          : cadBlock(g, true); })()}
        <div class="row" style="margin-top:8px"><button class="btn ghost small" data-no="${esc(g.id)}">${t('admin.val.refuse')}</button></div></li>`).join('')}</ul>` : `<p class="hint">${t('admin.val.none')}</p>`}
      <p class="hint">${t('admin.val.hint')}</p>
    </div>`;
  const inner = one ? fiche(one) : sub === 'validar' ? toValidate : sub === 'cadastur' ? (expiring.length ? `<div class="card"><h2>${t('admin.cad.expiring')}</h2><ul class="list">${expiring.map((g) => `<li>
      <div class="spread"><b>${esc(g.name)}</b><span class="badge ${g.cadasturValidUntil && g.cadasturValidUntil >= today ? 'warn' : 'bad'}">${g.cadasturValidUntil ? t('admin.cad.until.short', { date: fmtDay(g.cadasturValidUntil, lang) }) : t('admin.cad.never')}</span></div>
      <div class="hint">${esc(city(g.cityId)?.licenseLabel || '')} ${esc(g.license || '')}</div>${cadBlock(g)}</li>`).join('')}</ul></div>` : `<p class="hint">${t('admin.gf.cadnone')}</p>`) : sub === 'encerrados' ? (closedCard(closed) || `<p class="hint">${t('admin.find.none')}</p>`) : listHtml;
  return {
    html: `${one ? '' : subNav}${inner}`,
    mount(root, ctx) {
      // v204 : notifications push du guide (appareils + essai).
      const pd = root.querySelector('[data-push-dev]');
      if (pd) store.adminPushDevices().then((m) => {
        if (!m) return;
        const n = Number(m[pd.dataset.pushDev] || 0);
        pd.innerHTML = `${t(n ? 'push.adm.n' : 'push.adm.none', { n })}${n ? ` <button type="button" class="btn small secondary" data-push-test>${t('push.adm.test')}</button>` : ''}`;
        const b = pd.querySelector('[data-push-test]');
        if (b) b.onclick = async () => { b.disabled = true; const r = await store.adminPushTest(pd.dataset.pushDev).catch(() => null); notify(tRaw(r && r.ok ? 'push.adm.sent' : 'err.generic')); b.disabled = false; };
      });
      const gq = root.querySelector('#gf-q'); const gst = root.querySelector('#gf-st'); const gro = root.querySelector('#gf-role');   // v179
      if (gq) {
        const strip = (x) => x.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
        const filter = () => { let n = 0; const q = strip(gq.value.trim());
          root.querySelectorAll('#gf-list > li').forEach((li) => { const ok = (!gst.value || li.dataset.st === gst.value) && (!gro.value || li.dataset.role === gro.value) && strip(li.dataset.q).indexOf(q) >= 0; li.hidden = !ok; if (ok) n += 1; });
          root.querySelector('#gf-none').hidden = n > 0; };
        gq.oninput = filter; gst.onchange = filter; gro.onchange = filter;
      }
      root.querySelectorAll('[data-dup-ok]').forEach((b) => { b.onclick = async () => {
        const [kind, key] = b.dataset.dupOk.split('|'); const note = (root.querySelector(`[data-dup-note="${b.dataset.dupOk}"]`) || {}).value || '';
        b.disabled = true;
        try { await store.adminGuideDuplicateOk(kind, key, note); ctx.refresh(tRaw('dup.done')); } catch { b.disabled = false; notify(tRaw('err.generic')); }
      }; });
      root.querySelectorAll('[data-ph-ok],[data-ph-no]').forEach((b) => { b.onclick = async () => {
        const id = b.dataset.phOk || b.dataset.phNo; const ok = !!b.dataset.phOk;
        const why = ok ? null : (root.querySelector(`[data-ph-why="${id}"]`) || {}).value || 'other';
        b.disabled = true;
        try { await store.adminPhotoDecide(id, ok, why); ctx.refresh(tRaw(ok ? 'ph.admin.done.ok' : 'ph.admin.done.no')); } catch { b.disabled = false; notify(tRaw('err.generic')); }
      }; });
      root.querySelectorAll('[data-cad-open]').forEach((b) => { b.onclick = () => {
        const g = guides.find((x) => x.id === b.dataset.cadOpen);
        openSheet(`${esc(g.name)} · ${esc(g.license || '')}${g.cpf ? ` · CPF ${esc(fmtTaxId(g.cpf))}` : ''}${g.cnpj ? ` · CNPJ ${esc(fmtTaxId(g.cnpj))}` : ''}`, `<iframe src="${CADASTUR_URL}" title="Cadastur"></iframe>`);
      }; });
      // Certificat officiel : le lien du QR Code Cadastur, construit à partir du numéro.
      root.querySelectorAll('[data-cad-cert]').forEach((b) => { b.onclick = () => {
        const g = guides.find((x) => x.id === b.dataset.cadCert);
        const num = b.closest('form.cadform')?.number.value || g.cadasturNumber || g.license;
        const url = cadasturLink(num);
        if (!url) { notify(tRaw('admin.cad.err.number')); return; }
        openSheet(`${esc(g.name)} · Cadastur ${esc(fmtCadastur(num))}`, `<iframe src="${esc(url)}" title="Cadastur"></iframe>`);
      }; });
      root.querySelectorAll('form.cadform input[name="number"]').forEach(maskCadastur);
      root.querySelectorAll('[data-cad-proof]').forEach((b) => { b.onclick = async () => {
        const src = await store.cadasturProof(b.dataset.cadProof).catch(() => '');
        if (!src) { notify(tRaw('err.generic')); return; }
        openSheet(t('admin.cad.proof'), `<div class="sheet-body"><img src="${esc(src)}" alt=""></div>`);
      }; });
      root.querySelectorAll('form.cadform').forEach((f) => { f.onsubmit = async (e) => {
        e.preventDefault();
        const file = f.shot.files[0];
        if (!file || !f.until.value || !f.number.value.trim()) { notify(tRaw('admin.cad.required')); return; }
        try {
          const proof = await photoToJpeg(file, 1200, 0.72);
          const r = await store.recordCadasturCheck(f.dataset.id, f.until.value, proof, f.number.value.trim(), null);
          const errs = { date: 'admin.cad.err.date', number: 'admin.cad.err.number', category: 'admin.cad.err.category', cpf: 'admin.cad.err.cpf' }; // « cpf » = CPF ou CNPJ du guide
          if (!r || !r.ok) { notify(tRaw(errs[r && r.reason] || 'err.generic')); return; }
          if (f.dataset.validate) { await store.setGuideStatus(f.dataset.id, 'validated'); ctx.refresh(tRaw('admin.val.accepted')); }
          else ctx.refresh(tRaw('admin.cad.saved'));
        } catch { notify(tRaw('err.generic')); }
      }; });
      mountActive(root, ctx);
      mountPlus(root, ctx);
      root.querySelectorAll('[data-ok]').forEach((b) => { b.onclick = async () => { await store.setGuideStatus(b.dataset.ok, 'validated'); ctx.refresh(tRaw('admin.val.accepted')); }; });
      root.querySelectorAll('[data-no]').forEach((b) => { b.onclick = async () => { await store.setGuideStatus(b.dataset.no, 'refused'); ctx.refresh(tRaw('admin.val.refused')); }; });
    },
  };
}

function receiptCell(pay) {
  const r = pay.receipt;
  if (!r || !r.data) return `<span class="hint">${t('admin.pay.noreceipt')}</span>`;
  if (r.type?.startsWith('image/')) return `<a href="#" data-receipt="${esc(pay.id)}" class="receipt"><img src="${r.data}" alt="${esc(r.name)}"></a>`;
  return `<a href="#" data-receipt="${esc(pay.id)}">${esc(r.name)}</a>`;
}

// Paiements reçus des partenaires : l'admin saisit le montant réellement reçu (doit être égal au total déclaré).
// v183 : accès du comptable + ses avis.
async function ltdaAdmin(data) {
  const [a, r] = await Promise.all([contadoresAdmin(data), reviewsCard()]);
  return { html: `${r.html}${a.html}`, mount(root, ctx) { if (a.mount) a.mount(root, ctx); r.mount(root, ctx); } };
}
async function payments({ paymentList, visits, partner, cur, city }) {
  const lang = getLang();
  const docBCard = `<a class="card ios-row" href="#/factures"><span style="flex:1;min-width:0"><b>${t('admin.tab.factures')}</b><br><small class="hint">${t('admin.desc.factures')}</small></span><span class="ios-chev" aria-hidden="true">›</span></a>`;   // v182
  const open = paymentList.filter((y) => y.status === 'submitted');
  const chk = open.length ? await store.adminPixCheck() : null;   // v176 (script 109)
  const done = paymentList.filter((y) => y.status !== 'submitted').slice(0, 30);
  const covered = (y) => visits.filter((v) => v.paymentId === y.id);
  return {
    html: `<div class="card">
      <h2>${t('admin.pay.title')}${tip('admin.pay.hint2')}</h2>
      ${bankImportHtml(chk)}
      ${open.length ? `<ul class="list">${open.map((y) => {
        const p = partner(y.partnerId);
        // v95 : un Pix de groupe couvre plusieurs lojas : détail par loja.
        const byShop = {};
        covered(y).forEach((v) => { const k = partner(v.partnerId)?.name || '?'; (byShop[k] = byShop[k] || []).push(v); });
        const lines = y.groupId
          ? Object.keys(byShop).sort().map((k) => `<div class="hint"><b>${esc(k)}</b> : ${byShop[k].map((v) => `${esc(store.txNum(v.num))} (${cur(v.dueCents ?? v.declaredCents, p?.cityId)})`).join(' · ')} = <b>${cur(byShop[k].reduce((s2, v) => s2 + (v.dueCents ?? v.declaredCents ?? 0), 0), p?.cityId)}</b></div>`).join('')
          : `<div class="hint">${covered(y).map((v) => `${esc(store.txNum(v.num))} (${cur(v.declaredCents, p?.cityId)})`).join(' · ')}</div>`;
        return `<li>
        <div class="spread"><b>${t('admin.pay.num', { num: y.num })} · ${y.groupId ? `${t('admin.grp.pix')} · ` : ''}${esc(p?.name)} → ${cur(y.cents, p?.cityId)}</b><span class="badge">${t(`method.${y.method}`)}</span></div>
        <div class="hint">${fmtMoment(y.submittedAt, lang, city(p?.cityId)?.timezone)}${y.pixRef ? ` · Pix ${esc(y.pixRef)}` : ''}</div>
        ${lines}
        ${bankBadge(chk && chk.payments[y.id])}
        <div style="margin:8px 0">${receiptCell(y)}</div>
        <form class="verify row" data-id="${esc(y.id)}" style="align-items:flex-end">
          <div class="field" style="margin:0"><label>${t('admin.pay.received')}</label><input name="cents" inputmode="numeric" data-money style="width:130px" placeholder="${(y.cents / 100).toFixed(2).replace('.', ',')}"></div>
          <div class="field" style="margin:0;flex:1"><label>${t('admin.pay.pixref')}</label><input name="ref" value="${esc(y.pixRef || '')}"></div>
          <button class="btn small">${t('admin.pay.confirm')}</button>
        </form>
        <form class="reject row" data-id="${esc(y.id)}" style="align-items:flex-end;margin-top:6px">
          <div class="field" style="margin:0;flex:1"><input name="reason" placeholder="${t('admin.pay.reason')}"></div>
          <button class="btn ghost small">${t('admin.pay.reject')}</button>
        </form></li>`;
      }).join('')}</ul>` : `<p class="hint">${t('admin.pay.none')}</p>`}
    </div>
    ${done.length ? `<div class="card"><h2>${t('admin.pay.history')}</h2><div class="table-wrap"><table>
      <tr><th>N°</th><th>${t('admin.part.title')}</th><th>${t('common.amount')}</th><th>${t('admin.col.status')}</th><th>Pix</th></tr>
      ${done.map((y) => `<tr><td>${y.num}</td><td>${esc(partner(y.partnerId)?.name)}</td><td>${cur(y.receivedCents ?? y.cents, partner(y.partnerId)?.cityId)}</td><td>${t(`payment.${y.status}`)}${y.note ? ` · ${esc(y.note)}` : ''}</td><td>${esc(y.pixRef || '')}</td></tr>`).join('')}
    </table></div></div>` : ''}
    ${docBCard}`,
    mount(root, ctx) {
      mountBankImport(root, ctx);
      root.querySelectorAll('[data-copy]').forEach((a) => { a.onclick = async (e) => {
        e.preventDefault();
        try { await navigator.clipboard.writeText(a.dataset.copy); notify(tRaw('docb.copied')); } catch { prompt('', a.dataset.copy); }
      }; });
      root.querySelectorAll('form.verify').forEach((f) => {
        f.onsubmit = async (e) => {
          e.preventDefault();
          const y = open.find((x) => x.id === f.dataset.id);
          const got = f.cents.value.trim() === '' ? y.cents : parseCents(f.cents.value);
          if (got == null) { notify(tRaw('admin.err.amount')); return; }
          let cancelled = false;
          const r = await confirmWithBank((force) => store.verifyPaymentChecked(y.id, got, f.ref.value.trim(), force)).then((x) => { cancelled = x === null; return x; }).catch(() => null);
          if (cancelled) return;
          if (!r) { notify(tRaw('err.generic')); return; }
          if (!r.ok) { notify(tRaw(`admin.pay.err.${r.reason}`, { expected: cur(r.expected) })); return; }
          ctx.refresh(tRaw('admin.pay.confirmed'));
        };
      });
      root.querySelectorAll('form.reject').forEach((f) => {
        f.onsubmit = async (e) => {
          e.preventDefault();
          if (!f.reason.value.trim()) { notify(tRaw('admin.err.reason')); return; }
          const ok = await store.rejectPayment(f.dataset.id, f.reason.value.trim()).catch(() => false);
          if (ok) ctx.refresh(tRaw('admin.pay.rejected')); else notify(tRaw('err.generic'));
        };
      });
      root.querySelectorAll('[data-receipt]').forEach((a) => {
        a.onclick = async (e) => {
          e.preventDefault();
          const y = open.find((x) => x.id === a.dataset.receipt);
          openFile({ src: y.receipt.data, type: y.receipt.type, name: y.receipt.name });   // v208
        };
      });
    },
  };
}

// Reversements : « lancer » (montant figé, statut en cours), puis « confirmer » avec la référence du virement.
// Parrainage V1 : activation par guide, progression, clôture mensuelle, validation et versement des primes.
async function referral({ cur, guide }) {
  const lang = getLang();
  const list = await store.adminReferrals();
  const day = (d) => (d ? fmtDay(String(d).slice(0, 10), lang) : '');
  const money_ = (n, id) => cur(Number(n), guide(id)?.cityId);
  const lastMonth = (() => { const d = new Date(); d.setDate(1); d.setMonth(d.getMonth() - 1); return d.toISOString().slice(0, 7); })();
  const rewards = list.flatMap((r) => r.rewards.map((w) => ({ ...w, parrain: r.name, gid: r.guide_id })));
  const todo = rewards.filter((w) => w.status === 'estimated' || w.status === 'validated');
  const item = (r) => {
    const q = r.filleuls.filter((f) => f.qualified_at).length;
    return `<li>
      <div class="spread"><b>${esc(r.name)} <span class="hint">${esc(r.code || '')}</span></b>
        <label style="white-space:nowrap"><input type="checkbox" data-ref-on="${esc(r.guide_id)}"${r.enabled ? ' checked' : ''}> ${t('admin.ref.enabled')}</label></div>
      <div class="hint">${t('admin.ref.line', { n: r.filleuls.length, q: Math.min(q, r.settings.needed), need: r.settings.needed })}${r.qualified_at ? ` · ${t('admin.ref.period', { start: day(r.qualified_at), end: day(r.period_end) })}` : ''}</div>
      ${r.filleuls.length ? `<div class="hint">${r.filleuls.map((f) => `${esc(f.label)} (${f.tx} tx${f.qualified_at ? ' ✓' : ''})`).join(' · ')}</div>` : ''}
    </li>`;
  };
  const wItem = (w) => `<li>
      <div class="spread"><b>${esc(w.parrain)} ← ${esc(w.filleul || '')} · ${esc(String(w.month).slice(0, 7))}</b><b>${money_(w.reward_cents, w.gid)}</b></div>
      <div class="hint">${t(`admin.ref.st.${w.status}`)} · ${t('admin.ref.base', { k: money_(w.k_cents, w.gid), n: w.tx })}</div>
      ${w.status === 'estimated' ? `<div class="row" style="margin-top:6px"><button class="btn small" data-rw-ok="${esc(w.id)}">${t('admin.ref.validate')}</button>
        <button class="btn ghost small" data-rw-cancel="${esc(w.id)}">${t('admin.ref.cancel')}</button></div>` : ''}
      ${w.status === 'validated' ? `<form class="rw-pay" data-id="${esc(w.id)}" data-cents="${Number(w.reward_cents) || ''}" style="margin-top:6px">
        ${receiptZone()}
        <div class="row" style="align-items:flex-end;margin-top:6px">
        <div class="field" style="margin:0;flex:1"><label>${t('admin.out.ref')}</label><input name="ref" required placeholder="E2E…"></div>
        <button class="btn small">${t('admin.ref.paid')}</button></div></form>` : ''}
    </li>`;
  return {
    html: `<div class="card">
      <h2>${t('admin.ref.title')}${tip('admin.ref.hint')}</h2>
      ${list.length ? `<ul class="list">${list.map(item).join('')}</ul>` : `<p class="hint">${t('admin.ref.none')}</p>`}
    </div>
    <form class="card" id="ref-close">
      <h2>${t('admin.ref.close')}</h2>
      <p class="hint">${t('admin.ref.close.hint')}</p>
      <div class="row" style="align-items:flex-end"><div class="field" style="margin:0"><label for="ref-month">${t('admin.ref.month')}</label>
        <input id="ref-month" name="month" type="month" value="${lastMonth}" required></div>
        <button class="btn">${t('admin.ref.close.go')}</button></div>
    </form>
    <div class="card">
      <h2>${t('admin.ref.todo')}</h2>
      ${todo.length ? `<ul class="list">${todo.map(wItem).join('')}</ul>` : `<p class="hint">${t('admin.ref.todo.none')}</p>`}
    </div>`,
    mount(root, ctx) {
      root.querySelectorAll('[data-ref-on]').forEach((b) => {
        b.onchange = async () => { await store.setReferralEnabled(b.dataset.refOn, b.checked); ctx.refresh(tRaw('common.saved')); };
      });
      root.querySelector('#ref-close').onsubmit = async (e) => {
        e.preventDefault();
        const n = await store.closeReferralMonth(`${e.target.month.value}-01`);
        ctx.refresh(tRaw('admin.ref.closed', { n }));
      };
      root.querySelectorAll('[data-rw-ok]').forEach((b) => {
        b.onclick = async () => { await store.setReferralReward(b.dataset.rwOk, 'validate'); ctx.refresh(tRaw('common.saved')); };
      });
      root.querySelectorAll('[data-rw-cancel]').forEach((b) => {
        b.onclick = async () => {
          const why = prompt(tRaw('admin.ref.cancel.why'));
          if (!why) return;
          await store.setReferralReward(b.dataset.rwCancel, 'cancel', why);
          ctx.refresh(tRaw('common.saved'));
        };
      });
      root.querySelectorAll('form.rw-pay').forEach((f) => {
        f.onsubmit = async (e) => {
          e.preventDefault();
          const ok = await store.setReferralReward(f.dataset.id, 'pay', e.target.ref.value);
          if (ok) await store.attachReceipt('reward', f.dataset.id, f._receipt, e.target.ref.value.trim());
          ctx.refresh(tRaw(ok ? 'admin.ref.paid.done' : 'err.generic'), ok ? 'ok' : 'bad');
        };
      });
      mountReceipts(root, { input: (f) => f.ref, expect: (f) => (f.dataset.cents ? Number(f.dataset.cents) : null) });
    },
  };
}

// Pourquoi un virement de commissions est bloqué (même règle que la base, payout_block_reason).
// v103 : compte actif dès l'e-mail confirmé ; à valider tant que Kombrio ne l'a pas vérifié (virements bloqués).
const toVerify = (g) => g.status === 'pending' || (g.status === 'validated' && g.verifiedAt === null);
const blockReason = (g, payoutList) => {
  if (g.verifiedAt === null) return 'verify';
  if (g.pixStatus === undefined) return null;
  if (!g.cpf) return 'cpf';
  if (g.pixStatus !== 'verified') return 'pix';
  // v152 : plus de blocage « réception à confirmer » (le guide confirme sa clé AVANT le virement).
  return null;
};
// v152 : messages WhatsApp au guide, dans sa langue (pt par défaut).
const WA = {
  ask: { pt: 'Olá {name}! A Kombrio preparou o seu repasse nº {num} ({amount}). Antes do envio, confirme no app que a sua chave Pix é a correta: {link}',
    fr: 'Bonjour {name} ! Kombrio a préparé votre virement n° {num} ({amount}). Avant l’envoi, confirmez dans l’app que votre clé Pix est la bonne : {link}',
    en: 'Hello {name}! Kombrio has prepared your payment no. {num} ({amount}). Before it is sent, please confirm in the app that your Pix key is correct: {link}',
    es: '¡Hola {name}! Kombrio preparó su pago n.º {num} ({amount}). Antes del envío, confirme en la app que su clave Pix es la correcta: {link}',
    de: 'Hallo {name}! Kombrio hat Ihre Auszahlung Nr. {num} ({amount}) vorbereitet. Bitte bestätigen Sie vor dem Versand in der App, dass Ihr Pix-Schlüssel stimmt: {link}' },
  paid: { pt: 'Olá {name}! A Kombrio enviou {amount} para a sua chave Pix {key} em {date} (repasse nº {num}, ref. {ref}). Comprovante e detalhes no app: {link}',
    fr: 'Bonjour {name} ! Kombrio a envoyé {amount} sur votre clé Pix {key} le {date} (virement n° {num}, réf. {ref}). Comprovante et détail dans l’app : {link}',
    en: 'Hello {name}! Kombrio sent {amount} to your Pix key {key} on {date} (payment no. {num}, ref. {ref}). Receipt and details in the app: {link}',
    es: '¡Hola {name}! Kombrio envió {amount} a su clave Pix {key} el {date} (pago n.º {num}, ref. {ref}). Comprobante y detalles en la app: {link}',
    de: 'Hallo {name}! Kombrio hat am {date} {amount} an Ihren Pix-Schlüssel {key} gesendet (Auszahlung Nr. {num}, Ref. {ref}). Beleg und Details in der App: {link}' },
};
const waMsg = (kind, g, vars) => (WA[kind][(g && g.lang) || 'pt'] || WA[kind].pt).replace(/\{(\w+)\}/g, (_, k) => (vars[k] ?? ''));
const keyOk = (p, g) => !p.keyCheck || (p.keyCheck === 'confirmed' && p.keyCheckVersion === (g && g.pixKeyVersion) && g.pixStatus === 'verified');
let wkBal = null;   // v203 : solde Asaas gardé 2 min (la page se remet à jour toute seule)
// v219 : relevé d'un virement Pix (le même que celui du guide) : une ligne par passage, INSS, net, total. #/payouts/<id>
async function payoutStatementAdmin(id) {
  const s = await store.payoutStatement(id).catch(() => null);
  if (!s || !s.payout) return { html: `<a class="ios-back no-print" href="#/payouts"><span aria-hidden="true">‹</span> ${t('admin.tab.payouts')}</a><div class="card"><p>${t('err.generic')}</p></div>` };
  const lang = getLang(); const P = s.payout; const tz = s.city.timezone;
  const c = (n) => cents(n ?? 0, s.city.currency, lang);
  const taxLabel = s.guide.tax_kind === 'cnpj' ? 'CNPJ' : 'CPF';
  const lines = (s.lines || []).filter((l) => l.gross_cents > 0);
  return {
    html: `<a class="ios-back no-print" href="#/payouts"><span aria-hidden="true">‹</span> ${t('admin.tab.payouts')}</a>
    <div class="card">
      <div class="hint">KOMBRIO</div>
      <h1 style="margin:2px 0">${t('po.title', { num: P.num })}</h1>
      <p class="hint">${esc(s.guide.name)} · ${taxLabel} ${esc(s.guide.tax_id ? fmtTaxId(s.guide.tax_id) : '—')} · Pix ${esc(s.guide.pix_key || '—')}</p>
      <div class="table-wrap"><table>
        <tr><td>${t('po.status')}</td><td style="text-align:right">${t(P.status === 'paid' ? 'g.payout.paid' : 'status.payout_pending')}${P.paid_at ? ` · ${esc(fmtMoment(P.paid_at, lang, tz))}` : ''}</td></tr>
        <tr><td>${t('po.ref')}</td><td style="text-align:right">${esc(P.reference || '—')}</td></tr>
        <tr><td>${t('po.adm.gross')}</td><td style="text-align:right">${c(P.gross_cents)}</td></tr>
        <tr><td>${t('po.inss')}</td><td style="text-align:right">${P.inss_cents ? `− ${c(P.inss_cents)}` : '—'}</td></tr>
        ${(P.irrf_pf_cents || 0) + (P.irrf_pj_cents || 0) ? `<tr><td>${t('po.irrf')}</td><td style="text-align:right">− ${c((P.irrf_pf_cents || 0) + (P.irrf_pj_cents || 0))}</td></tr>` : ''}
        <tr><td><b>${t('po.adm.net')}</b></td><td style="text-align:right"><b>${c(P.net_cents)}</b></td></tr>
      </table></div>
      <h2 style="margin-top:16px">${t('po.visits')}</h2>
      ${payoutVisitsTable(s, c, lang)}
      ${(s.adjustments || []).length ? `<h2 style="margin-top:16px">${t('guide.adj.title')}</h2><div class="table-wrap"><table>
        ${s.adjustments.map((a) => `<tr><td>${esc(store.adjNum(a.num))}</td><td>${esc(store.txNum(a.visit_num))}</td><td>${esc(a.partner)}</td><td>${c(a.guide_delta)}</td><td>${esc(a.reason || '')}</td></tr>`).join('')}
      </table></div>` : ''}
      ${lines.length ? `<h2 style="margin-top:16px">${t('po.by.partner')}</h2><div class="table-wrap"><table>
        <tr><th>${t('guide.col.partner')}</th><th></th><th style="text-align:right">${t('po.adm.gross')}</th><th style="text-align:right">${t('po.col.inss')}</th><th style="text-align:right">${t('po.col.net')}</th></tr>
        ${lines.map((l) => `<tr><td>${esc(l.partner)}</td><td>${l.tax_kind === 'cnpj' ? 'NFS-e' : 'RPA'}</td><td style="text-align:right">${c(l.gross_cents)}</td><td style="text-align:right">${l.inss_cents ? `− ${c(l.inss_cents)}` : '—'}</td><td style="text-align:right">${c(l.net_cents)}</td></tr>`).join('')}
      </table></div>` : ''}
      <div class="row no-print" style="margin-top:10px"><button class="btn secondary" id="po-print">${t('report.print')}</button></div>
    </div>`,
    mount(root) { root.querySelector('#po-print').onclick = (e) => pdfButton(e.currentTarget, () => pagePdf(root), `kombrio-pagamento-${id}.pdf`); },
  };
}

async function payouts({ guides, visits, payoutList, adjustments, cur, guide, partner, rest = [] }) {
  if (rest[0]) return payoutStatementAdmin(rest[0]);
  const lang = getLang();
  // v65 : envoi par Pix Banco Inter. « Payé » seulement quand la banque confirme (E2E) ; la saisie manuelle reste possible.
  const interBlock = (p) => {
    const st = p.interStatus;
    const head = st ? `<div class="notice ${/FALHOU|ERRO/.test(st) ? 'bad' : 'warn'}" style="margin:8px 0 0"><b>${t('inter.st', { st: esc(st) })}</b>
        ${p.interRecebedor ? `<br>${t('inter.holder', { name: esc(p.interRecebedor) })} ${p.interHolderOk === false ? `<b>· ${t('inter.holder.ko')}</b>` : p.interHolderOk ? '✓' : ''}` : ''}
        ${p.interError ? `<br><span class="hint">${esc(p.interError.slice(0, 160))}</span>` : ''}</div>` : '';
    const btn = p.interCodigo
      ? `<button class="btn small secondary" data-inter-check="${esc(p.id)}" style="margin-top:8px">${t('inter.check')}</button>`
      : `<span data-inter-live><button class="btn small" data-inter-send="${esc(p.id)}" style="margin-top:8px">${t('inter.send')}</button></span>`;
    return head + btn;
  };
  const due = guides.map((g) => {
    const items = visits.filter((v) => v.guideId === g.id && v.status === 'received');
    const adj = sumOf(openAdjustments(adjustments, g.id), 'guideDelta');
    return { g, items, adj, total: sumOf(items, 'guideCents') + adj };
  }).filter((x) => x.total > 0);
  const running = payoutList.filter((p) => p.status === 'in_progress');
  const paid = payoutList.filter((p) => p.status === 'paid');
  const receiptIds = new Set((await store.receiptIndex()).map((r) => `${r.kind}:${r.ref_id}`));
  // v96 : NFS-e des guides payés en CNPJ (une par partenaire) : le virement attend qu'elles soient toutes là.
  const nfAll = await store.payoutNfLines(running.map((p) => p.id));
  const nfOf = (id) => nfAll.filter((l) => l.payout_id === id && l.tax_kind === 'cnpj' && Number(l.gross_cents) > 0);
  const nfMissing = (id) => nfOf(id).filter((l) => !l.nf_at || l.nf_check === null).length;
  // v152 : le guide confirme sa clé Pix dans son app avant le virement ; bouton WhatsApp pour le lui demander.
  const keyBlock = (p) => {
    if (!p.keyCheck) return '';
    const g = guide(p.guideId) || {};
    if (keyOk(p, g)) return `<div class="notice ok" style="margin:8px 0 0">${t('kc.adm.ok', { key: esc(p.keyMasked || maskPixTyped(g.pixKey, g.pixKeyType)), at: p.keyCheckAt ? esc(fmtMoment(p.keyCheckAt, lang)) : '' })}</div>`;
    const wa = waText(g.phone, waMsg('ask', g, { name: String(g.name || '').split(' ')[0], num: p.num, amount: cents(p.cents, 'BRL', g.lang || 'pt'), link: 'https://app.kombrio.com.br/guide/#/ganhos' }));
    return `<div class="notice warn" style="margin:8px 0 0"><b>${t(p.keyCheck === 'refused' ? 'kc.adm.refused' : 'kc.adm.waiting')}</b>
      <div class="hint">${t('kc.adm.hint')}${p.keyRemindedAt ? ` · ${t('kc.adm.reminded', { at: esc(fmtMoment(p.keyRemindedAt, lang)) })}` : ''}</div>
      ${p.keyCheck === 'waiting' && wa ? `<a class="btn small secondary" style="margin-top:8px" href="${esc(wa)}" target="_blank" rel="noopener">${t('kc.adm.wa')}</a>` : ''}
      ${p.keyCheck === 'waiting' && !wa ? `<div class="hint">${t('kc.adm.nophone')}</div>` : ''}</div>`;
  };
  const nfBlock = (p) => {
    const ls = nfOf(p.id); if (!ls.length) return '';
    const miss = nfMissing(p.id);
    return `<div class="notice ${miss ? 'warn' : 'ok'}" style="margin:8px 0 0"><b>${t(miss ? 'admin.nf.missing' : 'admin.nf.ok', { n: miss, total: ls.length })}</b>
      ${ls.map((l) => `<div class="hint">${esc(partner(l.partner_id)?.name || '?')} · ${l.nf_at ? `NFS-e nº ${esc(l.nf_number || '')} <a href="#" data-nf-po="${esc(p.id)}" data-nf-pa="${esc(l.partner_id)}">${t('admin.nf.view')}</a> ${l.nf_check === 'xml_ok' ? `<span class="badge ok">${t('fa.nf.xml')}</span>` : l.nf_check === 'manual' ? `<span class="badge ok">${t('fa.nf.manual')}</span>` : l.nf_check === null ? `<button type="button" class="btn small" data-nf-ok="${esc(p.id)}" data-pa="${esc(l.partner_id)}">${t('fa.nf.check')}</button>` : ''}` : `<b>${t('admin.nf.none')}</b>`}</div>`).join('')}</div>`;
  };
  // v203 : virements de la semaine (décision de JC) : le lundi, au-dessus de R$ 100 ; la dernière semaine du mois, tout est soldé.
  const now = new Date();
  const monthEnd = new Date(now.getTime() + 7 * 864e5).getMonth() !== now.getMonth();
  const wkMin = monthEnd ? 1 : 10000;
  const week = due.map(({ g, items, total }) => { const why = blockReason(g, payoutList); return { g, n: items.length, total, why, small: !why && total < wkMin }; });
  const wkSub = (w) => w.why ? t(`wk.why.${w.why}`) : w.small ? t('wk.small') : t('wk.line', { n: w.n });
  const weekCard = week.length ? `<div class="card" id="wk">
      <h2>${t('wk.title')}</h2>
      <p class="hint">${t(monthEnd ? 'wk.rule.end' : 'wk.rule', { day: esc(fmtDay(now.toISOString().slice(0, 10), lang)) })}</p>
      <div style="background:var(--brand);color:var(--brand-ink);border-radius:16px;padding:16px;margin:10px 0">
        <div style="font-size:14px">${t('wk.now')}</div><b id="wk-total" style="font-size:30px;display:block"></b>
        <span id="wk-count" style="font-size:14px"></span> <span id="wk-bal" style="font-size:14px"></span></div>
      <ul class="list">${week.map((w) => `<li><label style="display:flex;align-items:center;gap:12px;cursor:${w.why ? 'default' : 'pointer'}">
        <input type="checkbox" data-wk="${esc(w.g.id)}" data-c="${w.total}"${!w.why && !w.small ? ' checked' : ''}${w.why ? ' disabled' : ''} style="width:22px;height:22px">
        <span style="flex:1;min-width:0"><b>${esc(w.g.name)}</b><span class="hint" style="display:block">${wkSub(w)}</span></span>
        <b${w.why ? ' class="hint"' : ''}>${cur(w.total, w.g.cityId)}</b></label><div data-wk-st="${esc(w.g.id)}"></div></li>`).join('')}</ul>
      <div id="wk-act" style="margin-top:10px"><button type="button" class="btn" id="wk-go" style="width:100%"></button>
        <p class="hint" style="text-align:center">${t('wk.uncheck')}</p></div>
      <form id="wk-code" hidden style="margin-top:10px">
        <b>${t('mfa.code.title')}</b><p class="hint">${t('mfa.code.hint')}</p>
        <div class="field"><label for="wk-c">${t('mfa.code.label')}</label><input id="wk-c" name="code" inputmode="numeric" autocomplete="one-time-code" maxlength="6" required style="font-size:24px;letter-spacing:6px;text-align:center"></div>
        <button class="btn" style="width:100%">${t('wk.send')}</button>
        <button type="button" class="btn ghost" id="wk-back" style="width:100%;margin-top:6px">${t('wk.back')}</button>
      </form></div>` : `<div class="card" id="wk-none"><h2>${t('wk.title')}</h2><p class="hint">${t(monthEnd ? 'wk.rule.end' : 'wk.rule', { day: esc(fmtDay(now.toISOString().slice(0, 10), lang)) })}</p><p>${t('wk.none')}</p></div>`;
  return {
    html: `${weekCard}<div class="card" id="j1"><h2>${t('admin.j1.title')}</h2><p class="hint">…</p></div>
    <div class="card">
      <h2>${t('admin.out.title')}${tip('admin.out.hint2')}</h2>
      ${due.length ? `<ul class="list">${due.map(({ g, items, adj, total }) => `<li>
        <div class="spread"><b>${esc(g.name)}</b><b>${cur(total, g.cityId)}</b></div>
        <div class="hint">${t('admin.out.line', { n: items.length, pix: g.pixKey || tRaw('admin.missing'), cpf: g.taxKind === 'cnpj' && g.cnpj ? `CNPJ ${fmtTaxId(g.cnpj)}` : g.cpf ? `CPF ${fmtTaxId(g.cpf)}` : tRaw('admin.missing') })}</div>
        <div class="hint">${items.map((v) => esc(store.txNum(v.num))).join(' · ')}${adj ? ` · ${t('admin.out.adj', { amount: cur(adj, g.cityId) })}` : ''}</div>
        ${items.some((v) => (v.guideTaxKind || g.taxKind) === 'cpf') ? `<div class="hint">${t('admin.out.inss.hint')}</div>` : ''}
        ${blockReason(g, payoutList) ? `<div class="notice warn" style="margin-top:8px">${t(`admin.out.blocked.${blockReason(g, payoutList)}`)}</div>`
          : `<button class="btn small" style="margin-top:8px" data-start="${esc(g.id)}">${t('admin.out.start')}</button>`}
      </li>`).join('')}</ul>` : `<p class="hint">${t('admin.out.none')}</p>`}
    </div>
    ${running.length ? `<div class="card"><h2>${t('admin.out.running')}</h2><ul class="list">${running.map((p) => `<li>
        <div class="spread"><b>${t('admin.out.num', { num: p.num })} · ${esc(guide(p.guideId)?.name)}</b><b>${cur(p.cents, guide(p.guideId)?.cityId)}</b></div>
        ${p.inssCents ? `<div class="hint">${t('admin.out.breakdown', { gross: cur(p.grossCents, guide(p.guideId)?.cityId), inss: cur(p.inssCents, guide(p.guideId)?.cityId) })}</div>` : ''}
        ${p.irrfCents ? `<div class="hint">${t('admin.out.irrf', { amount: cur(p.irrfCents, guide(p.guideId)?.cityId) })}</div>` : ''}
        <div class="hint">${t('admin.out.sendnet', { amount: cur(p.cents, guide(p.guideId)?.cityId) })} · Pix : ${esc(guide(p.guideId)?.pixKey || tRaw('admin.missing'))}</div>
        ${keyBlock(p)}
        ${nfBlock(p)}
        ${nfMissing(p.id) || !keyOk(p, guide(p.guideId)) ? '' : interBlock(p)}
        ${nfMissing(p.id) || !keyOk(p, guide(p.guideId)) ? '' : `<form class="confirm" data-id="${esc(p.id)}" data-cents="${p.cents}" style="margin-top:6px">
          ${receiptZone()}
          <div class="row" style="align-items:flex-end;margin-top:6px">
          <div class="field" style="margin:0;flex:1"><label>${t('admin.out.ref')}</label><input name="ref" placeholder="E2E… / n° de virement"></div>
          <button class="btn small">${t('admin.out.confirm2')}</button></div>
        </form>`}
        ${!p.interCodigo ? `<div style="margin-top:8px"><button type="button" class="btn small ghost" data-cancel-payout="${esc(p.id)}" data-num="${p.num}">${t('admin.out.cancel')}</button></div>` : ''}</li>`).join('')}</ul></div>` : ''}
    <div class="card">
      <h2>${t('admin.out.history')}</h2>
      ${paid.length ? `<div class="table-wrap"><table>
        <tr><th>N°</th><th>${t('common.date')}</th><th>${t('common.guide')}</th><th>${t('admin.out.gross')}</th><th>INSS</th><th>${t('admin.out.net')}</th><th>${t('admin.out.ref')}</th><th>WhatsApp</th></tr>
        ${paid.map((p) => `<tr><td><a href="#/payouts/${esc(p.id)}" title="${esc(tRaw('po.open'))}">${p.num}</a></td><td>${fmtMoment(p.paidAt || p.at, lang)}</td><td>${esc(guide(p.guideId)?.name)}</td><td>${cur(p.grossCents, guide(p.guideId)?.cityId)}</td><td>${p.inssCents ? cur(p.inssCents, guide(p.guideId)?.cityId) : '—'}${p.irrfCents ? `<div class="hint">IRRF ${cur(p.irrfCents, guide(p.guideId)?.cityId)}</div>` : ''}</td><td>${cur(p.cents, guide(p.guideId)?.cityId)}</td><td>${esc(p.reference || '')}${receiptIds.has(`payout:${p.id}`) ? ` <a href="#" data-rcpt-show="${esc(p.id)}" data-rcpt-kind="payout" title="${esc(tRaw('rc.view'))}">📎</a>` : ''}${['not_received', 'wrong_amount'].includes(p.receivedStatus) ? `<div class="hint">${t(`admin.out.rcv.${p.receivedStatus}`)}</div>` : ''}</td>
          <td>${(() => { const g = guide(p.guideId) || {}; const w = waText(g.phone, waMsg('paid', g, { name: String(g.name || '').split(' ')[0], amount: cents(p.cents, 'BRL', g.lang || 'pt'), key: p.keyMasked || maskPixTyped(g.pixKey, g.pixKeyType), date: fmtDay(String(p.paidAt || p.at).slice(0, 10), g.lang || 'pt'), num: p.num, ref: p.reference || '', link: `https://app.kombrio.com.br/guide/#/repasse/${p.id}` }));
            return w ? `<a class="btn small secondary" href="${esc(w)}" target="_blank" rel="noopener" title="${esc(tRaw('kc.adm.receipt.hint'))}">${t('kc.adm.receipt')}</a>` : '<span class="hint">—</span>'; })()}</td></tr>`).join('')}
      </table></div>` : `<p class="hint">${t('admin.out.history.none')}</p>`}
    </div>
    <div class="card">
      <h2>${t('admin.books.title')}${tip('admin.books.hint')}</h2>
      <button class="btn small" id="books-go">${t('admin.books.go')}</button>
      <div id="books-out" style="margin-top:10px"></div>
    </div>
    <div class="card">
      <h2>${t('admin.close.title')}${tip('admin.close.hint')}</h2>
      <div class="row" style="align-items:flex-end;gap:8px">
        <div class="field" style="margin:0"><label>${t('admin.inss.month')}</label><input type="month" id="close-month" value="${new Date().toISOString().slice(0, 7)}"></div>
        <button class="btn small" id="close-go">${t('admin.close.go')}</button>
      </div>
    </div>
    <div class="card"><h2>${t('admin.inss.title')}</h2><p class="hint">${t('inss.moved')}</p><a class="btn small secondary" href="#/inss">${t('admin.tab.inss')}</a></div>`,
    mount(root, ctx) {
      const booksBtn = root.querySelector('#books-go');
      if (booksBtn) booksBtn.onclick = async () => {
        const out = root.querySelector('#books-out');
        out.innerHTML = '<p class="hint">…</p>';
        const r = await store.booksCheck().catch(() => null);
        if (!r) { out.innerHTML = `<div class="notice warn">${t('admin.books.notinstalled')}</div>`; return; }
        const P = r.position || {};
        out.innerHTML = `<div class="notice ${r.ok ? 'ok' : 'bad'}">${t(r.ok ? 'admin.books.ok' : 'admin.books.ko')}</div>
          <div class="table-wrap"><table>${(r.checks || []).map((c) => `<tr><td>${esc(c.code)}</td><td>${t(`admin.books.${c.code}`)}</td>
            <td><span class="badge ${c.ok ? 'ok' : 'bad'}">${c.ok ? 'OK' : esc(String(c.count))}</span>${c.examples && c.examples.length ? `<div class="hint">${esc(JSON.stringify(c.examples))}</div>` : ''}</td></tr>`).join('')}</table></div>
          <h3 style="margin-top:12px">${t('admin.books.position')}</h3>
          <div class="table-wrap"><table>
            <tr><td>${t('admin.books.in')}</td><td style="text-align:right">${cur(P.cash_in_cents)}</td></tr>
            <tr><td>${t('admin.books.out')}</td><td style="text-align:right">− ${cur(P.cash_out_cents)}</td></tr>
            <tr><td><b>${t('admin.books.bank')}</b></td><td style="text-align:right"><b>${cur(P.expected_bank_cents)}</b></td></tr>
            <tr><td>${t('admin.books.guides')}</td><td style="text-align:right">${cur(P.owed_guides_cents)}</td></tr>
            <tr><td>${t('admin.books.inss')}</td><td style="text-align:right">${cur(P.inss_to_remit_cents)}</td></tr>
            <tr><td>${t('admin.books.kombrio')}</td><td style="text-align:right">${cur(P.kombrio_share_cents)}</td></tr>
          </table></div><p class="hint">${t('admin.books.note')}</p>`;
      };
      const closeBtn = root.querySelector('#close-go');
      if (closeBtn) confirmTwice(closeBtn, tRaw('admin.close.go') + ' ?', async () => {
        const r = await store.adminCloseMonth(root.querySelector('#close-month').value);
        notify(tRaw('admin.close.done', { n: r.partners, k: r.new_versions }));
      }, tRaw('err.generic'));
      // v72 : virements J+1 (guide présent) — date limite = jour ouvré suivant le paiement du partenaire.
      const j1 = root.querySelector('#j1');
      if (j1) store.expressPayoutsDue().then((rows) => {
        const today = new Date().toISOString().slice(0, 10);
        j1.innerHTML = `<h2>${t('admin.j1.title')}${tip('admin.j1.hint')}</h2>${rows.length ? `<ul class="list">${rows.map((r) => {
          const g = guides.find((x) => x.id === r.guide_id) || {};
          const late = r.due <= today;
          return `<li><div class="spread"><b>${esc(g.name || '?')}</b><b>${cur(Number(r.cents), g.cityId)}</b></div>
            <div class="hint">${t('admin.j1.line', { n: r.visits })} · <span class="badge ${late ? 'bad' : 'warn'}">${t('admin.j1.due', { day: fmtDay(r.due, getLang()) })}</span></div>
            ${blockReason(g, payoutList) ? `<div class="notice warn" style="margin-top:8px">${t(`admin.out.blocked.${blockReason(g, payoutList)}`)}</div>`
              : `<button class="btn small" style="margin-top:8px" data-start-j1="${esc(r.guide_id)}">${t('admin.j1.start')}</button>`}</li>`; }).join('')}</ul>` : `<p class="hint">${t('admin.j1.none')}</p>`}`;
        j1.querySelectorAll('[data-start-j1]').forEach((b) => confirmTwice(b, tRaw('admin.j1.confirm'), async () => {
          const r = await store.startPayoutExpress(b.dataset.startJ1);
          if (r && r.blocked) { notify(tRaw(`admin.out.blocked.${r.blocked}`)); return; }
          ctx.refresh(tRaw('admin.out.started'));
        }, tRaw('err.generic')));
      }).catch(() => { j1.innerHTML = `<h2>${t('admin.j1.title')}</h2><div class="notice warn">${t('admin.j1.notinstalled')}</div>`; });
      root.querySelectorAll('[data-start]').forEach((b) => confirmTwice(b, tRaw('admin.out.start.confirm'), async () => {
        const r = await store.startPayout(b.dataset.start);
        if (r && r.blocked) { notify(tRaw(`admin.out.blocked.${r.blocked}`)); return; }
        ctx.refresh(tRaw('admin.out.started'));
      }, tRaw('err.generic')));
      const interMsg = (r) => {
        if (!r) return tRaw('err.generic');
        if (r.paid) return tRaw('inter.paid', { e2e: r.e2e || '' });
        if (r.failed) return tRaw('inter.failed', { st: r.status || '' });
        if (r.ok === false) return tRaw(`inter.err.${['status', 'pix', 'pix_key', 'amount', 'inter', 'not_sent', 'key_check', 'sandbox', 'nf', 'unclear'].includes(r.reason) ? r.reason : 'other'}`);
        return tRaw('inter.pending', { st: r.status || '' });
      };
      // v203 : virements de la semaine : cocher, code Authenticator, puis préparation + envoi Asaas un par un.
      const wk = root.querySelector('#wk');
      if (wk) {
        const boxes = [...wk.querySelectorAll('[data-wk]')];
        const sel = () => boxes.filter((x) => x.checked && !x.disabled);
        const sum = () => sel().reduce((s2, x) => s2 + Number(x.dataset.c), 0);
        const paint = () => {
          const n = sel().length;
          wk.querySelector('#wk-total').textContent = cents(sum(), 'BRL', lang);
          wk.querySelector('#wk-count').textContent = tRaw('wk.count', { n });
          const go = wk.querySelector('#wk-go'); go.textContent = tRaw('wk.go', { n }); go.disabled = !n;
          const bal = wk.dataset.bal; if (bal !== undefined) wk.querySelector('#wk-bal').textContent = tRaw(Number(bal) >= sum() ? 'wk.bal.ok' : 'wk.bal.low', { amount: cents(Number(bal), 'BRL', lang) });
        };
        boxes.forEach((x) => { x.onchange = paint; });
        paint();
        if (wkBal && Date.now() - wkBal.at < 120000) { wk.dataset.bal = String(wkBal.v); paint(); }
        else store.bankPing().then((r) => { const v = Math.round(Number(r && r.saldo) * 100); if (Number.isFinite(v)) { wkBal = { v, at: Date.now() }; wk.dataset.bal = String(v); paint(); } }).catch(() => {});
        const form = wk.querySelector('#wk-code');
        wk.querySelector('#wk-go').onclick = () => { wk.querySelector('#wk-act').hidden = true; form.hidden = false; form.code.focus(); };
        wk.querySelector('#wk-back').onclick = () => { form.hidden = true; wk.querySelector('#wk-act').hidden = false; };
        form.onsubmit = async (e) => {
          e.preventDefault();
          const btns = [...form.querySelectorAll('button')]; btns.forEach((x) => { x.disabled = true; });
          try { await store.mfaVerify(form.code.value); } catch { btns.forEach((x) => { x.disabled = false; }); notify(tRaw('mfa.code.bad')); return; }
          form.hidden = true;
          const list = sel(); boxes.forEach((x) => { x.disabled = true; });
          let ok = 0;
          for (const x of list) {
            const st = wk.querySelector(`[data-wk-st="${x.dataset.wk}"]`);
            const show = (cls, txt) => { st.innerHTML = `<span class="badge ${cls}" style="margin-top:6px">${esc(txt)}</span>`; };
            show('warn', tRaw('wk.st.sending'));
            const r = await store.startPayout(x.dataset.wk).catch(() => null);
            if (!r || !r.id) { show('bad', r && r.blocked ? tRaw(`admin.out.blocked.${r.blocked}`) : tRaw('err.generic')); continue; }
            const s2 = await store.sendPayoutInter(r.id).catch(() => null);
            if (s2 && s2.ok === false) { show(s2.reason === 'nf' ? 'warn' : 'bad', interMsg(s2)); continue; }
            ok += 1; show(s2 && s2.paid ? 'ok' : 'warn', s2 && s2.paid ? tRaw('wk.st.paid') : tRaw('wk.st.sent'));
          }
          wkBal = null;
          wk.insertAdjacentHTML('beforeend', `<div class="notice ok" style="margin-top:10px"><b>${t('wk.done', { n: ok, total: list.length })}</b><div class="hint">${t('wk.done.hint')}</div>
            <button type="button" class="btn small secondary" id="wk-see" style="margin-top:8px">${t('wk.see')}</button></div>`);
          wk.querySelector('#wk-see').onclick = () => ctx.refresh();
        };
      }
      // v203 : tant qu'un envoi Asaas attend la banque, la page se remet à jour toute seule (toutes les 20 s, page visible, rien en cours de saisie).
      if (running.some((p) => p.interCodigo && !/DONE|FAILED|CANCEL/.test(p.interStatus || ''))) {
        const tick = () => {
          if (!root.isConnected) return;
          const a = document.activeElement;
          if (document.hidden || (a && /INPUT|TEXTAREA|SELECT/.test(a.tagName)) || root.querySelector('#wk-code:not([hidden])')) { setTimeout(tick, 20000); return; }
          ctx.refresh();
        };
        setTimeout(tick, 20000);
      }
      // v172 : hors production, aucun vrai virement ne part par Inter (la fonction le refuse aussi).
      if (root.querySelector('[data-inter-live]')) store.interEnv().then((env) => {
        if (env && env !== 'production') root.querySelectorAll('[data-inter-live]').forEach((x) => {
          x.insertAdjacentHTML('afterbegin', `<div class="notice warn" style="margin:8px 0 0">${t('inter.sandbox')}</div>`);   // v200 : bouton gardé (guides de test)
        });
      });
      root.querySelectorAll('[data-inter-send]').forEach((b) => confirmTwice(b, tRaw('inter.send.confirm'), async () => {
        const r = await store.sendPayoutInter(b.dataset.interSend).catch(() => null);
        ctx.refresh(interMsg(r));
      }, tRaw('err.generic')));
      // v156 : annuler un virement en cours (jamais parti chez Inter) : motif obligatoire, passages remis « reçus ».
      root.querySelectorAll('[data-cancel-payout]').forEach((b) => { b.onclick = async () => {
        const why = (prompt(tRaw('admin.out.cancel.why', { num: b.dataset.num })) || '').trim();
        if (!why) return;
        b.disabled = true;
        let r = await store.cancelPayout(b.dataset.cancelPayout, why).catch(() => null);
        // Envoi Inter pas clairement terminé : seulement si l'admin a vérifié dans le relevé Inter que rien n'est parti.
        if (r && r.reason === 'inter_unclear' && confirm(tRaw('admin.out.cancel.inter_q', { num: b.dataset.num, st: r.inter_status || '' }))) {
          r = await store.cancelPayout(b.dataset.cancelPayout, why, true).catch(() => null);
        }
        if (r && r.ok) { ctx.refresh(tRaw('admin.out.cancel.done', { num: b.dataset.num, n: r.visits ?? 0 })); return; }
        b.disabled = false;
        const why2 = r && ['inter_sent', 'inter_unclear', 'nf', 'status', 'reason'].includes(r.reason) ? r.reason : 'other';
        notify(tRaw(`admin.out.cancel.err.${why2}`));
      }; });
      root.querySelectorAll('[data-inter-check]').forEach((b) => { b.onclick = async () => {
        b.disabled = true;
        const r = await store.checkPayoutInter(b.dataset.interCheck).catch(() => null);
        ctx.refresh(interMsg(r));
      }; });
      root.querySelectorAll('form.confirm').forEach((f) => {
        f.onsubmit = async (e) => {
          e.preventDefault();
          if (!f.ref.value.trim()) { notify(tRaw('admin.err.ref')); return; }
          // v196 : la sortie doit être dans le relevé bancaire ; sinon, forcer avec un motif (gardé au journal).
          const ref = f.ref.value.trim();
          let r = await store.confirmPayoutChecked(f.dataset.id, ref).catch(() => null);
          if (r && r.reason === 'bank') {
            const why = (window.prompt(tRaw('out.bank.q', { st: tRaw(`out.bank.${(r.bank && r.bank.state) || 'missing'}`) })) || '').trim();
            if (!why) return;
            r = await store.confirmPayoutChecked(f.dataset.id, ref, true, why).catch(() => null);
          }
          const ok = !!(r && r.ok);
          if (ok) await store.attachReceipt('payout', f.dataset.id, f._receipt, ref);
          if (ok) ctx.refresh(tRaw('admin.out.done')); else notify(tRaw(r && ['why', 'nf'].includes(r.reason) ? `out.bank.err.${r.reason}` : 'err.generic'));
        };
      });
      mountReceipts(root, { input: (f) => f.ref || f.e2e, expect: (f) => (f.dataset.cents ? Number(f.dataset.cents) : null) });
      root.querySelectorAll('[data-nf-ok]').forEach((b) => { b.onclick = async () => {   // v182 : note PDF vérifiée à l'œil
        if (!window.confirm(tRaw('fa.nf.q'))) return;
        const r = await store.adminNfManual(b.dataset.nfOk, b.dataset.pa).catch(() => null);
        if (r && r.ok) ctx.refresh(tRaw('common.saved')); else notify(tRaw('err.generic'));
      }; });
      root.querySelectorAll('[data-nf-po]').forEach((a) => { a.onclick = async (e) => {
        e.preventDefault();
        const f = await store.payoutNfFile(a.dataset.nfPo, a.dataset.nfPa).catch(() => null);
        if (!f || !f.data) { notify(tRaw('err.generic')); return; }
        if (/xml/i.test(`${f.type} ${f.name}`)) { saveFile(f.name || 'nfse.xml', f.data); return; }
        openFile({ src: f.data, type: f.type, name: f.name });   // v208
      }; });
      root.querySelectorAll('[data-rcpt-show]').forEach((a) => { a.onclick = async (e) => {
        e.preventDefault();
        const r = await store.getReceipt(a.dataset.rcptKind, a.dataset.rcptShow).catch(() => null);
        if (!r) { notify(tRaw('err.generic')); return; }
        openFile({ src: r.data, name: 'comprovante.jpg' });   // v208
      }; });
    },
  };
}

// Validations Pix (v30, V1 manuelle) : le 1 R$ est envoyé depuis l'app de la banque, puis saisi ici. Dépense Kombrio, jamais une commission.
async function pixAdmin({ guides, pixChecks, expenses, cur, guide }) {
  const lang = getLang();
  if (guides.length && guides[0].pixStatus === undefined) return { html: `<div class="notice warn">${t('admin.pix.notinstalled')}</div>` };
  const sumCat = (c) => expenses.filter((e) => e.category === c).reduce((s, e) => s + e.cents, 0);
  const sent = sumCat('pix_validation'), fees = sumCat('bank_fee'), back = sumCat('pix_validation_return');
  const verifiedGuides = guides.filter((g) => g.pixStatus === 'verified').length;
  const retries = guides.filter((g) => pixChecks.filter((c) => c.guideId === g.id).length > 1).length;
  const net = sent + fees + back;
  const open = (g) => pixChecks.find((c) => c.guideId === g.id && ['pending', 'sent'].includes(c.status) && !c.verifiedAt);
  const list = guides.filter((g) => g.status === 'validated');
  const order = { review: 0, failed: 1, sent: 2, pending: 3, unverified: 4, verified: 5 };
  list.sort((a, b) => (order[a.pixStatus] ?? 9) - (order[b.pixStatus] ?? 9));
  const masked = (k) => (k ? `${k.slice(0, 2)}•••${k.slice(-3)}` : t('admin.missing'));
  const row = (g) => {
    const o = open(g);
    let actions = '';
    if (g.pixStatus !== 'verified' && !o && g.pixKey) actions = `<button class="btn small" data-pix-start="${esc(g.id)}">${t('admin.pix.start')}</button>`;
    if (o && o.status === 'pending') actions = `<form class="pixsent" data-id="${esc(o.id)}" data-cents="100">
        ${receiptZone()}
        <div class="row" style="align-items:flex-end;gap:6px;margin-top:6px">
        <div class="field" style="margin:0;flex:2"><label>${t('admin.pix.e2e')}</label><input name="e2e" placeholder="E2E…" required></div>
        <div class="field" style="margin:0;flex:1"><label>${t('admin.pix.fee')}</label><input name="fee" inputmode="numeric" data-money placeholder="0,00"></div>
        <button class="btn small">${t('admin.pix.sent')}</button></div></form>`;
    if (o) actions += `<form class="pixfail row" data-id="${esc(o.id)}" style="align-items:flex-end;gap:6px;margin-top:6px">
        <div class="field" style="margin:0;flex:1"><input name="reason" placeholder="${t('admin.pix.reason')}" required></div>
        <button class="btn small ghost">${t('admin.pix.fail')}</button></form>`;
    return `<li><div class="spread"><b>${esc(g.name)}${g.isTest ? ` <span class="badge">${t('admin.pix.test')}</span>` : ''}</b>
        <span class="badge ${g.pixStatus === 'verified' ? 'ok' : ['failed', 'review'].includes(g.pixStatus) ? 'bad' : 'warn'}">${t(`pix.st.${g.pixStatus}`)}</span></div>
      <div class="hint">Pix ${esc(masked(g.pixKey))}${g.pixKeyType ? ` · ${t(`pix.type.${g.pixKeyType}`)}` : ''} · v${g.pixKeyVersion ?? 1}${g.pixStatus === 'review' ? ` · <b>${t('admin.pix.incident')}</b>` : ''}</div>
      <div style="margin-top:6px">${actions}</div>
      <label class="hint" style="display:flex;gap:10px;align-items:center;font-weight:400;margin-top:6px"><input type="checkbox" style="width:auto" data-test="${esc(g.id)}"${g.isTest ? ' checked' : ''}> ${t('admin.pix.test.toggle')}</label></li>`;
  };
  return {
    html: `<div class="stats">
        <div class="stat"><b>${pixChecks.length}</b><span>${t('admin.pix.k.started')}</span></div>
        <div class="stat"><b>${pixChecks.filter((c) => c.sentAt).length}</b><span>${t('admin.pix.k.sent')}</span></div>
        <div class="stat"><b>${verifiedGuides}</b><span>${t('admin.pix.k.verified')}</span></div>
        <div class="stat"><b>${pixChecks.filter((c) => c.status === 'failed' || c.status === 'returned').length}</b><span>${t('admin.pix.k.failed')}</span></div>
        <div class="stat"><b>${retries}</b><span>${t('admin.pix.k.retries')}</span></div>
      </div>
      <div class="stats">
        <div class="stat"><b>${cur(sent)}</b><span>${t('admin.pix.k.gross')}</span></div>
        <div class="stat"><b>${cur(fees)}</b><span>${t('admin.pix.k.fees')}</span></div>
        <div class="stat"><b>${cur(-back)}</b><span>${t('admin.pix.k.returns')}</span></div>
        <div class="stat"><b>${cur(net)}</b><span>${t('admin.pix.k.net')}</span></div>
        <div class="stat"><b>${verifiedGuides ? cur(Math.round(net / verifiedGuides)) : '—'}</b><span>${t('admin.pix.k.avg')}</span></div>
      </div>
      <div class="card"><h2>${t('admin.pix.title')}${tip('admin.pix.hint')}</h2>
        ${list.length ? `<ul class="list">${list.map(row).join('')}</ul>` : `<p class="hint">${t('admin.pix.none')}</p>`}</div>
      <div class="card"><h2>${t('admin.pix.history')}</h2>
        ${pixChecks.length ? `<div class="table-wrap"><table>
          <tr><th>N°</th><th>${t('common.date')}</th><th>${t('common.guide')}</th><th>${t('admin.pix.keycol')}</th><th>${t('admin.col.status')}</th><th>${t('admin.pix.guidecol')}</th><th>E2E</th><th></th></tr>
          ${pixChecks.map((c) => `<tr><td>${c.num}</td><td style="white-space:nowrap">${fmtMoment(c.sentAt || c.initiatedAt, lang)}</td><td>${esc(guide(c.guideId)?.name || '?')}</td>
            <td>${esc(c.keyMasked)} · v${c.keyVersion}</td><td>${t(`admin.pix.s.${c.status}`)}${c.failureReason ? `<div class="hint">${esc(c.failureReason)}</div>` : ''}</td>
            <td>${t(`admin.pix.c.${c.confirmation}`)}</td><td>${esc(c.e2e)}</td>
            <td>${c.e2e && ['sent', 'failed'].includes(c.status) && !expenses.some((e) => e.verificationId === c.id && e.category === 'pix_validation_return')
              ? `<form class="pixret" data-id="${esc(c.id)}" style="min-width:180px"><input name="ref" placeholder="${t('admin.pix.retref')}" required><button class="btn small ghost" style="margin-top:4px">${t('admin.pix.ret')}</button></form>` : ''}</td></tr>`).join('')}
        </table></div>` : `<p class="hint">${t('admin.pix.none')}</p>`}</div>`,
    mount(root, ctx) {
      const done = (ok, msg) => (ok ? ctx.refresh(tRaw(msg || 'common.saved')) : notify(tRaw('err.generic')));
      root.querySelectorAll('[data-pix-start]').forEach((b) => confirmTwice(b, tRaw('admin.pix.start.confirm'), async () => {
        const r = await store.startPixVerification(b.dataset.pixStart); done(r && r.ok, 'admin.pix.started');
      }, tRaw('err.generic')));
      root.querySelectorAll('form.pixsent').forEach((f) => { f.onsubmit = async (e) => {
        e.preventDefault();
        const fee = f.fee.value.trim() ? parseCents(f.fee.value) : 0;
        if (fee == null) { notify(tRaw('admin.err.amount')); return; }
        const r = await store.recordPixSent(f.dataset.id, f.e2e.value.trim(), fee, f._receipt || null).catch(() => null);
        if (r && r.reason === 'duplicate') { notify(tRaw('admin.pay.err.duplicate')); return; }
        done(r && r.ok, 'admin.pix.recorded');
      }; });
      mountReceipts(root, { input: (f) => f.e2e, expect: (f) => (f.dataset.cents ? Number(f.dataset.cents) : null) });
      root.querySelectorAll('form.pixfail').forEach((f) => { f.onsubmit = async (e) => {
        e.preventDefault(); done(await store.failPixVerification(f.dataset.id, f.reason.value.trim()).catch(() => false));
      }; });
      root.querySelectorAll('form.pixret').forEach((f) => { f.onsubmit = async (e) => {
        e.preventDefault(); done(await store.recordPixReturn(f.dataset.id, f.ref.value.trim()).catch(() => false));
      }; });
      root.querySelectorAll('[data-test]').forEach((c) => { c.onchange = async () => {
        done(await store.setGuideTest(c.dataset.test, c.checked).catch(() => false));
      }; });
    },
  };
}

// Toutes les transactions : déclaré / encaissé / parts, corrections tracées (motif obligatoire).
async function transactions({ visits, adjustments, guide, partner, cur, city }) {
  const lang = getLang();
  const rows = store.nestLines(visits).slice(0, 300);   // v102 : lignes TC/guide sous leur passage
  const actions = (v) => {
    const a = [];
    if (IN(v, 'zero', 'declared')) a.push('correct');
    if (IN(v, 'received', 'payout_pending', 'paid')) a.push('adjust');
    if (!IN(v, 'paid', 'cancelled', 'disputed')) a.push('dispute');
    if (IN(v, 'disputed')) a.push('resolve');
    if (IN(v, 'visited', 'zero', 'declared') || (IN(v, 'disputed') && ['visited', 'zero', 'declared'].includes(v.prevStatus || 'visited'))) a.push('cancel');
    return a;
  };
  return {
    html: `<div class="card">
      <h2>${t('admin.tx.title')}${tip('admin.tx.hint')}</h2>
      <div class="row" style="gap:10px;align-items:flex-end"><div class="field"><label for="tx-find">${t('admin.tx.find')}</label><input id="tx-find" autocomplete="off" spellcheck="false" placeholder="KTR-BMX · KB-000123" style="max-width:260px"></div>
        <div class="field"><label for="tx-role">${t('admin.role.filter')}</label><select id="tx-role" style="width:auto">${['', 'guide', 'tc', 'agency'].map((k) => `<option value="${k}">${k ? t(`role.${k}`) : t('admin.role.all')}</option>`).join('')}</select></div></div>
      ${rows.length ? `<div class="table-wrap"><table>
        <tr><th>ID</th><th>${t('common.date')}</th><th>${t('admin.part.title')}</th><th>${t('common.guide')}</th><th>${t('admin.tx.people')}</th><th>${t('admin.tx.declared')}</th><th>${t('admin.tx.received')}</th><th>Kombrio</th><th>${t('common.guide')}</th><th>${t('admin.col.status')}</th></tr>
        ${rows.map((v) => {
          const p = partner(v.partnerId);
          const c = (n) => (n == null ? '—' : cur(n, p?.cityId));
          const acts = actions(v);
          const role = v.actorRole || guide(v.guideId)?.actorKind || 'guide';
          const parent = v.parentVisitId ? visits.find((x) => x.id === v.parentVisitId) : null;
          return `<tr data-find="${esc(`${v.code} ${store.txNum(v.num).replace('-', '')}`)}" data-role="${role}"><td style="white-space:nowrap">${esc(store.txNum(v.num))}${v.code ? `<div class="hint">${esc(store.fmtCode(v.code))}</div>` : ''}</td><td>${fmtMoment(v.at, lang, city(p?.cityId)?.timezone)}</td>
            <td>${esc(p?.name || '?')}</td><td>${role !== 'guide' || v.parentVisitId ? `<span class="badge">${t(`role.${role}`)}</span> ` : ''}${esc(guide(v.guideId)?.name || '?')}${parent ? `<div class="hint">↳ ${esc(store.txNum(parent.num))}</div>` : ''}</td><td>${v.parentVisitId ? '' : v.peopleServed}</td>
            <td>${c(v.declaredCents)}</td><td>${c(v.receivedCents)}</td><td>${c(v.kombrioCents)}</td><td>${c(v.guideCents)}</td>
            <td class="td-st">${statusBadge(v)}${v.statusNote ? `<div class="hint">${esc(v.statusNote)}</div>` : ''}
              ${acts.length ? `<details><summary class="hint">${t('admin.tx.act')}</summary>
                <form class="txact" data-id="${esc(v.id)}" style="margin-top:6px;min-width:220px">
                  <select name="act" aria-label="${esc(tRaw('admin.tx.act'))}">${acts.map((k) => `<option value="${k}">${t(`admin.tx.${k}`)}</option>`).join('')}</select>
                  <input name="cents" inputmode="numeric" data-money placeholder="${t('admin.tx.newamount')}" style="margin-top:4px">
                  <input name="reason" placeholder="${t('admin.tx.reason')}" style="margin-top:4px" required>
                  <button class="btn small" style="margin-top:4px">${t('common.save')}</button>
                </form></details>` : ''}</td></tr>`;
        }).join('')}
      </table></div>` : `<p class="hint">${t('admin.tx.none')}</p>`}
    </div>
    <div class="card">
      <h2>${t('admin.adj.title')}${tip('admin.adj.hint')}</h2>
      ${adjustments.length ? `<div class="table-wrap"><table>
        <tr><th>ID</th><th>${t('common.date')}</th><th>${t('admin.part.title')}</th><th>${t('common.guide')}</th><th>${t('guide.col.diff')}</th><th>${t('common.guide')}</th><th>Kombrio</th><th>${t('guide.col.reason')}</th><th>${t('admin.col.status')}</th></tr>
        ${adjustments.map((a) => {
          const p = partner(a.partnerId);
          const v = visits.find((x) => x.id === a.visitId);
          const c = (n) => cur(n, p?.cityId);
          return `<tr><td style="white-space:nowrap">${esc(store.adjNum(a.num))}<div class="hint">${esc(store.txNum(v?.num))}</div></td>
            <td style="white-space:nowrap">${fmtMoment(a.createdAt, lang, city(p?.cityId)?.timezone)}</td>
            <td>${esc(p?.name || '?')}</td><td>${esc(guide(a.guideId)?.name || '?')}</td>
            <td>${c(a.deltaCents)}</td><td>${c(a.guideDelta)}</td><td>${c(a.kombrioDelta)}</td><td>${esc(a.reason)}</td>
            <td>${t(`admin.adj.${a.partnerStatus}`)}${a.partnerRef ? `<div class="hint">${esc(a.partnerRef)}</div>` : ''}
              ${a.partnerStatus !== 'settled' ? `<form class="adjsettle" data-id="${esc(a.id)}" style="margin-top:6px;min-width:200px">
                <input name="ref" placeholder="${t('admin.adj.ref')}" required>
                <button class="btn small" style="margin-top:4px">${t('admin.adj.settle')}</button>
              </form>` : ''}</td></tr>`;
        }).join('')}
      </table></div>` : `<p class="hint">${t('admin.adj.none')}</p>`}
    </div>`,
    mount(root, ctx) {
      const find = root.querySelector('#tx-find');
      const txRole = root.querySelector('#tx-role');
      const filterTx = () => {
        const q = find ? find.value.toUpperCase().replace(/[^A-Z0-9]/g, '') : '';
        const role = txRole ? txRole.value : '';
        root.querySelectorAll('tr[data-find]').forEach((r) => { r.hidden = (Boolean(q) && !r.dataset.find.replace(/[^A-Z0-9 ]/g, '').split(' ').some((x) => x.includes(q))) || (Boolean(role) && r.dataset.role !== role); });
      };
      if (find) find.oninput = filterTx;
      if (txRole) txRole.onchange = filterTx;
      root.querySelectorAll('form.adjsettle').forEach((f) => {
        f.onsubmit = async (e) => {
          e.preventDefault();
          if (!f.ref.value.trim()) { notify(tRaw('admin.err.ref')); return; }
          const ok = await store.settleAdjustment(f.dataset.id, f.ref.value.trim()).catch(() => false);
          if (ok) ctx.refresh(tRaw('common.saved')); else notify(tRaw('err.generic'));
        };
      });
      root.querySelectorAll('form.txact').forEach((f) => {
        f.onsubmit = async (e) => {
          e.preventDefault();
          const id = f.dataset.id;
          const reason = f.reason.value.trim();
          if (!reason) { notify(tRaw('admin.err.reason')); return; }
          let ok = false;
          try {
            if (f.act.value === 'correct') {
              const cts = parseCents(f.cents.value);
              if (cts == null) { notify(tRaw('admin.err.amount')); return; }
              ok = await store.correctCommission(id, cts, reason);
            } else if (f.act.value === 'adjust') {
              const cts = parseCents(f.cents.value);
              if (cts == null) { notify(tRaw('admin.err.amount')); return; }
              ok = Boolean(await store.adjustCommission(id, cts, reason));
            } else if (f.act.value === 'dispute') ok = await store.disputeVisit(id, reason);
            else if (f.act.value === 'resolve') ok = await store.resolveDispute(id, reason);
            else if (f.act.value === 'cancel') ok = await store.cancelVisit(id, reason);
          } catch { ok = false; }
          if (ok) ctx.refresh(tRaw('common.saved')); else notify(tRaw('err.generic'));
        };
      });
    },
  };
}

// Journal non modifiable des opérations.
// Libellé d'un événement du journal ; sans traduction, le nom technique devient des mots lisibles.
const evLabel = (ev) => { const s = tRaw(`log.${ev}`); return s === `log.${ev}` ? ev.replace(/_/g, ' ') : s; };
// v254 : le détail en clair (montants en R$, taux en %, dates) ; les identifiants et les valeurs vides restent dans la base
// (et au survol de la case sur ordinateur).
const LOG_CENTS = new Set(['cents', 'invoice', 'computed', 'received', 'kombrio', 'fee', 'gross', 'inss', 'irrf', 'delta', 'bonus', 'price', 'promo', 'cap', 'ceiling', 'per_person', 'gain', 'prolabore', 'dividends', 'guide_delta', 'kombrio_delta']);
const LOG_SKIP = new Set(['visits', 'id', 'table', 'script', 'version', 'sha256', 'staff', 'guide', 'client', 'platform_share', 'data', 'before', 'via', 'rule', 'rows', 'partner', 'stay', 'actor', 'contador', 'account', 'broadcast', 'accountant', 'item', 'campaign', 'reservation', 'adjustment', 'group']);
const logWord = (group, k) => { const s = tRaw(`log.${group}.${k}`); return esc(s === `log.${group}.${k}` ? String(k).replace(/_/g, ' ') : s); };
function logDetail(d, lang) {
  const val = (k, v) => {
    if (k === 'mode') return '';
    if (k === 'by' || k === 'paid_by') return logWord('who', v);
    if (typeof v === 'number' && (LOG_CENTS.has(k) || k.endsWith('_cents'))) return v ? cents(v, 'BRL', lang) : '';
    if (typeof v === 'number' && (k === 'rate' || k.endsWith('_rate'))) return `${Math.round(v * 10000) / 100} %`;
    if (Array.isArray(v)) return esc(v.slice(0, 6).map((x) => (/^\d{4}-\d\d-\d\d$/.test(x) ? fmtDay(x, lang) : typeof x === 'object' ? '' : x)).filter(Boolean).join(', '));
    if (v && typeof v === 'object') return esc(Object.keys(v).join(', ').replace(/_/g, ' '));
    if (/^\d{4}-\d\d-\d\d$/.test(v)) return fmtDay(v, lang);
    if (/^[a-z_]{3,24}$/.test(v)) return logWord('v', v);
    return esc(String(v).slice(0, 120));
  };
  const out = [];
  if (d && (d.mode === 1 || d.mode === 2)) out.push(t(`log.m${d.mode}`));
  Object.entries(d || {}).forEach(([k, v]) => {
    if (LOG_SKIP.has(k) || v == null || v === false || v === '' || /^[0-9a-f]{8}-[0-9a-f-]{27}$/.test(v)) return;
    const x = v === true ? '' : val(k, v);
    if (v === true) out.push(logWord('k', k)); else if (x) out.push(`${logWord('k', k)}${getLang() === 'fr' ? '\u00a0' : ''}: ${x}`);
  });
  return out.join(' · ');
}
async function journal({ visits, paymentList, payoutList }) {
  const lang = getLang();
  const [rows, mails] = await Promise.all([store.listLedger(300), store.listMails(40)]);
  const failed = mails.filter((m) => m.status === 'failed').length;
  const mailCard = mails.length ? `<div class="card"><h2>${t('admin.mail.title')}</h2>
      ${failed ? `<div class="notice bad">${t('admin.mail.failed', { n: failed })}</div>` : ''}
      <div class="table-wrap"><table><tr><th>N°</th><th>${t('common.date')}</th><th>${t('admin.mail.kind')}</th><th>${t('admin.mail.to')}</th><th>${t('report.col.status')}</th></tr>
      ${mails.map((m) => `<tr><td>${m.num}</td><td>${fmtMoment(m.created_at, lang)}</td><td>${t(`admin.mail.k.${m.kind}`)}</td><td>${esc(m.to_email || '—')}</td>
        <td><span class="badge ${m.status === 'sent' ? 'ok' : m.status === 'failed' ? 'bad' : 'warn'}">${t(`admin.mail.s.${m.status}`)}</span>${m.last_error ? `<div class="hint">${esc(m.last_error)}</div>` : ''}</td></tr>`).join('')}
      </table></div></div>` : '';
  const ref = (r) => {
    if (r.visit_id) return store.visitRef(visits.find((v) => v.id === r.visit_id)) || '';
    if (r.payment_id) return t('admin.pay.num', { num: paymentList.find((y) => y.id === r.payment_id)?.num ?? '?' });
    if (r.payout_id) return t('admin.out.num', { num: payoutList.find((p) => p.id === r.payout_id)?.num ?? '?' });
    return '';
  };
  const isTech = (r) => /(^|_)(installed|backfill|migrated)$|^script_?\d/.test(r.event);
  const tech = rows.filter(isTech).length;
  return {
    html: `${mailCard}<div class="card">
      <h2>${t('admin.log.title')}${tip('admin.log.hint')}</h2>
      ${tech ? `<label style="font-weight:400;display:flex;gap:10px;align-items:center"><input type="checkbox" id="log-tech" style="width:auto"> ${t('log.tech', { n: tech })}</label>` : ''}
      ${rows.length ? `<div class="table-wrap"><table>
        <tr><th>${t('common.date')}</th><th>${t('admin.log.who')}</th><th>${t('admin.log.event')}</th><th>${t('admin.log.ref')}</th><th>${t('admin.log.detail')}</th></tr>
        ${rows.map((r) => `<tr${isTech(r) ? ' data-tech hidden' : ''}><td style="white-space:nowrap">${fmtMoment(r.at, lang)}</td><td>${logWord('who', r.actor_kind)}</td><td>${isTech(r) ? `${t('log.tech.one')} <span class="hint">${esc(r.event.replace(/_/g, ' '))}</span>` : esc(evLabel(r.event))}</td><td>${esc(ref(r))}</td><td class="hint" title="${esc(JSON.stringify(r.data || {}))}">${isTech(r) ? '' : logDetail(r.data, lang)}</td></tr>`).join('')}
      </table></div>` : `<p class="hint">${t('admin.log.none')}</p>`}
    </div>`,
    mount(root) {
      const box = root.querySelector('#log-tech');
      if (box) box.onchange = () => root.querySelectorAll('tr[data-tech]').forEach((r) => { r.hidden = !box.checked; });
    },
  };
}

// Boutons Actif / Suspendu (v38) : guides validés ou suspendus, et partenaires. Suspendre demande un motif (journal).
const isOn = (kind, x) => (kind === 'guide' ? x.status === 'validated' : x.status === 'active');
const activeToggle = (kind, x) => (kind === 'partner' && x.status === 'pending'
  ? `<span class="row" style="gap:6px;align-items:center"><span class="badge warn">${t('admin.act.pending')}</span>
    <button type="button" class="btn small" data-act-kind="partner" data-act-id="${esc(x.id)}" data-act-on="1" data-act-pending="1" data-act-name="${esc(x.name)}">${t('admin.act.validate')}</button></span>`
  : activeToggleOn(kind, x));
const activeToggleOn = (kind, x) => `<span class="row" style="gap:6px;align-items:center">
    <span class="badge ${isOn(kind, x) ? 'ok' : 'bad'}">${t(isOn(kind, x) ? 'admin.act.on' : 'admin.act.off')}</span>
    <button type="button" class="btn small ${isOn(kind, x) ? 'ghost' : ''}" data-act-kind="${kind}" data-act-id="${esc(x.id)}" data-act-on="${isOn(kind, x) ? '0' : '1'}" data-act-name="${esc(x.name)}">${t(isOn(kind, x) ? 'admin.act.suspend' : 'admin.act.reactivate')}</button></span>`;
// Cercle Kombrio et Parceiro Fundador (v52), sur chaque partenaire.
const partnerPlus = (p, today) => {
  const founder = p.founderUntil && p.founderUntil >= today;
  return `<div class="row" style="gap:6px;margin-top:6px;align-items:center">
    <button type="button" class="btn small ${p.circleEnabled ? 'secondary' : 'ghost'}" data-circle-id="${esc(p.id)}" data-circle-on="${p.circleEnabled ? '0' : '1'}">${t(p.circleEnabled ? 'admin.circle.on' : 'admin.circle.off')}</button>
    <button type="button" class="btn small ${founder ? 'secondary' : 'ghost'}" data-founder-id="${esc(p.id)}" data-founder-until="${esc(p.founderUntil || '')}">${founder ? t('admin.founder.on', { date: fmtDay(p.founderUntil, getLang()) }) : t('admin.founder.off')}</button></div>`;
};
function mountPlus(root, ctx) {
  root.querySelectorAll('[data-test-id]').forEach((b) => { b.onclick = async () => {   // v180 : compte de test (hors verrou « fonds de tiers »)
    const on = b.dataset.testOn === '1';
    if (on && !confirm(tRaw('so.test.q'))) return;
    b.disabled = true;
    const r = await store.adminSetTest(b.dataset.testKind, b.dataset.testId, on).catch(() => null);
    if (r && r.ok) ctx.refresh(tRaw('common.saved')); else { b.disabled = false; notify(tRaw('err.generic')); }
  }; });
  root.querySelectorAll('[data-ref-id]').forEach((b) => { b.onclick = async () => {
    b.disabled = true;
    try { await store.setReferralEnabled(b.dataset.refId, b.dataset.refOn === '1'); ctx.refresh(tRaw('common.saved')); }
    catch { b.disabled = false; notify(tRaw('err.generic')); }
  }; });
  root.querySelectorAll('[data-circle-id]').forEach((b) => { b.onclick = async () => {
    b.disabled = true;
    try { await store.setPartnerCircle(b.dataset.circleId, b.dataset.circleOn === '1'); ctx.refresh(tRaw('common.saved')); }
    catch { b.disabled = false; notify(tRaw('err.generic')); }
  }; });
  root.querySelectorAll('[data-founder-id]').forEach((b) => { b.onclick = async () => {
    const def = b.dataset.founderUntil || new Date(Date.now() + 90 * 864e5).toISOString().slice(0, 10);
    const v = prompt(tRaw('admin.founder.prompt'), def);
    if (v === null) return;
    const until = v.trim();
    if (until && !/^\d{4}-\d{2}-\d{2}$/.test(until)) { notify(tRaw('admin.founder.bad')); return; }
    b.disabled = true;
    try { await store.setPartnerFounder(b.dataset.founderId, until); ctx.refresh(tRaw('common.saved')); }
    catch { b.disabled = false; notify(tRaw('err.generic')); }
  }; });
}
// v80 : version des conditions acceptée par chaque guide ou partenaire (et date).
function termsLine(kind, x) {
  const want = kind === 'guide' ? GUIDE_TERMS_VERSION : TERMS_VERSION;
  if (!x.termsVersion) return `<div class="hint"><span class="badge warn">${t('admin.terms.none', { v: want })}</span></div>`;
  const ok = x.termsVersion === want;
  return `<div class="hint"><span class="badge ${ok ? 'ok' : 'warn'}">${t(ok ? 'admin.terms.ok' : 'admin.terms.old', { v: x.termsVersion, date: x.termsAcceptedAt ? fmtDay(x.termsAcceptedAt.slice(0, 10), getLang()) : '?', want })}</span></div>`;
}
// v158 : guides partis (compte fermé) : photo effacée, historique d'argent gardé.
function closedCard(list) {
  if (!list.length) return '';
  return `<details class="card"><summary><b>${t('admin.gclose.list', { n: list.length })}</b></summary><p class="hint">${t('admin.gclose.list.hint')}</p>
    <ul class="list">${[...list].sort((a, b) => String(b.closedAt || '').localeCompare(String(a.closedAt || ''))).map((g) => `<li><b>${esc(g.name)}</b>${g.code ? ` <span class="hint">${esc(g.code)}</span>` : ''}
      <div class="hint">${g.closedAt ? esc(fmtMoment(g.closedAt, getLang())) : ''} · ${t(g.closedBy === 'admin' ? 'admin.gclose.by.admin' : 'admin.gclose.by.guide')}${g.closedReason ? ` · ${esc(g.closedReason)}` : ''}</div></li>`).join('')}</ul></details>`;
}
function mountActive(root, ctx) {
  // v158 : fermer le compte d'un guide (motif obligatoire, refusé tant qu'un virement est en cours).
  root.querySelectorAll('[data-close-guide]').forEach((b) => { b.onclick = async () => {
    const why = (prompt(tRaw('admin.gclose.why', { name: b.dataset.name })) || '').trim();
    if (!why) return;
    if (!confirm(tRaw('admin.gclose.confirm', { name: b.dataset.name }))) return;
    b.disabled = true;
    const r = await store.closeGuide(b.dataset.closeGuide, why).catch(() => null);
    if (r && r.ok) { ctx.refresh(tRaw('admin.gclose.done', { name: b.dataset.name })); return; }
    b.disabled = false;
    notify(tRaw(r && r.reason === 'payout' ? 'admin.gclose.err.payout' : 'err.generic'));
  }; });
  root.querySelectorAll('[data-act-kind]').forEach((b) => {
    b.onclick = async () => {
      const kind = b.dataset.actKind; const on = b.dataset.actOn === '1'; const name = b.dataset.actName;
      let reason = null;
      const validating = b.dataset.actPending === '1';
      if (on) { if (!confirm(tRaw(validating ? 'admin.act.confirm.validate' : 'admin.act.confirm.on', { name }))) return; }
      else {
        reason = prompt(tRaw(`admin.act.reason.${kind}`, { name }));
        if (reason === null) return;
        if (!reason.trim()) { notify(tRaw('admin.act.reason.required')); return; }
      }
      b.disabled = true;
      try {
        const r = kind === 'guide'
          ? await store.adminSetGuideStatus(b.dataset.actId, on ? 'validated' : 'suspended', reason)
          : await store.adminSetPartnerStatus(b.dataset.actId, on ? 'active' : 'paused', reason);
        if (r && r.ok) ctx.refresh(tRaw(validating ? 'admin.act.done.validate' : on ? 'admin.act.done.on' : 'admin.act.done.off', { name }));
        else { b.disabled = false; notify(tRaw('err.generic')); }
      } catch { b.disabled = false; notify(tRaw('err.generic')); }
    };
  });
}

// v178 : #/partners = liste courte ; #/partners/<id> = fiche ; #/partners/grupos, /regras, /novo = le reste.
async function partners({ partnerList, cityList, city, visits = [], rest = [] }) {
  const sub = rest[0] || '';
  const one = partnerList.find((p) => p.id === sub) || null;
  // v95 : groupes d'établissements (Pix unique ou par loja).
  const groups = await store.listGroups();
  const actorShare = await store.getActorShare();   // v101
  const trial = await store.getTrialSettings();   // v160 : gratuité
  const m2 = await store.getMode2Defaults();   // v157 : valeur générale des frais du mode « guide présent »
  const groupName = (id) => (groups.find((g) => g.id === id) || {}).name || '';
  const groupsCard = `<div class="card" id="groups"><h2>${t('admin.grp.title')}${tip('admin.grp.hint')}</h2>
    ${groups.length ? `<ul class="list">${groups.map((g) => `<li><div class="spread"><b>${esc(g.name)}</b>
        <select data-gmode="${esc(g.id)}" style="width:auto">${['single', 'each'].map((m) => `<option value="${m}"${g.payMode === m ? ' selected' : ''}>${t(`admin.grp.mode.${m}`)}</option>`).join('')}</select></div>
      <div class="hint">${partnerList.filter((p) => p.groupId === g.id).map((p) => `${esc(p.name)}${p.ownership === 'franchise' ? ` <span class="badge">${t('admin.grp.own.franchise')}</span>` : ''}${p.status === 'pending' ? ` <span class="badge warn">${t('co.pending')}</span>` : ''}`).join(' · ') || t('admin.grp.empty')}</div>
      ${partnerList.some((p) => p.groupId === g.id) ? `<div class="row" style="gap:6px;align-items:center;margin-top:6px"><span class="hint">${t('admin.grp.owner')}</span>
        <select data-gowner="${esc(g.id)}" style="width:auto"><option value="">${t('admin.grp.owner.none')}</option>${partnerList.filter((p) => p.groupId === g.id && p.ownership === 'own' && p.status !== 'pending').map((p) => `<option value="${esc(p.id)}"${g.ownerId === p.id ? ' selected' : ''}>${esc(p.name)}</option>`).join('')}</select></div>` : ''}</li>`).join('')}</ul>` : ''}
    <form class="row" id="grp-add" style="align-items:flex-end;gap:8px;margin-top:8px">
      <div class="field" style="margin:0;flex:1"><label>${t('admin.grp.name')}</label><input name="name" required maxlength="80" placeholder="Pierim"></div>
      <div class="field" style="margin:0"><label>${t('admin.grp.mode')}</label><select name="mode">${['single', 'each'].map((m) => `<option value="${m}">${t(`admin.grp.mode.${m}`)}</option>`).join('')}</select></div>
      <button class="btn small">${t('admin.grp.add')}</button></form></div>`;
  const groupPick = (p) => `<div class="row" style="gap:6px;align-items:center;margin-top:6px"><span class="hint">${t('admin.grp.of')}</span>
      <select data-pgroup="${esc(p.id)}" style="width:auto"><option value="">${t('admin.grp.none')}</option>${groups.map((g) => `<option value="${esc(g.id)}"${p.groupId === g.id ? ' selected' : ''}>${esc(g.name)}</option>`).join('')}</select>
      ${p.groupId ? `<select data-pown="${esc(p.id)}" style="width:auto" aria-label="${esc(tRaw('admin.grp.own.label'))}">${['own', 'franchise'].map((o) => `<option value="${o}"${p.ownership === o ? ' selected' : ''}>${t(`admin.grp.own.${o}`)}</option>`).join('')}</select>` : ''}</div>`;
  const shareCard = actorShare == null ? '' : `<form class="card row" id="actor-share" style="align-items:flex-end;gap:8px">
      <div style="flex:1 1 220px"><h2 style="margin:0 0 4px">${t('admin.ashare.title')}</h2><p class="hint" style="margin:0">${t('admin.ashare.hint')}</p></div>
      <div class="field" style="margin:0"><label>%</label><input name="share" inputmode="decimal" style="width:90px" value="${String(Math.round(actorShare * 10000) / 100).replace('.', ',')}"></div>
      <button class="btn small">${t('common.save')}</button></form>`;
  const pct = (r) => String(Math.round(r * 10000) / 100).replace('.', ',');
  const m2Card = !m2 ? '' : `<form class="card row" id="m2-defaults" style="align-items:flex-end;gap:8px">
      <div style="flex:1 1 220px"><h2 style="margin:0 0 4px">${t('admin.m2.title')}</h2><p class="hint" style="margin:0">${t('admin.m2.hint')}</p></div>
      <div class="field" style="margin:0"><label>${t('admin.part.fees.rate')}</label><input name="rate" inputmode="decimal" style="width:90px" value="${pct(m2.rate)}"></div>
      <button class="btn small">${t('common.save')}</button></form>`;
  const lateS = await store.getLateSettings();   // v165
  const lateCard = !lateS ? '' : `<form class="card row" id="late-set" style="align-items:flex-end;gap:8px">
      <div style="flex:1 1 220px"><h2 style="margin:0 0 4px">${t('admin.late.title')}</h2><p class="hint" style="margin:0">${t('admin.late.hint')}</p></div>
      <label class="row" style="gap:6px;align-items:center"><input type="checkbox" name="open" style="width:auto"${lateS.open ? ' checked' : ''}> ${t('admin.late.open')}</label>
      ${['pay', 'warn', 'show', 'suspend'].map((k) => `<div class="field" style="margin:0"><label>${t(`admin.late.${k}`)}</label><input name="${k}" type="number" min="1" max="180" style="width:90px" value="${lateS[k]}"></div>`).join('')}
      <button class="btn small">${t('common.save')}</button></form>`;
  const trialCard = !trial ? '' : `<form class="card row" id="trial-set" style="align-items:flex-end;gap:8px">
      <div style="flex:1 1 220px"><h2 style="margin:0 0 4px">${t('admin.trial.title')}</h2><p class="hint" style="margin:0">${t('admin.trial.hint', { n: partnerList.filter((p) => p.trialStart).length, max: trial.max })}</p></div>
      <label class="row" style="gap:6px;align-items:center"><input type="checkbox" name="open" style="width:auto"${trial.open ? ' checked' : ''}> ${t('admin.trial.open')}</label>
      <div class="field" style="margin:0"><label>${t('admin.trial.days')}</label><input name="days" type="number" min="1" max="365" style="width:90px" value="${trial.days}"></div>
      <div class="field" style="margin:0"><label>${t('admin.trial.activation')}</label><input name="activation" type="number" min="1" max="365" style="width:90px" value="${trial.activation}"></div>
      <div class="field" style="margin:0"><label>${t('admin.trial.max')}</label><input name="max" type="number" min="0" max="100000" style="width:90px" value="${trial.max}"></div>
      <button class="btn small">${t('common.save')}</button></form>`;
  const feeRate = () => (m2 ? m2.rate : 0.10);
  const feeOwn = (p) => p.mode2FeeCapCents != null;
  // --- Liste ---
  const isBad = (p) => p.status === 'pending';
  const flags = (p) => [p.status !== 'pending' && !p.managerName ? 'admin.pf.noaccess' : '', !p.taxId ? 'admin.pf.notax' : ''].filter(Boolean);
  const rateLabel = (p) => (p.commissionModel === 'per_person' ? tRaw('rate.per_person', { amount: cents(p.perPersonCents, 'BRL', getLang()) }) : `${pct(p.commissionRate)} %`);
  const stOf = (p) => (p.status === 'pending' ? 'pending' : isOn('partner', p) ? 'on' : 'off');
  const stBadge = (p) => `<span class="badge ${{ pending: 'warn', on: 'ok', off: '' }[stOf(p)]}">${t(`admin.pf.st.${stOf(p)}`)}</span>`;
  const sorted = [...partnerList].sort((a, b) => Number(isBad(b)) - Number(isBad(a)) || a.name.localeCompare(b.name));
  const nSt = (k) => partnerList.filter((p) => stOf(p) === k).length;
  const row = (p) => `<li data-st="${stOf(p)}" data-q="${esc(`${p.name} ${p.area || ''} ${p.managerName || ''} ${groupName(p.groupId)} ${p.taxId || ''}`.toLowerCase())}"><a href="#/partners/${esc(p.id)}"><span class="ios-lbl"><b>${esc(p.name)}</b>
      <small class="ios-sub-l">${[t(`ptype.${p.type}`), esc(p.area || ''), esc(rateLabel(p)), p.groupId ? esc(groupName(p.groupId)) : ''].filter(Boolean).join(' · ')}</small>
      ${flags(p).length ? `<small class="ios-sub-l bad-t">${flags(p).map((k) => t(k)).join(' · ')}</small>` : ''}</span>${stBadge(p)}<span class="ios-chev" aria-hidden="true">›</span></a></li>`;
  const subNav = `<nav class="adm-in no-print">${[['', 'admin.pf.tab'], ['novo', 'admin.pf.new'], ['grupos', 'admin.pf.groups'], ['regras', 'admin.pf.rules']].map(([k, l]) => `<a href="#/partners${k ? `/${k}` : ''}" class="${!one && sub === k ? 'on' : ''}">${t(l)}</a>`).join('')}</nav>`;
  const toLocate = partnerList.filter((p) => p.address && p.lat == null && p.status !== 'off');   // v246
  const listHtml = `<div class="row adm-filter"><input type="search" id="pf-q" placeholder="${esc(tRaw('admin.pf.search'))}" aria-label="${esc(tRaw('admin.pf.search'))}">
      <select id="pf-st" aria-label="${esc(tRaw('admin.col.status'))}"><option value="">${t('admin.pf.all', { n: partnerList.length })}</option>${['pending', 'on', 'off'].map((k) => `<option value="${k}">${t(`admin.pf.st.${k}`)} (${nSt(k)})</option>`).join('')}</select></div>
    ${partnerList.length ? `<ul class="ios-list" id="pf-list">${sorted.map(row).join('')}</ul><p class="hint" id="pf-none" hidden>${t('admin.find.none')}</p>` : `<p class="hint">${t('admin.find.none')}</p>`}
    <p style="margin-top:14px"><button type="button" class="btn ghost small" id="suspend-late">${t('admin.part.late')}</button>
      ${toLocate.length ? ` <button type="button" class="btn ghost small" id="geo-all">${t('admin.geo.all', { n: toLocate.length })}</button>` : ''}</p>`;
  // v246 (script 155) : point GPS de l'établissement, trouvé depuis l'adresse ou placé à la main sur la carte.
  const geoBlock = (p) => {
    const has = p.lat != null && p.lng != null;
    return `<div class="pgeo" data-id="${esc(p.id)}" data-addr="${esc(p.address)}" data-city="${esc(city(p.cityId)?.name || '')}" data-lat="${has ? p.lat : ''}" data-lng="${has ? p.lng : ''}" style="margin-top:14px">
      <h3>${t('admin.geo.title')}</h3>
      <p class="hint" style="margin:0 0 8px">${has ? t(p.geoManual ? 'admin.geo.manual' : 'admin.geo.auto', { pos: `${Number(p.lat).toFixed(5)}, ${Number(p.lng).toFixed(5)}` }) : t('admin.geo.none')}</p>
      <div class="row" style="gap:8px;flex-wrap:wrap">
        ${p.address ? `<button type="button" class="btn small secondary" data-geo-find>${t('admin.geo.find')}</button>` : ''}
        <button type="button" class="btn small ghost" data-geo-map>${t(has ? 'admin.geo.see' : 'admin.geo.place')}</button></div>
      <div class="geo-map" hidden></div>
      <div class="row geo-save" hidden style="gap:8px;margin-top:8px;align-items:center"><button type="button" class="btn small" data-geo-save>${t('admin.geo.save')}</button><span class="hint">${t('admin.geo.drag')}</span></div>
    </div>`;
  };
  // --- Fiche ---
  const fiche = (p) => {
    const vs = visits.filter((v) => v.partnerId === p.id && v.status !== 'cancelled' && store.isMainVisit(v));
    const last = vs.map((v) => v.at).sort().pop();
    const due = sumOf(visits.filter((v) => v.partnerId === p.id && IN(v, 'declared')), 'declaredCents');
    const steps = [['admin.pf.c.valid', p.status !== 'pending'], ['admin.pf.c.tax', !!p.taxId], ['admin.pf.c.addr', !!p.address], ['admin.pf.c.access', !!p.managerName], ['admin.pf.c.first', vs.length > 0]];
    const card = (title, inner) => `<div class="card"><h2>${title}</h2>${inner}</div>`;
    const more = (label, inner) => `<details class="pf-more"><summary>${label}</summary>${inner}</details>`;
    return `<a class="ios-back no-print" href="#/partners"><span aria-hidden="true">‹</span> ${t('admin.pf.list')}</a>
      <div class="card pf-top"><div class="spread"><h2 style="margin:0">${esc(p.name)} ${p.groupId ? `<span class="badge">${esc(groupName(p.groupId))}${p.ownership === 'franchise' ? ` · ${t('admin.grp.own.franchise')}` : ''}</span>` : ''}</h2>${activeToggle('partner', p)}</div>
        <p class="hint" style="margin:4px 0 0">${t(`ptype.${p.type}`)} · ${esc(p.area || '')} · ${esc(city(p.cityId)?.name || '')} · ${t('admin.part.lang', { lang: langName(p.lang) })}</p>
        <p class="hint" style="margin:2px 0 0">${t('admin.pf.stats', { n: vs.length, last: last ? fmtDay(last.slice(0, 10), getLang()) : '—', due: cents(due, 'BRL', getLang()) })}</p>
        ${p.status === 'pending' ? `<div class="notice warn" style="margin:10px 0 0">${t('admin.part.pending.hint', { name: p.managerName || '', phone: p.managerPhone || '', email: p.managerEmail || '' })}</div>` : ''}
        ${steps.every(([, ok]) => ok) ? '' : `<ul class="pf-steps">${steps.map(([k, ok]) => `<li class="${ok ? 'ok' : ''}"><span aria-hidden="true">${ok ? '✓' : '○'}</span> ${t(k)}</li>`).join('')}</ul>`}</div>
      <div class="pf-cols"><div>
        ${card(t('admin.pf.money'), `<h3>${t('admin.part.model', { rate: rateLabel(p) })}</h3>
          <form class="pmodel row" data-id="${esc(p.id)}" style="gap:8px;margin-top:8px;align-items:flex-end">
            <div class="field" style="margin:0"><label>${t('admin.part.model.kind')}</label><select name="model">
              <option value="percent"${p.commissionModel !== 'per_person' ? ' selected' : ''}>${t('partner.model.percent')}</option>
              <option value="per_person"${p.commissionModel === 'per_person' ? ' selected' : ''}>${t('partner.model.per_person')}</option></select></div>
            <div class="field" style="margin:0"><label>${t('admin.part.model.value')}</label><input name="val" inputmode="decimal" value="${esc(p.commissionModel === 'per_person' ? (p.perPersonCents / 100).toFixed(2).replace('.', ',') : String(Math.round(p.commissionRate * 100)))}" style="max-width:110px"></div>
            <button class="btn small secondary">${t('common.save')}</button></form>
          <p class="hint" style="margin:6px 0 0">${t('admin.part.model.hint')}</p>

          <h3>${t('admin.part.fees', { rate: (feeRate() * 100).toLocaleString('pt-BR') })} · ${feeOwn(p) ? t('admin.part.fees.own', { cap: cents(p.mode2FeeCapCents, 'BRL', getLang()) }) : t('admin.part.fees.general')}</h3>
          <form class="pfees row" data-id="${esc(p.id)}" style="gap:8px;margin-top:8px;align-items:flex-end">
            <div class="field" style="margin:0"><label>${t('admin.part.fees.cap')}</label><input name="cap" inputmode="decimal" value="${p.mode2FeeCapCents != null ? esc((p.mode2FeeCapCents / 100).toFixed(2).replace('.', ',')) : ''}" style="max-width:120px"></div>
            <button class="btn small secondary">${t('common.save')}</button></form>
          <p class="hint" style="margin:6px 0 0">${t('admin.part.fees.hint')} ${t('admin.part.fees.empty')}</p>
          ${trial ? `<button type="button" class="btn small ghost" style="margin-top:8px" data-trial-id="${esc(p.id)}" data-trial-until="${esc(p.trialUntil)}">${p.trialUntil ? t('admin.trial.until', { date: fmtDay(p.trialUntil, getLang()) }) : t('admin.trial.none')}</button>` : ''}

        <label class="hint" style="display:flex;gap:8px;align-items:center;margin-top:8px"><input type="checkbox" class="pj1" data-id="${esc(p.id)}" style="width:auto"${p.j1Enabled ? ' checked' : ''}> ${t('admin.part.j1')}</label>
`)}
        ${card(t('admin.pf.card'), `<p class="hint" style="margin:0 0 6px">${t('admin.part.taxid')} ${p.taxId ? esc(fmtTaxId(p.taxId)) : `<b>${t('admin.missing')}</b>`}</p>
        ${p.offer ? `<div class="offer">${esc(p.offer)}</div>` : `<p class="hint">${t('admin.part.nooffer')}</p>`}
          <form class="pdetails" data-id="${esc(p.id)}" style="margin-top:10px">
            <div class="row" style="align-items:flex-start">
              ${p.photo && p.photo.startsWith('data:image/') ? `<img class="thumb" src="${esc(p.photo)}" alt="">` : ''}
              <div class="field" style="flex:1"><label>${t('admin.part.photo')}</label><input type="file" name="photo" accept="image/*"></div>
            </div>
            <div class="field"><label>${t('admin.part.address')}</label><input name="address" value="${esc(p.address)}" placeholder="${t('admin.part.address.ph')}"></div>
            <div class="field"><label>${t('bk.mode')}</label><select name="bkmode"><option value="">${t('bk.todo')}</option>${store.BOOKING_MODES.map((k) => `<option value="${k}"${k === p.bookingMode ? ' selected' : ''}>${t(`bk.m.${k}`)}</option>`).join('')}</select></div>
            ${phoneField(`bk-${p.id}`, t('bk.label'), t('phone.other'), { value: p.bookingPhone, optional: true })}
            <button class="btn small">${t('admin.part.save')}</button>
          </form>
          ${geoBlock(p)}
`)}
      </div><div>
        ${card(t('admin.pf.access'), `<h3>${t('admin.part.access')}</h3>
          ${p.managerName
            ? `<p class="hint" style="margin-top:8px">${t('admin.part.activated', { name: p.managerName, email: p.managerEmail, phone: p.managerPhone, terms: p.termsVersion, date: fmtMoment(p.termsAcceptedAt, getLang(), city(p.cityId)?.timezone) })}${p.termsSha ? `<br>${t('admin.part.sha', { sha: p.termsSha.slice(0, 16) })}` : ''}</p>`
            : `<p class="hint" style="margin-top:8px">${t('admin.part.access.hint')}</p>
              ${p.activationCode ? `<p style="font-size:1.4rem;font-weight:700;letter-spacing:.04em;margin:6px 0">${esc(p.activationCode)}</p>
                <div class="row">
                  <a class="btn small" target="_blank" rel="noopener" href="https://wa.me/?text=${encodeURIComponent(tRaw('admin.part.access.text', { name: p.name, link: appLink('partner', `ativar/${encodeURIComponent(p.activationCode)}`), code: p.activationCode }))}">WhatsApp</a>
                  <button type="button" class="btn ghost small" data-code="${esc(p.id)}">${t('admin.part.code.new')}</button>
                </div>`
              : `<button type="button" class="btn small" data-code="${esc(p.id)}">${t('admin.part.code.create')}</button>`}`}

        ${p.managerName ? termsLine('partner', p) : ''}
        ${more(t('admin.part.manager'), `          <p class="hint" style="margin-top:8px">${t('admin.part.manager.hint')}</p>
          ${p.managerToken ? `<input readonly value="${esc(appLink('partner', `p/${p.managerToken}`))}" style="margin-bottom:8px">
          <div class="row">
            <button type="button" class="btn small" data-copy="${esc(appLink('partner', `p/${p.managerToken}`))}">${t('report.share.copy')}</button>
            <a class="btn secondary small" target="_blank" rel="noopener" href="https://wa.me/?text=${encodeURIComponent(tRaw('admin.part.manager.text', { name: p.name, link: appLink('partner', `p/${p.managerToken}`) }))}">WhatsApp</a>
            <a class="btn ghost small" target="_blank" rel="noopener" href="${esc(appLink('partner', `p/${p.managerToken}`))}">${t('admin.part.open')}</a>
          </div>` : ''}
          <div class="row" style="margin-top:8px"><button type="button" class="btn ghost small" data-renewm="${esc(p.id)}">${t('admin.part.manager.renew')}</button></div>
`)}
        ${more(t('admin.part.qr'), `          <div class="qr">${qrSvg(appLink('partner', `p/${p.token}`))}</div>
          <div class="row">
            <button class="btn ghost small" data-renew="${esc(p.id)}">${t('admin.part.renew')}</button>
          </div>
`)}`)}
        ${card(t('admin.pf.network'), `${groupPick(p)}${partnerPlus(p, new Date().toISOString().slice(0, 10))}<p style="margin:10px 0 0"><button type="button" class="btn small ${p.isTest ? 'secondary' : 'ghost'}" data-test-kind="partner" data-test-id="${esc(p.id)}" data-test-on="${p.isTest ? '' : '1'}">${t(p.isTest ? 'so.test.off' : 'so.test.on')}</button></p>`)}
      </div></div>`;
  };
  const inner = one ? fiche(one) : sub === 'novo' ? `    <form class="card" id="add-partner">
      <h2>${t('admin.part.add')}</h2>
      <div class="grid2">
        <div class="field"><label for="p-name">${t('admin.part.name')}</label><input id="p-name" name="name" required></div>
        <div class="field"><label for="p-type">${t('admin.part.type')}</label>
          <select id="p-type" name="type">${store.PARTNER_TYPES.map((k) => `<option value="${k}">${t(`ptype.${k}`)}</option>`).join('')}</select></div>
        <div class="field"><label for="p-tax">${t('admin.part.taxid')}</label><input id="p-tax" name="taxId" required inputmode="numeric" placeholder="00.000.000/0000-00"></div>
        <div class="field"><label for="p-area">${t('admin.part.area')}</label><input id="p-area" name="area"></div>
        <div class="field"><label for="p-city">${t('admin.part.city')}</label>
          <select id="p-city" name="cityId">${cityList.map((c) => `<option value="${esc(c.id)}">${esc(c.name)}</option>`).join('')}</select></div>
        <div class="field"><label for="p-offer">${t('admin.part.offer')}</label><input id="p-offer" name="offer" placeholder="${t('admin.part.offer.ph')}"></div>
      </div>
      <button class="btn block">${t('admin.part.create')}</button>
    </form>` : sub === 'grupos' ? groupsCard : sub === 'regras' ? `${shareCard}${m2Card}${trialCard}${lateCard}` : listHtml;
  return {
    html: `${one ? '' : subNav}${inner}`,
    mount(root, ctx) {
      mountActive(root, ctx);
      mountPlus(root, ctx);
      const md = root.querySelector('#m2-defaults');   // v157
      if (md) md.onsubmit = async (e) => { e.preventDefault();
        const rate = Number(String(md.rate.value).trim().replace(',', '.')) / 100;
        if (!(rate >= 0 && rate <= 0.5)) { notify(tRaw('admin.part.fees.err')); return; }
        const ok = await store.setMode2Defaults(Math.round(rate * 10000) / 10000).catch(() => false);
        if (ok) ctx.refresh(tRaw('common.saved')); else notify(tRaw('err.generic')); };
      const lf = root.querySelector('#late-set');   // v165
      if (lf) lf.onsubmit = async (e) => { e.preventDefault();
        const el = lf.elements;
        const x = { open: el.open.checked, pay: Number(el.pay.value), warn: Number(el.warn.value), show: Number(el.show.value), suspend: Number(el.suspend.value) };
        if (!(x.warn < x.show && x.show < x.suspend)) { notify(tRaw('admin.late.err')); return; }
        if (x.open && !lateS.open && !confirm(tRaw('admin.late.confirm'))) return;
        const ok = await store.setLateSettings(x).catch(() => false);
        if (ok) ctx.refresh(tRaw('common.saved')); else notify(tRaw('err.generic')); };
      const tf = root.querySelector('#trial-set');   // v160
      if (tf) tf.onsubmit = async (e) => { e.preventDefault();
        const x = { open: tf.elements.open.checked, days: Number(tf.days.value), activation: Number(tf.activation.value), max: Number(tf.max.value) };
        if (x.open && !trial.open && !confirm(tRaw('admin.trial.confirm', { n: x.days }))) return;
        const ok = await store.setTrialSettings(x).catch(() => false);
        if (ok) ctx.refresh(tRaw('common.saved')); else notify(tRaw('err.generic')); };
      root.querySelectorAll('[data-trial-id]').forEach((b) => { b.onclick = async () => {
        const v = prompt(tRaw('admin.trial.prompt'), b.dataset.trialUntil || new Date(Date.now() + 29 * 864e5).toISOString().slice(0, 10));
        if (v === null) return;
        const until = v.trim();
        if (!/^\d{4}-\d{2}-\d{2}$/.test(until)) { notify(tRaw('admin.founder.bad')); return; }
        b.disabled = true;
        try { await store.setPartnerTrialUntil(b.dataset.trialId, until); ctx.refresh(tRaw('common.saved')); }
        catch { b.disabled = false; notify(tRaw('err.generic')); }
      }; });
      const as = root.querySelector('#actor-share');
      if (as) as.onsubmit = async (e) => { e.preventDefault();
        const v = Number(String(as.share.value).trim().replace(',', '.'));
        if (!(v >= 0 && v < 100)) { notify(tRaw('admin.err.amount')); return; }
        const ok = await store.setActorShare(Math.round(v * 100) / 10000).catch(() => false);
        if (ok) ctx.refresh(tRaw('common.saved')); else notify(tRaw('err.generic')); };
      const ga = root.querySelector('#grp-add');
      if (ga) ga.onsubmit = async (e) => { e.preventDefault();
        try { await store.addGroup(ga.name.value, ga.mode.value); ctx.refresh(tRaw('common.saved')); } catch { notify(tRaw('err.generic')); } };
      root.querySelectorAll('[data-gmode]').forEach((sel) => { sel.onchange = async () => {
        try { await store.setGroupMode(sel.dataset.gmode, sel.value); ctx.refresh(tRaw('common.saved')); } catch { notify(tRaw('err.generic')); } }; });
      root.querySelectorAll('[data-gowner]').forEach((sel) => { sel.onchange = async () => {   // v120 : responsável du groupe
        try { await store.setGroupOwner(sel.dataset.gowner, sel.value); ctx.refresh(tRaw('common.saved')); } catch { notify(tRaw('err.generic')); } }; });
      root.querySelectorAll('[data-pown]').forEach((sel) => { sel.onchange = async () => {
        try { await store.setPartnerOwnership(sel.dataset.pown, sel.value); ctx.refresh(tRaw('common.saved')); } catch { notify(tRaw('admin.grp.own.err')); } }; });
      root.querySelectorAll('[data-pgroup]').forEach((sel) => { sel.onchange = async () => {
        try { await store.setPartnerGroup(sel.dataset.pgroup, sel.value); ctx.refresh(tRaw('common.saved')); } catch { notify(tRaw('err.generic')); } }; });
      if (root.querySelector('#p-tax')) maskTaxId(root.querySelector('#p-tax'));
      // v68 : modèle de commission (% de l'addition ou forfait par client), pour les prochains passages.
      root.querySelectorAll('.pmodel').forEach((form) => { form.onsubmit = async (e) => {
        e.preventDefault();
        const pp = form.model.value === 'per_person';
        const rate = Number(String(form.val.value).replace(',', '.')) / 100;
        const ppc = parseCents(form.val.value);
        if (pp ? (ppc == null || ppc < 100 || ppc > 50000) : !(rate >= 0.01 && rate <= 0.5)) { notify(tRaw('admin.part.model.err')); return; }
        try { await store.setPartnerCommission(form.dataset.id, { model: form.model.value, rate, perPersonCents: ppc }); ctx.refresh(tRaw('common.saved')); } catch { notify(tRaw('err.generic')); }
      }; });
      // v67 : frais du mode 2 (guide présent) réglés par Kombrio pour chaque partenaire.
      root.querySelectorAll('.pfees').forEach((form) => { form.onsubmit = async (e) => {
        e.preventDefault();
        // v159 : plafond seulement (taux unique pour tous) ; case vide = plafond général.
        const cv = String(form.cap.value).trim();
        const cap = cv === '' ? null : parseCents(cv);
        if (cv !== '' && (cap == null || cap < 0)) { notify(tRaw('admin.part.fees.err')); return; }
        try { await store.setPartnerFees(form.dataset.id, cap); ctx.refresh(tRaw('common.saved')); } catch { notify(tRaw('err.generic')); }
      }; });
      root.querySelectorAll('.pj1').forEach((cb) => { cb.onchange = async () => {
        cb.disabled = true;
        try { await store.setPartnerJ1(cb.dataset.id, cb.checked); ctx.refresh(tRaw('common.saved')); } catch { cb.disabled = false; cb.checked = !cb.checked; notify(tRaw('err.generic')); }
      }; });
      root.querySelectorAll('.pdetails').forEach((form) => {
        form.onsubmit = async (e) => {
          e.preventDefault();
          const file = form.photo.files[0]; const bkId = `bk-${form.dataset.id}`;   // v235 : numéro de réservation
          const typed = form.elements[bkId].value.trim(); const bookingPhone = typed ? phoneValue(form, bkId) : '';
          if (typed && !bookingPhone) { notify(tRaw('phone.err')); return; }
          try {
            const photo = file ? await photoToJpeg(file) : undefined;
            const address = form.address.value.trim();
            await store.setPartnerDetails(form.dataset.id, { photo, address, bookingMode: form.bkmode.value, bookingPhone: form.bkmode.value === 'none' ? '' : bookingPhone });
            const g = root.querySelector(`.pgeo[data-id="${form.dataset.id}"]`);   // v246 : nouvelle adresse → nouveau point GPS
            if (address && g && address !== g.dataset.addr) {
              const pos = await store.geocodeAddress(address, g.dataset.city);
              if (pos) await store.setPartnerGeo(form.dataset.id, pos).catch(() => {});
              ctx.refresh(tRaw(pos ? 'admin.geo.found' : 'admin.geo.notfound', { label: pos ? pos.label : '' }), pos ? 'ok' : 'bad'); return;
            }
            ctx.refresh(tRaw('admin.part.saved'));
          } catch { notify(tRaw('err.generic')); }
        };
      });
      root.querySelectorAll('.pgeo').forEach((g) => mountGeo(g, ctx));   // v246
      const geoAll = root.querySelector('#geo-all');
      if (geoAll) geoAll.onclick = async () => {
        geoAll.disabled = true; let ok = 0;
        for (const p of toLocate) {
          const pos = await store.geocodeAddress(p.address, city(p.cityId)?.name || '');
          if (pos) { await store.setPartnerGeo(p.id, pos).catch(() => {}); ok += 1; }
          await new Promise((r) => setTimeout(r, 1100));   // règle d'OpenStreetMap : 1 demande par seconde au plus
        }
        ctx.refresh(tRaw('admin.geo.all.done', { ok, n: toLocate.length }));
      };
      const pq = root.querySelector('#pf-q'); const pst = root.querySelector('#pf-st');   // v178 : filtre de la liste
      if (pq) {
        const strip = (x) => x.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
        const filter = () => { let n = 0; const q = strip(pq.value.trim());
          root.querySelectorAll('#pf-list > li').forEach((li) => { const ok = (!pst.value || li.dataset.st === pst.value) && strip(li.dataset.q).indexOf(q) >= 0; li.hidden = !ok; if (ok) n += 1; });
          const none = root.querySelector('#pf-none'); if (none) none.hidden = n > 0; };
        pq.oninput = filter; pst.onchange = filter;
      }
      const addF = root.querySelector('#add-partner');
      if (addF) addF.onsubmit = async (e) => {
        e.preventDefault();
        const f = Object.fromEntries(new FormData(e.target));
        if (!validTaxId(f.taxId)) { notify(tRaw('admin.part.err.taxid')); return; }
        try {
          await store.addPartner({ name: f.name.trim(), type: f.type, area: f.area.trim(), cityId: f.cityId, offer: f.offer.trim(), taxId: onlyDigits(f.taxId) });
          ctx.go('partners', tRaw('admin.part.created'));
        } catch { notify(tRaw('err.generic')); }
      };
      const sl = root.querySelector('#suspend-late');
      if (sl) sl.onclick = async () => {
        if (!confirm(tRaw('admin.part.late.confirm'))) return;
        try { const n = await store.suspendLatePartners(); ctx.refresh(tRaw('admin.part.late.done', { n })); } catch { notify(tRaw('err.generic')); }
      };
      root.querySelectorAll('[data-code]').forEach((b) => {
        b.onclick = async () => { try { await store.setActivationCode(b.dataset.code); ctx.refresh(); } catch { notify(tRaw('err.generic')); } };
      });
      root.querySelectorAll('[data-copy]').forEach((b) => {
        b.onclick = async () => { try { await navigator.clipboard.writeText(b.dataset.copy); b.textContent = tRaw('common.copied'); } catch { prompt('', b.dataset.copy); } };
      });
      root.querySelectorAll('[data-renewm]').forEach((b) => confirmTwice(b, tRaw('admin.part.manager.confirm'), async () => {
        await store.renewManagerToken(b.dataset.renewm);
        ctx.refresh(tRaw('admin.part.manager.renewed'));
      }, tRaw('err.generic')));
      root.querySelectorAll('[data-renew]').forEach((b) => confirmTwice(b, tRaw('admin.part.renew.confirm'), async () => {
        await store.renewPartnerToken(b.dataset.renew);
        ctx.refresh(tRaw('admin.part.renewed'));
      }, tRaw('err.generic')));
    },
  };
}

async function cities({ cityList }) {
  return {
    html: `<div class="card">
      <h2>${t('admin.city.title')}${tip('admin.city.hint')}</h2>
      <div class="table-wrap"><table>
        <tr><th>${t('admin.city.name')}</th><th>${t('admin.city.currency')}</th><th>${t('admin.city.tz')}</th><th>${t('admin.city.methods')}</th><th>${t('admin.city.license')}</th><th>${t('admin.city.code')}</th></tr>
        ${cityList.map((c) => `<tr><td>${esc(c.name)} (${esc(c.country)})</td><td>${esc(c.currency)}</td><td>${esc(c.timezone)}</td><td>${c.methods.map((m) => t(`method.${m}`)).join(', ')}</td><td>${esc(c.licenseLabel)}</td><td><b>${esc(c.code || '—')}</b></td></tr>`).join('')}
      </table></div>
      ${cityList.map((c) => `<form class="citycode row" data-city="${esc(c.id)}" style="margin-top:12px;align-items:flex-end">
        <div class="field" style="flex:1;margin:0"><label>${t('admin.city.code')} · ${esc(c.name)}</label><input name="code" value="${esc(c.code)}" maxlength="3" placeholder="RIO" style="text-transform:uppercase"></div>
        <button class="btn small">${t('common.save')}</button></form>`).join('')}
      ${cityList.map((c) => `<form class="payto row" data-city="${esc(c.id)}" style="margin-top:12px;align-items:flex-end">
        <div class="field" style="flex:1;margin:0"><label>${t('admin.city.payto')} · ${esc(c.name)}</label><input name="payTo" value="${esc(c.payTo)}"></div>
        <button class="btn small">${t('common.save')}</button></form>`).join('')}
    </div>
    <form class="card" id="add-city">
      <h2>${t('admin.city.add')}</h2>
      <div class="grid2">
        <div class="field"><label for="c-name">${t('admin.city.name')}</label><input id="c-name" name="name" required placeholder="Lisboa"></div>
        <div class="field"><label for="c-country">${t('admin.city.country')}</label><input id="c-country" name="country" required maxlength="2" placeholder="PT"></div>
        <div class="field"><label for="c-currency">${t('admin.city.currency')}</label><input id="c-currency" name="currency" required maxlength="3" placeholder="EUR"></div>
        <div class="field"><label for="c-tz">${t('admin.city.tz')}</label><input id="c-tz" name="timezone" required placeholder="Europe/Lisbon"></div>
        <div class="field"><label for="c-license">${t('admin.city.license')}</label><input id="c-license" name="licenseLabel" required placeholder="RNAAT"></div>
        <div class="field"><label for="c-payto">${t('admin.city.payto')}</label><input id="c-payto" name="payTo" required placeholder="IBAN …"></div>
      </div>
      <div class="field"><label><input type="checkbox" name="pix" style="width:auto"> ${t('method.pix')}</label></div>
      <button class="btn block">${t('admin.city.create')}</button>
    </form>`,
    mount(root, ctx) {
      root.querySelectorAll('.citycode').forEach((f) => {
        f.onsubmit = async (e) => {
          e.preventDefault();
          try {
            const ok = await store.setCityCode(f.dataset.city, f.code.value);
            if (ok) ctx.refresh(tRaw('common.saved')); else notify(tRaw('admin.city.code.err'));
          } catch { notify(tRaw('err.generic')); }
        };
      });
      root.querySelectorAll('.payto').forEach((f) => {
        f.onsubmit = async (e) => {
          e.preventDefault();
          try { await store.setCityPayTo(f.dataset.city, f.payTo.value.trim()); ctx.refresh(tRaw('common.saved')); } catch { notify(tRaw('err.generic')); }
        };
      });
      root.querySelector('#add-city').onsubmit = async (e) => {
        e.preventDefault();
        const f = Object.fromEntries(new FormData(e.target));
        try { new Intl.DateTimeFormat('en', { timeZone: f.timezone }); } catch { notify(tRaw('admin.city.err.tz')); return; }
        try { new Intl.NumberFormat('en', { style: 'currency', currency: f.currency.toUpperCase() }); } catch { notify(tRaw('admin.city.err.currency')); return; }
        await store.addCity({
          name: f.name.trim(), country: f.country.trim().toUpperCase(), currency: f.currency.trim().toUpperCase(),
          timezone: f.timezone.trim(), licenseLabel: f.licenseLabel.trim(), payTo: f.payTo.trim(),
          methods: f.pix ? ['pix', 'transfer'] : ['transfer'],
        });
        ctx.refresh(tRaw('admin.city.created'));
      };
    },
  };
}

function mountGeo(g, ctx) {
  const id = g.dataset.id;
  const find = g.querySelector('[data-geo-find]');
  if (find) find.onclick = async () => {
    find.disabled = true;
    const pos = await store.geocodeAddress(g.dataset.addr, g.dataset.city);
    if (!pos) { find.disabled = false; notify(tRaw('admin.geo.notfound')); return; }
    try { await store.setPartnerGeo(id, pos); ctx.refresh(tRaw('admin.geo.found', { label: pos.label })); } catch { find.disabled = false; notify(tRaw('err.generic')); }
  };
  const open = g.querySelector('[data-geo-map]');
  open.onclick = async () => {
    open.disabled = true;
    let L;
    try { L = await loadLeaflet(); } catch { open.disabled = false; notify(tRaw('admin.geo.nomap')); return; }
    const box = g.querySelector('.geo-map'); box.hidden = false; g.querySelector('.geo-save').hidden = false; open.hidden = true;
    let at = g.dataset.lat ? [Number(g.dataset.lat), Number(g.dataset.lng)] : null;
    if (!at && g.dataset.addr) { const pos = await store.geocodeAddress(g.dataset.addr, g.dataset.city); if (pos) at = [pos.lat, pos.lng]; }
    const map = L.map(box).setView(at || RIO, at ? 17 : 12);   // RIO : centre par défaut (js/map.js)
    osmTiles(L).addTo(map);
    const mk = L.marker(at || RIO, { draggable: true }).addTo(map);
    map.on('click', (e) => mk.setLatLng(e.latlng));
    g.querySelector('[data-geo-save]').onclick = async (e) => {
      e.target.disabled = true;
      const ll = mk.getLatLng();
      try { await store.setPartnerGeo(id, { lat: Math.round(ll.lat * 1e6) / 1e6, lng: Math.round(ll.lng * 1e6) / 1e6, manual: true }); ctx.refresh(tRaw('admin.geo.saved')); }
      catch { e.target.disabled = false; notify(tRaw('err.generic')); }
    };
  };
}
