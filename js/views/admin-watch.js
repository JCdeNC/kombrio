// Admin › Société › Veille (v187, script 116) : sources officielles lues chaque jour ouvré. Aucune règle ne change sans une décision.
import { t, tRaw, getLang } from '../i18n.js';
import { esc, fmtDay, fmtMoment, notify } from '../util.js';
import * as store from '../store.js';

const L = () => getLang();
const day = (d) => (d ? fmtDay(String(d).slice(0, 10), L()) : '');
const KINDS = ['pgdas', 'defis', 'esocial', 'dctfweb', 'darf', 'reinf', 'nfse', 'outros'];
const DUE = ['pgdas', 'defis', 'esocial', 'dctfweb', 'darf', 'reinf'];
const ERR = ['values', 'note', 'held', 'kinds', 'exists', 'soon'];
const kind = (k) => t(`ve.k.${k}`);
const safe = (u) => (/^https?:\/\//.test(u || '') ? esc(u) : '#');
const fail = (r) => notify(tRaw(r && ERR.includes(r.reason) ? `ve.err.${r.reason}` : 'err.generic'));
const when = (r) => t(`ve.b.${r.business}`, { n: r.day || '' });

export async function watchAdmin() {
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
    <details${i.status === 'hold' ? ' open' : ''}><summary class="hint">${t('ve.decide')}</summary><form class="ve-item" data-id="${i.id}">
      <div class="row" style="gap:10px;flex-wrap:wrap;margin:8px 0">${KINDS.map((x) => `<label class="row" style="gap:5px;align-items:center;font-weight:400"><input type="checkbox" name="kinds" value="${x}" style="width:auto"${(i.kinds || []).includes(x) ? ' checked' : ''}> ${kind(x)}</label>`).join('')}</div>
      <div class="field"><label>${t('ve.rule')}</label><select name="rule"><option value="">—</option>${d.fiscal.map((f) => `<option value="${esc(f.code)}">${esc(f[k])}</option>`).join('')}</select></div>
      <div class="field"><label>${t('ve.note')}</label><input name="note" maxlength="400"></div>
      <div class="row" style="gap:6px;flex-wrap:wrap">${(i.status === 'hold' ? ['release'] : [i.status === 'new' ? 'read' : '', 'done', 'ignore', 'hold']).filter(Boolean).map((a) => `<button class="btn small ${a === 'hold' ? 'danger' : a === 'done' || a === 'release' ? '' : 'ghost'}" value="${a}">${t(`ve.a.${a}`)}</button>`).join('')}</div></form></details></li>`;
  const draft = (r) => `<li><b>${kind(r.kind)} · ${when(r)}</b><div class="hint">${t('ve.from', { d: day(r.valid_from) })} · ${esc(r.source)}${r.url ? ` · <a class="ve-l" href="${safe(r.url)}" target="_blank" rel="noopener">${t('ve.open')}</a>` : ''}</div>
    <ul class="list">${(r.preview || []).map((p) => `<li class="spread"><span>${r.kind === 'defis' ? String(p.period).slice(0, 4) : esc(String(p.period).slice(0, 7))}</span><span>${day(p.before) || '—'} → <b>${day(p.after)}</b></span></li>`).join('')}</ul>
    ${r.touched.length ? `<p class="notice warn">${t('ve.touched', { l: r.touched.map(esc).join(', ') })}</p>` : ''}
    <form class="ve-draft" data-id="${r.id}"><div class="field"><label>${t('ve.note')}</label><input name="note" required minlength="3" maxlength="300"></div><div class="row" style="gap:6px"><button class="btn small" value="approve">${t('ve.a.approve')}</button><button class="btn small ghost" value="refuse">${t('ve.a.refuse')}</button></div></form></li>`;
  return {
    html: `<div class="card"><div class="spread"><h2 style="margin:0">${t('ve.title')}</h2><span class="badge ${state[0]}">${state[1]}</span></div><p class="hint">${t('ve.hint')}</p>
        <button type="button" class="btn small secondary" id="ve-run">${t('ve.run')}</button><p class="hint" id="ve-msg" aria-live="polite"></p></div>
      ${hold.length ? `<div class="card"><h2>${t('ve.hold')}</h2><p class="hint">${t('ve.hold.hint')}</p><ul class="list">${hold.map(item).join('')}</ul></div>` : ''}
      <div class="card"><h2>${t('ve.news')} <span class="badge">${news.length}</span></h2>${news.length ? `<ul class="list">${news.map(item).join('')}</ul>` : `<p class="hint">${t('ve.none')}</p>`}</div>
      <div class="pf-cols"><div>
        <div class="card"><h2>${t('ve.agenda')}</h2><p class="hint">${t('ve.agenda.hint')}</p>${d.agenda.length ? `<ul class="list">${d.agenda.map((a) => `<li class="spread"><span>${kind(a.kind)} · <a class="ve-l" href="${safe(a.url)}" target="_blank" rel="noopener">${day(a.expected)}</a></span><span class="badge ${a.status === 'ok' ? 'ok' : a.status === 'diff' ? 'bad' : 'warn'}">${t(`ve.ag.${a.status}`)}</span></li>`).join('')}</ul>` : `<p class="hint">${t('ve.st.never')}</p>`}${pend.length ? `<p class="hint">${t('ve.ag.wait')}</p>` : ''}</div>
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
        ${d.old.length ? `<details class="card"><summary><b>${t('ve.old', { n: d.old.length })}</b></summary><ul class="list">${d.old.map((i) => `<li><a class="ve-l" href="${safe(i.url)}" target="_blank" rel="noopener">${esc(i.title)}</a><div class="spread"><span class="hint">${esc(i.name)} · ${t(`ve.s.${i.status}`)}${i.note ? ` · ${esc(i.note)}` : ''}</span><button type="button" class="btn small ghost" data-reopen="${i.id}">${t('ve.a.reopen')}</button></div></li>`).join('')}</ul></details>` : ''}
      </div></div>`,
    mount(root, ctx) {
      const done = (r, b) => { if (r && r.ok) { ctx.refresh(tRaw('common.saved')); return; } if (b) b.disabled = false; fail(r); };
      const sub = (sel, fn) => root.querySelectorAll(sel).forEach((f) => { let act = ''; f.querySelectorAll('button').forEach((b) => { b.onclick = () => { act = b.value; }; });
        f.onsubmit = async (e) => { e.preventDefault(); const b = f.querySelector(`button[value="${act}"]`) || f.querySelector('button'); b.disabled = true; done(await fn(f, act || b.value).catch(() => null), b); }; });
      sub('.ve-item', (f, a) => store.adminWatchItem(Number(f.dataset.id), a, Array.prototype.filter.call(f.elements, (x) => x.name === 'kinds' && x.checked).map((x) => x.value), f.elements.rule.value, f.elements.note.value));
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
