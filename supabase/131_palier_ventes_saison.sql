-- 131 · v209 : palier « par vente sur la saison » (demande de JC, 08/12/2026, pour les activités comme ROC Sail :
--   « 10 %, puis 15 % dès la 3e vente de la saison »).
-- Le palier existant compte les CLIENTS du même guide dans le MOIS. On peut maintenant choisir :
--   - ce qu'on compte : les clients (personnes, comme avant) ou les ventes (passages, quel que soit le nombre de personnes) ;
--   - depuis quand : le début du mois (comme avant) ou une date de début de saison choisie par l'établissement.
-- Exemple ROC Sail : ventes, saison depuis le 01/12/2026, « après 2 ventes » → 15 % dès la 3e vente.
-- Rien ne change pour les établissements qui ont déjà un palier (clients, mois). Aucun passage déjà enregistré ne change.
-- Relançable sans effet de bord.

-- 1. Réglages -------------------------------------------------------------------------------------------------------------
alter table partners add column if not exists tier_unit text not null default 'clients';
alter table partners add column if not exists tier_from date;
do $$ begin
  alter table partners add constraint partners_tier_unit check (tier_unit in ('clients', 'sales'));
exception when duplicate_object then null; end $$;

-- 2. Au scan : compter selon le réglage -----------------------------------------------------------------------------------
do $$ declare src text; begin
  src := pg_get_functiondef('public.visit_incentives()'::regprocedure);
  if src like '%p.tier_unit%' then return; end if;   -- déjà fait
  if src not like '%select coalesce(sum(greatest(coalesce(v.people_served, v.people, 1), 1)), 0) into prior from visits v%'
     or src not like '%>= date_trunc(''month'', d)::date%' then
    raise exception 'visit_incentives : texte inattendu, script arrêté (rien n''est changé)';
  end if;
  src := replace(src, 'select coalesce(sum(greatest(coalesce(v.people_served, v.people, 1), 1)), 0) into prior from visits v',
    'select case when p.tier_unit = ''sales'' then count(*) filter (where v.status <> ''zero'') else coalesce(sum(greatest(coalesce(v.people_served, v.people, 1), 1)), 0) end into prior from visits v');
  src := replace(src, '>= date_trunc(''month'', d)::date', '>= coalesce(p.tier_from, date_trunc(''month'', d)::date)');
  execute src;
end $$;

-- 3. Le gérant choisit ce qu'on compte et depuis quand -------------------------------------------------------------------
create or replace function public.set_tier_scope(p_manager_token text, p_unit text, p_from date) returns boolean
language plpgsql security definer set search_path = public as $$
declare p partners; u text := case when p_unit = 'sales' then 'sales' else 'clients' end;
begin
  select * into p from partners where manager_token = p_manager_token and status = 'active';
  if not found then return false; end if;
  if p_from is not null and (p_from < date '2024-01-01' or p_from > current_date + 366) then return false; end if;
  update partners set tier_unit = u, tier_from = p_from where id = p.id;
  perform log_event('manager', 'commission_tier_scope_set', null, null, null, jsonb_build_object(
    'partner', p.id, 'unit', u, 'from', p_from, 'before', jsonb_build_object('unit', p.tier_unit, 'from', p.tier_from)));
  return true;
end $$;
revoke execute on function public.set_tier_scope(text, text, date) from public;
grant execute on function public.set_tier_scope(text, text, date) to anon, authenticated;

-- 4. Carte « Comissões maiores » du guide : la façon de compter ----------------------------------------------------------
do $$ declare src text; begin
  src := pg_get_functiondef('public.guide_incentives(text)'::regprocedure);
  if src like '%p.tier_unit%' then return; end if;
  if src not like '%''pp_cents'', p.tier_pp_cents)%' then
    raise exception 'guide_incentives : texte inattendu, script arrêté (rien n''est changé)';
  end if;
  execute replace(src, '''pp_cents'', p.tier_pp_cents)', '''pp_cents'', p.tier_pp_cents, ''unit'', p.tier_unit, ''from'', p.tier_from)');
end $$;

-- Contrôle : doit afficher true, true, true.
select pg_get_functiondef('public.visit_incentives()'::regprocedure) like '%p.tier_unit%' as palier_au_scan,
       to_regprocedure('public.set_tier_scope(text,text,date)') is not null as reglage_gerant,
       pg_get_functiondef('public.guide_incentives(text)'::regprocedure) like '%p.tier_unit%' as carte_guide;
