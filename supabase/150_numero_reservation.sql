-- 150 · v235 : numéro de réservation de l'établissement (demande de JC, 13/12/2026).
-- Il peut être différent de celui du gérant (manager_phone). Facultatif : vide = pas de réservation par Kombrio.
-- Écrit par le gérant (Configurações › Reservas) ou par l'Admin (fiche de l'établissement).
-- Pour l'instant, ni les guides ni les clients ne le voient : public_partners ne change pas.
-- Servira à « Pedir uma mesa » (semaine du 14/12). Relançable sans effet de bord.

alter table partners add column if not exists booking_phone text;
do $$ begin
  alter table partners add constraint partners_booking_phone_format
    check (booking_phone is null or booking_phone ~ '^\+[0-9]{1,4} [0-9]{6,14}$');
exception when duplicate_object then null; end $$;

create or replace function public.partner_set_booking_phone(p_manager_token text, p_phone text) returns boolean
language plpgsql security definer set search_path = public as $$
declare p partners; v text := nullif(trim(coalesce(p_phone, '')), '');
begin
  if p_manager_token is null then return false; end if;
  if v is not null and v !~ '^\+[0-9]{1,4} [0-9]{6,14}$' then return false; end if;
  select * into p from partners where manager_token = p_manager_token;
  if not found then return false; end if;
  if p.booking_phone is not distinct from v then return true; end if;
  update partners set booking_phone = v where id = p.id;
  perform log_event('manager', 'booking_phone_set', null, null, null, jsonb_build_object('partner', p.id, 'from', p.booking_phone, 'to', v));
  return true;
end $$;
revoke execute on function public.partner_set_booking_phone(text, text) from public;
grant execute on function public.partner_set_booking_phone(text, text) to anon, authenticated;

insert into ledger (actor_kind, event, data) select 'system', 'script_150_installed', jsonb_build_object('script', '150')
  where not exists (select 1 from ledger where event = 'script_150_installed');

-- Résultat : trois « oui ».
select 'Champ numéro de réservation' as controle, case when exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'partners' and column_name = 'booking_phone') then 'oui' else 'NON' end as resultat
union all select 'Le gérant peut l''enregistrer', case when has_function_privilege('anon', 'public.partner_set_booking_phone(text,text)', 'execute') then 'oui' else 'NON' end
union all select 'Pas visible dans la liste publique', case when pg_get_functiondef('public.public_partners(text)'::regprocedure) not like '%booking_phone%' then 'oui' else 'NON' end;
