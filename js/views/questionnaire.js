// v214 (script 135) : questionnaire de la commission — maquette validée par JC le 08/12/2026.
// Porte d'entrée : l'activité. Puis 3 questions qui ne montrent que les briques utiles (menu fermé, aucun calcul nouveau) :
// comment le guide est payé, si ça change selon le produit, et les options (palier, part exclue, repas, TC/agences).
// À la fin : une phrase, un exemple calculé, « Valider et enregistrer » (fonctions de réglage existantes), la grille en PDF.
// Demande hors menu : envoyée à l'Admin (alerte « other »), construite seulement si au moins 3 établissements la demandent.
import { t, tRaw, getLang } from '../i18n.js';
import { pagePdf, pdfButton } from '../pdf.js';   // v241 : vrais PDF (l'impression ne marche pas dans l'app iPhone)
import { esc, notify, parseCents, cents, fmtDay, todayIn } from '../util.js';
import * as store from '../store.js';
import { LOGO_K } from '../icons.js';
import { itemRule } from './experience.js';

const ACTS = [['restaurant', '🍽️'], ['bar', '🍸'], ['shop', '🛍️'], ['jewelry', '💎'], ['activity', '🧭'], ['boat', '⛵'], ['flight', '🚁'], ['wellness', '💆'], ['show', '🎭'], ['transport', '🚐'], ['other', '✨']];   // v216 : 5 types en plus
const XP_ACTS = ['activity', 'boat', 'flight', 'transport'];   // activités « à la sortie » : le palier compte les ventes
const HOW = [['pct', '%'], ['pp', '👥'], ['net', '🏷️'], ['none', '💡']];
const RATES = [5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 20];
const EXAMPLE = { restaurant: 50000, bar: 20000, shop: 50000, jewelry: 300000, activity: 30000, boat: 250000, flight: 110000, wellness: 30000, show: 40000, transport: 30000, other: 30000 };
const money = (x) => (x ? (x / 100).toFixed(2).replace('.', ',') : '');
const cts = (v) => (String(v || '').trim() === '' ? null : parseCents(String(v).replace(/R\$/g, '')));

// Règle conseillée quand l'établissement n'a « pas encore de règle ».
const SUGGEST = { restaurant: ['pct', 'no'], bar: ['pct', 'no'], shop: ['pct', 'no'], jewelry: ['pct', 'no'], activity: ['pct', 'no'], boat: ['pct', 'no'], flight: ['net', 'yes'], wellness: ['pct', 'no'], show: ['pct', 'no'], transport: ['pp', 'no'], other: ['pct', 'no'] };

export function questionnaireView(space, ctx) {
  const { partner, key, city } = space;
  const c = (n) => cents(n, city.currency, getLang());
  const items = space.items || [];
  const s = {
    step: 0,
    act: ACTS.some(([k]) => k === partner.type) ? partner.type : 'restaurant',
    how: items.length ? 'net' : partner.commissionModel === 'per_person' ? 'pp' : 'pct',
    varies: items.length ? 'yes' : 'no',
    rate: Math.round((partner.commissionRate || 0.1) * 100),
    pp: partner.perPersonCents || 1000, child: partner.childCents || 0, fixed: 0,
    tier: !!partner.tierClients, tierN: partner.tierClients || 2, tierRate: Math.round((partner.tierRate || 0.15) * 100),
    tierUnit: partner.tierClients ? partner.tierUnit : (XP_ACTS.includes(partner.type) ? 'sales' : 'clients'), tierFrom: partner.tierFrom || '',
    ex: !!partner.excludedLabel, exLabel: partner.excludedLabel || '',
    meal: !!partner.mealEvery, mealN: partner.mealEvery || 10,
    tc: !!(partner.rateTc || partner.rateAgency), tcRate: Math.round((partner.rateTc || 0) * 100), agRate: Math.round((partner.rateAgency || 0) * 100),
  };
  const back = `<a class="ios-back no-print" href="#/p/${encodeURIComponent(key)}/comissao"><span aria-hidden="true">‹</span> ${t('pd.tab.comissao')}</a>`;
  const choice = (list, sel, name, label) => `<div class="q-ch">${list.map(([k, e]) => `<button type="button" class="q-c${sel === k ? ' on' : ''}" data-${name}="${k}">
      <span class="q-e" aria-hidden="true">${e}</span><span><b>${t(`${label}.${k}`)}</b><small>${t(`${label}.${k}.d`)}</small></span></button>`).join('')}</div>`;
  const usesTier = () => s.varies === 'yes' || s.how === 'pct';
  const summary = () => {
    const parts = [t(`ptype.${s.act}`)];
    if (s.varies === 'yes') parts.push(t('q.s.menu'));
    else if (s.how === 'pp') parts.push(t('q.s.pp', { amount: c(s.pp) }) + (s.child ? ` · ${t('q.s.child', { amount: c(s.child) })}` : ''));
    else if (s.how === 'net') parts.push(t('q.s.fixed', { amount: c(s.fixed) }));
    else parts.push(t('q.s.pct', { rate: s.rate }));
    if (s.tier && usesTier()) parts.push(t(s.tierUnit === 'sales' ? 'q.s.tier.sales' : 'q.s.tier', { rate: s.tierRate, n: s.tierN + 1 }));
    if (s.ex && s.exLabel) parts.push(t('q.s.ex', { label: esc(s.exLabel) }));
    if (s.meal) parts.push(t('q.s.meal', { n: s.mealN }));
    if (s.tc) parts.push(t('q.s.tc', { tc: s.tcRate, ag: s.agRate }));
    return parts.join(' · ');
  };
  const example = () => {
    if (s.varies === 'yes') return `<p class="hint" style="margin:0">${t('q.sim.menu')}</p>`;
    if (s.how === 'pp') return `<div class="hint">${t('q.sim.pp')}</div><b class="q-big">${c(2 * s.pp + (s.child || s.pp))}</b>`;
    if (s.how === 'net') return `<div class="hint">${t('q.sim.fixed')}</div><b class="q-big">${c(s.fixed)}</b>`;
    const sale = EXAMPLE[s.act] || 50000;
    return `<div class="hint">${t('q.sim.pct', { sale: c(sale) })}</div><b class="q-big">${c(Math.round(sale * s.rate / 100))}</b>`;
  };
  const step0 = () => `<h2 class="q-t">${t('q.1')}</h2><p class="hint">${t('q.1.d')}</p>${choice(ACTS, s.act, 'act', 'q.act')}`;
  const step1 = () => `<h2 class="q-t">${t('q.2')}</h2>${choice(HOW, s.how, 'how', 'q.how')}`;
  const step2 = () => `<h2 class="q-t">${t('q.3')}</h2><p class="hint">${t('q.3.d')}</p>
    ${choice([['yes', '📋'], ['no', '1️⃣']], s.varies, 'var', 'q.var')}
    ${s.varies === 'yes' ? `<div class="notice ok">${t('q.var.yes.next')}</div>` : s.how === 'pp' ? `<div class="grid2 rs-keep2">
        <div class="field"><label for="q-pp">${t('xp.f.adult')}</label><input id="q-pp" data-k="pp" inputmode="decimal" value="${money(s.pp)}"></div>
        <div class="field"><label for="q-ch">${t('xp.f.child')}</label><input id="q-ch" data-k="child" inputmode="decimal" value="${money(s.child)}" placeholder="—"></div></div>`
      : s.how === 'net' ? `<div class="field"><label for="q-fx">${t('xp.f.amount')}</label><input id="q-fx" data-k="fixed" inputmode="decimal" value="${money(s.fixed)}" placeholder="199,00"></div>`
        : `<div class="field"><label for="q-rate">${t('xp.f.rate')}</label><select id="q-rate" data-k="rate">${RATES.map((n) => `<option value="${n}"${n === s.rate ? ' selected' : ''}>${n} %</option>`).join('')}</select></div>`}`;
  const step3 = () => `<h2 class="q-t">${t('q.4')}</h2><p class="hint">${t('q.4.d')}</p>
    ${usesTier() ? `<label class="q-x"><input type="checkbox" data-x="tier"${s.tier ? ' checked' : ''}><span><b>🏆 ${t('q.x.tier')}</b><small>${t('q.x.tier.d')}</small></span></label>
      <div class="grid2 q-sub"${s.tier ? '' : ' hidden'} data-sub="tier">
        <div class="field"><label>${t('rules.tier.count')}</label><select data-k="tierUnit"><option value="sales"${s.tierUnit === 'sales' ? ' selected' : ''}>${t('rules.tier.count.sales')}</option><option value="clients"${s.tierUnit === 'clients' ? ' selected' : ''}>${t('rules.tier.count.clients')}</option></select></div>
        <div class="field"><label>${t('rules.tier.from')}</label><input type="date" data-k="tierFrom" value="${esc(s.tierFrom)}"></div>
        <div class="field"><label>${t('q.x.tier.after')}</label><input type="number" min="1" max="999" data-k="tierN" value="${s.tierN}"></div>
        <div class="field"><label>${t('rules.tier.rate')}</label><input type="number" min="1" max="50" data-k="tierRate" value="${s.tierRate}"></div></div>` : ''}
    <label class="q-x"><input type="checkbox" data-x="ex"${s.ex ? ' checked' : ''}><span><b>🍹 ${t('q.x.ex')}</b><small>${t('q.x.ex.d')}</small></span></label>
    <div class="field q-sub"${s.ex ? '' : ' hidden'} data-sub="ex"><input data-k="exLabel" maxlength="40" value="${esc(s.exLabel)}" placeholder="${esc(tRaw('rules.excluded.ph'))}"></div>
    ${s.act === 'restaurant' ? `<label class="q-x"><input type="checkbox" data-x="meal"${s.meal ? ' checked' : ''}><span><b>🍽️ ${t('q.x.meal')}</b><small>${t('q.x.meal.d')}</small></span></label>
      <div class="field q-sub"${s.meal ? '' : ' hidden'} data-sub="meal"><label>${t('q.x.meal.n')}</label><input type="number" min="1" max="100" data-k="mealN" value="${s.mealN}"></div>` : ''}
    <label class="q-x"><input type="checkbox" data-x="tc"${s.tc ? ' checked' : ''}><span><b>🏢 ${t('q.x.tc')}</b><small>${t('q.x.tc.d')}</small></span></label>
    <div class="grid2 rs-keep2 q-sub"${s.tc ? '' : ' hidden'} data-sub="tc">
      <div class="field"><label>${t('roles.tc')} (%)</label><input type="number" min="0" max="50" data-k="tcRate" value="${s.tcRate}"></div>
      <div class="field"><label>${t('roles.agency')} (%)</label><input type="number" min="0" max="50" data-k="agRate" value="${s.agRate}"></div></div>`;
  const step4 = () => `<h2 class="q-t">${t('q.5')}</h2><div class="q-sum">${summary()}</div>
    <div class="card q-sim">${example()}</div>
    <p class="hint">${t('q.5.d')}</p>`;
  const STEPS = [step0, step1, step2, step3, step4];
  const body = () => `<div class="q-prog">${STEPS.slice(0, 4).map((_, n) => `<i class="${n <= s.step ? 'on' : ''}"></i>`).join('')}</div>${STEPS[s.step]()}
    <div class="row q-nav">${s.step ? `<button type="button" class="btn ghost" data-nav="-1">‹</button>` : ''}
      <button type="button" class="btn" data-nav="${s.step < 4 ? '1' : 'save'}" style="flex:1">${t(s.step < 4 ? 'q.next' : 'q.save')}</button></div>
    <p style="margin:12px 0 0;text-align:center"><button type="button" class="btn link" id="q-other">${t('q.other')}</button></p>`;
  return {
    html: `${back}<div class="ios-head"><h1 class="ios-title">${t('q.title')}</h1></div><div class="card" id="q">${body()}</div>`,
    mount(root) {
      const box = root.querySelector('#q');
      const read = () => {
        box.querySelectorAll('[data-k]').forEach((el) => {
          const k = el.dataset.k;
          if (['pp', 'child', 'fixed'].includes(k)) s[k] = cts(el.value) || 0;
          else if (['rate', 'tierN', 'tierRate', 'mealN', 'tcRate', 'agRate'].includes(k)) s[k] = Number(el.value) || 0;
          else s[k] = el.value;
        });
      };
      const draw = () => { box.innerHTML = body(); bind(); };
      const valid = () => {
        if (s.step === 2 && s.varies === 'no') {
          if (s.how === 'pp' && !(s.pp >= 100)) { notify(tRaw('xp.err.amount')); return false; }
          if (s.how === 'net' && !(s.fixed >= 100)) { notify(tRaw('xp.err.amount')); return false; }
        }
        if (s.step === 3) {
          if (s.tier && usesTier() && (!(s.tierN >= 1) || !(s.tierRate > (s.varies === 'yes' ? 0 : s.rate)) || s.tierRate > 50)) { notify(tRaw('rules.err.tier')); return false; }
          if (s.ex && !s.exLabel.trim()) { notify(tRaw('q.err.ex')); return false; }
        }
        return true;
      };
      const save = async () => {
        const btn = box.querySelector('[data-nav="save"]'); btn.disabled = true;
        try {
          await store.partnerSetType(key, s.act);
          if (s.varies === 'no') {
            if (s.how === 'pp') { await store.setCommissionModel(key, 'per_person', s.pp); await store.setChildCents(key, s.child || 0); }
            else if (s.how === 'net') { if (!items.length) await store.partnerItemSave(key, { grp: tRaw('xp.single'), rule: 'fixed', amount_cents: s.fixed }); }
            else { await store.setCommissionRate(key, s.rate / 100); if (partner.commissionModel === 'per_person') await store.setCommissionModel(key, 'percent'); }
          }
          const tierOn = s.tier && usesTier();
          // Montant par personne : le palier se règle dans « Regras » ; on garde celui qui existe au lieu de l'effacer.
          const keepTier = s.varies === 'no' && s.how === 'pp' && partner.commissionModel === 'per_person' && partner.tierClients > 0 && partner.tierPpCents > s.pp;
          await store.setCommissionRules(key, { excludedLabel: s.ex ? s.exLabel.trim() : null, capCents: partner.capCents, minCents: partner.minCents,
            tierClients: tierOn ? s.tierN : keepTier ? partner.tierClients : null, tierRate: tierOn ? s.tierRate / 100 : null, tierPpCents: keepTier ? partner.tierPpCents : null });
          if (tierOn) await store.setTierScope(key, s.tierUnit, s.tierFrom || null);
          if (s.act === 'restaurant' && (s.meal ? s.mealN : 0) !== (partner.mealEvery || 0)) await store.setPartnerExtras(key, partner.bonusEvery || 0, partner.bonusCents || 0, s.meal ? s.mealN : 0);
          if (s.tc) await store.setPartnerRoleRates(key, s.tcRate / 100, s.agRate / 100);
          ctx.go(s.varies === 'yes' ? `p/${key}/comissao/passeios` : `p/${key}/grade`, tRaw('q.saved'));
        } catch { btn.disabled = false; notify(tRaw('err.generic')); }
      };
      const bind = () => {
        box.querySelectorAll('[data-act]').forEach((b) => { b.onclick = () => { s.act = b.dataset.act; if (!partner.tierClients) s.tierUnit = XP_ACTS.includes(s.act) ? 'sales' : 'clients'; draw(); }; });
        box.querySelectorAll('[data-how]').forEach((b) => { b.onclick = () => {
          s.how = b.dataset.how;
          if (s.how === 'none') { const [h, v] = SUGGEST[s.act]; s.how = h; s.varies = v; if (h === 'pct') s.rate = 10; if (h === 'pp') s.pp = 2000; notify(tRaw('q.suggested')); }
          else if (s.how === 'net') s.varies = 'yes';
          draw(); }; });
        box.querySelectorAll('[data-var]').forEach((b) => { b.onclick = () => { read(); s.varies = b.dataset.var; draw(); }; });
        box.querySelectorAll('[data-x]').forEach((b) => { b.onchange = () => { s[b.dataset.x] = b.checked; const sub = box.querySelector(`[data-sub="${b.dataset.x}"]`); if (sub) sub.hidden = !b.checked; }; });
        box.querySelectorAll('[data-nav]').forEach((b) => { b.onclick = () => {
          read();
          if (b.dataset.nav === 'save') { save(); return; }
          if (b.dataset.nav === '1' && !valid()) return;
          s.step = Math.max(0, Math.min(4, s.step + Number(b.dataset.nav))); draw(); window.scrollTo(0, 0); }; });
        box.querySelector('#q-other').onclick = async () => {
          const msg = window.prompt(tRaw('q.other.prompt'));
          if (!msg || msg.trim().length < 5) return;
          const r = await store.partnerCreateAlert(key, 'other', `[${tRaw('q.other.tag')}] ${msg.trim()}`, null, false).catch(() => null);
          notify(tRaw(r ? 'q.other.sent' : 'err.generic'));
        };
      };
      bind();
    },
  };
}

// La grille de l'établissement, à imprimer ou enregistrer en PDF (bouton du téléphone : Imprimer › Enregistrer en PDF).
export function gradeView(space) {
  const { partner, key, city } = space;
  const lang = getLang();
  const c = (n) => cents(n, city.currency, lang);
  const items = space.items || [];
  const pct = (r) => `${String(Math.round((r || 0) * 10000) / 100).replace('.', ',')} %`;
  const rows = [];
  if (!items.length) rows.push([t('q.g.rule'), partner.commissionModel === 'per_person' ? `${t('q.s.pp', { amount: c(partner.perPersonCents || 0) })}${partner.childCents ? ` · ${t('q.s.child', { amount: c(partner.childCents) })}` : ''}` : pct(partner.commissionRate)]);
  if (partner.tierClients) rows.push([t('rules.tier'), t(partner.tierUnit === 'sales' ? 'q.s.tier.sales' : 'q.s.tier', { rate: Math.round((partner.tierRate || 0) * 100), n: partner.tierClients + 1 }) + (partner.tierFrom ? ` · ${t('rules.tier.from')} ${fmtDay(partner.tierFrom, lang)}` : '')]);
  if (partner.excludedLabel) rows.push([t('q.x.ex'), esc(partner.excludedLabel)]);
  if (partner.mealEvery) rows.push([t('q.x.meal'), t('q.s.meal', { n: partner.mealEvery })]);
  if (partner.rateTc || partner.rateAgency) rows.push([t('q.x.tc'), t('q.s.tc', { tc: Math.round((partner.rateTc || 0) * 100), ag: Math.round((partner.rateAgency || 0) * 100) })]);
  const tier = partner.tierClients ? { rate: partner.tierRate, after: partner.tierClients } : null;
  return {
    html: `<a class="ios-back no-print" href="#/p/${encodeURIComponent(key)}/comissao"><span aria-hidden="true">‹</span> ${t('pd.tab.comissao')}</a>
      <section class="card q-grade">
        <div class="spread"><span class="st-logo">${LOGO_K}kombrio</span><span class="hint">${fmtDay(todayIn(city.timezone), lang)}</span></div>
        <h1 style="margin:10px 0 2px">${t('q.g.title')}</h1><p class="hint" style="margin:0 0 10px">${esc(partner.name)} · ${t(`ptype.${partner.type}`)}</p>
        ${rows.length ? `<table class="q-tbl">${rows.map(([a, b]) => `<tr><th>${a}</th><td>${b}</td></tr>`).join('')}</table>` : ''}
        ${items.length ? `<h2 style="margin:14px 0 6px">${t('xp.title')}</h2><table class="q-tbl">${items.map((i) => `<tr><th>${esc(i.grp)}${i.label ? ` · ${esc(i.label)}` : ''}${i.price_cents ? `<br><small class="hint">${c(i.price_cents)}</small>` : ''}</th><td>${esc(itemRule(i, c, tier))}</td></tr>`).join('')}</table>` : ''}
        <p class="hint" style="margin:12px 0 0">${t('q.g.note')}</p>
      </section>
      <button type="button" class="btn block no-print" id="q-print">${t('q.g.print')}</button>`,
    mount(root) { root.querySelector('#q-print').onclick = (e) => pdfButton(e.currentTarget, () => pagePdf(root), 'kombrio-questionario.pdf'); },
  };
}
