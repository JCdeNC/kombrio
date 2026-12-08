// Admin › Société › Optimisation (v183, script 114) : alertes, bénéfices. Informatif : rien n'est payé, déclaré ni décidé d'ici.
import { t, tRaw, getLang } from '../i18n.js';
import { esc, cents, parseCents, fmtDay, fmtMoment, notify } from '../util.js';
import { tip } from './shared.js';
import * as store from '../store.js';

const brl = (n) => cents(Math.round(Number(n) || 0), 'BRL', getLang());
const day = (d) => (d ? fmtDay(String(d).slice(0, 10), getLang()) : '');
const mon = (k) => (k ? new Intl.DateTimeFormat(getLang() === 'pt' ? 'pt-BR' : 'fr-FR', { month: 'long', year: 'numeric', timeZone: 'UTC' }).format(new Date(`${k}-15T12:00:00Z`)) : '');
const money = (x) => parseCents(/,\d{1,2}\s*$/.test(x) ? String(x).replace(/\./g, '') : x);
const MONEY = ['v', 'u', 'x', 'e', 'o'];
export function alertText(a) {
  const v = { ...(a.v || {}) };
  MONEY.forEach((k) => { if (v[k] != null) v[k] = brl(v[k]); });
  if (v.m) v.m = mon(v.m);
  if (v.t) v.t = tRaw(a.k === 'ref_manque' ? `tr.k.${v.t}` : `de.k.${v.t}`);   // v195
  ['p', 'a', 'b'].forEach((k) => { if (typeof v[k] === 'number') v[k] = String(v[k]).replace('.', ','); });
  return t(`al.${a.k}`, v);
}
export const alertList = (l) => `<ul class="list">${l.map((a) => `<li><span class="badge ${a.l === 'grave' ? 'bad' : a.l === 'attention' ? 'warn' : ''}">${t(`so.l.${a.l}`)}</span> ${alertText(a)} <a href="#/${esc(a.h)}">${t('ag.open')}</a></li>`).join('')}</ul>`;

/* v196 (script 122) : conseil fiscal du mois — une phrase, le gain estimé, « Je valide ». Chaque conseil est daté et gardé. */
const advText = (x) => esc(getLang() === 'pt' ? (x.sentence_pt || x.pt) : (x.sentence_fr || x.fr));
function adviceCard(d) {
  const a = d.advice; if (!a || !a.id) return '';
  const old = (d.advices || []).filter((x) => x.status !== 'proposed' || x.month !== a.month);
  const badge = { proposed: 'warn', validated: 'ok', dismissed: '' }[a.status] || '';
  return `<div class="card"><div class="spread"><h2 style="margin:0">${t('oa.title')}</h2><span class="badge ${badge}">${t(`oa.s.${a.status}`)}</span></div>
    <p style="font-size:1.05em;margin:10px 0">${advText(a)}</p>
    <p class="hint">${t('oa.hint')}</p>
    ${a.status === 'proposed' ? `<div class="row" style="gap:8px;flex-wrap:wrap"><button class="btn" data-oa="validate">${t('oa.ok')}</button><button class="btn ghost" data-oa="dismiss">${t('oa.no')}</button><button class="btn ghost small" data-oa="run">${t('oa.run')}</button></div>`
      : `<p class="hint">${t('oa.decided', { d: fmtMoment(a.decided_at, getLang()) })}${a.note ? ` · ${esc(a.note)}` : ''}</p>`}
    ${old.length ? `<details class="pf-more"><summary>${t('oa.history', { n: old.length })}</summary><ul class="list">${old.map((x) => `<li><b>${esc(String(x.month).slice(0, 7))}</b> <span class="badge">${t(`oa.s.${x.status}`)}</span><br><small>${advText(x)}</small>${x.note ? `<br><small class="hint">${esc(x.note)}</small>` : ''}</li>`).join('')}</ul></details>` : ''}</div>`;
}
const adviceMount = (root, ctx) => root.querySelectorAll('[data-oa]').forEach((b) => { b.onclick = async () => {
  const act = b.dataset.oa; let note = null;
  if (act === 'dismiss') { note = (window.prompt(tRaw('oa.q.no')) || '').trim(); if (!note) return; }
  b.disabled = true;
  const r = await store.adminOptimAdvice(act, note).catch(() => null);
  if (r && r.ok) ctx.refresh(tRaw(act === 'run' ? 'oa.done.run' : 'common.saved')); else { b.disabled = false; notify(tRaw(r && r.reason === 'note' ? 'op.err.note' : 'err.generic')); }
}; });

export async function optimAdmin() {
  const d = await store.adminOptim();
  if (!d) return { html: `<div class="card"><div class="notice warn">${t('op.noscript')}</div></div>` };
  const b = d.basis; const li = (k, n, neg) => `<li class="spread"><span>${t(`op.b.${k}`)}</span><b>${neg ? '− ' : ''}${brl(n)}</b></li>`;
  const own = b.banco - b.terceiros - b.impostos - b.socio;
  const act = (x) => (x.status === 'proposed' ? `<form class="row" data-pa="validate" data-id="${x.id}" style="gap:6px;margin-top:6px"><input name="note" required minlength="5" placeholder="${esc(tRaw('op.decision'))}" style="flex:1;min-width:0"><button class="btn small">${t('op.a.validate')}</button></form>` : x.status === 'validated'
    ? `<form data-pa="pay" data-id="${x.id}" style="margin-top:6px"><div class="grid2"><div class="field"><label>${t('de.f.paid')}</label><input type="date" name="date" required max="${d.today}" value="${d.today}"></div><div class="field"><label>${t('de.f.payref')}</label><input name="ref" required minlength="3"></div><div class="field"><label>${t('op.withheld')}</label><input name="withheld" inputmode="decimal" placeholder="${esc(tRaw('op.withheld.auto'))}"></div></div><button class="btn small">${t('op.a.pay')}</button></form>` : '');
  return {
    html: `${adviceCard(d)}<div class="card"><h2>${t('so.alerts')}</h2>${d.alerts.length ? alertList(d.alerts) : `<p class="hint">${t('so.alerts.none')}</p>`}<p class="hint">${t('op.hint')}</p></div>
      <div class="pf-cols"><div><div class="card"><h2>${t('op.profit')}${tip('op.profit.hint')}</h2><ul class="list">${li('lucro', b.lucro)}${li('banco', b.banco)}${li('terceiros', b.terceiros, 1)}${li('impostos', b.impostos, 1)}${li('socio', b.socio, 1)}<li class="spread"><span>${t('op.b.proprio')}</span><b>${brl(own)}</b></li>${li('reserva', b.reserva, 1)}${li('previsto', b.previsto, 1)}<li class="spread"><span><b>${t('op.b.disponivel')}</b></span><b>${brl(b.disponivel)}</b></li></ul>
          ${b.meses_abertos ? `<div class="notice warn">${t('op.open', { n: b.meses_abertos })}</div>` : ''}
          <form id="op-f" style="margin-top:10px"><div class="field"><label>${t('op.amount')}</label><input name="cents" inputmode="decimal" required placeholder="0,00"${b.disponivel ? '' : ' disabled'}></div><button class="btn small"${b.disponivel ? '' : ' disabled'}>${t('op.a.propose')}</button></form></div></div>
        <div><div class="card"><h2>${t('op.list')}</h2>${b.mes_pago > 5000000 ? `<div class="notice warn">${t('op.50k')}</div>` : ''}${d.list.length ? `<ul class="list">${d.list.map((x) => `<li><div class="spread"><b>${brl(x.cents)}</b><span class="badge ${x.status === 'paid' ? 'ok' : x.status === 'cancelled' ? '' : 'warn'}">${t(`op.s.${x.status}`)}</span></div><div class="hint">${[fmtMoment(x.created_at, getLang()), x.decision, x.paid_on ? `${day(x.paid_on)} · ${x.pay_ref}${x.withheld_cents ? ` · ${tRaw('op.withheld')} ${brl(x.withheld_cents)}` : ''}` : '', x.note].filter(Boolean).map(esc).join(' · ')}</div>${act(x)}
          ${['proposed', 'validated'].includes(x.status) ? `<button type="button" class="link-btn" data-cancel="${x.id}">${t('op.a.cancel')}</button>` : ''}</li>`).join('')}</ul>` : `<p class="hint">${t('op.none')}</p>`}</div>
          <a class="card ios-row" href="#/simples/simulador"><span style="flex:1;min-width:0"><b>${t('sn.t.simulador')}</b><br><small class="hint">${t('sn.s.title')}</small></span><span class="ios-chev" aria-hidden="true">›</span></a></div></div>`,
    mount(root, ctx) {
      adviceMount(root, ctx);
      const go = async (id, a, p, btn) => { if (btn) btn.disabled = true; const r = await store.adminProfit(id, a, p).catch(() => null); if (r && r.ok) { ctx.refresh(tRaw('common.saved')); return; } if (btn) btn.disabled = false; notify(tRaw(r && ['values', 'too_much', 'status', 'note', 'months_open', 'withheld'].includes(r.reason) ? `op.err.${r.reason}` : 'err.generic', { v: r && r.available != null ? brl(r.available) : r && r.expected != null ? brl(r.expected) : '' })); };
      const f = root.querySelector('#op-f'); f.onsubmit = (e) => { e.preventDefault(); const c = money(f.elements.cents.value); if (!c) { notify(tRaw('op.err.values')); return; } go(null, 'propose', { cents: String(c) }, f.querySelector('button')); };
      root.querySelectorAll('[data-pa]').forEach((x) => { x.onsubmit = (e) => { e.preventDefault(); const el = x.elements; const p = x.dataset.pa === 'validate' ? { note: el.note.value } : { date: el.date.value, ref: el.ref.value, withheld: el.withheld.value.trim() ? String(money(el.withheld.value) ?? -1) : '' }; go(Number(x.dataset.id), x.dataset.pa, p, x.querySelector('button')); }; });
      root.querySelectorAll('[data-cancel]').forEach((b2) => { b2.onclick = () => { const n = window.prompt(tRaw('op.q.cancel')); if (n && n.trim()) go(Number(b2.dataset.cancel), 'cancel', { note: n }, b2); }; });
    },
  };
}

/* ---------- Avis du comptable ---------- */
const V = { ok: 'ok', correction: 'bad', question: 'warn' };
const rvHtml = (r, extra = '') => `<li><div class="spread"><b>${esc(r.ref)}</b><span class="badge ${V[r.verdict]}">${t(`rv.${r.verdict}`)}</span></div><p style="margin:4px 0">${esc(r.message)}</p><div class="hint">${esc(r.author_name || r.who || '')} · ${fmtMoment(r.created_at || r.at, getLang())}</div>${r.answer ? `<div class="notice" style="margin-top:6px">${esc(r.answer)}</div>` : extra}</li>`;
export async function reviewsCard() {
  const l = await store.contadorReviews();
  if (!l) return { html: '', mount() {} };
  return {
    html: `<div class="card"><h2>${t('rv.title')} ${l.some((r) => !r.answer && r.verdict !== 'ok') ? `<span class="badge warn">${l.filter((r) => !r.answer && r.verdict !== 'ok').length}</span>` : ''}</h2><p class="hint">${t('rv.hint')}</p>${l.length ? `<ul class="list">${l.map((r) => rvHtml(r, `<form class="row" data-rv="${r.id}" style="gap:6px;margin-top:6px"><input name="a" required minlength="2" placeholder="${esc(tRaw('rv.answer'))}" style="flex:1;min-width:0"><button class="btn small ghost">${t('rv.send')}</button></form>`)).join('')}</ul>` : `<p class="hint">${t('rv.none')}</p>`}</div>`,
    mount(root, ctx) { root.querySelectorAll('[data-rv]').forEach((f) => { f.onsubmit = async (e) => { e.preventDefault(); const r = await store.adminReviewAnswer(Number(f.dataset.rv), f.elements.a.value).catch(() => null); if (r && r.ok) ctx.refresh(tRaw('common.saved')); else notify(tRaw('err.generic')); }; }); },
  };
}
export async function contadorReviewsView(me, logout) {
  const d = await store.contadorPendencias();
  const back = `<div class="spread"><h1>${t('rv.title')}</h1><span class="hint">${esc(me.email)} <button class="btn ghost small" id="logout">${t('common.logout')}</button></span></div><a class="ios-back no-print" href="#/resumo"><span aria-hidden="true">‹</span> ${t('cl.title')}</a>`;
  if (!d) return { html: `${back}<div class="notice warn">${t('err.generic')}</div>`, mount: logout };
  const fr = getLang() === 'fr';
  const last = (tp, ref) => d.reviews.find((r) => r.topic === tp && r.ref === ref);
  const sec = (tp, list) => `<div class="card"><h2>${t(`rv.t.${tp}`)}</h2>${list.length ? `<ul class="list">${list.map((x) => { const lr = last(tp, x.ref); return `<li><div class="spread"><b>${esc((fr && x.title_fr) || x.title)}</b>${lr ? `<span class="badge ${V[lr.verdict]}">${t(`rv.${lr.verdict}`)}</span>` : ''}</div><p style="margin:4px 0">${esc((fr && x.body_fr) || x.body || '')}</p>${x.source ? `<div class="hint">${x.url ? `<a href="${esc(x.url)}" target="_blank" rel="noopener">${esc(x.source)}</a>` : esc(x.source)}</div>` : ''}
    <form data-cr="${tp}" data-ref="${esc(x.ref)}" style="margin-top:6px"><input name="msg" required minlength="3" maxlength="600" placeholder="${esc(tRaw('rv.msg'))}"><div class="row" style="gap:6px;margin-top:6px;flex-wrap:wrap">${['ok', 'correction', 'question'].map((v) => `<button class="btn small ${v === 'ok' ? '' : 'ghost'}" name="v" value="${v}">${t(`rv.do.${v}`)}</button>`).join('')}</div></form></li>`; }).join('')}</ul>` : `<p class="hint">${t('cl.empty')}</p>`}</div>`;
  return {
    html: `${back}<p class="hint">${t('rv.chint')}</p>${sec('rule', d.rules)}${sec('service', d.services)}${sec('filing', d.filings)}<div class="card"><h2>${t('rv.sent')}</h2>${d.reviews.length ? `<ul class="list">${d.reviews.map((r) => rvHtml(r)).join('')}</ul>` : `<p class="hint">${t('rv.none')}</p>`}</div>`,
    mount(root, ctx) {
      if (logout) logout(root, ctx);
      root.querySelectorAll('[data-cr]').forEach((f) => { let v = 'question'; f.querySelectorAll('[name=v]').forEach((b) => { b.onclick = () => { v = b.value; }; });
        f.onsubmit = async (e) => { e.preventDefault(); const r = await store.contadorRevisar(f.dataset.cr, f.dataset.ref, v, f.elements.msg.value).catch(() => null); if (r && r.ok) ctx.refresh(tRaw('common.saved')); else notify(tRaw('err.generic')); }; });
    },
  };
}
