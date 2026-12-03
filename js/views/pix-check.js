// v176 (script 109) : contrôle des Pix reçus avec le relevé bancaire, avant de confirmer (Pix des commissions et abonnements).
import { t, tRaw, getLang } from '../i18n.js';
import { esc, cents, fmtDay, fmtMoment, notify } from '../util.js';
import { parseOfx, parseCsv } from './admin-compta.js';
import * as store from '../store.js';

const OK = ['found', 'likely'];
const brl = (n) => cents(n || 0, 'BRL', getLang());
const vars = (b) => ({ d: b && b.day ? fmtDay(b.day, getLang()) : '', v: b && b.cents ? brl(b.cents) : '', f: (b && b.from) || '—', n: (b && b.lines) || 0, w: (b && b.waiting) || 0 });

// Étiquette d'un paiement (vide si le script 109 n'est pas encore lancé).
export function bankBadge(b) {
  if (!b || !b.state) return '';
  const v = vars(b);
  return `<div class="notice ${OK.includes(b.state) ? 'ok' : b.state === 'nodata' ? '' : 'warn'}" style="margin:8px 0"><b>${t(`px.${b.state}`)}</b> ${t(`px.${b.state}.d`, v)}</div>`;
}
// Import du relevé, en haut de la liste.
export function bankImportHtml(chk) {
  if (!chk) return '';
  return `<div class="notice" style="margin:8px 0">${chk.last_import ? t('px.last', { at: fmtMoment(chk.last_import, getLang()), o: esc(String(chk.last_origin || '').toUpperCase()) }) : t('px.nolast')}
    <div class="row" style="gap:8px;flex-wrap:wrap;margin-top:8px"><button type="button" class="btn small" data-px-inter>${t('ac.bank.inter')}</button>
      <label class="btn small secondary" style="cursor:pointer">${t('ac.bank.file')}<input type="file" data-px-file accept=".ofx,.csv,.txt,text/csv" style="display:none"></label></div></div>`;
}
export function mountBankImport(root, ctx) {
  const b = root.querySelector('[data-px-inter]'); const f = root.querySelector('[data-px-file]');
  const done = (r) => { if (r && r.ok) ctx.refresh(tRaw('px.imported', { n: r.new, k: r.known })); else notify(tRaw('err.generic')); };
  if (b) b.onclick = async () => {
    b.disabled = true;
    try {
      const r = await store.bankSyncInter();
      if (r && r.ok) { done(r.result); return; }
      notify(tRaw('ac.bank.inter.err', { e: (r && (r.error || r.step)) || '?' }));
    } catch (e) { notify(tRaw('ac.bank.inter.err', { e: 'inter' })); }
    b.disabled = false;
  };
  if (f) f.onchange = async () => {
    const file = f.files[0]; if (!file) return;
    try {
      const text = await file.text();
      const p = /<OFX>|<STMTTRN>/i.test(text) ? { ...parseOfx(text), origin: 'ofx' } : { ...parseCsv(text), origin: 'csv' };
      if (!p.lines.length) { notify(tRaw('ac.bank.badfile')); return; }
      if (window.confirm(tRaw('ac.bank.fileq', { n: p.lines.length }))) done(await store.bankImport(p.lines, p.origin, p.balance, p.balanceAt));
    } catch (e) { notify(tRaw('err.generic')); }
    f.value = '';
  };
}
// Confirme avec contrôle ; demande une confirmation consciente si la banque ne montre pas ce Pix.
export async function confirmWithBank(call) {
  let r = await call(false);
  if (r && r.reason === 'bank') {
    const b = r.bank || {};
    if (!window.confirm(`${tRaw(`px.${b.state}`)} ${tRaw(`px.${b.state}.d`, vars(b))}\n\n${tRaw('px.force')}`)) return null;
    r = await call(true);
  }
  return r;
}
