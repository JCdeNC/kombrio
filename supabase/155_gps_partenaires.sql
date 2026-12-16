-- 155 · v246 : POINT GPS DES ÉTABLISSEMENTS (lot 2 de la fiche partenaire, 16/12/2026).
--   • Chaque établissement peut avoir un point GPS (latitude, longitude).
--   • Kombrio le trouve tout seul à partir de l'adresse (OpenStreetMap, gratuit) ; dans l'Admin on le voit sur une carte
--     et on peut le déplacer à la main (geo_manual = vrai : il n'est plus recalculé tant que l'adresse ne change pas).
--   • Le client et le guide reçoivent seulement le point des établissements actifs (public_partner_geo), pour des
--     itinéraires précis (Waze, Plans) et, plus tard, la petite carte du séjour.
--   • public_partners ne change pas.
-- À lancer après le 154. Relançable sans effet de bord.

alter table partners add column if not exists lat double precision;
alter table partners add column if not exists lng double precision;
alter table partners add column if not exists geo_manual boolean not null default false;
alter table partners add column if not exists geo_at timestamptz;

do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'partners_geo_ok') then
    alter table partners add constraint partners_geo_ok check (
      (lat is null and lng is null) or (lat between -90 and 90 and lng between -180 and 180));
  end if;
end $$;

-- Points GPS des établissements actifs d'une ville (pour le client et le guide).
create or replace function public.public_partner_geo(p_city text)
returns table (id uuid, lat double precision, lng double precision)
language sql stable security definer set search_path = public as $$
  select p.id, p.lat, p.lng from partners p
  where p.city_id = p_city and p.status = 'active' and p.lat is not null and p.lng is not null
$$;
revoke execute on function public.public_partner_geo(text) from public;
grant execute on function public.public_partner_geo(text) to anon, authenticated;

-- Contrôles (tout doit dire « oui »).
select 'Colonnes GPS' as controle, case when (select count(*) from information_schema.columns where table_schema = 'public' and table_name = 'partners' and column_name in ('lat', 'lng', 'geo_manual', 'geo_at')) = 4 then 'oui' else 'NON' end as resultat
union all select 'Contrôle des valeurs', case when exists (select 1 from pg_constraint where conname = 'partners_geo_ok') then 'oui' else 'NON' end
union all select 'Lecture publique des points', case when has_function_privilege('anon', 'public.public_partner_geo(text)', 'execute') then 'oui' else 'NON' end
union all select 'Liste publique inchangée', case when pg_get_functiondef('public.public_partners(text)'::regprocedure) not like '%lng%' then 'oui' else 'NON' end;
