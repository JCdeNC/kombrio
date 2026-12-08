-- 135 · v214 : questionnaire de la commission (maquette validée par JC le 08/12/2026).
-- Le gérant choisit son activité (porte d'entrée du questionnaire) : restaurant, boutique, sortie, bateau, vol, van.
-- Le type n'est qu'une étiquette et un filtre ; les règles passent par les fonctions de réglage existantes.
-- Relançable sans effet de bord.
create or replace function public.partner_set_type(p_manager_token text, p_type text) returns boolean
language plpgsql security definer set search_path = public as $$
declare p partners;
begin
  select * into p from partners where p_manager_token is not null and manager_token = p_manager_token and status = 'active';
  if not found then return false; end if;
  if p_type not in ('restaurant', 'shop', 'activity', 'boat', 'flight', 'transport') then return false; end if;
  if p.type = p_type then return true; end if;
  update partners set type = p_type where id = p.id;
  perform log_event('manager', 'partner_type_set', null, null, null, jsonb_build_object('partner', p.id, 'from', p.type, 'to', p_type));
  return true;
end $$;
revoke execute on function public.partner_set_type(text, text) from public;
grant execute on function public.partner_set_type(text, text) to anon, authenticated;

-- Contrôle : doit afficher true.
select to_regprocedure('public.partner_set_type(text,text)') is not null as type_par_le_gerant;
