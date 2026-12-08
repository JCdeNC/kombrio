// v166 : Admin › Planos — les trois offres (prix, établissements inclus, fonctions) et l'offre de chaque établissement ou groupe.
// Rien n'est bloqué ni facturé à cette étape. Une offre déjà donnée garde son prix.
import { bankBadge, bankImportHtml, mountBankImport, confirmWithBank } from './pix-check.js';
import { t, tRaw, getLang } from '../i18n.js';
import { esc, cents, parseCents, fmtDay, notify } from '../util.js';
import { tip } from './shared.js';
import * as store from '../store.js';
import { adminInvoicesHtml, mountAdminInvoices } from './plan-pay.js';

export const PLANS = ['essencial', 'profissional', 'business'];
const BASE = ['commissions', 'receipts', 'dashboard', 'invites', 'protections', 'team', 'accountant_view'];
const FEATS = ['turbo', 'tiers', 'bonus', 'loyal', 'campaigns', 'import', 'reports', 'accountant_pack', 'exports', 'reconciliation', 'stats', 'team_plus',
  'multisite', 'consolidation', 'compare', 'custom_reports', 'priority_help'];
const SOON = ['reports', 'stats', 'team_plus', 'compare', 'custom_reports'];   // v168 : pas encore construites, pas montrées aux partenaires
const money = (n) => (n == null ? '' : (n / 100).toFixed(2).replace('.', ','));

export async function plansAdmin({ partnerList }) {
  const lang = getLang();
  const cur = (n) => cents(n, 'BRL', lang);
  const d = await store.adminPlans();
  if (!d) return { html: `<div class="notice warn">${t('plans.soon')}</div>` };
  const groups = await store.listGroups();
  const open = await store.getPlansOpen();   // v167
  const invs = await store.adminInvoices();   // v169
  const chk = (invs || []).some((i) => i.status === 'submitted') ? await store.adminPixCheck() : null;   // v176
  const subOf = (k, id) => d.subs.find((s) => s[k] === id);
  const field = (code, name, label, value, w = 100) => `<div class="field" style="margin:0"><label>${t(label)}</label><input name="${name}" inputmode="decimal" style="width:${w}px" value="${esc(value)}"></div>`;
  const card = (p) => `<form class="card" data-plan="${esc(p.code)}"><h2 style="margin:0 0 8px">${t(`plan.${p.code}`)}</h2>
      <div class="row" style="gap:8px;align-items:flex-end">${field(p.code, 'price', 'plans.price', money(p.priceCents))}${field(p.code, 'incl', 'plans.included', p.included, 80)}${field(p.code, 'extra', 'plans.extra', money(p.extraCents))}</div>
      <details style="margin-top:10px"><summary>${t('plans.features', { n: BASE.length + p.features.length })}</summary>
        <p class="hint">${t('plans.base')} ${BASE.map((k) => t(`plan.f.${k}`)).join(' · ')}</p>
        ${FEATS.map((k) => `<label class="row" style="gap:8px;align-items:center;font-weight:400;margin-bottom:4px"><input type="checkbox" name="f" value="${k}" style="width:auto"${p.features.includes(k) ? ' checked' : ''}> ${t(`plan.f.${k}`)}${SOON.includes(k) ? ` <span class="badge warn">${t('plans.soon.f')}</span>` : ''}</label>`).join('')}</details>
      <button class="btn small" style="margin-top:10px">${t('common.save')}</button>
      ${d.versions.filter((v) => v.plan === p.code).length > 1 ? `<details style="margin-top:8px"><summary class="hint">${t('plans.history')}</summary><ul class="list">${d.versions.filter((v) => v.plan === p.code).map((v) => `<li class="hint">${fmtDay(v.from.slice(0, 10), lang)} · ${cur(v.priceCents)} · ${t('plans.hist.line', { n: v.included })}</li>`).join('')}</ul></details>` : ''}</form>`;
  const row = (kind, x, sub, via) => `<li><form class="row" data-assign="${kind}" data-id="${esc(x.id)}" style="gap:8px;align-items:flex-end">
      <div style="flex:1 1 180px"><b>${esc(x.name)}</b>${via ? `<div class="hint">${t('plans.via')}</div>` : sub ? `<div class="hint">${t('plans.since', { date: fmtDay(sub.since.slice(0, 10), lang), price: cur(sub.priceCents) })}</div>` : ''}</div>
      <select name="plan" style="width:auto"><option value="">${t('plans.none')}</option>${PLANS.filter((c) => kind === 'group' || c !== 'business').map((c) => `<option value="${c}"${sub && sub.plan === c ? ' selected' : ''}>${t(`plan.${c}`)}</option>`).join('')}</select>
      <input name="price" inputmode="decimal" style="width:100px" placeholder="${esc(tRaw('plans.price.ph'))}" aria-label="${esc(tRaw('plans.price'))}">
      <button class="btn small secondary">${t('common.save')}</button></form></li>`;
  const counts = PLANS.map((c) => `${t(`plan.${c}`)} : ${d.subs.filter((s) => s.plan === c).length}`).join(' · ');
  return {
    html: `<div class="notice">${t('plans.note')}</div>
      ${open == null ? '' : `<div class="card spread"><span><b>${t('plans.open.title')}</b><br><span class="hint">${t('plans.open.hint')}</span></span><button type="button" class="btn small ${open ? 'ghost' : ''}" id="plans-open">${t(open ? 'plans.open.off' : 'plans.open.on')}</button></div>`}
      ${open || invs.length ? `${invs.some((i) => i.status === 'submitted') ? bankImportHtml(chk) : ''}${adminInvoicesHtml(invs, (id) => (partnerList.find((p) => p.id === id) || {}).name || '?', (id) => bankBadge(chk && chk.invoices[id]))}` : ''}
      <div class="grid2">${d.plans.map(card).join('')}</div>
      ${groups.length ? `<div class="card"><h2>${t('plans.groups')}${tip('plans.groups.hint')}</h2><ul class="list">${groups.map((g) => row('group', g, subOf('groupId', g.id))).join('')}</ul></div>` : ''}
      <div class="card"><h2>${t('plans.partners')}</h2><p class="hint">${counts}</p><p class="hint">${t('plans.price.hint')}</p>
        ${partnerList.length ? `<ul class="list">${[...partnerList].sort((a, b) => a.name.localeCompare(b.name)).map((p) => row('partner', p, subOf('partnerId', p.id), p.groupId && p.ownership === 'own' && subOf('groupId', p.groupId))).join('')}</ul>` : ''}</div>`,
    mount(root, ctx) {
      mountAdminInvoices(root, ctx, confirmWithBank); mountBankImport(root, ctx);
      const po = root.querySelector('#plans-open');
      if (po) po.onclick = async () => {
        if (!open && !confirm(tRaw('plans.open.confirm'))) return;
        po.disabled = true;
        const r = await store.setPlansOpen(!open).catch(() => null);
        if (r) ctx.refresh(tRaw('common.saved')); else { po.disabled = false; notify(tRaw('err.generic')); }
      };
      root.querySelectorAll('[data-plan]').forEach((f) => { f.onsubmit = async (e) => { e.preventDefault();
        const price = parseCents(f.price.value.trim() || '0'), extra = f.extra.value.trim() ? parseCents(f.extra.value) : null, incl = Number(f.incl.value);
        if (price == null || (f.extra.value.trim() && extra == null) || !(incl >= 1)) { notify(tRaw('plans.err')); return; }
        const r = await store.adminPlanSave(f.dataset.plan, price, incl, extra, [...f.querySelectorAll('[name="f"]:checked')].map((x) => x.value)).catch(() => null);
        if (r && r.ok) ctx.refresh(tRaw('common.saved')); else notify(tRaw(r && r.reason === 'value' ? 'plans.err' : 'err.generic')); }; });
      root.querySelectorAll('[data-assign]').forEach((f) => { f.onsubmit = async (e) => { e.preventDefault();
        const price = f.price.value.trim() ? parseCents(f.price.value) : null;
        if (f.price.value.trim() && price == null) { notify(tRaw('plans.err')); return; }
        const r = await store.adminPlanAssign(f.dataset.assign, f.dataset.id, f.plan.value || null, price).catch(() => null);
        if (r && r.ok) ctx.refresh(tRaw('common.saved')); else notify(tRaw('err.generic')); }; });
    },
  };
}
