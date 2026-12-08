// v206 (script 129) : Admin › Argent › Relevé du mois de Kombrio. Même mise en page A4 que les relevés des guides et
// des établissements (PDF par l'impression, Excel). Comptes de test comptés à part. Interrupteurs des e-mails du 2 du mois.
import { t, tRaw, getLang } from '../i18n.js';
import { esc, cents, fmtDay, fmtMoment, notify } from '../util.js';
import * as store from '../store.js';
import { tip } from './shared.js';
import { sheet, kpis, table, bar, mountBar, monthName, lastMonthsList, okMonth, nowMonth, M } from './statements.js';

const brl = (n) => cents(Number(n) || 0, 'BRL', getLang());
const pct = (a, b) => (b ? `${Math.round((a / b) * 100)} %` : '—');

export async function releveAdmin({ rest = [] }) {
  const lang = getLang(); const m = okMonth(rest[0]) || nowMonth();
  const [d, mails] = await Promise.all([store.adminMonthStatement(m), store.adminAutoMails()]);
  if (!d) return { html: `<div class="card"><div class="notice warn">${t('kr.noscript')}</div></div>` };
  const A = d.activity || {}, I = d.money_in || {}, O = d.money_out || {}, R = d.result || {}, B = d.bank || {}, P = d.position || {}, PL = d.plans || {};
  const res = (R.revenue || 0) - (R.expenses || 0);
  const code = `KB-K-${m}`;
  const kv = (rows) => table([[t('kr.what')], [t('kr.value'), 1]], rows);
  const body = kpis([[t('kr.k.sales'), brl(A.sales), t('kr.k.visits', { n: A.visits || 0 })], [t('kr.k.com'), brl(A.commission), t('kr.k.rate', { p: pct(A.commission, A.sales) })],
    [t('kr.k.in'), brl(I.cents), t('kr.k.pay', { n: I.n || 0 })], [t('kr.k.res'), brl(res), t(res >= 0 ? 'kr.k.profit' : 'kr.k.loss'), 1]])
    + `<div class="st-two"><div><h2>${t('kr.act')}</h2>${kv([[t('kr.a.visits'), String(A.visits || 0)], [t('kr.a.people'), String(A.people || 0)], [t('kr.a.present'), String(A.present || 0)],
        [t('kr.a.stays'), String(d.stays || 0)], [t('kr.a.guides'), String(A.guides || 0)], [t('kr.a.partners'), String(A.partners || 0)],
        [t('kr.a.newg'), String(d.new_guides || 0)], [t('kr.a.newp'), String(d.new_partners || 0)], [t('kr.a.waiting'), String(A.waiting || 0)], [t('kr.a.disputed'), String(A.disputed || 0)]])}</div>
      <div><h2>${t('kr.money')}</h2>${kv([[t('kr.m.in'), brl(I.cents)], [t('kr.m.asaas'), brl(I.asaas)], [t('kr.m.plans', { n: PL.n || 0 }), brl(PL.cents)],
        [t('kr.m.out', { n: O.n || 0 }), brl(O.gross)], [t('kr.m.inss'), brl(O.inss)], [t('kr.m.irrf'), brl(O.irrf)], [`<b>${t('kr.m.net')}</b>`, `<b>${brl(O.net)}</b>`]])}</div></div>`
    + `<div class="st-two"><div><h2>${t('kr.res')}</h2>${(R.lines || []).length ? table([[t('kr.acc')], [t('kr.value'), 1]], (R.lines || []).map((l) => [`${esc(l.code)} · ${esc(lang === 'fr' ? l.fr : l.pt)}`, `${l.kind === 'despesa' ? '− ' : ''}${brl(l.cents)}`]), [`<b>${t('kr.res.total')}</b>`, `<b>${brl(res)}</b>`]) : `<p class="hint">${t('kr.res.none')}</p>`}</div>
      <div><h2>${t('kr.bank')}</h2>${kv([[t('kr.b.in'), brl(B.in)], [t('kr.b.out'), brl(B.out)], [t('kr.b.lines'), String(B.lines || 0)], [t('kr.b.pending'), String(B.pending || 0)],
        [t('kr.b.balance', { at: B.balance_at ? fmtMoment(B.balance_at, lang) : '—' }), B.balance == null ? '—' : brl(B.balance)]])}
      <h2>${t('kr.pos')}</h2>${kv([[t('kr.p.owed'), brl(P.owed_guides)], [t('kr.p.recv'), brl(P.to_receive)], [t('kr.p.late'), String(P.late_partners || 0)]])}</div></div>`
    + `<h2>${t('kr.byp')}</h2>${(d.by_partner || []).length ? table([[t('kr.c.partner')], [t('kr.c.visits'), 1], [t('kr.c.sales'), 1], [t('kr.c.com'), 1], [t('kr.c.paid'), 1], [t('kr.c.topay'), 1]],
        d.by_partner.map((x) => [esc(x.name), String(x.visits), brl(x.sales), brl(x.commission), brl(x.paid), x.topay ? `<b>${brl(x.topay)}</b>` : '—'])) : `<p class="hint">${t('kr.none')}</p>`}`
    + `<h2>${t('kr.byg')}</h2>${(d.by_guide || []).length ? table([[t('kr.c.guide')], [t('kr.c.visits'), 1], [t('kr.c.share'), 1], [t('kr.c.gpaid'), 1]],
        d.by_guide.map((x) => [`${esc(x.name)} <span class="hint">${esc(x.code || '')}</span>`, String(x.visits), brl(x.share), brl(x.paid)])) : `<p class="hint">${t('kr.none')}</p>`}`
    + `<p class="st-note">${t('kr.note', { v: d.tests?.visits || 0, p: d.tests?.payments || 0, o: d.tests?.payouts || 0 })}</p>`;
  const sw = (k) => `<label class="spread" style="gap:10px;padding:8px 0;border-top:1px solid var(--line)"><span><b>${t(`kr.mail.${k}`)}</b><span class="hint" style="display:block">${t(`kr.mail.${k}.d`)}</span></span>
      <input type="checkbox" data-mail="${k}"${mails && mails[k] ? ' checked' : ''} style="width:24px;height:24px"></label>`;
  const mailsCard = mails ? `<div class="card no-print"><h2>${t('kr.mails')}${tip('kr.mails.tip')}</h2>${sw('releve_partner')}${sw('releve_admin')}</div>` : '';
  const sheets = [
    [tRaw('kr.x.sum'), [[tRaw('kr.what'), tRaw('kr.value')], [tRaw('kr.k.sales'), M(A.sales)], [tRaw('kr.k.com'), M(A.commission)], [tRaw('kr.m.in'), M(I.cents)], [tRaw('kr.m.plans', { n: PL.n || 0 }), M(PL.cents)],
      [tRaw('kr.m.out', { n: O.n || 0 }), M(O.gross)], [tRaw('kr.m.inss'), M(O.inss)], [tRaw('kr.m.irrf'), M(O.irrf)], [tRaw('kr.m.net'), M(O.net)], [tRaw('kr.res.total'), M(res)],
      [tRaw('kr.b.in'), M(B.in)], [tRaw('kr.b.out'), M(B.out)], [tRaw('kr.p.owed'), M(P.owed_guides)], [tRaw('kr.p.recv'), M(P.to_receive)],
      [tRaw('kr.a.visits'), A.visits || 0], [tRaw('kr.a.people'), A.people || 0], [tRaw('kr.a.stays'), d.stays || 0], [tRaw('kr.a.guides'), A.guides || 0], [tRaw('kr.a.partners'), A.partners || 0]]],
    [tRaw('kr.byp'), [[tRaw('kr.c.partner'), tRaw('kr.c.visits'), tRaw('kr.c.sales'), tRaw('kr.c.com'), tRaw('kr.c.paid'), tRaw('kr.c.topay')], ...(d.by_partner || []).map((x) => [x.name, x.visits, M(x.sales), M(x.commission), M(x.paid), M(x.topay)])]],
    [tRaw('kr.byg'), [[tRaw('kr.c.guide'), 'Code', tRaw('kr.c.visits'), tRaw('kr.c.share'), tRaw('kr.c.gpaid')], ...(d.by_guide || []).map((x) => [x.name, x.code || '', x.visits, M(x.share), M(x.paid)])]],
    [tRaw('kr.res'), [[tRaw('kr.acc'), tRaw('kr.value')], ...(R.lines || []).map((l) => [`${l.code} · ${lang === 'fr' ? l.fr : l.pt}`, M(l.kind === 'despesa' ? -l.cents : l.cents)])]],
  ];
  return {
    html: `${bar(lastMonthsList(), m, true)}${sheet(t('kr.title'), esc(monthName(m, lang)), code, 'KOMBRIO LTDA<br>CNPJ 70.426.203/0001-20', body)}${mailsCard}`,
    mount(root, ctx) {
      mountBar(root, ctx, 'releve', code, sheets);
      root.querySelectorAll('[data-mail]').forEach((x) => { x.onchange = async () => {
        x.disabled = true;
        const r = await store.adminAutoMailSet(x.dataset.mail, x.checked).catch(() => null);
        x.disabled = false;
        if (r && r.ok) notify(tRaw(x.checked ? 'kr.mail.on' : 'kr.mail.off')); else { x.checked = !x.checked; notify(tRaw('err.generic')); }
      }; });
    },
  };
}
