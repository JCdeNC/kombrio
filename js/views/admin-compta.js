// Admin › Comptabilité (v152, script 087) : la comptabilité de Kombrio LTDA, tenue presque toute seule.
//   Tableau  : résultat du mois, DAS estimé, dettes à payer, contrôle banque, clôtures.
//   Banque   : relevé Inter (API) ou fichier OFX / CSV, rapprochement automatique, lignes « À classer », règles.
//   Journal  : livro diário, écriture manuelle (avec pièce jointe), capital, contre-écriture.
//   Rapports : balancete, razão, DRE, balanço, DAS, dettes, DEFIS, fichier de lançamentos, plan de comptes (CSV).
//   Réglages : date de départ, anexo du Simples, pró-labore, plan de comptes (codes de l'escritório).
// Les écritures automatiques viennent de la base (acc_sync, chaque nuit) : rien ici ne paie ni ne valide un virement.
import { t, tRaw, getLang } from '../i18n.js';
import { esc, cents, parseCents, fmtDay, fmtMoment, notify, readFileAsDataUrl } from '../util.js';
import * as store from '../store.js';
import { downloadText, openDataUrl } from './admin-inss.js';
import { accTable, toCsv } from './contador.js';

const SUBS = ['pilotage', 'tableau', 'frais', 'banque', 'journal', 'rapports', 'reglages'];   // v153 : pilotage + frais
const REPORTS = [['balancete', 'period'], ['razao', 'period'], ['dre', 'year'], ['balanco', 'date'], ['das', 'year'], ['dividas', 'date'],
  ['defis', 'year'], ['diario', 'period'], ['lancamentos', 'period'], ['plano', 'none']];
const MAX_FILE = 2000000;
const brl = (n) => cents(Number(n) || 0, 'BRL', getLang());
const today = () => new Date().toISOString().slice(0, 10);
const monthLabel = (m, lang) => { const x = new Intl.DateTimeFormat(lang === 'pt' ? 'pt-BR' : 'fr-FR', { month: 'long', year: 'numeric', timeZone: 'UTC' }).format(new Date(`${String(m).slice(0, 7)}-01T12:00:00Z`)); return x.charAt(0).toUpperCase() + x.slice(1); };
const accName = (a, lang) => (lang === 'fr' ? a.name_fr : a.name_pt) || a.name_pt;
const opt = (accounts, lang, cur = '', filter = () => true) => accounts.filter((a) => a.analytic && a.active && filter(a))
  .map((a) => `<option value="${esc(a.code)}"${a.code === cur ? ' selected' : ''}>${esc(a.code)} · ${esc(accName(a, lang))}</option>`).join('');
const sign = (n) => `<span class="${Number(n) < 0 ? 'bad-t' : ''}">${brl(n)}</span>`;
const fileOf = async (input) => {
  const f = input && input.files && input.files[0];
  if (!f) return null;
  if (f.size > MAX_FILE) throw new Error('file');
  return { name: f.name, type: f.type, data: await readFileAsDataUrl(f) };
};
const errKey = (r) => tRaw(`ac.err.${(r && r.reason) || 'x'}`) === `ac.err.${(r && r.reason) || 'x'}` ? tRaw('err.generic') : tRaw(`ac.err.${r.reason}`);

/* ---------- Relevé : fichiers OFX et CSV ---------- */
const toCentsLoose = (s) => {
  let x = String(s ?? '').replace(/[R$\s ]/g, '');
  if (!x) return null;
  if (x.includes(',') && x.includes('.')) x = x.lastIndexOf(',') > x.lastIndexOf('.') ? x.replace(/\./g, '').replace(',', '.') : x.replace(/,/g, '');
  else if (x.includes(',')) x = x.replace(',', '.');
  const n = Number(x);
  return Number.isFinite(n) ? Math.round(n * 100) : null;
};
const hash = (s) => { let h = 2166136261; for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); } return (h >>> 0).toString(36); };

export function parseOfx(text) {
  const tag = (blk, name) => { const m = blk.match(new RegExp(`<${name}>([^<\\r\\n]*)`, 'i')); return m ? m[1].trim() : ''; };
  const day = (s) => (/^\d{8}/.test(s) ? `${s.slice(0, 4)}-${s.slice(4, 6)}-${s.slice(6, 8)}` : null);
  const lines = text.split(/<STMTTRN>/i).slice(1).map((blk) => {
    const amount = toCentsLoose(tag(blk, 'TRNAMT'));
    const d = day(tag(blk, 'DTPOSTED'));
    const name = tag(blk, 'NAME'); const memo = tag(blk, 'MEMO');
    return { ext_id: `ofx-${tag(blk, 'FITID') || hash(`${d}|${amount}|${name}|${memo}`)}`, day: d, amount_cents: amount, kind: tag(blk, 'TRNTYPE'),
      title: name || memo, description: name && memo ? memo : '', counterpart: name };
  }).filter((l) => l.day && l.amount_cents);
  const bal = text.match(/<LEDGERBAL>[\s\S]*?<BALAMT>([^<\r\n]+)[\s\S]*?<DTASOF>(\d{8})/i);
  return { lines, balance: bal ? toCentsLoose(bal[1]) : null, balanceAt: bal ? `${bal[2].slice(0, 4)}-${bal[2].slice(4, 6)}-${bal[2].slice(6, 8)}T23:59:00-03:00` : null };
}

export function parseCsv(text) {
  const rows = text.replace(/^﻿/, '').split(/\r?\n/).filter((l) => l.trim());
  const sep = (rows.find((l) => /data/i.test(l)) || rows[0] || '').split(';').length > 2 ? ';' : ',';
  const split = (l) => { const out = []; let cur = ''; let q = false; for (const ch of l) { if (ch === '"') q = !q; else if (ch === sep && !q) { out.push(cur); cur = ''; } else cur += ch; } out.push(cur); return out.map((c) => c.trim()); };
  const hi = rows.findIndex((l) => /data/i.test(l) && /valor/i.test(l));
  if (hi < 0) return { lines: [], balance: null };
  const head = split(rows[hi]).map((h) => h.toLowerCase());
  const iD = head.findIndex((h) => h.startsWith('data'));
  const iV = head.findIndex((h) => h.startsWith('valor'));
  const iH = head.findIndex((h) => /hist|lan[cç]amento/.test(h) && !h.startsWith('data'));
  const iX = head.findIndex((h) => /descri/.test(h));
  const seen = {};
  const lines = rows.slice(hi + 1).map((l) => {
    const c = split(l);
    const m = (c[iD] || '').match(/^(\d{2})\/(\d{2})\/(\d{4})/);
    const d = m ? `${m[3]}-${m[2]}-${m[1]}` : (/^\d{4}-\d{2}-\d{2}/.test(c[iD] || '') ? c[iD].slice(0, 10) : null);
    const amount = toCentsLoose(c[iV]);
    const title = iH >= 0 ? c[iH] : ''; const desc = iX >= 0 ? c[iX] : '';
    const base = `${d}|${amount}|${title}|${desc}`;
    seen[base] = (seen[base] || 0) + 1;
    return { ext_id: `csv-${hash(base)}-${seen[base]}`, day: d, amount_cents: amount, title: title || desc, description: title ? desc : '', counterpart: desc || title };
  }).filter((l) => l.day && l.amount_cents);
  return { lines, balance: null };
}

/* ---------- Page ---------- */
export async function comptaAdmin(data) {
  const sub = SUBS.includes((data.rest || [])[0]) ? data.rest[0] : 'pilotage';
  const ov = await store.accOverview();
  const nav = `<nav class="tabs" style="margin-top:0">${SUBS.map((s) => `<a href="#/compta${s === 'pilotage' ? '' : `/${s}`}" class="${s === sub ? 'on' : ''}">${t(`ac.sub.${s}`)}${s === 'banque' && ov && ov.bank && ov.bank.pending ? `<span class="todo">${ov.bank.pending}</span>` : ''}</a>`).join('')}</nav>`;
  if (!ov) return { html: `<div class="card"><h2>${t('admin.tab.compta')}</h2><div class="notice">${t('ac.noscript')}</div></div>` };
  const lang = getLang();
  const accounts = await store.accAccounts();
  const view = await ({ pilotage, tableau, frais, banque, journal, rapports, reglages })[sub](ov, accounts, lang, (data.rest || []).slice(1));
  return {
    html: `<div class="card"><div class="spread"><h2 style="margin:0">${t('admin.tab.compta')}</h2>
        <span class="hint">${ov.last_sync ? t('ac.synced', { at: fmtMoment(ov.last_sync, lang) }) : ''}
          <button class="btn small ghost" id="ac-sync"${ov.start ? '' : ' disabled'}>${t('ac.sync')}</button></span></div>
        <p class="hint" style="margin:6px 0 0">${t('ac.hint')}</p></div>${nav}${view.html}`,
    mount(root, ctx) {
      root.querySelector('#ac-sync').onclick = async (e) => {
        e.target.disabled = true;
        try { const r = await store.accSync(); ctx.refresh(r && r.ok ? tRaw('ac.sync.done', { n: r.created, r: r.replaced, c: r.cancelled }) : errKey(r)); }
        catch { notify(tRaw('err.generic')); e.target.disabled = false; }
      };
      if (view.mount) view.mount(root, ctx);
    },
  };
}

/* ---------- Tableau ---------- */
function startForm(ov) {
  return `<div class="card"><h2>${t('ac.start.title')}</h2><p>${t('ac.start.hint')}</p>
    <form id="ac-start" class="row" style="gap:8px;align-items:flex-end;flex-wrap:wrap">
      <div class="field" style="margin:0"><label for="ac-st">${t('ac.start.date')}</label><input type="date" id="ac-st" required value="${esc(ov.cnpj_opened_on || '')}"></div>
      <button class="btn">${t('ac.start.go')}</button></form></div>`;
}

async function tableau(ov, accounts, lang) {
  if (!ov.start) return { html: startForm(ov), mount: mountStart };
  const das = ov.month.das || {};
  const b = ov.bank || {};
  const gap = b.balance_cents == null ? null : Number(b.balance_cents) - Number(b.books_cents);
  const div = ov.dividas || [];
  const closed = (ov.periods || []).filter((p) => p.closed_at);
  const lastClosed = closed[0];
  const yearToClose = lastClosed && String(lastClosed.month).slice(5, 7) === '12' && !(ov.years_closed || []).includes(Number(String(lastClosed.month).slice(0, 4)))
    ? Number(String(lastClosed.month).slice(0, 4)) : null;
  const html = `
    <div class="grid2">
      <div class="card"><h2>${t('ac.month', { m: monthLabel(today(), lang) })}</h2>
        <ul class="list">
          <li class="spread"><span>${t('ac.rev')}</span><b>${brl(ov.month.receita_cents)}</b></li>
          <li class="spread"><span>${t('ac.exp')}</span><b>${brl(ov.month.despesas_cents)}</b></li>
          <li class="spread"><span>${t('ac.res')}</span><b>${sign(ov.month.resultado_cents)}</b></li>
          ${ov.regime === 'simples' ? `<li class="spread"><span>${t('ac.das.est')}<br><span class="hint">${t('ac.das.detail', { anexo: esc(das.anexo || '—'), rate: das.aliquota_efetiva != null ? (Math.round(das.aliquota_efetiva * 10000) / 100).toLocaleString(lang === 'pt' ? 'pt-BR' : 'fr-FR') : '—', due: das.vencimento ? fmtDay(das.vencimento, lang) : '—' })}</span></span><b>${brl(das.das_cents)}</b></li>` : ''}
        </ul>
        <p class="hint">${t('ac.year', { y: today().slice(0, 4), rev: brl(ov.year.receita_cents), res: brl(ov.year.resultado_cents) })}</p></div>
      <div class="card"><h2>${t('ac.debts')}</h2>
        ${div.length ? `<ul class="list">${div.map((d) => `<li class="spread"><span>${esc(lang === 'fr' ? d.conta_nome_fr : d.conta_nome)}
            ${Number(d.vencido_cents) > 0 ? `<br><span class="badge bad">${t('ac.late', { v: brl(d.vencido_cents) })}</span>` : d.vencimento ? `<br><span class="hint">${t('ac.due', { d: fmtDay(d.vencimento, lang) })}</span>` : ''}</span>
            <span class="row" style="gap:6px"><b>${brl(d.saldo_cents)}</b>${/^2\.1\.(2|3)\./.test(d.conta) ? `<button class="btn small ghost" data-pay="${esc(d.conta)}" data-v="${esc(d.saldo_cents)}">${t('ac.pay')}</button>` : ''}</span></li>`).join('')}</ul>
          <p class="hint">${t('ac.debts.hint')}</p>` : `<p class="hint">${t('ac.debts.none')}</p>`}
        <form id="ac-pay" class="card" style="display:none;margin-top:8px"><input type="hidden" name="account">
          <p><b id="ac-pay-t"></b></p>
          <div class="grid2"><div class="field"><label>${t('ac.amount')}</label><input name="amount" inputmode="decimal" required></div>
            <div class="field"><label>${t('ac.date')}</label><input type="date" name="day" max="${today()}" value="${today()}" required></div>
            <div class="field"><label>${t('ac.ref')}</label><input name="doc" maxlength="60" placeholder="DARF / DAS nº"></div>
            <div class="field"><label>${t('ac.file')}</label><input type="file" name="file" accept="image/*,application/pdf"></div></div>
          <p class="hint">${t('ac.pay.hint')}</p><button class="btn">${t('ac.pay.save')}</button></form></div>
    </div>
    <div class="grid2">
      <div class="card"><h2>${t('ac.bank')}</h2>
        <ul class="list">
          <li class="spread"><span>${t('ac.bank.books')}</span><b>${brl(b.books_cents)}</b></li>
          <li class="spread"><span>${t('ac.bank.real')}${b.balance_at ? `<br><span class="hint">${esc(fmtMoment(b.balance_at, lang))}</span>` : ''}</span><b>${b.balance_cents == null ? '—' : brl(b.balance_cents)}</b></li>
          ${gap == null ? '' : `<li class="spread"><span>${t('ac.bank.gap')}</span>${gap === 0 ? `<span class="badge ok">${t('ac.bank.ok')}</span>` : `<b class="bad-t">${brl(gap)}</b>`}</li>`}
        </ul>
        ${b.pending ? `<div class="notice">${t('ac.bank.pending', { n: b.pending })} <a href="#/compta/banque">${t('ac.sub.banque')}</a></div>` : ''}
        ${(b.unmatched || []).length ? `<details><summary>${t('ac.bank.unmatched', { n: b.unmatched.length })}</summary><ul class="list">${b.unmatched.slice(0, 20).map((u) => `<li class="spread"><span>${esc(fmtDay(u.data, lang))} · ${esc(u.historico)}</span><b>${brl(u.valor_cents)}</b></li>`).join('')}</ul></details>` : ''}
        ${!b.lines ? `<p class="hint">${t('ac.bank.none')}</p>` : ''}
        ${Number(ov.suspense_cents) ? `<div class="notice bad">${t('ac.suspense', { v: brl(ov.suspense_cents) })}</div>` : ''}</div>
      <div class="card"><h2>${t('ac.close')}</h2>
        ${ov.next_close ? `<p>${t('ac.close.next', { m: monthLabel(ov.next_close, lang) })}</p><button class="btn" id="ac-close" data-m="${esc(ov.next_close)}">${t('ac.close.go', { m: monthLabel(ov.next_close, lang) })}</button>` : `<p class="hint">${t('ac.close.none')}</p>`}
        ${yearToClose ? `<p style="margin-top:10px"><button class="btn secondary" id="ac-year" data-y="${yearToClose}">${t('ac.year.go', { y: yearToClose })}</button></p>` : ''}
        ${closed.length ? `<ul class="list" style="margin-top:10px">${closed.slice(0, 12).map((p, i) => `<li class="spread"><span>✓ ${esc(monthLabel(p.month, lang))}<br><span class="hint">${t('ac.closed.on', { at: fmtMoment(p.closed_at, lang) })} · SHA ${esc(String(p.sha256 || '').slice(0, 8))}</span></span>
            ${i === 0 ? `<button class="btn small ghost" id="ac-reopen" data-m="${esc(p.month)}">${t('ac.reopen')}</button>` : ''}</li>`).join('')}</ul>` : ''}
        <p class="hint">${t('ac.close.hint')}</p></div>
    </div>`;
  return {
    html,
    mount(root, ctx) {
      const form = root.querySelector('#ac-pay');
      root.querySelectorAll('[data-pay]').forEach((bt) => { bt.onclick = () => {
        const a = accounts.find((x) => x.code === bt.dataset.pay);
        form.style.display = ''; form.account.value = bt.dataset.pay;
        root.querySelector('#ac-pay-t').textContent = tRaw('ac.pay.title', { a: a ? accName(a, lang) : bt.dataset.pay });
        form.amount.value = (Number(bt.dataset.v) / 100).toFixed(2).replace('.', ',');
        form.scrollIntoView({ behavior: 'smooth', block: 'center' });
      }; });
      form.onsubmit = async (e) => {
        e.preventDefault();
        const v = parseCents(form.amount.value); if (!v) { notify(tRaw('ac.err.amount')); return; }
        try {
          const file = await fileOf(form.file);
          const a = accounts.find((x) => x.code === form.account.value);
          const r = await store.accManual(form.day.value, `${tRaw('ac.pay.memo')} · ${a ? a.name_pt : form.account.value}`, form.doc.value.trim(),
            [{ a: form.account.value, c: v }, { a: '1.1.1.01', c: -v }], file);
          if (r && r.ok) ctx.refresh(tRaw('ac.saved')); else notify(errKey(r));
        } catch (err) { notify(tRaw(err.message === 'file' ? 'ac.err.file' : 'err.generic')); }
      };
      const close = root.querySelector('#ac-close');
      if (close) close.onclick = async () => {
        if (!window.confirm(tRaw('ac.close.q', { m: monthLabel(close.dataset.m, lang) }))) return;
        close.disabled = true;
        try {
          let r = await store.accCloseMonth(close.dataset.m);
          if (r && r.reason === 'pending' && window.confirm(tRaw('ac.close.pending', { n: r.count }))) r = await store.accCloseMonth(close.dataset.m, true);
          if (r && r.ok) ctx.refresh(tRaw('ac.close.done')); else { notify(errKey(r)); close.disabled = false; }
        } catch { notify(tRaw('err.generic')); close.disabled = false; }
      };
      const reopen = root.querySelector('#ac-reopen');
      if (reopen) reopen.onclick = async () => {
        const why = window.prompt(tRaw('ac.reopen.q'));
        if (!why || !why.trim()) return;
        try { const r = await store.accReopenMonth(reopen.dataset.m, why.trim()); if (r && r.ok) ctx.refresh(); else notify(errKey(r)); } catch { notify(tRaw('err.generic')); }
      };
      const year = root.querySelector('#ac-year');
      if (year) year.onclick = async () => {
        if (!window.confirm(tRaw('ac.year.q', { y: year.dataset.y }))) return;
        try { const r = await store.accCloseYear(Number(year.dataset.y)); if (r && r.ok) ctx.refresh(tRaw('ac.year.done', { v: brl(r.resultado_cents) })); else notify(errKey(r)); } catch { notify(tRaw('err.generic')); }
      };
    },
  };
}

function mountStart(root, ctx) {
  const f = root.querySelector('#ac-start');
  if (!f) return;
  f.onsubmit = async (e) => {
    e.preventDefault();
    try { const r = await store.accSettingsSave(root.querySelector('#ac-st').value, 'fator_r'); if (r && r.ok) ctx.refresh(tRaw('ac.saved')); else notify(errKey(r)); }
    catch { notify(tRaw('err.generic')); }
  };
}

/* ---------- Banque ---------- */
let bankFilter = 'pending';
const lineText = (l) => [l.counterpart, l.title, l.description].filter((x, i, a) => x && a.indexOf(x) === i).join(' · ');
const guessPattern = (l) => String(l.counterpart || l.title || '').toUpperCase().replace(/[^A-Z0-9 ]/g, ' ').replace(/\s+/g, ' ').trim().split(' ').slice(0, 2).join(' ');

async function banque(ov, accounts, lang) {
  if (!ov.start) return { html: startForm(ov), mount: mountStart };
  const [lines, rules] = await Promise.all([store.bankLines(bankFilter), store.bankRules()]);
  const st = (s) => `<span class="badge ${s === 'pending' ? 'warn' : s === 'ignored' ? '' : 'ok'}">${t(`ac.bl.${s}`)}</span>`;
  const name = (code) => { const a = accounts.find((x) => x.code === code); return a ? `${code} · ${accName(a, lang)}` : code; };
  const html = `
    <div class="card"><h2>${t('ac.bank.import')}</h2><p class="hint">${t('ac.bank.import.hint')}</p>
      <div class="row" style="gap:8px;flex-wrap:wrap;align-items:flex-end">
        <button class="btn" id="ac-inter">${t('ac.bank.inter')}</button>
        <label class="btn secondary" style="cursor:pointer">${t('ac.bank.file')}<input type="file" id="ac-file" accept=".ofx,.csv,.txt,text/csv" style="display:none"></label>
      </div>
      ${ov.bank.last_import ? `<p class="hint" style="margin-top:8px">${t('ac.bank.last', { at: fmtMoment(ov.bank.last_import, lang), o: esc(String(ov.bank.last_origin || '').toUpperCase()) })}</p>` : ''}</div>
    <div class="card"><div class="spread"><h2 style="margin:0">${t('ac.bank.lines')}</h2>
        <select id="ac-bf">${['pending', 'classified', 'matched', 'ignored', 'all'].map((s) => `<option value="${s}"${s === bankFilter ? ' selected' : ''}>${esc(tRaw(`ac.bl.f.${s}`))}</option>`).join('')}</select></div>
      ${lines.length ? `<ul class="list">${lines.map((l) => `<li><div class="spread"><span><b>${esc(fmtDay(l.day, lang))}</b> · ${esc(lineText(l)) || '—'} ${st(l.status)}</span><b class="${l.amount_cents < 0 ? 'bad-t' : ''}">${brl(l.amount_cents)}</b></div>
          ${l.status === 'matched' ? `<div class="hint">${t(`ac.match.${l.match_kind}`)}</div>` : ''}
          ${l.status === 'classified' ? `<div class="hint">→ ${esc(name(l.account))}${l.rule ? ` · ${t('ac.rule.by', { p: esc(l.rule) })}` : ''}${l.note ? ` · ${esc(l.note)}` : ''}
              ${l.closed ? '' : ` <a href="#" data-unclass="${esc(l.id)}">${t('ac.unclass')}</a>`}</div>` : ''}
          ${l.status === 'ignored' ? `<div class="hint">${esc(l.note || '')} <a href="#" data-unclass="${esc(l.id)}">${t('ac.unignore')}</a></div>` : ''}
          ${l.status === 'pending' ? `<form class="ac-cl row" data-id="${esc(l.id)}" style="gap:6px;flex-wrap:wrap;align-items:flex-end;margin-top:6px">
              <select name="account" required style="min-width:220px"><option value="">${t('ac.pick')}</option>${opt(accounts, lang, '', (a) => a.code !== '1.1.1.01')}</select>
              <input name="note" placeholder="${esc(tRaw('ac.note'))}" maxlength="300" style="flex:1;min-width:120px">
              <label class="hint" style="display:flex;gap:4px;align-items:center"><input type="checkbox" name="remember" checked>${t('ac.remember')}</label>
              <input name="rule" value="${esc(guessPattern(l))}" maxlength="80" style="max-width:150px" aria-label="${esc(tRaw('ac.rule'))}">
              <input type="file" name="file" accept="image/*,application/pdf" style="max-width:190px" aria-label="${esc(tRaw('ac.file'))}">
              <button class="btn small">${t('ac.classify')}</button>
              <button type="button" class="btn small ghost" data-ignore="${esc(l.id)}">${t('ac.ignore')}</button></form>` : ''}</li>`).join('')}</ul>`
    : `<p class="hint">${t(bankFilter === 'pending' ? 'ac.bank.allgood' : 'cl.empty')}</p>`}</div>
    <div class="card"><h2>${t('ac.rules')}</h2><p class="hint">${t('ac.rules.hint')}</p>
      ${rules.length ? `<ul class="list">${rules.map((r) => `<li class="spread"><span>« ${esc(r.pattern)} » ${r.direction === 'C' ? '↘' : r.direction === 'D' ? '↗' : ''} → ${esc(name(r.account))} <span class="hint">· ${t('ac.rule.uses', { n: r.uses })}</span></span>
          <button class="btn small ghost" data-rdel="${r.id}">${t('ac.del')}</button></li>`).join('')}</ul>` : ''}</div>`;
  return {
    html,
    mount(root, ctx) {
      root.querySelector('#ac-bf').onchange = (e) => { bankFilter = e.target.value; ctx.refresh(); };
      const done = (r) => ctx.refresh(r && r.ok ? tRaw('ac.bank.imported', { n: r.new, k: r.known, a: r.auto, p: r.pending }) : errKey(r));
      root.querySelector('#ac-inter').onclick = async (e) => {
        e.target.disabled = true;
        try {
          const r = await store.bankSyncInter();
          if (r && r.ok) done(r.result); else { notify(tRaw('ac.bank.inter.err', { e: (r && (r.error || r.step)) || '?' })); e.target.disabled = false; }
        } catch { notify(tRaw('ac.bank.inter.err', { e: 'inter' })); e.target.disabled = false; }
      };
      root.querySelector('#ac-file').onchange = async (e) => {
        const f = e.target.files[0]; if (!f) return;
        try {
          const text = await f.text();
          const p = /<OFX>|<STMTTRN>/i.test(text) ? { ...parseOfx(text), origin: 'ofx' } : { ...parseCsv(text), origin: 'csv' };
          if (!p.lines.length) { notify(tRaw('ac.bank.badfile')); return; }
          if (!window.confirm(tRaw('ac.bank.fileq', { n: p.lines.length }))) return;
          done(await store.bankImport(p.lines, p.origin, p.balance, p.balanceAt));
        } catch { notify(tRaw('err.generic')); }
      };
      root.querySelectorAll('.ac-cl').forEach((f) => { f.onsubmit = async (e) => {
        e.preventDefault();
        const b = f.querySelector('button'); b.disabled = true;
        try {
          const file = await fileOf(f.file);
          const r = await store.bankClassify(f.dataset.id, f.account.value, f.note.value.trim(), f.remember.checked ? f.rule.value.trim() : '', file);
          if (r && r.ok) ctx.refresh(tRaw('ac.saved')); else { notify(errKey(r)); b.disabled = false; }
        } catch (err) { notify(tRaw(err.message === 'file' ? 'ac.err.file' : 'err.generic')); b.disabled = false; }
      }; });
      root.querySelectorAll('[data-ignore]').forEach((b) => { b.onclick = async () => {
        const why = window.prompt(tRaw('ac.ignore.q')); if (!why || !why.trim()) return;
        try { const r = await store.bankSet(b.dataset.ignore, 'ignored', why.trim()); if (r && r.ok) ctx.refresh(); else notify(errKey(r)); } catch { notify(tRaw('err.generic')); }
      }; });
      root.querySelectorAll('[data-unclass]').forEach((a) => { a.onclick = async (e) => {
        e.preventDefault();
        try { const r = await store.bankSet(a.dataset.unclass, 'pending'); if (r && r.ok) ctx.refresh(); else notify(errKey(r)); } catch { notify(tRaw('err.generic')); }
      }; });
      root.querySelectorAll('[data-rdel]').forEach((b) => { b.onclick = async () => {
        if (!window.confirm(tRaw('ac.rule.delq'))) return;
        try { await store.bankRuleDelete(Number(b.dataset.rdel)); ctx.refresh(); } catch { notify(tRaw('err.generic')); }
      }; });
    },
  };
}

/* ---------- Journal ---------- */
let jFrom = ''; let jTo = '';
async function journal(ov, accounts, lang) {
  if (!ov.start) return { html: startForm(ov), mount: mountStart };
  const d2 = jTo || today(); const d1 = jFrom || `${d2.slice(0, 7)}-01`;
  let rows = []; let err = false;
  try { rows = await store.accReport('diario', d1, d2); } catch { err = true; }
  const entries = [];
  rows.forEach((r) => { let e = entries[entries.length - 1]; if (!e || e.id !== r.lancamento) { e = { id: r.lancamento, ...r, lines: [] }; entries.push(e); } e.lines.push(r); });
  const lineRow = (i) => `<div class="row ac-ln" style="gap:6px;margin-bottom:6px;flex-wrap:wrap"><select name="a${i}" style="flex:2;min-width:200px"><option value="">${t('ac.pick')}</option>${opt(accounts, lang)}</select>
      <input name="d${i}" inputmode="decimal" placeholder="${esc(tRaw('ac.debit'))}" style="flex:1;min-width:90px"><input name="c${i}" inputmode="decimal" placeholder="${esc(tRaw('ac.credit'))}" style="flex:1;min-width:90px"></div>`;
  const html = `
    <div class="card"><div class="row" style="gap:8px;flex-wrap:wrap;align-items:flex-end">
        <div class="field" style="margin:0"><label for="ac-jf">${t('cl.from')}</label><input type="date" id="ac-jf" value="${d1}"></div>
        <div class="field" style="margin:0"><label for="ac-jt">${t('cl.to')}</label><input type="date" id="ac-jt" value="${d2}"></div>
        <a class="btn ghost" href="#/compta/rapports/diario">${t('ac.j.export')}</a></div></div>
    <div class="card">${err ? `<div class="notice bad">${t('err.generic')}</div>` : entries.length ? `<div class="table-wrap"><table class="small">
        <tr><th>${t('ac.date')}</th><th>N°</th><th>${t('ac.memo')}</th><th>${t('ac.account')}</th><th class="num">${t('ac.debit')}</th><th class="num">${t('ac.credit')}</th><th></th></tr>
        ${entries.map((e) => e.lines.map((l, i) => `<tr${e.annule || e.estorno_de ? ' class="hint"' : ''}>
            ${i === 0 ? `<td rowspan="${e.lines.length}">${esc(fmtDay(e.data, lang))}</td><td rowspan="${e.lines.length}">${e.id}</td><td rowspan="${e.lines.length}">${esc(e.historico)}${e.documento ? `<br><span class="hint">${esc(e.documento)}</span>` : ''}${e.annule ? `<br><span class="badge">${t('ac.cancelled')}</span>` : ''}</td>` : ''}
            <td>${esc(l.conta)} · ${esc(lang === 'fr' ? l.conta_nome_fr : l.conta_nome)}</td><td class="num">${l.debito_cents ? brl(l.debito_cents) : ''}</td><td class="num">${l.credito_cents ? brl(l.credito_cents) : ''}</td>
            ${i === 0 ? `<td rowspan="${e.lines.length}">${e.anexo ? `<a href="#" data-file="${e.id}">${t('ac.attach')}</a><br>` : ''}${['manual', 'capital'].includes(e.origem) && !e.annule && !e.estorno_de ? `<a href="#" data-rev="${e.id}">${t('ac.reverse')}</a>` : ''}</td>` : ''}</tr>`).join('')).join('')}
      </table></div>` : `<p class="hint">${t('cl.empty')}</p>`}</div>
    <form class="card" id="ac-man"><h2>${t('ac.man.title')}</h2><p class="hint">${t('ac.man.hint')}</p>
      <div class="grid2"><div class="field"><label>${t('ac.date')}</label><input type="date" name="day" max="${today()}" value="${today()}" required></div>
        <div class="field"><label>${t('ac.ref')}</label><input name="doc" maxlength="60"></div></div>
      <div class="field"><label>${t('ac.memo')}</label><input name="memo" required maxlength="300"></div>
      <div id="ac-lines">${lineRow(0)}${lineRow(1)}</div>
      <p><button type="button" class="btn small ghost" id="ac-addl">${t('ac.man.add')}</button> <span class="hint" id="ac-bal"></span></p>
      <div class="field"><label>${t('ac.file')}</label><input type="file" name="file" accept="image/*,application/pdf"></div>
      <button class="btn">${t('ac.man.save')}</button></form>
    <form class="card" id="ac-cap"><h2>${t('ac.cap.title')}</h2><p class="hint">${t('ac.cap.hint')}</p>
      <div class="grid2"><div class="field"><label>${t('ac.amount')}</label><input name="amount" inputmode="decimal" required></div>
        <div class="field"><label>${t('ac.date')}</label><input type="date" name="day" max="${today()}" value="${esc(ov.start)}" required></div></div>
      <button class="btn secondary">${t('ac.cap.save')}</button></form>`;
  return {
    html,
    mount(root, ctx) {
      const f1 = root.querySelector('#ac-jf'); const f2 = root.querySelector('#ac-jt');
      [f1, f2].forEach((i) => { i.onchange = () => { if (f1.value && f2.value && f1.value <= f2.value) { jFrom = f1.value; jTo = f2.value; ctx.refresh(); } }; });
      root.querySelectorAll('[data-file]').forEach((a) => { a.onclick = async (e) => { e.preventDefault(); const r = await store.accFile(Number(a.dataset.file)).catch(() => null); if (r && r.data) openDataUrl(r.data); else notify(tRaw('err.generic')); }; });
      root.querySelectorAll('[data-rev]').forEach((a) => { a.onclick = async (e) => {
        e.preventDefault();
        const why = window.prompt(tRaw('ac.reverse.q')); if (!why || !why.trim()) return;
        try { const r = await store.accReverse(Number(a.dataset.rev), why.trim()); if (r && r.ok) ctx.refresh(); else notify(errKey(r)); } catch { notify(tRaw('err.generic')); }
      }; });
      const man = root.querySelector('#ac-man'); let n = 2;
      const collect = () => [...Array(n).keys()].map((i) => {
        const a = man.elements[`a${i}`].value; const d = parseCents(man.elements[`d${i}`].value) || 0; const c = parseCents(man.elements[`c${i}`].value) || 0;
        return a && (d || c) ? { a, c: d - c } : null;
      }).filter(Boolean);
      const bal = () => { const s = collect().reduce((x, l) => x + l.c, 0); root.querySelector('#ac-bal').innerHTML = s === 0 ? `<span class="badge ok">${t('ac.man.ok')}</span>` : t('ac.man.diff', { v: brl(s) }); };
      man.oninput = bal;
      root.querySelector('#ac-addl').onclick = () => { root.querySelector('#ac-lines').insertAdjacentHTML('beforeend', lineRow(n)); n += 1; };
      man.onsubmit = async (e) => {
        e.preventDefault();
        const lines = collect();
        if (lines.length < 2 || lines.reduce((x, l) => x + l.c, 0) !== 0) { notify(tRaw('ac.err.balance')); return; }
        try {
          const r = await store.accManual(man.day.value, man.memo.value.trim(), man.doc.value.trim(), lines, await fileOf(man.file));
          if (r && r.ok) ctx.refresh(tRaw('ac.saved')); else notify(errKey(r));
        } catch (err) { notify(tRaw(err.message === 'file' ? 'ac.err.file' : 'err.generic')); }
      };
      const cap = root.querySelector('#ac-cap');
      cap.onsubmit = async (e) => {
        e.preventDefault();
        const v = parseCents(cap.amount.value); if (!v) { notify(tRaw('ac.err.amount')); return; }
        try {
          const r = await store.accManual(cap.day.value, 'Capital social subscrito', 'Contrato social', [{ a: '2.3.1.02', c: v }, { a: '2.3.1.01', c: -v }], null, 'capital');
          if (r && r.ok) ctx.refresh(tRaw('ac.cap.done')); else notify(errKey(r));
        } catch { notify(tRaw('err.generic')); }
      };
    },
  };
}

/* ---------- Rapports ---------- */
async function rapports(ov, accounts, lang, [kind0 = 'balancete', a = '', b = '', acc = '']) {
  const sec = REPORTS.find(([k]) => k === kind0) || REPORTS[0];
  const [kind, mode] = sec;
  const year = /^\d{4}$/.test(a) ? a : today().slice(0, 4);
  const d1 = mode === 'year' ? `${year}-01-01` : mode === 'date' ? null : (/^\d{4}-\d{2}-\d{2}$/.test(a) ? a : `${today().slice(0, 4)}-01-01`);
  const d2 = mode === 'year' ? `${year}-12-31` : mode === 'date' ? (/^\d{4}-\d{2}-\d{2}$/.test(a) ? a : today()) : (/^\d{4}-\d{2}-\d{2}$/.test(b) ? b : today());
  const account = kind === 'razao' && acc ? acc : null;
  let rows = []; let err = false;
  try { rows = await store.accReport(kind, d1, d2, account); } catch { err = true; }
  const years = Array.from({ length: 4 }, (_, i) => String(Number(today().slice(0, 4)) - i));
  const period = mode === 'none' ? '' : mode === 'year'
    ? `<div class="field" style="margin:0"><label for="ar-y">${t('cl.year')}</label><select id="ar-y">${years.map((y) => `<option${y === year ? ' selected' : ''}>${y}</option>`).join('')}</select></div>`
    : mode === 'date' ? `<div class="field" style="margin:0"><label for="ar-to">${t('ac.at')}</label><input type="date" id="ar-to" value="${d2}"></div>`
      : `<div class="field" style="margin:0"><label for="ar-from">${t('cl.from')}</label><input type="date" id="ar-from" value="${d1}"></div>
         <div class="field" style="margin:0"><label for="ar-to">${t('cl.to')}</label><input type="date" id="ar-to" value="${d2}"></div>`;
  const html = `<div class="card"><div class="row" style="gap:10px;flex-wrap:wrap;align-items:flex-end">
      <div class="field" style="margin:0;min-width:200px"><label for="ar-k">${t('cl.section')}</label><select id="ar-k">${REPORTS.map(([k]) => `<option value="${k}"${k === kind ? ' selected' : ''}>${esc(tRaw(`cl.s.acc_${k}`))}</option>`).join('')}</select></div>
      ${period}
      ${kind === 'razao' ? `<div class="field" style="margin:0;min-width:200px"><label for="ar-a">${t('ac.account')}</label><select id="ar-a"><option value="">${t('ac.all')}</option>${opt(accounts, lang, account || '')}</select></div>` : ''}
      <button type="button" class="btn secondary" id="ar-csv"${rows.length ? '' : ' disabled'}>${t('cl.csv')}</button></div>
      <p class="hint" style="margin-top:10px">${t(`cl.h.acc_${kind}`)}</p></div>
    <div class="card">${err ? `<div class="notice bad">${t('err.generic')}</div>` : accTable(`acc_${kind}`, rows, lang)}</div>`;
  return {
    html,
    mount(root, ctx) {
      const go = (...p) => ctx.go(['compta', 'rapports', ...p].filter((x) => x !== undefined && x !== null && x !== '').join('/'));
      root.querySelector('#ar-k').onchange = (e) => go(e.target.value);
      const y = root.querySelector('#ar-y'); if (y) y.onchange = () => go(kind, y.value);
      const f = root.querySelector('#ar-from'); const tt = root.querySelector('#ar-to'); const ac = root.querySelector('#ar-a');
      const refresh = () => { if (mode === 'date') go(kind, tt.value); else if (f.value && tt.value && f.value <= tt.value) go(kind, f.value, tt.value, ac ? ac.value : ''); };
      if (tt) tt.onchange = refresh; if (f) f.onchange = refresh; if (ac) ac.onchange = refresh;
      root.querySelector('#ar-csv').onclick = async () => {
        try {
          const all = await store.accReport(kind, d1, d2, account, true);
          downloadText(toCsv(all, `acc_${kind}`), `kombrio-${kind}-${mode === 'year' ? year : mode === 'date' ? d2 : mode === 'none' ? today() : `${d1}_${d2}`}.csv`);
        } catch { notify(tRaw('err.generic')); }
      };
    },
  };
}

/* ---------- Réglages ---------- */
async function reglages(ov, accounts, lang) {
  const groups = accounts.filter((a) => !a.analytic && a.code.split('.').length === 3);
  const html = `
    <form class="card" id="ac-set"><h2>${t('ac.set.title')}</h2>
      <div class="grid2"><div class="field"><label>${t('ac.start.date')}</label><input type="date" name="start" value="${esc(ov.start || '')}"><p class="hint">${t('ac.set.start')}</p></div>
        <div class="field"><label>${t('ac.set.anexo')}</label><select name="anexo">${['fator_r', 'III', 'V'].map((x) => `<option value="${x}"${x === ov.anexo ? ' selected' : ''}>${esc(tRaw(`ac.anexo.${x}`))}</option>`).join('')}</select><p class="hint">${t('ac.set.anexoh')}</p></div></div>
      <p class="hint">${t('ac.set.regime', { r: esc(ov.regime || '—') })}</p>
      <button class="btn">${t('common.save')}</button></form>
    <form class="card" id="ac-pl"><h2>${t('ac.pl.title')}</h2><p class="hint">${t('ac.pl.hint')}</p>
      ${(ov.prolabore || []).length ? `<ul class="list">${ov.prolabore.map((p) => `<li class="spread"><span>${t('ac.pl.from', { m: monthLabel(p.from, lang) })}${p.note ? ` · ${esc(p.note)}` : ''}</span><b>${brl(p.cents)}</b></li>`).join('')}</ul>` : ''}
      <div class="grid2"><div class="field"><label>${t('ac.pl.month')}</label><input type="month" name="from" required value="${today().slice(0, 7)}"></div>
        <div class="field"><label>${t('ac.pl.amount')}</label><input name="amount" inputmode="decimal" required placeholder="0,00"></div></div>
      <button class="btn secondary">${t('common.save')}</button></form>
    <div class="card"><h2>${t('ac.plan.title')}</h2><p class="hint">${t('ac.plan.hint')}</p>
      <div class="table-wrap"><table class="small"><tr><th>${t('ac.code')}</th><th>${t('ac.account')}</th><th>${t('ac.ext')}</th></tr>
        ${accounts.map((a) => `<tr${a.analytic ? '' : ' style="font-weight:600"'}><td>${esc(a.code)}</td><td>${esc(accName(a, lang))}${a.active ? '' : ` <span class="badge">${t('ac.inactive')}</span>`}</td>
          <td>${a.analytic ? `<input class="ac-ext" data-code="${esc(a.code)}" value="${esc(a.ext_code || '')}" maxlength="40" style="max-width:120px">` : ''}</td></tr>`).join('')}</table></div>
      <form id="ac-newacc" style="margin-top:12px"><h3>${t('ac.plan.new')}</h3>
        <div class="grid2"><div class="field"><label>${t('ac.plan.group')}</label><select name="group">${groups.map((g) => `<option value="${esc(g.code)}">${esc(g.code)} · ${esc(accName(g, lang))}</option>`).join('')}</select></div>
          <div class="field"><label>${t('ac.code')}</label><input name="suffix" required pattern="[0-9]{1,2}" maxlength="2" placeholder="11"></div>
          <div class="field"><label>${t('ac.plan.namept')}</label><input name="pt" required maxlength="120"></div>
          <div class="field"><label>${t('ac.plan.namefr')}</label><input name="fr" maxlength="120"></div></div>
        <button class="btn secondary">${t('ac.plan.add')}</button></form></div>
    <div class="card"><h2>${t('ac.simples.title')}</h2><p class="hint">${t('ac.simples.hint')}</p></div>`;
  return {
    html,
    mount(root, ctx) {
      const s = root.querySelector('#ac-set');
      s.onsubmit = async (e) => { e.preventDefault(); try { const r = await store.accSettingsSave(s.start.value, s.anexo.value); if (r && r.ok) ctx.refresh(tRaw('ac.saved')); else notify(errKey(r)); } catch { notify(tRaw('err.generic')); } };
      const pl = root.querySelector('#ac-pl');
      pl.onsubmit = async (e) => {
        e.preventDefault();
        const v = parseCents(pl.amount.value); if (v === null) { notify(tRaw('ac.err.amount')); return; }
        try { const r = await store.accProlaboreSet(`${pl.from.value}-01`, v); if (r && r.ok) ctx.refresh(tRaw('ac.saved')); else notify(errKey(r)); } catch { notify(tRaw('err.generic')); }
      };
      root.querySelectorAll('.ac-ext').forEach((i) => { i.onchange = async () => {
        try { const r = await store.accAccountSave(i.dataset.code, '', '', i.value.trim()); notify(r && r.ok ? tRaw('ac.saved') : errKey(r)); } catch { notify(tRaw('err.generic')); }
      }; });
      const na = root.querySelector('#ac-newacc');
      na.onsubmit = async (e) => {
        e.preventDefault();
        try {
          const r = await store.accAccountSave(`${na.group.value}.${na.suffix.value.padStart(2, '0')}`, na.pt.value.trim(), na.fr.value.trim(), '');
          if (r && r.ok) ctx.refresh(tRaw('ac.saved')); else notify(errKey(r));
        } catch { notify(tRaw('err.generic')); }
      };
    },
  };
}

/* ---------- v153 · Frais (saisie simple, « comme son propre comptable ») ---------- */
let fMonth = '';
async function frais(ov, accounts, lang) {
  const m = fMonth || today().slice(0, 7);
  const [y, mo] = m.split('-').map(Number);
  const last = new Date(Date.UTC(y, mo, 0)).toISOString().slice(0, 10);
  const list = await store.accExpensesList(`${m}-01`, last);
  const active = list.filter((x) => x.status === 'active');
  const cats = accounts.filter((a) => a.analytic && a.active && a.kind === 'despesa' && !['4.1.1.02', '4.1.1.03', '4.1.1.05'].includes(a.code));
  const name = (code) => { const a = accounts.find((x) => x.code === code); return a ? accName(a, lang) : code; };
  const byCat = {}; active.forEach((x) => { byCat[x.account] = (byCat[x.account] || 0) + Number(x.cents); });
  const total = active.reduce((t, x) => t + Number(x.cents), 0);
  const html = `
    <form class="card" id="fr-add"><h2>${t('fr.title')}</h2><p class="hint">${t('fr.hint')}</p>
      <div class="grid2">
        <div class="field"><label>${t('ac.date')}</label><input type="date" name="day" max="${today()}" value="${today()}" required></div>
        <div class="field"><label>${t('fr.supplier')}</label><input name="supplier" required maxlength="120" placeholder="Supabase, OVH, contador…"></div>
        <div class="field"><label>${t('ac.amount')}</label><input name="amount" inputmode="decimal" required placeholder="0,00"></div>
        <div class="field"><label>${t('fr.cat')}</label><select name="account" required><option value="">${t('ac.pick')}</option>${cats.map((a) => `<option value="${esc(a.code)}">${esc(accName(a, lang))}</option>`).join('')}</select></div>
      </div>
      <div class="field"><label>${t('fr.paidby')}</label>
        <div class="row" style="gap:14px;flex-wrap:wrap">${['bank', 'partner', 'cash'].map((k, i) => `<label style="display:inline-flex;gap:6px;align-items:center;font-weight:400;white-space:nowrap;margin:0"><input type="radio" name="paidBy" value="${k}"${i === 0 ? ' checked' : ''} style="width:auto;margin:0">${t(`fr.by.${k}`)}</label>`).join('')}</div>
        <p class="hint">${t('fr.by.hint')}</p></div>
      <div class="grid2"><div class="field"><label>${t('ac.note')}</label><input name="note" maxlength="300"></div>
        <div class="field"><label>${t('ac.file')}</label><input type="file" name="file" accept="image/*,application/pdf"></div></div>
      <button class="btn">${t('fr.save')}</button></form>
    <div class="card"><div class="spread"><h2 style="margin:0">${t('fr.list', { m: monthLabel(`${m}-01`, lang) })}</h2>
        <input type="month" id="fr-m" value="${m}" max="${today().slice(0, 7)}"></div>
      ${active.length ? `<ul class="list" style="margin-top:8px">${Object.entries(byCat).map(([c, v]) => `<li class="spread"><span>${esc(name(c))}</span><b>${brl(v)}</b></li>`).join('')}
        <li class="spread"><b>${t('fr.total')}</b><b>${brl(total)}</b></li></ul>` : ''}
      ${list.length ? `<div class="table-wrap" style="margin-top:10px"><table class="small"><tr><th>${t('ac.date')}</th><th>${t('fr.supplier')}</th><th>${t('fr.cat')}</th><th>${t('fr.paidby')}</th><th class="num">${t('ac.amount')}</th><th></th></tr>
        ${list.map((x) => `<tr${x.status === 'cancelled' ? ' class="hint"' : ''}><td>${esc(fmtDay(x.day, lang))}</td><td>${esc(x.supplier)}${x.note ? `<br><span class="hint">${esc(x.note)}</span>` : ''}</td><td>${esc(name(x.account))}</td>
          <td>${t(`fr.by.${x.paid_by}`)}${x.bank_matched ? ` <span class="badge ok">${t('fr.matched')}</span>` : ''}</td><td class="num">${brl(x.cents)}</td>
          <td>${x.has_file ? `<a href="#" data-fr-file="${esc(x.id)}">${t('ac.attach')}</a> ` : ''}${x.status === 'active' ? `<a href="#" data-fr-cancel="${esc(x.id)}">${t('ac.reverse')}</a>` : `<span class="badge">${t('ac.cancelled')}</span>`}</td></tr>`).join('')}</table></div>`
    : `<p class="hint">${t('fr.none')}</p>`}
      ${Number((ov.dividas || []).find((d) => d.conta === '2.1.3.03')?.saldo_cents || 0) ? `<p class="hint" style="margin-top:8px">${t('fr.owed', { v: brl((ov.dividas || []).find((d) => d.conta === '2.1.3.03').saldo_cents) })} <a href="#/compta/tableau">${t('ac.sub.tableau')}</a></p>` : ''}</div>`;
  return {
    html,
    mount(root, ctx) {
      root.querySelector('#fr-m').onchange = (e) => { if (e.target.value) { fMonth = e.target.value; ctx.refresh(); } };
      const f = root.querySelector('#fr-add');
      f.onsubmit = async (e) => {
        e.preventDefault();
        const v = parseCents(f.amount.value); if (!v) { notify(tRaw('ac.err.amount')); return; }
        const b = f.querySelector('button'); b.disabled = true;
        try {
          const r = await store.accExpenseAdd({ day: f.day.value, supplier: f.supplier.value.trim(), cents: v, account: f.account.value,
            paidBy: f.paidBy.value, note: f.note.value.trim(), file: await fileOf(f.file) });
          if (r && r.ok) { fMonth = f.day.value.slice(0, 7); ctx.refresh(tRaw('fr.saved')); } else { notify(errKey(r)); b.disabled = false; }
        } catch (err) { notify(tRaw(err.message === 'file' ? 'ac.err.file' : 'err.generic')); b.disabled = false; }
      };
      root.querySelectorAll('[data-fr-cancel]').forEach((a) => { a.onclick = async (e) => {
        e.preventDefault();
        const why = window.prompt(tRaw('ac.reverse.q')); if (!why || !why.trim()) return;
        try { const r = await store.accExpenseCancel(a.dataset.frCancel, why.trim()); if (r && r.ok) ctx.refresh(); else notify(errKey(r)); } catch { notify(tRaw('err.generic')); }
      }; });
      root.querySelectorAll('[data-fr-file]').forEach((a) => { a.onclick = async (e) => {
        e.preventDefault();
        const r = await store.accExpenseFile(a.dataset.frFile).catch(() => null);
        if (r && r.data) openDataUrl(r.data); else notify(tRaw('err.generic'));
      }; });
    },
  };
}

/* ---------- v153 · Pilotage (Direction fiscale 2027 : rémunération progressive) ---------- */
// Calculs à l'écran, avec les tables saisies dans la base (Simples, IRRF PF, teto INSS). Estimations, pas un avis fiscal.
function simplesRate(rbt12, anexo, tables) {
  const ts = tables.filter((x) => x.anexo === anexo);
  if (!ts.length) return 0;
  const vf = ts.map((x) => x.valid_from).filter((d) => d <= today()).sort().pop() || ts[0].valid_from;
  const rows = ts.filter((x) => x.valid_from === vf).sort((a, b) => a.faixa - b.faixa);
  const b = rows.find((x) => Number(x.up_to_cents) >= Math.max(rbt12, 1)) || rows[rows.length - 1];
  return rbt12 > 0 ? Math.max(0, (rbt12 * Number(b.rate) - Number(b.deduction_cents)) / rbt12) : Number(b.rate);
}
function irpf(gross, inss, rule) {
  if (!rule || !rule.brackets || gross <= 0) return 0;
  const p = rule.params || {};
  const base = gross - Math.max(inss || 0, Number(p.simplified_cents || 0));
  if (base <= 0) return 0;
  let tax = 0;
  for (const b of rule.brackets) { if (b.up_to_cents == null || base <= Number(b.up_to_cents)) { tax = Math.max(0, Math.round(base * Number(b.rate)) - Number(b.deduction_cents || 0)); break; } }
  const red = p.reducer;
  if (red && tax > 0) {
    if (red.full_up_to_cents != null && gross <= Number(red.full_up_to_cents)) tax = 0;
    else if (red.partial_up_to_cents != null && gross <= Number(red.partial_up_to_cents)) tax = Math.max(0, tax - Math.max(0, Number(red.a_cents || 0) - Math.round(gross * Number(red.b || 0))));
  }
  return tax;
}
// Un mois : recette R, pró-labore P, dépenses E, RBT12 et FS12 (12 mois glissants) → DAS, INSS, IR, ce que JC touche.
function monthCalc({ R, P, E = 0, rbt12, fs12, P0 }) {
  const fr = rbt12 > 0 ? fs12 / rbt12 : 0;
  const anexo = P0.anexo === 'III' || P0.anexo === 'V' ? P0.anexo : (fr >= 0.28 ? 'III' : 'V');
  const das = P0.regime === 'simples' || !P0.regime ? Math.round(Math.max(R, 0) * simplesRate(rbt12, anexo, P0.simples)) : 0;
  const inss = P > 0 ? Math.round(Math.min(P, P0.inss_teto_cents || P) * 0.11) : 0;
  const ir = irpf(P, inss, P0.irrf_pf);
  const profit = R - das - P - E;
  return { R, P, das, inss, ir, fr, anexo, profit, net: P - inss - ir + Math.max(0, profit), cost: das + inss + ir };
}
// Phase et pró-labore conseillé pour une recette mensuelle stable R (règles de la Direction fiscale 2027).
function advise(R, E, P0) {
  const sm = Number(P0.salario_minimo_cents || 0);
  const steady = (P) => monthCalc({ R, P, E, rbt12: 12 * R, fs12: 12 * P, P0 });
  const options = [{ k: 'zero', P: 0 }, ...(sm ? [{ k: 'sm', P: sm }] : []), ...(sm && 0.28 * R > sm ? [{ k: 'fr28', P: Math.ceil(0.28 * R / 100) * 100 }] : [])]
    .map((o) => ({ ...o, ...steady(o.P) }));
  // Un pró-labore n'est possible que s'il est payé par la recette du mois (après dépenses et DAS) ; on garde l'option
  // viable qui coûte le moins au total (DAS + INSS + IR), à coût égal la plus petite.
  const zero = options[0];
  const best = options.filter((o) => o.P === 0 || R - E - o.das >= o.P).reduce((a, b) => (b.cost < a.cost ? b : a), zero);
  let phase = 1;
  if (sm && best.k !== 'zero') phase = best.k === 'sm' && sm >= 0.28 * R ? 2 : 3;
  return { phase, options, best };
}

let simIn = { gap: 3, start: 200000, growth: 10, horizon: 24 };
async function pilotage(ov, accounts, lang) {
  const P0 = await store.accPilot().catch(() => null);
  if (!P0) return { html: `<div class="card"><div class="notice bad">${t('err.generic')}</div></div>` };
  if (!ov.start) return { html: startForm(ov), mount: mountStart };
  const months = P0.months || [];
  const lastN = (n, k) => months.slice(-1 - n, -1).reduce((s2, x) => s2 + Number(x[k] || 0), 0);   // mois terminés
  const avg3 = Math.round(lastN(3, 'receita_cents') / 3); const avgE = Math.round(lastN(3, 'despesas_cents') / 3) - Math.round(lastN(3, 'prolabore_cents') / 3);   // dépenses hors pró-labore
  const rec12 = lastN(12, 'receita_cents'); const fol12 = lastN(12, 'prolabore_cents');
  const cur = months[months.length - 1] || {};
  const dispo = Number(P0.banco_cents) - Number(P0.fundos_terceiros_cents) - Number(P0.dividas_fiscais_cents) - Number(P0.socio_a_reembolsar_cents);
  const divid = Math.max(0, Math.min(Number(P0.lucro_disponivel_cents) - Number(P0.reserve_cents || 0), dispo - Number(P0.reserve_cents || 0)));
  const sm = Number(P0.salario_minimo_cents || 0);
  const adv = advise(avg3, Math.max(0, avgE), P0);
  const das = P0.das_mes || {};
  // Simulation : n mois sans recette, puis une recette de départ qui grandit chaque mois ; 12 mois glissants pour le fator R.
  const sim = []; const hR = []; const hP = [];
  for (let i = 0; i < simIn.horizon; i++) {
    const R = i < simIn.gap ? 0 : Math.round(simIn.start * (1 + simIn.growth / 100) ** (i - simIn.gap));
    const a = advise(R, 0, P0); const P = a.best.P;
    hR.push(R); hP.push(P);
    const n = Math.min(hR.length - 1, 12); const pR = hR.slice(-1 - n, -1); const pP = hP.slice(-1 - n, -1);
    const rbt12 = n === 0 ? R * 12 : Math.round(pR.reduce((x, y) => x + y, 0) / n * 12); const fs12 = n === 0 ? P * 12 : Math.round(pP.reduce((x, y) => x + y, 0) / n * 12);
    const c = monthCalc({ R, P, rbt12, fs12, P0 });
    sim.push({ i: i + 1, phase: R === 0 ? 1 : a.phase, ...c });
  }
  const pct = (x) => `${(Math.round(x * 1000) / 10).toLocaleString(lang === 'pt' ? 'pt-BR' : 'fr-FR')} %`;
  const optName = (k) => t(`pi.opt.${k}`);
  const html = `
    <div class="grid2">
      <div class="card"><h2>${t('pi.now')}</h2><ul class="list">
        <li class="spread"><span>${t('pi.rev.month')}</span><b>${brl(cur.receita_cents)}</b></li>
        <li class="spread"><span>${t('pi.rev.avg3')}</span><b>${brl(avg3)}</b></li>
        <li class="spread"><span>${t('pi.rev.12')}</span><b>${brl(rec12)}</b></li>
        <li class="spread"><span>${t('pi.third')}</span><b>${brl(P0.fundos_terceiros_cents)}</b></li>
        <li class="spread"><span>${t('pi.cash')}<br><span class="hint">${t('pi.cash.hint')}</span></span><b>${sign(dispo)}</b></li>
        <li class="spread"><span>${t('pi.profit')}</span><b>${sign(P0.lucro_disponivel_cents)}</b></li>
        <li class="spread"><span>${t('pi.divid')}<br><span class="hint">${t('pi.divid.hint', { r: brl(P0.reserve_cents) })}</span></span><b>${brl(divid)}</b></li></ul></div>
      <div class="card"><h2>${t('pi.fr')}</h2><ul class="list">
        <li class="spread"><span>${t('pi.fr.real')}<br><span class="hint">${t('pi.fr.realh', { f: brl(fol12), r: brl(rec12) })}</span></span><b>${rec12 > 0 ? pct(fol12 / rec12) : '—'}</b></li>
        <li class="spread"><span>${t('pi.anexo')}</span><b>${esc(das.anexo || '—')}</b></li>
        <li class="spread"><span>${t('ac.das.est')}<br><span class="hint">${t('pi.das.hint')}</span></span><b>${brl(das.das_cents)}</b></li></ul></div>
    </div>
    <div class="card"><h2>${t('pi.phase.title', { n: adv.phase })}</h2>
      ${sm ? '' : `<div class="notice warn">${t('pi.nosm')}</div>`}
      <p>${t(`pi.phase.${adv.phase}`, { sm: brl(sm) })}</p>
      <p class="hint">${t('pi.basis', { r: brl(avg3) })}</p>
      <div class="table-wrap"><table class="small"><tr><th>${t('pi.option')}</th><th class="num">${t('pi.pl')}</th><th>Anexo</th><th class="num">DAS</th><th class="num">INSS</th><th class="num">IR</th><th class="num">${t('pi.cost')}</th><th class="num">${t('pi.net')}</th></tr>
        ${adv.options.map((o) => `<tr${o.k === adv.best.k ? ' style="font-weight:600"' : ''}><td>${optName(o.k)}${o.k === adv.best.k ? ` <span class="badge ok">${t('pi.best')}</span>` : ''}</td><td class="num">${brl(o.P)}</td><td>${o.anexo}</td><td class="num">${brl(o.das)}</td><td class="num">${brl(o.inss)}</td><td class="num">${brl(o.ir)}</td><td class="num">${brl(o.cost)}</td><td class="num">${brl(o.net)}</td></tr>`).join('')}</table></div>
      <p class="hint">${t('pi.cost.hint')}</p></div>
    <div class="card"><h2>${t('pi.sim')}</h2><p class="hint">${t('pi.sim.hint')}</p>
      <form id="pi-sim" class="row" style="gap:8px;flex-wrap:wrap;align-items:flex-end">
        <div class="field" style="margin:0"><label>${t('pi.sim.gap')}</label><input name="gap" type="number" min="0" max="24" value="${simIn.gap}" style="max-width:90px"></div>
        <div class="field" style="margin:0"><label>${t('pi.sim.start')}</label><input name="start" inputmode="decimal" value="${(simIn.start / 100).toFixed(2).replace('.', ',')}" style="max-width:120px"></div>
        <div class="field" style="margin:0"><label>${t('pi.sim.growth')}</label><input name="growth" type="number" min="-50" max="100" step="1" value="${simIn.growth}" style="max-width:90px"></div>
        <div class="field" style="margin:0"><label>${t('pi.sim.horizon')}</label><input name="horizon" type="number" min="6" max="36" value="${simIn.horizon}" style="max-width:90px"></div>
        <button class="btn small">${t('pi.sim.go')}</button></form>
      <div class="table-wrap" style="margin-top:10px"><table class="small"><tr><th>${t('pi.sim.m')}</th><th>${t('pi.phase')}</th><th class="num">${t('pi.rev')}</th><th class="num">${t('pi.pl')}</th><th>Fator R</th><th>Anexo</th><th class="num">DAS</th><th class="num">INSS</th><th class="num">IR</th><th class="num">${t('pi.net')}</th></tr>
        ${sim.map((x) => `<tr><td>${x.i}</td><td>${x.phase}</td><td class="num">${brl(x.R)}</td><td class="num">${brl(x.P)}</td><td>${x.R ? pct(x.fr) : '—'}</td><td>${x.R ? x.anexo : '—'}</td><td class="num">${brl(x.das)}</td><td class="num">${brl(x.inss)}</td><td class="num">${brl(x.ir)}</td><td class="num">${brl(x.net)}</td></tr>`).join('')}
        <tr style="font-weight:600"><td colspan="6">${t('pi.sim.total')}</td><td class="num">${brl(sim.reduce((a, x) => a + x.das, 0))}</td><td class="num">${brl(sim.reduce((a, x) => a + x.inss, 0))}</td><td class="num">${brl(sim.reduce((a, x) => a + x.ir, 0))}</td><td class="num">${brl(sim.reduce((a, x) => a + x.net, 0))}</td></tr></table></div></div>
    <form class="card" id="pi-set"><h2>${t('pi.set')}</h2>
      <div class="grid2"><div class="field"><label>${t('pi.set.sm')}</label><input name="sm" inputmode="decimal" value="${sm ? (sm / 100).toFixed(2).replace('.', ',') : ''}" placeholder="0,00"><p class="hint">${t('pi.set.smh')}</p></div>
        <div class="field"><label>${t('pi.set.reserve')}</label><input name="reserve" inputmode="decimal" value="${(Number(P0.reserve_cents || 0) / 100).toFixed(2).replace('.', ',')}"><p class="hint">${t('pi.set.reserveh')}</p></div></div>
      <p class="hint">${t('pi.set.rules', { teto: P0.inss_teto_cents ? brl(P0.inss_teto_cents) : '—', ir: P0.irrf_pf ? fmtDay(P0.irrf_pf.valid_from, lang) : '—' })}</p>
      <button class="btn secondary">${t('common.save')}</button></form>
    <p class="hint">${t('pi.disclaimer')}</p>`;
  return {
    html,
    mount(root, ctx) {
      const f = root.querySelector('#pi-sim');
      f.onsubmit = (e) => {
        e.preventDefault();
        simIn = { gap: Math.max(0, Math.min(24, Number(f.gap.value) || 0)), start: parseCents(f.start.value) || 0,
          growth: Math.max(-50, Math.min(100, Number(f.growth.value) || 0)), horizon: Math.max(6, Math.min(36, Number(f.horizon.value) || 24)) };
        ctx.refresh();
      };
      const st = root.querySelector('#pi-set');
      st.onsubmit = async (e) => {
        e.preventDefault();
        const smv = st.sm.value.trim() ? parseCents(st.sm.value) : null; const rv = parseCents(st.reserve.value || '0');
        if ((st.sm.value.trim() && !smv) || rv === null) { notify(tRaw('ac.err.amount')); return; }
        try { const r = await store.accPilotSave(smv, rv); if (r && r.ok) ctx.refresh(tRaw('ac.saved')); else notify(errKey(r)); } catch { notify(tRaw('err.generic')); }
      };
    },
  };
}
