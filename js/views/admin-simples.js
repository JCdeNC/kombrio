// Admin › Société › Simples (v181, script 111) : calcul expliqué, pró-labore payé, DAS officiel, comparateur. Le calcul vit dans la base
// (simples_core) : un seul pour la comptabilité, cette page et le comparateur. Estimations : rien n'est déclaré ni payé d'ici.
import { t, tRaw, getLang } from '../i18n.js';
import { esc, cents, parseCents, fmtDay, notify } from '../util.js';
import * as store from '../store.js';

// « 1.621,00 » comme « 1621,00 ».
const money = (x) => parseCents(/,\d{1,2}\s*$/.test(x) ? String(x).replace(/\./g, '') : x);
const brl = (n) => cents(Math.round(Number(n) || 0), 'BRL', getLang());
const pct = (x, d = 2) => (x == null ? '—' : `${(Number(x) * 100).toLocaleString(getLang() === 'pt' ? 'pt-BR' : 'fr-FR', { minimumFractionDigits: 0, maximumFractionDigits: d })} %`);
const mon = (k) => (k ? new Intl.DateTimeFormat(getLang() === 'pt' ? 'pt-BR' : 'fr-FR', { month: 'short', year: 'numeric', timeZone: 'UTC' }).format(new Date(`${k}-15T12:00:00Z`)) : '—');
const day = (d) => (d ? fmtDay(String(d).slice(0, 10), getLang()) : '');
const SUBS = ['', 'prolabore', 'das', 'simulador'];
const fail = (r) => notify(tRaw(r && ['values', 'note', 'duplicate'].includes(r.reason) ? `sn.err.${r.reason}` : 'err.generic'));
const bindForm = (f, fn, ctx) => { if (f) f.onsubmit = async (e) => {
  e.preventDefault(); const b = f.querySelector('button'); b.disabled = true;
  const r = await fn(f.elements).catch(() => null);
  if (r && r.ok) { ctx.refresh(tRaw('common.saved')); return; }
  b.disabled = false; fail(r); }; };
let sim = { first: 2, start: 20000, growth: 40, cap: 1000000, horizon: 24, target: 30 };

export async function simplesAdmin({ rest = [] }) {
  const sub = SUBS.includes(rest[0] || '') ? rest[0] || '' : '';
  const d = await store.adminSimples();
  if (!d) return { html: `<div class="card"><div class="notice warn">${t('sn.noscript')}</div></div>` };
  if (!d.opened) return { html: `<div class="card"><div class="notice warn">${t('sn.noopen')}</div></div>` };
  const nav = `<nav class="adm-in no-print">${SUBS.map((s) => `<a href="#/simples${s ? `/${s}` : ''}" class="${s === sub ? 'on' : ''}">${t(`sn.t.${s || 'calc'}`)}</a>`).join('')}</nav>`;
  const v = await ({ '': calc, prolabore, das, simulador })[sub](d);
  return { html: `${nav}${v.html}<p class="hint">${t('sn.disclaimer')}</p>`, mount: v.mount };
}

/* ---------- Calcul expliqué ---------- */
function steps(x) {
  const l = [];
  l.push(t('sn.x.month', { n: x.meses_atividade, r: t(`sn.rule.${x.regra}`) }));
  if (!x.janela_meses) l.push(t('sn.x.m12'));
  else {
    l.push(t('sn.x.window', { a: mon(x.janela_de), b: mon(x.janela_ate), n: x.janela_meses, r: brl(x.janela_receita_cents), f: brl(x.janela_folha_cents) }));
    l.push(t(x.janela_meses < 12 ? 'sn.x.prop' : 'sn.x.full', { n: x.janela_meses, r: brl(x.rbt12_cents), f: brl(x.folha12_cents) }));
    l.push(t(`sn.x.why.${x.motivo}`, { p: pct(x.fator_r), f: brl(x.folha12_cents), r: brl(x.rbt12_cents) }));
  }
  l.push(t('sn.x.anexo', { a: x.anexo, f: x.faixa, n: pct(x.aliquota_nominal), e: pct(x.aliquota_efetiva, 4) }));
  l.push(t('sn.x.das', { r: brl(x.receita_cents), e: pct(x.aliquota_efetiva, 4), d: brl(x.das_cents), v: day(x.vencimento) }));
  return l;
}
const frBadge = (x) => { if (!x.janela_meses) return `<span class="badge ok">0,28</span>`; const p = Number(x.fator_r);
  return `<span class="badge ${p >= 0.3 ? 'ok' : p >= 0.28 ? 'warn' : 'bad'}">${pct(p)}</span>`; };
async function calc(d) {
  const cur = d.today.slice(0, 7);
  const now = d.months.find((x) => x.mes === cur) || d.months[0];
  const card = (x, title) => `<div class="card"><div class="spread"><h2 style="margin:0">${title}</h2>${frBadge(x)}</div>
      <div class="stats"><div class="stat"><b>${brl(x.receita_cents)}</b><span>${t('sn.rev')}</span></div><div class="stat"><b>Anexo ${x.anexo}</b><span>${pct(x.aliquota_efetiva)}</span></div><div class="stat"><b>${brl(x.das_cents)}</b><span>${t('sn.das.est')}</span></div></div>
      <ol class="sn-steps">${steps(x).map((s) => `<li>${s}</li>`).join('')}</ol></div>`;
  return {
    html: `${d.forced ? `<div class="notice warn">${t('sn.forced', { a: d.forced })}</div>` : ''}${now ? card(now, mon(now.mes)) : ''}
      <div class="card"><h2>${t('sn.months')}</h2><p class="hint">${t('sn.months.hint')}</p><div class="table-wrap"><table class="small"><tr><th>${t('sn.c.month')}</th><th class="num">${t('sn.rev')}</th><th>${t('sn.c.window')}</th><th>Fator R</th><th>Anexo</th><th class="num">${t('sn.das.est')}</th><th class="num">${t('sn.das.off')}</th></tr>
        ${d.months.map((x) => { const o = d.filings.find((f) => String(f.month).slice(0, 7) === x.mes); const gap = o && Number(o.das_cents) !== Number(x.das_cents);
          return `<tr${x.mes === cur ? ' style="font-weight:600"' : ''}><td>${mon(x.mes)}${x.mes > cur ? ` <span class="hint">${t('sn.future')}</span>` : ''}</td><td class="num">${brl(x.receita_cents)}</td><td>${x.janela_meses ? `${mon(x.janela_de)} → ${mon(x.janela_ate)}` : '—'}</td><td>${frBadge(x)}</td><td>${x.anexo}</td><td class="num">${brl(x.das_cents)}</td><td class="num">${o ? `${brl(o.das_cents)}${gap ? ` <span class="badge warn">${brl(o.das_cents - x.das_cents)}</span>` : ' ✓'}` : '—'}</td></tr>`; }).join('')}</table></div></div>`,
  };
}

/* ---------- Pró-labore payé ---------- */
async function prolabore(d) {
  const live = d.payments.filter((p) => !p.cancelled_at);
  return {
    html: `<div class="card"><h2>${t('sn.pl.title')}</h2><p class="hint">${t('sn.pl.hint')}</p>
        ${live.length ? `<ul class="list">${live.map((p) => `<li><div class="spread"><b>${mon(String(p.competence).slice(0, 7))} · ${brl(p.gross_cents)}</b><span class="badge ${p.esocial_ref ? 'ok' : 'warn'}">${t(p.esocial_ref ? 'sn.pl.esocial' : 'sn.pl.noesocial')}</span></div>
          <div class="hint">${t('sn.pl.paid', { d: day(p.paid_on) })}${p.esocial_ref ? ` · eSocial ${esc(p.esocial_ref)}` : ''}${p.ref ? ` · ${esc(p.ref)}` : ''}</div>
          <form class="row" data-plx="${p.id}" style="gap:6px;margin-top:6px"><input name="why" required minlength="3" placeholder="${esc(tRaw('sn.pl.why'))}" style="flex:1;min-width:0"><button class="btn small ghost">${t('sn.pl.cancel')}</button></form></li>`).join('')}</ul>` : `<p class="hint">${t('sn.pl.none')}</p>`}</div>
      <form class="card" id="pl-f"><h2>${t('sn.pl.add')}</h2><div class="grid2"><div class="field"><label>${t('sn.pl.comp')}</label><input type="month" name="comp" required value="${d.today.slice(0, 7)}" min="${String(d.opened).slice(0, 7)}"></div>
        <div class="field"><label>${t('sn.pl.on')}</label><input type="date" name="on" required value="${d.today}" max="${d.today}"></div>
        <div class="field"><label>${t('sn.pl.gross')}</label><input name="gross" inputmode="decimal" required placeholder="0,00"></div><div class="field"><label>${t('sn.pl.es')}</label><input name="es" maxlength="80"></div></div>
        <div class="field"><label>${t('sn.pl.ref')}</label><input name="ref" maxlength="120"></div><button class="btn small">${t('common.save')}</button></form>`,
    mount(root, ctx) {
      bindForm(root.querySelector('#pl-f'), (x) => { const g = money(x.gross.value); if (!g) return Promise.resolve({ ok: false, reason: 'values' }); return store.adminProlaborePaid({ comp: `${x.comp.value}-01`, on: x.on.value, gross: g, es: x.es.value, ref: x.ref.value }); }, ctx);
      root.querySelectorAll('[data-plx]').forEach((f) => bindForm(f, (x) => store.adminProlaborePaid({ id: Number(f.dataset.plx), cancel: x.why.value }), ctx));
    },
  };
}

/* ---------- DAS officiel ---------- */
async function das(d) {
  return {
    html: `<div class="card"><h2>${t('sn.d.title')}</h2><p class="hint">${t('sn.d.hint')}</p><p><a class="btn small secondary" href="https://www8.receita.fazenda.gov.br/SimplesNacional/" target="_blank" rel="noopener">PGDAS-D</a></p>
        ${d.filings.length ? `<ul class="list">${d.filings.map((f) => `<li><div class="spread"><b>${mon(String(f.month).slice(0, 7))} · ${brl(f.das_cents)}</b><span class="badge ${f.paid_on || !Number(f.das_cents) ? 'ok' : 'warn'}">${t(f.paid_on ? 'sn.d.paid' : Number(f.das_cents) ? 'sn.d.topay' : 'sn.d.zero')}</span></div>
          <div class="hint">${t('sn.d.line', { r: brl(f.revenue_cents), d: day(f.declared_on), n: f.receipt })}${f.anexo ? ` · Anexo ${f.anexo}` : ''}${f.paid_on ? ` · ${day(f.paid_on)}${f.pay_ref ? ` · ${esc(f.pay_ref)}` : ''}` : ''}</div></li>`).join('')}</ul>` : `<p class="hint">${t('sn.d.none')}</p>`}</div>
      <p><a class="btn small" href="#/declaracoes">${t('admin.tab.declaracoes')}</a></p><form class="card" id="sd-f"><h2>${t('sn.d.add')}</h2><p class="hint">${t('sn.d.add.hint')}</p><div class="grid2"><div class="field"><label>${t('sn.c.month')}</label><input type="month" name="m" required min="${String(d.opened).slice(0, 7)}"></div>
        <div class="field"><label>${t('sn.d.anexo')}</label><select name="ax"><option value="">—</option><option>III</option><option>V</option></select></div>
        <div class="field"><label>${t('sn.rev')}</label><input name="rev" inputmode="decimal" required placeholder="0,00"></div><div class="field"><label>DAS</label><input name="das" inputmode="decimal" required placeholder="0,00"></div>
        <div class="field"><label>${t('sn.d.on')}</label><input type="date" name="on" required max="${d.today}" value="${d.today}"></div><div class="field"><label>${t('sn.d.rec')}</label><input name="rec" required minlength="3" maxlength="80"></div>
        <div class="field"><label>${t('sn.d.payon')}</label><input type="date" name="pay" max="${d.today}"></div><div class="field"><label>${t('sn.d.payref')}</label><input name="pref" maxlength="80"></div></div><button class="btn small">${t('common.save')}</button></form>`,
    mount(root, ctx) {
      const num = (s) => (/^\s*0*([.,]0*)?\s*$/.test(s) ? 0 : money(s));
      bindForm(root.querySelector('#sd-f'), (x) => { const r = num(x.rev.value); const v = num(x.das.value); if (r == null || v == null) return Promise.resolve({ ok: false, reason: 'values' });
        return store.adminSimplesFiling({ m: `${x.m.value}-01`, rev: r, das: v, anexo: x.ax.value, on: x.on.value, rec: x.rec.value, pay: x.pay.value || null, pref: x.pref.value }); }, ctx);
    },
  };
}

/* ---------- Comparateur ---------- */
async function simulador(d) {
  const sm = Number(d.salario_minimo_cents || 0) || 162100;
  return {
    html: `<form class="card" id="sm-f"><h2>${t('sn.s.title')}</h2><p class="hint">${t('sn.s.hint', { m: mon(String(d.opened).slice(0, 7)) })}</p>
        <div class="grid2"><div class="field"><label>${t('sn.s.first')}</label><input type="number" name="first" min="0" max="24" value="${sim.first}"></div><div class="field"><label>${t('sn.s.start')}</label><input name="start" inputmode="decimal" value="${(sim.start / 100).toFixed(2).replace('.', ',')}"></div>
        <div class="field"><label>${t('sn.s.growth')}</label><input type="number" name="growth" min="-50" max="200" value="${sim.growth}"></div><div class="field"><label>${t('sn.s.cap')}</label><input name="cap" inputmode="decimal" value="${(sim.cap / 100).toFixed(2).replace('.', ',')}"></div>
        <div class="field"><label>${t('sn.s.horizon')}</label><select name="horizon">${[12, 24, 36].map((h) => `<option${h === sim.horizon ? ' selected' : ''}>${h}</option>`).join('')}</select></div><div class="field"><label>${t('sn.s.target')}</label><input type="number" name="target" min="28" max="60" value="${sim.target}"></div>
        <div class="field"><label>${t('sn.s.sm')}</label><input name="sm" inputmode="decimal" value="${(sm / 100).toFixed(2).replace('.', ',')}"></div></div><button class="btn">${t('sn.s.go')}</button></form><div id="sm-out"></div>`,
    mount(root) {
      const f = root.querySelector('#sm-f'); const out = root.querySelector('#sm-out');
      f.onsubmit = async (e) => {
        e.preventDefault(); const x = f.elements; const b = f.querySelector('button');
        sim = { first: Math.max(0, Math.min(24, Number(x.first.value) || 0)), start: money(x.start.value) || 0, growth: Number(x.growth.value) || 0, cap: money(x.cap.value) || 0, horizon: Number(x.horizon.value) || 24, target: Math.max(28, Math.min(60, Number(x.target.value) || 30)) };
        const min = money(x.sm.value); if (!min) { fail({ reason: 'values' }); return; }
        const rev = []; for (let i = 0; i < sim.horizon; i++) rev.push(i < sim.first ? 0 : Math.round(Math.min(sim.cap || 1e12, sim.start * (1 + sim.growth / 100) ** (i - sim.first))));
        b.disabled = true; out.innerHTML = `<p class="hint">…</p>`;
        const r = await store.simplesCompare(rev, min, sim.target / 100).catch(() => null);
        b.disabled = false;
        if (!r || !r.ok) { out.innerHTML = ''; fail(r); return; }
        const zero = r.scenarios.find((s) => s.level === 'zero'); const best = r.scenarios[0]; const pick = [];
        r.scenarios.forEach((s) => { const k = `${s.cost}|${s.prolabore}|${s.start}`; if (!pick.some((p) => p.k === k) && pick.length < 6) pick.push({ k, s }); });
        const rows = pick.map((p) => p.s); if (!rows.includes(zero)) rows.push(zero);
        const now = r.scenarios.find((s) => s.start === String(d.opened).slice(0, 7) && s.level === 'min'); if (now && !rows.includes(now)) rows.push(now);
        const name = (s) => (s.level === 'zero' ? t('sn.s.zero') : t(`sn.s.lv.${s.level}`, { m: mon(s.start), p: sim.target }));
        out.innerHTML = `<div class="card"><h2>${t('sn.s.best')}</h2><p><b>${name(best)}</b></p><p>${best === zero ? t('sn.s.bestzero') : t('sn.s.gain', { g: brl(zero.cost - best.cost), h: sim.horizon, c: brl(best.prolabore) })}</p><p class="hint">${t('sn.s.assume', { sm: brl(min), c: r.ceiling ? brl(r.ceiling) : t('sn.s.noceil'), ir: day(r.irrf_from) })}</p>
          <div class="table-wrap"><table class="small"><tr><th>${t('sn.s.opt')}</th><th class="num">DAS</th><th class="num">INSS</th><th class="num">IR</th><th class="num">${t('sn.s.cost')}</th><th class="num">${t('sn.s.out')}</th><th class="num">Anexo III</th></tr>
          ${rows.map((s) => `<tr${s === best ? ' style="font-weight:600"' : ''}><td>${name(s)}</td><td class="num">${brl(s.das)}</td><td class="num">${brl(s.inss)}</td><td class="num">${brl(s.ir)}</td><td class="num">${brl(s.cost)}</td><td class="num">${brl(s.prolabore)}</td><td class="num">${s.anexo3}</td></tr>`).join('')}</table></div></div>
          <div class="card"><h2>${t('sn.s.detail')}</h2><div class="table-wrap"><table class="small"><tr><th>${t('sn.c.month')}</th><th class="num">${t('sn.rev')}</th><th class="num">Pró-labore</th><th>Fator R</th><th>Anexo</th><th class="num">DAS</th><th class="num">INSS + IR</th></tr>${best.rows.map((y) => `<tr><td>${mon(y.m)}</td><td class="num">${brl(y.rev)}</td><td class="num">${brl(y.pl)}</td><td>${pct(y.fr)}</td><td>${y.anexo}</td><td class="num">${brl(y.das)}</td><td class="num">${brl(Number(y.inss) + Number(y.ir))}</td></tr>`).join('')}</table></div></div>`;
      };
    },
  };
}
