// v167 : « Meu plano » — le gérant voit les trois offres et choisit (écran obligatoire à la fin des 30 jours : gate).
import { t, tRaw, getLang } from '../i18n.js';
import { esc, cents, fmtDay, notify } from '../util.js';
import * as store from '../store.js';

const ORDER = ['essencial', 'profissional', 'business'];
const BASE = ['commissions', 'receipts', 'dashboard', 'invites', 'protections', 'team', 'accountant_view'];

export async function plansView(space, ctx, gate = false) {
  const lang = getLang(), key = space.key;
  const cur = (n) => cents(n, space.city.currency, lang);
  const back = gate ? '' : `<a class="ios-back no-print" href="#/p/${encodeURIComponent(key)}/config"><span aria-hidden="true">‹</span> ${t('pd.tab.config')}</a>`;
  const d = await store.partnerPlans(key).catch(() => null);
  if (!d || !d.open) return { html: `${back}<div class="notice">${t('mp.soon')}</div>` };
  const c = d.current, g = d.group;
  const locked = c && c.via === 'group' && !(g && g.owner);
  const rank = (code) => ORDER.indexOf(code);
  const total = (p) => p.price_cents + (p.code === 'business' && g ? Math.max(0, g.shops - p.included) * (p.extra_cents || 0) : 0);
  const card = (p, i) => {
    const before = i ? d.plans[i - 1] : null;
    const extra = p.features.filter((k) => !before || !before.features.includes(k));
    const mine = c && c.plan === p.code;
    const canBiz = p.code !== 'business' || (g && g.owner);
    const price = mine ? c.price_cents : p.price_cents;
    const label = mine ? (c.next_on ? t('mp.keep') : '') : c && rank(p.code) < rank(c.plan) ? t('mp.down', { plan: tRaw(`plan.${p.code}`) }) : t('mp.take', { plan: tRaw(`plan.${p.code}`) });
    return `<div class="card"${mine ? ' style="outline:2px solid var(--brand, #007E67)"' : ''}>
      <div class="spread"><h2 style="margin:0">${t(`plan.${p.code}`)}</h2>${mine ? `<span class="badge ok">${t('mp.mine')}</span>` : ''}</div>
      <p style="margin:6px 0"><b style="font-size:1.6em">${cur(price)}</b> <span class="hint">${t('mp.month')}</span></p>
      <p class="hint" style="margin:0 0 8px">${t('mp.fee')}</p>
      ${p.code === 'business' ? `<p class="hint">${t('mp.biz', { n: p.included, extra: cur(p.extra_cents || 0) })}${g && g.owner ? ` ${t('mp.biz.total', { n: g.shops, total: cur(mine ? c.price_cents + Math.max(0, g.shops - c.included) * (c.extra_cents || 0) : total(p)) })}` : ''}</p>` : ''}
      <ul class="team-rules" style="list-style:none;padding-left:0">${before ? `<li><b>${t('mp.plus', { plan: tRaw(`plan.${before.code}`) })}</b></li>` : BASE.map((k) => `<li>✓ ${t(`plan.f.${k}`)}</li>`).join('')}${extra.map((k) => `<li>✓ ${t(`plan.f.${k}`)}</li>`).join('')}</ul>
      ${locked ? '' : !canBiz ? `<p class="hint">${t('mp.biz.group')}</p>` : label ? `<button type="button" class="btn block${mine || (c && rank(p.code) < rank(c.plan)) ? ' ghost' : ''}" data-take="${esc(p.code)}">${label}</button>` : ''}</div>`;
  };
  const tr = d.trial;
  const intro = gate ? `<div class="card" style="text-align:center"><h1 style="margin:0 0 6px">${t('mp.gate.title')}</h1><p class="hint" style="margin:0">${t('mp.gate.text')}</p></div>`
    : `<div class="ios-head"><h1 class="ios-title">${t('mp.title')}</h1></div>`;
  return {
    html: `${back}${intro}
      ${d.overdue ? `<div class="notice bad">${t('mp.overdue')}</div>` : ''}
      ${tr && tr.state === 'active' ? `<div class="notice">${t('mp.trial', { date: fmtDay(tr.until, lang) })}</div>` : ''}
      ${locked ? `<div class="notice">${t('mp.locked', { group: g ? g.name : '' })}</div>` : ''}
      ${c && c.next_on ? `<div class="notice warn">${c.next_plan ? t('mp.next', { plan: tRaw(`plan.${c.next_plan}`), date: fmtDay(c.next_on, lang) }) : t('mp.next.none', { date: fmtDay(c.next_on, lang) })}</div>` : ''}
      ${d.plans.map(card).join('')}
      <p class="hint">${t('mp.foot')}</p>`,
    mount(root, cx) {
      root.querySelectorAll('[data-take]').forEach((b) => { b.onclick = async () => {
        const p = d.plans.find((x) => x.code === b.dataset.take);
        const down = c && rank(p.code) < rank(c.plan), keep = c && c.plan === p.code;
        const start = tr && tr.state === 'active' ? tRaw('mp.cf.after', { date: fmtDay(tr.until, lang) }) : tRaw('mp.cf.now');
        const msg = keep ? tRaw('mp.cf.keep') : down ? tRaw(c.via === 'group' ? 'mp.cf.down.group' : 'mp.cf.down', { plan: tRaw(`plan.${p.code}`) })
          : tRaw(p.price_cents ? 'mp.cf.pay' : 'mp.cf.free', { plan: tRaw(`plan.${p.code}`), price: cur(total(p)), start });
        if (!confirm(msg)) return;
        b.disabled = true;
        const r = await store.partnerChoosePlan(key, p.code).catch(() => null);
        if (!r || !r.ok) { b.disabled = false; notify(tRaw(r && ['owner', 'group'].includes(r.reason) ? `mp.err.${r.reason}` : 'err.generic')); return; }
        const done = r.when === 'later' ? tRaw('mp.ok.later', { date: fmtDay(r.on, lang) }) : tRaw(r.when === 'kept' ? 'mp.ok.kept' : 'mp.ok.now', { plan: tRaw(`plan.${p.code}`) });
        cx.refresh(done);
      }; });
    },
  };
}

// v168 : une fonction est-elle ouverte ? (offres fermées ou script pas lancé : toujours oui)
export function canUse(space, key) {
  const p = space && space.mode2Terms && space.mode2Terms.plan;
  return !p || !p.open || !p.features || p.features.includes(key);
}
// Carte « cadenas » : la fonction reste visible, avec l'offre où elle est disponible.
export function lockHtml(space, title, plan = 'profissional') {
  return `<div class="card"><h2 style="margin:0 0 4px">${title}</h2><p class="hint" style="margin:0 0 10px">🔒 ${t('lock.text', { plan: tRaw(`plan.${plan}`) })}</p>
    <a class="btn small" href="#/p/${encodeURIComponent(space.key)}/plano">${t('lock.see')}</a></div>`;
}
