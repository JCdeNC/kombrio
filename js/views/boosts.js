// v123 (script 074) : règles de commission en plus, réglées par le gérant de chaque loja (Configurações).
//   - Carte « Regras da comissão » : part non commissionnable (ex. Bebidas), plafond et minimum par addition, palier du mois.
//   - Carte « Horários turbo » : un jour précis ou chaque semaine, taux (ou forfait) plus élevé sur une plage horaire.
//   Les guides connectés voient les turbos et paliers (jamais la page du client) ; le plus avantageux pour le guide l'emporte.
import { t, tRaw, getLang } from '../i18n.js';
import { esc, notify, locale, parseCents, weekdayShort } from '../util.js';
import { tip } from './shared.js';
import * as store from '../store.js';
import { changeDateField, saveOrSchedule } from './rule-changes.js';   // v211

const money = (cents) => (cents ? (cents / 100).toFixed(2).replace('.', ',') : '');
const pct = (rate) => (rate ? String(Math.round(rate * 10000) / 100).replace('.', ',') : '');
const parsePct = (v) => { const x = String(v || '').trim().replace(',', '.'); return x === '' ? null : Number(x); };
const parseMoney = (v) => (String(v || '').trim() === '' ? null : (parseCents(String(v).replace(/R\$/g, '')) ?? NaN));
const isoDay = (d) => d.toISOString().slice(0, 10);
const todayStr = () => isoDay(new Date(Date.now() - 3 * 36e5));   // Rio ≈ UTC−3
const dayShort = (day, lang) => new Intl.DateTimeFormat(locale(lang), { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' }).format(new Date(`${day}T12:00:00Z`));

// Texte d'un turbo : « ter., qui. · 12:00–15:00 » ou « sáb. 6 dez. · todo o dia ».
export function boostWhen(b, lang = getLang()) {
  const when = b.day ? dayShort(b.day, lang) : b.weekdays.map((d) => weekdayShort(d, lang)).join(', ');
  const h = b.from && b.to ? `${b.from}–${b.to}` : b.from ? tRaw('bo.from', { t: b.from }) : b.to ? tRaw('bo.until', { t: b.to }) : tRaw('bst.allday');
  return `${when} · ${h}`;
}
export const boostValue = (b, c) => (b.ppCents ? tRaw('rate.per_person', { amount: c(b.ppCents) }) : b.rate ? `${pct(b.rate)} %` : '');

// Carte des règles (gérant).
export function rulesCard(partner, c, base = '', tierLocked = false, today = '') {
  const pp = partner.commissionModel === 'per_person';
  return `<form class="card" id="rules">
    <h2>${t('rules.title')}${tip('rules.hint')}</h2>
    ${base ? `<div class="notice ok rw-entry"><b>${t('rw.entry')}</b><span class="hint">${t('rw.entry.hint')}</span>
      <span class="row" style="gap:6px"><a class="btn small" href="${base}/regras">${t('rw.entry.btn')}</a><a class="btn secondary small" href="${base}/comissao/sim">${t('sim.open')}</a><a class="btn ghost small" href="#/tuto/rules">${t('tu.see')}</a></span></div>` : ''}
    <div class="field"><label for="ru-ex">${t('rules.excluded')}</label>
      <input id="ru-ex" name="ex" maxlength="40" value="${esc(partner.excludedLabel)}" placeholder="${esc(tRaw('rules.excluded.ph'))}">
      <p class="hint" style="margin:4px 0 0">${t(pp ? 'rules.excluded.pp' : 'rules.excluded.hint')}</p></div>
    <div class="grid2 rs-keep2">
      <div class="field"><label for="ru-min">${t('rules.min')}</label><input id="ru-min" name="min" inputmode="decimal" placeholder="—" value="${money(partner.minCents)}"></div>
      <div class="field"><label for="ru-cap">${t('rules.cap')}</label><input id="ru-cap" name="cap" inputmode="decimal" placeholder="—" value="${money(partner.capCents)}"></div>
    </div>
    <p class="hint" style="margin:0 0 10px">${t('rules.capmin.hint')}</p>
    <h3 style="margin:6px 0 4px">${t('rules.tier')}</h3>
    <p class="hint" style="margin:0 0 6px">${t('rules.tier.hint')}</p>
    ${tierLocked ? `<p class="notice">🔒 ${t('lock.kept', { plan: t('plan.profissional') })}</p>` : ''}
    <div class="grid2 rs-keep2">
      <div class="field"><label for="ru-tu">${t('rules.tier.count')}</label><select id="ru-tu" name="tu"${tierLocked ? ' disabled' : ''}>
        <option value="clients"${partner.tierUnit === 'sales' ? '' : ' selected'}>${t('rules.tier.count.clients')}</option>
        <option value="sales"${partner.tierUnit === 'sales' ? ' selected' : ''}>${t('rules.tier.count.sales')}</option></select></div>
      <div class="field"><label for="ru-tp">${t('rules.tier.period')}</label><select id="ru-tp" name="tp"${tierLocked ? ' disabled' : ''}>
        <option value="month"${partner.tierFrom ? '' : ' selected'}>${t('rules.tier.period.month')}</option>
        <option value="season"${partner.tierFrom ? ' selected' : ''}>${t('rules.tier.period.season')}</option></select></div>
    </div>
    <div class="field" id="ru-tf-w"${partner.tierFrom ? '' : ' hidden'}><label for="ru-tf">${t('rules.tier.from')}</label><input id="ru-tf" name="tf" type="date"${tierLocked ? ' disabled' : ''} value="${esc(partner.tierFrom || '')}"></div>
    <p class="hint" style="margin:0 0 6px">${t('rules.tier.ex.sales')}</p>
    <div class="grid2 rs-keep2">
      <div class="field"><label for="ru-tc" id="ru-tc-l">${t(partner.tierUnit === 'sales' ? 'rules.tier.n.sales' : 'rules.tier.clients')}</label><input id="ru-tc" name="tc"${tierLocked ? ' disabled' : ''} type="number" min="0" max="1000" step="1" inputmode="numeric" placeholder="20" value="${partner.tierClients || ''}"></div>
      <div class="field"><label for="ru-tv">${t(pp ? 'rules.tier.pp' : 'rules.tier.rate')}</label><input id="ru-tv" name="tv"${tierLocked ? ' disabled' : ''} inputmode="decimal"
        placeholder="${pp ? '15,00' : '12'}" value="${pp ? money(partner.tierPpCents) : pct(partner.tierRate)}"></div>
    </div>
    ${today ? changeDateField('rc-rules', today) : ''}
    <button class="btn secondary">${t('common.save')}</button>
  </form>`;
}

export function mountRulesCard(root, ctx, partner, key) {
  const f = root.querySelector('#rules');
  if (!f) return;
  const pp = partner.commissionModel === 'per_person';
  // v209 : compter les clients ou les ventes, depuis le début du mois ou d'une saison.
  const scope = () => { f.querySelector('#ru-tf-w').hidden = f.tp.value !== 'season'; f.querySelector('#ru-tc-l').textContent = tRaw(f.tu.value === 'sales' ? 'rules.tier.n.sales' : 'rules.tier.clients'); };
  f.tu.onchange = scope; f.tp.onchange = scope;
  f.onsubmit = async (e) => {
    e.preventDefault();
    const minC = parseMoney(f.min.value); const capC = parseMoney(f.cap.value);
    const tc = Number(f.tc.value) || 0;
    const tv = pp ? parseMoney(f.tv.value) : parsePct(f.tv.value);
    if (Number.isNaN(minC) || Number.isNaN(capC) || (minC != null && minC < 100) || (capC != null && capC < 100)) { notify(tRaw('rules.err.money')); return; }
    if (minC != null && capC != null && minC > capC) { notify(tRaw('rules.err.minmax')); return; }
    if (tc && (!Number.isInteger(tc) || tc < 2 || tc > 1000)) { notify(tRaw('rules.err.tier')); f.tc.focus(); return; }
    if (tc && (tv == null || Number.isNaN(tv) || (pp ? tv < 100 || tv > 50000 : tv <= 0 || tv > 50))) { notify(tRaw('rules.err.tier')); f.tv.focus(); return; }
    const base = pp ? partner.perPersonCents : Math.round(partner.commissionRate * 10000) / 100;
    if (tc && tv <= base) { notify(tRaw('rules.err.tier.low')); f.tv.focus(); return; }
    const season = f.tp.value === 'season';
    if (tc && season && !f.tf.value) { notify(tRaw('rules.err.from')); f.tf.focus(); return; }
    const tr = tc && !pp ? Math.round(tv * 100) / 10000 : null; const tpC = tc && pp ? tv : null;
    const payload = { ex: f.ex.value.trim() || null, cap: capC, min: minC, tc: tc || null, tr, tp: tpC, unit: f.tu.value, from: season ? f.tf.value : null };
    await saveOrSchedule({ form: f, key, today: f.rcFrom ? f.rcFrom.min : '', ctx, kind: 'rules', payload, applyNow: async () => {   // v211
      const ok = await store.setCommissionRules(key, { excludedLabel: payload.ex, capCents: capC, minCents: minC, tierClients: tc || null, tierRate: tr, tierPpCents: tpC }).catch(() => false);
      const ok2 = ok && (f.tu.value !== partner.tierUnit || payload.from !== (partner.tierFrom || null))
        ? await store.setTierScope(key, f.tu.value, payload.from).catch(() => false) : ok;
      if (ok && ok2) ctx.refresh(tRaw('common.saved')); else notify(tRaw('err.generic'));
    } });
  };
}

// v143 (lot I) : carte « Cliente fiel » (gérant) — option désactivée par défaut, commission du retour plus basse.
export function loyalCard(partner, c) {
  const pp = partner.commissionModel === 'per_person';
  const on = partner.loyalDays > 0;
  const base = pp ? c(partner.perPersonCents) : `${pct(partner.commissionRate)} %`;
  return `<form class="card" id="loyal">
    <h2>${t('loyal.title')}${tip('loyal.hint')}</h2>
    <div class="field"><label style="font-weight:400;display:flex;gap:10px;align-items:center"><input type="checkbox" name="on" style="width:auto"${on ? ' checked' : ''}> ${t('loyal.on')}</label></div>
    <div id="loyal-f"${on ? '' : ' hidden'}>
      <div class="grid2 rs-keep2">
        <div class="field"><label for="lo-d">${t('loyal.days')}</label><select id="lo-d" name="days">${[30, 60, 90, 180, 365].map((d) => `<option value="${d}"${(partner.loyalDays || 90) === d ? ' selected' : ''}>${t('loyal.days.n', { n: d })}</option>`).join('')}</select></div>
        <div class="field"><label for="lo-v">${t(pp ? 'loyal.pp' : 'loyal.rate')}</label><input id="lo-v" name="v" inputmode="decimal"
          placeholder="${pp ? money(Math.round(partner.perPersonCents / 2)) : pct(partner.commissionRate / 2)}" value="${pp ? money(partner.loyalPpCents) : pct(partner.loyalRate)}"></div>
      </div>
      <p class="hint" style="margin:0 0 10px">${t('loyal.base', { base })}</p>
    </div>
    <div class="notice" style="margin:0 0 10px"><b>${t('loyal.how')}</b><ul style="margin:6px 0 0;padding-left:18px">
      <li>${t('loyal.how.1')}</li><li>${t('loyal.how.2')}</li><li>${t('loyal.how.3')}</li><li>${t('loyal.how.4')}</li></ul></div>
    <button class="btn secondary">${t('common.save')}</button>
  </form>`;
}

export function mountLoyalCard(root, ctx, partner, key) {
  const f = root.querySelector('#loyal');
  if (!f) return;
  const pp = partner.commissionModel === 'per_person';
  f.on.onchange = () => { f.querySelector('#loyal-f').hidden = !f.on.checked; };
  f.onsubmit = async (e) => {
    e.preventDefault();
    let days = 0; let rate = null; let ppCents = null;
    if (f.on.checked) {
      days = Number(f.days.value);
      const v = pp ? parseMoney(f.v.value) : parsePct(f.v.value);
      const base = pp ? partner.perPersonCents : Math.round(partner.commissionRate * 10000) / 100;
      if (v == null || Number.isNaN(v) || v <= 0 || v >= base || (pp && v < 100)) { notify(tRaw('loyal.err.lower')); f.v.focus(); return; }
      if (pp) ppCents = v; else rate = Math.round(v * 100) / 10000;
    }
    const r = await store.setLoyalty(key, { days, rate, ppCents }).catch(() => null);
    if (r && r.ok) ctx.refresh(tRaw(days ? 'loyal.saved.on' : 'loyal.saved.off'));
    else notify(tRaw(r && r.reason === 'lower' ? 'loyal.err.lower' : 'err.generic'));
  };
}

// Carte des horaires turbo (gérant).
export function boostCard(space, c) {
  if (space.boosts == null) return '';
  const pp = space.partner.commissionModel === 'per_person';
  const lang = getLang();
  return `<div class="card" id="bst-card">
    <h2>${t('bst.p.title')}${tip('bst.p.hint')}</h2>
    <div class="field" style="display:grid;gap:6px">
      <label style="font-weight:400;display:flex;gap:10px;align-items:center"><input type="radio" name="bst-kind" value="week" style="width:auto" checked> ${t('bst.p.week')}</label>
      <label style="font-weight:400;display:flex;gap:10px;align-items:center"><input type="radio" name="bst-kind" value="day" style="width:auto"> ${t('bst.p.day')}</label></div>
    <fieldset class="wdays" id="bst-wd"><legend>${t('bst.p.wdays')}</legend>
      ${[1, 2, 3, 4, 5, 6, 7].map((d) => `<label class="wday"><input type="checkbox" name="bst-w" value="${d}"><span>${esc(weekdayShort(d, lang))}</span></label>`).join('')}
    </fieldset>
    <div class="field" id="bst-dayf" hidden><label for="bst-date">${t('bst.p.date')}</label><input id="bst-date" type="date" min="${todayStr()}"></div>
    <div class="row bo-hours"><div class="field"><label for="bst-from">${t('bo.p.from')}</label><input id="bst-from" type="time" step="900"></div>
      <div class="field"><label for="bst-to">${t('bo.p.to')}</label><input id="bst-to" type="time" step="900"></div></div>
    <div class="grid2 rs-keep2">
      <div class="field"><label for="bst-val">${t(pp ? 'bst.p.pp' : 'bst.p.rate')}</label><input id="bst-val" inputmode="decimal" placeholder="${pp ? money(space.partner.perPersonCents + 500) || '15,00' : String(Math.round(space.partner.commissionRate * 100) + 5)}"></div>
      <div class="field"><label for="bst-note">${t('bst.p.note')}</label><input id="bst-note" maxlength="120" placeholder="${esc(tRaw('bst.p.note.ph'))}"></div>
    </div>
    <p class="hint" style="margin:0 0 10px">${t('bst.p.base', { base: pp ? tRaw('rate.per_person', { amount: c(space.partner.perPersonCents) }) : `${Math.round(space.partner.commissionRate * 100)} %` })}</p>
    <button type="button" class="btn secondary" id="bst-save">${t('bst.p.save')}</button>
    <div id="bst-list"></div>
  </div>`;
}

export function mountBoostCard(root, ctx, space, c) {
  const card = root.querySelector('#bst-card');
  if (!card) return;
  const pp = space.partner.commissionModel === 'per_person';
  const lang = getLang();
  let list = [...(space.boosts || [])];
  const kind = () => card.querySelector('[name=bst-kind]:checked').value;
  card.querySelectorAll('[name=bst-kind]').forEach((r) => { r.onchange = () => {
    card.querySelector('#bst-wd').hidden = kind() !== 'week'; card.querySelector('#bst-dayf').hidden = kind() !== 'day';
  }; });
  const draw = () => {
    const today = todayStr();
    const rows = list.filter((b) => !b.day || b.day >= today);
    card.querySelector('#bst-list').innerHTML = rows.length ? `<h3 style="margin:14px 0 6px">${t('bst.p.list')}</h3><ul class="list">${rows.map((b) => `<li class="spread">
      <span><b>${esc(boostWhen(b, lang))}</b> · <span class="badge ok">${esc(boostValue(b, c))}</span>${b.note ? `<br><span class="hint">${esc(b.note)}</span>` : ''}</span>
      <button type="button" class="btn ghost small" data-bst-rm="${esc(b.id)}">${t('bo.p.remove')}</button></li>`).join('')}</ul>` : `<p class="hint" style="margin-top:10px">${t('bst.p.none')}</p>`;
    card.querySelectorAll('[data-bst-rm]').forEach((b) => { b.onclick = async () => {
      b.disabled = true;
      try { if (!(await store.removeBoost(space.key, b.dataset.bstRm))) throw new Error(); list = list.filter((x) => x.id !== b.dataset.bstRm); draw(); notify(tRaw('bo.p.removed')); }
      catch { b.disabled = false; notify(tRaw('err.generic')); }
    }; });
  };
  card.querySelector('#bst-save').onclick = async () => {
    const weekdays = kind() === 'week' ? [...card.querySelectorAll('[name=bst-w]:checked')].map((x) => Number(x.value)) : [];
    const day = kind() === 'day' ? card.querySelector('#bst-date').value : '';
    const from = card.querySelector('#bst-from').value; const to = card.querySelector('#bst-to').value;
    const raw = card.querySelector('#bst-val').value;
    const val = pp ? parseMoney(raw) : parsePct(raw);
    const note = card.querySelector('#bst-note').value.trim();
    if (kind() === 'week' && !weekdays.length) { notify(tRaw('bst.err.when')); return; }
    if (kind() === 'day' && !day) { notify(tRaw('bst.err.when')); card.querySelector('#bst-date').focus(); return; }
    if (from && to && to <= from) { notify(tRaw('bo.p.time.err')); card.querySelector('#bst-to').focus(); return; }
    const base = pp ? space.partner.perPersonCents : Math.round(space.partner.commissionRate * 10000) / 100;
    if (val == null || Number.isNaN(val) || (pp ? val < 100 || val > 50000 : val <= 0 || val > 50)) { notify(tRaw('bst.err.value')); card.querySelector('#bst-val').focus(); return; }
    if (val <= base) { notify(tRaw('bst.err.low')); card.querySelector('#bst-val').focus(); return; }
    const btn = card.querySelector('#bst-save'); btn.disabled = true;
    try {
      const r = await store.addBoosts(space.key, { days: day ? [day] : [], weekdays, from, to, rate: pp ? null : Math.round(val * 100) / 10000, ppCents: pp ? val : null, note });
      if (!r || !r.ok) { btn.disabled = false; notify(tRaw(r && r.reason === 'limit' ? 'bst.err.limit' : 'err.generic')); return; }
      ctx.refresh(tRaw('bst.p.saved'));
    } catch { btn.disabled = false; notify(tRaw('err.generic')); }
  };
  draw();
}
