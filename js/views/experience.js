// v213 (script 134) : mode Expérience — maquette validée par JC le 08/12/2026 (ROC Sail, Rio2Fly, vans, hélicoptères).
//   - Gérant : « Passeios e comissões » (#/p/<clé>/comissao/passeios) : la carte des sorties, une commission par formule.
//   - Après le scan : l'équipe touche la sortie, la formule, les passagers et « quem recebeu o pagamento » ; pas de table,
//     pas de couverts, pas d'addition. La commission est calculée par le serveur (declare_experience).
//   - Carte bancaire : +6 % payés par le client, hors commission (rien à saisir). « O guia cobrou » : commission 0, trace gardée.
import { t, tRaw } from '../i18n.js';
import { esc, notify, parseCents } from '../util.js';
import * as store from '../store.js';
import { tip } from './shared.js';

const pctTxt = (r) => `${String(Math.round(Number(r) * 10000) / 100).replace('.', ',')} %`;
const money = (cents) => (cents ? (cents / 100).toFixed(2).replace('.', ',') : '');

// Texte court de la commission d'une formule (gérant et guide).
export function itemRule(i, c, tier) {
  if (i.rule === 'fixed') return tRaw('xp.r.fixed', { amount: c(i.amount_cents || 0) });
  if (i.rule === 'pp') return tRaw('xp.r.pp', { amount: c(i.amount_cents || 0) }) + (i.child_cents != null ? ` · ${tRaw('xp.r.child', { amount: c(i.child_cents) })}` : '');
  return pctTxt(i.rate || 0) + (i.tier && tier && tier.rate ? ` · ${tRaw('xp.r.tier', { rate: pctTxt(tier.rate), n: (tier.after || 0) + 1 })}` : '');
}
const groups = (items) => {
  const out = [];
  items.forEach((i) => { let g = out.find((x) => x.grp === i.grp); if (!g) { g = { grp: i.grp, duration: i.duration, list: [] }; out.push(g); } g.list.push(i); });
  return out;
};

// ---------- Gérant : la carte des sorties ----------
export function itemsCard(space, c) {
  const { partner } = space;
  const items = space.items || [];
  const tier = partner.tierClients ? { rate: partner.tierRate, after: partner.tierClients } : null;
  const list = groups(items).map((g) => `<li><div class="spread"><b>${esc(g.grp)}</b><span class="hint">${esc(g.duration || '')}</span></div>
      ${g.list.map((i) => `<div class="spread xp-li"><span>${esc(i.label || tRaw('xp.single'))}${i.price_cents ? ` <span class="hint">· ${c(i.price_cents)}</span>` : ''}<br><span class="badge ok">${esc(itemRule(i, c, tier))}</span></span>
        <button type="button" class="btn ghost small" data-xp-rm="${esc(i.id)}" aria-label="${esc(tRaw('xp.remove'))}">✕</button></div>`).join('')}</li>`).join('');
  return `<div class="card"><h2 style="margin:0 0 4px">${t('xp.title')}${tip('xp.hint')}</h2>
      ${items.length ? `<ul class="list">${list}</ul>` : `<p class="hint">${t('xp.none')}</p>`}</div>
    <form class="card" id="xp-add"><h2 style="margin:0 0 8px">${t('xp.add')}</h2>
      <div class="grid2 rs-keep2">
        <div class="field"><label for="xp-g">${t('xp.f.grp')}</label><input id="xp-g" name="grp" required maxlength="60" placeholder="${esc(tRaw('xp.f.grp.ph'))}" list="xp-gl">
          <datalist id="xp-gl">${groups(items).map((g) => `<option value="${esc(g.grp)}">`).join('')}</datalist></div>
        <div class="field"><label for="xp-l">${t('xp.f.label')}</label><input id="xp-l" name="label" maxlength="60" placeholder="${esc(tRaw('xp.f.label.ph'))}"></div>
        <div class="field"><label for="xp-d">${t('xp.f.duration')}</label><input id="xp-d" name="duration" maxlength="30" placeholder="3 h"></div>
        <div class="field"><label for="xp-p">${t('xp.f.price')}</label><input id="xp-p" name="price" inputmode="decimal" placeholder="1.099,00"></div>
      </div>
      <div class="field"><label for="xp-r">${t('xp.f.rule')}</label><select id="xp-r" name="rule">
        <option value="fixed">${t('xp.rule.fixed')}</option><option value="pct">${t('xp.rule.pct')}</option><option value="pp">${t('xp.rule.pp')}</option></select></div>
      <div class="grid2 rs-keep2">
        <div class="field" data-for="fixed pp"><label for="xp-a" id="xp-a-l">${t('xp.f.amount')}</label><input id="xp-a" name="amount" inputmode="decimal" placeholder="199,00"></div>
        <div class="field" data-for="pp" hidden><label for="xp-c">${t('xp.f.child')}</label><input id="xp-c" name="child" inputmode="decimal" placeholder="33,00"></div>
        <div class="field" data-for="pp" hidden><label for="xp-cp">${t('xp.f.childprice')}</label><input id="xp-cp" name="childprice" inputmode="decimal" placeholder="220,00"></div>
        <div class="field" data-for="pct" hidden><label for="xp-t">${t('xp.f.rate')}</label><input id="xp-t" name="rate" inputmode="decimal" placeholder="10"></div>
      </div>
      <label data-for="pct" hidden style="font-weight:400;display:flex;gap:10px;align-items:flex-start;margin:0 0 10px"><input type="checkbox" name="tier" style="width:auto;margin-top:4px">
        <span>${t('xp.f.tier')}</span></label>
      <p class="hint" style="margin:0 0 10px">${t('xp.f.hint')}</p>
      <button class="btn block">${t('xp.save')}</button></form>`;
}

export function mountItemsCard(root, ctx, key) {
  root.querySelectorAll('[data-xp-rm]').forEach((b) => { b.onclick = async () => {
    if (!window.confirm(tRaw('xp.remove.confirm'))) return;
    const ok = await store.partnerItemRemove(key, b.dataset.xpRm).catch(() => false);
    if (ok) ctx.refresh(tRaw('xp.removed')); else notify(tRaw('err.generic'));
  }; });
  const f = root.querySelector('#xp-add');
  if (!f) return;
  const show = () => {
    f.querySelectorAll('[data-for]').forEach((el) => { el.hidden = !el.dataset.for.split(' ').includes(f.rule.value); });
    root.querySelector('#xp-a-l').textContent = tRaw(f.rule.value === 'pp' ? 'xp.f.adult' : 'xp.f.amount');
  };
  f.rule.onchange = show; show();
  const cts = (v) => (String(v || '').trim() === '' ? null : parseCents(String(v).replace(/R\$/g, '')));
  f.onsubmit = async (e) => {
    e.preventDefault();
    const r = f.rule.value;
    const x = { grp: f.grp.value.trim(), label: f.label.value.trim(), duration: f.duration.value.trim(), rule: r, price_cents: cts(f.price.value) };
    if (r === 'pct') { const v = Number(String(f.rate.value).replace(',', '.')); if (!(v > 0 && v <= 50)) { notify(tRaw('xp.err.rate')); return; } x.rate = Math.round(v * 100) / 10000; x.tier = f.tier.checked; }
    else { x.amount_cents = cts(f.amount.value); if (!(x.amount_cents > 0)) { notify(tRaw('xp.err.amount')); return; } }
    if (r === 'pp') { x.child_cents = cts(f.child.value); x.child_price_cents = cts(f.childprice.value); }
    const res = await store.partnerItemSave(key, x).catch(() => null);
    if (res && res.ok) ctx.refresh(tRaw('xp.saved')); else notify(tRaw('err.generic'));
  };
}

// ---------- Après le scan : l'embarquement ----------
export function xpFormHtml(items, visit, c, staff) {
  const gs = groups(items);
  return `<div id="xp" class="xp">
      <div class="field"><div class="xp-lbl">${t('xp.q.grp')}</div><div class="xp-opts" id="xp-gs">${gs.map((g, n) => `<button type="button" class="xp-opt${n ? '' : ' on'}" data-g="${n}">${esc(g.grp)}</button>`).join('')}</div></div>
      <div class="field"><div class="xp-lbl">${t('xp.q.label')}</div><div class="xp-opts" id="xp-ls"></div></div>
      <div class="field" id="xp-pp"><div class="grid2 rs-keep2">
        <div><label for="xp-ad">${t('xp.q.adults')}</label><input id="xp-ad" type="number" min="0" max="500" value="${Math.max(1, visit.peopleServed || 1)}"></div>
        <div id="xp-chw"><label for="xp-ch">${t('xp.q.children')}</label><input id="xp-ch" type="number" min="0" max="500" value="0"></div></div></div>
      <div class="field" id="xp-paidw" hidden><label for="xp-paid">${t('xp.q.paid')}</label><input id="xp-paid" inputmode="decimal" class="ios-amount">
        <p class="hint" style="margin:4px 0 0">${t('xp.q.paid.hint')}</p></div>
      <div class="field"><div class="xp-lbl">${t('xp.q.by')}</div><div class="xp-opts" id="xp-by">
        <button type="button" class="xp-opt on" data-by="client">${t('xp.by.client')}</button><button type="button" class="xp-opt" data-by="guide">${t('xp.by.guide')}</button></div></div>
      <div class="xp-res" id="xp-res"></div>
      <p class="hint" style="margin:0">${t('xp.card6')}</p>
    </div>`;
}

// Monte le choix ; renvoie une fonction qui donne la saisie (ou null si incomplète).
export function mountXpForm(root, items, c, staff) {
  const gs = groups(items);
  const st = { g: 0, l: 0, by: 'client' };
  const res = root.querySelector('#xp-res');
  const cur = () => gs[st.g].list[st.l];
  const draw = () => {
    const g = gs[st.g]; if (st.l >= g.list.length) st.l = 0;
    root.querySelectorAll('#xp-gs .xp-opt').forEach((b) => b.classList.toggle('on', Number(b.dataset.g) === st.g));
    root.querySelector('#xp-ls').innerHTML = g.list.map((i, n) => `<button type="button" class="xp-opt${n === st.l ? ' on' : ''}" data-l="${n}">${esc(i.label || tRaw('xp.single'))}</button>`).join('');
    root.querySelector('#xp-ls').closest('.field').hidden = g.list.length < 2 && !g.list[0].label;
    root.querySelectorAll('#xp-by .xp-opt').forEach((b) => b.classList.toggle('on', b.dataset.by === st.by));
    const i = cur();
    root.querySelector('#xp-chw').hidden = i.rule !== 'pp';
    root.querySelector('#xp-paidw').hidden = i.rule !== 'pct';
    const paid = root.querySelector('#xp-paid');
    if (i.rule === 'pct' && !paid.dataset.touched) paid.value = money(i.price_cents);
    const ad = Number(root.querySelector('#xp-ad').value) || 0; const ch = i.rule === 'pp' ? Number(root.querySelector('#xp-ch').value) || 0 : 0;
    let line = '';
    if (st.by === 'guide') line = `<small>${t('xp.res.guide.t')}</small><b>${c(0)}</b><span>${t('xp.res.guide', { net: i.price_cents != null && !staff && i.rule === 'fixed' ? c(i.price_cents - (i.amount_cents || 0)) : '—' })}</span>`;
    else if (staff) line = `<small>${esc(i.grp)}${i.label ? ` · ${esc(i.label)}` : ''}</small><b>${t('xp.res.staff', { n: ad + ch })}</b>`;
    else {
      const paidC = parseCents(paid.value) || 0;
      const com = i.rule === 'fixed' ? i.amount_cents || 0 : i.rule === 'pp' ? ad * (i.amount_cents || 0) + ch * (i.child_cents != null ? i.child_cents : i.amount_cents || 0) : Math.round(paidC * (i.rate || 0));
      line = `<small>${t('xp.res.com', { label: esc(`${i.grp}${i.label ? ` · ${i.label}` : ''}`) })}</small><b>${c(com)}</b><span>${esc(itemRule(i, c))}${i.tier ? ` · ${t('xp.res.tier')}` : ''}</span>`;
    }
    res.innerHTML = line;
  };
  root.querySelector('#xp-gs').onclick = (e) => { const b = e.target.closest('[data-g]'); if (b) { st.g = Number(b.dataset.g); st.l = 0; root.querySelector('#xp-paid').dataset.touched = ''; draw(); } };
  root.querySelector('#xp-ls').onclick = (e) => { const b = e.target.closest('[data-l]'); if (b) { st.l = Number(b.dataset.l); root.querySelector('#xp-paid').dataset.touched = ''; draw(); } };
  root.querySelector('#xp-by').onclick = (e) => { const b = e.target.closest('[data-by]'); if (b) { st.by = b.dataset.by; draw(); } };
  root.querySelector('#xp-paid').oninput = (e) => { e.target.dataset.touched = '1'; draw(); };
  root.querySelector('#xp-ad').oninput = draw; root.querySelector('#xp-ch').oninput = draw;
  draw();
  return () => {
    const i = cur();
    const adults = Number(root.querySelector('#xp-ad').value); const children = i.rule === 'pp' ? Number(root.querySelector('#xp-ch').value) || 0 : 0;
    if (!Number.isInteger(adults) || adults < 0 || adults + children < 1 || adults + children > 500) { notify(tRaw('partner.people.err')); return null; }
    const paidCents = i.rule === 'pct' ? parseCents(root.querySelector('#xp-paid').value) : null;
    if (i.rule === 'pct' && paidCents == null) { notify(tRaw('xp.err.paid')); return null; }
    return { itemId: i.id, adults, children, paidCents, paidBy: st.by };
  };
}

// ---------- Guide : la carte de chaque lieu ----------
export function guideItemsHtml(items, c) {
  if (!items || !items.length) return '';
  return `<div class="xp-g">${groups(items).map((g) => `<div class="xp-g-row"><b>${esc(g.grp)}</b>${g.duration ? ` <span class="hint">· ${esc(g.duration)}</span>` : ''}<br>
    ${g.list.map((i) => `<span class="badge ok">${i.label ? `${esc(i.label)} · ` : ''}${esc(itemRule(i, c, i.tier ? { rate: i.tier_rate, after: i.tier_after } : null))}</span>`).join(' ')}</div>`).join('')}
    <p class="hint" style="margin:4px 0 0">${t('xp.g.note')}</p></div>`;
}
export { pctTxt };
