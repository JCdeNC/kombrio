// Admin › Société › Déclarations (v184, script 113) : un dossier par déclaration. Rien n'est transmis ni payé d'ici ; chaque étape garde sa preuve.
import { t, tRaw, getLang } from '../i18n.js';
import { esc, cents, parseCents, fmtDay, fmtMoment, notify } from '../util.js';
import * as store from '../store.js';

const brl = (n) => cents(Math.round(Number(n) || 0), 'BRL', getLang());
const pct = (x) => `${(Number(x) * 100).toLocaleString(getLang() === 'pt' ? 'pt-BR' : 'fr-FR', { maximumFractionDigits: 4 })} %`;
const day = (d) => (d ? fmtDay(String(d).slice(0, 10), getLang()) : '');
const ym = (d) => new Intl.DateTimeFormat(getLang() === 'pt' ? 'pt-BR' : 'fr-FR', { month: 'long', year: 'numeric', timeZone: 'UTC' }).format(new Date(`${String(d).slice(0, 7)}-15T12:00:00Z`));
const money = (x) => (/^\s*0*([.,]0*)?\s*$/.test(x) && String(x).trim() !== '' ? 0 : parseCents(/,\d{1,2}\s*$/.test(x) ? String(x).replace(/\./g, '') : x));
const LINKS = { pgdas: 'https://www8.receita.fazenda.gov.br/SimplesNacional/', defis: 'https://www8.receita.fazenda.gov.br/SimplesNacional/', esocial: 'https://www.gov.br/esocial/pt-br', dctfweb: 'https://servicos.receitafederal.gov.br/', darf: 'https://servicos.receitafederal.gov.br/', reinf: 'https://servicos.receitafederal.gov.br/', mit: 'https://servicos.receitafederal.gov.br/' };
const STEPS = { pgdas: ['prepared', 'transmitted', 'accepted', 'guide', 'paid', 'reconciled', 'confirmed'], dctfweb: ['prepared', 'transmitted', 'accepted', 'guide', 'paid', 'reconciled', 'confirmed'], darf: ['prepared', 'transmitted', 'accepted', 'guide', 'paid', 'reconciled', 'confirmed'], esocial: ['prepared', 'transmitted', 'closed'], reinf: ['prepared', 'transmitted', 'closed'], mit: ['prepared', 'transmitted', 'closed'], defis: ['prepared', 'transmitted', 'closed'] };
const ERR = ['values', 'before', 'future', 'status', 'not_ended', 'note', 'always', 'proof', 'line', 'ref', 'sm', 'moved', 'hold', 'why'];

function sheet(x) {
  const s = (x.filing && x.filing.status !== 'not_required' && x.filing.snapshot) || x.sheet || {}; const li = (a, b) => `<li class="spread"><span>${a}</span><b>${b}</b></li>`;
  let rows = '';
  if (x.kind === 'pgdas') { const c = s.calc || {}; rows = (s.by_account || []).map((a) => li(esc(getLang() === 'pt' ? a.pt : a.fr), brl(a.cents))).join('') + li(t('de.rev'), brl(s.revenue)) + li(t('de.inv'), brl(s.invoiced)) + (s.calc ? li('RBT12', c.rbt12_cents == null ? '—' : brl(c.rbt12_cents)) + (s.fs12 == null ? '' : li(t('de.fs12'), brl(s.fs12))) + li(t('de.fs'), c.folha12_cents == null ? '—' : brl(c.folha12_cents)) + li('Fator R', pct(c.fator_r)) + li('Anexo', `${c.anexo} · ${pct(c.aliquota_efetiva)}`) + li(t('sn.das.est'), brl(c.das_cents)) : ''); }
  else if (x.kind === 'defis') rows = (s.items || []).map((i) => li(esc(getLang() === 'pt' ? i.item : i.item_fr), brl(i.valor_cents))).join('');
  else if (['reinf', 'mit'].includes(x.kind)) rows = li(t('de.mov'), t(s.signals ? 'de.mov.yes' : 'de.mov.no')) + (s.irrf_guides != null ? li(t('de.irrfg'), brl(s.irrf_guides)) : '') + (s.lucros != null ? li(t('de.lucros'), brl(s.lucros)) : '');
  else { const p = s.prolabore; rows = (s.no_movement && x.kind !== 'darf' ? li(t('de.mov'), t('de.mov.no')) : '') + (p ? li(t('de.gross'), brl(p.gross)) + li('INSS 11 %', brl(p.inss)) + li('IRRF', brl(p.irrf)) + li(t('de.net'), brl(p.net)) : '') + (x.kind !== 'esocial' ? li(t('de.irrfg'), brl(s.irrf_guides)) + li(t('de.total'), brl(s.total)) : '') + (s.esocial ? li('eSocial', esc(s.esocial)) : ''); }
  return `<ul class="list">${rows}</ul>${(s.warnings || []).map((w) => `<p class="notice warn" style="margin:6px 0">${t(`de.w.${w}`)}</p>`).join('')}`;
}
export async function filingsAdmin({ rest = [] }) {
  const cur = new Date().toISOString().slice(0, 7); const pm = (() => { const d = new Date(); d.setUTCDate(1); d.setUTCMonth(d.getUTCMonth() - 1); return d.toISOString().slice(0, 7); })();
  const m = /^\d{4}-\d{2}$/.test(rest[0] || '') ? rest[0] : pm < '2026-12' ? '2026-12' : pm;
  const one = ['pgdas', 'defis', 'esocial', 'dctfweb', 'darf', 'reinf', 'mit'].includes(rest[1]) ? rest[1] : '';
  const d = await store.adminFilings(m);
  if (!d) return { html: `<div class="card"><div class="notice warn">${t('de.noscript')}</div></div>` };
  const inp = (n, l, type = 'text', extra = '') => `<div class="field"><label>${t(l)}</label><input name="${n}" type="${type}" ${extra}></div>`;
  const date = (n = 'date', l = 'de.f.date') => inp(n, l, 'date', `required value="${d.today}" max="${d.today}"`);
  const form = (x, a, fields) => `<form class="de-form" data-k="${x.kind}" data-p="${x.period}" data-a="${a}"><div class="grid2">${fields}</div><button class="btn small">${t(`de.a.${a}`)}</button></form>`;
  const next = (x) => { const f = x.filing; const st = f ? f.status : '';
    if (!f || st === 'not_required') return x.ended ? `<button type="button" class="btn small" data-k="${x.kind}" data-p="${x.period}" data-do="prepare">${t('de.a.prepare')}</button>` : `<p class="hint">${t('de.notended')}</p>`;
    if (st === 'prepared') return form(x, 'transmit', date() + inp('ref', 'de.f.receipt', 'text', 'required minlength="3" maxlength="120"'));
    if (st === 'transmitted') return form(x, 'accept', date() + inp('ref', 'de.f.accept', 'text', 'required minlength="3" maxlength="120"') + (['pgdas', 'dctfweb', 'darf'].includes(x.kind) ? inp('cents', 'de.f.cents', 'text', 'required inputmode="decimal" placeholder="0,00"') : '') + (x.kind === 'pgdas' ? `<div class="field"><label>Anexo</label><select name="anexo"><option value="">—</option><option>III</option><option>V</option></select></div>` : ''));
    if (st === 'accepted') return form(x, 'guide', inp('ref', 'de.f.guide', 'text', 'required minlength="3" maxlength="120"') + inp('due', 'de.f.due', 'date', `required value="${x.due}"`));
    if (st === 'guide') return form(x, 'pay', date('date', 'de.f.paid') + inp('ref', 'de.f.payref', 'text', 'required minlength="3" maxlength="120"'));
    if (st === 'paid') return x.lines.length ? form(x, 'reconcile', `<div class="field"><label>${t('de.f.line')}</label><select name="line">${x.lines.map((l) => `<option value="${l.id}">${day(l.day)} · ${esc(l.title || '')} · ${brl(l.cents)}${l.same ? ` · ${t('de.sameref')}` : ''}</option>`).join('')}</select></div>${x.lines.every((l) => l.same) ? '' : inp('note', 'de.f.why', 'text', 'maxlength="300"')}`) : `<p class="hint">${t('de.noline')}</p>`;
    if (st === 'reconciled') return form(x, 'confirm', date() + inp('ref', 'de.f.comp', 'text', 'required minlength="3" maxlength="120"') + `<div class="field"><label>${t('de.f.cleared')}</label><select name="cleared" required><option value="">—</option><option value="yes">${t('de.yes')}</option><option value="no">${t('de.no')}</option></select></div>`);
    return ''; };
  const card = (x) => { const f = x.filing; const st = f ? f.status : 'none'; const steps = STEPS[x.kind]; const at = steps.indexOf(st); const late = !['closed', 'not_required', 'confirmed', 'reconciled', 'paid'].includes(st) && x.due < d.today;
    return `<div class="card" id="de-${x.kind}"><div class="spread"><h2 style="margin:0">${t(`de.k.${x.kind}`)}</h2><span class="badge ${['closed', 'confirmed', 'not_required'].includes(st) ? 'ok' : late ? 'bad' : 'warn'}">${t(`de.s.${st}`)}${f && f.version > 1 ? ` · v${f.version}` : ''}</span></div>
      <p class="hint" style="margin:4px 0 8px">${x.kind === 'defis' ? String(x.period).slice(0, 4) : ym(x.period)} · ${t('de.due', { d: day(x.due) })}${late ? ` · <b class="bad-t">${t('de.late')}</b>` : ''} · <a href="${LINKS[x.kind]}" target="_blank" rel="noopener">${t('de.portal')}</a></p>
      ${f && st !== 'not_required' ? `<ol class="de-steps">${steps.map((s, i) => `<li class="${i <= at || st === 'closed' ? 'ok' : ''}">${t(`de.s.${s}`)}</li>`).join('')}</ol>` : ''}
      ${f ? `<p class="hint">${[f.transmitted_on ? `${t('de.s.transmitted')} ${day(f.transmitted_on)} (${esc(f.receipt)})` : '', f.accepted_on ? `${t('de.s.accepted')} ${day(f.accepted_on)} (${esc(f.accept_ref)})` : '', f.cents != null ? brl(f.cents) : '', f.guide_no ? `${t('de.s.guide')} ${esc(f.guide_no)}, ${day(f.guide_due)}` : '', f.paid_on ? `${t('de.s.paid')} ${day(f.paid_on)} (${esc(f.pay_ref)})` : '', f.bank ? `${t('de.s.reconciled')} ${esc(f.bank)}` : '', f.confirmed_on ? `${t('de.s.confirmed')} ${day(f.confirmed_on)} (${esc(f.confirm_ref)})` : '', f.vault ? `${t('de.vault')} : ${esc(f.vault)}` : '', f.note ? esc(f.note) : ''].filter(Boolean).join(' · ')}</p>` : ''}
      <details class="pf-more"${!f || st === 'prepared' ? ' open' : ''}><summary>${t(f && st !== 'not_required' ? 'de.snap' : 'de.live')}</summary>${sheet(x)}</details>
      <div style="margin-top:12px">${next(x)}</div>
      <div class="row" style="gap:6px;flex-wrap:wrap;margin-top:10px">${!['pgdas', 'defis'].includes(x.kind) && x.ended && x.sheet && (['reinf', 'mit'].includes(x.kind) || (x.sheet.no_movement && (x.kind === 'darf' || x.sheet.sm))) && (!f || st === 'prepared') ? `<button type="button" class="btn small ghost" data-k="${x.kind}" data-p="${x.period}" data-do="not_required" data-ask="${esc(tRaw('de.q.nr'))}">${t('de.a.not_required')}</button>` : ''}${st === 'prepared' ? `<button type="button" class="btn small ghost" data-k="${x.kind}" data-p="${x.period}" data-do="prepare">${t('de.a.refresh')}</button>` : ''}${f && !['prepared', 'not_required'].includes(st) ? `<button type="button" class="btn small ghost" data-k="${x.kind}" data-p="${x.period}" data-do="rectify" data-ask="${esc(tRaw('de.q.rect'))}">${t('de.a.rectify')}</button>` : ''}</div>
      ${f && d.docs.length && st !== 'not_required' ? `<details><summary class="hint">${t('de.proof')}</summary><form class="row de-form" data-k="${x.kind}" data-p="${x.period}" data-a="proof" style="gap:6px;margin-top:6px"><select name="vault" style="flex:1;min-width:0">${d.docs.map((v) => `<option value="${v.id}">${esc(v.title)}</option>`).join('')}</select><button class="btn small ghost">${t('common.save')}</button></form></details>` : ''}
      ${f && f.events.length ? `<details><summary class="hint">${t('fa.history', { n: f.events.length })}${x.older ? ` · ${t('de.older', { n: x.older })}` : ''}</summary>${f.events.map((e) => `<p class="hint">${fmtMoment(e.at, getLang())} · ${t(`de.a.${e.event}`)}${e.data.ref || e.data.note ? ` · ${esc(e.data.ref || e.data.note)}` : ''}</p>`).join('')}</details>` : ''}</div>`; };
  return {
    html: `<p class="hint">${t('de.hint')}</p><div class="row" style="margin-bottom:12px"><div class="field" style="margin:0"><label>${t('sn.c.month')}</label><input type="month" id="de-m" value="${m}" min="2026-12" max="${cur}"></div></div>${d.list.filter((x) => !one || x.kind === one).map(card).join('')}${one ? `<p class="sc-foot"><a href="#/declaracoes/${m}">${t('sc.allfil')}</a></p>` : ''}`,
    mount(root, ctx) {
      root.querySelector('#de-m').onchange = (e) => { if (e.target.value) ctx.go(`declaracoes/${e.target.value}`); };
      const run = async (k, p, a, data, b) => { b.disabled = true; const r = await store.adminFilingAction(k, String(p).slice(0, 10), a, data).catch(() => null); if (r && r.ok) { ctx.refresh(tRaw('common.saved')); return; } b.disabled = false; notify(tRaw(r && ERR.includes(r.reason) ? `de.err.${r.reason}` : 'err.generic')); };
      root.querySelectorAll('[data-do]').forEach((b) => { b.onclick = () => { let note = null; if (b.dataset.ask) { note = window.prompt(b.dataset.ask); if (!note || !note.trim()) return; } run(b.dataset.k, b.dataset.p, b.dataset.do, note ? { note } : {}, b); }; });
      root.querySelectorAll('.de-form').forEach((f) => { f.onsubmit = (e) => { e.preventDefault(); const data = {}; let bad = false;
        Array.prototype.forEach.call(f.elements, (x) => { if (!x.name) return; if (x.name === 'cents') { const c = money(x.value); if (c == null) bad = true; data.cents = String(c); } else data[x.name] = x.value.trim(); });
        if (bad) { notify(tRaw('de.err.values')); return; }
        run(f.dataset.k, f.dataset.p, f.dataset.a, data, f.querySelector('button')); }; });
    },
  };
}
