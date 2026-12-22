// Admin › Société › Facturation (v182, script 112). Une facture par établissement et par mois ; rien n'est émis d'ici :
// données à copier dans l'Emissor Nacional, puis dépôt du XML, contrôlé par la base.
import { t, tRaw, getLang } from '../i18n.js';
import { esc, cents, fmtDay, fmtMoment, notify, fmtTaxId, photoToJpeg } from '../util.js';
import * as store from '../store.js';
import { saveFile as saveFileV, saveText as saveTextV } from '../fileview.js';   // v208

const brl = (n) => cents(Number(n) || 0, 'BRL', getLang());
const ym = (d) => new Intl.DateTimeFormat(getLang() === 'pt' ? 'pt-BR' : 'fr-FR', { month: 'long', year: 'numeric', timeZone: 'UTC' }).format(new Date(`${String(d).slice(0, 7)}-15T12:00:00Z`));
const day = (d) => (d ? fmtDay(String(d).slice(0, 10), getLang()) : '');
const ERR = ['services', 'tax_id', 'month_open', 'status', 'note', 'values', 'not_nfse', 'xml', 'value', 'duplicate', 'invoice'];
const why = (r) => {
  if (!r) return tRaw('err.generic');
  if (r.reason === 'check' || r.reason === 'soft') return `${tRaw('fa.err.check')}\n${(r.problems || []).map((p) => `• ${tRaw(`fa.p.${p}`)}`).join('\n')}${r.read ? `\n\n${tRaw('fa.err.read', { n: r.read.number || '?', v: brl(r.read.cents), e: brl(r.expected) })}` : ''}`;
  return tRaw(ERR.includes(r.reason) ? `fa.err.${r.reason}` : 'err.generic');
};
const BADGE = { draft: '', ready: 'warn', sending: 'warn', uncertain: 'bad', rejected: 'bad', authorized: 'ok', cancel_pending: 'warn', cancelled: '', substituted: '' };
const prevMonth = () => { const d = new Date(); d.setUTCDate(1); d.setUTCMonth(d.getUTCMonth() - 1); return d.toISOString().slice(0, 7); };
// v253 : codes tels qu'ils sont affichés dans l'Emissor Nacional : 100202 → 10.02.02 ; 100202001 → 10.02.02.001.
const fmtCode = (c) => String(c).replace(/^(\d{2})(\d{2})(\d{2})(\d*)$/, (m, a, b, d, e) => [a, b, d, e].filter(Boolean).join('.'));
const SVC = { fee: 'fee', share: 'share', plan: 'plan', adjust: 'share' };
export function fileToData(file) {
  return new Promise((ok, ko) => { const r = new FileReader(); r.onload = () => ok({ name: file.name, type: file.type, data: r.result }); r.onerror = ko; r.readAsDataURL(file); });
}
export function saveFile(name, data) { saveFileV({ src: data, name }); }   // v208 : dans l'app
const saveText = (name, text) => saveTextV(text, name, 'application/xml');

export async function billingAdmin({ rest = [] }) {
  const sub = rest[0] === 'servicos' ? 'servicos' : '';
  const m = /^\d{4}-\d{2}$/.test(rest[0] || '') ? rest[0] : prevMonth() < '2026-12' ? '2026-12' : prevMonth();   // premier mois de Kombrio
  const d = await store.adminBilling(m, sub === '');
  if (!d) return { html: `<div class="card"><div class="notice warn">${t('fa.noscript')}</div></div>` };
  const nav = `<nav class="adm-in no-print"><a href="#/factures" class="${sub ? '' : 'on'}">${t('fa.t.list')}</a><a href="#/factures/servicos" class="${sub ? 'on' : ''}">${t('fa.t.services')}</a></nav>`;
  const v = sub ? services(d) : list(d, m);
  return { html: `${nav}${v.html}`, mount: v.mount };
}

function list(d, m) {
  const svc = Object.fromEntries(d.services.map((s) => [s.code, s]));
  const unval = d.services.filter((s) => !s.validated_at);
  const live = d.invoices.filter((i) => !['cancelled', 'substituted'].includes(i.status)); const old = d.invoices.filter((i) => ['cancelled', 'substituted'].includes(i.status));
  const sum = (st) => live.filter((i) => st.includes(i.status)).reduce((s, i) => s + Number(i.total), 0);
  const copy = (label, v) => (v ? `<li><span class="hint">${label}</span> <b>${esc(v)}</b> <button type="button" class="link-btn" data-copy="${esc(v)}">${t('docb.copy')}</button></li>` : `<li><span class="hint">${label}</span> <b class="bad-t">${t('admin.missing')}</b></li>`);
  const descr = (i) => `${i.lines.map((l) => `${(svc[SVC[l.kind]] || {}).desc_pt}${l.kind === 'adjust' ? ' (ajustes)' : ''}: R$ ${(l.cents / 100).toFixed(2).replace('.', ',')}`).join('; ')}. Competência ${m.slice(5)}/${m.slice(0, 4)}.`;
  const panel = (i) => { const all = (f) => [...new Set(i.lines.map((l) => f(svc[SVC[l.kind]] || {})).filter(Boolean))];
    const codes = all((s) => s.ctribnac); const nbs = all((s) => s.nbs);
    const mun = all((s) => (s.cmun && s.cmun.startsWith(s.ctribnac) ? s.cmun : ''));   // v253 : jamais un code municipal resté d'un ancien code national
    return `<div class="notice" style="margin:10px 0"><b>${t('fa.copy')}</b><a href="https://www.nfse.gov.br/EmissorNacional" target="_blank" rel="noopener">${t('ag.open')}</a><ul class="fa-copy">
      ${copy(t('fa.c.tax'), i.client.tax_id ? fmtTaxId(i.client.tax_id) : '')}${copy(t('fa.c.name'), i.client.name)}${copy(t('fa.c.email'), i.client.email)}${copy(t('fa.c.compet'), `${new Date(Date.UTC(Number(m.slice(0, 4)), Number(m.slice(5)), 0)).getUTCDate()}/${m.slice(5)}/${m.slice(0, 4)}`)}
      ${codes.map((c) => copy(t('fa.c.code'), fmtCode(c))).join('')}${mun.map((c) => copy(t('fa.c.mun'), fmtCode(c))).join('')}${nbs.map((c) => copy('NBS', c)).join('')}${codes.length > 1 || nbs.length > 1 || mun.length > 1 ? `<li class="bad-t">${t('fa.c.multi')}</li>` : ''}${copy(t('fa.c.desc'), descr(i))}${copy(t('fa.c.value'), (i.total / 100).toFixed(2).replace('.', ','))}</ul></div>`; };
  const act = (i, a, cls, ask) => `<button type="button" class="btn small ${cls}" data-act="${a}" data-id="${i.id}"${ask ? ` data-ask="${esc(tRaw(ask))}"` : ''}>${t(`fa.a.${a}`)}</button>`;
  const card = (i) => `<li id="inv-${i.num}"><div class="spread"><span><b>${esc(i.name)}</b> <span class="hint">nº ${i.num}</span></span><span><b>${brl(i.total)}</b> <span class="badge ${BADGE[i.status]}">${t(`fa.s.${i.status}`)}</span></span></div>
      <div class="hint">${i.lines.map((l) => `${t(`fa.k.${l.kind}`)} (${l.n}) ${brl(l.cents)}`).join(' · ')}</div>
      ${i.nfse ? `<div class="hint">NFS-e nº ${esc(i.nfse)} · ${day(i.issued)} · <a href="https://www.nfse.gov.br/ConsultaPublica/?chave=${esc(i.chave)}" target="_blank" rel="noopener">${t('fa.consult')}</a> <button type="button" class="link-btn" data-copy="${esc(i.chave)}">${t('fa.key')}</button></div>` : ''}${i.note ? `<div class="hint">${esc(i.note)}</div>` : ''}
      ${i.status === 'ready' ? panel(i) : ''}
      <div class="row" style="gap:6px;flex-wrap:wrap;margin-top:8px">${i.status === 'draft' || i.status === 'rejected' ? act(i, 'freeze', '') : ''}${['ready', 'rejected'].includes(i.status) ? act(i, 'unfreeze', 'ghost', 'fa.q.note') : ''}${['ready', 'uncertain'].includes(i.status) ? act(i, 'rejected', 'ghost', 'fa.q.reject') : ''}${i.status === 'ready' ? act(i, 'uncertain', 'ghost', 'fa.q.note') : ''}
        ${i.status === 'authorized' ? act(i, 'cancel_ask', 'ghost', 'fa.q.cancel') : ''}${i.status === 'cancel_pending' ? act(i, 'cancel_done', '', 'fa.q.proto') + act(i, 'cancel_undo', 'ghost', 'fa.q.note') : ''}${i.sha ? `<button type="button" class="btn small secondary" data-xml="${i.id}">XML</button>${i.pdf ? `<button type="button" class="btn small secondary" data-pdf="${i.id}">PDF</button>` : ''}` : ''}</div>
      ${['draft', 'ready', 'uncertain', 'rejected', 'authorized', 'cancel_pending'].includes(i.status) ? `<details class="pf-more"${i.status === 'ready' ? ' open' : ''}><summary>${t(['authorized', 'cancel_pending'].includes(i.status) ? 'fa.subst' : 'fa.xml')}</summary><form data-up="${i.id}" style="margin-top:8px"><div class="grid2"><div class="field"><label>XML</label><input type="file" name="xml" accept=".xml,text/xml,application/xml" required></div><div class="field"><label>${t('fa.pdf')}</label><input type="file" name="pdf" accept="application/pdf,image/*"></div></div><button class="btn small">${t('fa.send')}</button></form></details>` : ''}
      ${i.events.length ? `<details><summary class="hint">${t('fa.history', { n: i.events.length })}</summary>${i.events.map((e) => `<p class="hint">${fmtMoment(e.at, getLang())} · ${t(`fa.e.${e.event}`)}${e.data && (e.data.note || e.data.number) ? ` · ${esc(e.data.note || e.data.number)}` : ''}</p>`).join('')}</details>` : ''}</li>`;
  return {
    html: `${unval.length ? `<div class="notice warn">${t('fa.unval', { n: unval.length })} <a href="#/factures/servicos">${t('ag.open')}</a></div>` : ''}${d.cnpj ? '' : `<div class="notice warn">${t('fa.nocnpj')}</div>`}
      <div class="row" style="align-items:flex-end;gap:8px;margin-bottom:12px"><div class="field" style="margin:0"><label>${t('sn.c.month')}</label><input type="month" id="fa-m" value="${m}" min="${String(d.from).slice(0, 7)}" max="${new Date().toISOString().slice(0, 7)}"></div></div>
      <div class="stats"><div class="stat"><b>${brl(sum(['draft']))}</b><span>${t('fa.st.draft')}</span></div><div class="stat"><b>${brl(sum(['ready', 'sending', 'uncertain', 'rejected']))}</b><span>${t('fa.st.ready')}</span></div><div class="stat"><b>${brl(sum(['authorized', 'cancel_pending']))}</b><span>${t('fa.st.done')}</span></div></div>
      <div class="card"><h2>${ym(m)}</h2><p class="hint">${t('fa.hint')}</p>${live.length ? `<ul class="list">${live.map(card).join('')}</ul>` : `<p class="hint">${t('fa.none')}</p>`}${Number(d.waiting) ? `<div class="notice">${t('fa.waiting', { v: brl(d.waiting) })}</div>` : ''}</div>
      ${old.length ? `<details class="card"><summary><b>${t('fa.old', { n: old.length })}</b></summary><ul class="list">${old.map(card).join('')}</ul></details>` : ''}`,
    mount(root, ctx) {
      root.querySelector('#fa-m').onchange = (e) => { if (e.target.value) ctx.go(`factures/${e.target.value}`); };
      root.querySelectorAll('[data-copy]').forEach((b) => { b.onclick = async () => { try { await navigator.clipboard.writeText(b.dataset.copy); notify(tRaw('docb.copied')); } catch (e) { window.prompt('', b.dataset.copy); } }; });
      root.querySelectorAll('[data-act]').forEach((b) => { b.onclick = async () => {
        let note = null;
        if (b.dataset.ask) { note = window.prompt(b.dataset.ask); if (!note || !note.trim()) return; }
        b.disabled = true;
        const r = await store.adminInvoiceAction(b.dataset.id, b.dataset.act, note).catch(() => null);
        if (r && r.ok) ctx.refresh(tRaw('common.saved')); else { b.disabled = false; notify(why(r)); }
      }; });
      root.querySelectorAll('[data-up]').forEach((f) => { f.onsubmit = async (e) => {
        e.preventDefault(); const x = f.elements; const b = f.querySelector('button'); const pf = x.pdf.files[0];
        if (pf && pf.size > 2000000 && !pf.type.startsWith('image/')) { notify(tRaw('nf.err.big')); return; }
        b.disabled = true;
        try {
          const text = (await x.xml.files[0].text()).replace(/^﻿/, '');
          const pdf = !pf ? null : pf.type.startsWith('image/') ? { name: pf.name, type: 'image/jpeg', data: await photoToJpeg(pf, 1600, 0.8) } : await fileToData(pf);
          let r = await store.adminInvoiceXml(f.dataset.up, text, pdf, null);
          if (r && r.reason === 'soft') { const n = window.prompt(`${why(r)}\n\n${tRaw('fa.q.soft')}`); if (!n || n.trim().length < 5) { b.disabled = false; return; } r = await store.adminInvoiceXml(f.dataset.up, text, pdf, n.trim()); }
          if (r && r.ok) { ctx.refresh(tRaw('fa.ok', { n: r.number })); return; }
          window.alert(why(r));
        } catch (err) { notify(tRaw('err.generic')); }
        b.disabled = false;
      }; });
      const dl = (id, k) => async () => { const r = await store.adminInvoiceFile(id).catch(() => null); if (!r) { notify(tRaw('err.generic')); return; } if (k === 'xml') saveText(r.name, r.xml); else if (r.pdf) saveFile(r.name.replace(/\.xml$/, '.pdf'), r.pdf.data); };
      root.querySelectorAll('[data-xml]').forEach((b) => { b.onclick = dl(b.dataset.xml, 'xml'); });
      root.querySelectorAll('[data-pdf]').forEach((b) => { b.onclick = dl(b.dataset.pdf, 'pdf'); });
    },
  };
}

function services(d) {
  return {
    html: `<p class="hint">${t('fa.sv.hint')}</p>${d.services.map((s) => `<form class="card" data-sv="${s.code}"><div class="spread"><h2 style="margin:0">${t(`fa.k.${s.code}`)}</h2><span class="badge ${s.validated_at ? 'ok' : 'warn'}">${s.validated_at ? t('fa.sv.ok', { d: day(s.validated_at) }) : t('fa.sv.no')}</span></div>
      <div class="field"><label>${t('fa.sv.desc')}</label><input name="desc" required maxlength="300" value="${esc(s.desc_pt)}"></div><div class="grid2"><div class="field"><label>${t('fa.sv.code')}</label><input name="ct" inputmode="numeric" pattern="[0-9]{6}" maxlength="6" value="${esc(s.ctribnac || '')}" placeholder="000000"></div><div class="field"><label>NBS</label><input name="nbs" maxlength="20" value="${esc(s.nbs || '')}"></div>
      <div class="field"><label>${t('fa.sv.trib')}</label><input name="tr" maxlength="80" value="${esc(s.tributos || '')}"></div><div class="field"><label>${t('fa.sv.note')}</label><input name="note" maxlength="300" value="${esc(s.note || '')}"></div></div>
      <label class="row" style="gap:8px;align-items:center;font-weight:400"><input type="checkbox" name="ok" style="width:auto"${s.validated_at ? ' checked' : ''}> ${t('fa.sv.valid')}</label><button class="btn small" style="margin-top:10px">${t('common.save')}</button></form>`).join('')}`,
    mount(root, ctx) {
      root.querySelectorAll('[data-sv]').forEach((f) => { f.onsubmit = async (e) => {
        e.preventDefault(); const x = f.elements;
        if (x.ok.checked && !window.confirm(tRaw('fa.sv.q'))) return;
        const r = await store.adminFiscalService({ code: f.dataset.sv, desc: x.desc.value, ct: x.ct.value.trim(), nbs: x.nbs.value, tr: x.tr.value, note: x.note.value, ok: x.ok.checked }).catch(() => null);
        if (r && r.ok) ctx.refresh(tRaw('common.saved')); else notify(tRaw('fa.sv.err'));
      }; });
    },
  };
}
