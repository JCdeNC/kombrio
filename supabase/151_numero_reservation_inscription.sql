-- 151 · v237 : le numéro de réservation est demandé dès l'inscription (demande de JC, 13/12/2026).
-- L'app l'envoie avec le compte (booking_phone). Un déclencheur le recopie sur l'établissement quand le gérant lui est relié :
-- inscription publique (#/parceria) et lien d'activation de l'Admin (#/ativar). La fonction d'inscription n'est pas modifiée.
-- Seulement pour le premier établissement du compte : une nouvelle loja du groupe ne reprend pas ce numéro.
-- Un numéro déjà réglé n'est jamais remplacé, et une erreur ici ne bloque jamais une inscription. Relançable.
-- À lancer après le 150.

create or replace function public.partner_booking_from_signup() returns trigger
language plpgsql security definer set search_path = public as $$
declare v text;
begin
  if new.manager_user is null or new.booking_phone is not null then return new; end if;
  if tg_op = 'UPDATE' and old.manager_user is not distinct from new.manager_user then return new; end if;
  if exists (select 1 from partners where manager_user = new.manager_user and id <> new.id) then return new; end if;
  select nullif(trim(u.raw_user_meta_data->>'booking_phone'), '') into v from auth.users u where u.id = new.manager_user;
  if v ~ '^\+[0-9]{1,4} [0-9]{6,14}$' then new.booking_phone := v; end if;
  return new;
exception when others then return new;
end $$;
revoke execute on function public.partner_booking_from_signup() from public, anon, authenticated;
drop trigger if exists partners_booking_from_signup on partners;
create trigger partners_booking_from_signup before insert or update of manager_user on partners
  for each row execute function public.partner_booking_from_signup();

insert into ledger (actor_kind, event, data) select 'system', 'script_151_installed', jsonb_build_object('script', '151')
  where not exists (select 1 from ledger where event = 'script_151_installed');

-- Résultat : deux « oui ».
select 'Champ du script 150 présent' as controle, case when exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'partners' and column_name = 'booking_phone') then 'oui' else 'NON' end as resultat
union all select 'Numéro repris à l''inscription', case when exists (select 1 from pg_trigger where tgname = 'partners_booking_from_signup' and not tgisinternal and tgenabled <> 'D') then 'oui' else 'NON' end;
