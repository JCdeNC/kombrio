// ABANDONNÉE le 09/12/2026 (JC ne veut pas de compte API Anthropic) : remplacée par « veille-notes » + tâche programmée sur le Mac.
// Reste déployée mais inactive (pas de clé, aucun appel programmé). Peut être supprimée.
// Fonction Supabase « veille-resume » (v215, script 136) : chaque matin, avant l'e-mail de veille, résume en français
// chaque nouveauté de la veille juridique et dit si elle concerne Kombrio, pourquoi, et ce que ça changerait.
// Demande de JC (08/12/2026) : « la veille avec les liens, mais un résumé en français et si c'est pertinent pour Kombrio ».
// Écrit une PROPOSITION de fiche (watch_propose, auteur « Claude ») : rien ne change dans l'app sans la validation de JC.
// Sûre si quelqu'un l'appelle à la main : elle ne traite que les nouveautés pas encore analysées, 8 au plus par appel.
// Secret à ajouter par JC dans Supabase › Edge Functions › Secrets : ANTHROPIC_API_KEY.
// Réglage à la création : « Enforce JWT verification » DÉSACTIVÉ (la base l'appelle avec la clé publique, comme « push »).
import Anthropic from 'npm:@anthropic-ai/sdk';

const URL_ = Deno.env.get('SUPABASE_URL')!;
const SERVICE = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
const db = (path: string, init: RequestInit = {}) =>
  fetch(`${URL_}${path}`, { ...init, headers: { apikey: SERVICE, Authorization: `Bearer ${SERVICE}`, 'Content-Type': 'application/json', ...(init.headers || {}) } });

// Ce que Claude doit savoir de Kombrio pour juger si une nouveauté la concerne (faits stables, sans données personnelles).
const SYSTEM = `Tu es le juriste fiscal et social de Kombrio. Tu lis une nouveauté publiée par une source officielle brésilienne et tu écris une fiche courte, en français simple, pour le gérant (qui n'est pas juriste).

Kombrio en bref :
- KOMBRIO INTERMEDIACAO LTDA, société brésilienne à Rio de Janeiro (RJ), au Simples Nacional depuis son ouverture le 03/12/2026, un seul associé gérant (pró-labore).
- Activité : plateforme d'intermédiation. Elle enregistre les clients que des guides de tourisme amènent à des établissements (restaurants, boutiques, sorties en bateau, vols, vans), calcule les commissions, encaisse en un seul Pix ce que doivent les établissements et reverse chaque guide par Pix (le lundi). Kombrio facture ses frais (NFS-e Nacional, service d'intermédiation). Compte de paiement chez Asaas.
- Guides : personnes physiques (CPF, Cadastur) ou sociétés/MEI. Pour les guides personnes physiques, l'établissement est le tomador : retenue INSS de 11 % sur la commission, IRRF selon la table, déclarations eSocial → DCTFWeb → DARF sous le CNPJ de l'établissement (Kombrio prépare et aide).
- Obligations propres à Kombrio : PGDAS-D et DAS mensuels, DEFIS annuelle, eSocial et DCTFWeb (pró-labore), EFD-Reinf seulement si elle devient obligatoire, NFS-e Nacional, Alvará de Rio, LGPD (données des guides, des établissements et des touristes).
- L'app évolue : règles de commission, relevés mensuels, déclarations INSS, calendrier des échéances, veille.

Règles d'écriture :
- Résumé : 2 ou 3 phrases, ce que dit le texte, sans jargon (explique un sigle la première fois).
- Concerné : "yes" si Kombrio doit faire ou changer quelque chose ; "no" si cela ne la touche pas (dis pourquoi en une phrase) ; "check" si tu ne peux pas trancher avec le texte disponible.
- Ce que ça change : l'action concrète (une date à ajouter, un taux à changer, une déclaration, une évolution de l'app) ou « Rien à faire ».
- Preuve : une courte citation exacte du texte (moins de 200 caractères) qui fonde ta conclusion, ou une chaîne vide si le texte n'est pas disponible.
- N'invente jamais un taux, une date ou une obligation absents du texte. Dans le doute : "check".`;

const SCHEMA = {
  type: 'object',
  properties: {
    summary: { type: 'string' },
    impact: { type: 'string', enum: ['yes', 'no', 'check'] },
    why: { type: 'string' },
    change: { type: 'string' },
    proof: { type: 'string' },
  },
  required: ['summary', 'impact', 'why', 'change', 'proof'],
  additionalProperties: false,
};

type Item = { id: number; title: string; url: string; kinds: string[]; snap_text: string | null; source: string };

async function analyse(client: Anthropic, it: Item) {
  const text = (it.snap_text || '').slice(0, 60000);
  const user = `Source : ${it.source}\nTitre : ${it.title}\nLien : ${it.url}\nThèmes détectés : ${(it.kinds || []).join(', ') || '—'}\n\n`
    + (text ? `Texte (copie datée) :\n${text}` : 'Le texte complet n\'est pas disponible : conclus "check" sauf si le titre suffit clairement.');
  const r = await client.beta.messages.create({
    model: 'claude-opus-5-5',
    max_tokens: 4000,
    betas: ['server-side-fallback-2026-07-01'],
    fallbacks: 'default',
    system: SYSTEM,
    output_config: { effort: 'medium', format: { type: 'json_schema', schema: SCHEMA } },
    messages: [{ role: 'user', content: user }],
  } as any);
  if (r.stop_reason === 'refusal') return { summary: `Résumé automatique impossible pour « ${it.title} ».`, impact: 'check', why: 'Le résumé automatique a été refusé ; lire le texte officiel.', change: 'À lire', proof: '' };
  const t = r.content.find((b: any) => b.type === 'text') as any;
  const x = JSON.parse(t?.text || '{}');
  if (!['yes', 'no', 'check'].includes(x.impact) || !x.summary) throw new Error('réponse illisible');
  return x;
}

Deno.serve(async () => {
  // Une clé collée avec un espace, un retour à la ligne ou un caractère invisible ferait échouer chaque appel : on ne garde que les caractères visibles.
  const key = (Deno.env.get('ANTHROPIC_API_KEY') || '').replace(/[^\x21-\x7e]/g, '');
  if (!key) return json({ ok: false, reason: 'ANTHROPIC_API_KEY manquante' }, 500);
  const client = new Anthropic({ apiKey: key });
  const res = await db('/rest/v1/watch_items?select=id,title,url,kinds,snap_text,source&status=in.(new,reading)&analysed_at=is.null&order=id.asc&limit=8');
  const items: Item[] = res.ok ? await res.json() : [];
  const done: number[] = []; const failed: { id: number; error: string }[] = [];
  for (const it of items) {
    try {
      const x = await analyse(client, it);
      const p = await db('/rest/v1/rpc/watch_propose', { method: 'POST', body: JSON.stringify({
        p_id: it.id, p_summary: String(x.summary).slice(0, 1500), p_impact: x.impact, p_why: String(x.why).slice(0, 800),
        p_proof: String(x.proof || '').slice(0, 290) || null, p_change: String(x.change || '').slice(0, 800) || null }) });
      const pr = p.ok ? await p.json() : null;
      if (!pr || pr.ok !== true) throw new Error(`watch_propose ${p.status} ${pr ? pr.reason : ''}`);
      done.push(it.id);
    } catch (e) {
      failed.push({ id: it.id, error: String((e as Error).message || e).slice(0, 200) });
    }
  }
  return json({ ok: true, analysed: done, failed });
});
