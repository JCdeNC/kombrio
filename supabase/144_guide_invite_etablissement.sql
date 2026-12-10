-- 144 · v225 : le guide peut inviter un établissement (plan de communication du 10/12/2026).
-- Le lien de l'app Guide est …/partner/?o=<code du guide>#/parceria ; origin_resolve (script 108) reconnaît déjà le code
-- d'un guide, donc rien ne change à l'inscription. Ici, seulement : « Mes invités » du guide montre aussi les
-- établissements arrivés par son lien (nom et date, rien d'autre ; comptes d'essai exclus).
-- Personne ne gagne rien, aucun rattachement, aucun montant touché. Relançable.

create or replace function public.my_recommendations() returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare me guides;
begin
  select * into me from guides where id = auth.uid() and status = 'validated';
  if not found then return null; end if;
  return jsonb_build_object('code', me.code, 'list', (
    select coalesce(jsonb_agg(x.j order by x.at desc), '[]'::jsonb) from (
      select jsonb_build_object('kind', 'guide', 'name', coalesce(g.badge_name, g.name), 'at', g.created_at) as j, g.created_at as at
      from guides g
      where g.id <> me.id and g.status <> 'refused' and not coalesce(g.is_test, false)
        and (g.referred_by = me.id or exists (select 1 from signup_origins o where o.kind = 'guide' and o.subject_id = g.id and o.source = 'guide' and o.source_id = me.id))
      union all
      select jsonb_build_object('kind', 'partner', 'name', p.name, 'at', p.created_at), p.created_at   /* 144 */
      from partners p
      where not coalesce(p.is_test, false)
        and exists (select 1 from signup_origins o where o.kind = 'partner' and o.subject_id = p.id and o.source = 'guide' and o.source_id = me.id)
    ) x));
end $$;
revoke execute on function public.my_recommendations() from public, anon;
grant execute on function public.my_recommendations() to authenticated;

insert into ledger (actor_kind, event, data) select 'system', 'script_144_installed', jsonb_build_object('script', '144')
  where not exists (select 1 from ledger where event = 'script_144_installed');

-- Résultat : deux « oui ».
select 'Liste du guide avec les établissements' as controle,
       case when pg_get_functiondef('public.my_recommendations()'::regprocedure) like '%/* 144 */%' then 'oui' else 'NON' end as resultat
union all
select 'Le code d''un guide est reconnu comme origine',
       case when (select count(*) from guides g, origin_resolve(g.code) r where g.code is not null and r.source = 'guide' and r.source_id = g.id)
                 = (select count(*) from guides where code is not null) then 'oui' else 'NON' end;
