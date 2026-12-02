-- Kombrio · script 101 (02/12/2026, v168, décisions de JC) : FONCTIONS SELON L'OFFRE (étape 4).
-- Rejouable sans danger. À lancer après le 100. Sans effet tant que les offres sont fermées (plans_open).
--   - Période gratuite (en attente ou en cours) : tout est ouvert. Ensuite : les fonctions de l'offre ; sans offre choisie : celles d'Essencial.
--   - Rien n'est effacé : un réglage fermé est en pause et repart si l'offre revient.
--   - Ce qui est promis aux guides : une campagne lancée va jusqu'à sa fin ; paliers, bonus et client fidèle tiennent jusqu'à la fin du mois
--     où la période gratuite se termine (une baisse d'offre ne s'applique déjà qu'en fin de mois).
--   - Les fonctions pas encore construites ne sont plus montrées aux partenaires (rapports et statistiques avancés, gestion avancée de l'équipe,
--     comparaison des lojas, rapports personnalisés).

create or replace function public.plan_ready(p_key text) returns boolean
language sql immutable as $$ select p_key not in ('reports', 'stats', 'team_plus', 'compare', 'custom_reports') $$;

create or replace function public.feature_open(p_partner uuid, p_key text) returns boolean
language sql stable security definer set search_path = public as $$
  select case
    when not s.plans_open then true
    when exists (select 1 from plan_features() f where f.key = p_key and f.base) then true
    when coalesce(tr.j->>'state', '') in ('waiting', 'active') then true
    when p_key in ('tiers', 'bonus', 'loyal') and p.trial_until is not null
         and (now() at time zone c.timezone)::date < (date_trunc('month', p.trial_until) + interval '1 month')::date then true
    else exists (select 1 from plans x where x.code = coalesce(partner_plan(p.id)->>'plan', 'essencial') and p_key = any(x.features)) end
  from partners p join cities c on c.id = p.city_id join admin_settings s on s.id = 1, lateral (select partner_trial(p.id) as j) tr
  where p.id = p_partner
$$;
revoke execute on function public.feature_open(uuid, text) from public, anon, authenticated;

create or replace function public.partner_features(p_partner uuid) returns jsonb
language sql stable security definer set search_path = public as $$
  select coalesce(jsonb_agg(f.key order by f.pos), '[]'::jsonb) from plan_features() f where feature_open(p_partner, f.key)
$$;
revoke execute on function public.partner_features(uuid) from public, anon, authenticated;

-- Le relevé ouvert par le comptable (lien) : fonctions ouvertes de l'établissement.
create or replace function public.report_features(p_report_token text) returns jsonb
language sql stable security definer set search_path = public as $$
  select coalesce((select partner_features(p.id) from partners p where p_report_token is not null and p.report_token = p_report_token), '[]'::jsonb)
$$;
grant execute on function public.report_features(text) to anon, authenticated;

create or replace function public.patch_once(p_fn regprocedure, p_mark text, p_from text, p_to text) returns void
language plpgsql as $$
declare src text := pg_get_functiondef(p_fn);
begin
  if position(p_mark in src) > 0 then return; end if;
  if position(p_from in src) = 0 then raise exception '% : texte attendu introuvable, script arrêté', p_fn; end if;
  execute replace(src, p_from, p_to);
end $$;

select patch_once('public.partner_mode2_terms(uuid)', 'partner_features', '''current'', partner_plan(p.id))', '''current'', partner_plan(p.id), ''features'', partner_features(p.id))');
-- Passages : palier, bonus et repas, client fidèle.
select patch_once('public.visit_incentives()', 'feature_open', 'if coalesce(p.tier_clients, 0) > 0 then', 'if coalesce(p.tier_clients, 0) > 0 and feature_open(p.id, ''tiers'') then');
select patch_once('public.visit_commission_snapshot()', 'feature_open', 'select * into p from partners where id = new.partner_id;', 'select * into p from partners where id = new.partner_id;
  if (p.bonus_every > 0 or p.meal_every > 0) and not feature_open(p.id, ''bonus'') then p.bonus_every := 0; p.meal_every := 0; end if;   -- v168');
select patch_once('public.stay_loyal_ok(uuid,uuid,date)', 'feature_open', 'and coalesce(p.loyal_days, 0) > 0', 'and coalesce(p.loyal_days, 0) > 0 and feature_open(p.id, ''loyal'')');
select patch_once('public.guide_incentives(text)', 'feature_open', 'case when coalesce(p.tier_clients, 0) > 0 then', 'case when coalesce(p.tier_clients, 0) > 0 and feature_open(p.id, ''tiers'') then');
-- Réglages : fermés = refusés (bonus, client fidèle, campagne, import, lojas d'une personne) ou gardés tels quels (palier).
select patch_once('public.set_commission_rules(text,text,bigint,bigint,integer,numeric,bigint)', 'feature_open', 'if tc is null then tr := null; tp := null; end if;',
  'if not feature_open(p.id, ''tiers'') then tc := p.tier_clients; tr := p.tier_rate; tp := p.tier_pp_cents; end if;   -- v168 : palier en pause, gardé
  if tc is null then tr := null; tp := null; end if;');
select patch_once('public.set_partner_extras(text,integer,bigint,integer)', 'feature_open', 'if not found then return false; end if;', 'if not found then return false; end if;
  if not feature_open(p.id, ''bonus'') then return false; end if;');
select patch_once('public.set_loyalty(text,integer,numeric,bigint)', 'feature_open', 'if not found then return jsonb_build_object(''ok'', false, ''reason'', ''partner''); end if;', 'if not found then return jsonb_build_object(''ok'', false, ''reason'', ''partner''); end if;
  if not feature_open(p.id, ''loyal'') then return jsonb_build_object(''ok'', false, ''reason'', ''plan''); end if;');
select patch_once('public.campaign_create(text,text,date,date,integer,bigint)', 'feature_open', 'if not found then return jsonb_build_object(''ok'', false, ''reason'', ''partner''); end if;', 'if not found then return jsonb_build_object(''ok'', false, ''reason'', ''partner''); end if;
  if not feature_open(p.id, ''campaigns'') then return jsonb_build_object(''ok'', false, ''reason'', ''plan''); end if;');
select patch_once('public.import_sales(text,date,text,jsonb)', 'feature_open', 'if p.id is null then return jsonb_build_object(''ok'', false, ''reason'', ''partner''); end if;', 'if p.id is null then return jsonb_build_object(''ok'', false, ''reason'', ''partner''); end if;
  if not feature_open(p.id, ''import'') then return jsonb_build_object(''ok'', false, ''reason'', ''plan''); end if;');
select patch_once('public.company_staff_set(text,uuid,uuid[])', 'feature_open', 'update partner_staff set revoked_at = now() where granted_from = s.id and revoked_at is null and partner_id <> all(ok_ids);',
  'if not feature_open((o.me).id, ''multisite'') and exists (select 1 from unnest(ok_ids) q where not exists (select 1 from partner_staff z where z.granted_from = s.id and z.partner_id = q and z.revoked_at is null)) then
    return jsonb_build_object(''ok'', false, ''reason'', ''plan''); end if;   -- v168 : retirer reste possible
  update partner_staff set revoked_at = now() where granted_from = s.id and revoked_at is null and partner_id <> all(ok_ids);');
-- « Meu plano » : seulement ce qui existe.
select patch_once('public.partner_plans(text)', 'plan_ready', '''features'', x.features)', '''features'', (select coalesce(array_agg(k order by o), ''{}'') from unnest(x.features) with ordinality u(k, o) where plan_ready(k)))');
drop function public.patch_once(regprocedure, text, text, text);

insert into ledger (actor_kind, event, data) select 'system', 'v168_installed', jsonb_build_object('script', '101')
where not exists (select 1 from ledger where event = 'v168_installed');

-- Résultat : trois « oui », puis « fermé ».
select 'Fonctions selon l''offre' as controle, case when to_regprocedure('public.feature_open(uuid,text)') is not null and pg_get_functiondef('public.partner_mode2_terms(uuid)'::regprocedure) like '%partner_features%' then 'oui' else 'NON' end as resultat
union all select 'Passages (palier, bonus, client fidèle)', case when pg_get_functiondef('public.visit_incentives()'::regprocedure) like '%feature_open%' and pg_get_functiondef('public.visit_commission_snapshot()'::regprocedure) like '%feature_open%'
  and pg_get_functiondef('public.stay_loyal_ok(uuid,uuid,date)'::regprocedure) like '%feature_open%' then 'oui' else 'NON' end
union all select 'Réglages (campagnes, import, lojas…)', case when (select bool_and(pg_get_functiondef(f::regprocedure) like '%feature_open%') from unnest(array['public.set_partner_extras(text,integer,bigint,integer)', 'public.set_loyalty(text,integer,numeric,bigint)',
  'public.campaign_create(text,text,date,date,integer,bigint)', 'public.import_sales(text,date,text,jsonb)', 'public.company_staff_set(text,uuid,uuid[])', 'public.set_commission_rules(text,text,bigint,bigint,integer,numeric,bigint)']) f) then 'oui' else 'NON' end
union all select 'Choix par les partenaires', case when (select plans_open from admin_settings where id = 1) then 'ouvert' else 'fermé' end;
