// Admin › Société › Preuves (v188, script 117) : une fiche par accès, reçu, titre ou API. Vert seulement si la preuve est là.
import { t, tRaw, getLang } from '../i18n.js';
import { esc, fmtDay, fmtMoment, notify } from '../util.js';
import * as store from '../store.js';

const day = (d) => (d ? fmtDay(String(d).slice(0, 10), getLang()) : '');
const AREAS = ['registro', 'acesso', 'esocial', 'declaracao', 'nota', 'api', 'dinheiro', 'certidao'];
const STATES = ['not_set', 'to_check', 'access_ok', 'param_done', 'accepted', 'api_set', 'homologated', 'production', 'conditional', 'postponed', 'anomaly'];
const MODES = ['founder', 'document', 'api', 'deduction'];
const ERR = ['proof', 'api', 'mode', 'note', 'future', 'values'];
const BADGE = { ok: 'ok', warn: 'warn', bad: 'bad', grey: '' };
// Heure de Brasília d'un instant (la fiche se saisit à l'heure de Rio).
const rio = (x) => { if (!x) return ['', '']; const p = {}; new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false }).formatToParts(new Date(x)).forEach((y) => { p[y.type] = y.value; }); return [`${p.year}-${p.month}-${p.day}`, `${p.hour === '24' ? '00' : p.hour}:${p.minute}`]; };

export async function proofsAdmin() {
  const d = await store.adminProofs();
  if (!d) return { html: `<div class="card"><div class="notice warn">${t('pr.noscript')}</div></div>` };
  const k = getLang() === 'pt' ? 'title_pt' : 'title_fr'; const n = (c) => d.list.filter((x) => x.color === c).length;
  const form = (x) => { const [dd, hh] = rio(x.seen_at); const opt = (l, v, p) => l.map((o) => `<option value="${o}"${o === v ? ' selected' : ''}>${t(`${p}.${o}`)}</option>`).join('');
    return `<form class="pr-f" data-c="${esc(x.code || '')}">${x.code ? '' : `<div class="grid2"><div class="field"><label>${t('pr.f.title')}</label><input name="title" required minlength="2" maxlength="120"></div><div class="field"><label>${t('pr.f.area')}</label><select name="area">${opt(AREAS, '', 'pr.a')}</select></div></div>`}
      <div class="grid2"><div class="field"><label>${t('pr.f.state')}</label><select name="state">${opt(STATES, x.state || 'to_check', 'pr.s')}</select></div><div class="field"><label>${t('pr.f.mode')}</label><select name="mode"><option value="">—</option>${opt(MODES, x.mode, 'pr.m')}</select></div>
      <div class="field"><label>${t('pr.f.ref')}</label><input name="ref" maxlength="160" value="${esc(x.ref || '')}"></div><div class="field"><label>${t('pr.f.authority')}</label><input name="authority" maxlength="120" value="${esc(x.authority || '')}"></div>
      <div class="field"><label>${t('pr.f.seen')}</label><input type="date" name="seen" max="${d.today}" value="${dd}"></div><div class="field"><label>${t('pr.f.time')}</label><input type="time" name="time" value="${hh === '00:00' ? '' : hh}"></div>
      <div class="field"><label>${t('pr.f.valid')}</label><input type="date" name="valid" value="${x.valid_until || ''}"></div><div class="field"><label>${t('pr.f.next')}</label><input type="date" name="next" value="${x.next_check || ''}"></div></div>
      <div class="field"><label>${t('pr.f.vault')}</label><select name="vault"><option value="">—</option>${d.docs.map((v) => `<option value="${v.id}"${v.id === x.vault_id ? ' selected' : ''}>${esc(v.title)}</option>`).join('')}</select></div>
      <div class="field"><label>${t('pr.f.todo')}</label><input name="todo" maxlength="300" value="${esc(x.todo || '')}"></div><div class="field"><label>${t('pr.f.note')}</label><input name="note" maxlength="400" value="${esc(x.note || '')}"></div><button class="btn small">${t('common.save')}</button></form>`; };
  const row = (x) => `<li id="pr-${esc(x.code)}"><div class="spread"><b>${esc(x[k])}</b><span class="badge ${BADGE[x.color]}">${t(`pr.s.${x.state}`)}</span></div>
    <div class="hint">${[x.mode ? t(`pr.m.${x.mode}`) : t('pr.nomode'), x.ref ? esc(x.ref) : '', x.seen_at ? (rio(x.seen_at)[1] === '00:00' ? day(rio(x.seen_at)[0]) : fmtMoment(x.seen_at, getLang())) : '', x.authority ? esc(x.authority) : '', x.vault ? `${t('de.vault')} : ${esc(x.vault)}` : ''].filter(Boolean).join(' · ')}${x.url ? ` · <a class="ve-l" href="${esc(x.url)}" target="_blank" rel="noopener">${t('de.portal')}</a>` : ''}</div>
    ${x.todo ? `<div>→ ${esc(x.todo)}</div>` : ''}${x.valid_until || x.next_check ? `<div class="hint">${[x.valid_until ? t('pr.valid', { d: day(x.valid_until) }) : '', x.next_check ? t('pr.next', { d: day(x.next_check) }) : ''].filter(Boolean).join(' · ')}</div>` : ''}${x.note ? `<div class="hint">${esc(x.note)}</div>` : ''}
    <details><summary class="hint">${t('pr.edit')}</summary>${form(x)}${x.events.length ? x.events.map((e) => `<p class="hint">${fmtMoment(e.at, getLang())} · ${e.from !== e.to ? `${t(`pr.s.${e.from}`)} → ` : ''}${t(`pr.s.${e.to}`)}${e.ref ? ` · ${esc(e.ref)}` : ''}</p>`).join('') : ''}</details></li>`;
  return {
    html: `<div class="card"><h2>${t('pr.sum')}</h2><p class="row" style="gap:6px;flex-wrap:wrap"><span class="badge ok">${t('pr.c.ok', { n: n('ok') })}</span><span class="badge warn">${t('pr.c.warn', { n: n('warn') })}</span><span class="badge bad">${t('pr.c.bad', { n: n('bad') })}</span><span class="badge">${t('pr.c.grey', { n: n('grey') })}</span></p><p class="hint">${t('pr.hint')}</p></div>
      <div class="pf-cols"><div>${AREAS.slice(0, 3).map(sec).join('')}</div><div>${AREAS.slice(3).map(sec).join('')}<details class="card"><summary><b>${t('pr.add')}</b></summary>${form({})}</details></div></div>`,
    mount(root, ctx) {
      root.querySelectorAll('.pr-f').forEach((f) => { f.onsubmit = async (e) => { e.preventDefault(); const p = {}; Array.prototype.forEach.call(f.elements, (x) => { if (x.name && x.value.trim()) p[x.name] = x.value.trim(); });
        const b = f.querySelector('button'); b.disabled = true; const r = await store.adminProofSave(f.dataset.c || null, p).catch(() => null);
        if (r && r.ok) { ctx.refresh(tRaw('common.saved')); return; } b.disabled = false; notify(tRaw(r && ERR.includes(r.reason) ? `pr.err.${r.reason}` : 'err.generic')); }; });
    },
  };
  function sec(a) { const l = d.list.filter((x) => x.area === a); return l.length ? `<div class="card"><h2>${t(`pr.a.${a}`)}</h2><ul class="list">${l.map(row).join('')}</ul></div>` : ''; }
}
