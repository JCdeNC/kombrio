// Admin › Réseau › Recommandations (v216, scripts 137 + 138, décisions de JC du 09/12/2026).
// Une page calme : les limites par catégorie, la durée d'un séjour, les établissements à classer, puis les chiffres (repliés).
// Les recommandations ne sont jamais triées selon la commission : la colonne « taux » sert seulement à le vérifier.
import { t, tRaw, getLang } from '../i18n.js';
import { esc, cents, todayIn, notify } from '../util.js';
import { tip } from './shared.js';
import * as store from '../store.js';

const TZ = 'America/Sao_Paulo';
const monthStart = (m) => `${m}-01`;
const monthEnd = (m) => { const [y, mo] = m.split('-').map(Number); return new Date(Date.UTC(y, mo, 0)).toISOString().slice(0, 10); };
const pct = (a, b) => (b ? `${Math.round((a / b) * 100)} %` : '—');

export async function recosAdmin(data = {}) {
  const ov = await store.adminRecOverview();
  if (!ov) return { html: `<div class="card"><div class="notice warn">${t('rca.noscript')}</div></div>` };
  const lang = getLang();
  const c = (n) => cents(n, 'BRL', lang);
  const m = /^\d{4}-\d{2}$/.test((data.rest || [])[0] || '') ? data.rest[0] : todayIn(TZ).slice(0, 7);   // #/recos/AAAA-MM
  const st = await store.adminRecoStats(monthStart(m), monthEnd(m));
  const cats = ov.categories;
  const typeOpts = (sel) => store.PARTNER_TYPES.map((k) => `<option value="${k}"${k === sel ? ' selected' : ''}>${t(`ptype.${k}`)} → ${t(`rcat.${store.recCategoryOf(cats, k)}`)}</option>`).join('');

  const limits = `<form class="card" id="rca-lim"><h2>${t('rca.lim.title')}${tip('rca.lim.tip')}</h2>
      <ul class="list">${cats.map((k) => `<li class="spread"><label for="lim-${k.key}">${t(`rcat.${k.key}`)}</label>
        <input id="lim-${k.key}" data-lim="${k.key}" data-old="${k.max}" type="number" min="1" max="20" value="${k.max}" style="width:5em;text-align:center"></li>`).join('')}</ul>
      <button class="btn">${t('common.save')}</button></form>`;

  const stay = `<form class="card" id="rca-stay"><h2>${t('rca.stay.title')}${tip('rca.stay.tip')}</h2>
      <div class="row" style="gap:8px;align-items:center"><input name="days" type="number" min="1" max="60" value="${ov.stay_max_days || 14}" style="width:5em;text-align:center">
      <span>${t('rca.stay.days')}</span><button class="btn secondary small">${t('common.save')}</button></div></form>`;

  const todo = ov.partners;
  const classify = `<div class="card"><h2>${t('rca.cls.title', { n: todo.length })}${tip('rca.cls.tip')}</h2>
      ${todo.length ? `<ul class="list">${todo.map((p) => `<li><div><b>${esc(p.name)}</b>${p.area ? ` <span class="hint">· ${esc(p.area)}</span>` : ''}</div>
        ${p.requested ? `<div class="hint">${t('rca.cls.req', { from: tRaw(`ptype.${p.type}`), to: tRaw(`ptype.${p.requested}`) })}</div>` : ''}
        <div class="row" style="gap:8px;flex-wrap:wrap;margin-top:6px"><select data-ty="${esc(p.id)}" style="width:auto">${typeOpts(p.requested || p.type)}</select>
          <button type="button" class="btn small" data-ok="${esc(p.id)}">${t('rca.cls.ok')}</button>
          ${p.requested ? `<button type="button" class="btn small ghost" data-no="${esc(p.id)}">${t('rca.cls.no')}</button>` : ''}</div></li>`).join('')}</ul>`
        : `<p class="hint">${t('rca.cls.none')}</p>`}</div>`;

  let figures = `<div class="card"><div class="notice warn">${t('rca.noscript2')}</div></div>`;
  if (st) {
    const T = st.totals;
    const catName = (k) => t(`rcat.${k}`);
    figures = `<div class="card"><div class="spread"><h2 style="margin:0">${t('rca.fig.title')}${tip('rca.fig.tip')}</h2>
        <input type="month" id="rca-m" value="${m}" style="width:auto"></div>
      <ul class="list" style="margin-top:8px">
        <li class="spread"><span>${t('rca.fig.stays')}</span><b>${T.stays}</b></li>
        <li class="spread"><span>${t('rca.fig.opened')}</span><b>${T.opened} · ${pct(T.opened, T.stays)}</b></li>
        <li class="spread"><span>${t('rca.fig.recs')}</span><b>${T.recs}</b></li>
        <li class="spread"><span>${t('rca.fig.conv')}</span><b>${T.visits_rec} / ${T.visits} · ${pct(T.visits_rec, T.recs)}</b></li>
        <li class="spread"><span>${t('rca.fig.avg')}</span><b>${T.recs ? c(Math.round(T.commission_rec / T.recs)) : '—'}</b></li>
        <li class="spread"><span>${t('rca.fig.changes')}</span><b>${T.changes}</b></li>
      </ul></div>
      <details class="card"><summary><b>${t('rca.fig.cats')}</b></summary><div class="table-wrap"><table>
        <tr><th>${t('rca.col.cat')}</th><th>${t('rca.col.max')}</th><th>${t('rca.col.recs')}</th><th>${t('rca.col.partners')}</th><th>${t('rca.col.atmax')}</th><th>${t('rca.col.vrec')}</th></tr>
        ${st.categories.map((k) => `<tr><td>${catName(k.key)}</td><td>${k.max}</td><td>${k.recs}</td><td>${k.partners}</td><td>${k.at_max}</td><td>${k.visits_rec}</td></tr>`).join('')}</table></div>
        <p class="hint">${t('rca.fig.cats.hint')}</p></details>
      <details class="card"><summary><b>${t('rca.fig.partners', { n: st.partners.length })}</b></summary>${st.partners.length ? `<div class="table-wrap"><table>
        <tr><th>${t('rca.col.partner')}</th><th>${t('rca.col.recs')}</th><th>${t('rca.col.guides')}</th><th>${t('rca.col.opened')}</th><th>${t('rca.col.maps')}</th><th>${t('rca.col.vrec')}</th><th>${t('rca.col.vspont')}</th><th>${t('rca.col.avg')}</th><th>${t('rca.col.rate')}</th></tr>
        ${st.partners.map((p) => `<tr><td>${esc(p.name)} <span class="hint">${catName(p.category)}</span></td><td>${p.recs}</td><td>${p.guides}</td><td>${p.opened}</td><td>${p.maps}</td><td>${p.visits_rec}</td><td>${p.visits_spont}</td>
          <td>${p.recs ? c(Math.round(p.commission_rec / p.recs)) : '—'}</td><td>${p.rate == null ? '—' : `${Math.round(Number(p.rate) * 1000) / 10} %`}</td></tr>`).join('')}</table></div>
        <p class="hint">${t('rca.fig.rate.hint')}</p>` : `<p class="hint">${t('rca.none')}</p>`}</details>
      <details class="card"><summary><b>${t('rca.fig.guides', { n: st.guides.length })}</b></summary>${st.guides.length ? `<div class="table-wrap"><table>
        <tr><th>${t('rca.col.guide')}</th><th>${t('rca.col.stays')}</th><th>${t('rca.col.recs')}</th><th>${t('rca.col.opened')}</th><th>${t('rca.col.vrec')}</th><th>${t('rca.col.vspont')}</th></tr>
        ${st.guides.map((g) => `<tr><td>${esc(g.name)}</td><td>${g.stays}</td><td>${g.recs}</td><td>${g.opened}</td><td>${g.visits_rec}</td><td>${g.visits_spont}</td></tr>`).join('')}</table></div>` : `<p class="hint">${t('rca.none')}</p>`}</details>
      ${st.alerts.length ? `<div class="card"><h2>${t('rca.alerts.title')}</h2><p class="hint">${t('rca.alerts.hint')}</p>
        <ul class="list">${st.alerts.map((a) => `<li>${t('rca.alerts.line', { guide: esc(a.guide), client: esc(a.client), day: esc(a.day), n: a.n })}</li>`).join('')}</ul></div>` : ''}`;
  }

  return {
    html: `<div class="card"><p style="margin:0">${t('rca.intro')}</p></div>${classify}${limits}${stay}${figures}`,
    mount(root, ctx) {
      const lim = root.querySelector('#rca-lim');
      lim.onsubmit = async (e) => {
        e.preventDefault();
        const changed = [...lim.querySelectorAll('[data-lim]')].filter((i) => Number(i.value) !== Number(i.dataset.old));
        if (!changed.length) { notify(tRaw('common.saved')); return; }
        if (changed.some((i) => !(Number(i.value) >= 1 && Number(i.value) <= 20))) { notify(tRaw('rca.err.value')); return; }
        if (!window.confirm(tRaw('rca.lim.confirm'))) return;
        for (const i of changed) {
          const r = await store.adminSetRecLimit(i.dataset.lim, Number(i.value)).catch(() => null);
          if (!r || !r.ok) { notify(tRaw('err.generic')); return; }
        }
        ctx.refresh(tRaw('common.saved'));
      };
      const sf = root.querySelector('#rca-stay');
      sf.onsubmit = async (e) => {
        e.preventDefault();
        const r = await store.adminSetStayMaxDays(Number(sf.days.value)).catch(() => null);
        if (r && r.ok) ctx.refresh(tRaw('common.saved')); else notify(tRaw('rca.err.value'));
      };
      root.querySelectorAll('[data-ok]').forEach((b) => { b.onclick = async () => {
        b.disabled = true;
        const ty = root.querySelector(`[data-ty="${b.dataset.ok}"]`).value;
        const r = await store.adminPartnerType(b.dataset.ok, ty).catch(() => null);
        if (r && r.ok) ctx.refresh(tRaw('common.saved')); else { b.disabled = false; notify(tRaw('err.generic')); }
      }; });
      root.querySelectorAll('[data-no]').forEach((b) => { b.onclick = async () => {
        b.disabled = true;
        const r = await store.adminPartnerTypeRefuse(b.dataset.no).catch(() => null);
        if (r && r.ok) ctx.refresh(tRaw('common.saved')); else { b.disabled = false; notify(tRaw('err.generic')); }
      }; });
      const mi = root.querySelector('#rca-m');
      if (mi) mi.onchange = () => { if (/^\d{4}-\d{2}$/.test(mi.value)) { location.hash = `#/recos/${mi.value}`; } };
    },
  };
}
