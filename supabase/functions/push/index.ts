// Fonction Supabase « push » (v204, script 127) : envoie les notifications push aux téléphones des guides (norme Web Push).
//   { action: 'key' }  → la clé publique VAPID (créée ici au premier appel et gardée dans push_keys) ; utilisée par l'app guide.
//   { id }             → envoie la notification push_outbox.id (appelée par la base, comme « aviso-email » pour les e-mails).
// Sûre même si quelqu'un l'appelle à la main : elle n'envoie qu'une notification existante, encore « queued », une seule fois.
// Aucun secret à ajouter : la clé de service est fournie par Supabase.
// Réglage à la création : « Enforce JWT verification » DÉSACTIVÉ (la base l'appelle avec la clé publique, comme aviso-email).

const URL_ = Deno.env.get('SUPABASE_URL')!;
const SERVICE = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;
const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...CORS, 'Content-Type': 'application/json' } });
const db = (path: string, init: RequestInit = {}) =>
  fetch(`${URL_}${path}`, { ...init, headers: { apikey: SERVICE, Authorization: `Bearer ${SERVICE}`, 'Content-Type': 'application/json', ...(init.headers || {}) } });

// ---------- base64url ----------
const b64u = (b: Uint8Array) => btoa(String.fromCharCode(...b)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const unb64u = (s: string) => { const t = s.replace(/-/g, '+').replace(/_/g, '/'); const p = t + '='.repeat((4 - (t.length % 4)) % 4); return Uint8Array.from(atob(p), (c) => c.charCodeAt(0)); };
const cat = (...a: Uint8Array[]) => { const o = new Uint8Array(a.reduce((n, x) => n + x.length, 0)); let i = 0; for (const x of a) { o.set(x, i); i += x.length; } return o; };
const enc = new TextEncoder();

// ---------- clés VAPID (créées une fois, gardées en base) ----------
let keysP: Promise<{ pub: string; priv: CryptoKey }> | null = null;
async function vapid() {
  if (keysP) return keysP;
  keysP = (async () => {
    let r = await db('/rest/v1/push_keys?id=eq.1&select=public_key,private_jwk');
    let row = r.ok ? (await r.json())[0] : null;
    if (!row) {
      const kp = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']) as CryptoKeyPair;
      const pub = b64u(new Uint8Array(await crypto.subtle.exportKey('raw', kp.publicKey)));
      const jwk = await crypto.subtle.exportKey('jwk', kp.privateKey);
      // « ignore-duplicates » : si deux appels arrivent en même temps, la première clé gagne et on la relit.
      await db('/rest/v1/push_keys', { method: 'POST', headers: { Prefer: 'resolution=ignore-duplicates' }, body: JSON.stringify({ id: 1, public_key: pub, private_jwk: jwk }) });
      r = await db('/rest/v1/push_keys?id=eq.1&select=public_key,private_jwk');
      row = (await r.json())[0];
    }
    const priv = await crypto.subtle.importKey('jwk', row.private_jwk, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign']);
    return { pub: row.public_key as string, priv };
  })();
  keysP.catch(() => { keysP = null; });
  return keysP;
}

async function vapidHeader(endpoint: string) {
  const { pub, priv } = await vapid();
  const head = b64u(enc.encode(JSON.stringify({ typ: 'JWT', alg: 'ES256' })));
  const claims = b64u(enc.encode(JSON.stringify({ aud: new URL(endpoint).origin, exp: Math.floor(Date.now() / 1000) + 12 * 3600, sub: 'mailto:contato@kombrio.com.br' })));
  const sig = new Uint8Array(await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, priv, enc.encode(`${head}.${claims}`)));
  return `vapid t=${head}.${claims}.${b64u(sig)}, k=${pub}`;
}

// ---------- chiffrement du message (RFC 8291, aes128gcm) ----------
async function hkdf(salt: Uint8Array, ikm: Uint8Array, info: Uint8Array, bytes: number) {
  const k = await crypto.subtle.importKey('raw', ikm, 'HKDF', false, ['deriveBits']);
  return new Uint8Array(await crypto.subtle.deriveBits({ name: 'HKDF', hash: 'SHA-256', salt, info }, k, bytes * 8));
}
async function encrypt(payload: string, p256dh: string, authSecret: string) {
  const ua = unb64u(p256dh); const auth = unb64u(authSecret);
  const eph = await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits']) as CryptoKeyPair;
  const asPub = new Uint8Array(await crypto.subtle.exportKey('raw', eph.publicKey));
  const uaKey = await crypto.subtle.importKey('raw', ua, { name: 'ECDH', namedCurve: 'P-256' }, false, []);
  const shared = new Uint8Array(await crypto.subtle.deriveBits({ name: 'ECDH', public: uaKey }, eph.privateKey, 256));
  const ikm = await hkdf(auth, shared, cat(enc.encode('WebPush: info\0'), ua, asPub), 32);
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const cek = await hkdf(salt, ikm, enc.encode('Content-Encoding: aes128gcm\0'), 16);
  const nonce = await hkdf(salt, ikm, enc.encode('Content-Encoding: nonce\0'), 12);
  const key = await crypto.subtle.importKey('raw', cek, 'AES-GCM', false, ['encrypt']);
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv: nonce }, key, cat(enc.encode(payload), new Uint8Array([2]))));
  const rs = new Uint8Array([0, 0, 16, 0]);   // taille d'enregistrement 4096
  return cat(salt, rs, new Uint8Array([asPub.length]), asPub, ct);
}

async function sendOne(sub: { id: string; endpoint: string; p256dh: string; auth: string }, payload: string) {
  const body = await encrypt(payload, sub.p256dh, sub.auth);
  const r = await fetch(sub.endpoint, { method: 'POST', body, headers: {
    Authorization: await vapidHeader(sub.endpoint), 'Content-Encoding': 'aes128gcm', 'Content-Type': 'application/octet-stream', TTL: '86400', Urgency: 'normal' } });
  if (r.status === 404 || r.status === 410) { await db(`/rest/v1/push_subs?id=eq.${sub.id}`, { method: 'DELETE' }); return 'gone'; }
  if (r.ok) { await db(`/rest/v1/push_subs?id=eq.${sub.id}`, { method: 'PATCH', body: JSON.stringify({ last_ok_at: new Date().toISOString() }) }); return 'ok'; }
  return `HTTP ${r.status} ${(await r.text()).slice(0, 120)}`;
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS });
  try {
    const b = await req.json().catch(() => ({}));
    if (b.action === 'key') return json({ key: (await vapid()).pub });
    const id = String(b.id || '');
    if (!/^[0-9a-f-]{36}$/i.test(id)) return json({ error: 'id' }, 400);
    // Réserver la notification (une seule fois) : queued → sent ; si rien n'est renvoyé, elle est déjà partie.
    const c = await db(`/rest/v1/push_outbox?id=eq.${id}&status=eq.queued`, { method: 'PATCH', headers: { Prefer: 'return=representation' },
      body: JSON.stringify({ status: 'sent', sent_at: new Date().toISOString() }) });
    const m = c.ok ? (await c.json())[0] : null;
    if (!m) return json({ ok: true, skipped: true });
    const s = await db(`/rest/v1/push_subs?guide_id=eq.${m.guide_id}&select=id,endpoint,p256dh,auth`);
    const subs = s.ok ? await s.json() : [];
    const payload = JSON.stringify({ title: m.title, body: m.body, link: m.link || 'https://app.kombrio.com.br/guide/' });
    const res = await Promise.all(subs.map((x: any) => sendOne(x, payload).catch((e) => `ERR ${String(e).slice(0, 120)}`)));
    const ok = res.filter((x) => x === 'ok').length;
    const errs = res.filter((x) => x !== 'ok' && x !== 'gone');
    await db(`/rest/v1/push_outbox?id=eq.${id}`, { method: 'PATCH', body: JSON.stringify({
      status: ok ? 'sent' : subs.length ? 'failed' : 'none', sent_to: ok, error: errs.length ? errs.join(' | ').slice(0, 500) : null }) });
    return json({ ok: true, sent: ok, devices: subs.length });
  } catch (e) {
    return json({ error: String(e).slice(0, 200) }, 500);
  }
});
