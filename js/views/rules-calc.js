// Règles de commission : la phrase qui les résume, le calcul d'essai et l'enregistrement (simulateur).
// L'assistant de la v124 a été retiré : le questionnaire (questionnaire.js) est le seul chemin guidé.
import { tRaw, getLang } from '../i18n.js';
import { cents, weekdayList } from '../util.js';
import * as store from '../store.js';

const pctTxt = (r) => `${String(Math.round(r * 10000) / 100).replace('.', ',')} %`;

// La règle en une phrase (simulateur et page Commission).
export function rulesSentence(s, c, lang = getLang()) {
  const pp = s.model === 'per_person';
  const val = (r, p) => (pp ? tRaw('rate.per_person', { amount: c(p) }) : pctTxt(r));
  const parts = [pp ? tRaw('rw.s.pp', { amount: c(s.pp) }) : tRaw('rw.s.pct', { rate: pctTxt(s.rate) })];
  if (!pp && s.exLabel) parts[0] += tRaw('rw.s.ex', { label: s.exLabel });
  if (s.min && s.cap) parts.push(tRaw('rw.s.minmax', { min: c(s.min), max: c(s.cap) }));
  else if (s.min) parts.push(tRaw('rw.s.min', { min: c(s.min) }));
  else if (s.cap) parts.push(tRaw('rw.s.max', { max: c(s.cap) }));
  if (s.tierClients) parts.push(tRaw(s.tierUnit === 'sales' ? 'rw.s.tier.sales' : 'rw.s.tier', { value: val(s.tierRate, s.tierPp), n: s.tierClients }) + (s.tierFrom ? tRaw('rw.s.tier.from', { date: s.tierFrom.split('-').reverse().join('/') }) : ''));   // v209
  if (s.boost.on) {
    const h = s.boost.from && s.boost.to ? tRaw('bo.range', { a: s.boost.from, b: s.boost.to }) : s.boost.from ? tRaw('bo.from', { t: s.boost.from }) : s.boost.to ? tRaw('bo.until', { t: s.boost.to }) : tRaw('bst.allday');
    parts.push(tRaw('rw.s.boost', { value: val(s.boost.rate, s.boost.pp), days: weekdayList(s.boost.weekdays, lang), hours: h }));
  }
  return `${parts.join(' ; ')}.`;
}

// Commission simulée : le plus avantageux de normal / palier / turbo, puis part exclue, minimum, maximum.
export function simulate(s, partner, { bill, people, ex, wd, hm, tierOn }) {
  const pp = s.model === 'per_person';
  const cands = [{ k: 'normal', r: s.rate, p: s.pp }];
  if (s.tierClients && tierOn) cands.push({ k: 'tier', r: s.tierRate, p: s.tierPp });
  const inTime = (b) => (!b.from || hm >= b.from) && (!b.to || hm < b.to);
  if (s.boost.on && s.boost.weekdays.includes(wd) && inTime(s.boost)) cands.push({ k: 'boost', r: s.boost.rate, p: s.boost.pp });
  (s.existing || []).filter((b) => !b.day && b.weekdays.includes(wd) && inTime(b)).forEach((b) => cands.push({ k: 'boost', r: b.rate, p: b.ppCents }));
  const best = cands.reduce((a, b) => ((pp ? (b.p || 0) > (a.p || 0) : (b.r || 0) > (a.r || 0)) ? b : a));
  const fakeP = { excludedLabel: pp ? '' : s.exLabel, commissionRate: s.rate, commissionModel: s.model, perPersonCents: s.pp };
  const visit = { perPersonCents: pp ? best.p : null, rate: pp ? null : best.r, capCents: s.cap, minCents: s.min, childCents: null,
    bonusEvery: partner.bonusEvery, bonusCents: partner.bonusCents, excludedCents: pp || !s.exLabel ? 0 : Math.min(ex || 0, bill) };
  const res = store.commissionFor(fakeP, visit, bill, people, 0, visit.excludedCents);
  const raw = store.commissionFor(fakeP, { ...visit, capCents: null, minCents: null }, bill, people, 0, visit.excludedCents);
  const why = res !== raw ? (res > raw ? 'min' : 'max') : best.k;
  return { cents: res, why };
}

// Enregistre une règle complète (simulateur) : modèle, règles, et le nouvel horaire turbo s'il y en a un.
export async function saveRules(key, partner, s) {
  if (s.model === 'per_person') { if (!(await store.setCommissionModel(key, 'per_person', s.pp))) throw new Error(); }
  else {
    if (!(await store.setCommissionRate(key, s.rate))) throw new Error();
    if (partner.commissionModel === 'per_person' && !(await store.setCommissionModel(key, 'percent'))) throw new Error();
  }
  const ok = await store.setCommissionRules(key, { excludedLabel: s.model === 'per_person' ? '' : s.exLabel, capCents: s.cap, minCents: s.min,
    tierClients: s.tierClients || null, tierRate: s.tierRate, tierPpCents: s.tierPp });
  if (!ok) throw new Error();
  if (s.boost.on) {
    const r = await store.addBoosts(key, { weekdays: s.boost.weekdays, from: s.boost.from, to: s.boost.to, rate: s.boost.rate, ppCents: s.boost.pp, note: s.boost.note });
    if (!r || !r.ok) throw new Error();
  }
}
