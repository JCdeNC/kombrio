// Admin › Société (v180, script 110) : pilotage administratif, fiscal et financier. Informatif : rien n'est déclaré, payé ni émis d'ici.
import { t, tRaw, getLang } from '../i18n.js';
import { esc, fmtDay, fmtMoment, notify, fmtTaxId, cents, parseCents } from '../util.js';
import { agendaLabel } from './admin-agenda.js';
import { alertList } from './admin-optim.js';
import { tip } from './shared.js';
import * as store from '../store.js';
import { openFile } from '../fileview.js';   // v208

const L = () => getLang();
const day = (d) => (d ? fmtDay(String(d).slice(0, 10), L()) : '');
const noScript = () => ({ html: `<div class="card"><div class="notice warn">${t('so.noscript')}</div></div>` });
const fail = (r) => notify(tRaw(r && ['note', 'values', 'date', 'duplicate'].includes(r.reason) ? `so.err.${r.reason}` : 'err.generic'));
const today = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo' }).format(new Date());

/* ---------- Pilotage ---------- */
const PILLARS = [['factura', '#/factures'], ['fiscal', '#/simples'], ['salario', '#/simples/prolabore']];
const SPACES = [['agenda', '#/agenda'], ['veille', '#/veille'], ['provas', '#/provas'], ['cofre', '#/cofre'], ['dte', '#/comunicacoes'], ['otim', '#/optim'], ['contador', '#/ltda']];
const LINKS = [['Receita Federal', 'https://servicos.receitafederal.gov.br/'], ['NFS-e Nacional', 'https://www.nfse.gov.br/EmissorNacional'], ['Asaas', 'https://www.asaas.com/'],
  ['eSocial', 'https://www.gov.br/esocial/pt-br'], ['DCTFWeb', 'https://servicos.receitafederal.gov.br/'], ['PGDAS-D', 'https://www8.receita.fazenda.gov.br/SimplesNacional/']];
const FACTS = ['razao_social', 'nome_fantasia', 'cnpj', 'constituicao', 'situacao', 'nire', 'inscricao_municipal', 'natureza', 'porte', 'capital', 'municipio', 'ibge', 'cnae', 'regime', 'ibs_cbs', 'alvara'];
const factLabel = (k) => (FACTS.includes(k) ? t(`so.f.${k}`) : esc(k));

export async function companyAdmin({ agenda }) {
  const d = await store.adminCompany();
  if (!d) return noScript();
  const opt = await store.adminOptim();   // v183
  const now = today();
  const next = agenda ? [...(agenda.overdue || []), ...(agenda.items || [])].filter((x) => x.kind === 'obligation' && ['impots', 'societe'].includes(x.category) && ['late', 'soon', 'todo'].includes(x.status)).sort((a, b) => a.due.localeCompare(b.due)).slice(0, 6) : [];
  const open = d.points.filter((p) => !p.closed_at); const closed = d.points.filter((p) => p.closed_at);
  const live = d.facts.filter((f) => !f.valid_to); const old = d.facts.filter((f) => f.valid_to);
  const order = (f) => { const i = FACTS.indexOf(f.key); return i < 0 ? 99 : i; };
  const dteLate = !d.dte_last || (Date.now() - new Date(d.dte_last)) / 864e5 > 7;
  const toRead = d.rules.filter((r) => ['to_read', 'partial'].includes(r.state)).length;
  const exp = d.docs.filter((v) => !v.archived_at && v.expires_on && (new Date(v.expires_on) - new Date(now)) / 864e5 <= 30 && !d.docs.some((w) => w.series === v.series && w.version > v.version));
  const alerts = [
    !d.funds.open ? ['attention', t('so.a.funds'), ''] : null,
    ...open.map((p) => [p.level, esc(p.title), p.detail ? esc(p.detail) : '']),
    dteLate ? ['attention', t('so.a.dte'), '#/comunicacoes'] : null,
    toRead ? ['info', t('so.a.rules', { n: toRead }), '#/regles'] : null,
    ...exp.map((v) => ['grave', t('so.a.doc', { t: v.title, d: day(v.expires_on) }), '#/cofre']),
  ].filter(Boolean);
  const tile = (k, href, pre) => `<a class="so-tile" href="${href}"><b>${t(`so.${pre}.${k}`)}</b><small>${t(`so.${pre}.${k}.d`)}</small></a>`;
  return {
    html: `<div class="so-hero"><b>${esc(d.settings.name || 'KOMBRIO')}</b><span>${t('so.hero')}</span></div>
      <div class="so-3">${PILLARS.map(([k, h]) => tile(k, h, 'p')).join('')}</div>
      <div class="so-2">${SPACES.map(([k, h]) => tile(k, h, 's')).join('')}</div>
      <p class="hint" style="margin:4px 0 6px">${t('so.links')}</p>
      <div class="so-3 so-links">${LINKS.map(([n, u]) => `<a class="btn small secondary" href="${u}" target="_blank" rel="noopener">${n}</a>`).join('')}</div>
      <div class="pf-cols"><div>
        <div class="card"><h2>${t('so.alerts')}</h2>${alerts.length ? `<ul class="list">${alerts.map(([l, x, y]) => `<li><span class="badge ${l === 'grave' ? 'bad' : l === 'attention' ? 'warn' : ''}">${t(`so.l.${l}`)}</span> <b>${x}</b>${y && y[0] === '#' ? ` <a href="${y}">${t('ag.open')}</a>` : y ? `<div class="hint">${y}</div>` : ''}</li>`).join('')}</ul>` : opt && opt.alerts.length ? '' : `<p class="hint">${t('so.alerts.none')}</p>`}${opt && opt.alerts.length ? alertList(opt.alerts) : ''}</div>
        <div class="card"><div class="spread"><h2 style="margin:0">${t('so.next')}</h2><a class="btn ghost small" href="#/agenda">${t('admin.tab.agenda')}</a></div>
          ${next.length ? `<ul class="list">${next.map((x) => `<li class="spread"><span>${agendaLabel(x)}</span><span class="badge ${x.status === 'late' ? 'bad' : x.status === 'soon' ? 'warn' : ''}">${day(x.due)}</span></li>`).join('')}</ul>` : `<p class="hint">${t('so.next.none')}</p>`}</div>
        <div class="card" id="so-funds"><div class="spread"><h2 style="margin:0">${t('so.funds')}</h2><span class="badge ${d.funds.open ? 'ok' : 'warn'}">${t(d.funds.open ? 'so.funds.open' : 'so.funds.closed')}</span></div>
          <p class="hint">${t('so.funds.hint')}</p>${d.funds.note ? `<p class="hint">${fmtMoment(d.funds.at, L())} · ${esc(d.funds.note)}</p>` : ''}<p class="hint">${t('so.funds.tests', { n: d.funds.tests })}</p>
          <form id="so-funds-f"><div class="field"><label>${t('so.funds.why')}</label><input name="note" required minlength="5" maxlength="300"></div><button class="btn ${d.funds.open ? '' : 'secondary'}">${t(d.funds.open ? 'so.funds.close' : 'so.funds.go')}</button></form></div>
      </div><div>
        <div class="card"><h2>${t('so.profile')}</h2>
          ${live.length ? `<ul class="list so-facts">${live.sort((a, b) => order(a) - order(b)).map((f) => `<li><span class="hint">${factLabel(f.key)}</span><b>${esc(f.key === 'cnpj' ? fmtTaxId(f.value) : f.value)}</b>
            <span class="hint">${t('so.since', { d: day(f.valid_from) })}${f.source ? ` · ${esc(f.source)}` : ''}${f.state === 'pending' ? ` · <b>${t('so.pending')}</b>` : ''}</span></li>`).join('')}</ul>` : `<p class="hint">${t('so.profile.none')}</p>`}
          ${old.length ? `<details class="pf-more"><summary>${t('so.history', { n: old.length })}</summary><ul class="list">${old.map((f) => `<li>${factLabel(f.key)} : ${esc(f.value)} <span class="hint">${day(f.valid_from)} → ${day(f.valid_to)}</span></li>`).join('')}</ul></details>` : ''}
          <details class="pf-more"><summary>${t('so.fact.add')}</summary><form id="so-fact"><div class="field"><label>${t('so.fact.key')}</label><select name="key">${FACTS.map((k) => `<option value="${k}">${esc(tRaw(`so.f.${k}`))}</option>`).join('')}</select></div>
            <div class="field"><label>${t('so.fact.value')}</label><input name="value" required maxlength="400"></div><div class="grid2"><div class="field"><label>${t('so.fact.from')}</label><input type="date" name="from" required value="${now}"></div>
            <div class="field"><label>${t('so.fact.state')}</label><select name="state"><option value="confirmed">${t('so.confirmed')}</option><option value="pending">${t('so.pending')}</option></select></div></div>
            <div class="field"><label>${t('so.fact.source')}</label><input name="source" maxlength="200"></div><button class="btn small">${t('common.save')}</button></form></details></div>
        <div class="card"><h2>${t('so.points')}</h2>${open.length ? `<ul class="list">${open.map((p) => `<li><b>${esc(p.title)}</b>${p.detail ? `<div class="hint">${esc(p.detail)}</div>` : ''}
          <form class="row" data-pt="${p.id}" style="gap:6px;margin-top:6px"><input name="note" required minlength="3" placeholder="${esc(tRaw('so.point.note'))}" style="flex:1;min-width:0"><button class="btn small ghost">${t('so.point.close')}</button></form></li>`).join('')}</ul>` : `<p class="hint">${t('so.points.none')}</p>`}
          <details class="pf-more"><summary>${t('so.point.add')}</summary><form id="so-pt"><div class="field"><label>${t('so.point.title')}</label><input name="title" required minlength="3" maxlength="160"></div><div class="field"><label>${t('so.point.detail')}</label><input name="detail" maxlength="400"></div>
            <div class="field"><label>${t('so.point.level')}</label><select name="level">${['attention', 'grave', 'info'].map((k) => `<option value="${k}">${t(`so.l.${k}`)}</option>`).join('')}</select></div><button class="btn small">${t('common.save')}</button></form></details>
          ${closed.length ? `<details class="pf-more"><summary>${t('so.points.closed', { n: closed.length })}</summary><ul class="list">${closed.map((p) => `<li>${esc(p.title)} <span class="hint">${fmtMoment(p.closed_at, L())} · ${esc(p.close_note)}</span></li>`).join('')}</ul></details>` : ''}</div>
      </div></div>`,
    mount(root, ctx) {
      const bind = (f, fn, ask) => { if (f) f.onsubmit = async (e) => {
        e.preventDefault(); if (ask && !window.confirm(ask)) return;
        const b = f.querySelector('button'); b.disabled = true;
        const r = await fn(f.elements).catch(() => null);
        if (r && r.ok) { ctx.refresh(tRaw('common.saved')); return; }
        b.disabled = false; fail(r); }; };
      bind(root.querySelector('#so-funds-f'), (x) => store.adminSetFunds(!d.funds.open, x.note.value), tRaw(d.funds.open ? 'so.funds.close.q' : 'so.funds.go.q'));
      bind(root.querySelector('#so-fact'), (x) => store.adminFactSave(x.key.value, x.value.value, x.from.value, x.source.value, x.state.value));
      bind(root.querySelector('#so-pt'), (x) => store.adminPointSave(null, x.title.value, x.detail.value, x.level.value, null));
      root.querySelectorAll('[data-pt]').forEach((f) => bind(f, (x) => store.adminPointSave(Number(f.dataset.pt), null, null, null, x.note.value)));
    },
  };
}

/* ---------- Coffre ---------- */
const CATS = ['constituicao', 'receita', 'jucerja', 'cnpj', 'contrato', 'simples', 'alvara', 'municipal', 'banco', 'certificado', 'nfse', 'esocial', 'dctfweb', 'pgdas', 'defis', 'prolabore', 'contabilidade', 'inpi', 'contratos', 'correspondencia', 'certidao', 'reinf'];
const hex = (b) => Array.prototype.map.call(new Uint8Array(b), (x) => x.toString(16).padStart(2, '0')).join('');
export async function vaultAdmin() {
  const d = await store.adminCompany();
  if (!d) return noScript();
  const last = (v) => !d.docs.some((w) => w.series === v.series && w.version > v.version);
  const cur = d.docs.filter((v) => last(v) && !v.archived_at); const arch = d.docs.filter((v) => last(v) && v.archived_at);
  const cats = CATS.filter((c) => cur.some((v) => v.category === c));
  const row = (v) => { const prev = d.docs.filter((w) => w.series === v.series && w.version < v.version);
    return `<li><div class="spread"><span><b>${esc(v.title)}</b> <span class="badge">v${v.version}</span>${v.original ? '' : ` <span class="badge warn">${t('va.copy')}</span>`}</span><button type="button" class="btn small" data-dl="${esc(v.path)}" data-n="${esc(v.file_name)}">${t('va.open')}</button></div>
      <div class="hint">${[v.issuer, v.ref, v.doc_date ? day(v.doc_date) : ''].filter(Boolean).map(esc).join(' · ')}${v.expires_on ? ` · ${t('va.exp', { d: day(v.expires_on) })}` : ''}</div>
      <div class="hint so-sha">${esc(v.file_name)} · SHA-256 ${esc(v.sha256.slice(0, 16))}…</div>
      <p class="row" style="gap:6px;margin:6px 0 0"><button type="button" class="btn small ghost" data-new="${esc(v.series)}">${t('va.new')}</button><button type="button" class="btn small ghost" data-arch="${esc(v.id)}">${t('va.archive')}</button></p>
      ${prev.length ? `<details><summary class="hint">${t('va.prev', { n: prev.length })}</summary>${prev.map((w) => `<p class="hint">v${w.version} · ${fmtMoment(w.created_at, L())} <button type="button" class="link-btn" data-dl="${esc(w.path)}" data-n="${esc(w.file_name)}">${t('va.open')}</button></p>`).join('')}</details>` : ''}</li>`; };
  return {
    html: `<form class="card" id="va-f"><h2>${t('va.add')}${tip('va.hint')}</h2><input type="hidden" name="series">
        <div class="grid2"><div class="field"><label>${t('va.cat')}</label><select name="category">${CATS.map((c) => `<option value="${c}">${esc(tRaw(`va.c.${c}`))}</option>`).join('')}</select></div>
          <div class="field"><label>${t('va.title')}</label><input name="title" required minlength="2" maxlength="160"></div>
          <div class="field"><label>${t('va.issuer')}</label><input name="issuer" maxlength="120"></div><div class="field"><label>${t('va.ref')}</label><input name="ref" maxlength="120"></div>
          <div class="field"><label>${t('va.date')}</label><input type="date" name="doc_date"></div><div class="field"><label>${t('va.expires')}</label><input type="date" name="expires_on"></div></div>
        <div class="field"><label>${t('va.file')}</label><input type="file" name="file" required></div>
        <label class="row" style="gap:8px;align-items:center;font-weight:400"><input type="checkbox" name="original" checked style="width:auto"> ${t('va.original')}</label>
        <p id="va-ver" class="notice" hidden></p><button class="btn" style="margin-top:12px">${t('va.save')}</button></form>
      ${cats.map((c) => `<div class="card"><h2>${t(`va.c.${c}`)}</h2><ul class="list">${cur.filter((v) => v.category === c).map(row).join('')}</ul></div>`).join('') || `<p class="hint">${t('va.none')}</p>`}
      ${arch.length ? `<details class="card"><summary><b>${t('va.archived', { n: arch.length })}</b></summary><ul class="list">${arch.map((v) => `<li class="spread"><span>${esc(v.title)}</span><button type="button" class="btn small ghost" data-unarch="${esc(v.id)}">${t('va.restore')}</button></li>`).join('')}</ul></details>` : ''}`,
    mount(root, ctx) {
      const f = root.querySelector('#va-f');
      f.onsubmit = async (e) => {
        e.preventDefault();
        const x = f.elements; const file = x.file.files[0]; const b = f.querySelector('button.btn');
        if (!file) return;
        if (file.size > 20 * 1048576) { notify(tRaw('va.big')); return; }
        b.disabled = true;
        try {
          const sha = hex(await crypto.subtle.digest('SHA-256', await file.arrayBuffer()));
          if (d.docs.some((v) => v.sha256 === sha && !v.archived_at)) { notify(tRaw('so.err.duplicate')); b.disabled = false; return; }
          const path = await store.vaultUpload(x.category.value, sha, file);
          const r = await store.adminVaultAdd({ series: x.series.value, category: x.category.value, title: x.title.value, issuer: x.issuer.value, ref: x.ref.value, doc_date: x.doc_date.value, expires_on: x.expires_on.value,
            original: x.original.checked, path, file_name: file.name, mime: file.type || 'application/octet-stream', bytes: file.size, sha256: sha });
          if (r && r.ok) { ctx.refresh(tRaw('va.saved', { v: r.version })); return; }
          fail(r);
        } catch (err) { notify(tRaw('err.generic')); }
        b.disabled = false;
      };
      root.querySelectorAll('[data-new]').forEach((b) => { b.onclick = () => { const v = cur.find((y) => y.series === b.dataset.new); const x = f.elements;
        x.series.value = v.series; x.category.value = v.category; x.title.value = v.title; x.issuer.value = v.issuer || ''; x.ref.value = v.ref || '';
        const n = root.querySelector('#va-ver'); n.hidden = false; n.textContent = tRaw('va.newof', { t: v.title, v: v.version + 1 }); f.scrollIntoView(); }; });
      root.querySelectorAll('[data-dl]').forEach((b) => { b.onclick = async () => { const u = await store.vaultUrl(b.dataset.dl, b.dataset.n).catch(() => null); if (u) openFile({ src: u, name: b.dataset.n }); else notify(tRaw('err.generic')); }; });
      const arch1 = (id, on) => async () => { if (on && !window.confirm(tRaw('va.archive.q'))) return; const r = await store.adminVaultArchive(id, on).catch(() => null); if (r && r.ok) ctx.refresh(tRaw('common.saved')); else fail(r); };
      root.querySelectorAll('[data-arch]').forEach((b) => { b.onclick = arch1(b.dataset.arch, true); });
      root.querySelectorAll('[data-unarch]').forEach((b) => { b.onclick = arch1(b.dataset.unarch, false); });
    },
  };
}

/* ---------- Référentiel des tables officielles (v195, script 120) ---------- */
const TR = ['salario_minimo', 'inss_teto', 'inss_rate_ci', 'irrf_pf', 'irrf_dividendos', 'simples_tabelas', 'irpfm'];
const TR_VALUE = ['salario_minimo', 'inss_teto']; const TR_RATE = ['inss_rate_ci', 'irrf_dividendos'];
const pct = (r) => `${(Math.round(Number(r) * 10000) / 100).toLocaleString(L() === 'pt' ? 'pt-BR' : 'fr-FR')} %`;
const trValue = (x) => (x.value_cents != null ? cents(Number(x.value_cents), 'BRL', L()) : x.rate != null ? pct(x.rate) : '');
const trBadge = { applicable: 'ok', future: 'ok', pending: 'warn', replaced: '' };
function taxRefsCard(tr) {
  if (!tr) return '';
  const y = Number(tr.year); const live = (kind, yr) => tr.list.find((x) => x.kind === kind && Number(x.year) === yr && x.status !== 'replaced');
  const old = tr.list.filter((x) => x.status === 'replaced');
  const missing = [y, y + 1].map((yr) => (tr.status[String(yr)] || []).filter((z) => z.state !== 'ok').length);
  const cell = (kind, yr) => {
    const x = live(kind, yr);
    const head = x ? `<b>${esc(trValue(x))}</b> <span class="badge ${trBadge[x.status]}">${t(`tr.s.${x.status}`)}</span>` : `<span class="badge bad">${t('tr.s.missing')}</span>`;
    const src = x ? `<div class="hint">${x.url ? `<a href="${esc(x.url)}" target="_blank" rel="noopener">${esc(x.source)}</a>` : esc(x.source)}${x.published_on ? ` · ${t('tr.pub', { d: day(x.published_on) })}` : ''}${x.note ? ` · ${esc(x.note)}` : ''}</div>` : '';
    const form = !x || x.status === 'pending' ? `<details class="pf-more"><summary>${t('tr.confirm', { y: yr })}</summary><form data-tr="${kind}" data-year="${yr}">
      ${TR_VALUE.includes(kind) ? `<div class="field"><label>${t('tr.f.value')}</label><input name="value" inputmode="decimal" required placeholder="0,00"></div>` : ''}
      ${TR_RATE.includes(kind) ? `<div class="field"><label>${t('tr.f.rate')}</label><input name="rate" inputmode="decimal" required placeholder="11"></div>` : ''}
      ${kind === 'irrf_pf' ? `<label class="row" style="gap:8px;align-items:center;font-weight:400;margin-bottom:8px"><input type="checkbox" name="unchanged" style="width:auto"> ${t('tr.f.unchanged')}</label>` : ''}
      <div class="field"><label>${t('tr.f.source')}</label><input name="source" required minlength="5" maxlength="200"></div>
      <div class="grid2"><div class="field"><label>${t('tr.f.url')}</label><input name="url" type="url"></div><div class="field"><label>${t('tr.f.pub')}</label><input name="pub" type="date"></div></div>
      <button class="btn small">${t('tr.f.save')}</button></form></details>` : '';
    return `<div style="margin:4px 0 8px">${head}${src}${form}</div>`;
  };
  return `<div class="card"><h2>${t('tr.title')}${tip('tr.hint')}</h2>
    ${[y, y + 1].map((yr, i) => `<details class="pf-more"${i === 0 || missing[i] ? ' open' : ''}><summary><b>${yr}</b> ${missing[i] ? `<span class="badge ${i === 0 ? 'bad' : 'warn'}">${t('tr.todo', { n: missing[i] })}</span>` : `<span class="badge ok">${t('tr.complete')}</span>`}</summary>
      <ul class="list">${TR.filter((kind) => kind !== 'irpfm' || live(kind, yr)).map((kind) => `<li><span class="hint">${t(`tr.k.${kind}`)}</span>${cell(kind, yr)}</li>`).join('')}</ul></details>`).join('')}
    ${old.length ? `<details class="pf-more"><summary>${t('tr.history', { n: old.length })}</summary><ul class="list">${old.map((x) => `<li>${t(`tr.k.${x.kind}`)} ${x.year} : ${esc(trValue(x) || '—')} <span class="hint">${esc(x.source)}</span></li>`).join('')}</ul></details>` : ''}</div>`;
}
const trMount = (root, ctx) => root.querySelectorAll('[data-tr]').forEach((f) => { f.onsubmit = async (e) => {
  e.preventDefault(); const el = f.elements; const p = { source: el.source.value.trim(), url: el.url.value.trim(), published_on: el.pub.value || null };
  if (el.value) { const v = parseCents(/,\d{1,2}\s*$/.test(el.value.value) ? el.value.value.replace(/\./g, '') : el.value.value); if (!v) { notify(tRaw('tr.err.values')); return; } p.value_cents = String(v); }
  if (el.rate) { const r = Number(String(el.rate.value).replace(',', '.')); if (!(r >= 0 && r < 100)) { notify(tRaw('tr.err.values')); return; } p.rate = String(r / 100); }
  if (el.unchanged) p.unchanged = el.unchanged.checked;
  const r = await store.adminTaxRefSave(f.dataset.tr, Number(f.dataset.year), p).catch(() => null);
  if (r && r.ok) ctx.refresh(tRaw('common.saved')); else notify(tRaw(r && ['values', 'source', 'irrf_table'].includes(r.reason) ? `tr.err.${r.reason}` : 'err.generic'));
}; });

/* ---------- Registre des règles ---------- */
export async function rulesAdmin() {
  const d = await store.adminCompany();
  if (!d) return noScript();
  const tr = await store.adminTaxRefs().catch(() => null);   // v195
  const k = L() === 'pt' ? 'pt' : 'fr'; const ORD = ['to_read', 'partial', 'read', 'validated'];
  return {
    html: `${taxRefsCard(tr)}<p class="hint">${t('ru.hint')}</p>${ORD.map((s) => { const l = d.rules.filter((r) => r.state === s); return l.length ? `<div class="card"><h2>${t(`ru.s.${s}`)} <span class="badge">${l.length}</span></h2><ul class="list">${l.map((r) => `<li><b>${esc(r[`title_${k}`])}</b><p style="margin:4px 0">${esc(r[`body_${k}`])}</p>
      <div class="hint">${r.url ? `<a href="${esc(r.url)}" target="_blank" rel="noopener">${esc(r.source)}</a>` : esc(r.source)}${r.valid_from ? ` · ${t('so.since', { d: day(r.valid_from) })}` : ''}${r.checked_on ? ` · ${t('ru.checked', { d: day(r.checked_on) })}` : ''}${r.note ? ` · ${esc(r.note)}` : ''}</div>
      <form class="row" data-ru="${esc(r.code)}" style="gap:6px;margin-top:6px"><select name="state" aria-label="${esc(tRaw('so.fact.state'))}" style="width:auto">${ORD.map((o) => `<option value="${o}"${o === r.state ? ' selected' : ''}>${t(`ru.s.${o}`)}</option>`).join('')}</select><input name="note" value="${esc(r.note || '')}" placeholder="${esc(tRaw('ru.note'))}" maxlength="300" style="flex:1;min-width:120px"><button class="btn small ghost">${t('common.save')}</button></form></li>`).join('')}</ul></div>` : ''; }).join('')}`,
    mount(root, ctx) {
      trMount(root, ctx);
      root.querySelectorAll('[data-ru]').forEach((f) => { f.onsubmit = async (e) => { e.preventDefault(); const r = await store.adminRuleState(f.dataset.ru, f.elements.state.value, f.elements.note.value).catch(() => null); if (r && r.ok) ctx.refresh(tRaw('common.saved')); else fail(r); }; });
    },
  };
}

/* ---------- Communications (DTE-SN) ---------- */
export async function dteAdmin({ agenda }) {
  const d = await store.adminCompany();
  if (!d) return noScript();
  const it = agenda ? [...(agenda.overdue || []), ...(agenda.items || [])].filter((x) => x.code === 'dte_sn' && ['late', 'soon', 'todo'].includes(x.status)).sort((a, b) => a.due.localeCompare(b.due))[0] : null;
  const open = d.dte.filter((m) => !m.done_on); const done = d.dte.filter((m) => m.done_on);
  return {
    html: `<div class="card"><h2>${t('dt.title')}${tip('dt.hint')}</h2><p>${d.dte_last ? t('dt.last', { d: day(d.dte_last) }) : t('dt.never')}${it ? ` · ${t('dt.next', { d: day(it.due) })}` : ''}</p>
        <p class="row" style="gap:8px;flex-wrap:wrap"><a class="btn" href="https://www8.receita.fazenda.gov.br/SimplesNacional/" target="_blank" rel="noopener">${t('dt.open')}</a><a class="btn secondary" href="#/agenda">${t('dt.mark')}</a></p></div>
      <form class="card" id="dt-f"><h2>${t('dt.add')}</h2><div class="field"><label>${t('dt.subject')}</label><input name="subject" required minlength="3" maxlength="200"></div>
        <div class="grid2"><div class="field"><label>${t('dt.received')}</label><input type="date" name="received" required max="${today()}" value="${today()}"></div><div class="field"><label>${t('dt.due')}</label><input type="date" name="due"></div></div>
        <div class="field"><label>${t('dt.note')}</label><input name="note" maxlength="400"></div><button class="btn small">${t('common.save')}</button></form>
      <div class="card"><h2>${t('dt.open.list')}</h2>${open.length ? `<ul class="list">${open.map((m) => `<li><div class="spread"><b>${esc(m.subject)}</b>${m.due_on ? `<span class="badge ${m.due_on < today() ? 'bad' : 'warn'}">${day(m.due_on)}</span>` : ''}</div><div class="hint">${t('dt.rec', { a: day(m.received_on), b: day(m.read_on) })}${m.note ? ` · ${esc(m.note)}` : ''}</div>
        <form class="row" data-dt="${m.id}" style="gap:6px;margin-top:6px"><input name="note" placeholder="${esc(tRaw('dt.note'))}" style="flex:1;min-width:0"><button class="btn small ghost">${t('dt.done')}</button></form></li>`).join('')}</ul>` : `<p class="hint">${t('dt.none')}</p>`}
        ${done.length ? `<details class="pf-more"><summary>${t('dt.done.list', { n: done.length })}</summary><ul class="list">${done.map((m) => `<li>${esc(m.subject)} <span class="hint">${day(m.received_on)} → ${day(m.done_on)}</span></li>`).join('')}</ul></details>` : ''}</div>`,
    mount(root, ctx) {
      const run = (f, fn) => { f.onsubmit = async (e) => { e.preventDefault(); const r = await fn(f.elements).catch(() => null); if (r && r.ok) ctx.refresh(tRaw('common.saved')); else fail(r); }; };
      run(root.querySelector('#dt-f'), (x) => store.adminDteSave(null, x.subject.value, x.received.value, x.due.value || null, false, x.note.value));
      root.querySelectorAll('[data-dt]').forEach((f) => run(f, (x) => store.adminDteSave(Number(f.dataset.dt), null, null, null, true, x.note.value)));
    },
  };
}
