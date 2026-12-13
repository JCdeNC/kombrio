// Admin › Société, version calme (v189) : une seule prochaine étape, quatre boutons, des lignes qui se déplient. Tout le moteur reste derrière
// (Calendrier, Preuves, Coffre, Déclarations… toujours accessibles). Ce qui n'a pas commencé reste plié, jamais supprimé.
import { t, tRaw, getLang } from '../i18n.js';
import { esc, fmtDay, notify, fmtTaxId } from '../util.js';
import * as store from '../store.js';
import { agendaLabel } from './admin-agenda.js';
import { alertText } from './admin-optim.js';
import { openFile } from '../fileview.js';   // v208

const loc = () => (getLang() === 'pt' ? 'pt-BR' : 'fr-FR');
const day = (d) => (d ? fmtDay(String(d).slice(0, 10), getLang()) : '');
const noon = (d) => new Date(`${String(d).slice(0, 10)}T12:00:00Z`);
const monthName = (m) => { const x = new Intl.DateTimeFormat(loc(), { month: 'long', year: 'numeric', timeZone: 'UTC' }).format(noon(`${m}-15`)); return x.charAt(0).toUpperCase() + x.slice(1); };
const today = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo' }).format(new Date());
const addMonths = (m, n) => { const [y, k] = m.split('-').map(Number); return new Date(Date.UTC(y, k - 1 + n, 1)).toISOString().slice(0, 7); };
const ICON = {
  docs: '<path d="M3 7a2 2 0 0 1 2-2h4l2 2.5h8a2 2 0 0 1 2 2V17a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2Z"/>', dates: '<rect x="3" y="5" width="18" height="16" rx="3"/><path d="M8 3v4M16 3v4M3 10h18"/>',
  money: '<rect x="2.5" y="5" width="19" height="14" rx="3"/><circle cx="12" cy="12" r="2.8"/>', co: '<path d="M3 21h18M5 21V10M10 21V10M14 21V10M19 21V10M12 3 3 8h18Z"/>', ok: '<path d="m5 12 5 5L20 7"/>', plus: '<path d="M12 5v14M5 12h14"/>',
};
const ico = (n) => `<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">${ICON[n]}</svg>`;

/* ---------- Échéances ---------- */
// Nom simple et bulle par échéance ; les autres gardent leur titre.
const KNOWN = ['dte_sn', 'kombrio_esocial', 'das', 'prolabore_dctf', 'prolabore_darf', 'irrf_guides', 'defis', 'capital_integralizar', 'prolabore_estudo', 'params_fiscais', 'fator_r', 'nfse_kombrio', 'certificado', 'reinf'];
const FILING = { kombrio_esocial: 'esocial', das: 'pgdas', prolabore_dctf: 'dctfweb', prolabore_darf: 'darf', defis: 'defis', reinf: 'reinf' };
// Sans objet tant que l'activité n'a pas commencé (verrou fermé) : repliées dans « Quand Kombrio démarrera ».
const LATER = ['nfse_kombrio', 'fator_r', 'irrf_guides', 'prolabore_darf', 'reinf', 'fgts', 'informes'];
// Bandeau d'accueil : jamais « tout va bien » si une information manque (n = -1).
export const heroHtml = (n) => { const h = n < 0 ? ['warn', t('sc.h.blind'), t('sc.h.blind.d')] : n ? ['warn', t(n === 1 ? 'sc.h.one' : 'sc.h.many', { n }), t('sc.h.todo.d')] : ['ok', t('sc.h.ok'), t('sc.h.ok.d')]; return `<div class="sc-hero is-${h[0]}"><h1>${h[1]}</h1><p>${h[2]}</p><button type="button" class="sc-find no-print" data-adm-find aria-label="${esc(tRaw('admin.find'))}"><svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><circle cx="11" cy="11" r="7"/><path d="m20 20-3.8-3.8"/></svg></button></div>`; };
const name = (x) => (KNOWN.includes(x.code) ? t(`sc.n.${x.code}`) : agendaLabel(x));
const raw = (x) => (KNOWN.includes(x.code) ? tRaw(`sc.n.${x.code}`) : String((getLang() === 'pt' ? x.title_pt : x.title_fr) || ''));
const why = (x) => (KNOWN.includes(x.code) ? t(`sc.w.${x.code}`) : esc((getLang() === 'pt' ? x.detail_pt : x.detail_fr) || ''));
export const daysTo = (d, from = today()) => Math.round((noon(d) - noon(from)) / 864e5);
const when = (d) => { const n = daysTo(d); return n < 0 ? t('sc.late', { n: -n }) : n === 0 ? t('sc.today') : n === 1 ? t('sc.tomorrow') : t('sc.in', { n }); };

// Échéances de la société, du mois en cours à six mois : une seule par rendez-vous hebdomadaire.
export async function companyDates(agenda, proofs) {
  const born = String((agenda && agenda.settings && agenda.settings.cnpj_opened_on) || '').slice(0, 7);
  const m0 = today().slice(0, 7);
  const months = await Promise.all([1, 2, 3, 4, 5, 6].map((n) => store.adminAgenda(addMonths(m0, n)).catch(() => null)));
  const all = [].concat(agenda ? [...(agenda.overdue || []), ...(agenda.items || [])] : [], ...months.map((a) => (a && a.items) || []));
  const seen = {}; const out = [];
  all.filter((x) => x.kind === 'obligation' && ['impots', 'societe'].includes(x.category) && x.status !== 'past' && x.status !== 'planned').sort((a, b) => a.due.localeCompare(b.due)).forEach((x) => {
    if (x.status !== 'done' && x.code === 'dte_sn') { if (seen.dte) return; seen.dte = 1; }
    if (FILING[x.code] && born && (x.code === 'defis' ? period(x).slice(0, 4) < born.slice(0, 4) : period(x) < born) && x.status !== 'done') return;   // mois d'avant la société
    if (out.some((y) => y.id === x.id && y.due === x.due)) return;
    out.push(x);
  });
  const c = ((proofs && proofs.list) || []).find((x) => x.code === 'api_cert');
  if (c && c.next_check && !out.some((x) => x.code === 'certificado')) out.push({ kind: 'extra', code: 'certificado', due: c.next_check, status: daysTo(c.next_check) < 0 ? 'late' : 'todo' });
  return { ok: !!agenda && months.every(Boolean), list: out.sort((a, b) => a.due.localeCompare(b.due)) };
}
const period = (x) => { const m = x.due.slice(0, 7); return x.code === 'defis' ? `${Number(m.slice(0, 4)) - 1}-01` : addMonths(m, -1); };
export const stepHref = (x) => (FILING[x.code] ? `#/declaracoes/${period(x)}/${FILING[x.code]}` : x.code === 'dte_sn' ? '#/comunicacoes' : x.code === 'capital_integralizar' ? '#/provas' : x.code === 'prolabore_estudo' ? '#/simples/prolabore' : x.link ? `#/${x.link}` : '');
// Une ligne : la date et le nom. Au toucher, une bulle dit à quoi ça sert et ouvre la bonne page.
// v236 : la date en pastille (jour au-dessus du mois) ; le titre garde toute la largeur, le retard est écrit dessous.
const chip = (d) => { const p = (o) => new Intl.DateTimeFormat(loc(), { ...o, timeZone: 'UTC' }).format(noon(d)); return `<span class="sc-dd"><strong>${p({ day: 'numeric' })}</strong>${p({ month: 'short' }).replace('.', '')}</span>`; };
export function dateRow(x, open) {
  const href = stepHref(x); const done = x.status === 'done'; const n = daysTo(x.due);
  return `<details class="sc-row${done ? ' done' : n < 0 ? ' late' : ''}"${open ? ' open' : ''}><summary>${chip(x.due)}<b>${name(x)}${done ? `<small>${t('sc.done')}</small>` : n < 0 ? `<small>${when(x.due)}</small>` : ''}</b><i aria-hidden="true"></i></summary>
    <div class="sc-bub">${why(x) ? `<p>${why(x)}</p>` : ''}${!done && n < 0 ? '' : `<p class="sc-mut">${done ? t('sc.doneon', { d: day(x.done_at || x.due) }) : when(x.due)}</p>`}
      ${done ? '' : `<p class="sc-acts">${href ? `<a class="btn small" href="${esc(href)}">${t(FILING[x.code] ? 'sc.start' : 'sc.open')}</a>` : ''}${x.id && !FILING[x.code] && n <= 7 ? `<button type="button" class="btn small ghost" data-sc-done="${x.id}" data-due="${esc(x.due)}">${t('sc.mark')}</button>` : ''}</p>`}</div></details>`;
}
export const fold = (title, rows, n, open) => (rows ? `<details class="sc-fold"${open ? ' open' : ''}><summary><b>${title}</b>${n === '' ? '' : `<span>${n}</span>`}</summary>${rows}</details>` : '');
function split(d, started) {
  const todo = d.list.filter((x) => x.status !== 'done'); const later = todo.filter((x) => !started && LATER.includes(x.code) && x.status !== 'late');
  return { now: todo.filter((x) => !later.includes(x)), later, done: d.list.filter((x) => x.status === 'done') };
}
// Un pró-labore déjà noté : ses échéances redeviennent visibles même avant le démarrage (en cas de doute, on montre).
const paidSelf = async () => { const x = await store.adminSimples().catch(() => null); return !x || (x.payments || []).some((y) => !y.cancelled_at); };
function byMonth(list) { const g = []; list.forEach((x) => { const m = x.due.slice(0, 7); let k = g.find((y) => y.m === m); if (!k) { k = { m, l: [] }; g.push(k); } k.l.push(x); }); return g; }
export function mountDone(root, ctx) {
  root.querySelectorAll('[data-sc-done]').forEach((b) => { b.onclick = async () => { if (!window.confirm(tRaw('sc.mark.q'))) return; b.disabled = true; const r = await store.markObligation(Number(b.dataset.scDone), b.dataset.due, true, null, null).catch(() => null); if (r && r.ok !== false) ctx.refresh(tRaw('sc.bravo')); else { b.disabled = false; notify(tRaw('err.generic')); } }; });
}

/* ---------- Accueil de la société ---------- */
export async function calmHome({ agenda }) {
  const [c, o, p, w] = await Promise.all([store.adminCompany().catch(() => null), store.adminOptim().catch(() => null), store.adminProofs().catch(() => null), store.adminWatch().catch(() => null)]);
  if (!c) return { html: `<div class="card"><div class="notice warn">${t('so.noscript')}</div></div>` };
  const d = await companyDates(agenda, p); const s = split(d, c.funds.open || await paidSelf()); const t0 = today();
  // Urgent = en retard, dû dans 3 jours, alerte ou point grave. Une information manquante n'est jamais « tout va bien ».
  const grave = [...((o && o.alerts) || []).filter((a) => a.l === 'grave').map((a) => ({ x: alertText(a), h: `#/${a.h}` })), ...c.points.filter((x) => !x.closed_at && x.level === 'grave').map((x) => ({ x: esc(x.title), h: '#/pilotage' }))];
  const soon = s.now.filter((x) => daysTo(x.due, t0) <= 3); const n = grave.length + soon.length; const blind = !d.ok || !o || !w || !p;
  const next = s.now[0]; const docs = c.docs.filter((v) => v.category !== 'constituicao' && !v.archived_at && !c.docs.some((z) => z.series === v.series && z.version > v.version));
  const news = w ? w.items.length : 0; const soonN = s.now.filter((x) => daysTo(x.due, t0) <= 31).length;
  const tile = (k, href, color, sub) => `<a class="sc-tile sc-${color}" href="${href}">${ico(k)}<b>${t(`sc.t.${k}`)}</b><small>${sub}</small></a>`;
  return {
    bare: true,
    html: `${heroHtml(blind ? -1 : n)}
      ${next ? `<div class="sc-next"><div class="sc-cal"><span>${esc(new Intl.DateTimeFormat(loc(), { month: 'short', timeZone: 'UTC' }).format(noon(next.due)))}</span><b>${Number(next.due.slice(8, 10))}</b></div><div class="sc-nx"><small>${t('sc.nextis')}</small><b>${name(next)}</b><span>${when(next.due)}</span></div><a class="btn" href="${esc(stepHref(next) || '#/prazos')}">${t('sc.see')}</a></div>` : ''}
      ${grave.length ? `<div class="sc-card">${grave.map((g) => `<a class="sc-alert" href="${esc(g.h)}">${g.x}</a>`).join('')}</div>` : ''}
      ${o && o.advice && o.advice.status === 'proposed' ? `<div class="sc-card"><a class="sc-alert" href="#/optim" style="border-color:var(--brand,#007F65)">${t('oa.home')} ${esc(getLang() === 'pt' ? o.advice.sentence_pt : o.advice.sentence_fr)}</a></div>` : ''}
      <div class="sc-tiles">${tile('docs', '#/documentos', 'green', t(docs.length === 1 ? 'sc.docs1' : 'sc.docsn', { n: docs.length }))}${tile('dates', '#/prazos', 'yellow', soonN ? t(soonN === 1 ? 'sc.dates1' : 'sc.datesn', { n: soonN }) : t('sc.calm'))}${tile('money', '#/financas', 'blue', t(c.funds.open ? 'sc.live' : 'sc.calm'))}${tile('co', '#/empresa', 'violet', news ? t(news === 1 ? 'sc.news1' : 'sc.newsn', { n: news }) : t('sc.active'))}</div>
      ${byMonth(s.now.slice(0, 12)).slice(0, 2).map((g, i) => fold(esc(monthName(g.m)), g.l.map((x) => dateRow(x)).join(''), g.l.length, i === 0)).join('')}
      <p class="sc-foot"><a href="#/prazos">${t('sc.alldates')}</a></p>`,
    mount: mountDone,
  };
}
export async function calmDates({ agenda }) {
  const [c, p] = await Promise.all([store.adminCompany().catch(() => null), store.adminProofs().catch(() => null)]);
  const d = await companyDates(agenda, p); const s = split(d, !!(c && c.funds.open) || await paidSelf()); const g = byMonth(s.now);
  return {
    html: `${d.ok ? '' : `<div class="notice warn">${t('sc.h.blind.d')}</div>`}${g.slice(0, 2).map((x, i) => fold(esc(monthName(x.m)), x.l.map((y) => dateRow(y)).join(''), x.l.length, i === 0)).join('') + fold(t('sc.after'), g.slice(2).map((x) => `<p class="sc-month">${esc(monthName(x.m))}</p>${x.l.map((y) => dateRow(y)).join('')}`).join(''), '') || `<div class="sc-card sc-mid"><p>${t('sc.nodates')}</p></div>`}
      ${fold(t('sc.waiting'), byMonth(s.later).slice(0, 1).map((x) => x.l.filter((y, i, l) => l.findIndex((z) => z.code === y.code) === i).map((y) => dateRow(y)).join('')).join(''), s.later.filter((y, i, l) => l.findIndex((z) => z.code === y.code) === i && y.due.slice(0, 7) === (s.later[0] || y).due.slice(0, 7)).length)}
      ${fold(t('sc.donelist'), s.done.slice().reverse().map((x) => dateRow(x)).join(''), s.done.length)}<p class="sc-foot"><a href="#/agenda">${t('sc.fullcal')}</a></p>`,
    mount: mountDone,
  };
}

/* ---------- Documents ---------- */
// Documents courants : catégorie du coffre, fiches de preuve reliées, mots reconnus dans le nom du fichier.
const DOCS = [
  { k: 'cnpj', cat: 'cnpj', proofs: ['cnpj'], rx: /cnpj/i, by: 'Receita Federal' }, { k: 'contrato', cat: 'jucerja', proofs: ['nire'], rx: /contrato|jucerja|20\d{11}/i, by: 'JUCERJA' },
  { k: 'alvara', cat: 'alvara', proofs: ['alvara'], keep: true, rx: /alvar/i, by: 'Prefeitura do Rio' }, { k: 'simples', cat: 'simples', proofs: ['simples'], rx: /optante|simples/i, by: 'Receita Federal' },
  { k: 'cpl', cat: 'municipal', proofs: ['cpl'], rx: /cpl|consulta.?previa|viabilidade/i, by: 'Prefeitura do Rio' }, { k: 'esocial', cat: 'esocial', proofs: [], rx: /esocial/i, by: 'eSocial' },
  { k: 'banco', cat: 'banco', proofs: [], rx: /extrato|banco|inter/i, by: '' }, { k: 'certidao', cat: 'certidao', proofs: [], rx: /certid|cnd/i, by: '' }, { k: 'constituicao', cat: 'constituicao', proofs: [], rx: /dbe|regin|redesim|boleto/i, by: '', old: true }, { k: 'outro', cat: 'correspondencia', proofs: [], rx: /^$/, by: '' }];
// Reçu eSocial (XML) : lu dans le navigateur ; seul un événement accepté (201) en production est reconnu.
const EVT = { evtInfoEmpregador: 'e_s1000', evtTabEstab: 'e_s1005', evtTabLotacao: 'e_s1020', evtTSVInicio: 'e_s2300' };
const RUB = { PROLABORE: 'e_rub_prolabore', INSS_PROLABORE: 'e_rub_inss', IRRF_PROLABORE: 'e_rub_irrf' };
export function readEsocial(x) {
  const g = (k) => { const m = new RegExp(`<(?:\\w+:)?${k}>([^<]*)<`).exec(x); return m ? m[1].trim() : ''; };
  const ev = (/<(?:\w+:)?(evt[A-Za-z]+)[\s>]/.exec(x) || [])[1] || ''; const code = ev === 'evtTabRubrica' ? RUB[g('codRubr')] : EVT[ev];
  const ok = g('cdResposta') === '201' && g('tpAmb') === '1' && /^[\d.]{15,}$/.test(g('nrRecibo'));
  return code ? { code, ok, ref: g('nrRecibo'), at: g('dhProcessamento') || g('dhRecepcao'), cnpj: g('nrInsc') } : null;
}
const hex = (b) => Array.prototype.map.call(new Uint8Array(b), (y) => y.toString(16).padStart(2, '0')).join('');
const rio = (x) => { if (!x) return ['', '']; const p = {}; new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false }).formatToParts(new Date(x)).forEach((y) => { p[y.type] = y.value; }); return [`${p.year}-${p.month}-${p.day}`, `${p.hour === '24' ? '00' : p.hour}:${p.minute}`]; };
// Relie une pièce à une fiche sans rien perdre de la fiche.
async function link(x, vault, extra = {}) {
  const [seen, time] = rio(x.seen_at); const keep = DOCS.some((d) => d.keep && d.proofs.includes(x.code));
  const p = { state: keep ? x.state : (extra.ref || x.ref) ? 'accepted' : 'param_done', mode: 'document', ref: x.ref, seen, time, valid: x.valid_until, next: x.next_check, todo: keep ? x.todo : null, note: x.note, vault, ...extra };
  Object.keys(p).forEach((k) => { if (p[k] == null || p[k] === '') delete p[k]; });
  return store.adminProofSave(x.code, p);
}
export async function calmDocs() {
  const [c, p] = await Promise.all([store.adminCompany().catch(() => null), store.adminProofs().catch(() => null)]);
  if (!c) return { html: `<div class="card"><div class="notice warn">${t('so.noscript')}</div></div>` };
  const docs = c.docs.filter((v) => !v.archived_at && !c.docs.some((z) => z.series === v.series && z.version > v.version)); const proof = (k) => ((p && p.list) || []).find((x) => x.code === k);
  const groups = []; docs.forEach((v) => { const k = DOCS.find((x) => x.cat === v.category); const n = k ? k.k : 'outro'; let g = groups.find((y) => y.k === n); if (!g) { g = { k: n, l: [] }; groups.push(g); } g.l.push(v); });
  const miss = ['cnpj', 'contrato', 'alvara', 'simples', 'cpl'].map((k) => DOCS.find((d) => d.k === k)).filter((d) => !docs.some((v) => v.category === d.cat));
  const es = ((p && p.list) || []).filter((x) => x.area === 'esocial' && !x.vault_id);
  const loose = p ? DOCS.filter((d) => d.proofs.length).map((d) => ({ d, v: docs.find((v) => v.category === d.cat), x: proof(d.proofs[0]) })).filter((y) => y.v && y.x && !y.x.vault_id) : [];
  return {
    html: `<div class="sc-card"><div class="sc-drop" id="sc-drop">${ico('plus')}<b>${t('sc.d.add')}</b><p class="sc-mut">${t('sc.d.hint')}</p><label class="btn">${t('sc.d.choose')}<input type="file" id="sc-file" hidden></label></div>
        <form id="sc-ask" hidden><h2 id="sc-ask-h"></h2><p class="sc-mut" id="sc-ask-f"></p><div class="field"><label for="sc-kind">${t('sc.d.what')}</label><select id="sc-kind" name="kind">${DOCS.map((x) => `<option value="${x.k}">${t(`sc.k.${x.k}`)}</option>`).join('')}</select></div><p class="sc-said" id="sc-read" hidden></p><button class="btn block">${t('sc.d.put')}</button><button type="button" class="btn ghost block" id="sc-no">${t('sc.cancel')}</button></form></div>
      ${loose.map((y) => `<div class="sc-card sc-link"><div><b>${t(`sc.k.${y.d.k}`)}</b><p class="sc-mut">${t('sc.d.loose')}</p></div><button type="button" class="btn small" data-sc-link="${esc(y.x.code)}" data-v="${esc(y.v.id)}">${t('sc.d.link')}</button></div>`).join('')}
      ${groups.filter((g) => g.k !== 'constituicao').map((g) => fold(t(`sc.k.${g.k}`), g.l.map((v) => `<details class="sc-row"><summary><span class="sc-ic">${ico('ok')}</span><b>${esc(v.title)}</b><i aria-hidden="true"></i></summary><div class="sc-bub"><p class="sc-mut">${[v.issuer, v.ref, v.doc_date ? day(v.doc_date) : '', v.expires_on ? t('va.exp', { d: day(v.expires_on) }) : ''].filter(Boolean).map((z) => esc(z)).join(' · ')}</p><p class="sc-acts"><button type="button" class="btn small" data-sc-dl="${esc(v.path)}" data-n="${esc(v.file_name)}">${t('sc.open')}</button></p></div></details>`).join(''), g.l.length, groups.length < 3)).join('')}
      ${fold(t('sc.d.miss'), miss.map((d) => `<details class="sc-row"><summary><b>${t(`sc.k.${d.k}`)}</b><i aria-hidden="true"></i></summary><div class="sc-bub"><p>${t(`sc.kw.${d.k}`)}</p></div></details>`).join('') + (es.length ? `<details class="sc-row"><summary><b>${t('sc.d.es', { n: es.length })}</b><i aria-hidden="true"></i></summary><div class="sc-bub"><p>${t('sc.kw.esocial')}</p></div></details>` : ''), miss.length + (es.length ? 1 : 0))}
      ${groups.filter((g) => g.k === 'constituicao').map((g) => fold(t('sc.d.birth'), `<p class="sc-mut sc-month">${t('sc.d.birth.d')}</p>${g.l.slice().sort((x, y) => x.title.localeCompare(y.title)).map((v) => `<details class="sc-row"><summary><span class="sc-ic">${ico('ok')}</span><b>${esc(v.title)}</b><i aria-hidden="true"></i></summary><div class="sc-bub"><p class="sc-mut">${[v.issuer, v.ref, v.doc_date ? day(v.doc_date) : '', v.expires_on ? t('va.exp', { d: day(v.expires_on) }) : ''].filter(Boolean).map((z) => esc(z)).join(' · ')}</p><p class="sc-acts"><button type="button" class="btn small" data-sc-dl="${esc(v.path)}" data-n="${esc(v.file_name)}">${t('sc.open')}</button></p></div></details>`).join('')}`, g.l.length)).join('')}
      <p class="sc-foot"><a href="#/cofre">${t('sc.d.full')}</a> · <a href="#/provas">${t('sc.d.proofs')}</a></p>`,
    mount(root, ctx) {
      const inp = root.querySelector('#sc-file'); const drop = root.querySelector('#sc-drop'); const f = root.querySelector('#sc-ask'); const kind = f.querySelector('select'); const said = f.querySelector('#sc-read'); let file = null; let xml = null;
      const pick = async (x) => {
        if (!x) return; if (x.size > 20 * 1048576) { notify(tRaw('va.big')); return; }
        file = x; xml = null; said.hidden = true;
        if (/\.xml$/i.test(x.name)) { const r = readEsocial(await x.text().catch(() => '')); if (r) { const fc = c.facts.find((y) => y.key === 'cnpj' && !y.valid_to); if (fc && r.cnpj && String(fc.value).replace(/\D/g, '').indexOf(r.cnpj.slice(0, 8)) !== 0) r.ok = false; xml = r; said.hidden = false; const z = proof(r.code); said.textContent = tRaw(r.ok ? 'sc.d.read' : 'sc.d.readko', { t: z ? (getLang() === 'pt' ? z.title_pt : z.title_fr) : r.code }); } }
        kind.value = xml ? 'esocial' : (DOCS.find((d) => d.rx.test(x.name)) || DOCS[DOCS.length - 1]).k;
        f.querySelector('#sc-ask-h').textContent = tRaw('sc.d.ask'); f.querySelector('#sc-ask-f').textContent = x.name; drop.hidden = true; f.hidden = false; f.scrollIntoView({ block: 'center' });
      };
      inp.onchange = () => pick(inp.files[0]);
      drop.ondragover = (e) => { e.preventDefault(); drop.classList.add('on'); }; drop.ondragleave = () => drop.classList.remove('on');
      drop.ondrop = (e) => { e.preventDefault(); drop.classList.remove('on'); pick(e.dataTransfer.files[0]); };
      root.querySelector('#sc-no').onclick = () => { file = null; inp.value = ''; f.hidden = true; drop.hidden = false; };
      f.onsubmit = async (e) => {
        e.preventDefault(); if (!file) return; const b = f.querySelector('button'); b.disabled = true;
        try {
          const d = DOCS.find((x) => x.k === kind.value); const isX = xml && d.k === 'esocial'; const z = isX ? proof(xml.code) : d.proofs.map(proof).find(Boolean);
          const sha = hex(await crypto.subtle.digest('SHA-256', await file.arrayBuffer()));
          if (c.docs.some((v) => v.sha256 === sha && !v.archived_at)) { notify(tRaw('so.err.duplicate')); b.disabled = false; return; }
          const path = await store.vaultUpload(d.cat, sha, file); const title = isX && z ? `eSocial · ${z.title_pt}` : d.k === 'outro' ? file.name.slice(0, 160) : tRaw(`sc.k.${d.k}`);
          const r = await store.adminVaultAdd({ series: '', category: d.cat, title, issuer: d.by, ref: isX ? xml.ref : '', doc_date: isX && xml.at ? xml.at.slice(0, 10) : '', expires_on: '', original: true, path, file_name: file.name, mime: file.type || 'application/octet-stream', bytes: file.size, sha256: sha });
          if (!r || !r.ok) { notify(tRaw('err.generic')); b.disabled = false; return; }
          if (z && (!isX || xml.ok)) { const at = isX && xml.at ? { ref: xml.ref, seen: xml.at.slice(0, 10), time: xml.at.slice(11, 16) } : {}; const y = await link(z, r.id, at).catch(() => null); if (!y || !y.ok) { ctx.refresh(tRaw('sc.d.nolink')); return; } }
          ctx.refresh(tRaw('sc.d.done'));
        } catch (err) { notify(tRaw('err.generic')); b.disabled = false; }
      };
      root.querySelectorAll('[data-sc-link]').forEach((b) => { b.onclick = async () => { b.disabled = true; const r = await link(proof(b.dataset.scLink), b.dataset.v).catch(() => null); if (r && r.ok) ctx.refresh(tRaw('sc.bravo')); else { b.disabled = false; notify(tRaw('err.generic')); } }; });
      root.querySelectorAll('[data-sc-dl]').forEach((b) => { b.onclick = async () => { const u = await store.vaultUrl(b.dataset.scDl, b.dataset.n).catch(() => null); if (u) openFile({ src: u, name: b.dataset.n }); else notify(tRaw('err.generic')); }; });
    },
  };
}

/* ---------- Finances et Ma société ---------- */
const go = (k, href) => `<details class="sc-row"><summary><b>${t(`sc.g.${k}`)}</b><i aria-hidden="true"></i></summary><div class="sc-bub"><p>${t(`sc.gw.${k}`)}</p><p class="sc-acts"><a class="btn small" href="${href}">${t('sc.open')}</a></p></div></details>`;
export async function calmMoney() {
  const c = await store.adminCompany().catch(() => null); const on = !!(c && c.funds.open); const rows = [['fact', '#/factures'], ['simples', '#/simples'], ['decl', '#/declaracoes'], ['compta', '#/compta'], ['optim', '#/optim']].map(([k, h]) => go(k, h)).join('');
  return { html: `${on ? '' : `<div class="sc-card sc-mid">${ico('money')}<h2>${t('sc.m.calm')}</h2><p class="sc-mut">${t('sc.m.calm.d')}</p></div>`}${fold(t('sc.m.tools'), rows, 5, on)}` };
}
const FACTS = ['razao_social', 'cnpj', 'situacao', 'inscricao_municipal', 'regime', 'capital', 'cnae', 'alvara'];
export async function calmCompany() {
  const [c, w] = await Promise.all([store.adminCompany().catch(() => null), store.adminWatch().catch(() => null)]);
  if (!c) return { html: `<div class="card"><div class="notice warn">${t('so.noscript')}</div></div>` };
  const fact = (k) => c.facts.find((f) => f.key === k && !f.valid_to); const pts = c.points.filter((x) => !x.closed_at); const mute = w ? w.sources.filter((s) => s.silent >= 2).length : 0;
  const ws = !w ? t('sc.c.w.na') : w.items.length ? t(w.items.length === 1 ? 'sc.news1' : 'sc.newsn', { n: w.items.length }) : mute ? t('sc.c.w.mute', { n: mute }) : t('sc.c.w.ok');
  return {
    html: `<div class="sc-card sc-co"><div><b>${esc(c.settings.name || 'KOMBRIO')}</b><p class="sc-mut">${fact('cnpj') ? esc(fmtTaxId(fact('cnpj').value)) : ''}</p></div><span class="badge ${c.funds.open ? 'ok' : ''}">${t(c.funds.open ? 'sc.live' : 'sc.prep')}</span></div>
      ${fold(t('sc.c.facts'), FACTS.map(fact).filter(Boolean).map((f) => `<details class="sc-row"><summary><span class="sc-lb">${t(`so.f.${f.key}`)}</span><b>${esc(f.key === 'cnpj' ? fmtTaxId(f.value) : f.value)}</b><i aria-hidden="true"></i></summary><div class="sc-bub"><p class="sc-mut">${t('so.since', { d: day(f.valid_from) })}${f.source ? ` · ${esc(f.source)}` : ''}</p></div></details>`).join(''), FACTS.filter(fact).length)}
      ${fold(t('sc.c.watch'), `<div class="sc-bub sc-flat"><p>${ws}</p><p class="sc-mut">${t('sc.c.watch.d')}</p><p class="sc-acts"><a class="btn small" href="#/veille">${t('sc.open')}</a></p></div>`, w ? w.items.length : '?', !!(w && w.items.length))}
      ${fold(t('sc.c.points'), pts.map((x) => `<details class="sc-row"><summary><b>${esc(x.title)}</b><i aria-hidden="true"></i></summary><div class="sc-bub">${x.detail ? `<p>${esc(x.detail)}</p>` : ''}<p class="sc-acts"><a class="btn small" href="#/pilotage">${t('sc.open')}</a></p></div></details>`).join(''), pts.length)}
      ${fold(t('sc.c.more'), [['dte', '#/comunicacoes'], ['cal', '#/agenda'], ['provas', '#/provas'], ['cofre', '#/cofre'], ['regles', '#/regles'], ['ltda', '#/ltda'], ['pilot', '#/pilotage']].map(([k, h]) => go(k, h)).join(''), 7)}`,
  };
}

/* ---------- Argent, Réseau, Réglages (v193) ---------- */
const PATHS = { in: '<path d="M12 4v13M6 11l6 6 6-6M4 21h16"/>', out: '<path d="M12 20V7M6 13l6-6 6 6M4 3h16"/>', list: '<path d="M8 6h13M8 12h13M8 18h13M3 6h.01M3 12h.01M3 18h.01"/>', shop: '<path d="M4 9h16v11H4zM3 9l2-5h14l2 5M9 20v-6h6v6"/>', people: '<circle cx="9" cy="8" r="4"/><path d="M2 21a7 7 0 0 1 14 0M17 4a4 4 0 0 1 0 8M19 15a7 7 0 0 1 3 6"/>', key: '<circle cx="8" cy="15" r="4"/><path d="m11 12 9-9M17 6l3 3"/>', tag: '<path d="M3 12V4h8l10 10-8 8Z"/><path d="M7.5 8h.01"/>', chart: '<path d="M4 20V10M10 20V4M16 20v-7M22 20H2"/>', map: '<path d="M12 21s7-6 7-12a7 7 0 0 0-14 0c0 6 7 12 7 12Z"/><circle cx="12" cy="9" r="2.5"/>', book: '<path d="M5 4h14v17l-7-4-7 4Z"/>', gift: '<path d="M4 11h16v10H4zM3 7h18v4H3zM12 7v14M12 7c-5 0-5-5-2-5 2 0 2 5 2 5s0-5 2-5c3 0 3 5-2 5"/>' };
const pic = (n) => `<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">${PATHS[n]}</svg>`;
const bigTile = (k, icon, color, n) => `<a class="sc-tile sc-${color}" href="#/${k}">${pic(icon)}<b>${t(`sc.tile.${k}`)}</b><small>${n ? t(n === 1 ? 'sc.do1' : 'sc.don', { n }) : t('sc.calm')}</small></a>`;
const more = (k, n) => `<details class="sc-row"><summary>${n ? `<span class="sc-n">${n}</span>` : ''}<b>${t(`admin.tab.${k}`)}</b><i aria-hidden="true"></i></summary><div class="sc-bub"><p>${t(`admin.desc.${k}`)}</p><p class="sc-acts"><a class="btn small" href="#/${k}">${t('sc.open')}</a></p></div></details>`;
const section = (title, keys, todo, open) => fold(title, keys.map((k) => more(k, todo[k])).join(''), '', open);
const head = (n, okTitle, okText) => `<div class="sc-hero is-${n ? 'warn' : 'ok'}"><h1>${n ? t(n === 1 ? 'sc.h.one' : 'sc.h.many', { n }) : t(okTitle)}</h1><p>${t(n ? 'sc.h.todo.d' : okText)}</p></div>`;
const total = (todo, keys) => keys.reduce((n, k) => n + (todo[k] || 0), 0);
// Argent : ce qui entre, ce qui sort. L'INSS garde sa date dans les échéances, il n'allume pas le bandeau.
export async function calmMoneyIn({ todo = {} }) {
  const n = total(todo, ['payments', 'payouts', 'pix', 'transactions']);
  return { bare: true, html: `${head(n, 'sc.money.ok', 'sc.money.ok.d')}<div class="sc-tiles">${bigTile('payments', 'in', 'green', todo.payments)}${bigTile('payouts', 'out', 'yellow', todo.payouts)}${bigTile('transactions', 'list', 'blue', todo.transactions)}${bigTile('pix', 'key', 'violet', todo.pix)}</div>${section(t('sc.also'), ['releve', 'inss'], todo, true)}` };
}
export async function calmNetwork({ todo = {}, partnerList = [], guides = [] }) {
  const n = total(todo, ['partners', 'validations', 'accountants']); const g = guides.filter((x) => x.status === 'validated').length; const p = partnerList.filter((x) => x.status === 'active').length;
  return { bare: true, html: `${head(n, 'sc.net.ok', 'sc.net.ok.d')}<div class="sc-tiles sc-two"><a class="sc-tile sc-green" href="#/partners">${pic('shop')}<b>${t('sc.tile.partners')}</b><small>${t(p === 1 ? 'sc.act1' : 'sc.actn', { n: p })}</small></a><a class="sc-tile sc-yellow" href="#/validations">${pic('people')}<b>${t('sc.tile.validations')}</b><small>${t(g === 1 ? 'sc.act1' : 'sc.actn', { n: g })}</small></a><a class="sc-tile sc-blue" href="#/origins">${pic('map')}<b>${t('sc.tile.origins')}</b><small>${t('sc.tile.origins.d')}</small></a></div>${section(t('sc.also'), ['accountants'], todo, true)}` };
}
export async function calmSettings({ todo = {} }) {
  return { bare: true, html: `${head(todo.plans || 0, 'sc.set.ok', 'sc.set.ok.d')}<div class="sc-tiles">${bigTile('plans', 'tag', 'green', todo.plans)}<a class="sc-tile sc-yellow" href="#/trends">${pic('chart')}<b>${t('sc.tile.trends')}</b><small>${t('sc.tile.trends.d')}</small></a><a class="sc-tile sc-blue" href="#/cities">${pic('map')}<b>${t('sc.tile.cities')}</b><small>${t('sc.tile.cities.d')}</small></a><a class="sc-tile sc-violet" href="#/journal">${pic('book')}<b>${t('sc.tile.journal')}</b><small>${t('sc.tile.journal.d')}</small></a></div>` };
}
