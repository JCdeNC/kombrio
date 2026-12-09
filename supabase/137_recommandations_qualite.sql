-- Kombrio · script 137 (09/12/2026, v216) : RECOMMANDATIONS DE QUALITÉ, PAS UN ANNUAIRE.
-- Décisions de JC du 09/12/2026 (D1 à D11, document « 00 KOMBRIO/Audit/PROPOSITION - Recommandations des guides »).
-- Rejouable sans danger. Aucun montant, aucune commission, aucun virement n'est touché.
--   1. 8 catégories de recommandation, chacune avec sa limite (nombre maximum visible EN MÊME TEMPS par client),
--      réglable dans l'Admin. Limites de départ : Restaurants 5, Bars 3, Bijouteries 2, Souvenirs 3, Activités 5,
--      Bien-être 2, Spectacles 3, Autres services 3.
--   2. Nouveaux types d'établissement : bar, bijouterie, bien-être, spectacle, autre. Le gérant choisit son type à
--      l'inscription ; l'Admin le confirme ; ensuite le gérant ne peut plus que DEMANDER un changement (D2).
--   3. Recommandations PAR CLIENT (par séjour) : le guide ajoute, retire, remplace à tout moment pendant le séjour.
--      La limite par catégorie est vérifiée ICI, dans la base. Rien n'est effacé : on garde l'historique (date d'ajout,
--      date de retrait). À la création d'un séjour, la liste est pré-remplie avec « Mes lieux » du guide, dans son ordre,
--      jusqu'à la limite de chaque catégorie. Une limite qui baisse ne retire rien aux séjours en cours (D7).
--   4. Page du client et lien public du guide : seulement ces recommandations (lien public : mêmes limites, D5).
--      Jamais de tri selon la commission : seul l'ordre choisi par le guide compte.
--   5. Durée maximale d'un séjour réglable dans l'Admin, 14 jours par défaut (D4) — remplace la règle fixe de 7 jours.
-- Le QR du client reste valable chez TOUS les partenaires, recommandés ou non, avec la même commission (D10).

------------------------------------------------------------------------------------------------
-- 1. Catégories et limites
------------------------------------------------------------------------------------------------
create table if not exists rec_categories (
  key          text primary key,
  position     int  not null,
  max_visible  int  not null check (max_visible between 1 and 20),
  types        text[] not null default '{}',
  updated_at   timestamptz not null default now()
);
alter table rec_categories enable row level security;
drop policy if exists "tout le monde lit les catégories" on rec_categories;
create policy "tout le monde lit les catégories" on rec_categories for select using (true);
grant select on rec_categories to anon, authenticated;

insert into rec_categories (key, position, max_visible, types) values
  ('restaurants', 1, 5, '{restaurant}'),
  ('bars',        2, 3, '{bar}'),
  ('jewelry',     3, 2, '{jewelry}'),
  ('souvenirs',   4, 3, '{shop}'),
  ('activities',  5, 5, '{activity,boat,flight}'),
  ('wellness',    6, 2, '{wellness}'),
  ('shows',       7, 3, '{show}'),
  ('other',       8, 3, '{transport,other}')
on conflict (key) do nothing;

-- Les types d'établissement connus (un seul endroit).
create or replace function public.partner_types() returns text[]
language sql immutable as $$
  select array['restaurant', 'bar', 'shop', 'jewelry', 'activity', 'boat', 'flight', 'wellness', 'show', 'transport', 'other']
$$;
grant execute on function public.partner_types() to anon, authenticated;

-- Catégorie d'un type (un type inconnu va dans « Autres services »).
create or replace function public.rec_category_of(p_type text) returns text
language sql stable security definer set search_path = public as $$
  select coalesce((select key from rec_categories where p_type = any(types) limit 1), 'other')
$$;
grant execute on function public.rec_category_of(text) to anon, authenticated;

create or replace function public.rec_limit_of(p_category text) returns int
language sql stable security definer set search_path = public as $$
  select coalesce((select max_visible from rec_categories where key = p_category), 3)
$$;
revoke execute on function public.rec_limit_of(text) from public, anon, authenticated;

-- Admin : changer une limite (journalisé : avant / après).
create or replace function public.admin_set_rec_limit(p_key text, p_max int) returns jsonb
language plpgsql security definer set search_path = public as $$
declare old int;
begin
  if not is_admin() then raise exception 'réservé à l''administrateur'; end if;
  if p_max is null or p_max < 1 or p_max > 20 then return jsonb_build_object('ok', false, 'reason', 'value'); end if;
  select max_visible into old from rec_categories where key = p_key;
  if not found then return jsonb_build_object('ok', false, 'reason', 'key'); end if;
  if old = p_max then return jsonb_build_object('ok', true); end if;
  update rec_categories set max_visible = p_max, updated_at = now() where key = p_key;
  perform log_event('admin', 'rec_limit_set', null, null, null, jsonb_build_object('category', p_key, 'from', old, 'to', p_max));
  return jsonb_build_object('ok', true);
end $$;
grant execute on function public.admin_set_rec_limit(text, int) to authenticated;

------------------------------------------------------------------------------------------------
-- 2. Type d'établissement confirmé par l'Admin (D2)
------------------------------------------------------------------------------------------------
alter table partners add column if not exists type_confirmed_at timestamptz;
alter table partners add column if not exists type_requested text;

-- Un établissement créé par l'Admin a son type confirmé d'office.
create or replace function public.partners_type_confirm_on_insert() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.type_confirmed_at is null and is_admin() then new.type_confirmed_at := now(); end if;
  return new;
end $$;
drop trigger if exists partners_type_confirm on partners;
create trigger partners_type_confirm before insert on partners for each row execute function partners_type_confirm_on_insert();

-- Inscription libre : les nouveaux types sont acceptés (même méthode que le script 132).
do $$ declare src text; begin
  src := pg_get_functiondef('public.partner_self_signup(uuid,text,jsonb)'::regprocedure);
  if src like '%''jewelry''%' then return; end if;   -- déjà fait
  if src not like '%v_type not in (''restaurant'', ''shop'', ''activity'', ''boat'', ''flight'', ''transport'')%' then
    raise exception 'partner_self_signup : texte inattendu, script arrêté (rien n''est changé)';
  end if;
  execute replace(src, 'v_type not in (''restaurant'', ''shop'', ''activity'', ''boat'', ''flight'', ''transport'')', 'not (v_type = any(partner_types()))');
end $$;

-- Le gérant (questionnaire) : tant que l'Admin n'a pas confirmé, il change son type ; ensuite il DEMANDE (l'Admin valide).
create or replace function public.partner_set_type(p_manager_token text, p_type text) returns boolean
language plpgsql security definer set search_path = public as $$
declare p partners;
begin
  select * into p from partners where p_manager_token is not null and manager_token = p_manager_token and status = 'active';
  if not found then return false; end if;
  if not (p_type = any(partner_types())) then return false; end if;
  if p.type = p_type then
    if p.type_requested is not null then update partners set type_requested = null where id = p.id; end if;
    return true;
  end if;
  if p.type_confirmed_at is not null then
    update partners set type_requested = p_type where id = p.id;
    perform log_event('manager', 'partner_type_requested', null, null, null, jsonb_build_object('partner', p.id, 'from', p.type, 'to', p_type));
    return false;
  end if;
  update partners set type = p_type where id = p.id;
  perform log_event('manager', 'partner_type_set', null, null, null, jsonb_build_object('partner', p.id, 'from', p.type, 'to', p_type));
  return true;
end $$;
revoke execute on function public.partner_set_type(text, text) from public;
grant execute on function public.partner_set_type(text, text) to anon, authenticated;

-- Admin : fixer et confirmer le type (accepte aussi la demande du gérant).
create or replace function public.admin_partner_type(p_partner uuid, p_type text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare p partners;
begin
  if not is_admin() then raise exception 'réservé à l''administrateur'; end if;
  if not (p_type = any(partner_types())) then return jsonb_build_object('ok', false, 'reason', 'type'); end if;
  select * into p from partners where id = p_partner;
  if not found then return jsonb_build_object('ok', false, 'reason', 'partner'); end if;
  update partners set type = p_type, type_confirmed_at = now(), type_requested = null where id = p.id;
  perform log_event('admin', 'partner_type_confirmed', null, null, null, jsonb_build_object('partner', p.id, 'from', p.type, 'to', p_type));
  return jsonb_build_object('ok', true);
end $$;
grant execute on function public.admin_partner_type(uuid, text) to authenticated;

-- Admin : refuser la demande du gérant (le type reste).
create or replace function public.admin_partner_type_refuse(p_partner uuid) returns jsonb
language plpgsql security definer set search_path = public as $$
begin
  if not is_admin() then raise exception 'réservé à l''administrateur'; end if;
  update partners set type_requested = null where id = p_partner;
  perform log_event('admin', 'partner_type_refused', null, null, null, jsonb_build_object('partner', p_partner));
  return jsonb_build_object('ok', true);
end $$;
grant execute on function public.admin_partner_type_refuse(uuid) to authenticated;

------------------------------------------------------------------------------------------------
-- 3. Recommandations par séjour (par client)
------------------------------------------------------------------------------------------------
create table if not exists stay_recommendations (
  id          bigserial primary key,
  stay_id     uuid not null references stays on delete cascade,
  partner_id  uuid not null references partners on delete cascade,
  category    text not null,
  note        text not null default '' check (length(note) <= 140),
  position    int  not null default 0,
  added_at    timestamptz not null default now(),
  removed_at  timestamptz,
  added_by    text not null default 'guide' check (added_by in ('guide', 'auto'))
);
create unique index if not exists stay_recs_active on stay_recommendations (stay_id, partner_id) where removed_at is null;
create index if not exists stay_recs_partner on stay_recommendations (partner_id, added_at);
create index if not exists stay_recs_stay on stay_recommendations (stay_id, added_at);
alter table stay_recommendations enable row level security;
drop policy if exists "admin lit les recommandations" on stay_recommendations;
create policy "admin lit les recommandations" on stay_recommendations for select using (is_admin());
grant select on stay_recommendations to authenticated;

-- « Mes lieux » du guide, rangés par catégorie, au plus la limite de chaque catégorie (ordre du guide).
create or replace function public.guide_picks_capped(p_guide uuid) returns table (partner_id uuid, note text, category text, rn int)
language sql stable security definer set search_path = public as $$
  select x.partner_id, x.note, x.category, x.rn::int from (
    select f.partner_id, f.note, rec_category_of(p.type) as category,
           row_number() over (partition by rec_category_of(p.type) order by f.position, f.created_at) as rn
    from guide_favorites f join partners p on p.id = f.partner_id
    where f.guide_id = p_guide and p.status = 'active'
  ) x where x.rn <= rec_limit_of(x.category)
$$;
revoke execute on function public.guide_picks_capped(uuid) from public, anon, authenticated;

-- Pré-remplissage d'un séjour avec « Mes lieux » (seulement si le séjour n'a encore aucune recommandation, même retirée).
create or replace function public.stay_recs_prefill(p_stay uuid) returns int
language plpgsql security definer set search_path = public as $$
declare s stays; n int;
begin
  select * into s from stays where id = p_stay;
  if not found then return 0; end if;
  if exists (select 1 from stay_recommendations where stay_id = s.id) then return 0; end if;
  insert into stay_recommendations (stay_id, partner_id, category, note, position, added_by)
  select s.id, c.partner_id, c.category, c.note, c.rn, 'auto' from guide_picks_capped(s.guide_id) c;
  get diagnostics n = row_count;
  return n;
end $$;
revoke execute on function public.stay_recs_prefill(uuid) from public, anon, authenticated;

create or replace function public.stays_recs_after_insert() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  perform stay_recs_prefill(new.id);
  return new;
end $$;
drop trigger if exists stays_recs_prefill on stays;
create trigger stays_recs_prefill after insert on stays for each row execute function stays_recs_after_insert();

-- Séjours en cours ou à venir déjà créés : pré-remplis une fois.
select count(stay_recs_prefill(id)) from stays where end_day >= current_date - 1;

-- Guide : la liste d'un de ses séjours (actives) + le nombre de changements faits.
create or replace function public.stay_recs_guide(p_stay uuid) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare s stays;
begin
  select * into s from stays where id = p_stay and guide_id = auth.uid();
  if not found then return null; end if;
  return jsonb_build_object(
    'recs', (select coalesce(jsonb_agg(jsonb_build_object('partner_id', r.partner_id, 'category', r.category, 'note', r.note, 'added_at', r.added_at)
                     order by c.position, r.position, r.added_at), '[]'::jsonb)
             from stay_recommendations r left join rec_categories c on c.key = r.category
             where r.stay_id = s.id and r.removed_at is null),
    'changes', (select count(*) from stay_recommendations r where r.stay_id = s.id and r.added_by = 'guide')
             + (select count(*) from stay_recommendations r where r.stay_id = s.id and r.removed_at is not null));
end $$;
grant execute on function public.stay_recs_guide(uuid) to authenticated;

-- Guide : ajouter (ou changer le petit mot), retirer. La limite de la catégorie est vérifiée ici.
create or replace function public.stay_rec_set(p_stay uuid, p_partner uuid, p_on boolean, p_note text default null) returns jsonb
language plpgsql security definer set search_path = public as $$
declare s stays; g guides; p partners; cat text; lim int; n int; tz text;
begin
  select * into s from stays where id = p_stay and guide_id = auth.uid() for update;
  if not found then return jsonb_build_object('ok', false, 'reason', 'stay'); end if;
  select * into g from guides where id = s.guide_id;
  select coalesce((select timezone from cities where id = g.city_id), 'America/Sao_Paulo') into tz;
  if (now() at time zone tz)::date > s.end_day then return jsonb_build_object('ok', false, 'reason', 'ended'); end if;
  if not coalesce(p_on, false) then
    update stay_recommendations set removed_at = now() where stay_id = s.id and partner_id = p_partner and removed_at is null;
    return jsonb_build_object('ok', true);
  end if;
  if exists (select 1 from stay_recommendations where stay_id = s.id and partner_id = p_partner and removed_at is null) then
    if p_note is not null then
      update stay_recommendations set note = left(p_note, 140) where stay_id = s.id and partner_id = p_partner and removed_at is null;
    end if;
    return jsonb_build_object('ok', true);
  end if;
  select * into p from partners where id = p_partner and status = 'active' and city_id = g.city_id;
  if not found then return jsonb_build_object('ok', false, 'reason', 'partner'); end if;
  cat := rec_category_of(p.type);
  lim := rec_limit_of(cat);
  select count(*) into n from stay_recommendations where stay_id = s.id and category = cat and removed_at is null;
  if n >= lim then return jsonb_build_object('ok', false, 'reason', 'limit', 'max', lim, 'category', cat); end if;
  insert into stay_recommendations (stay_id, partner_id, category, note, position, added_by)
  values (s.id, p.id, cat,
          left(coalesce(p_note, (select f.note from guide_favorites f where f.guide_id = s.guide_id and f.partner_id = p.id), ''), 140),
          coalesce((select max(position) + 1 from stay_recommendations where stay_id = s.id), 1), 'guide');
  return jsonb_build_object('ok', true);
end $$;
grant execute on function public.stay_rec_set(uuid, uuid, boolean, text) to authenticated;

-- Page du client (QR) : les recommandations actives de son séjour, par catégorie puis dans l'ordre du guide.
-- Séjour qui n'a jamais eu de recommandation (créé avant ce script et déjà fini) : « Mes lieux » limités.
create or replace function public.stay_guide_picks(p_token text) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare s stays;
begin
  select * into s from stays where p_token is not null and token = p_token;
  if not found then return '[]'::jsonb; end if;
  if not exists (select 1 from stay_recommendations r where r.stay_id = s.id) then return guide_picks_of(s.guide_id); end if;
  return (select coalesce(jsonb_agg(jsonb_build_object('partner_id', r.partner_id, 'note', r.note, 'category', r.category)
                   order by c.position, r.position, r.added_at), '[]'::jsonb)
          from stay_recommendations r join partners p on p.id = r.partner_id and p.status = 'active'
          left join rec_categories c on c.key = r.category
          where r.stay_id = s.id and r.removed_at is null);
end $$;
grant execute on function public.stay_guide_picks(text) to anon, authenticated;

-- Lien public du guide (avant le voyage) et repli ci-dessus : « Mes lieux » avec les mêmes limites (D5).
create or replace function public.guide_picks_of(p_guide uuid) returns jsonb
language sql stable security definer set search_path = public as $$
  select coalesce(jsonb_agg(jsonb_build_object('partner_id', c.partner_id, 'note', c.note, 'category', c.category) order by k.position, c.rn), '[]'::jsonb)
  from guide_picks_capped(p_guide) c left join rec_categories k on k.key = c.category
$$;
revoke execute on function public.guide_picks_of(uuid) from public, anon, authenticated;

------------------------------------------------------------------------------------------------
-- 4. Durée maximale d'un séjour réglable (D4), 14 jours par défaut
------------------------------------------------------------------------------------------------
alter table admin_settings add column if not exists stay_max_days int not null default 14;
do $$ begin
  alter table admin_settings add constraint admin_settings_stay_max_days check (stay_max_days between 1 and 60);
exception when duplicate_object then null; end $$;
alter table stays drop constraint if exists stays_max_7_days;

create or replace function public.stay_max_days() returns int
language sql stable security definer set search_path = public as $$
  select coalesce((select stay_max_days from admin_settings where id = 1), 14)
$$;
grant execute on function public.stay_max_days() to anon, authenticated;

create or replace function public.stays_check_length() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.end_day - new.start_day > stay_max_days() then
    raise exception 'stay_too_long: % jours au plus', stay_max_days();
  end if;
  return new;
end $$;
drop trigger if exists stays_length on stays;
create trigger stays_length before insert or update of start_day, end_day on stays for each row execute function stays_check_length();

create or replace function public.admin_set_stay_max_days(p_days int) returns jsonb
language plpgsql security definer set search_path = public as $$
declare old int;
begin
  if not is_admin() then raise exception 'réservé à l''administrateur'; end if;
  if p_days is null or p_days < 1 or p_days > 60 then return jsonb_build_object('ok', false, 'reason', 'value'); end if;
  insert into admin_settings (id) values (1) on conflict (id) do nothing;
  select stay_max_days into old from admin_settings where id = 1;
  update admin_settings set stay_max_days = p_days where id = 1;
  perform log_event('admin', 'stay_max_days_set', null, null, null, jsonb_build_object('from', old, 'to', p_days));
  return jsonb_build_object('ok', true);
end $$;
grant execute on function public.admin_set_stay_max_days(int) to authenticated;

-- Admin : la liste à classer (types non confirmés + demandes).
create or replace function public.admin_rec_overview() returns jsonb
language sql stable security definer set search_path = public as $$
  select case when not is_admin() then null else jsonb_build_object(
    'categories', (select coalesce(jsonb_agg(jsonb_build_object('key', key, 'max', max_visible, 'types', types, 'updated_at', updated_at) order by position), '[]'::jsonb) from rec_categories),
    'stay_max_days', (select stay_max_days from admin_settings where id = 1),
    'partners', (select coalesce(jsonb_agg(jsonb_build_object('id', p.id, 'name', p.name, 'area', p.area, 'type', p.type,
                   'category', rec_category_of(p.type), 'confirmed', p.type_confirmed_at is not null, 'requested', p.type_requested) order by p.name), '[]'::jsonb)
                 from partners p where p.status = 'active' and (p.type_confirmed_at is null or p.type_requested is not null))
  ) end
$$;
grant execute on function public.admin_rec_overview() to authenticated;

-- Contrôle : doit afficher 8 | 14 | true.
select (select count(*) from rec_categories) as categories, stay_max_days() as sejour_max,
       pg_get_functiondef('public.partner_self_signup(uuid,text,jsonb)'::regprocedure) like '%partner_types()%' as types_inscription;
