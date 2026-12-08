// v169 : abonnement par Pix séparé — bloc « Plano » dans Pagar, page de paiement d'une mensualité (gérant), carte Admin.
import { t, tRaw, getLang } from '../i18n.js';
import { esc, cents, parseCents, fmtDay, fmtMoment, qrSvg, notify, pixPayload, pixKeyOf, photoToJpeg, readFileAsDataUrl } from '../util.js';
import { readReceiptImage } from '../receipt.js';
import * as store from '../store.js';

const monthLbl = (m, lang) => new Intl.DateTimeFormat(lang === 'fr' ? 'fr-FR' : 'pt-BR', { month: 'long', year: 'numeric', timeZone: 'UTC' }).format(new Date(`${String(m).slice(0, 7)}-15T12:00:00Z`));
const MAX = 2500000;

// Bloc « Plano » (seulement s'il y a une mensualité) : à payer, en vérification, historique.
export function planBlock(space, c, lang) {
  const list = space.invoices || [];
  if (!list.length) return '';
  const base = `#/p/${encodeURIComponent(space.key)}/plano`;
  const open = list.filter((i) => i.status === 'open'), wait = list.filter((i) => i.status === 'submitted'), paid = list.filter((i) => i.status === 'paid');
  return `<div class="card"><h2 style="margin:0 0 4px">${t('pp.title')}</h2><p class="hint">${t('pp.hint')}</p>
    ${open.map((i) => `<div class="spread" style="gap:12px;margin-top:8px"><span><b>${t(`plan.${i.plan}`)} · ${esc(monthLbl(i.month, lang))}</b><br><span class="hint">${t('pp.due', { date: fmtDay(i.due, lang) })}${i.note ? ` · ${esc(tRaw('pp.rejected', { note: i.note }))}` : ''}</span></span><b>${c(i.cents)}</b></div>
      <a class="btn block" style="margin-top:8px" href="${base}/${esc(i.id)}">${t('pp.pay', { amount: c(i.cents) })}</a>`).join('')}
    ${wait.map((i) => `<div class="spread" style="margin-top:8px"><span>${t(`plan.${i.plan}`)} · ${esc(monthLbl(i.month, lang))}</span><span class="badge warn">${t('pp.wait')}</span></div>`).join('')}
    ${paid.length ? `<details style="margin-top:8px"><summary>${t('pp.history', { n: paid.length })}</summary><ul class="list">${paid.map((i) => `<li class="spread"><span>${t('pp.num', { num: i.num })} · ${esc(monthLbl(i.month, lang))} · ${t(`plan.${i.plan}`)}<br><span class="hint">${t('pp.paid', { date: fmtDay(String(i.paid_at).slice(0, 10), lang) })}${i.nfse ? ` · NFS-e ${esc(i.nfse)}` : ''}</span></span><b>${c(i.cents)}</b></li>`).join('')}</ul></details>` : ''}</div>`;
}

export function planPayView(space, id, ctx) {
  const lang = getLang(), key = space.key, { city } = space;
  const c = (n) => cents(n, city.currency, lang);
  const back = `<a class="ios-back no-print" href="#/p/${encodeURIComponent(key)}/pagamentos"><span aria-hidden="true">‹</span> ${t('pd.tab.pagamentos')}</a>`;
  const inv = (space.invoices || []).find((i) => i.id === id && i.status === 'open');
  if (!inv) return { html: `${back}<div class="notice">${t('pp.none')}</div>` };
  const pixKey = pixKeyOf(city);
  const payload = pixKey ? pixPayload({ key: pixKey, amount: inv.cents / 100, txid: `KBP${inv.num}` }) : '';
  const d = inv.detail || {};
  return {
    html: `${back}<form id="pp"><div class="ios-head"><h1 class="ios-title">${t('pp.pay', { amount: c(inv.cents) })}</h1><p class="hint">${t('pp.sep')}</p></div>
      <div class="card"><div class="spread"><b>${t(`plan.${inv.plan}`)} · ${esc(monthLbl(inv.month, lang))}</b><b>${c(inv.cents)}</b></div>
        ${d.days && d.of && d.days < d.of ? `<p class="hint">${t('pp.prorata', { n: d.days, of: d.of, total: c(d.month_total) })}</p>` : ''}${d.credit ? `<p class="hint">${t('pp.credit', { amount: c(d.credit) })}</p>` : ''}
        <p class="hint">${t('pp.due', { date: fmtDay(inv.due, lang) })}</p></div>
      <div class="card"><h2>${t('pay.s1')}</h2>${pixKey ? `<div style="text-align:center"><div class="qr">${qrSvg(payload)}</div></div><button type="button" class="btn block" id="pp-copy">${t('partner.pay.copy')}</button>`
        : `<div class="notice">${t('partner.declare.payto')}<br><b>${t('partner.declare.payto.pending')}</b></div>`}</div>
      <div class="card"><h2>${t('pay.s2')}</h2><label class="btn ${pixKey ? 'secondary' : ''} block" for="pp-file">${t('pay.receipt.btn')}</label><input id="pp-file" type="file" accept="image/*,application/pdf" hidden>
        <div class="hint" id="pp-msg" style="margin-top:8px"></div>
        <details class="rs-more"><summary>${t('pay.more')}</summary><div class="field"><label for="pp-ref">${t('partner.pay.ref')}</label><input id="pp-ref" maxlength="64" placeholder="E2E…" autocapitalize="characters"></div></details>
        <button class="btn block" id="pp-send" hidden>${t('partner.pay.submit')}</button></div></form>`,
    mount(root, cx) {
      const $ = (s) => root.querySelector(s), msg = $('#pp-msg');
      if ($('#pp-copy')) $('#pp-copy').onclick = async () => { try { await navigator.clipboard.writeText(payload); $('#pp-copy').textContent = tRaw('partner.pay.copied'); } catch { prompt('', payload); } };
      const send = async () => {
        const file = $('#pp-file').files[0];
        if (!file) { notify(tRaw('partner.pay.err.receipt')); return; }
        if (!file.type.startsWith('image/') && file.size > MAX) { notify(tRaw('partner.declare.toobig')); return; }
        $('#pp-send').disabled = true; msg.className = 'hint'; msg.textContent = tRaw('pay.sending');
        try {
          const receipt = file.type.startsWith('image/') ? { name: file.name, type: 'image/jpeg', data: await photoToJpeg(file, 1400, 0.78) } : { name: file.name, type: file.type, data: await readFileAsDataUrl(file) };
          const r = await store.partnerInvoiceSubmit(key, inv.id, $('#pp-ref').value.trim(), receipt);
          if (!r || !r.ok) { $('#pp-send').disabled = false; $('#pp-send').hidden = false; msg.textContent = ''; notify(tRaw(r && ['duplicate', 'receipt'].includes(r.reason) ? `partner.pay.err.${r.reason}` : 'err.generic')); return; }
          cx.go(`p/${key}/pagamentos`, tRaw('pp.sent', { num: r.num }));
        } catch { $('#pp-send').disabled = false; $('#pp-send').hidden = false; msg.textContent = ''; notify(tRaw('err.generic')); }
      };
      $('#pp-file').onchange = async () => {
        const file = $('#pp-file').files[0];
        if (!file) return;
        const manual = (cls, text) => { msg.className = cls; msg.textContent = text; $('#pp-send').hidden = false; };
        if (!file.type.startsWith('image/')) { manual('hint', `${file.name} · ${tRaw('pay.check')}`); return; }
        msg.className = 'hint'; msg.textContent = tRaw('rc.reading');
        try {
          const r = await readReceiptImage(file);
          if (!r.e2e) { manual('notice warn', tRaw('rc.partner.noe2e')); return; }
          $('#pp-ref').value = r.e2e.e2e;
          if (r.amounts[0] != null && r.amounts[0] !== inv.cents) { manual('notice warn', tRaw('rc.amount.ko', { got: c(r.amounts[0]), want: c(inv.cents) })); return; }
          await send();
        } catch { manual('hint', tRaw('pay.check')); }
      };
      $('#pp').onsubmit = (e) => { e.preventDefault(); send(); };
    },
  };
}

// Admin › Offres : reçus d'abonnement à vérifier, à payer, historique.
export function adminInvoicesHtml(list, name, bankOf = () => '') {
  const lang = getLang(), cur = (n) => cents(n, 'BRL', lang);
  const sub = list.filter((i) => i.status === 'submitted'), open = list.filter((i) => i.status === 'open'), done = list.filter((i) => ['paid', 'cancelled'].includes(i.status)).slice(0, 40);
  const head = (i) => `<div class="spread"><b>${t('pp.num', { num: i.num })} · ${esc(name(i.payerId))} · ${t(`plan.${i.plan}`)}</b><b>${cur(i.cents)}</b></div><div class="hint">${esc(monthLbl(i.month, lang))} · ${t('pp.due', { date: fmtDay(i.due, lang) })}</div>`;
  const cancel = (i) => `<form class="row" data-inv-cancel="${esc(i.id)}" style="gap:6px;margin-top:6px"><input name="tx" placeholder="${esc(tRaw('admin.pay.reason'))}" style="flex:1"><button class="btn ghost small">${t('pp.a.cancel')}</button></form>`;
  return `<div class="card"><h2>${t('pp.a.title')}</h2><p class="hint">${t('pp.a.hint')}</p>
      ${sub.length ? `<ul class="list">${sub.map((i) => `<li>${head(i)}<div class="hint">${fmtMoment(i.submittedAt, lang)}${i.pixRef ? ` · Pix ${esc(i.pixRef)}` : ''}</div>
        ${bankOf(i.id)}
        ${i.receipt && i.receipt.data ? (String(i.receipt.type).startsWith('image/') ? `<img src="${esc(i.receipt.data)}" alt="" style="max-width:180px;margin:8px 0;border-radius:8px">` : `<a href="${esc(i.receipt.data)}" download="${esc(i.receipt.name || 'recibo')}">${esc(i.receipt.name || 'PDF')}</a>`) : ''}
        <form class="row" data-inv-ok="${esc(i.id)}" style="gap:6px;align-items:flex-end"><div class="field" style="margin:0"><label>${t('admin.pay.received')}</label><input name="cents" inputmode="numeric" data-money style="width:120px" placeholder="${(i.cents / 100).toFixed(2).replace('.', ',')}"></div>
          <div class="field" style="margin:0;flex:1"><label>${t('admin.pay.pixref')}</label><input name="tx" value="${esc(i.pixRef || '')}"></div><button class="btn small">${t('admin.pay.confirm')}</button></form>
        <form class="row" data-inv-no="${esc(i.id)}" style="gap:6px;margin-top:6px"><input name="tx" placeholder="${esc(tRaw('admin.pay.reason'))}" style="flex:1"><button class="btn ghost small">${t('admin.pay.reject')}</button></form></li>`).join('')}</ul>` : `<p class="hint">${t('pp.a.none')}</p>`}
      ${open.length ? `<details><summary>${t('pp.a.open', { n: open.length, total: cur(open.reduce((s, i) => s + i.cents, 0)) })}</summary><ul class="list">${open.map((i) => `<li>${head(i)}${cancel(i)}</li>`).join('')}</ul></details>` : ''}
      ${done.length ? `<details><summary>${t('pp.a.done', { n: done.length })}</summary><ul class="list">${done.map((i) => `<li>${head(i)}<div class="hint">${i.status === 'paid' ? t('pp.paid', { date: fmtDay(String(i.paidAt).slice(0, 10), lang) }) : `${t('pp.a.cancelled')} · ${esc(i.note || '')}`}</div>
        ${i.status === 'paid' ? `<form class="row" data-inv-nf="${esc(i.id)}" style="gap:6px"><input name="tx" placeholder="NFS-e" value="${esc(i.nfse)}" style="width:140px"><button class="btn ghost small">${t('common.save')}</button></form>` : ''}</li>`).join('')}</ul></details>` : ''}</div>`;
}
export function mountAdminInvoices(root, ctx, confirmPix = null) {   // v176 : contrôle avec le relevé, fourni par l'Admin
  const bind = (attr, action, withCents) => root.querySelectorAll(`[${attr}]`).forEach((f) => { f.onsubmit = async (e) => { e.preventDefault();
    const n = withCents ? parseCents(f.cents.value) : null;
    if (withCents && n == null) { notify(tRaw('admin.err.amount')); return; }
    let cancelled = false;
    const r = action === 'paid' && confirmPix ? await confirmPix((force) => store.adminInvoicePaidChecked(f.getAttribute(attr), n, f.tx.value.trim(), force)).then((x) => { cancelled = x === null; return x; }).catch(() => null)
      : await store.adminInvoiceDecide(f.getAttribute(attr), action, n, f.tx.value.trim()).catch(() => null);
    if (cancelled) return;
    if (r && r.ok) ctx.refresh(tRaw('common.saved'));
    else notify(tRaw(r && ['mismatch', 'motif', 'duplicate'].includes(r.reason) ? `pp.err.${r.reason}` : 'err.generic')); }; });
  bind('data-inv-ok', 'paid', true); bind('data-inv-no', 'reject'); bind('data-inv-cancel', 'cancel'); bind('data-inv-nf', 'nfse');
}
