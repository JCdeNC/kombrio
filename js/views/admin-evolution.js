// Admin › Accueil › Évolution (v223-v224, script 141, demandes de JC du 10/12/2026).
// Mois par mois depuis janvier 2027 (ce qui a été enregistré avant compte dans janvier 2027).
// v224 : tableaux à plusieurs paramètres (un thème = plusieurs chiffres côte à côte + leurs ratios), % de progression
// sous chaque valeur (au choix : par rapport au mois précédent ou au même mois l'an dernier), graphique à plusieurs
// courbes par thème, et un volet « Année sur année » (l'année en cours comparée aux mêmes mois de l'année d'avant).
// Comptes d'essai exclus, sauf case « Inclure les comptes d'essai » (#/evolucao/essais).
import { t, tRaw, getLang } from '../i18n.js';
import { esc, cents } from '../util.js';
import { tip } from './shared.js';
import * as store from '../store.js';
import { saveText } from '../fileview.js';

const monthLabel = (ym, lang) => new Intl.DateTimeFormat(lang === 'pt' ? 'pt-BR' : 'fr-FR', { month: 'short', year: 'numeric', timeZone: 'UTC' }).format(new Date(`${ym}-15T12:00:00Z`));
const div = (a, b) => (b > 0 ? a / b : null);
const S = (x, k) => Number(x[k] || 0);

// Chaque chiffre : format (n nombre, c centimes, p pourcentage, d jours, r nombre à virgule),
// genre pour l'année (flow = on additionne, stock = valeur de fin de période, avg = moyenne des mois, ratio = recalculé),
// bad = une hausse est une mauvaise nouvelle (flèche rouge), fn = calcul à partir des autres chiffres.
const M = {
  partners_total: { f: 'n', g: 'stock' }, partners_new: { f: 'n', g: 'flow' }, partners_active: { f: 'n', g: 'avg' },
  guides_total: { f: 'n', g: 'stock' }, guides_new: { f: 'n', g: 'flow' }, guides_active: { f: 'n', g: 'avg' },
  clients_new: { f: 'n', g: 'flow' }, people_new: { f: 'n', g: 'flow' }, clients_total: { f: 'n', g: 'stock' }, visits: { f: 'n', g: 'flow' },
  received_cents: { f: 'c', g: 'flow' }, guide_share_cents: { f: 'c', g: 'flow' }, paid_gross_cents: { f: 'c', g: 'flow' },
  inss_cents: { f: 'c', g: 'flow' }, paid_net_cents: { f: 'c', g: 'flow' }, kombrio_cents: { f: 'c', g: 'flow' },
  plans_cents: { f: 'c', g: 'flow' }, charges_cents: { f: 'c', g: 'flow', bad: true }, das_cents: { f: 'c', g: 'flow', bad: true },
  sales_cents: { f: 'c', g: 'flow' }, declared_cents: { f: 'c', g: 'flow' }, pay_delay_days: { f: 'd', g: 'avg', bad: true },
  // Ratios (recalculés aussi pour l'année).
  result_cents: { f: 'c', g: 'ratio', fn: (x) => S(x, 'kombrio_cents') + S(x, 'plans_cents') - S(x, 'charges_cents') - S(x, 'das_cents') },
  guides_per_partner: { f: 'r', g: 'ratio', fn: (x) => div(S(x, 'guides_total'), S(x, 'partners_total')) },
  partners_active_pct: { f: 'p', g: 'ratio', fn: (x) => div(S(x, 'partners_active'), S(x, 'partners_total')) },
  guides_active_pct: { f: 'p', g: 'ratio', fn: (x) => div(S(x, 'guides_active'), S(x, 'guides_total')) },
  clients_per_guide: { f: 'r', g: 'ratio', fn: (x) => div(S(x, 'clients_new'), S(x, 'guides_active')) },
  people_per_client: { f: 'r', g: 'ratio', fn: (x) => div(S(x, 'people_new'), S(x, 'clients_new')) },
  visits_per_client: { f: 'r', g: 'ratio', fn: (x) => div(S(x, 'visits'), S(x, 'clients_new')) },
  commission_per_client_cents: { f: 'c', g: 'ratio', fn: (x) => div(S(x, 'received_cents'), S(x, 'clients_new')) },
  kshare: { f: 'p', g: 'ratio', fn: (x) => div(S(x, 'kombrio_cents'), S(x, 'received_cents')) },
  inss_pct: { f: 'p', g: 'ratio', fn: (x) => div(S(x, 'inss_cents'), S(x, 'paid_gross_cents')) },
  charges_cover: { f: 'p', g: 'ratio', fn: (x) => div(S(x, 'kombrio_cents') + S(x, 'plans_cents'), S(x, 'charges_cents') + S(x, 'das_cents')) },
  margin: { f: 'p', g: 'ratio', fn: (x) => { const r = S(x, 'kombrio_cents') + S(x, 'plans_cents'); return r > 0 ? (r - S(x, 'charges_cents') - S(x, 'das_cents')) / r : null; } },
  rate: { f: 'p', g: 'ratio', fn: (x) => div(S(x, 'declared_cents'), S(x, 'sales_cents')) },
  basket_cents: { f: 'c', g: 'ratio', fn: (x) => div(S(x, 'sales_cents'), S(x, 'visits')) },
  sales_per_guide_cents: { f: 'c', g: 'ratio', fn: (x) => div(S(x, 'sales_cents'), S(x, 'guides_active')) },
};
const value = (x, k) => (!x ? null : M[k] && M[k].fn ? M[k].fn(x) : x[k] == null ? null : Number(x[k]));

// Thèmes (demande de JC) : rows = chiffres du tableau ; chart = courbes du graphique (même unité).
const GROUPS = [
  { k: 'net', open: true, rows: ['partners_total', 'partners_new', 'partners_active', 'guides_total', 'guides_new', 'guides_active', 'guides_per_partner', 'partners_active_pct', 'guides_active_pct'],
    chart: ['partners_total', 'guides_total', 'partners_active', 'guides_active'] },
  { k: 'cli', rows: ['guides_active', 'clients_new', 'people_new', 'clients_total', 'visits', 'clients_per_guide', 'people_per_client', 'visits_per_client', 'commission_per_client_cents'],
    chart: ['guides_active', 'clients_new', 'visits'] },
  { k: 'money', rows: ['received_cents', 'guide_share_cents', 'paid_gross_cents', 'inss_cents', 'paid_net_cents', 'kombrio_cents', 'kshare', 'inss_pct'],
    chart: ['received_cents', 'paid_gross_cents', 'inss_cents', 'kombrio_cents'] },
  { k: 'result', rows: ['kombrio_cents', 'plans_cents', 'charges_cents', 'das_cents', 'result_cents', 'charges_cover', 'margin'],
    chart: ['kombrio_cents', 'charges_cents', 'result_cents'] },
  { k: 'act', rows: ['sales_cents', 'declared_cents', 'rate', 'basket_cents', 'sales_per_guide_cents', 'pay_delay_days'],
    chart: ['sales_cents', 'declared_cents'] },
];
const YEAR_ROWS = ['partners_total', 'guides_total', 'clients_new', 'visits', 'sales_cents', 'received_cents', 'paid_gross_cents', 'inss_cents', 'kombrio_cents', 'charges_cents', 'result_cents', 'kshare', 'rate'];
const COLORS = ['var(--brand)', '#2761BA', '#C77700', '#B3261E'];

// Additionne des mois (année ou cumul) selon le genre de chaque chiffre.
function aggregate(list) {
  if (!list.length) return null;
  const o = {};
  Object.keys(M).forEach((k) => {
    const g = M[k].g;
    if (g === 'flow') o[k] = list.reduce((a, x) => a + S(x, k), 0);
    else if (g === 'stock') o[k] = Number(list[list.length - 1][k] || 0);
    else if (g === 'avg') { const v = list.map((x) => x[k]).filter((v) => v != null); o[k] = v.length ? v.reduce((a, b) => a + Number(b), 0) / v.length : null; }
  });
  return o;
}

export async function evolutionAdmin(data = {}) {
  const lang = getLang();
  const tests = (data.rest || [])[0] === 'essais';
  const ev = await store.adminEvolution(tests);
  if (!ev) return { html: `<div class="card"><div class="notice warn">${t('evo.noscript')}</div></div>` };
  const months = ev.months || [];
  const byMonth = {}; months.forEach((x) => { byMonth[x.month] = x; });
  const prevYm = (ym, n) => { const [y, m] = ym.split('-').map(Number); const d = new Date(Date.UTC(y, m - 1 - n, 15)); return d.toISOString().slice(0, 7); };
  const loc = lang === 'pt' ? 'pt-BR' : 'fr-FR';
  const num = (n, d = 0) => (n == null ? '—' : Number(n).toLocaleString(loc, { minimumFractionDigits: d, maximumFractionDigits: d }));
  const fmt = (v, f) => {
    if (v == null || !Number.isFinite(Number(v))) return '—';
    if (f === 'c') return cents(Math.round(v), 'BRL', lang);
    if (f === 'p') return `${num(v * 100, 1)} %`;
    if (f === 'd') return t('evo.days', { n: num(v, 1) });
    if (f === 'r') return num(v, 1);
    return num(v);
  };
  const label = (k) => tRaw(`evo.m.${k}`);
  // Progression : en % ; pour un pourcentage, en points.
  const change = (k, cur, prev) => {
    if (cur == null || prev == null) return '';
    const m = M[k] || {};
    let txt; let d;
    if (m.f === 'p') { d = cur - prev; if (Math.abs(d) < 0.0005) return '<span class="evo-d">=</span>'; txt = `${d > 0 ? '+' : '−'}${num(Math.abs(d) * 100, 1)} pt`; }
    else if (prev === 0) { if (!cur) return '<span class="evo-d">=</span>'; d = cur; txt = t('evo.new'); }
    else { d = (cur - prev) / Math.abs(prev); if (Math.abs(d) < 0.0005) return '<span class="evo-d">=</span>'; txt = `${d > 0 ? '+' : '−'}${num(Math.abs(d) * 100, Math.abs(d) < 0.1 ? 1 : 0)} %`; }
    const good = m.bad ? d < 0 : d > 0;
    return `<span class="evo-d ${good ? 'up' : 'down'}">${d > 0 ? '↑' : '↓'} ${txt}</span>`;
  };

  const last = months[months.length - 1] || { month: '2027-01' };
  const desc = [...months].reverse().slice(0, 12);
  let mode = 'prev';   // 'prev' = mois précédent ; 'yoy' = même mois l'an dernier
  const ref = (ym) => byMonth[prevYm(ym, mode === 'yoy' ? 12 : 1)] || null;
  const yoyReady = months.some((x) => byMonth[prevYm(x.month, 12)]);

  const tiles = ['partners_total', 'guides_total', 'clients_new', 'kombrio_cents'];
  const tilesHtml = () => tiles.map((k) => `<div class="stat"><b>${fmt(value(last, k), M[k].f)}</b><span>${esc(label(k))}</span>
      <div>${change(k, value(last, k), value(ref(last.month), k)) || `<span class="evo-d">${t(mode === 'yoy' ? 'evo.yoy.wait.short' : 'evo.first')}</span>`}</div></div>`).join('');

  const table = (rows) => `<div class="table-wrap"><table class="evo-t"><tr><th>${t('evo.col.metric')}</th>${desc.map((x) => `<th>${esc(monthLabel(x.month, lang))}</th>`).join('')}</tr>
      ${rows.map((k) => `<tr class="${M[k].fn ? 'evo-ratio' : ''}"><td>${esc(label(k))}</td>${desc.map((x) => { const v = value(x, k); const r = ref(x.month);
        return `<td>${k === 'result_cents' ? `<b>${fmt(v, M[k].f)}</b>` : fmt(v, M[k].f)}${r ? `<br>${change(k, v, value(r, k))}` : ''}</td>`; }).join('')}</tr>`).join('')}</table></div>`;

  // Graphique à plusieurs courbes (12 derniers mois), sans bibliothèque.
  const chart = (keys) => {
    const list = months.slice(-12);
    const f = M[keys[0]].f;
    const series = keys.map((k) => list.map((x) => value(x, k)));
    const all = series.flat().filter((v) => v != null);
    const max = Math.max(...all, 0); const min = Math.min(...all, 0); const span = (max - min) || 1;
    const W = Math.max(list.length * 70, 300); const H = 150; const top = 14; const bottom = 128;
    const X = (i) => (list.length === 1 ? W / 2 : 24 + i * ((W - 48) / (list.length - 1)));
    const Y = (v) => bottom - ((v - min) / span) * (bottom - top);
    const zero = min < 0 ? `<line x1="0" x2="${W}" y1="${Y(0).toFixed(1)}" y2="${Y(0).toFixed(1)}" stroke="var(--line)" stroke-dasharray="3 3"></line>` : '';
    const lines = series.map((s, j) => {
      const pts = s.map((v, i) => (v == null ? null : [X(i), Y(v)])).filter(Boolean);
      const lastI = s.length - 1;
      return `${pts.length > 1 ? `<polyline fill="none" stroke="${COLORS[j]}" stroke-width="2.5" points="${pts.map((p) => p.map((n) => n.toFixed(1)).join(',')).join(' ')}"></polyline>` : ''}
        ${pts.map((p) => `<circle cx="${p[0].toFixed(1)}" cy="${p[1].toFixed(1)}" r="3.5" fill="${COLORS[j]}"></circle>`).join('')}
        ${s[lastI] != null ? `<text x="${Math.min(X(lastI) + 6, W - 2).toFixed(1)}" y="${(Y(s[lastI]) - 6).toFixed(1)}" text-anchor="${list.length === 1 ? 'start' : 'end'}" font-size="10" fill="${COLORS[j]}">${esc(fmt(s[lastI], f))}</text>` : ''}`;
    }).join('');
    const xl = list.map((x, i) => `<text x="${X(i).toFixed(1)}" y="${H - 4}" text-anchor="middle" font-size="10" fill="var(--muted)">${esc(monthLabel(x.month, lang))}</text>`).join('');
    const legend = keys.map((k, j) => `<span class="evo-leg"><i style="background:${COLORS[j]}"></i>${esc(label(k))}</span>`).join('');
    return `<svg viewBox="0 0 ${W} ${H}" width="100%" style="max-width:${W}px;display:block" role="img" aria-label="${esc(keys.map(label).join(', '))}">
      <line x1="0" x2="${W}" y1="${bottom}" y2="${bottom}" stroke="var(--line)"></line>${zero}${lines}${xl}</svg><div class="evo-legend">${legend}</div>`;
  };

  // Année sur année : l'année en cours (mois déjà écoulés) comparée aux mêmes mois de l'année d'avant.
  const yearsHtml = () => {
    const years = [...new Set(months.map((x) => x.month.slice(0, 4)))].sort().reverse();
    const cols = years.map((y) => {
      const list = months.filter((x) => x.month.startsWith(y));
      const n = list.length; const lastM = list[list.length - 1].month.slice(5);
      const prevList = months.filter((x) => x.month.startsWith(String(+y - 1)) && x.month.slice(5) <= lastM);
      return { y, agg: aggregate(list), prev: prevList.length ? aggregate(prevList) : null, partial: n < 12, upTo: list[list.length - 1].month };
    });
    return `<div class="table-wrap"><table class="evo-t"><tr><th>${t('evo.col.metric')}</th>${cols.map((c) => `<th>${c.partial ? t('evo.ytd', { y: c.y, m: esc(monthLabel(c.upTo, lang)) }) : c.y}</th>`).join('')}</tr>
      ${YEAR_ROWS.map((k) => `<tr class="${M[k].fn ? 'evo-ratio' : ''}"><td>${esc(label(k))}</td>${cols.map((c) => { const v = value(c.agg, k);
        return `<td>${fmt(v, M[k].f)}${c.prev ? `<br>${change(k, v, value(c.prev, k))}` : ''}</td>`; }).join('')}</tr>`).join('')}</table></div>
      ${yoyReady ? '' : `<p class="hint">${t('evo.yoy.wait')}</p>`}`;
  };

  const volet = (g) => `<details class="card evo-g"${g.open ? ' open' : ''}><summary><b>${t(`evo.g.${g.k}`)}</b> <span class="hint">· ${t(`evo.g.${g.k}.sub`)}</span></summary>
      <div class="evo-chart" style="margin:10px 0">${chart(g.chart)}</div>
      <div data-tab="${g.k}">${table(g.rows)}</div>
      <p class="hint">${t(`evo.g.${g.k}.hint`)}</p></details>`;

  const html = `<div class="card"><div class="spread"><h2 style="margin:0">${t('evo.title')}${tip('evo.tip')}</h2>
      <button type="button" class="btn secondary small" id="evo-csv">${t('evo.csv')}</button></div>
      <p class="hint">${t('evo.hint')}</p>
      <div class="row" style="gap:12px;align-items:center;flex-wrap:wrap;margin-top:6px">
        <label class="row" style="gap:6px;align-items:center"><span>${t('evo.cmp.label')}</span>
          <select id="evo-cmp" style="width:auto"><option value="prev">${t('evo.cmp.prev')}</option><option value="yoy">${t('evo.cmp.yoy')}</option></select></label>
        <label class="row" style="gap:6px;align-items:center"><input type="checkbox" id="evo-tests"${tests ? ' checked' : ''} style="width:auto"> <span>${t('evo.tests')}</span></label></div></div>
    <p class="hint" style="margin:0 4px 6px"><b>${esc(monthLabel(last.month, lang))}</b></p>
    <div class="stats" id="evo-tiles" style="grid-template-columns:repeat(2,1fr)">${tilesHtml()}</div>
    <div class="card"><h2>${t('evo.now')}</h2><ul class="list">
      <li class="spread"><span>${t('evo.now.receive')}</span><b>${fmt(ev.now && ev.now.to_receive_cents, 'c')}</b></li>
      <li class="spread"><span>${t('evo.now.pay')}</span><b>${fmt(ev.now && ev.now.to_pay_cents, 'c')}</b></li></ul></div>
    ${GROUPS.map(volet).join('')}
    <details class="card evo-g"><summary><b>${t('evo.g.year')}</b> <span class="hint">· ${t('evo.g.year.sub')}</span></summary>
      <div style="margin-top:10px">${yearsHtml()}</div><p class="hint">${t('evo.g.year.hint')}</p></details>`;

  return {
    html,
    mount(root) {
      const cmp = root.querySelector('#evo-cmp');
      cmp.onchange = () => {
        mode = cmp.value;
        root.querySelector('#evo-tiles').innerHTML = tilesHtml();
        GROUPS.forEach((g) => { root.querySelector(`[data-tab="${g.k}"]`).innerHTML = table(g.rows); });
        const w = root.querySelector('#evo-yoy-wait');
        if (w) w.hidden = mode !== 'yoy' || yoyReady;
      };
      const card = root.querySelector('#evo-tiles');
      card.insertAdjacentHTML('afterend', `<p class="hint" id="evo-yoy-wait" hidden style="margin:0 4px 8px">${t('evo.yoy.wait')}</p>`);
      root.querySelector('#evo-tests').onchange = (e) => { location.hash = e.target.checked ? '#/evolucao/essais' : '#/evolucao'; };
      root.querySelector('#evo-csv').onclick = () => {
        const cell = (x) => `"${String(x == null ? '' : x).replace(/"/g, '""')}"`;
        const keys = Object.keys(M);
        const raw = (v, f) => (v == null || !Number.isFinite(Number(v)) ? '' : f === 'c' ? (v / 100).toFixed(2).replace('.', ',') : f === 'p' ? (v * 100).toFixed(1).replace('.', ',') : String(Math.round(v * 10) / 10).replace('.', ','));
        const pctTxt = (k, cur, prev) => { if (cur == null || prev == null || (M[k].f !== 'p' && !prev)) return ''; return M[k].f === 'p' ? ((cur - prev) * 100).toFixed(1).replace('.', ',') : (((cur - prev) / Math.abs(prev)) * 100).toFixed(1).replace('.', ','); };
        const head = [tRaw('evo.col.month')]; keys.forEach((k) => { const u = M[k].f === 'c' ? ' (R$)' : M[k].f === 'p' ? ' (%)' : ''; head.push(label(k) + u, `${label(k)} · ${tRaw('evo.csv.mom')}`); });
        const lines = [head.map(cell)].concat(months.map((x) => { const p = byMonth[prevYm(x.month, 1)]; const r = [x.month];
          keys.forEach((k) => { r.push(raw(value(x, k), M[k].f), p ? pctTxt(k, value(x, k), value(p, k)) : ''); }); return r.map(cell); }));
        saveText('﻿' + lines.map((r) => r.join(';')).join('\r\n'), `kombrio-evolution${tests ? '-essais' : ''}.csv`);
      };
    },
  };
}
