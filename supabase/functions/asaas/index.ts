// Fonction Supabase « asaas » : seule porte entre Kombrio et l'API Asaas (Pix). v197 (07/12/2026) — remplace « inter »
// (compte Inter refusé jusqu'au 02/06/2027). Mêmes actions, mêmes réponses, mêmes colonnes des virements (inter_*),
// pour que l'Admin ne change pas. Les clés ne sortent jamais de cette fonction.
//
// Deux portes :
//  1. Admin connecté (jeton Supabase) : env, ping, payout_send, payout_check, extrato_sync, pix_test (essai seulement).
//  2. Asaas, « validation des virements par webhook » : avant chaque virement demandé par l'API, Asaas demande à Kombrio
//     s'il l'approuve. Kombrio n'approuve que le virement qu'un admin vient de lancer (même montant, même clé Pix).
//     → dans la fonction Supabase, « Verify JWT » doit être DÉSACTIVÉ (Asaas n'a pas de jeton Supabase) ; la porte 1
//       vérifie elle-même l'administrateur, la porte 2 vérifie le jeton secret d'Asaas.
//
// Secrets (Supabase › Edge Functions › Secrets) :
//   ASAAS_ENV               « sandbox » (compte d'essai) ou « production »
//   ASAAS_API_KEY           clé d'API Asaas ($aact_hmlg_… en essai, $aact_prod_… en production)
//   ASAAS_VALIDATION_TOKEN  jeton choisi (32 caractères ou plus) recopié dans Asaas › Integrações › Mecanismos de segurança

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...CORS, 'Content-Type': 'application/json' } });

const URL_ = Deno.env.get('SUPABASE_URL')!;
const SERVICE = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;
const ANON = Deno.env.get('SUPABASE_ANON_KEY') ?? '';
const db = (path: string, init: RequestInit = {}) =>
  fetch(`${URL_}${path}`, { ...init, headers: { apikey: SERVICE, Authorization: `Bearer ${SERVICE}`, 'Content-Type': 'application/json', ...(init.headers || {}) } });

const ENV = (Deno.env.get('ASAAS_ENV') || 'sandbox').toLowerCase();
const BASE = ENV === 'production' ? 'https://api.asaas.com/v3' : 'https://api-sandbox.asaas.com/v3';

async function asaas(path: string, init: RequestInit = {}) {
  const key = Deno.env.get('ASAAS_API_KEY');
  if (!key) throw new Error('missing_key');
  const r = await fetch(`${BASE}${path}`, { ...init, headers: { access_token: key, 'User-Agent': 'Kombrio/1.0', 'Content-Type': 'application/json', ...(init.headers || {}) } });
  const text = await r.text();
  let data: unknown = text;
  try { data = JSON.parse(text); } catch { /* réponse non JSON : gardée telle quelle */ }
  return { ok: r.ok, status: r.status, data };
}

async function one(path: string) { const r = await db(path); const j = await r.json().catch(() => []); return Array.isArray(j) ? j[0] : null; }
async function patchPayout(id: string, fields: Record<string, unknown>) {
  await db(`/rest/v1/payouts?id=eq.${id}`, { method: 'PATCH', body: JSON.stringify(fields) });
}

// Clé Pix au format Asaas : CPF/CNPJ en chiffres ; téléphone = 11 chiffres avec DDD, sans +55 ; e-mail en minuscules ; aléatoire = EVP.
const KEY_TYPE: Record<string, string> = { cpf: 'CPF', cnpj: 'CNPJ', phone: 'PHONE', email: 'EMAIL', random: 'EVP' };
function pixKeyFor(g: Record<string, string>): string {
  const k = String(g.pix_key || '').trim(); const type = String(g.pix_key_type || '');
  if (type === 'cpf' || type === 'cnpj') return k.replace(/\D/g, '');
  // Avec « 55 » devant : 12 ou 13 chiffres → on retire l'indicatif (un DDD 55 du Rio Grande do Sul fait 10-11 chiffres, gardé).
  if (type === 'phone') { const d = k.replace(/\D/g, ''); return d.length >= 12 && d.startsWith('55') ? d.slice(2) : d; }
  if (type === 'email') return k.toLowerCase();
  return k;
}
// Titulaire : le CPF/CNPJ renvoyé (parfois masqué « ***.456.789-** ») comparé à celui du guide.
function holderMatches(doc: string, expected: string): boolean | null {
  const d = String(doc || '').replace(/[^0-9*]/g, ''); const e = String(expected || '').replace(/\D/g, '');
  if (!d || !e) return null;
  if (d.length !== e.length) return false;
  for (let i = 0; i < d.length; i++) if (d[i] !== '*' && d[i] !== e[i]) return false;
  return true;
}
const errText = (d: unknown) => {
  const e = (d as { errors?: { description?: string }[] })?.errors;
  return (Array.isArray(e) && e.length ? e.map((x) => x.description).join(' · ') : JSON.stringify(d)).slice(0, 500);
};

// Envoi d'un virement à un guide. Asaas n'a pas de clé d'idempotence : on n'envoie qu'une fois (inter_status « ENVIANDO »
// posé avant l'appel) ; si l'appel ne revient pas clairement, le virement reste bloqué « ENVIANDO » et l'admin vérifie
// dans Asaas avant d'annuler (même circuit qu'avec Inter : cancel_payout « inter_unclear »).
// v200 : en essai (sandbox), seuls les virements aux guides de test (guides.is_test) passent : jamais de faux « payé » pour un vrai guide.
async function sandboxOk(payoutId: string) {
  if (ENV === 'production') return true;
  const p = await one(`/rest/v1/payouts?id=eq.${payoutId}&select=guide_id`);
  const g = p ? await one(`/rest/v1/guides?id=eq.${p.guide_id}&select=is_test`) : null;
  return !!g?.is_test;
}

async function payoutSend(id: string, adminJwt: string) {
  if (!(await sandboxOk(id))) return { ok: false, reason: 'sandbox' };   // jamais de faux « payé » avec l'argent fictif
  const p = await one(`/rest/v1/payouts?id=eq.${id}&select=id,num,guide_id,amount_cents,status,inter_codigo,inter_status,key_check,key_check_version`);
  if (!p) return { ok: false, reason: 'payout' };
  if (p.status !== 'in_progress') return { ok: false, reason: 'status' };
  if (p.inter_codigo) return payoutCheck(id, adminJwt);   // déjà envoyé : on suit, on ne renvoie jamais
  if (p.inter_status === 'ENVIANDO') return { ok: false, reason: 'unclear' };   // envoi précédent sans réponse claire
  const g = await one(`/rest/v1/guides?id=eq.${p.guide_id}&select=name,pix_key,pix_key_type,pix_status,pix_key_version`);
  if (!g || !g.pix_key) return { ok: false, reason: 'pix_key' };
  if (g.pix_status !== 'verified') return { ok: false, reason: 'pix' };
  if (!KEY_TYPE[g.pix_key_type]) return { ok: false, reason: 'pix_key' };
  // v152 : le guide doit avoir confirmé, dans son app, que la clé (cette version) est bien la sienne (anti-arnaque).
  if (p.key_check && !(p.key_check === 'confirmed' && Number(p.key_check_version) === Number(g.pix_key_version))) return { ok: false, reason: 'key_check' };
  // v172 : NFS-e du guide CNPJ obligatoires.
  const nf = await db('/rest/v1/rpc/payout_nf_missing', { method: 'POST', body: JSON.stringify({ p_payout: id }) });
  if (!nf.ok || Number(await nf.json().catch(() => 1)) > 0) return { ok: false, reason: 'nf' };
  const cents = Number(p.amount_cents || 0);
  if (!(cents > 0)) return { ok: false, reason: 'amount' };
  await patchPayout(id, { inter_status: 'ENVIANDO', inter_sent_at: new Date().toISOString(), inter_error: null });
  let r;
  try {
    r = await asaas('/transfers', { method: 'POST', body: JSON.stringify({
      value: cents / 100, operationType: 'PIX', pixAddressKey: pixKeyFor(g), pixAddressKeyType: KEY_TYPE[g.pix_key_type],
      description: `Kombrio repasse nº ${p.num}`, externalReference: id }) });
  } catch (e) {
    return { ok: false, reason: 'unclear', detail: String((e as Error).message) };   // réseau coupé : on ne sait pas, on ne renvoie pas
  }
  const d = (r.data || {}) as Record<string, unknown>;
  if (!r.ok || !d.id) {
    // Refus net d'Asaas (4xx) : rien n'est parti, on peut corriger et renvoyer. Autre cas : incertain, on garde « ENVIANDO ».
    if (r.status >= 400 && r.status < 500) await patchPayout(id, { inter_status: 'ERRO_ENVIO', inter_error: errText(r.data) });
    else await patchPayout(id, { inter_error: errText(r.data) });
    return { ok: false, reason: 'inter', status: r.status, detail: r.data };
  }
  await patchPayout(id, { inter_codigo: d.id, inter_status: String(d.status || 'PENDING') });
  return payoutCheck(id, adminJwt);
}

// adminJwt vide = appel par l'avis d'Asaas (v201) : « payé » via asaas_payout_confirm (au nom du premier admin).
async function payoutCheck(id: string, adminJwt: string) {
  if (!(await sandboxOk(id))) return { ok: false, reason: 'sandbox' };
  const p = await one(`/rest/v1/payouts?id=eq.${id}&select=id,guide_id,status,inter_codigo`);
  if (!p || !p.inter_codigo) return { ok: false, reason: 'not_sent' };
  const g = await one(`/rest/v1/guides?id=eq.${p.guide_id}&select=cpf,cnpj,tax_kind`);
  const r = await asaas(`/transfers/${p.inter_codigo}`);
  if (!r.ok) return { ok: false, reason: 'inter', status: r.status, detail: r.data };
  const t = (r.data || {}) as Record<string, unknown>;
  const st = String(t.status || ''); const e2e = String(t.endToEndIdentifier || '');
  const acc = (t.bankAccount || {}) as Record<string, string>;
  const holder = holderMatches(acc.cpfCnpj, g?.tax_kind === 'cnpj' ? g?.cnpj : g?.cpf);
  const done = st === 'DONE';
  const failed = st === 'FAILED' || st === 'CANCELLED';
  await patchPayout(id, { inter_status: st || 'PENDING', inter_e2e: e2e || null, inter_recebedor_nome: acc.ownerName || null,
    inter_recebedor_doc: acc.cpfCnpj || null, inter_holder_ok: holder, inter_checked_at: new Date().toISOString(),
    inter_error: t.failReason ? String(t.failReason).slice(0, 500) : null });
  // Échec chez Asaas : le virement reste « en cours » et pourra être renvoyé.
  if (failed) await patchPayout(id, { inter_codigo: null, inter_status: `FALHOU ${st}`.slice(0, 60) });
  let paid = p.status === 'paid';
  if (done && !paid) {
    // « Payé » par la fonction habituelle de l'admin (même journal, mêmes e-mails), avec l'E2E (ou l'id Asaas) comme référence.
    const ref = e2e || String(t.id);
    if (adminJwt) {
      const c = await fetch(`${URL_}/rest/v1/rpc/confirm_payout`, { method: 'POST',
        headers: { apikey: ANON, Authorization: adminJwt, 'Content-Type': 'application/json' },
        body: JSON.stringify({ p_payout: id, p_reference: ref }) });
      paid = c.ok && (await c.json().catch(() => false)) === true;
    } else {
      paid = (await rpc('asaas_payout_confirm', { p_payout: id, p_ref: ref })) === true;
    }
  }
  return { ok: true, status: st, e2e, done, paid, holder_ok: holder, recebedor: acc.ownerName || null, failed };
}

// Porte 2 : Asaas demande s'il peut faire le virement. Approuvé seulement si c'est un virement Kombrio lancé il y a
// moins de 10 minutes par un admin, encore en cours, même montant et même clé Pix que la fiche du guide.
async function validateTransfer(body: Record<string, unknown>) {
  const refuse = (why: string) => json({ status: 'REFUSED', refuseReason: why });
  if (body.type !== 'TRANSFER') return refuse('Kombrio só autoriza repasses por Pix');
  const t = (body.transfer || {}) as Record<string, unknown>;
  // Compte d'essai : les Pix de test lancés par l'action pix_test (argent fictif) sont acceptés.
  if (ENV === 'sandbox' && !t.externalReference && t.description === 'Kombrio teste sandbox') return json({ status: 'APPROVED' });
  const id = String(t.externalReference || '');
  if (!/^[0-9a-f-]{36}$/.test(id)) return refuse('Sem referência Kombrio');
  const p = await one(`/rest/v1/payouts?id=eq.${id}&select=id,guide_id,amount_cents,status,inter_status,inter_codigo,inter_sent_at`);
  if (!p || p.status !== 'in_progress') return refuse('Repasse desconhecido ou encerrado');
  if (p.inter_codigo && p.inter_codigo !== t.id) return refuse('Outro envio já registrado');
  if (!['ENVIANDO', 'PENDING'].includes(String(p.inter_status || '')) && p.inter_codigo !== t.id) return refuse('Envio não iniciado pelo Kombrio');
  if (!p.inter_sent_at || Date.now() - Date.parse(p.inter_sent_at) > 10 * 60 * 1000) return refuse('Envio antigo');
  if (Math.round(Number(t.value) * 100) !== Number(p.amount_cents)) return refuse('Valor diferente');
  const g = await one(`/rest/v1/guides?id=eq.${p.guide_id}&select=pix_key,pix_key_type`);
  const key = String(((t.bankAccount || {}) as Record<string, string>).pixAddressKey || t.pixAddressKey || '');
  if (!g || (key && key !== pixKeyFor(g))) return refuse('Chave Pix diferente');
  return json({ status: 'APPROVED' });
}

// Relevé (extrato) + solde → bank_import (rapprochement automatique dans la base), comme avec Inter.
async function extratoSync(body: Record<string, unknown>, adminJwt: string) {
  if (ENV !== 'production') return { ok: false, step: 'sandbox', error: 'Asaas em modo de teste (sandbox)' };
  const day = (d: Date) => d.toISOString().slice(0, 10);
  const to = /^\d{4}-\d{2}-\d{2}$/.test(String(body.to || '')) ? String(body.to) : day(new Date());
  const from = /^\d{4}-\d{2}-\d{2}$/.test(String(body.from || '')) ? String(body.from) : day(new Date(Date.now() - 35 * 864e5));
  const lines: Record<string, unknown>[] = [];
  for (let offset = 0; offset < 10000; offset += 100) {
    const r = await asaas(`/financialTransactions?startDate=${from}&finishDate=${to}&offset=${offset}&limit=100&order=asc`);
    if (!r.ok) return { ok: false, step: 'extrato', status: r.status, error: errText(r.data).slice(0, 300) };
    // deno-lint-ignore no-explicit-any
    const d = r.data as any;
    for (const x of (d?.data || [])) {
      const cents = Math.round(Number(x.value || 0) * 100);
      if (!cents || !/^\d{4}-\d{2}-\d{2}$/.test(String(x.date || ''))) continue;
      lines.push({ ext_id: `asaas-${x.id}`.slice(0, 120), day: x.date, amount_cents: cents, kind: x.type || null, title: x.type || null,
        description: x.description || null, e2e: null, counterpart: null, counterpart_doc: null });
    }
    if (!d?.hasMore) break;
  }
  const s = await asaas('/finance/balance');
  // deno-lint-ignore no-explicit-any
  const saldo = s.ok ? Math.round(Number((s.data as any)?.balance ?? NaN) * 100) : NaN;
  const imp = await fetch(`${URL_}/rest/v1/rpc/bank_import`, { method: 'POST',
    headers: { apikey: ANON, Authorization: adminJwt, 'Content-Type': 'application/json' },
    body: JSON.stringify({ p_lines: lines, p_origin: 'api', p_balance_cents: Number.isFinite(saldo) ? saldo : null, p_balance_at: new Date().toISOString() }) });
  const result = await imp.json().catch(() => null);
  return { ok: imp.ok, from, to, lines: lines.length, result, error: imp.ok ? undefined : JSON.stringify(result).slice(0, 300) };
}

// ---------- v198 : paiements des établissements par QR Pix Asaas ----------
const rpc = async (fn: string, args: Record<string, unknown>) => {
  const r = await db(`/rest/v1/rpc/${fn}`, { method: 'POST', body: JSON.stringify(args) });
  return r.json().catch(() => null);
};
const rioDay = (plusDays = 0) => new Date(Date.now() - 3 * 3600e3 + plusDays * 864e5).toISOString().slice(0, 10);

async function chargeCreate(token: string, visits: string[]) {
  if (!token || !visits.length || visits.some((v) => !/^[0-9a-f-]{36}$/.test(v))) return { ok: false, reason: 'visits' };
  const prep = await rpc('asaas_charge_prepare', { p_manager_token: token, p_visits: visits });
  if (!prep || !prep.ok) return prep || { ok: false, reason: 'other' };
  const out = { ok: true, payment_id: prep.payment_id, num: prep.num, cents: prep.cents };
  if (prep.asaas_id && prep.qr) return { ...out, qr: prep.qr };   // même lot déjà en attente : même QR
  let customer = prep.customer as string | null;
  if (!customer) {
    const c = await asaas('/customers', { method: 'POST', body: JSON.stringify({ name: prep.name, cpfCnpj: prep.tax_id, email: prep.email || undefined,
      externalReference: prep.partner_id, notificationDisabled: true }) });
    customer = (c.data as Record<string, string>)?.id || null;
    if (!c.ok || !customer) return { ok: false, reason: 'asaas', detail: errText(c.data) };
  }
  let asaasId = prep.asaas_id as string | null;
  if (!asaasId) {
    const p = await asaas('/payments', { method: 'POST', body: JSON.stringify({ customer, billingType: 'PIX', value: Number(prep.cents) / 100,
      dueDate: rioDay(2), description: `Kombrio · comissões nº ${prep.num}`, externalReference: prep.payment_id }) });
    asaasId = (p.data as Record<string, string>)?.id || null;
    if (!p.ok || !asaasId) return { ok: false, reason: 'asaas', detail: errText(p.data) };
  }
  const q = await asaas(`/payments/${asaasId}/pixQrCode`);
  const qd = (q.data || {}) as Record<string, string>;
  if (!q.ok || !qd.payload) return { ok: false, reason: 'asaas', detail: errText(q.data) };
  const qr = { payload: qd.payload, image: qd.encodedImage, expires: qd.expirationDate || null };
  await rpc('asaas_charge_saved', { p_payment: prep.payment_id, p_asaas_id: asaasId, p_qr: qr, p_partner: prep.partner_id, p_customer: customer });
  return { ...out, qr };
}

async function chargeCancel(token: string, payment: string) {
  if (!token || !/^[0-9a-f-]{36}$/.test(payment)) return { ok: false, reason: 'payment' };
  const r = await rpc('asaas_charge_cancel', { p_manager_token: token, p_payment: payment });
  if (r?.ok && r.asaas_id) await asaas(`/payments/${r.asaas_id}`, { method: 'DELETE' }).catch(() => null);   // la cobrança ne peut plus être payée
  return r || { ok: false, reason: 'other' };
}

// Avis d'Asaas « paiement reçu » : validé dans Kombrio (asaas_payment_received). Toujours 200 une fois traité (sinon Asaas réessaie).
async function paymentEvent(ev: Record<string, unknown>) {
  const e = String(ev.event || '');
  // v201 : virement terminé, refusé ou annulé chez Asaas : le repasse se met à jour tout seul (même contrôle que le bouton).
  if (e.startsWith('TRANSFER_')) {
    const t = (ev.transfer || {}) as Record<string, unknown>;
    const id = String(t.externalReference || '');
    if (!/^[0-9a-f-]{36}$/.test(id)) return json({ ok: true, ignored: 'external' });
    const p = await one(`/rest/v1/payouts?id=eq.${id}&select=id,inter_codigo`);
    if (!p || p.inter_codigo !== t.id) return json({ ok: true, ignored: 'transfer' });
    if (!['TRANSFER_DONE', 'TRANSFER_FAILED', 'TRANSFER_CANCELLED'].includes(e)) return json({ ok: true, ignored: e });
    return json({ ok: true, result: await payoutCheck(id, '') });
  }
  if (e !== 'PAYMENT_RECEIVED' && e !== 'PAYMENT_CONFIRMED') return json({ ok: true, ignored: e });
  const p = (ev.payment || {}) as Record<string, unknown>;
  const id = String(p.externalReference || '');
  if (!/^[0-9a-f-]{36}$/.test(id)) return json({ ok: true, ignored: 'external' });
  const cents = Math.round(Number(p.value || 0) * 100);
  const r = await rpc('asaas_payment_received', { p_payment: id, p_asaas_id: String(p.id || ''), p_cents: cents, p_ref: String(p.pixTransaction || p.id || '') });
  return json({ ok: true, result: r });
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS });
  try {
    // Porte 2 : appel d'Asaas (jeton secret dans « asaas-access-token »).
    const asaasToken = req.headers.get('asaas-access-token');
    if (asaasToken !== null) {
      const expected = Deno.env.get('ASAAS_VALIDATION_TOKEN') || '';
      if (expected.length < 32 || asaasToken !== expected) return json({ status: 'REFUSED', refuseReason: 'Token inválido' }, 401);
      const ev = await req.json().catch(() => ({}));
      if (ev && typeof ev.event === 'string') return await paymentEvent(ev);   // v198 : avis de paiement (webhook)
      return await validateTransfer(ev);
    }

    const body = await req.json().catch(() => ({}));
    // v198 : porte de l'établissement (sa clé de gérant suffit, comme dans l'app) : créer ou abandonner un QR Pix.
    if (body.action === 'charge_create') return json(await chargeCreate(String(body.token || ''), Array.isArray(body.visits) ? body.visits.map(String) : []));
    if (body.action === 'charge_cancel') return json(await chargeCancel(String(body.token || ''), String(body.payment || '')));

    // Porte 1 : il doit être administrateur.
    const me = await (await fetch(`${URL_}/auth/v1/user`, { headers: { apikey: SERVICE, Authorization: req.headers.get('Authorization') ?? '' } })).json();
    if (!me?.id) return json({ error: 'auth' }, 401);
    const prof = await (await db(`/rest/v1/profiles?id=eq.${me.id}&select=role`)).json();
    if (prof?.[0]?.role !== 'admin') return json({ error: 'forbidden' }, 403);
    // v199 : double authentification activée = la session doit avoir donné le code (aal2), comme dans la base (is_admin).
    if ((me.factors || []).some((f: { status?: string }) => f.status === 'verified')) {
      let aal = '';
      try { aal = JSON.parse(atob(String(req.headers.get('Authorization') || '').split('.')[1].replace(/-/g, '+').replace(/_/g, '/'))).aal || ''; } catch { aal = ''; }
      if (aal !== 'aal2') return json({ error: 'mfa' }, 403);
    }

    const { action } = body;
    const adminJwt = req.headers.get('Authorization') ?? '';

    if (action === 'payout_send' || action === 'payout_check') {
      const id = String(body.payout || '');
      if (!/^[0-9a-f-]{36}$/.test(id)) return json({ error: 'payout' }, 400);
      return json(action === 'payout_send' ? await payoutSend(id, adminJwt) : await payoutCheck(id, adminJwt));
    }
    if (action === 'env') return json({ env: ENV });
    if (action === 'extrato_sync') return json(await extratoSync(body, adminJwt));
    // Connexion : solde + clés Pix du compte, sans rien changer.
    if (action === 'ping') {
      const out: Record<string, unknown> = { env: ENV, base: BASE, key: !!Deno.env.get('ASAAS_API_KEY'), validation: (Deno.env.get('ASAAS_VALIDATION_TOKEN') || '').length >= 32 };
      const s = await asaas('/finance/balance');
      if (!s.ok) return json({ ...out, ok: false, step: 'saldo', status: s.status, error: errText(s.data) });
      // deno-lint-ignore no-explicit-any
      const k = await asaas('/pix/addressKeys?limit=10'); const keys = k.ok ? ((k.data as any)?.data || []).map((x: any) => ({ key: x.key, type: x.type, status: x.status })) : null;
      // deno-lint-ignore no-explicit-any
      // v198 : avis de paiement d'Asaas vers Kombrio : créés ici s'ils n'existent pas encore (même jeton que la validation).
      let notifs: boolean | string = false;
      if (out.validation) {
        const me = `${URL_}/functions/v1/asaas`;
        const w = await asaas('/webhooks');
        // deno-lint-ignore no-explicit-any
        // deno-lint-ignore no-explicit-any
        const mine = w.ok ? ((w.data as any)?.data || []).find((x: any) => x.url === me) : null;
        const EVENTS = ['PAYMENT_RECEIVED', 'PAYMENT_CONFIRMED', 'TRANSFER_DONE', 'TRANSFER_FAILED', 'TRANSFER_CANCELLED'];
        if (mine) {
          // v201 : ajouter les avis de virement à l'abonnement existant (même jeton).
          const missing = EVENTS.filter((x) => !(mine.events || []).includes(x));
          if (!missing.length) notifs = true;
          else {
            const u = await asaas(`/webhooks/${mine.id}`, { method: 'PUT', body: JSON.stringify({ events: EVENTS, authToken: Deno.env.get('ASAAS_VALIDATION_TOKEN') }) });
            notifs = u.ok ? true : errText(u.data).slice(0, 120);
          }
        } else {
          const c = await asaas('/webhooks', { method: 'POST', body: JSON.stringify({ name: 'Kombrio pagamentos', url: me, email: 'jean.c@kombrio.com.br',
            enabled: true, interrupted: false, apiVersion: 3, sendType: 'SEQUENTIALLY', authToken: Deno.env.get('ASAAS_VALIDATION_TOKEN'),
            events: EVENTS }) });
          notifs = c.ok ? true : errText(c.data).slice(0, 120);
        }
      }
      // deno-lint-ignore no-explicit-any
      return json({ ...out, ok: true, saldo: (s.data as any)?.balance, chaves: keys, notifs });
    }
    // Essai dans le compte d'essai seulement : un Pix vers une clé donnée, sans toucher aux virements.
    if (action === 'pix_test') {
      if (ENV !== 'sandbox') return json({ error: 'sandbox_only' }, 403);
      const type = String(body.tipo || 'EVP').toUpperCase();
      const r = await asaas('/transfers', { method: 'POST', body: JSON.stringify({ value: Number(body.valor || 1), operationType: 'PIX',
        pixAddressKey: String(body.chave || ''), pixAddressKeyType: type, description: 'Kombrio teste sandbox' }) });
      const tid = (r.data as Record<string, unknown>)?.id as string | undefined;
      return json({ envio: r, consulta: tid ? await asaas(`/transfers/${tid}`) : null });
    }
    return json({ error: 'action' }, 400);
  } catch (e) {
    return json({ error: 'crash', detail: String((e as Error)?.message ?? e).slice(0, 300) }, 500);
  }
});
