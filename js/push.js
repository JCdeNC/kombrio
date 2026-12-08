// v204 : notifications push du guide (Conta). Le téléphone donne une « adresse push » enregistrée par la base (script 127) ;
// la fonction Edge « push » y envoie le rappel mensuel de la clé Pix (et plus tard d'autres messages).
// iPhone : seulement si Kombrio est sur l'écran d'accueil (iOS 16.4 ou plus).
import { t, tRaw } from './i18n.js';
import { notify } from './util.js';
import * as store from './store.js';

const supported = () => 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
const iosBrowser = () => /iPhone|iPad|iPod/.test(navigator.userAgent) && !navigator.standalone;
const keyBytes = (s) => { const b = s.replace(/-/g, '+').replace(/_/g, '/'); const p = b + '='.repeat((4 - (b.length % 4)) % 4); return Uint8Array.from(atob(p), (c) => c.charCodeAt(0)); };

export function pushCard() {
  return `<div class="card no-print" id="push-card"><h2>${t('push.title')}</h2><div id="push-in"><p class="hint">…</p></div></div>`;
}

export async function mountPush(root) {
  const box = root.querySelector('#push-in'); if (!box) return;
  const show = (html) => { box.innerHTML = html; };
  if (!supported()) { show(`<p class="hint">${t(iosBrowser() ? 'push.ios' : 'push.unsupported')}</p>`); return; }
  if (Notification.permission === 'denied') { show(`<p class="hint">${t('push.denied')}</p>`); return; }
  const reg = await navigator.serviceWorker.ready.catch(() => null);
  if (!reg) { show(`<p class="hint">${t('push.unsupported')}</p>`); return; }
  const sub = await reg.pushManager.getSubscription().catch(() => null);
  if (sub && Notification.permission === 'granted') {
    const j = sub.toJSON();
    store.pushSave(j.endpoint, j.keys.p256dh, j.keys.auth, navigator.userAgent).catch(() => {});   // rattache l'appareil au guide connecté
    show(`<p><span class="badge ok">✓</span> ${t('push.on')}</p><p class="hint">${t('push.on.hint')}</p>
      <button type="button" class="btn small ghost" id="push-off">${t('push.off')}</button>`);
    box.querySelector('#push-off').onclick = async () => {
      await store.pushRemove(j.endpoint).catch(() => {});
      await sub.unsubscribe().catch(() => {});
      mountPush(root);
    };
    return;
  }
  // Clé publique chargée d'avance : sur iPhone, l'abonnement doit suivre le clic sans attente.
  const keyP = store.pushKey().catch(() => null);
  show(`<p class="hint">${t('push.why')}</p><button type="button" class="btn" id="push-on" style="width:100%">${t('push.enable')}</button>`);
  box.querySelector('#push-on').onclick = async (e) => {
    const b = e.currentTarget; b.disabled = true;
    try {
      const perm = await Notification.requestPermission();
      if (perm !== 'granted') { mountPush(root); return; }
      const key = await keyP;
      if (!key) throw new Error('key');
      const s = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: keyBytes(key) });
      const j = s.toJSON();
      const r = await store.pushSave(j.endpoint, j.keys.p256dh, j.keys.auth, navigator.userAgent);
      if (!r || r.ok === false) throw new Error('save');
      notify(tRaw('push.done'));
      mountPush(root);
    } catch {
      b.disabled = false; notify(tRaw('push.err'));
    }
  };
}
