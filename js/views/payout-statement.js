// v219 : relevé d'un virement Pix, ligne par ligne (demande de JC, 09/12) — commun à l'app du guide et à l'Admin.
// Une ligne par passage : date, établissement, client, commission versée au guide, INSS retenu (guide CPF), net.
// Total en bas. L'INSS de chaque ligne est la part de l'INSS réellement retenu pour cet établissement
// (ligne RPA du virement), répartie au prorata des commissions : la somme tombe juste au centime près.
import { t } from '../i18n.js';
import { esc, fmtDay } from '../util.js';
import * as store from '../store.js';

// Répartit total entre des poids entiers (plus grands restes) : la somme des parts = total exactement.
function share(total, weights) {
  const sum = weights.reduce((a, w) => a + w, 0);
  if (!sum || !total) return weights.map(() => 0);
  const raw = weights.map((w) => (total * w) / sum);
  const out = raw.map(Math.floor);
  let rest = total - out.reduce((a, x) => a + x, 0);
  raw.map((x, i) => [x - Math.floor(x), i]).sort((a, b) => b[0] - a[0]).forEach(([, i]) => { if (rest > 0) { out[i] += 1; rest -= 1; } });
  return out;
}

// INSS de chaque passage du relevé s (réponse de payout_statement), dans l'ordre de s.visits.
export function visitInss(s) {
  const visits = s.visits || []; const lines = s.lines || [];
  const res = visits.map(() => 0);
  const groups = {};
  visits.forEach((v, i) => { if (v.tax_kind === 'cpf' && (v.guide_cents || 0) > 0) (groups[v.partner] = groups[v.partner] || []).push(i); });
  Object.entries(groups).forEach(([partner, idx]) => {
    const line = lines.find((l) => l.partner === partner && l.tax_kind === 'cpf');
    if (!line || !line.inss_cents) return;
    const w = idx.map((i) => visits[i].guide_cents || 0);
    const gross = w.reduce((a, x) => a + x, 0);
    // Les passages font tout le brut de cet établissement : on répartit l'INSS retenu. Sinon (correction dans le virement) : au taux.
    const parts = gross === line.gross_cents ? share(line.inss_cents, w) : w.map((x) => Math.round(x * Number(line.inss_rate || 0)));
    idx.forEach((i, k) => { res[i] = parts[k]; });
  });
  return res;
}

// Tableau des passages + total. c = format monétaire, lang = langue.
export function payoutVisitsTable(s, c, lang) {
  const visits = s.visits || [];
  if (!visits.length) return '<p class="hint">—</p>';
  const inss = visitInss(s);
  const withInss = inss.some((x) => x > 0) || visits.some((v) => v.tax_kind === 'cpf');
  const day = (iso) => (iso ? fmtDay(String(iso).slice(0, 10), lang) : '—');
  let tg = 0; let ti = 0;
  const rows = visits.map((v, i) => {
    const g = v.guide_cents || 0; tg += g; ti += inss[i];
    return `<tr><td style="white-space:nowrap">${day(v.day)}<div class="hint">${esc(store.visitRef(v))}</div></td><td>${esc(v.partner)}</td><td>${esc(v.client || '')}</td>
      <td style="text-align:right">${c(g)}</td>${withInss ? `<td style="text-align:right">${inss[i] ? `− ${c(inss[i])}` : '—'}</td>` : ''}<td style="text-align:right"><b>${c(g - inss[i])}</b></td></tr>`;
  }).join('');
  const P = s.payout || {};
  const other = (P.net_cents ?? null) !== null && (P.net_cents !== tg - ti);
  return `<div class="table-wrap"><table class="po-lines">
      <tr><th>${t('report.col.date')}</th><th>${t('guide.col.partner')}</th><th>${t('report.col.client')}</th><th style="text-align:right">${t('po.col.comm')}</th>${withInss ? `<th style="text-align:right">${t('po.col.inss')}</th>` : ''}<th style="text-align:right">${t('po.col.net')}</th></tr>
      ${rows}
      <tr class="po-total"><td colspan="3"><b>${t('po.col.total', { n: visits.length })}</b></td><td style="text-align:right"><b>${c(tg)}</b></td>${withInss ? `<td style="text-align:right"><b>${ti ? `− ${c(ti)}` : '—'}</b></td>` : ''}<td style="text-align:right"><b>${c(tg - ti)}</b></td></tr>
    </table></div>
    ${other ? `<p class="hint">${t('po.total.other', { net: c(P.net_cents) })}</p>` : ''}`;
}
