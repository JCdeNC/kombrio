// Fonction Supabase « veille-notes » (v215 bis, 09/12/2026) : la porte par laquelle Claude, sur le Mac de JC,
// lit chaque matin les nouveautés de la veille et écrit ses fiches (résumé en français, concerne Kombrio ou non, ce qui change).
// Remplace l'appel à l'API Anthropic (veille-resume) : JC a préféré ne pas ouvrir de compte API (vérification d'identité).
// Protégée par un jeton : secret VEILLE_TOKEN (Supabase › Edge Functions › Secrets), copie sur le Mac dans ~/.config/kombrio/veille-token.
// Réglage à la création : « Verify JWT » DÉSACTIVÉ (le jeton ci-dessus protège la fonction).
// Elle n'écrit qu'une PROPOSITION de fiche (watch_propose, auteur « Claude ») : rien ne change dans l'app sans la validation de JC.
//   POST {"action":"list"}  → les nouveautés pas encore analysées, avec le texte officiel (copie datée).
//   POST {"action":"propose","id":…,"summary":…,"impact":"yes|no|check","why":…,"proof":…,"change":…} → écrit la fiche.

const URL_ = Deno.env.get('SUPABASE_URL')!;
const SERVICE = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;
const TOKEN = (Deno.env.get('VEILLE_TOKEN') || '').replace(/[^\x21-\x7e]/g, '');
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
const db = (path: string, init: RequestInit = {}) =>
  fetch(`${URL_}${path}`, { ...init, headers: { apikey: SERVICE, Authorization: `Bearer ${SERVICE}`, 'Content-Type': 'application/json', ...(init.headers || {}) } });

// Comparaison à temps constant, pour ne rien laisser deviner du jeton.
function same(a: string, b: string) {
  if (a.length !== b.length) return false;
  let d = 0;
  for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return d === 0;
}

Deno.serve(async (req) => {
  if (TOKEN.length < 32) return json({ ok: false, reason: 'VEILLE_TOKEN manquant' }, 500);
  if (req.method !== 'POST' || !same((req.headers.get('x-veille-token') || '').trim(), TOKEN)) return json({ ok: false, reason: 'refusé' }, 401);
  let p: Record<string, unknown> = {};
  try { p = await req.json(); } catch { return json({ ok: false, reason: 'json' }, 400); }

  if (p.action === 'list') {
    const r = await db('/rest/v1/watch_items?select=id,title,url,kinds,status,snap_text,snap_at,source,watch_sources(name)&status=in.(new,reading)&analysed_at=is.null&order=id.asc&limit=20');
    if (!r.ok) return json({ ok: false, reason: `lecture ${r.status}` }, 500);
    const rows = await r.json() as Record<string, unknown>[];
    return json({ ok: true, items: rows.map((i) => ({ ...i, snap_text: String(i.snap_text ?? '').slice(0, 40000) })) });
  }

  if (p.action === 'propose') {
    const s = (v: unknown, n: number) => String(v ?? '').trim().slice(0, n);
    const r = await db('/rest/v1/rpc/watch_propose', { method: 'POST', body: JSON.stringify({
      p_id: Number(p.id), p_summary: s(p.summary, 1500), p_impact: s(p.impact, 10), p_why: s(p.why, 800),
      p_proof: s(p.proof, 290) || null, p_change: s(p.change, 800) || null }) });
    const out = r.ok ? await r.json() : { ok: false, reason: `écriture ${r.status}` };
    return json(out, r.ok ? 200 : 500);
  }

  return json({ ok: false, reason: 'action' }, 400);
});
