// v211 (script 133, demande de JC 08/12/2026) : date de changement de la commission.
// Chaque formulaire de commission (taux et modèle, règles, Tour Companies / agences) a un champ « À partir du » :
// aujourd'hui → tout de suite ; plus tard → programmé, visible par l'établissement et les guides, appliqué la nuit du jour choisi.
import { t, tRaw, getLang } from '../i18n.js';
import { esc, fmtDay, notify } from '../util.js';
import * as store from '../store.js';

export const changeDateField = (id, today) => `<div class="field rc-date"><label for="${id}">${t('chg.from')}</label>
    <input id="${id}" name="rcFrom" type="date" min="${today}" value="${today}">
    <p class="hint" style="margin:4px 0 0">${t('chg.from.hint')}</p></div>`;

// Enregistre tout de suite (applyNow) ou programme le changement pour la date choisie.
export async function saveOrSchedule({ form, key, today, kind, payload, applyNow, ctx }) {
  const on = form.rcFrom && form.rcFrom.value ? form.rcFrom.value : today;
  if (on <= today) return applyNow();
  const r = await store.ruleChangeSchedule(key, kind, payload, on).catch(() => null);
  if (r && r.ok) { ctx.refresh(tRaw('chg.saved', { date: fmtDay(on, getLang()) })); return true; }
  notify(tRaw(r && r.reason === 'invalid' ? 'chg.err.invalid' : r && r.reason === 'far' ? 'chg.err.far' : 'err.generic'));
  return false;
}

const pctTxt = (v) => `${String(Math.round(Number(v) * 10000) / 100).replace('.', ',')} %`;
// Texte court d'un changement programmé.
export function changeText(x, c) {
  const p = x.payload || {};
  if (x.kind === 'taxa') {
    if (p.model === 'per_person') return tRaw('chg.k.pp', { amount: c(Number(p.pp) || 0) }) + (Number(p.child) ? ` · ${tRaw('chg.k.child', { amount: c(Number(p.child)) })}` : '');
    return tRaw('chg.k.rate', { rate: pctTxt(p.rate) });
  }
  if (x.kind === 'roles') return tRaw('chg.k.roles', { tc: pctTxt(p.tc || 0), agency: pctTxt(p.agency || 0) });
  const parts = [];
  if (Number(p.tc)) parts.push(tRaw(p.unit === 'sales' ? 'chg.k.tier.sales' : 'chg.k.tier', { n: p.tc, value: p.tp ? c(Number(p.tp)) : pctTxt(p.tr) }));
  if (p.ex) parts.push(tRaw('chg.k.ex', { label: p.ex }));
  if (Number(p.min)) parts.push(tRaw('chg.k.min', { amount: c(Number(p.min)) }));
  if (Number(p.cap)) parts.push(tRaw('chg.k.cap', { amount: c(Number(p.cap)) }));
  return parts.length ? parts.join(' · ') : tRaw('chg.k.rules');
}

export function pendingChangesCard(list, c, kinds) {
  const l = (list || []).filter((x) => !kinds || kinds.includes(x.kind));
  if (!l.length) return '';
  const lang = getLang();
  return `<div class="card rc-card"><h2 style="margin:0 0 4px">${t('chg.title')}</h2><p class="hint">${t('chg.hint')}</p>
    <ul class="list">${l.map((x) => `<li class="spread"><span><b>${esc(fmtDay(x.on, lang))}</b><br><span class="hint">${esc(changeText(x, c))}</span></span>
      <button type="button" class="btn ghost small" data-rc-cancel="${esc(x.id)}">${t('chg.cancel')}</button></li>`).join('')}</ul></div>`;
}

export function mountPendingChanges(root, ctx, key) {
  root.querySelectorAll('[data-rc-cancel]').forEach((b) => {
    b.onclick = async () => {
      if (!window.confirm(tRaw('chg.cancel.confirm'))) return;
      const ok = await store.ruleChangeCancel(key, b.dataset.rcCancel).catch(() => false);
      if (ok) ctx.refresh(tRaw('chg.cancelled')); else notify(tRaw('err.generic'));
    };
  });
}
