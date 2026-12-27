-- 169 : le nom entier des Tour Companies et des agências, au lieu du premier mot (« Rio », « Carioca »).
-- Rejouable sans danger. Affichage seulement : aucun montant, aucun droit et aucune donnée ne changent.
--   1. Classement d'une campagne.
--   2. Liste des personnes parrainées.
--   3. « Olá … » des deux e-mails sur la clé Pix.
-- Pour un guide (une personne), rien ne change : nom du crachá, sinon prénom seulement.
-- Les numéros 160 à 168 sont réservés.

-- Nom court montré aux autres : crachá, sinon nom entier d'une société, sinon prénom d'une personne.
create or replace function public.actor_short_name(p_badge text, p_name text, p_kind text) returns text
language sql immutable set search_path = public as $$
  select coalesce(nullif(trim(p_badge), ''), case when p_kind in ('tc', 'agency') then trim(p_name) else split_part(trim(p_name), ' ', 1) end)
$$;
revoke execute on function public.actor_short_name(text, text, text) from public, anon, authenticated;

do $$
declare
  x record; f regprocedure; src text;
begin
  for x in select * from (values
    ('public.campaign_board(uuid)',
     'coalesce(g.badge_name, split_part(g.name, '' '', 1))',
     'actor_short_name(g.badge_name, g.name, g.actor_kind)'),
    ('public.referral_filleuls(uuid)',
     'split_part(trim(g.name), '' '', 1) || coalesce('' '' || nullif(left(split_part(trim(g.name), '' '', 2), 1), '''') || ''.'', '''') as label',
     'case when g.actor_kind in (''tc'', ''agency'') then trim(g.name) else split_part(trim(g.name), '' '', 1) || coalesce('' '' || nullif(left(split_part(trim(g.name), '' '', 2), 1), '''') || ''.'', '''') end as label'),
    ('public.payout_key_mail(uuid,boolean)',
     '''name'', split_part(coalesce(g.badge_name, g.name), '' '', 1)',
     '''name'', case when g.actor_kind in (''tc'', ''agency'') then coalesce(g.badge_name, g.name) else split_part(coalesce(g.badge_name, g.name), '' '', 1) end'),
    ('public.pix_key_monthly_reminder()',
     '''name'', split_part(coalesce(g.badge_name, g.name), '' '', 1)',
     '''name'', case when g.actor_kind in (''tc'', ''agency'') then coalesce(g.badge_name, g.name) else split_part(coalesce(g.badge_name, g.name), '' '', 1) end')
  ) as v(fn, old, new) loop
    f := to_regprocedure(x.fn);
    if f is null then raise exception '% introuvable, script arrêté (rien n''est changé)', x.fn; end if;
    src := pg_get_functiondef(f);
    if position(x.new in src) > 0 then continue; end if;   -- déjà fait
    if position(x.old in src) = 0 then raise exception '% : texte attendu introuvable, script arrêté (rien n''est changé)', x.fn; end if;
    execute replace(src, x.old, x.new);
  end loop;
end $$;

insert into ledger (actor_kind, event, data) select 'system', 'script_169_installed', jsonb_build_object('script', '169')
where not exists (select 1 from ledger where event = 'script_169_installed');

-- Résultat : trois « oui ».
select 'Classement : nom entier des sociétés' as controle,
       case when pg_get_functiondef('public.campaign_board(uuid)'::regprocedure) like '%actor_short_name%' then 'oui' else 'NON' end as resultat
union all select 'Parrainage : nom entier des sociétés',
       case when pg_get_functiondef('public.referral_filleuls(uuid)'::regprocedure) like '%g.actor_kind in%' then 'oui' else 'NON' end
union all select 'E-mails sur la clé Pix : nom entier des sociétés',
       case when pg_get_functiondef('public.payout_key_mail(uuid,boolean)'::regprocedure) like '%g.actor_kind in%'
             and pg_get_functiondef('public.pix_key_monthly_reminder()'::regprocedure) like '%g.actor_kind in%' then 'oui' else 'NON' end;
