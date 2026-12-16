// Fonction Supabase « whatsapp » (étape 1 de la réservation par WhatsApp, 15/12/2026).
// Relie Kombrio à l'app Meta « Kombrio Reservas » (API Cloud de WhatsApp). Numéro « Kombrio Reservas » +55 21 92037-6881 (16/12).
//
// Trois usages :
//  1. GET  ?hub.mode=subscribe&hub.verify_token=…&hub.challenge=…  → Meta vérifie l'adresse du webhook.
//  2. POST venant de Meta (signature X-Hub-Signature-256)          → messages et réponses reçus (journal seulement, pour l'instant).
//  3. POST { action: 'check' | 'hello' | 'text' | 'photo' | 'template_create' | 'templates' | 'reserva' | 'reserva_botoes' | 'register' | 'webhook' | 'subscribe', to?, text?, p? } par un administrateur → test : lire le numéro / envoyer le modèle hello_world.
//
// Déployer SANS vérification JWT (Meta ne peut pas envoyer de jeton) : chaque usage fait sa propre vérification.
// Secrets : WHATSAPP_TOKEN (clé permanente de l'utilisateur système kombrio-api, déjà en place),
//           WHATSAPP_PIN (6 chiffres, vérification en deux étapes du numéro), plus tard WHATSAPP_VERIFY_TOKEN et WHATSAPP_APP_SECRET.

const URL_ = Deno.env.get('SUPABASE_URL')!;
const SERVICE = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;
const GRAPH = 'https://graph.facebook.com/v21.0';
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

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
    const phoneId = '1556644757527738';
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
    if (req.method !== 'POST') return json({ error: 'method' }, 405);

    const raw = await req.text();

    // 2. Événement envoyé par Meta (messages reçus, statuts de livraison, clics sur les boutons).
    if (req.headers.get('X-Hub-Signature-256')) {
      const secret = Deno.env.get('WHATSAPP_APP_SECRET');
      if (!secret || !(await signed(raw, req.headers.get('X-Hub-Signature-256'), secret))) return json({ error: 'signature' }, 401);
      const ev = JSON.parse(raw || '{}');
      for (const e of ev.entry ?? []) for (const ch of e.changes ?? []) {
        const v = ch.value ?? {};
        for (const m of v.messages ?? []) console.log('whatsapp message', JSON.stringify({ from: m.from, type: m.type, text: m.text?.body, button: m.button?.payload ?? m.interactive?.button_reply?.id }));
        for (const s of v.statuses ?? []) console.log('whatsapp status', JSON.stringify({ id: s.id, status: s.status, to: s.recipient_id }));
      }
      return json({ ok: true });   // Meta attend un 200 rapide
    }

    // 3. Tests par un administrateur.
    if (!(await isAdmin(req))) return json({ error: 'forbidden' }, 403);
    if (!token) return json({ error: 'not_configured', detail: 'WHATSAPP_TOKEN manquant' }, 503);
    const body = JSON.parse(raw || '{}');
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
