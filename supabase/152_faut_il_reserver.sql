-- 152 · v238 : « Les clients doivent-ils réserver ? » (demande de JC, 13/12/2026).
-- partners.booking_mode : required (obligatoire) | optional (possible, conseillé pour les groupes) | none (on vient directement) ;
-- vide = pas encore répondu (type « autre »). Réponse proposée selon le type, corrigée par l'établissement ou l'Admin.
-- « none » = pas de numéro de réservation demandé. Aucun calcul ne change ; guides et clients ne le voient pas encore.
-- À lancer après le 151. Relançable sans effet de bord.

alter table partners add column if not exists booking_mode text;
do $$ begin
  alter table partners add constraint partners_booking_mode_check check (booking_mode is null or booking_mode in ('required', 'optional', 'none'));
exception when duplicate_object then null; end $$;

create or replace function public.booking_mode_for(p_type text) returns text language sql immutable set search_path = public as $$
  select case when p_type in ('activity', 'boat', 'flight', 'wellness', 'show', 'transport') then 'required'
              when p_type in ('restaurant', 'bar') then 'optional'
              when p_type in ('shop', 'jewelry') then 'none' end
$$;

-- Établissements déjà inscrits : réponse proposée selon leur type (première fois seulement).
update partners set booking_mode = booking_mode_for(type)
  where booking_mode is null and booking_mode_for(type) is not null
    and not exists (select 1 from ledger where event = 'script_152_installed');

-- Inscription (remplace la version du 151) : la réponse et le numéro donnés par le gérant ; sinon la proposition selon le type.
create or replace function public.partner_booking_from_signup() returns trigger
language plpgsql security definer set search_path = public as $$
declare m jsonb; v text;
begin
  if tg_op = 'INSERT' and new.booking_mode is null then new.booking_mode := booking_mode_for(new.type); end if;
  if new.manager_user is null then return new; end if;
  if tg_op = 'UPDATE' and old.manager_user is not distinct from new.manager_user then return new; end if;
  if exists (select 1 from partners where manager_user = new.manager_user and id <> new.id) then return new; end if;
  select u.raw_user_meta_data into m from auth.users u where u.id = new.manager_user;
  if m->>'booking_mode' in ('required', 'optional', 'none') then new.booking_mode := m->>'booking_mode'; end if;
  v := nullif(trim(m->>'booking_phone'), '');
  if new.booking_phone is null and new.booking_mode is distinct from 'none' and v ~ '^\+[0-9]{1,4} [0-9]{6,14}$' then new.booking_phone := v; end if;
  return new;
exception when others then return new;
end $$;
revoke execute on function public.partner_booking_from_signup() from public, anon, authenticated;

-- Réglage du gérant : la réponse et le numéro ensemble.
create or replace function public.partner_set_booking(p_manager_token text, p_mode text, p_phone text) returns boolean
language plpgsql security definer set search_path = public as $$
declare p partners; v text := nullif(trim(coalesce(p_phone, '')), '');
begin
  if p_manager_token is null or p_mode is null or p_mode not in ('required', 'optional', 'none') then return false; end if;
  if p_mode = 'none' then v := null; end if;
  if p_mode <> 'none' and (v is null or v !~ '^\+[0-9]{1,4} [0-9]{6,14}$') then return false; end if;
  select * into p from partners where manager_token = p_manager_token;
  if not found then return false; end if;
  if p.booking_phone is not distinct from v and p.booking_mode is not distinct from p_mode then return true; end if;
  update partners set booking_mode = p_mode, booking_phone = v where id = p.id;
  perform log_event('manager', 'booking_set', null, null, null, jsonb_build_object('partner', p.id,
    'from', jsonb_build_object('mode', p.booking_mode, 'phone', p.booking_phone), 'to', jsonb_build_object('mode', p_mode, 'phone', v)));
  return true;
end $$;
revoke execute on function public.partner_set_booking(text, text, text) from public;
grant execute on function public.partner_set_booking(text, text, text) to anon, authenticated;

insert into ledger (actor_kind, event, data) select 'system', 'script_152_installed', jsonb_build_object('script', '152')
  where not exists (select 1 from ledger where event = 'script_152_installed');

-- Résultat : trois « oui ».
select 'Réponse enregistrée sur la fiche' as controle, case when exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'partners' and column_name = 'booking_mode') then 'oui' else 'NON' end as resultat
union all select 'Établissements déjà inscrits remplis', case when not exists (select 1 from partners where booking_mode is null and booking_mode_for(type) is not null) then 'oui' else 'NON' end
union all select 'Reprise à l''inscription et réglage du gérant', case when pg_get_functiondef('public.partner_booking_from_signup()'::regprocedure) like '%booking_mode_for%' and has_function_privilege('anon', 'public.partner_set_booking(text,text,text)', 'execute') then 'oui' else 'NON' end;
