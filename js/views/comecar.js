// v225 (plan de communication, 10/12/2026) : page « Comece aqui », ouverte SANS compte.
// Établissement : app.kombrio.com.br/partner/#/comecar (pt, fr) · Guide : app.kombrio.com.br/guide/#/comecar (5 langues).
// Elle ne duplique rien : elle met dans l'ordre ce qui existe déjà (démos, tutos animés, simulateur, FAQ, inscription).
// Règle publique : seulement les avantages, jamais de taux, de partage ni de règle anti-fraude.
// Vidéos : à mettre dans VIDEOS quand elles existent (fichier .mp4 léger dans /videos/) ; rien ne s'affiche avant.
import { t } from '../i18n.js';
import { esc } from '../util.js';
import { TUTOS } from './tuto.js';

const VIDEOS = { partner: [], guide: [] };   // ex. { src: '../videos/p1.mp4', title: 'cq.v.p1' }

const ROOT = new URL('../../', import.meta.url).href;   // https://app.kombrio.com.br/ (ce fichier est dans js/views/)
const SITE = 'https://kombrio.com.br/';

const link = (href, label, hint, ext) => `<li><a href="${esc(href)}"${ext ? ' target="_blank" rel="noopener"' : ''}><b>${t(label)}</b>${hint ? `<small>${t(hint)}</small>` : ''}</a></li>`;
const tuto = (kind, id) => `<a href="#/tuto/${esc(id)}"><span class="tu-play" aria-hidden="true"></span>${t(TUTOS[kind][id].title)}</a>`;
const step = (n, title, body) => `<section class="card cq-step"><h2><span class="cq-n" aria-hidden="true">${n}</span>${t(title)}</h2>${body}</section>`;
const videos = (kind) => (VIDEOS[kind] || []).length ? `<section class="card"><h2>${t('cq.videos')}</h2><div class="cq-videos">${VIDEOS[kind].map((v) =>
  `<figure><video src="${esc(v.src)}" controls playsinline preload="metadata"></video><figcaption>${t(v.title)}</figcaption></figure>`).join('')}</div></section>` : '';

export function startHereView(kind) {
  const back = `<a class="ios-back no-print" href="#/"><span aria-hidden="true">‹</span> ${t('ia.back')}</a>`;
  if (kind === 'guide') {
    return { html: `<div class="cq-wrap">${back}
      <h1>${t('cq.title')}</h1><p class="lead">${t('cq.g.lead')}</p>
      ${videos('guide')}
      ${step(1, 'cq.g.s1', `<p class="hint">${t('cq.g.s1.hint')}</p><a class="btn block" href="#/">${t('cq.g.s1.btn')}</a>`)}
      ${step(2, 'cq.g.s2', `<p class="hint">${t('cq.g.s2.hint')}</p><div class="tu-links">${tuto('guide', 'client')}</div>`)}
      ${step(3, 'cq.g.s3', `<p class="hint">${t('cq.g.s3.hint')}</p><div class="tu-links">${tuto('guide', 'track')}${tuto('guide', 'pix')}</div>`)}
      ${step(4, 'cq.g.s4', `<p class="hint">${t('cq.g.s4.hint')}</p>`)}
      <section class="card"><h2>${t('cq.more')}</h2><ul class="cq-list">
        ${link(`${SITE}guias.html`, 'cq.g.site', 'cq.g.site.hint', true)}
        ${link(`${SITE}faq.html`, 'cq.faq', 'cq.faq.hint', true)}
        ${link('#/instalar', 'cq.install', 'cq.install.hint')}</ul></section>
      <p class="hint">${t('cq.free')}</p></div>` };
  }
  return { html: `<div class="cq-wrap">${back}
    <h1>${t('cq.title')}</h1><p class="lead">${t('cq.p.lead')}</p>
    ${videos('partner')}
    ${step(1, 'cq.p.s1', `<ul class="cq-list">${link(`${ROOT}demo/`, 'cq.p.demo', 'cq.p.demo.hint', true)}${link(`${ROOT}demo/gerente.html`, 'cq.p.mgr', 'cq.p.mgr.hint', true)}</ul>`)}
    ${step(2, 'cq.p.s2', `<p class="hint">${t('cq.p.s2.hint')}</p><div class="tu-links">${['present', 'scan', 'staff', 'pay'].map((id) => tuto('partner', id)).join('')}</div>
      <ul class="cq-list">${link(`${ROOT}demo/caixa.html`, 'cq.p.cash', 'cq.p.cash.hint', true)}</ul>`)}
    ${step(3, 'cq.p.s3', `<p class="hint">${t('cq.p.s3.hint')}</p><a class="btn secondary block" href="#/simulador">${t('cq.p.s3.btn')}</a>`)}
    ${step(4, 'cq.p.s4', `<p class="hint">${t('cq.p.s4.hint')}</p><a class="btn block" href="#/parceria">${t('cq.p.s4.btn')}</a>`)}
    <section class="card"><h2>${t('cq.more')}</h2><ul class="cq-list">
      ${link(`${SITE}faq.html`, 'cq.faq', 'cq.faq.hint', true)}
      ${link(`${SITE}integracoes.html`, 'cq.p.pos', 'cq.p.pos.hint', true)}
      ${link('#/instalar', 'cq.install', 'cq.install.hint')}</ul></section></div>` };
}

// Lien d'accueil (écran de connexion) vers cette page.
export const startHereLink = () => `<a class="card ia-homelink cq-homelink" href="#/comecar"><span class="tu-play" aria-hidden="true"></span><span>${t('cq.home.link')}</span><b>›</b></a>`;
