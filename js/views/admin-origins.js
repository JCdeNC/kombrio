// Admin › Origine (v175, script 108) : d'où viennent les inscriptions, liens par canal, messages d'accompagnement.
import { t, tRaw, getLang } from '../i18n.js';
import { esc, fmtDay, notify, appLink } from '../util.js';
import { withOrigin } from '../origin.js';
import * as store from '../store.js';

export async function originsAdmin() {
  const d = await store.adminOrigins();
  if (!d) return { html: `<div class="card"><h2>${t('admin.tab.origins')}</h2><div class="notice warn">${t('or.noscript')}</div></div>` };
  const lang = getLang();
  const kinds = { guide: 'or.k.guide', tc: 'or.k.tc', agency: 'or.k.agency', partner: 'or.k.partner' };
  const label = (x) => x.from || tRaw(`or.s.${x.source}`);
  const groups = {};
  d.list.forEach((x) => {
    const k = `${x.source}|${label(x)}`;
    const g = groups[k] || (groups[k] = { source: x.source, name: label(x), n: 0, ok: 0 });
    g.n += 1; if (x.active) g.ok += 1;
  });
  const rows = Object.values(groups).sort((a, b) => b.n - a.n || b.ok - a.ok);
  const sent = (k) => d.sent[k] || 0;
  const linkRow = (l) => {
    const p = withOrigin(appLink('partner', 'parceria'), l.code); const g = withOrigin(appLink('guide'), l.code);
    return `<li><div class="spread"><span><b>${esc(l.label)}</b> <span class="hint">${esc(l.code)}</span></span>
      <button type="button" class="btn small ghost" data-or-set="${esc(l.code)}" data-on="${l.active ? '' : '1'}">${t(l.active ? 'or.off' : 'or.on')}</button></div>
      ${l.active ? `<p class="row" style="gap:6px;flex-wrap:wrap;margin:6px 0 0"><button type="button" class="btn small secondary" data-or-copy="${esc(p)}">${t('or.copy.p')}</button>
        <button type="button" class="btn small secondary" data-or-copy="${esc(g)}">${t('or.copy.g')}</button></p>` : ''}</li>`;
  };
  return {
    html: `<div class="card"><h2>${t('or.title')}</h2><p class="hint">${t('or.hint')}</p>
        ${rows.length ? `<div class="table-wrap"><table><tr><th>${t('or.col.from')}</th><th>${t('or.col.n')}</th><th>${t('or.col.ok')}</th></tr>
          ${rows.map((r) => `<tr><td>${esc(r.name)}${['guide', 'partner', 'accountant'].includes(r.source) ? ` <span class="hint">${t(`or.s.${r.source}`)}</span>` : ''}</td><td>${r.n}</td><td>${r.ok}</td></tr>`).join('')}</table></div>
          <details><summary>${t('or.detail', { n: d.list.length })}</summary><ul class="list">${d.list.map((x) => `<li class="spread"><span><b>${esc(x.name)}</b> <span class="hint">${t(kinds[x.kind === 'partner' ? 'partner' : x.actor] || 'or.k.guide')} · ${fmtDay(String(x.at).slice(0, 10), lang)}</span></span>
            <span class="hint">${esc(label(x))}</span></li>`).join('')}</ul></details>` : `<p class="hint">${t('or.none')}</p>`}</div>
      <div class="card"><h2>${t('or.links')}</h2><p class="hint">${t('or.links.hint')}</p>
        <form id="or-new" class="row" style="gap:8px;flex-wrap:wrap"><input name="label" required minlength="2" maxlength="60" placeholder="${esc(tRaw('or.links.ph'))}" style="flex:1;min-width:180px"><button class="btn">${t('or.links.add')}</button></form>
        <ul class="list">${d.links.map(linkRow).join('')}</ul></div>
      <div class="card"><div class="spread"><h2 style="margin:0">${t('or.nudge')}</h2><span class="badge ${d.on ? 'ok' : ''}">${t(d.on ? 'or.nudge.on' : 'or.nudge.off')}</span></div>
        <p class="hint">${t('or.nudge.hint')}</p>
        <ul class="list"><li>${t('or.nudge.p')} <span class="hint">${t('or.nudge.sent', { n: sent('p_3') + sent('p_10') })}</span></li><li>${t('or.nudge.g')} <span class="hint">${t('or.nudge.sent', { n: sent('g_3') + sent('g_10') })}</span></li>
          <li>${t('or.nudge.f')} <span class="hint">${t('or.nudge.sent', { n: sent('p_first') + sent('g_first') })}</span></li></ul>
        ${d.on && d.from ? `<p class="hint">${t('or.nudge.from', { d: fmtDay(d.from, lang) })}</p>` : ''}
        <button type="button" class="btn ${d.on ? 'secondary' : ''}" id="or-nudge">${t(d.on ? 'or.nudge.stop' : 'or.nudge.start')}</button></div>`,
    mount(root, ctx) {
      root.querySelectorAll('[data-or-copy]').forEach((b) => { b.onclick = async () => {
        try { await navigator.clipboard.writeText(b.dataset.orCopy); notify(tRaw('common.copied')); } catch (e) { window.prompt('', b.dataset.orCopy); }
      }; });
      const run = (b, fn) => async (e) => {
        if (e) e.preventDefault();
        b.disabled = true;
        const r = await fn().catch(() => null);
        if (r && r.ok) { ctx.refresh(tRaw('common.saved')); return; }
        b.disabled = false; notify(tRaw('err.generic'));
      };
      const f = root.querySelector('#or-new');
      f.onsubmit = run(f.querySelector('button'), () => store.adminOriginLink(f.label.value.trim()));
      root.querySelectorAll('[data-or-set]').forEach((b) => { b.onclick = run(b, () => store.adminOriginLink(null, b.dataset.orSet, b.dataset.on === '1')); });
      const n = root.querySelector('#or-nudge');
      const go = run(n, () => store.adminSetNudges(!d.on));
      n.onclick = () => { if (d.on || window.confirm(tRaw('or.nudge.confirm'))) go(); };
    },
  };
}
