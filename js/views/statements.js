// v171 : relevés à télécharger (PDF par l'impression, Excel) — partenaire, guide, dossier du comptable. Même mise en page A4.
// Jamais de CPF ni de clé Pix ; pas de client dans le relevé du guide ni dans le dossier du comptable.
import { t, tRaw, getLang } from '../i18n.js';
import { pagePdf, pdfButton } from '../pdf.js';   // v241 : vrais PDF (l'impression ne marche pas dans l'app iPhone)
import { esc, cents, fmtDay, fmtDayShort, fmtTaxId, notify, locale } from '../util.js';
import * as store from '../store.js';
import { LOGO_K } from '../icons.js';
import { saveFile } from '../fileview.js';   // v208

const XLSX_URL = new URL('../vendor/xlsx-0.20.3.full.min.js', import.meta.url).href;   // v251 : copie dans le dépôt
const loadXlsx = () => new Promise((ok, ko) => {
  if (window.XLSX) { ok(window.XLSX); return; }
  const el = document.createElement('script'); el.src = XLSX_URL;
  el.onload = () => (window.XLSX ? ok(window.XLSX) : ko(new Error('xlsx'))); el.onerror = ko; document.head.appendChild(el);
});
const monthName = (ym, lang) => { const s = new Intl.DateTimeFormat(locale(lang), { month: 'long', year: 'numeric', timeZone: 'UTC' }).format(new Date(`${ym}-15T12:00:00Z`)); return s[0].toUpperCase() + s.slice(1); };
const nowMonth = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo', year: 'numeric', month: '2-digit' }).format(new Date()).slice(0, 7);
const lastMonthsList = (n = 13) => { const [y, m] = nowMonth().split('-').map(Number); return Array.from({ length: n }, (_, k) => { const d = new Date(Date.UTC(y, m - 1 - k, 15)); return d.toISOString().slice(0, 7); }); };
const okMonth = (m) => (/^\d{4}-(0[1-9]|1[0-2])$/.test(m || '') ? m : null);
const short = (d, lang) => (d ? fmtDayShort(String(d).slice(0, 10), lang) : '');   // v254 : « 27/12 », sinon la dernière colonne sortait de la page

// Tableau : cols = [[titre, alignéDroite]], rows = [[html]], total = [html]
const table = (cols, rows, total) => `<div class="table-wrap"><table class="st-t"><thead><tr>${cols.map(([h, r]) => `<th${r ? ' class="r"' : ''}>${h}</th>`).join('')}</tr></thead><tbody>${rows.map((x) => `<tr>${x.map((v, i) => `<td${cols[i][1] ? ' class="r"' : ''}>${v}</td>`).join('')}</tr>`).join('')}${total ? `<tr class="st-tot">${total.map((v, i) => `<td${cols[i][1] ? ' class="r"' : ''}>${v}</td>`).join('')}</tr>` : ''}</tbody></table></div>`;
const kpis = (l) => `<div class="st-kp">${l.map(([a, b, d, hi]) => `<div${hi ? ' class="hi"' : ''}><span>${a}</span><b>${b}</b><em>${d || ''}</em></div>`).join('')}</div>`;
const sheet = (title, sub, code, who, body) => `<section class="st-sheet"><div class="st-head"><div><span class="st-logo">${LOGO_K}kombrio</span><h1>${title}</h1><p>${sub}</p></div>
  <div class="st-id"><b>${esc(code)}</b><span>${t('st.issued', { date: fmtDay(new Date().toISOString().slice(0, 10), getLang()) })}</span><span>${who}</span></div></div>${body}
  <div class="st-foot"><span>kombrio.com.br · contato@kombrio.com.br</span><span>${esc(code)}</span></div></section>`;
const bar = (months, m, xls, extra = '') => `<div class="card no-print stm-bar"><select id="st-m" aria-label="${esc(tRaw('st.month'))}">${months.map((x) => `<option value="${x}"${x === m ? ' selected' : ''}>${esc(monthName(x, getLang()))}</option>`).join('')}</select>
  <button type="button" class="btn" id="st-pdf">${t('st.pdf')}</button>${xls ? `<button type="button" class="btn secondary" id="st-xls">${t('st.xls')}</button>` : `<span class="hint">🔒 ${t('st.xls')} · ${t('plan.profissional')}</span>`}${extra}</div>`;
// Nom du fichier PDF proposé par le navigateur = titre de la page.
function mountBar(root, ctx, base, code, sheets) {
  root.querySelector('#st-m').onchange = (e) => ctx.go(`${base}/${e.target.value}`);
  root.querySelector('#st-pdf').onclick = (e) => pdfButton(e.currentTarget, () => pagePdf(root), `${code || 'kombrio'}.pdf`);   // v241
  const x = root.querySelector('#st-xls');
  if (x) x.onclick = async () => {
    x.disabled = true;
    try {
      const X = await loadXlsx(); const wb = X.utils.book_new();
      sheets.forEach(([name, rows]) => {
        const ws = X.utils.aoa_to_sheet(rows.map((r) => r.map((v) => (v && v.c !== undefined ? v.c / 100 : v == null ? '' : v))));
        rows.forEach((r, i) => r.forEach((v, j) => { if (v && v.c !== undefined) { const cell = ws[X.utils.encode_cell({ r: i, c: j })]; if (cell) cell.z = '#,##0.00'; } }));
        ws['!cols'] = (rows[0] || []).map((_, j) => ({ wch: Math.min(40, Math.max(10, ...rows.map((r) => String(r[j] && r[j].c !== undefined ? r[j].c / 100 : r[j] ?? '').length + 2))) }));
        X.utils.book_append_sheet(wb, ws, name.replace(/[\\/?*[\]:]/g, ' ').slice(0, 31));
      });
      await saveFile({ blob: new Blob([X.write(wb, { bookType: 'xlsx', type: 'array' })], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }), name: `${code}.xlsx` });   // v208
    } catch { notify(tRaw('err.generic')); }
    x.disabled = false;
  };
}
const M = (c) => ({ c: Number(c) || 0 });
const kind = (mode) => `<span class="st-b ${mode === 2 ? 'g' : 's'}">${t(mode === 2 ? 'st.present' : 'st.qr')}</span>`;
const backLink = (href) => `<a class="ios-back no-print" href="${href}"><span aria-hidden="true">‹</span> ${t('common.back')}</a>`;

/* ---------- Partenaire ---------- */
export async function partnerStatementView(space, month) {
  const lang = getLang(), key = space.key, m = okMonth(month) || nowMonth();
  const d = await store.monthStatement(key, m).catch(() => null);
  const back = backLink(`#/p/${encodeURIComponent(key)}/config/relatorios`);
  if (!d) return { html: `${back}<div class="notice warn">${t('st.soon')}</div>` };
  const c = (n) => cents(Number(n) || 0, d.currency, lang), T = d.totals, code = `KB-A-${m}-${d.code}`;
  const st = (s) => t(`st.s.${{ received: 'paid', payout_pending: 'paid' }[s] || s}`);
  const lines = d.lines, cols = [[t('st.date')], [t('st.guide')], [t('st.type')], [t('st.sale'), 1], [t('st.com'), 1], [t('st.fee'), 1], [t('st.total'), 1], [t('st.status')]];
  const role = (l) => (l.role && l.role !== 'guide' ? ` <span class="hint">${t(`role.${l.role}`)}</span>` : '');
  const plans = d.plans || [];
  const body = kpis([[t('st.k.sales'), c(T.sales), t('st.k.visits', { n: T.visits, p: T.people })], [t('st.k.com'), c(T.commission), ''], [t('st.k.fee'), c(T.fee), t('st.k.fee.d')], [t('st.k.paid'), c(T.paid), T.topay || T.verifying ? t('st.k.left', { amount: c(Number(T.topay) + Number(T.verifying)) }) : t('st.k.allpaid'), 1]])
    + (d.pending ? `<div class="notice warn">${t('st.pending', { n: d.pending })}</div>` : '') + (d.disputed ? `<div class="notice warn">${t('st.disputed', { n: d.disputed })}</div>` : '')
    + `<h2>${t('st.visits')}</h2>` + (lines.length ? table(cols, lines.map((l) => [short(l.day, lang), `${l.child ? '↳ ' : ''}${esc(l.guide)}${role(l)}`, kind(l.mode), l.child ? '' : c(l.invoice), c(l.commission), l.fee ? c(l.fee) : '—', c(Number(l.commission) + Number(l.fee)), st(l.status)]),
      [t('st.total'), '', '', c(T.sales), c(T.commission), c(T.fee), c(T.due), '']) : `<p class="hint">${t('st.none')}</p>`)
    + `<div class="st-two"><div><h2>${t('st.pix')}</h2>${d.payments.length ? table([['Nº'], [t('st.date')], ['Pix'], [t('st.amount'), 1]], d.payments.map((y) => [y.num, short(y.date, lang), esc(String(y.ref || '').slice(-8)), `${c(y.month_part)}${Number(y.amount) !== Number(y.month_part) ? `<br><span class="hint">${t('st.of', { amount: c(y.amount) })}</span>` : ''}`]), [t('st.total'), '', '', c(d.payments.reduce((s, y) => s + Number(y.month_part), 0))]) : `<p class="hint">${t('st.none')}</p>`}</div>
      <div><h2>${t('st.plan')}</h2>${plans.length ? table([['Nº'], [t('st.planname')], [t('st.status')], [t('st.amount'), 1]], plans.map((i) => [i.num, t(`plan.${i.plan}`), t(i.status === 'paid' ? 'st.s.paid' : i.status === 'submitted' ? 'st.s.verifying' : 'st.s.declared'), c(i.amount)])) : `<p class="hint">${t('st.plan.none')}</p>`}</div></div>`
    + (d.adjustments.length ? `<h2>${t('st.adj')}</h2>${table([['Nº'], [t('st.reason')], [t('st.amount'), 1]], d.adjustments.map((a) => [a.num, esc(a.reason || ''), c(a.delta)]))}` : '')
    + `<p class="st-note">${t('st.note.p')}</p>`;
  const sheets = [[tRaw('st.visits'), [[tRaw('st.date'), tRaw('st.guide'), tRaw('st.type'), tRaw('st.sale'), tRaw('st.com'), tRaw('st.fee'), tRaw('st.total'), tRaw('st.status'), 'Pix nº'], ...lines.map((l) => [String(l.day), l.guide, tRaw(l.mode === 2 ? 'st.present' : 'st.qr'), l.child ? '' : M(l.invoice), M(l.commission), M(l.fee), M(Number(l.commission) + Number(l.fee)), tRaw(`st.s.${{ received: 'paid', payout_pending: 'paid' }[l.status] || l.status}`), l.payment || '']), [tRaw('st.total'), '', '', M(T.sales), M(T.commission), M(T.fee), M(T.due), '', '']]],
    ['Pix', [['Nº', tRaw('st.date'), 'Pix', tRaw('st.amount')], ...d.payments.map((y) => [y.num, String(y.date || '').slice(0, 10), y.ref || '', M(y.month_part)])]], [tRaw('st.plan'), [['Nº', tRaw('st.planname'), tRaw('st.amount')], ...plans.map((i) => [i.num, tRaw(`plan.${i.plan}`), M(i.amount)])]]];
  const base = `p/${key}/extrato`;
  return { html: `${back}${bar(lastMonthsList(), m, d.exports, `<a class="btn ghost" href="#/p/${encodeURIComponent(key)}/dossie/${m}">${t('st.dossier')}</a>`)}${sheet(t('st.title.p'), esc(monthName(m, lang)), code, `${esc(d.partner.name)}${d.partner.tax_id ? `<br>${esc(fmtTaxId(d.partner.tax_id))}` : ''}`, body)}`,
    mount(root, ctx) { mountBar(root, ctx, base, code, sheets); } };
}

/* ---------- Dossier du comptable (lien du comptable ou gérant) ---------- */
export async function dossierView(token, month, base, backHref) {
  const m = okMonth(month) || nowMonth();
  const d = await store.monthStatement(token, m).catch(() => null);
  if (!d) return { html: `${backLink(backHref)}<div class="notice warn">${t('st.soon')}</div>` };
  if (!d.pack) return { html: `${backLink(backHref)}<div class="card"><h2>${t('st.dossier')}</h2><p class="hint">🔒 ${t('lock.text', { plan: tRaw('plan.profissional') })}</p></div>` };
  const lang = getLang(), c = (n) => cents(Number(n) || 0, d.currency, lang), T = d.totals, code = `KB-C-${m}-${d.code}`, plans = (d.plans || []);
  const adjG = d.adjustments.reduce((s, a) => s + Number(a.guide || 0), 0), adjK = d.adjustments.reduce((s, a) => s + Number(a.kombrio || 0), 0);
  const rows1 = [[t('st.d.guides'), t('st.d.third'), d.doc ? esc(d.doc) : code.replace('KB-C', 'KB-A'), T.guide], [t('st.d.service'), 'Kombrio', d.nfse && d.nfse.number ? `NFS-e ${esc(d.nfse.number)}` : t('st.d.nfse.wait'), T.kombrio],
    ...(adjG || adjK ? [[t('st.adj'), t('st.d.third'), '', adjG + adjK]] : []), ...plans.map((i) => [`${t('st.d.sub')} ${t(`plan.${i.plan}`)}`, 'Kombrio', i.nfse ? `NFS-e ${esc(i.nfse)}` : t('st.d.nfse.wait'), i.amount])];
  const tot = rows1.reduce((s, r) => s + Number(r[3]), 0);
  const ver = d.payments.filter((y) => y.status === 'verified'), got = ver.reduce((s, y) => s + Number(y.month_part), 0), diff = Number(T.due) - Number(T.guide) - Number(T.kombrio), left = Number(T.due) - got;
  const pl = plans.reduce((s, i) => s + (i.status === 'paid' ? Number(i.amount) : 0), 0);
  const recon = [...d.payments.map((y) => [y.num, short(y.date, lang), esc(y.ref || ''), t('st.d.pix', { n: y.n }), y.month_part, y.status === 'verified' ? '✓' : t('st.s.verifying')]), ...plans.map((i) => [`P-${i.num}`, short(i.paid_at, lang), esc(i.ref || ''), t('st.d.sub'), i.amount, i.status === 'paid' ? '✓' : t('st.s.declared')])];
  const body = `<h2>1. ${t('st.d.1')}</h2>${table([[t('st.d.nature')], [t('st.d.who')], [t('st.d.doc')], [t('st.amount'), 1]], rows1.map((r) => [r[0], r[1], r[2], c(r[3])]), [t('st.total'), '', '', c(tot)])}
    <h2>2. ${t('st.d.2')}</h2>${d.guides.length ? table([[t('st.guide')], [t('st.d.code')], [t('st.k.n'), 1], [t('st.com'), 1], [t('st.d.gpart'), 1], [t('st.d.kpart'), 1]], d.guides.map((g) => [`${esc(g.name)}${g.role !== 'guide' ? ` <span class="hint">${t(`role.${g.role}`)}</span>` : ''}`, `<span class="st-code">${esc(g.code || '')}</span>`, g.n, c(g.commission), c(g.guide), c(g.kombrio)]), [t('st.total'), '', d.guides.reduce((s, g) => s + Number(g.n), 0), c(T.commission), c(T.guide), c(T.kombrio)]) : `<p class="hint">${t('st.none')}</p>`}
    <h2>3. ${t('st.d.3')}</h2>${recon.length ? table([['Nº'], [t('st.date')], ['Pix'], [t('st.d.content')], [t('st.amount'), 1], [t('st.d.check')]], recon.map((r) => [r[0], r[1], r[2], r[3], c(r[4]), r[5]])) : `<p class="hint">${t('st.none')}</p>`}
    <div class="st-check${diff || left ? ' warn' : ''}">${t('st.d.sum', { due: c(T.due), g: c(T.guide), k: c(T.kombrio), got: c(got + pl) })} ${left ? t('st.d.left', { amount: c(left) }) : ''} <b>${t('st.d.diff', { amount: c(diff) })}</b></div><p class="st-note">${t('st.note.c')}</p>`;
  const files = [...(d.nfse && d.nfse.file ? [`<button type="button" class="btn ghost small" id="st-nf">NFS-e ${esc(d.nfse.number)}</button>`] : []), ...(d.nfse && d.nfse.number ? [`<button type="button" class="btn ghost small" id="st-nfx">NFS-e ${esc(d.nfse.number)} · XML</button>`] : []), ...d.payments.filter((y) => y.receipt && !y.group).map((y) => `<button type="button" class="btn ghost small" data-rc="${esc(y.id)}" data-n="${y.num}">${t('st.receipt', { num: y.num })}</button>`)];
  const sheets = [[tRaw('st.d.1'), [[tRaw('st.d.nature'), tRaw('st.d.who'), tRaw('st.d.doc'), tRaw('st.amount')], ...rows1.map((r) => [r[0], r[1], r[2], M(r[3])]), [tRaw('st.total'), '', '', M(tot)]]],
    [tRaw('st.d.2'), [[tRaw('st.guide'), tRaw('st.d.code'), tRaw('st.k.n'), tRaw('st.com'), tRaw('st.d.gpart'), tRaw('st.d.kpart')], ...d.guides.map((g) => [g.name, g.code || '', Number(g.n), M(g.commission), M(g.guide), M(g.kombrio)]), [tRaw('st.total'), '', '', M(T.commission), M(T.guide), M(T.kombrio)]]],
    [tRaw('st.d.3'), [['Nº', tRaw('st.date'), 'Pix', tRaw('st.d.content'), tRaw('st.amount'), tRaw('st.d.check')], ...recon.map((r) => [r[0], r[1], r[2], r[3], M(r[4]), r[5]])]]];
  return { html: `${backLink(backHref)}${bar(lastMonthsList(), m, true)}${files.length ? `<div class="card no-print"><h2>${t('st.files')}</h2><div class="row" style="gap:6px;flex-wrap:wrap">${files.join('')}</div></div>` : ''}${sheet(t('st.dossier'), `${esc(monthName(m, lang))} · ${t('st.d.comp')}`, code, `${esc(d.partner.name)}${d.partner.tax_id ? `<br>${esc(fmtTaxId(d.partner.tax_id))}` : ''}`, body)}`,
    mount(root, ctx) {
      mountBar(root, ctx, base, code, sheets);
      const save = (f, name) => { if (!f || !f.data) { notify(tRaw('err.generic')); return; } saveFile({ src: f.data, name: f.name || `${name}.${/pdf/.test(f.type || '') ? 'pdf' : 'jpg'}` }); };   // v208
      const nfx = root.querySelector('#st-nfx'); if (nfx) nfx.onclick = async () => { const x = await store.partnerInvoiceXml(token, m); if (!x || !x.xml) { notify(tRaw('docb.noxml')); return; } save({ data: `data:application/xml;charset=utf-8,${encodeURIComponent(x.xml)}`, name: x.name, type: 'application/xml' }, x.name); };   // v182
      const nf = root.querySelector('#st-nf'); if (nf) nf.onclick = async () => save(await store.partnerNfseFile(token, m).catch(() => null), `nfse-${m}`);
      root.querySelectorAll('[data-rc]').forEach((b) => { b.onclick = async () => save(await store.statementReceipt(token, b.dataset.rc).catch(() => null), `pix-${b.dataset.n}`); });
    } };
}

/* ---------- Guide (et agence, Tour Company) ---------- */
export async function guideStatementView(me, city, month) {
  const lang = getLang();
  const [visits, partners, payouts, adjustments] = await Promise.all([store.listVisits({ guideId: me.id }), store.publicPartners(city.id), store.listPayouts(me.id), store.listAdjustments(me.id)]);
  const c = (n) => cents(Number(n) || 0, city.currency, lang);
  const dayOf = (iso) => new Intl.DateTimeFormat('en-CA', { timeZone: city.timezone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(iso));
  const list = visits.filter((v) => !['cancelled', 'zero'].includes(v.status) && v.declaredCents > 0);
  const m = okMonth(month) || nowMonth();
  const rows = list.filter((v) => dayOf(v.at).slice(0, 7) === m).sort((a, b) => (a.at < b.at ? -1 : 1));
  const pn = (id) => (partners.find((p) => p.id === id) || {}).name || '?';
  const cashed = (v) => ['received', 'payout_pending', 'paid'].includes(v.status);
  const share = (v) => (v.mode === 2 ? 1 : 1 - (v.platformShare != null ? v.platformShare : me.weeklyPayout ? 0.25 : 0.2));
  const mine = (v) => (cashed(v) ? v.guideCents : Math.round(v.declaredCents * share(v)));
  const kb = (v) => (v.mode === 2 ? 0 : v.declaredCents - mine(v));   // avec guide présent, les frais sont payés par l'établissement
  const live = rows.filter((v) => v.status !== 'disputed'), wait = live.filter((v) => !cashed(v)), got = live.filter(cashed);
  const sum = (l, f) => l.reduce((s, v) => s + (f(v) || 0), 0);
  const pos = payouts.filter((p) => p.status === 'paid' && (rows.some((v) => v.payoutId === p.id)));
  const code = `KB-G-${m}-${String(me.code || '').split('-').pop() || 'GUIA'}`;
  const st = (v) => t(`st.g.${v.status === 'paid' ? 'paid' : cashed(v) ? 'cashed' : v.status === 'disputed' ? 'disputed' : 'wait'}`);
  const adj = adjustments.filter((a) => dayOf(a.createdAt).slice(0, 7) === m);
  const body = kpis([[t('st.k.com'), c(sum(live, (v) => v.declaredCents)), t('st.k.gvisits', { n: live.length })], [t('st.mine'), c(sum(live, mine)), t('st.before')], [t('st.cashed'), c(sum(got, mine)), ''], [t('st.towait'), c(sum(wait, mine)), '', 1]])
    + `<h2>${t('st.visits')}</h2>${rows.length ? table([[t('st.date')], [t('st.place')], [t('st.type')], [t('st.com'), 1], ['Kombrio', 1], [t('st.mine'), 1], [t('st.status')]], rows.map((v) => [short(dayOf(v.at), lang), esc(pn(v.partnerId)), `${kind(v.mode)} ${Math.round(share(v) * 100)} %`, c(v.declaredCents), kb(v) ? c(kb(v)) : '—', c(mine(v)), st(v)]), [t('st.total'), '', '', c(sum(live, (v) => v.declaredCents)), c(sum(live, kb)), c(sum(live, mine)), '']) : `<p class="hint">${t('st.none')}</p>`}`
    + `<div class="st-two"><div><h2>${t('st.payouts')}</h2>${pos.length ? table([['Nº'], [t('st.date')], [t('st.gross'), 1], [t('st.held'), 1], [t('st.net'), 1]], pos.map((p) => [p.num, short(p.paidAt || p.at, lang), c(p.grossCents), p.inssCents + p.irrfCents ? c(p.inssCents + p.irrfCents) : '—', c(p.cents)])) : `<p class="hint">${t('st.payouts.none')}</p>`}${pos.length ? `<p class="hint">${t('st.payouts.hint')}</p>` : ''}</div>
      <div><h2>${t('st.waiting')}</h2>${wait.length ? table([[t('st.place')], [t('st.date')], [t('st.mine'), 1]], wait.map((v) => [esc(pn(v.partnerId)), short(dayOf(v.at), lang), c(mine(v))])) : `<p class="hint">${t('st.waiting.none')}</p>`}</div></div>`
    + (adj.length ? `<h2>${t('st.adj')}</h2>${table([['Nº'], [t('st.reason')], [t('st.mine'), 1]], adj.map((a) => [a.num, esc(a.reason || ''), c(a.guideDelta)]))}` : '') + `<p class="st-note">${t('st.note.g')}</p>`;
  const sheets = [[tRaw('st.visits'), [[tRaw('st.date'), tRaw('st.place'), tRaw('st.type'), '%', tRaw('st.com'), 'Kombrio', tRaw('st.mine'), tRaw('st.status')], ...rows.map((v) => [dayOf(v.at), pn(v.partnerId), tRaw(v.mode === 2 ? 'st.present' : 'st.qr'), Math.round(share(v) * 100), M(v.declaredCents), M(kb(v)), M(mine(v)), st(v)]), [tRaw('st.total'), '', '', '', M(sum(live, (v) => v.declaredCents)), M(sum(live, kb)), M(sum(live, mine)), '']]],
    [tRaw('st.payouts'), [['Nº', tRaw('st.date'), tRaw('st.gross'), 'INSS', 'IRRF', tRaw('st.net')], ...pos.map((p) => [p.num, String(p.paidAt || p.at).slice(0, 10), M(p.grossCents), M(p.inssCents), M(p.irrfCents), M(p.cents)])]]];
  return { html: `${backLink('#/')}${bar(lastMonthsList(), m, true)}${sheet(t('st.title.g'), esc(monthName(m, lang)), code, `${esc(me.badgeName || me.name)}<br>${esc(me.code || '')}`, body)}`,
    mount(root, ctx) { mountBar(root, ctx, 'releve', code, sheets); } };
}

// v206 : partagés avec le relevé Kombrio de l'Admin (admin-releve.js).
export { sheet, kpis, table, bar, mountBar, monthName, lastMonthsList, okMonth, nowMonth, M };
