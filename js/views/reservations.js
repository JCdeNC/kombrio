// v244 (script 154) : réservations par WhatsApp. Le client (lien c/<token>) ou le guide (fiche du séjour) demande une table
// ou une expérience ; Kombrio Reservas écrit au restaurateur en portugais ; la réponse revient ici, dans la langue de l'écran.
// Le numéro de l'établissement n'est jamais montré.
import { t, tRaw, getLang } from '../i18n.js';
import { esc, fmtDay, notify, todayIn } from '../util.js';
import * as store from '../store.js';

const OPEN = ['new', 'sent', 'asking_time', 'proposed'];
const BADGE = { proposed: 'warn', confirmed: 'ok', accepted: 'ok', refused: 'bad', declined: 'bad', failed: 'bad' };
const ERRS = ['stay', 'ended', 'day', 'time', 'people', 'note', 'partner', 'pending', 'limit', 'auth'];

// Bouton « Réserver » sur la fiche d'un lieu (kind = 'table' | 'experience').
export function bookButton(id, kind) {
  return `<button type="button" class="btn small" data-book="${esc(id)}" data-kind="${esc(kind)}">${t(kind === 'table' ? 'res.book.table' : 'res.book.exp')}</button>`;
}

// Liste des demandes du séjour, avec la réponse à donner quand l'établissement propose un autre horaire.
export function reservationsCard(list, { asGuide = false } = {}) {
  if (!list || !list.length) return '';
  const lang = getLang();
  const item = (r) => `<li>
    <div class="spread"><b>${esc(r.partner)}</b><span class="badge ${BADGE[r.status] || ''}">${t(`res.s.${r.status}`)}</span></div>
    <div class="hint">${fmtDay(r.day, lang)} · ${esc(r.time)} · ${t('res.people', { n: r.people })}${asGuide ? ` · ${t(r.by === 'guide' ? 'res.by.guide' : 'res.by.client')}` : ''}</div>
    ${r.note ? `<div class="hint">📝 ${esc(r.note)}</div>` : ''}
    ${r.status === 'proposed' ? `<div class="notice warn" style="margin-top:6px">${t('res.proposal', { p: r.proposal || '' })}
      ${asGuide && r.proposal_pt && r.proposal_pt !== r.proposal ? `<div class="hint">(${esc(r.proposal_pt)})</div>` : ''}
      <div class="row" style="margin-top:8px;gap:8px"><button type="button" class="btn small res-yes" data-rdec="${esc(r.id)}" data-ok="1">${t('res.accept')}</button>
      <button type="button" class="btn small secondary" data-rdec="${esc(r.id)}" data-ok="0">${t('res.decline')}</button></div></div>` : ''}
  </li>`;
  return `<ul class="list">${list.map(item).join('')}</ul>${list.some((r) => OPEN.includes(r.status)) ? `<p class="hint">${t('res.wait.hint')}</p>` : ''}`;
}

// Formulaire de demande (fenêtre par-dessus la page ; pas de <dialog>, iOS 13.4 ne le connaît pas).
function openForm({ partner, kind, stay, city, onSend }) {
  const today = todayIn(city.timezone);
  const min = stay.start > today ? stay.start : today;
  const box = document.createElement('div');
  box.className = 'overlay';
  box.setAttribute('role', 'dialog');
  box.innerHTML = `<form class="card res-form" style="width:min(460px,100%);max-height:92vh;overflow:auto;margin:0">
    <h2 style="margin-top:0">${t('res.form.title', { name: partner.name })}</h2>
    <div class="row" style="gap:8px">
      <div class="field" style="flex:1"><label for="rf-day">${t('res.form.day')}</label><input id="rf-day" name="day" type="date" required min="${esc(min)}" max="${esc(stay.end)}" value="${esc(min)}"></div>
      <div class="field" style="flex:1"><label for="rf-time">${t('res.form.time')}</label><input id="rf-time" name="time" type="time" required step="900" value="${kind === 'table' ? '20:00' : '10:00'}"></div>
    </div>
    <div class="field"><label for="rf-people">${t('res.form.people')}</label><input id="rf-people" name="people" type="number" inputmode="numeric" min="1" max="60" required value="${esc(String(stay.people || 2))}"></div>
    <div class="field"><label for="rf-note">${t('res.form.note')}</label><textarea id="rf-note" name="note" rows="2" maxlength="500" placeholder="${esc(tRaw('res.form.note.ph'))}"></textarea></div>
    <p class="hint">${t('res.form.hint')}</p>
    <button class="btn block" id="rf-send">${t('res.form.send')}</button>
    <button type="button" class="btn block ghost" id="rf-cancel" style="margin-top:8px">${t('res.form.cancel')}</button>
  </form>`;
  document.body.appendChild(box);
  const f = box.querySelector('form');
  const close = () => box.remove();
  box.querySelector('#rf-cancel').onclick = close;
  box.onclick = (e) => { if (e.target === box) close(); };
  f.onsubmit = async (e) => {
    e.preventDefault();
    const btn = box.querySelector('#rf-send');
    btn.disabled = true;
    const r = await onSend({ day: f.day.value, time: (f.time.value || '').slice(0, 5), people: Number(f.people.value), note: f.note.value }).catch(() => null);
    btn.disabled = false;
    if (r && r.ok) { close(); notify(tRaw('res.sent'), 'ok'); return; }
    const why = r && ERRS.includes(r.reason) ? `res.err.${r.reason}` : 'err.generic';
    let msg = box.querySelector('.notice');
    if (!msg) { msg = document.createElement('div'); msg.className = 'notice bad'; f.insertBefore(msg, btn); }
    msg.textContent = tRaw(why);
  };
}

// Branche les boutons « Réserver », « J'accepte / Non merci » et la mise à jour automatique (toutes les 20 s).
// by = 'client' | 'guide' ; refresh() redessine la liste (et l'appelant peut recharger la page).
export function mountReservations(root, { token, by, stay, city, partners, list, refresh }) {
  root.querySelectorAll('[data-book]').forEach((b) => {
    b.onclick = () => {
      const partner = partners.find((p) => p.id === b.dataset.book);
      if (!partner) return;
      openForm({ partner, kind: b.dataset.kind || (['restaurant', 'bar'].includes(partner.type) ? 'table' : 'experience'), stay, city,
        onSend: async (x) => {
          const r = await store.reservationRequest(token, { partner: partner.id, ...x, lang: getLang(), by });
          if (r && r.ok) refresh();
          return r;
        } });
    };
  });
  root.querySelectorAll('[data-rdec]').forEach((b) => {
    b.onclick = async () => {
      b.disabled = true;
      const r = await store.reservationDecide(token, b.dataset.rdec, b.dataset.ok === '1').catch(() => null);
      if (r && r.ok) { notify(tRaw('res.decided'), 'ok'); refresh(); } else { b.disabled = false; notify(tRaw('err.generic')); }
    };
  });
  // Tant qu'une demande attend une réponse, on regarde toutes les 20 s si quelque chose a changé.
  if ((list || []).some((r) => OPEN.includes(r.status))) {
    const sig = (l) => l.map((r) => `${r.id}:${r.status}`).join(',');
    const before = sig(list);
    const timer = setInterval(async () => {
      if (!document.body.contains(root)) { clearInterval(timer); return; }
      const now = await store.stayReservations(token).catch(() => null);
      if (now && sig(now) !== before) { clearInterval(timer); refresh(); }
    }, 20000);
  }
}
