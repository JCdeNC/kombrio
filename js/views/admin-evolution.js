// Admin › Accueil › Évolution (v223, script 141, demande de JC du 10/12/2026).
// Mois par mois depuis janvier 2027 (ce qui a été enregistré avant compte dans janvier 2027) : réseau, clients, activité,
// argent (reçu, versé, INSS, part de Kombrio), charges et résultat, et quelques repères calculés.
// Page calme : 4 chiffres du mois en haut, puis un volet par thème (graphique + tableau). Comptes d'essai exclus,
// sauf case « Inclure les essais » (#/evolucao/essais).
import { t, tRaw, getLang } from '../i18n.js';
import { esc, cents } from '../util.js';
import { tip } from './shared.js';
import * as store from '../store.js';
import { saveText } from '../fileview.js';

const monthLabel = (ym, lang) => new Intl.DateTimeFormat(lang === 'pt' ? 'pt-BR' : 'fr-FR', { month: 'short', year: 'numeric', timeZone: 'UTC' }).format(new Date(`${ym}-15T12:00:00Z`));
const div = (a, b) => (b > 0 ? a / b : null);

// Valeurs calculées à partir des chiffres du mois.
function enrich(x) {
  return Object.assign({}, x, {
    result_cents: (x.kombrio_cents || 0) + (x.plans_cents || 0) - (x.charges_cents || 0) - (x.das_cents || 0),
    rate: div(x.declared_cents || 0, x.sales_cents || 0),
    basket_cents: div(x.sales_cents || 0, x.visits || 0),
    kshare: div(x.kombrio_cents || 0, x.received_cents || 0),
    sales_per_guide_cents: div(x.sales_cents || 0, x.guides_active || 0),
    clients_per_guide: div(x.clients_new || 0, x.guides_active || 0),
    pay_delay_days: x.pay_delay_days == null ? null : Number(x.pay_delay_days),
  });
}

// Thèmes : [clé, format]. n = nombre, c = centimes, p = pourcentage, d = jours, r = nombre à virgule.
const GROUPS = [
  { k: 'net', open: true, rows: [['partners_total', 'n'], ['partners_new', 'n'], ['partners_active', 'n'], ['guides_total', 'n'], ['guides_new', 'n'], ['guides_active', 'n']] },
  { k: 'cli', rows: [['clients_new', 'n'], ['people_new', 'n'], ['clients_total', 'n'], ['visits', 'n']] },
  { k: 'money', rows: [['received_cents', 'c'], ['guide_share_cents', 'c'], ['paid_gross_cents', 'c'], ['inss_cents', 'c'], ['paid_net_cents', 'c'], ['kombrio_cents', 'c']] },
  { k: 'result', rows: [['kombrio_cents', 'c'], ['plans_cents', 'c'], ['charges_cents', 'c'], ['das_cents', 'c'], ['result_cents', 'c']] },
  { k: 'act', rows: [['sales_cents', 'c'], ['declared_cents', 'c'], ['rate', 'p'], ['basket_cents', 'c'], ['kshare', 'p'], ['pay_delay_days', 'd'], ['sales_per_guide_cents', 'c'], ['clients_per_guide', 'r']] },
];

export async function evolutionAdmin(data = {}) {
  const lang = getLang();
  const tests = (data.rest || [])[0] === 'essais';
  const ev = await store.adminEvolution(tests);
  if (!ev) return { html: `<div class="card"><div class="notice warn">${t('evo.noscript')}</div></div>` };
  const months = (ev.months || []).map(enrich);
  const c = (n) => cents(Math.round(n || 0), 'BRL', lang);
  const num = (n, d = 0) => (n == null ? '—' : Number(n).toLocaleString(lang === 'pt' ? 'pt-BR' : 'fr-FR', { minimumFractionDigits: d, maximumFractionDigits: d }));
  const fmt = (v, f) => {
    if (v == null) return '—';
    if (f === 'c') return c(v);
    if (f === 'p') return `${num(v * 100, 1)} %`;
    if (f === 'd') return t('evo.days', { n: num(v, 1) });
    if (f === 'r') return num(v, 1);
    return num(v);
  };
  const label = (k) => tRaw(`evo.m.${k}`);
  const last = months[months.length - 1] || {};
  const prev = months[months.length - 2] || null;
  const arrow = (k) => {
    if (!prev || last[k] == null || prev[k] == null || last[k] === prev[k]) return '';
    return last[k] > prev[k] ? '<span style="color:#1E7F4F">↑</span>' : '<span style="color:#B3261E">↓</span>';
  };

  const tiles = [['partners_total', 'n'], ['guides_total', 'n'], ['clients_new', 'n'], ['kombrio_cents', 'c']];
  const head = `<div class="card"><div class="spread"><h2 style="margin:0">${t('evo.title')}${tip('evo.tip')}</h2>
      <button type="button" class="btn secondary small" id="evo-csv">${t('evo.csv')}</button></div>
      <p class="hint">${t('evo.hint')}</p>
      <label class="row" style="gap:8px;align-items:center;margin-top:6px"><input type="checkbox" id="evo-tests"${tests ? ' checked' : ''} style="width:auto"> <span>${t('evo.tests')}</span></label></div>
    <p class="hint" style="margin:0 4px 6px"><b>${esc(monthLabel(last.month || '2027-01', lang))}</b>${prev ? ` · ${t('evo.vs', { m: esc(monthLabel(prev.month, lang)) })}` : ''}</p>
    <div class="stats" style="grid-template-columns:repeat(2,1fr)">${tiles.map(([k, f]) => `<div class="stat"><b>${fmt(last[k], f)} ${arrow(k)}</b><span>${label(k)}</span></div>`).join('')}</div>
    <div class="card"><h2>${t('evo.now')}</h2><ul class="list">
      <li class="spread"><span>${t('evo.now.receive')}</span><b>${c(ev.now && ev.now.to_receive_cents)}</b></li>
      <li class="spread"><span>${t('evo.now.pay')}</span><b>${c(ev.now && ev.now.to_pay_cents)}</b></li></ul></div>`;

  const desc = [...months].reverse();
  const volet = (g) => `<details class="card evo-g"${g.open ? ' open' : ''}><summary><b>${t(`evo.g.${g.k}`)}</b> <span class="hint">· ${t(`evo.g.${g.k}.sub`)}</span></summary>
      <div class="row" style="gap:8px;align-items:center;margin:10px 0 4px"><select data-chart="${g.k}" style="width:auto">${g.rows.map(([k]) => `<option value="${k}">${esc(label(k))}</option>`).join('')}</select></div>
      <div class="evo-chart" id="evo-ch-${g.k}"></div>
      <div class="table-wrap"><table><tr><th>${t('evo.col.month')}</th>${g.rows.map(([k]) => `<th>${esc(label(k))}</th>`).join('')}</tr>
        ${desc.map((x) => `<tr><td>${esc(monthLabel(x.month, lang))}</td>${g.rows.map(([k, f]) => `<td>${k === 'result_cents' ? `<b>${fmt(x[k], f)}</b>` : fmt(x[k], f)}</td>`).join('')}</tr>`).join('')}</table></div>
      ${tRaw(`evo.g.${g.k}.hint`) !== `evo.g.${g.k}.hint` ? `<p class="hint">${t(`evo.g.${g.k}.hint`)}</p>` : ''}</details>`;

  // Graphique en barres (12 derniers mois), sans bibliothèque.
  const chart = (k) => {
    const f = (GROUPS.flatMap((g) => g.rows).find(([x]) => x === k) || [k, 'n'])[1];
    const list = months.slice(-12);
    const vals = list.map((x) => (x[k] == null ? 0 : Number(x[k])));
    const max = Math.max(...vals.map(Math.abs), 1);
    const neg = vals.some((v) => v < 0);
    const W = Math.max(list.length * 56, 280); const H = 150; const top = 18; const base = neg ? 84 : 124; const room = neg ? 60 : 100;
    const bw = Math.min(36, W / list.length - 14);
    const bars = list.map((x, i) => {
      const v = vals[i]; const h = Math.round((Math.abs(v) / max) * room); const cx = (i + 0.5) * (W / list.length);
      const y = v >= 0 ? base - h : base;
      return `<rect x="${(cx - bw / 2).toFixed(1)}" y="${y}" width="${bw.toFixed(1)}" height="${Math.max(h, v ? 2 : 0)}" rx="4" fill="${v < 0 ? '#B3261E' : 'var(--brand)'}"></rect>
        <text x="${cx.toFixed(1)}" y="${v >= 0 ? y - 4 : y + h + 12}" text-anchor="middle" font-size="10" fill="var(--ink)">${esc(fmt(x[k], f))}</text>
        <text x="${cx.toFixed(1)}" y="${H - 4}" text-anchor="middle" font-size="10" fill="var(--muted)">${esc(monthLabel(x.month, lang))}</text>`;
    }).join('');
    return `<svg viewBox="0 0 ${W} ${H + top - 18}" width="100%" style="max-width:${W}px;display:block" role="img" aria-label="${esc(label(k))}">
      <line x1="0" x2="${W}" y1="${base}" y2="${base}" stroke="var(--line)"></line>${bars}</svg>`;
  };

  return {
    html: head + GROUPS.map(volet).join(''),
    mount(root) {
      root.querySelectorAll('[data-chart]').forEach((sel) => {
        const draw = () => { root.querySelector(`#evo-ch-${sel.dataset.chart}`).innerHTML = chart(sel.value); };
        sel.onchange = draw; draw();
      });
      root.querySelector('#evo-tests').onchange = (e) => { location.hash = e.target.checked ? '#/evolucao/essais' : '#/evolucao'; };
      root.querySelector('#evo-csv').onclick = () => {
        const cell = (x) => `"${String(x == null ? '' : x).replace(/"/g, '""')}"`;
        const keys = []; GROUPS.forEach((g) => g.rows.forEach(([k, f]) => { if (!keys.some(([x]) => x === k)) keys.push([k, f]); }));
        const raw = (v, f) => (v == null ? '' : f === 'c' ? (v / 100).toFixed(2).replace('.', ',') : f === 'p' ? (v * 100).toFixed(1).replace('.', ',') : String(Math.round(v * 10) / 10).replace('.', ','));
        const lines = [[tRaw('evo.col.month'), ...keys.map(([k, f]) => `${label(k)}${f === 'c' ? ' (R$)' : f === 'p' ? ' (%)' : ''}`)].map(cell)]
          .concat(months.map((x) => [x.month, ...keys.map(([k, f]) => raw(x[k], f))].map(cell)));
        saveText('﻿' + lines.map((r) => r.join(';')).join('\r\n'), `kombrio-evolution${tests ? '-essais' : ''}.csv`);
      };
    },
  };
}
