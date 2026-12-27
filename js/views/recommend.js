// v207 (décision de JC, 08/12/2026) : le parrainage devient la « recommandation ».
// Personne ne gagne rien : on note seulement « recommandé par ». Trois sens :
//   guide → guide (#/indicacao), établissement → guide et établissement → établissement (#/p/<clé>/recomendar).
import { t, tRaw, getLang } from '../i18n.js';
import { esc, fmtDay, notify, appLink } from '../util.js';
import * as store from '../store.js';
import { withOrigin, partnerOrigin } from '../origin.js';
import { tip } from './shared.js';
import { ic } from '../icons.js';

const shareCard = (id, title, msg, link, hint = '') => `<div class="card">
    <h2>${title}</h2>${hint ? `<p class="hint">${hint}</p>` : ''}
    <div class="grid2">
      <a class="btn" target="_blank" rel="noopener" href="https://wa.me/?text=${encodeURIComponent(msg)}">${t('reco.wa')}</a>
      <button type="button" class="btn secondary" data-reco-copy="${esc(link)}" id="${id}">${t('reco.copy')}</button>
    </div>
  </div>`;

const listCard = (list) => {
  const lang = getLang();
  const item = (x) => `<li class="spread"><span><b>${esc(x.name || '?')}</b><br><small class="hint">${t(`reco.kind.${x.kind === 'partner' ? 'partner' : 'guide'}`)}</small></span>
      <small class="hint">${x.at ? fmtDay(String(x.at).slice(0, 10), lang) : ''}</small></li>`;
  return `<div class="card"><h2>${t('reco.list.h')}${list.length ? ` · ${list.length}` : ''}</h2>
    ${list.length ? `<ul class="list">${list.map(item).join('')}</ul>` : `<p class="hint">${t('reco.list.none')}</p>`}</div>`;
};

const head = () => `<div class="ios-head"><h1 class="ios-title">${t('reco.title')} ${tip('reco.hint')}</h1></div>`;

function mountCopy(root) {
  root.querySelectorAll('[data-reco-copy]').forEach((b) => {
    b.onclick = async () => {
      const link = b.dataset.recoCopy;
      try { await navigator.clipboard.writeText(link); notify(tRaw('reco.copied')); } catch { window.prompt(tRaw('reco.copy'), link); }
    };
  });
}

// Guide : recommander un autre guide (lien ?ref=CODE, déjà lu à l'inscription) ou inviter un établissement (v225).
export async function guideRecoView(back) {
  const r = await store.myRecommendations();
  if (!r || !r.code) return { html: `${back}${head()}<div class="notice">${t('reco.wait')}</div>` };
  const link = `${appLink('guide')}?ref=${encodeURIComponent(r.code)}`;
  // v225 : inviter un établissement où le guide emmène déjà ses clients (origine = code du guide, lue par origin_resolve, script 108).
  const pLink = withOrigin(appLink('partner', 'parceria'), r.code);
  return {
    html: `${back}${head()}
      ${shareCard('reco-g', `${ic('users', 'ic-s')} ${t('reco.guide.h')}`, tRaw('reco.msg.g2g', { link }), link)}
      ${shareCard('reco-p', `${ic('pin', 'ic-s')} ${t('reco.partner.h')}`, tRaw('reco.msg.g2p', { link: pLink }), pLink, t('reco.g2p.hint'))}
      ${listCard(r.list || [])}`,
    mount: mountCopy,
  };
}

// Établissement : recommander un guide ou un autre établissement (lien ?o=KP-…).
export async function partnerRecoView(space) {
  const { key, partner } = space;
  const back = `<a class="ios-back no-print" href="#/p/${encodeURIComponent(key)}/config"><span aria-hidden="true">‹</span> ${t('ios.back.settings')}</a>`;
  const r = await store.partnerRecommendations(key);
  const code = partnerOrigin(partner.id);
  const gLink = withOrigin(appLink('guide'), code);
  const pLink = withOrigin(appLink('partner', 'parceria'), code);
  return {
    html: `${back}${head()}
      ${shareCard('reco-g', `${ic('users', 'ic-s')} ${t('reco.guide.h')}`, tRaw('bt.invite.wa', { name: partner.name, link: gLink }), gLink)}
      ${shareCard('reco-p', `${ic('pin', 'ic-s')} ${t('reco.partner.h')}`, tRaw('reco.msg.p2p', { name: partner.name, link: pLink }), pLink)}
      ${listCard((r && r.list) || [])}`,
    mount: mountCopy,
  };
}
