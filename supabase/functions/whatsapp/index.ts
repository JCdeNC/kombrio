// Fonction Supabase « whatsapp » (étape 1 de la réservation par WhatsApp, 15/12/2026).
// Relie Kombrio à l'app Meta « Kombrio Reservas » (API Cloud de WhatsApp). Numéro « Kombrio Reservas » +55 21 92037-6881 (16/12).
//
// Trois usages :
//  1. GET  ?hub.mode=subscribe&hub.verify_token=…&hub.challenge=…  → Meta vérifie l'adresse du webhook.
//  2. POST venant de Meta (signature X-Hub-Signature-256)          → messages et réponses reçus : clics sur les boutons de réservation, autre horaire écrit.
//  2 bis. POST { reservation, event: 'send' | 'decision' } appelé par la base (script 154) → envoie la demande / la décision du client.
//  2 quater. POST { question } appelé par la base (script 156) → envoie la question d'un client ou d'un guide à l'établissement.
//  2 ter. POST { demo: salle } appelé par Kombrio DÉMO → demande fictive sur le WhatsApp du restaurateur inscrit (« DEMO salle »),
//         numéro gardé dans la base Kombrio (script 157), au plus 20 envois par salle et par jour.
//  3. POST { action: 'check' | 'hello' | 'text' | 'photo' | 'template_create' | 'template_pergunta' | 'templates' | 'reserva' | 'reserva_botoes' | 'register' | 'webhook' | 'subscribe', to?, text?, p? } par un administrateur → test : lire le numéro / envoyer le modèle hello_world.
//
// Déployer SANS vérification JWT (Meta ne peut pas envoyer de jeton) : chaque usage fait sa propre vérification.
// Secrets : WHATSAPP_TOKEN (clé permanente de l'utilisateur système kombrio-api, déjà en place),
//           WHATSAPP_PIN (6 chiffres, vérification en deux étapes du numéro), WHATSAPP_VERIFY_TOKEN, WHATSAPP_APP_SECRET, HF_TOKEN (traduction par IA, Hugging Face), DEEPL_KEY (secours, facultatif).

const URL_ = Deno.env.get('SUPABASE_URL')!;
const SERVICE = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;
const GRAPH = 'https://graph.facebook.com/v21.0';
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
const PHONE_ID = '1556644757527738';   // numéro « Kombrio Reservas »

// ---------- Réservations (script 154) ----------
// Appel d'une fonction de la base avec la clé de service.
const rpc = (fn: string, args: Record<string, unknown>) =>
  fetch(`${URL_}/rest/v1/rpc/${fn}`, { method: 'POST', headers: { apikey: SERVICE, Authorization: `Bearer ${SERVICE}`, 'Content-Type': 'application/json' }, body: JSON.stringify(args) })
    .then(async (r) => (r.ok ? r.json() : null)).catch(() => null);

// Traduction des textes libres (choix de JC le 16/12) : DeepL API Free (secret DEEPL_KEY), puis l'IA de Hugging Face
// en secours (secret HF_TOKEN ; il faut des crédits prépayés sur le compte HF). Sans clé ou en cas d'erreur : null → on garde le texte d'origine.
const LANG_NAME: Record<string, string> = { pt: 'Brazilian Portuguese', fr: 'French', en: 'English', es: 'Spanish', de: 'German' };
const HF_MODELS = ['meta-llama/Llama-3.3-70B-Instruct', 'google/gemma-3-27b-it'];
async function translateHF(text: string, to: string): Promise<string | null> {
  const key = Deno.env.get('HF_TOKEN');
  if (!key) return null;
  for (const model of HF_MODELS) {
    const r = await fetch('https://router.huggingface.co/v1/chat/completions', { method: 'POST',
      headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ model, temperature: 0, max_tokens: 400, messages: [
        { role: 'system', content: `You translate short messages exchanged between a restaurant or tour business and a tourist about a booking. Translate the user's text into ${LANG_NAME[to]}. Keep times, numbers and names exactly. Reply with the translation only, no quotes, no comment. If the text is already in ${LANG_NAME[to]}, reply with it unchanged.` },
        { role: 'user', content: text },
      ] }), signal: AbortSignal.timeout(12000) }).then((x) => (x.ok ? x.json() : null)).catch(() => null);
    const out = String(r?.choices?.[0]?.message?.content ?? '').trim().replace(/^["«“]+|["»”]+$/g, '').trim();
    if (out) return out;
  }
  return null;
}
const DEEPL_LANG: Record<string, string> = { pt: 'PT-BR', fr: 'FR', en: 'EN-US', es: 'ES', de: 'DE' };
async function translateDeepL(text: string, to: string): Promise<string | null> {
  const key = Deno.env.get('DEEPL_KEY');
  if (!key) return null;
  const host = key.endsWith(':fx') ? 'https://api-free.deepl.com' : 'https://api.deepl.com';
  const r = await fetch(`${host}/v2/translate`, { method: 'POST', headers: { Authorization: `DeepL-Auth-Key ${key}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ text: [text], target_lang: DEEPL_LANG[to] }) }).then((x) => (x.ok ? x.json() : null)).catch(() => null);
  return r?.translations?.[0]?.text ?? null;
}
async function translate(text: string | null | undefined, to: string): Promise<string | null> {
  if (!text || !LANG_NAME[to]) return null;
  const out = (await translateDeepL(text, to)) ?? (await translateHF(text, to));   // DeepL gratuit d'abord (choix JC), IA en secours
  return out && out.trim() !== text.trim() ? out : null;   // identique = déjà dans la bonne langue
}

const ddmm = (d: string) => `${d.slice(8, 10)}/${d.slice(5, 7)}`;
const WEEK = ['domingo', 'segunda-feira', 'terça-feira', 'quarta-feira', 'quinta-feira', 'sexta-feira', 'sábado'];
const dayPt = (d: string) => `${WEEK[new Date(`${d}T12:00:00Z`).getUTCDay()]}, ${ddmm(d)}`;
const hourPt = (t: string) => t.replace(':', 'h');

// ---------- Kombrio DÉMO (projet séparé kombrio-demo, données fictives) ----------
// Le restaurateur envoie « DEMO <salle> » au numéro Kombrio Reservas (c'est son accord pour recevoir les messages). La démo
// appelle ensuite cette fonction { demo: salle } : la demande fictive part sur son WhatsApp, avec les boutons ; sa réponse
// revient dans la salle. Audit du 19/12 : l'état d'une salle est public (n'importe qui peut le modifier), donc le numéro
// n'y est plus ; il est gardé dans la base Kombrio (table demo_whatsapp, script 157), seule donnée de la démo écrite là-bas.
// À l'écran de la démo, seulement « •••• 1234 ».
const DEMO_API = 'https://tfpuljlawhbxjjicibnw.supabase.co/rest/v1/rpc/';
const DEMO_KEY = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InRmcHVsamxhd2hieGpqaWNpYm53Iiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTczNjU4MDksImV4cCI6MjExMjk0MTgwOX0.gSVF-qvLpsQ-60Axgkk8kGIvglB1VaXBFgWFhRQSYAk';   // clé publique de la démo
const CORS = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'content-type', 'Access-Control-Allow-Methods': 'POST, OPTIONS' };
const demoRpc = (fn: string, body: unknown) => fetch(DEMO_API + fn, { method: 'POST', headers: { apikey: DEMO_KEY, Authorization: `Bearer ${DEMO_KEY}`, 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
  .then((r) => (r.ok ? r.json() : null)).catch(() => null);
// Modifie l'état de la salle (version contrôlée, 4 essais). mut renvoie false pour ne rien changer.
async function demoUpdate(room: string, mut: (s: any) => boolean | void): Promise<any | null> {
  for (let i = 0; i < 4; i++) {
    const cur = await demoRpc('demo_get', { p_room: room, p_v: -1 });
    if (!cur) return null;
    const st = cur.state && cur.state.visits ? cur.state : { visits: [], bookings: [], lang: 'fr', seq: 0 };
    if (typeof st.wa === 'string' && /^\d{6,}$/.test(st.wa)) st.wa = '•••• ' + st.wa.slice(-4);   // ancien numéro en clair : masqué
    if (mut(st) === false) return null;
    const res = await demoRpc('demo_save', { p_room: room, p_expected: cur.v, p_state: st });
    if (res && !res.conflict) return st;
  }
  return null;
}
const DEMO_PLACE = 'Restaurante Sabor da Praia', DEMO_CLIENT = 'Marie', DEMO_GUIDE = 'Jean C.';
const DEMO_LANG: Record<string, string> = { pt: 'português', fr: 'francês', en: 'inglês', es: 'espanhol', de: 'alemão' };
const waSend = (token: string, to: string, payload: Record<string, unknown>) => fetch(`${GRAPH}/${PHONE_ID}/messages`, { method: 'POST',
  headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ messaging_product: 'whatsapp', to, ...payload }) })
  .then(async (r) => ({ status: r.status, body: await r.json().catch(() => null) })).catch(() => ({ status: 0, body: null }));
const plusMin = (t: string, m: number) => { const [h, mi] = t.split(':').map(Number); const x = (h * 60 + mi + m + 1440) % 1440; return `${String(Math.floor(x / 60)).padStart(2, '0')}:${String(x % 60).padStart(2, '0')}`; };

// La démo demande l'envoi des demandes en attente de la salle. Appel public : le numéro vient de la base Kombrio (inscrit par
// un vrai message « DEMO salle », signé par Meta), jamais de l'état de la salle ; au plus 20 envois par salle et par jour.
async function demoSend(room: string) {
  const token = Deno.env.get('WHATSAPP_TOKEN');
  if (!token) return { ok: false, reason: 'token' };
  let todo: any = null, on = false;
  await demoUpdate(room, (st) => {
    todo = null; on = !!st.wa;
    if (!on) return false;   // pas inscrit à l'écran (ou « Recomeçar ») : rien à envoyer
    const b = (st.bookings || []).find((x: any) => x.status === 'pending' && !x.wa_claim);
    if (!b) return false;
    b.wa_claim = Date.now(); todo = { ...b, lang: st.lang || 'fr' };   // réservé avant l'envoi : jamais deux fois
  });
  if (!todo) return { ok: false, reason: on ? 'nothing' : 'no_wa' };
  const reg = await rpc('demo_wa_take', { p_room: room });
  if (!reg?.ok) {
    // Aucun numéro inscrit (ou plus de 30 jours) : l'écran redemande « DEMO ». Plafond du jour atteint : la demande reste à l'écran.
    const cap = reg?.reason === 'cap';
    await demoUpdate(room, (st) => {
      const b = (st.bookings || []).find((x: any) => x.id === todo.id);
      if (b) { if (cap) b.wa_sent = false; else b.wa_claim = 0; }
      if (!cap) st.wa = null;
    });
    return { ok: false, reason: cap ? 'cap' : 'no_wa' };
  }
  const wa = String(reg.wa), waAt = Number(reg.wa_at) || 0;   // hors fenêtre de 24 h, le modèle approuvé prend le relais
  const txt = `Olá, ${DEMO_PLACE}! Pedido de reserva de mesa:\n👤 Nome: ${DEMO_CLIENT}\n📅 Data: hoje\n🕐 Horário: ${hourPt(todo.time)}\n👥 Pessoas: ${todo.people}\n🧭 Indicado por: ${DEMO_GUIDE}\n🌍 Fala ${DEMO_LANG[todo.lang] || 'francês'} — a Kombrio traduz para você.\n\nPodem confirmar?`;
  // Meta accepte d'abord un message à boutons même hors fenêtre de 24 h, puis le fait échouer (erreur 131047) :
  // on choisit donc AVANT d'envoyer, d'après l'heure du dernier message du restaurateur.
  const inWindow = !!waAt && Date.now() - waAt < 23 * 3600e3;
  let out: any = { body: null };
  if (inWindow) out = await waSend(token, wa, { type: 'interactive', interactive: { type: 'button',
    header: { type: 'text', text: 'Nova solicitação de reserva – Kombrio DEMO' }, body: { text: txt }, footer: { text: 'Demonstração · nada é real' },
    action: { buttons: [
      { type: 'reply', reply: { id: `d:${room}:${todo.id}:confirmar`, title: 'Confirmar' } },
      { type: 'reply', reply: { id: `d:${room}:${todo.id}:outro`, title: 'Outro horário' } },
      { type: 'reply', reply: { id: `d:${room}:${todo.id}:recusar`, title: 'Recusar' } },
    ] } } });
  if (!out.body?.messages?.[0]?.id) {
    // Hors fenêtre de 24 h : modèle « reserva_pedido » (approuvé par Meta le 17/12/2026), boutons avec les mêmes réponses.
    out = await waSend(token, wa, { type: 'template', template: { name: 'reserva_pedido', language: { code: 'pt_BR' }, components: [
      { type: 'body', parameters: [DEMO_PLACE + ' (DEMO)', DEMO_CLIENT, 'hoje', hourPt(todo.time), String(todo.people), DEMO_GUIDE].map((x) => ({ type: 'text', text: x })) },
      ...['confirmar', 'outro', 'recusar'].map((c, i) => ({ type: 'button', sub_type: 'quick_reply', index: String(i), parameters: [{ type: 'payload', payload: `d:${room}:${todo.id}:${c}` }] })),
    ] } });
  }
  const ok = !!out.body?.messages?.[0]?.id;
  await demoUpdate(room, (st) => { const b = (st.bookings || []).find((x: any) => x.id === todo.id); if (!b) return false; b.wa_sent = ok; if (!ok) b.wa_claim = 0; });
  return { ok };
}

// Réponses venues du WhatsApp du restaurateur pendant une démo. true = message traité ici.
async function demoIncoming(m: any, btn: string): Promise<boolean> {
  const token = Deno.env.get('WHATSAPP_TOKEN');
  if (!token) return false;
  const text = String(m.text?.body ?? '').trim();
  const reg = text.match(/^demo(?:\s+([a-z0-9-]{2,20}))?\s*$/i);   // « DEMO » seul = salle jc (celle de JC)
  if (reg) {
    const room = (reg[1] || 'jc').toLowerCase();
    // Le numéro est gardé dans la base Kombrio (script 157) ; la salle publique ne reçoit que « •••• 1234 » pour l'écran.
    const okReg = await rpc('demo_wa_register', { p_room: room, p_wa: String(m.from ?? '') });
    const st = okReg === true ? await demoUpdate(room, (s) => { s.wa = '•••• ' + String(m.from).slice(-4); s.wa_at = Date.now(); }) : null;
    await waSend(token, m.from, { type: 'text', text: { body: st
      ? `Olá! 👋 Este é o WhatsApp de reservas da Kombrio (demonstração).\nOs pedidos de reserva do ${DEMO_PLACE} vão chegar aqui, com botões para responder em um toque.\nVolte ao app da demonstração. 😉`
      : 'Não encontramos essa demonstração. Confira o código e envie de novo.' } });
    return true;
  }
  const d = btn.match(/^d:([a-z0-9-]{2,20}):(\d+):(confirmar|outro|recusar|t)(?::(\d{2}:\d{2}))?$/);
  if (!d) return false;
  const [, room, idS, choice, alt] = d; const id = Number(idS);
  const owner = await rpc('demo_wa_of', { p_room: room });   // seul le numéro inscrit (base Kombrio) peut répondre
  let before = '', b2: any = null;
  const st = await demoUpdate(room, (s) => {
    if (!owner || owner !== m.from) return false;
    const b = (s.bookings || []).find((x: any) => x.id === id);
    if (!b) return false;
    before = b.status; b2 = b;
    if (choice === 't') { if (b.status !== 'alt_ask') return false; b.status = 'alt'; b.alt = alt; b.ans = Date.now(); return; }
    if (b.status !== 'pending') return false;   // le premier clic compte
    b.status = choice === 'confirmar' ? 'confirmed' : choice === 'recusar' ? 'refused' : 'alt_ask'; b.ans = Date.now();
  });
  if (!st) { await waSend(token, m.from, { type: 'text', text: { body: `Já registramos a sua resposta (${before || 'pedido encerrado'}). Obrigado! – Kombrio DEMO` } }); return true; }
  if (choice === 'outro') {
    const t = b2.time;
    await waSend(token, m.from, { type: 'interactive', interactive: { type: 'button', body: { text: `Qual horário vocês propõem para ${DEMO_CLIENT} (${b2.people} pessoas)?` },
      action: { buttons: [plusMin(t, -60), plusMin(t, 60), plusMin(t, 90)].map((x) => ({ type: 'reply', reply: { id: `d:${room}:${id}:t:${x}`, title: hourPt(x) } })) } } });
  } else if (choice === 't') {
    await waSend(token, m.from, { type: 'text', text: { body: `Obrigado! Perguntamos a ${DEMO_CLIENT} se ${hourPt(alt)} serve. A resposta aparece no app. – Kombrio DEMO` } });
  } else {
    await waSend(token, m.from, { type: 'text', text: { body: choice === 'confirmar' ? `Obrigado! ✅ Mesa confirmada para ${DEMO_CLIENT}, hoje às ${hourPt(b2.time)}. A cliente já recebeu a resposta no idioma dela. – Kombrio DEMO` : `Obrigado pela resposta. Avisamos a cliente e o guia. – Kombrio DEMO` } });
  }
  return true;
}

// Message reçu d'un restaurateur : clic sur un bouton de demande, ou l'heure écrite après « Outro horário ».
async function onIncoming(m: any, btn: string | null) {
  if (await demoIncoming(m, String(btn ?? ''))) return;   // Kombrio DÉMO
  const token = Deno.env.get('WHATSAPP_TOKEN');
  if (!token) return;
  const reply = (to: string, body: string) => fetch(`${GRAPH}/${PHONE_ID}/messages`, { method: 'POST',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ messaging_product: 'whatsapp', to, type: 'text', text: { body } }) }).catch(() => null);
  let id: string | null = null, choice: string | null = null;
  const b = String(btn ?? '');
  const mm = b.match(/^r:([0-9a-f-]{36}):(confirmar|outro_horario|recusar)$/);
  if (mm) { id = mm[1]; choice = mm[2]; }
  else if (b) {   // bouton du modèle : le texte du bouton, et le message auquel il répond
    choice = /^confirmar/i.test(b) ? 'confirmar' : /^outro/i.test(b) ? 'outro_horario' : /^recusar/i.test(b) ? 'recusar' : null;
    if (choice) id = await rpc('reservation_find_wa', { p_wa: m.context?.id ?? null, p_phone: '' });
  }
  if (id && choice) {
    const r = await rpc('reservation_for_wa', { p_id: id });
    if (!r?.id || r.wa_phone !== m.from) return;
    const resume = `${r.client} · ${dayPt(r.day)} · ${hourPt(r.at_time)} · ${r.people} ${r.people > 1 ? 'pessoas' : 'pessoa'}`;
    const next = choice === 'confirmar' ? 'confirmed' : choice === 'recusar' ? 'refused' : 'asking_time';
    const res = await rpc('reservation_set', { p_id: r.id, p_from: ['sent'], p_status: next, p_data: {} });
    if (!res?.ok) { await reply(m.from, `Já registramos a sua resposta para esta reserva (${resume}). Obrigado! – Kombrio`); return; }
    await reply(m.from, next === 'confirmed' ? `Obrigado! ✅ Reserva confirmada:\n${resume}\nAvisamos o cliente e o guia. – Kombrio`
      : next === 'refused' ? `Obrigado pela resposta. Avisamos o cliente e o guia. – Kombrio`
      : `Qual horário vocês propõem para ${r.client} (${dayPt(r.day)}, ${r.people} ${r.people > 1 ? 'pessoas' : 'pessoa'})?\nResponda com uma mensagem, por exemplo: 21h30.`);
    return;
  }
  // Texte libre : réponse à une question citée (script 156), sinon l'autre horaire d'une réservation, sinon la dernière question.
  const text = m.text?.body?.trim();
  if (!text) return;
  const quoted = m.context?.id ? await rpc('question_find_wa', { p_wa: m.context.id, p_phone: m.from, p_last: false }) : null;
  if (quoted && (await answerQuestion(quoted, m.from, text, reply))) return;
  const wait = await rpc('reservation_find_wa', { p_wa: null, p_phone: m.from });
  if (!wait) {
    const last = await rpc('question_find_wa', { p_wa: null, p_phone: m.from, p_last: true });
    if (last) await answerQuestion(last, m.from, text, reply);
    return;
  }
  const r = await rpc('reservation_for_wa', { p_id: wait });
  if (!r?.id) return;
  const tr = r.client_lang === 'pt' ? null : await translate(text, r.client_lang);
  const res = await rpc('reservation_set', { p_id: r.id, p_from: ['asking_time'], p_status: 'proposed', p_data: { proposal_pt: text.slice(0, 300), proposal_tr: tr ? tr.slice(0, 400) : null } });
  if (res?.ok) await reply(m.from, `Obrigado! Vamos perguntar ao cliente se « ${text.slice(0, 100)} » serve e avisamos aqui. – Kombrio`);
}

// ---------- Questions aux établissements (script 156) ----------
// Réponse écrite par le restaurateur : traduite dans la langue de la personne, enregistrée ; le guide reçoit une notification.
async function answerQuestion(id: string, from: string, text: string, reply: (to: string, body: string) => Promise<unknown>): Promise<boolean> {
  const q = await rpc('question_for_wa', { p_id: id });
  if (!q?.id || q.wa_phone !== from) return false;
  const tr = q.client_lang === 'pt' ? null : await translate(text, q.client_lang);
  const res = await rpc('question_set', { p_id: q.id, p_from: ['sent', 'answered'], p_status: 'answered',
    p_data: { answer_pt: text.slice(0, 1000), answer_tr: tr ? tr.slice(0, 1200) : null } });
  if (!res?.ok) return false;
  if (q.status === 'sent') await reply(from, `Obrigado! Sua resposta foi enviada para ${q.client}${q.client_lang === 'pt' ? '' : ', traduzida no idioma dele(a)'}. – Kombrio`);
  return true;
}
const oneLine = (x: string) => String(x ?? '').replace(/\s+/g, ' ').trim();

// Appelant autorisé pour les tests : la clé service (bouton « Test » du tableau de bord) ou un compte administrateur.
async function isAdmin(req: Request): Promise<boolean> {
  const tok = (req.headers.get('Authorization') ?? '').replace(/^Bearer\s+/i, '');
  if (tok === SERVICE) return true;
  // Nouvelle clé secrète (sb_secret_…, bouton « Test » du tableau de bord) : valable seulement si l'API d'administration l'accepte.
  const k = req.headers.get('apikey') ?? '';
  if (k.startsWith('sb_secret_')) {
    const r = await fetch(`${URL_}/auth/v1/admin/users?per_page=1`, { headers: { apikey: k, Authorization: `Bearer ${k}` } }).catch(() => null);
    if (r?.ok) return true;
  }
  const u = await (await fetch(`${URL_}/auth/v1/user`, { headers: { apikey: SERVICE, Authorization: `Bearer ${tok}` } })).json().catch(() => null);
  if (!u?.id) return false;
  const p = await (await fetch(`${URL_}/rest/v1/profiles?id=eq.${u.id}&select=role`, { headers: { apikey: SERVICE, Authorization: `Bearer ${SERVICE}` } })).json().catch(() => null);
  return p?.[0]?.role === 'admin';
}

// Signature de Meta : HMAC-SHA256 du corps avec le secret de l'app.
async function signed(body: string, header: string | null, secret: string): Promise<boolean> {
  if (!header?.startsWith('sha256=')) return false;
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const mac = new Uint8Array(await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(body)));
  const hex = Array.from(mac, (b) => b.toString(16).padStart(2, '0')).join('');
  const want = header.slice(7);
  if (want.length !== hex.length) return false;
  let diff = 0; for (let i = 0; i < hex.length; i++) diff |= hex.charCodeAt(i) ^ want.charCodeAt(i);
  return diff === 0;
}

Deno.serve(async (req) => {
  try {
    const token = Deno.env.get('WHATSAPP_TOKEN');
    // Numéro « Kombrio Reservas » +55 21 92037-6881 (compte WhatsApp 1697165698461130), pas un secret.
    const phoneId = PHONE_ID;
    const wabaId = '1697165698461130';
    const APP_ID = '1874589651341503';   // app Meta « Kombrio Reservas »
    const u = new URL(req.url);

    // 1. Vérification du webhook par Meta.
    if (req.method === 'GET') {
      const verify = Deno.env.get('WHATSAPP_VERIFY_TOKEN');
      if (verify && u.searchParams.get('hub.mode') === 'subscribe' && u.searchParams.get('hub.verify_token') === verify) {
        return new Response(u.searchParams.get('hub.challenge') ?? '', { status: 200 });
      }
      return new Response('forbidden', { status: 403 });
    }
    if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: CORS });
    if (req.method !== 'POST') return json({ error: 'method' }, 405);

    const raw = await req.text();

    // 2. Événement envoyé par Meta (messages reçus, statuts de livraison, clics sur les boutons).
    if (req.headers.get('X-Hub-Signature-256')) {
      const secret = Deno.env.get('WHATSAPP_APP_SECRET');
      if (!secret || !(await signed(raw, req.headers.get('X-Hub-Signature-256'), secret))) return json({ error: 'signature' }, 401);
      const ev = JSON.parse(raw || '{}');
      for (const e of ev.entry ?? []) for (const ch of e.changes ?? []) {
        const v = ch.value ?? {};
        for (const s of v.statuses ?? []) console.log('whatsapp status', JSON.stringify({ id: s.id, status: s.status, to: s.recipient_id, errors: s.errors }));
        for (const m of v.messages ?? []) {
          const btn = m.interactive?.button_reply?.id ?? m.button?.payload ?? m.button?.text ?? null;
          console.log('whatsapp message', JSON.stringify({ from: m.from, type: m.type, text: m.text?.body, button: btn }));
          try { await onIncoming(m, btn); } catch (err) { console.error('reservation incoming', err); }
        }
      }
      return json({ ok: true });   // Meta attend un 200 rapide
    }

    // 3. Demande de réservation (appelée par la base, script 154) : n'agit que sur une réservation dans l'état attendu.
    const body = JSON.parse(raw || '{}');
    // 2 ter. Kombrio DÉMO : envoyer les demandes en attente de la salle (appel depuis la démo, sans compte).
    if (typeof body.demo === 'string' && /^[a-z0-9-]{2,20}$/.test(body.demo)) {
      return new Response(JSON.stringify(await demoSend(body.demo)), { headers: { ...CORS, 'Content-Type': 'application/json' } });
    }
    if (typeof body.question === 'string' && /^[0-9a-f-]{36}$/.test(body.question)) {
      if (!token) return json({ error: 'not_configured' }, 503);
      const q = await rpc('question_for_wa', { p_id: body.question });
      if (!q?.id) return json({ error: 'unknown' }, 404);
      if (q.status !== 'new') return json({ ok: false, status: q.status });
      const qPt = q.client_lang === 'pt' ? null : await translate(q.question, 'pt');
      const lang = DEMO_LANG[q.client_lang] || 'português';
      const txt = `Olá, ${q.partner}! ${q.client}, cliente indicado por ${q.guide}, pergunta:\n\n❓ ${qPt || q.question}`
        + (qPt ? `\n\n🌍 (escrito em ${lang} e traduzido pela Kombrio)` : '')
        + '\n\nResponda aqui mesmo com uma mensagem: a Kombrio entrega a resposta ao cliente' + (qPt ? ', traduzida.' : '.');
      const send = (payload: Record<string, unknown>) => waSend(token, q.wa_phone, payload);
      // Texte simple si le restaurateur nous a écrit dans les 24 h ; sinon le modèle « pergunta_cliente » approuvé par Meta.
      let out = await send({ type: 'text', text: { body: txt.slice(0, 4000) } });
      if (!out.body?.messages?.[0]?.id) {
        out = await send({ type: 'template', template: { name: 'pergunta_cliente', language: { code: 'pt_BR' },
          components: [{ type: 'body', parameters: [q.partner, q.client, q.guide, qPt || q.question].map((x) => ({ type: 'text', text: oneLine(x).slice(0, 500) })) }] } });
      }
      const wa = out.body?.messages?.[0]?.id;
      await rpc('question_set', { p_id: q.id, p_from: ['new'], p_status: wa ? 'sent' : 'failed',
        p_data: wa ? { wa_out: wa, question_pt: qPt } : { error: JSON.stringify(out.body?.error ?? out).slice(0, 500) } });
      console.log('question send', q.id, wa ? 'ok' : JSON.stringify(out.body?.error ?? out));
      return json({ ok: !!wa });
    }
    if (typeof body.reservation === 'string' && /^[0-9a-f-]{36}$/.test(body.reservation)) {
      if (!token) return json({ error: 'not_configured' }, 503);
      const meta = (path: string, init: RequestInit = {}) =>
        fetch(`${GRAPH}/${path}`, { ...init, headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' } }).then(async (r) => ({ status: r.status, body: await r.json().catch(() => null) }));
      const r = await rpc('reservation_for_wa', { p_id: body.reservation });
      if (!r?.id) return json({ error: 'unknown' }, 404);
      const send = (payload: Record<string, unknown>) => meta(`${phoneId}/messages`, { method: 'POST', body: JSON.stringify({ messaging_product: 'whatsapp', to: r.wa_phone, ...payload }) });
      const resume = `${r.client} · ${dayPt(r.day)} · ${hourPt(r.at_time)} · ${r.people} ${r.people > 1 ? 'pessoas' : 'pessoa'}`;
      if (body.event === 'send' && r.status === 'new') {
        const notePt = r.note ? (r.client_lang === 'pt' ? null : await translate(r.note, 'pt')) : null;
        const txt = `Olá, ${r.partner}! ${r.kind === 'table' ? 'Pedido de reserva de mesa' : 'Pedido de reserva'}:\n👤 Nome: ${r.client}\n📅 Data: ${dayPt(r.day)}\n🕐 Horário: ${hourPt(r.at_time)}\n👥 Pessoas: ${r.people}\n🧭 Indicado por: ${r.guide}`
          + (r.note ? `\n📝 Obs.: ${notePt || r.note}` : '') + '\n\nPodem confirmar?';
        // Modèle approuvé par Meta en premier (mêmes 3 boutons) : un message à boutons hors fenêtre de 24 h est d'abord accepté
        // puis échoue (erreur 131047), sans qu'on le sache ici. Le message à boutons ne sert plus qu'en secours.
        let out: any = await send({ type: 'template', template: { name: 'reserva_pedido', language: { code: 'pt_BR' },
            components: [{ type: 'body', parameters: [r.partner, r.client, dayPt(r.day), hourPt(r.at_time), String(r.people), r.guide].map((x) => ({ type: 'text', text: String(x).slice(0, 200) })) },
              ...['confirmar', 'outro_horario', 'recusar'].map((c, i) => ({ type: 'button', sub_type: 'quick_reply', index: String(i), parameters: [{ type: 'payload', payload: `r:${r.id}:${c}` }] }))] } });
        if (!out.body?.messages?.[0]?.id) out = await send({ type: 'interactive', interactive: { type: 'button',
          header: { type: 'text', text: 'Nova solicitação de reserva – Kombrio' }, body: { text: txt.slice(0, 1024) }, footer: { text: 'kombrio.com.br' },
          action: { buttons: [
            { type: 'reply', reply: { id: `r:${r.id}:confirmar`, title: 'Confirmar' } },
            { type: 'reply', reply: { id: `r:${r.id}:outro_horario`, title: 'Outro horário' } },
            { type: 'reply', reply: { id: `r:${r.id}:recusar`, title: 'Recusar' } },
          ] } } });
        const wa = out.body?.messages?.[0]?.id;
        await rpc('reservation_set', { p_id: r.id, p_from: ['new'], p_status: wa ? 'sent' : 'failed',
          p_data: wa ? { wa_out: wa, note_pt: notePt } : { error: JSON.stringify(out.body?.error ?? out).slice(0, 500) } });
        console.log('reservation send', r.id, wa ? 'ok' : JSON.stringify(out.body?.error ?? out));
        return json({ ok: !!wa });
      }
      if (body.event === 'decision' && (r.status === 'accepted' || r.status === 'declined')) {
        await send({ type: 'text', text: { body: r.status === 'accepted'
          ? `✅ O cliente aceitou o horário proposto (${r.proposal_pt}). Reserva confirmada:\n${resume.replace(hourPt(r.at_time), r.proposal_pt || hourPt(r.at_time))}\nObrigado! – Kombrio`
          : `O cliente não pode nesse horário (${r.proposal_pt}). Pedido encerrado, obrigado pela resposta! – Kombrio` } });
        return json({ ok: true });
      }
      return json({ ok: false, status: r.status });
    }

    // 4. Tests par un administrateur.
    if (!(await isAdmin(req))) return json({ error: 'forbidden' }, 403);
    if (!token) return json({ error: 'not_configured', detail: 'WHATSAPP_TOKEN manquant' }, 503);
    const { action, to, text } = body;
    const meta = (path: string, init: RequestInit = {}) =>
      fetch(`${GRAPH}/${path}`, { ...init, headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' } }).then(async (r) => ({ status: r.status, body: await r.json().catch(() => null) }));

    if (action === 'check') {
      // Prouve que la clé fonctionne : lit le numéro (nom affiché, qualité).
      return json(await meta(`${phoneId}?fields=display_phone_number,verified_name,quality_rating,code_verification_status,name_status`));
    }
    if (action === 'hello') {
      const dest = String(to ?? '').replace(/\D/g, '');
      if (!/^\d{10,15}$/.test(dest)) return json({ error: 'to' }, 400);
      return json(await meta(`${phoneId}/messages`, {
        method: 'POST',
        body: JSON.stringify({ messaging_product: 'whatsapp', to: dest, type: 'template', template: { name: 'hello_world', language: { code: 'en_US' } } }),
      }));
    }
    if (action === 'text') {
      // Texte libre : accepté par Meta seulement dans les 24 h qui suivent un message reçu de ce destinataire.
      const dest = String(to ?? '').replace(/\D/g, '');
      if (!/^\d{10,15}$/.test(dest) || !String(text ?? '').trim()) return json({ error: 'to_text' }, 400);
      return json(await meta(`${phoneId}/messages`, {
        method: 'POST',
        body: JSON.stringify({ messaging_product: 'whatsapp', to: dest, type: 'text', text: { body: String(text).slice(0, 4000) } }),
      }));
    }
    if (action === 'photo') {
      // Photo de profil WhatsApp = logo Kombrio publié sur app.kombrio.com.br (envoi « résumable » de Meta, puis profil).
      const img = await fetch('https://app.kombrio.com.br/logo-kombrio-1024.png');
      if (!img.ok) return json({ error: 'logo', status: img.status }, 502);
      const bytes = new Uint8Array(await img.arrayBuffer());
      const up = await meta(`${APP_ID}/uploads?file_length=${bytes.length}&file_type=image/png`, { method: 'POST' });
      const session = up.body?.id;
      if (!session) return json({ step: 'session', ...up });
      const sent = await fetch(`${GRAPH}/${session}`, { method: 'POST', headers: { Authorization: `OAuth ${token}`, file_offset: '0' }, body: bytes })
        .then(async (r) => ({ status: r.status, body: await r.json().catch(() => null) }));
      const handle = sent.body?.h;
      if (!handle) return json({ step: 'upload', ...sent });
      return json(await meta(`${phoneId}/whatsapp_business_profile`, {
        method: 'POST',
        body: JSON.stringify({ messaging_product: 'whatsapp', profile_picture_handle: handle, about: 'Reservas Kombrio', websites: ['https://kombrio.com.br'] }),
      }));
    }
    if (action === 'template_create') {
      // Dépose chez Meta le modèle « reserva_pedido » (pt_BR, utilitaire, 3 boutons de réponse rapide), validé par JC le 16/12.
      return json(await meta(`${wabaId}/message_templates`, {
        method: 'POST',
        body: JSON.stringify({
          name: 'reserva_pedido', language: 'pt_BR', category: 'UTILITY',
          components: [
            { type: 'HEADER', format: 'TEXT', text: 'Nova solicitação de reserva – Kombrio' },
            { type: 'BODY', text: 'Olá, {{1}}! Um cliente gostaria de reservar:\n👤 Nome: {{2}}\n📅 Data: {{3}}\n🕐 Horário: {{4}}\n👥 Pessoas: {{5}}\n🧭 Indicado por: {{6}}\n\nPodem confirmar?',
              example: { body_text: [['Bob Resto', 'Maria Silva', 'sexta-feira, 18/12', '20h00', '4', 'Ana Souza']] } },
            { type: 'FOOTER', text: 'kombrio.com.br' },
            { type: 'BUTTONS', buttons: [
              { type: 'QUICK_REPLY', text: 'Confirmar' },
              { type: 'QUICK_REPLY', text: 'Outro horário' },
              { type: 'QUICK_REPLY', text: 'Recusar' },
            ] },
          ],
        }),
      }));
    }
    if (action === 'template_pergunta') {
      // Dépose chez Meta le modèle « pergunta_cliente » (pt_BR, utilitaire) : question d'un client hors fenêtre de 24 h (script 156).
      return json(await meta(`${wabaId}/message_templates`, {
        method: 'POST',
        body: JSON.stringify({
          name: 'pergunta_cliente', language: 'pt_BR', category: 'UTILITY',
          components: [
            { type: 'HEADER', format: 'TEXT', text: 'Pergunta de um cliente – Kombrio' },
            { type: 'BODY', text: 'Olá, {{1}}! {{2}}, cliente indicado por {{3}}, pergunta:\n\n{{4}}\n\nResponda a esta mensagem: a Kombrio entrega a resposta ao cliente, traduzida no idioma dele.',
              example: { body_text: [['Bob Resto', 'Maria Silva', 'Ana Souza', 'Vocês têm opções vegetarianas?']] } },
            { type: 'FOOTER', text: 'kombrio.com.br' },
          ],
        }),
      }));
    }
    if (action === 'templates') {
      // État des modèles (APPROVED / PENDING / REJECTED et motif).
      return json(await meta(`${wabaId}/message_templates?fields=name,status,rejected_reason,language&limit=20`));
    }
    if (action === 'reserva') {
      // Envoie une demande de réservation : { to, p: [établissement, client, date, heure, personnes, guide] }.
      const dest = String(to ?? '').replace(/\D/g, '');
      const p: string[] = Array.isArray(body.p) ? body.p.map((x: unknown) => String(x ?? '').trim()) : [];
      if (!/^\d{10,15}$/.test(dest) || p.length !== 6 || p.some((x) => !x)) return json({ error: 'to_p' }, 400);
      return json(await meta(`${phoneId}/messages`, {
        method: 'POST',
        body: JSON.stringify({ messaging_product: 'whatsapp', to: dest, type: 'template', template: {
          name: 'reserva_pedido', language: { code: 'pt_BR' },
          components: [{ type: 'body', parameters: p.map((t) => ({ type: 'text', text: t.slice(0, 200) })) }],
        } }),
      }));
    }
    if (action === 'reserva_botoes') {
      // Même demande en message interactif (3 boutons) : sans modèle, mais seulement dans les 24 h après un message reçu.
      const dest = String(to ?? '').replace(/\D/g, '');
      const p: string[] = Array.isArray(body.p) ? body.p.map((x: unknown) => String(x ?? '').trim()) : [];
      if (!/^\d{10,15}$/.test(dest) || p.length !== 6 || p.some((x) => !x)) return json({ error: 'to_p' }, 400);
      const txt = `Olá, ${p[0]}! Um cliente gostaria de reservar:\n👤 Nome: ${p[1]}\n📅 Data: ${p[2]}\n🕐 Horário: ${p[3]}\n👥 Pessoas: ${p[4]}\n🧭 Indicado por: ${p[5]}\n\nPodem confirmar?`;
      return json(await meta(`${phoneId}/messages`, {
        method: 'POST',
        body: JSON.stringify({ messaging_product: 'whatsapp', to: dest, type: 'interactive', interactive: {
          type: 'button',
          header: { type: 'text', text: 'Nova solicitação de reserva – Kombrio' },
          body: { text: txt.slice(0, 1024) },
          footer: { text: 'kombrio.com.br' },
          action: { buttons: [
            { type: 'reply', reply: { id: 'confirmar', title: 'Confirmar' } },
            { type: 'reply', reply: { id: 'outro_horario', title: 'Outro horário' } },
            { type: 'reply', reply: { id: 'recusar', title: 'Recusar' } },
          ] },
        } }),
      }));
    }
    if (action === 'translate') {
      // Essai de la traduction (Admin) : réponse brute de Hugging Face pour le premier modèle, puis le résultat final.
      const key = Deno.env.get('HF_TOKEN') ?? '';
      const raw = await fetch('https://router.huggingface.co/v1/chat/completions', { method: 'POST', headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ model: HF_MODELS[0], max_tokens: 100, messages: [{ role: 'user', content: `Translate into ${LANG_NAME[body.to] || 'Brazilian Portuguese'}: ${text}` }] }) })
        .then(async (r) => ({ status: r.status, body: (await r.text()).slice(0, 600) })).catch((e) => ({ status: 0, body: String(e) }));
      return json({ has_token: key.startsWith('hf_'), raw, result: await translate(String(text ?? ''), body.to || 'pt') });
    }
    if (action === 'register') {
      // Active le numéro sur l'API Cloud (statut « En attente » → « Connecté »). PIN à 6 chiffres = secret WHATSAPP_PIN.
      const pin = Deno.env.get('WHATSAPP_PIN') ?? '';
      if (!/^\d{6}$/.test(pin)) return json({ error: 'not_configured', detail: 'WHATSAPP_PIN (6 chiffres) manquant' }, 503);
      return json(await meta(`${phoneId}/register`, { method: 'POST', body: JSON.stringify({ messaging_product: 'whatsapp', pin }) }));
    }
    if (action === 'webhook') {
      // Déclare l'adresse du webhook à Meta (jeton d'app = id|secret, mot de vérification = WHATSAPP_VERIFY_TOKEN), champ « messages ».
      const secret = Deno.env.get('WHATSAPP_APP_SECRET'), verify = Deno.env.get('WHATSAPP_VERIFY_TOKEN');
      if (!secret || !verify) return json({ error: 'not_configured', detail: 'WHATSAPP_APP_SECRET / WHATSAPP_VERIFY_TOKEN' }, 503);
      const q = new URLSearchParams({ object: 'whatsapp_business_account', callback_url: `${URL_}/functions/v1/whatsapp`, verify_token: verify, fields: 'messages', access_token: `${APP_ID}|${secret}` });
      return json(await fetch(`${GRAPH}/${APP_ID}/subscriptions`, { method: 'POST', body: q }).then(async (r) => ({ status: r.status, body: await r.json().catch(() => null) })));
    }
    if (action === 'subscribe') {
      // Abonne l'app Kombrio Reservas aux événements du compte WhatsApp (messages reçus → webhook).
      return json(await meta(`${wabaId}/subscribed_apps`, { method: 'POST' }));
    }
    return json({ error: 'action' }, 400);
  } catch (e) {
    console.error('whatsapp', e);
    return json({ error: 'internal' }, 500);
  }
});
