-- Kombrio · script 097 (02/12/2026, v164, décision de JC) : ÉQUIPE SANS LIMITE, « MES LIEUX » ET ACCÈS AUX LOJAS.
-- Rejouable sans danger. À lancer après le 096.
--   1. Plus de limite de 30 personnes (garde-fou technique : 1 000).
--   2. Un téléphone peut garder plusieurs établissements (staff_places). Chaque gérant ne voit que le sien.
--   3. Accès en pause après 30 jours sans activité ; le gérant réactive en un clic. « Retirer » reste immédiat.
--   4. Alerte interne à Kombrio : même téléphone, ventes dans deux établissements sans lien à moins de 30 minutes.
--   5. Groupe : le responsável choisit, personne par personne, les lojas (propres) où elle a accès.

alter table admin_settings add column if not exists staff_idle_days int not null default 30;
alter table partner_staff add column if not exists granted_from uuid references partner_staff on delete cascade;
alter table partner_staff add column if not exists person_key uuid;
create unique index if not exists partner_staff_grant_once on partner_staff (granted_from, partner_id) where granted_from is not null;
create index if not exists partner_staff_person on partner_staff (person_key) where person_key is not null;

-- En pause ? ---------------------------------------------------------------------------------------------------------------
create or replace function public.staff_paused(s partner_staff) returns boolean
language sql stable security definer set search_path = public as $$
  select s.token is not null and coalesce(s.last_seen, s.enrolled_at, s.created_at) < now() - make_interval(days => coalesce((select staff_idle_days from admin_settings where id = 1), 30))
$$;
revoke execute on function public.staff_paused(partner_staff) from public, anon, authenticated;

do $$ declare src text; a text := 's.token = p_token and s.revoked_at is null'; begin
  src := pg_get_functiondef('public.partner_access(text)'::regprocedure);
  if src not like '%staff_paused%' then
    if src not like '%' || a || '%' then raise exception 'partner_access : texte attendu introuvable, script arrêté'; end if;
    execute replace(src, a, a || ' and not staff_paused(s)');
  end if;
  src := pg_get_functiondef('public.staff_invite(text,text,text)'::regprocedure);
  if src like '%>= 30 then%' then execute replace(src, '>= 30 then', '>= 1000 then'); end if;
  -- Nouveau téléphone : les accès aux autres lojas suivent (nouvelles clés, l'ancien téléphone est coupé partout).
  src := pg_get_functiondef('public.staff_enroll(text)'::regprocedure);
  if src not like '%granted_from%' then
    a := 'perform log_event(''staff'', ''staff_enrolled''';
    if src not like '%' || a || '%' then raise exception 'staff_enroll : texte attendu introuvable, script arrêté'; end if;
    execute replace(src, a, 'update partner_staff set token = ''S-'' || md5(random()::text || clock_timestamp()::text || id::text) || md5(random()::text || id::text),
         enrolled_at = now(), last_seen = now() where granted_from = s.id and revoked_at is null;   -- v164
  ' || a);
  end if;
  src := pg_get_functiondef('public.staff_reinvite(text,uuid)'::regprocedure);
  if src not like '%granted_from%' then
    a := 'and st.revoked_at is null;';
    if src not like '%' || a || '%' then raise exception 'staff_reinvite : texte attendu introuvable, script arrêté'; end if;
    execute replace(src, a, 'and st.revoked_at is null and st.granted_from is null;');
  end if;
  src := pg_get_functiondef('public.staff_revoke(text,uuid)'::regprocedure);
  if src not like '%granted_from%' then
    a := 'perform log_event(''manager'', ''staff_revoked''';
    if src not like '%' || a || '%' then raise exception 'staff_revoke : texte attendu introuvable, script arrêté'; end if;
    execute replace(src, a, 'update partner_staff set revoked_at = now() where granted_from = s.id and revoked_at is null;   -- v164
  ' || a);
  end if;
end $$;

-- Réactiver une personne en pause --------------------------------------------------------------------------------------------
create or replace function public.staff_reactivate(p_manager_token text, p_staff uuid) returns jsonb
language plpgsql security definer set search_path = public as $$
declare s partner_staff;
begin
  update partner_staff st set last_seen = now() from partners p
  where p.id = st.partner_id and st.id = p_staff and p_manager_token is not null and p.manager_token = p_manager_token and st.revoked_at is null and st.token is not null
  returning st.* into s;
  if s.id is null then return jsonb_build_object('ok', false, 'reason', 'staff'); end if;
  perform log_event('manager', 'staff_reactivated', null, null, null, jsonb_build_object('partner', s.partner_id, 'staff', s.id));
  return jsonb_build_object('ok', true);
end $$;
grant execute on function public.staff_reactivate(text, uuid) to anon, authenticated;

-- Liste de l'équipe : en pause, et accès donné par le responsável du groupe ----------------------------------------------------
do $$ declare src text; a text := '''active'', s.token is not null and s.revoked_at is null,'; begin
  src := pg_get_functiondef('public.staff_list(text)'::regprocedure);
  if src not like '%staff_paused%' then
    if src not like '%' || a || '%' then raise exception 'staff_list : texte attendu introuvable, script arrêté'; end if;
    execute replace(src, a, a || ' ''paused'', staff_paused(s), ''granted'', s.granted_from is not null,
    ''home'', (select hp.name from partner_staff h join partners hp on hp.id = h.partner_id where h.id = s.granted_from),');
  end if;
end $$;

-- « Mes lieux » : les établissements de ce téléphone. p_tokens = clés gardées par le téléphone ; p_current = celle utilisée.
create or replace function public.staff_places(p_tokens text[], p_current text default null) returns jsonb
language plpgsql security definer set search_path = public as $$
declare ids uuid[]; roots uuid[]; k uuid; n int;
begin
  if coalesce(array_length(p_tokens, 1), 0) = 0 or array_length(p_tokens, 1) > 40 then return '[]'::jsonb; end if;
  update partner_staff s set last_seen = now()
  where s.token = p_current and p_current like 'S-%' and s.revoked_at is null and not staff_paused(s) and s.last_seen < now() - interval '1 hour';
  select array_agg(s.id) into ids from partner_staff s
  where s.token = any(p_tokens) and s.token like 'S-%' and s.revoked_at is null;
  if ids is null then return '[]'::jsonb; end if;
  -- Les autres lojas choisies par le responsável (seulement depuis une clé en service).
  select array_agg(distinct coalesce(s.granted_from, s.id)) into roots from partner_staff s where s.id = any(ids) and not staff_paused(s);
  -- Même téléphone : une seule personne (sert seulement au contrôle interne).
  select count(distinct coalesce(granted_from, id)) into n from partner_staff where id = any(ids);
  if n > 1 then
    select person_key into k from partner_staff where id = any(ids) and person_key is not null limit 1;
    k := coalesce(k, gen_random_uuid());
    update partner_staff set person_key = k where id = any(ids) and person_key is distinct from k;
  end if;
  return coalesce((select jsonb_agg(jsonb_build_object('token', s.token, 'partner', p.name, 'area', p.area, 'post', s.post,
      'paused', staff_paused(s) or p.status <> 'active') order by p.name)
    from partner_staff s join partners p on p.id = s.partner_id
    where s.revoked_at is null and s.token is not null
      and (s.id = any(ids) or s.id = any(roots) or s.granted_from = any(roots))), '[]'::jsonb);
end $$;
grant execute on function public.staff_places(text[], text) to anon, authenticated;

-- Groupe : le responsável choisit les lojas de chaque personne -----------------------------------------------------------------
create or replace function public.company_staff(p_manager_token text) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare o record;
begin
  select * into o from company_owner(p_manager_token);
  if (o.g).id is null then return null; end if;
  return jsonb_build_object(
    'shops', (select coalesce(jsonb_agg(jsonb_build_object('id', p.id, 'name', p.name) order by p.name), '[]'::jsonb)
              from partners p where p.group_id = (o.g).id and p.ownership = 'own' and p.status in ('active', 'paused')),
    'people', (select coalesce(jsonb_agg(jsonb_build_object('id', s.id, 'name', s.name, 'post', s.post, 'home', s.partner_id, 'home_name', p.name,
                 'active', s.token is not null,
                 'shops', (select coalesce(jsonb_agg(x.partner_id), '[]'::jsonb) from partner_staff x where x.granted_from = s.id and x.revoked_at is null)) order by s.name), '[]'::jsonb)
               from partner_staff s join partners p on p.id = s.partner_id
               where p.group_id = (o.g).id and p.ownership = 'own' and s.granted_from is null and s.revoked_at is null));
end $$;
grant execute on function public.company_staff(text) to anon, authenticated;

create or replace function public.company_staff_set(p_manager_token text, p_staff uuid, p_shops uuid[]) returns jsonb
language plpgsql security definer set search_path = public as $$
declare o record; s partner_staff; x uuid; ok_ids uuid[];
begin
  select * into o from company_owner(p_manager_token);
  if (o.g).id is null then return jsonb_build_object('ok', false, 'reason', 'owner'); end if;
  select st.* into s from partner_staff st join partners p on p.id = st.partner_id
  where st.id = p_staff and st.granted_from is null and st.revoked_at is null and p.group_id = (o.g).id and p.ownership = 'own' for update of st;
  if not found then return jsonb_build_object('ok', false, 'reason', 'staff'); end if;
  select coalesce(array_agg(p.id), '{}') into ok_ids from partners p
  where p.id = any(coalesce(p_shops, '{}')) and p.id <> s.partner_id and p.group_id = (o.g).id and p.ownership = 'own' and p.status in ('active', 'paused');
  if exists (select 1 from unnest(coalesce(p_shops, '{}')) q where q <> s.partner_id and q <> all(ok_ids)) then
    return jsonb_build_object('ok', false, 'reason', 'shop'); end if;
  update partner_staff set revoked_at = now() where granted_from = s.id and revoked_at is null and partner_id <> all(ok_ids);
  foreach x in array ok_ids loop
    insert into partner_staff (partner_id, name, post, granted_from, token, enrolled_at, last_seen)
    values (x, s.name, s.post, s.id, case when s.token is not null then 'S-' || md5(random()::text || clock_timestamp()::text || x::text) || md5(random()::text || s.id::text) end,
            case when s.token is not null then now() end, case when s.token is not null then now() end)
    on conflict (granted_from, partner_id) where granted_from is not null do update
      set name = excluded.name, post = excluded.post, revoked_at = null,
          token = case when partner_staff.revoked_at is null then coalesce(partner_staff.token, excluded.token) else excluded.token end,
          enrolled_at = coalesce(partner_staff.enrolled_at, excluded.enrolled_at), last_seen = coalesce(excluded.last_seen, partner_staff.last_seen);
  end loop;
  perform log_event('manager', 'staff_shops_set', null, null, null, jsonb_build_object('group', (o.g).id, 'staff', s.id, 'name', s.name, 'shops', to_jsonb(ok_ids)));
  return jsonb_build_object('ok', true, 'n', coalesce(array_length(ok_ids, 1), 0) + 1);
end $$;
grant execute on function public.company_staff_set(text, uuid, uuid[]) to anon, authenticated;

-- Une loja quitte le groupe (ou devient franchise) : les accès donnés par le responsável s'arrêtent.
create or replace function public.partner_leaves_group_staff() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.group_id is distinct from old.group_id or new.ownership is distinct from old.ownership then
    update partner_staff c set revoked_at = now() from partner_staff r
    where c.granted_from = r.id and c.revoked_at is null and (c.partner_id = new.id or r.partner_id = new.id);
  end if;
  return new;
end $$;
revoke execute on function public.partner_leaves_group_staff() from public, anon, authenticated;
drop trigger if exists partners_group_staff on partners;
create trigger partners_group_staff after update of group_id, ownership on partners for each row execute function public.partner_leaves_group_staff();

-- Contrôle interne : même téléphone, deux établissements sans lien, moins de 30 minutes (une alerte par jour et par personne).
create or replace function public.visit_staff_two_places() returns trigger
language plpgsql security definer set search_path = public as $$
declare s partner_staff; other record;
begin
  if new.staff_id is null or new.parent_visit_id is not null then return new; end if;
  select * into s from partner_staff where id = new.staff_id;
  if s.person_key is null then return new; end if;
  select p2.name as oname, p1.name as pname into other
  from visits v join partner_staff s2 on s2.id = v.staff_id and s2.person_key = s.person_key
    join partners p2 on p2.id = v.partner_id join partners p1 on p1.id = new.partner_id
  where v.partner_id <> new.partner_id and v.status <> 'cancelled' and v.at > now() - interval '30 minutes'
    and (p1.group_id is null or p2.group_id is distinct from p1.group_id) limit 1;
  if found and not exists (select 1 from ledger l where l.event = 'staff_two_places' and l.at > now() - interval '24 hours' and l.data->>'person' = s.person_key::text) then
    insert into alerts (author_kind, partner_id, topic, message, internal, urgent)
    values ('partner', new.partner_id, 'conduct', left(format('Équipe : %s a enregistré des ventes chez %s puis chez %s en moins de 30 min (même téléphone).', s.name, other.oname, other.pname), 1000), true, false);
    perform log_event('system', 'staff_two_places', new.id, null, null, jsonb_build_object('person', s.person_key, 'staff', s.id));
  end if;
  return new;
exception when others then return new;   -- un contrôle ne bloque jamais une vente
end $$;
revoke execute on function public.visit_staff_two_places() from public, anon, authenticated;
drop trigger if exists visits_staff_two_places on visits;
create trigger visits_staff_two_places after insert on visits for each row execute function public.visit_staff_two_places();

insert into ledger (actor_kind, event, data) select 'system', 'v164_installed', jsonb_build_object('script', '097')
where not exists (select 1 from ledger where event = 'v164_installed');

-- Résultat : les quatre lignes doivent dire « oui ».
select 'Équipe sans limite de 30' as controle, case when pg_get_functiondef('public.staff_invite(text,text,text)'::regprocedure) not like '%>= 30 then%' then 'oui' else 'NON' end as resultat
union all select 'Pause après 30 jours et réactivation', case when pg_get_functiondef('public.partner_access(text)'::regprocedure) like '%staff_paused%' and to_regprocedure('public.staff_reactivate(text,uuid)') is not null then 'oui' else 'NON' end
union all select 'Mes lieux', case when to_regprocedure('public.staff_places(text[],text)') is not null then 'oui' else 'NON' end
union all select 'Choix des lojas par le responsável', case when to_regprocedure('public.company_staff_set(text,uuid,uuid[])') is not null and exists (select 1 from pg_trigger where tgname = 'partners_group_staff') then 'oui' else 'NON' end;
