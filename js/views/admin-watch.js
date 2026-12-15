// Admin › Société › Veille (v187, script 116) : sources officielles lues chaque jour ouvré. Aucune règle ne change sans une décision.
// v194 (script 118) : une fiche par nouvelle — copie datée du texte, résumé, « concerné ? », preuve, changement, validation — et le dossier de contrôle.
import { t, tRaw, getLang } from '../i18n.js';
import { esc, fmtDay, fmtMoment, notify } from '../util.js';
import { tip } from './shared.js';
import * as store from '../store.js';
import { pagePdf, pdfButton } from '../pdf.js';   // v242 : vrais PDF (l'impression ne marche pas dans l'app iPhone)

const L = () => getLang();
const day = (d) => (d ? fmtDay(String(d).slice(0, 10), L()) : '');
const KINDS = ['pgdas', 'defis', 'esocial', 'dctfweb', 'darf', 'reinf', 'nfse', 'outros'];
const DUE = ['pgdas', 'defis', 'esocial', 'dctfweb', 'darf', 'reinf'];
const ERR = ['values', 'note', 'held', 'kinds', 'exists', 'soon', 'analysis', 'check', 'change', 'snap', 'closed'];
const kind = (k) => t(`ve.k.${k}`);
const safe = (u) => (/^https?:\/\//.test(u || '') ? esc(u) : '#');
const fail = (r) => notify(tRaw(r && ERR.includes(r.reason) ? `ve.err.${r.reason}` : 'err.generic'));
const when = (r) => t(`ve.b.${r.business}`, { n: r.day || '' });
const IMP = { no: 'ok', yes: 'warn', check: 'bad' };
const short = (h) => (h ? `${h.slice(0, 8)}…${h.slice(-8)}` : '');
const who = (b) => t(`ve.by.${b === 'Claude' ? 'claude' : b === 'veille' ? 'auto' : 'me'}`);
const hist = (i) => ((i.events || []).length ? `<details class="ve-h"><summary class="hint">${t('ve.fi.hist', { n: i.events.length })}</summary><ul class="list">${i.events.map((e) => `<li class="spread"><span>${t(`ve.ev.${e.event}`)}</span><span class="hint">${fmtMoment(e.at, L())}${e.by ? ` · ${who(e.by)}` : ''}</span></li>`).join('')}</ul></details>` : '');
const snapLine = (i) => (i.snap_at ? `<p class="hint">${t('ve.fi.snap', { d: fmtMoment(i.snap_at, L()), h: short(i.snap_hash) })} <button type="button" class="btn small ghost no-print" data-snap="${i.id}">${t('ve.fi.read')}</button></p><div class="ve-snap" hidden></div>`
  : `<p class="hint">${i.snap_note ? t('ve.fi.snapko', { e: esc(i.snap_note) }) : t('ve.fi.snapwait')}</p>`);
// La fiche : ce que dit le texte, Kombrio est-il concerné et pourquoi, la preuve, ce qui change, qui l'a écrite, la validation.
const fiche = (i) => `<div class="ve-fi">${i.summary ? `<p class="ve-sum">${esc(i.summary)}</p>
    <p><span class="badge ${IMP[i.impact] || ''}">${t(`ve.im.${i.impact}`)}</span> ${esc(i.why || '')}</p>
    ${i.proof ? `<p class="hint">${t('ve.fi.proof')} : ${esc(i.proof)}</p>` : ''}${i.change ? `<p class="hint"><b>${t('ve.fi.change')}</b> : ${esc(i.change)}</p>` : ''}
    <p class="hint">${t('ve.fi.by', { w: who(i.analysed_by), d: fmtMoment(i.analysed_at, L()) })}</p>` : `<p class="notice warn">${t('ve.fi.none')}</p>`}
  ${i.validated_at ? `<p class="notice ok">${t('ve.fi.valid', { d: fmtMoment(i.validated_at, L()) })}</p>` : ''}${snapLine(i)}${hist(i)}</div>`;
const writeForm = (i) => `<details><summary class="hint">${t(i.summary ? 've.fi.fix' : 've.fi.write')}</summary><form class="ve-an" data-id="${i.id}">
  <div class="field"><label>${t('ve.fi.f.sum')}</label><textarea name="summary" rows="4" required minlength="20" maxlength="2000">${esc(i.summary || '')}</textarea></div>
  <div class="field"><label>${t('ve.fi.f.imp')}</label><select name="impact">${['no', 'yes', 'check'].map((x) => `<option value="${x}"${i.impact === x ? ' selected' : ''}>${t(`ve.im.${x}`)}</option>`).join('')}</select></div>
  <div class="field"><label>${t('ve.fi.f.why')}</label><textarea name="why" rows="2" required minlength="5" maxlength="1000">${esc(i.why || '')}</textarea></div>
  <div class="field"><label>${t('ve.fi.f.proof')}</label><input name="proof" maxlength="300" value="${esc(i.proof || '')}"></div>
  <div class="field"><label>${t('ve.fi.f.change')}</label><textarea name="change" rows="2" maxlength="1000">${esc(i.change || '')}</textarea></div>
  <button class="btn small">${t('ve.fi.save')}</button></form></details>`;
// « Lire la copie » : le texte copié n'est chargé qu'à la demande.
const wireSnap = (root) => root.querySelectorAll('[data-snap]').forEach((b) => { b.onclick = async () => { const box = b.parentNode.nextElementSibling; if (!box.hidden) { box.hidden = true; return; } b.disabled = true;
  const r = await store.adminWatchSnap(Number(b.dataset.snap)).catch(() => null); b.disabled = false; if (!r || !r.text) { fail(null); return; } box.textContent = r.text; box.hidden = false; }; });
const ymd = (d) => d.toISOString().slice(0, 10);
const EVD = ['note', 'impact', 'why', 'proof', 'change', 'summary', 'hash', 'snap_hash'];
async function dossier(rest) {
  const now = new Date(); const from = /^\d{4}-\d{2}-\d{2}$/.test(rest[1] || '') ? rest[1] : ymd(new Date(now.getFullYear() - 1, now.getMonth(), now.getDate())); const to = /^\d{4}-\d{2}-\d{2}$/.test(rest[2] || '') ? rest[2] : ymd(now);
  const d = await store.adminWatchDossier(from, to);
  if (!d) return { html: `<div class="card"><div class="notice warn">${t('ve.noscript')}</div></div>` };
  const ev = (e) => `<li><b>${t(`ve.ev.${e.event}`)}</b> · ${fmtMoment(e.at, L())}${e.data && e.data.by ? ` · ${who(e.data.by)}` : ''}${EVD.filter((k) => e.data && e.data[k]).map((k) => `<div class="hint">${t(`ve.dk.${k}`)} : ${esc(k === 'impact' ? tRaw(`ve.im.${e.data[k]}`) : String(e.data[k]))}</div>`).join('')}</li>`;
  const one = (i, n) => `<div class="card ve-dos"><h2>${n + 1}. ${esc(i.title)}</h2>
    <p class="hint">${esc(i.name)} · ${t('ve.d.seen', { d: fmtMoment(i.seen_at, L()) })} · ${t(`ve.s.${i.status}`)}</p><p class="hint ve-url">${esc(i.url)}</p>
    ${fiche({ ...i, events: [] })}${i.snap_hash ? `<p class="hint ve-url">${t('ve.d.hash')} : ${esc(i.snap_hash)}</p>` : ''}
    <h3>${t('ve.d.journal')}</h3><ul class="list">${(i.events || []).map(ev).join('')}</ul></div>`;
  return {
    html: `<div class="card"><h2 style="margin:0">${t('ve.d.title')}</h2><p class="hint">${t('ve.d.hint')}</p>
        <p><b>KOMBRIO</b> · ${t('ve.d.period', { a: day(from), b: day(to) })} · ${t('ve.d.made', { d: fmtMoment(d.made, L()) })} · ${t('ve.d.count', { n: d.items.length })}</p>
        <form id="ve-per" class="row no-print" style="gap:8px;flex-wrap:wrap;align-items:flex-end"><div class="field"><label>${t('ve.d.from')}</label><input type="date" name="a" value="${from}" required></div><div class="field"><label>${t('ve.d.to')}</label><input type="date" name="b" value="${to}" required></div><button class="btn small ghost">${t('ve.d.show')}</button></form>
        <p class="row no-print" style="gap:8px;flex-wrap:wrap"><button type="button" class="btn small" id="ve-print">${t('ve.d.print')}</button><button type="button" class="btn small ghost" id="ve-copies">${t('ve.d.copies')}</button><a class="btn small ghost" href="#/veille">${t('ve.d.back')}</a></p></div>
      ${d.items.length ? d.items.map(one).join('') : `<div class="card"><p class="hint">${t('ve.none')}</p></div>`}`,
    mount(root, ctx) {
      const f = root.querySelector('#ve-per'); f.onsubmit = (e) => { e.preventDefault(); ctx.go(`veille/dossier/${f.elements.a.value}/${f.elements.b.value}`); };
      wireSnap(root);
      root.querySelector('#ve-print').onclick = (e) => pdfButton(e.currentTarget, () => pagePdf(root), `kombrio-dossie-veille-${from}-${to}.pdf`);
      const c = root.querySelector('#ve-copies'); c.onclick = async () => { c.disabled = true;
        const cards = root.querySelectorAll('.ve-dos');
        for (let n = 0; n < d.items.length; n += 1) { const i = d.items[n]; if (!i.snap_hash) continue; const r = await store.adminWatchSnap(i.id).catch(() => null);
          if (r && r.text) cards[n].insertAdjacentHTML('beforeend', `<h3>${t('ve.d.copy')}</h3><div class="ve-snap">${esc(r.text)}</div>`); }
        c.hidden = true; };
    },
  };
}

export async function watchAdmin({ rest = [] } = {}) {
  if (rest[0] === 'dossier') return dossier(rest);
  const d = await store.adminWatch();
  if (!d) return { html: `<div class="card"><div class="notice warn">${t('ve.noscript')}</div></div>` };
  const never = d.sources.every((s) => !s.last_ok); const bad = d.sources.filter((s) => s.silent >= 2 || (s.last_status && s.last_status !== 'ok'));
  const diff = d.agenda.filter((a) => a.status === 'diff'); const pend = d.agenda.filter((a) => a.status === 'pending');
  const hold = d.items.filter((i) => i.status === 'hold'); const news = d.items.filter((i) => i.status !== 'hold');
  const state = never ? ['warn', t('ve.st.never')] : diff.length || bad.length ? ['bad', t('ve.st.partial', { n: bad.length, m: diff.length })] : news.length || hold.length ? ['warn', t('ve.st.news', { n: news.length + hold.length })] : ['ok', t('ve.st.quiet')];
  const k = L() === 'pt' ? 'pt' : 'fr';
  const item = (i) => `<li><div class="spread"><b>${esc(i.title)}</b><span class="badge ${i.status === 'hold' ? 'bad' : i.status === 'new' ? 'warn' : ''}">${t(`ve.s.${i.status}`)}</span></div>
    <div class="hint">${esc(i.name)} · ${fmtMoment(i.seen_at, L())} · <a class="ve-l" href="${safe(i.url)}" target="_blank" rel="noopener">${t('ve.open')}</a></div>
    <div class="hint">${t('ve.touch')} : ${(i.kinds || []).map(kind).join(', ') || '—'}${i.note ? ` · ${esc(i.note)}` : ''}</div>
    ${fiche(i)}${writeForm(i)}
    <details${i.status === 'hold' || i.summary ? ' open' : ''}><summary class="hint">${t('ve.decide')}</summary><form class="ve-item" data-id="${i.id}">
      <div class="row" style="gap:10px;flex-wrap:wrap;margin:8px 0">${KINDS.map((x) => `<label class="row" style="gap:5px;align-items:center;font-weight:400"><input type="checkbox" name="kinds" value="${x}" style="width:auto"${(i.kinds || []).includes(x) ? ' checked' : ''}> ${kind(x)}</label>`).join('')}</div>
      <div class="field"><label>${t('ve.rule')}</label><select name="rule"><option value="">—</option>${d.fiscal.map((f) => `<option value="${esc(f.code)}">${esc(f[k])}</option>`).join('')}</select></div>
      <div class="field"><label>${t('ve.note')}</label><input name="note" maxlength="400"></div>
      <div class="row" style="gap:6px;flex-wrap:wrap">${(i.status === 'hold' ? ['release'] : ['validate', i.status === 'new' ? 'read' : '', 'ignore', 'hold']).filter(Boolean).map((a) => `<button class="btn small ${a === 'hold' ? 'danger' : a === 'validate' || a === 'release' ? '' : 'ghost'}" value="${a}">${t(`ve.a.${a}`)}</button>`).join('')}</div></form></details></li>`;
  const draft = (r) => `<li><b>${kind(r.kind)} · ${when(r)}</b><div class="hint">${t('ve.from', { d: day(r.valid_from) })} · ${esc(r.source)}${r.url ? ` · <a class="ve-l" href="${safe(r.url)}" target="_blank" rel="noopener">${t('ve.open')}</a>` : ''}</div>
    <ul class="list">${(r.preview || []).map((p) => `<li class="spread"><span>${r.kind === 'defis' ? String(p.period).slice(0, 4) : esc(String(p.period).slice(0, 7))}</span><span>${day(p.before) || '—'} → <b>${day(p.after)}</b></span></li>`).join('')}</ul>
    ${r.touched.length ? `<p class="notice warn">${t('ve.touched', { l: r.touched.map(esc).join(', ') })}</p>` : ''}
    <form class="ve-draft" data-id="${r.id}"><div class="field"><label>${t('ve.note')}</label><input name="note" required minlength="3" maxlength="300"></div><div class="row" style="gap:6px"><button class="btn small" value="approve">${t('ve.a.approve')}</button><button class="btn small ghost" value="refuse">${t('ve.a.refuse')}</button></div></form></li>`;
  return {
    html: `<div class="card"><div class="spread"><h2 style="margin:0">${t('ve.title')}</h2><span class="badge ${state[0]}">${state[1]}</span></div><p class="hint">${t('ve.hint')}</p>
        <p class="row" style="gap:8px;flex-wrap:wrap"><button type="button" class="btn small secondary" id="ve-run">${t('ve.run')}</button><a class="btn small ghost" href="#/veille/dossier">${t('ve.d.title')}</a></p><p class="hint" id="ve-msg" aria-live="polite"></p></div>
      ${hold.length ? `<div class="card"><h2>${t('ve.hold')}${tip('ve.hold.hint')}</h2><ul class="list">${hold.map(item).join('')}</ul></div>` : ''}
      <div class="card"><h2>${t('ve.news')} <span class="badge">${news.length}</span></h2>${news.length ? `<ul class="list">${news.map(item).join('')}</ul>` : `<p class="hint">${t('ve.none')}</p>`}</div>
      <div class="pf-cols"><div>
        <div class="card"><h2>${t('ve.agenda')}${tip('ve.agenda.hint')}</h2>${d.agenda.length ? `<ul class="list">${d.agenda.map((a) => `<li class="spread"><span>${kind(a.kind)} · <a class="ve-l" href="${safe(a.url)}" target="_blank" rel="noopener">${day(a.expected)}</a></span><span class="badge ${a.status === 'ok' ? 'ok' : a.status === 'diff' ? 'bad' : 'warn'}">${t(`ve.ag.${a.status}`)}</span></li>`).join('')}</ul>` : `<p class="hint">${t('ve.st.never')}</p>`}${pend.length ? `<p class="hint">${t('ve.ag.wait')}</p>` : ''}</div>
        <div class="card"><h2>${t('ve.sources')}</h2><ul class="list">${d.sources.map((s) => `<li><div class="spread"><a class="ve-l" href="${safe(s.url)}" target="_blank" rel="noopener">${esc(s.name)}</a><span class="badge ${s.last_status === 'ok' && s.silent < 2 ? 'ok' : !s.last_try ? 'warn' : 'bad'}">${t(s.last_status === 'ok' && s.silent < 2 ? 've.src.ok' : !s.last_try ? 've.src.wait' : 've.src.bad')}</span></div><div class="hint">${s.last_ok ? t('ve.src.last', { d: fmtMoment(s.last_ok, L()) }) : t('ve.src.never')}${s.last_status && s.last_status !== 'ok' ? ` · ${esc(s.last_status)}` : ''}</div></li>`).join('')}</ul><p class="hint">${t('ve.limits')}</p></div>
      </div><div>
        ${d.drafts.length ? `<div class="card"><h2>${t('ve.drafts')}</h2><ul class="list">${d.drafts.map(draft).join('')}</ul></div>` : ''}
        <div class="card"><h2>${t('ve.rules')}</h2><ul class="list">${DUE.map((x) => { const l = d.rules.filter((r) => r.kind === x); return l.map((r, n) => `<li><b>${kind(x)}</b> · ${when(r)}${n === 0 && l.length > 1 ? ` <span class="badge">${t('ve.newer')}</span>` : ''}<div class="hint">${t('ve.from', { d: day(r.valid_from) })} · ${r.url ? `<a class="ve-l" href="${safe(r.url)}" target="_blank" rel="noopener">${esc(r.source)}</a>` : esc(r.source)}${r.checked_on ? ` · ${t('ru.checked', { d: day(r.checked_on) })}` : ''}</div></li>`).join(''); }).join('')}</ul>
          <details class="pf-more"><summary>${t('ve.propose')}</summary><form id="ve-new"><p class="hint">${t('ve.propose.hint')}</p><div class="grid2">
            <div class="field"><label>${t('ve.f.kind')}</label><select name="kind">${DUE.map((x) => `<option value="${x}">${kind(x)}</option>`).join('')}</select></div>
            <div class="field"><label>${t('ve.f.from')}</label><input type="month" name="from" required></div>
            <div class="field"><label>${t('ve.f.day')}</label><input name="day" inputmode="numeric" pattern="[0-9]{1,2}"></div>
            <div class="field"><label>${t('ve.f.biz')}</label><select name="business">${['next', 'prev', 'last'].map((x) => `<option value="${x}">${t(`ve.bz.${x}`)}</option>`).join('')}</select></div>
            <div class="field"><label>${t('ve.f.offset')}</label><input name="offset" value="1" inputmode="numeric" pattern="[0-9]{1,2}" required></div>
            <div class="field"><label>${t('ve.f.item')}</label><select name="item"><option value="">—</option>${d.items.map((i) => `<option value="${i.id}">${esc(i.title.slice(0, 80))}</option>`).join('')}</select></div></div>
            <div class="field"><label>${t('ve.f.source')}</label><input name="source" required minlength="5" maxlength="200"></div><div class="field"><label>${t('ve.f.url')}</label><input name="url" type="url" maxlength="400"></div><button class="btn small">${t('ve.propose')}</button></form></details></div>
        ${d.old.length ? `<details class="card"><summary><b>${t('ve.old', { n: d.old.length })}</b></summary><ul class="list">${d.old.map((i) => `<li><a class="ve-l" href="${safe(i.url)}" target="_blank" rel="noopener">${esc(i.title)}</a><div class="spread"><span class="hint">${esc(i.name)} · ${t(`ve.s.${i.status}`)}${i.validated_at ? ` · ${t('ve.fi.validok')}` : ''}${i.note ? ` · ${esc(i.note)}` : ''}</span><button type="button" class="btn small ghost" data-reopen="${i.id}">${t('ve.a.reopen')}</button></div><details><summary class="hint">${t('ve.fi.see')}</summary>${fiche(i)}</details></li>`).join('')}</ul></details>` : ''}
      </div></div>`,
    mount(root, ctx) {
      const done = (r, b) => { if (r && r.ok) { ctx.refresh(tRaw('common.saved')); return; } if (b) b.disabled = false; fail(r); };
      const sub = (sel, fn) => root.querySelectorAll(sel).forEach((f) => { let act = ''; f.querySelectorAll('button').forEach((b) => { b.onclick = () => { act = b.value; }; });
        f.onsubmit = async (e) => { e.preventDefault(); const b = f.querySelector(`button[value="${act}"]`) || f.querySelector('button'); b.disabled = true; done(await fn(f, act || b.value).catch(() => null), b); }; });
      sub('.ve-item', (f, a) => store.adminWatchItem(Number(f.dataset.id), a, Array.prototype.filter.call(f.elements, (x) => x.name === 'kinds' && x.checked).map((x) => x.value), f.elements.rule.value, f.elements.note.value));
      sub('.ve-an', (f) => { const x = f.elements; return store.adminWatchAnalyse(Number(f.dataset.id), { summary: x.summary.value, impact: x.impact.value, why: x.why.value, proof: x.proof.value, change: x.change.value }); });
      wireSnap(root);
      sub('.ve-draft', (f, a) => store.adminDueRule(Number(f.dataset.id), a, { note: f.elements.note.value }));
      sub('#ve-new', (f) => { const x = f.elements; return store.adminDueRule(null, 'draft', { kind: x.kind.value, from: `${x.from.value}-01`, day: x.day.value, business: x.business.value, offset: x.offset.value, item: x.item.value, source: x.source.value, url: x.url.value }); });
      root.querySelectorAll('[data-reopen]').forEach((b) => { b.onclick = async () => { b.disabled = true; done(await store.adminWatchItem(Number(b.dataset.reopen), 'reopen', null, '', '').catch(() => null), b); }; });
      const run = root.querySelector('#ve-run'); const msg = root.querySelector('#ve-msg');
      run.onclick = async () => { run.disabled = true; const r = await store.adminWatchRun('fetch').catch(() => null); if (!r || !r.ok) { run.disabled = false; fail(r); return; }
        msg.textContent = tRaw('ve.running'); let n = 0;
        const step = async () => { if (!root.contains(run)) return; n += 1; const c = await store.adminWatchRun('collect').catch(() => null);
          if ((!c || c.waiting > 0) && n < 6) { setTimeout(step, 10000); return; } ctx.refresh(tRaw('ve.finished')); };
        setTimeout(step, 12000); };
    },
  };
}
