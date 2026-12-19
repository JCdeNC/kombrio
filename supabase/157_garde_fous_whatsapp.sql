-- 157 · v249 : GARDE-FOUS DU NUMÉRO KOMBRIO RESERVAS (audit du 19/12/2026, les deux points rouges).
--   1. Réservations et questions par WhatsApp : seulement depuis le séjour d'un guide VÉRIFIÉ par Kombrio (verified_at) et
--      actif (ni suspendu ni refusé). Avant, un compte dont seul l'e-mail était confirmé pouvait faire écrire le numéro
--      Kombrio aux établissements. Tant que le guide n'est pas vérifié, ni lui ni son client ne voient « Réserver » ou
--      « Poser une question » (stay_bookable vide).
--   2. Plafonds en plus de ceux du séjour (10 par jour) : au plus 20 demandes par guide (tous ses séjours) et 15 par
--      établissement (tous guides) sur 24 h ; mêmes plafonds pour les questions. Le message « Trop de demandes
--      aujourd'hui » existe déjà dans les 5 langues.
--   3. Kombrio DÉMO : le numéro du restaurateur inscrit par « DEMO salle » est gardé ici (table demo_whatsapp, lue
--      seulement par la fonction whatsapp), et non plus dans l'état public de la salle, que n'importe qui peut modifier.
--      Au plus 20 envois par salle et par jour ; numéro oublié 30 jours après son dernier « DEMO ».
-- À lancer après le 156, AVANT de déployer la nouvelle fonction whatsapp. Relançable sans effet de bord.

-- 0. Sécurité : si la base n'a pas les versions du 154 / 156 (ou celles-ci), on s'arrête sans rien changer. ---------------
do $$ begin
  if to_regprocedure('public.reservation_request(text,uuid,date,text,int,text,text,text)') is null
     or to_regprocedure('public.question_ask(text,uuid,text,text,text)') is null
     or to_regprocedure('public.stay_bookable(text)') is null then
    raise exception 'Scripts 154 et 156 introuvables : script 157 arrêté, rien n''a changé.';
  end if;
  if pg_get_functiondef('public.reservation_request(text,uuid,date,text,int,text,text,text)'::regprocedure) not like '%au plus 10 demandes par séjour et par jour%'
     or pg_get_functiondef('public.question_ask(text,uuid,text,text,text)'::regprocedure) not like '%au plus 10 questions par séjour et par jour%' then
    raise exception 'reservation_request ou question_ask ont changé depuis le 154 / 156 : script 157 arrêté, rien n''a changé.';
  end if;
end $$;

-- 1. Index pour compter vite par guide et par établissement ----------------------------------------------------------------
create index if not exists reservations_guide on reservations (guide_id, created_at desc);
create index if not exists reservations_partner on reservations (partner_id, created_at desc);
create index if not exists partner_questions_guide on partner_questions (guide_id, created_at desc);
create index if not exists partner_questions_partner on partner_questions (partner_id, created_at desc);

-- 2. Établissements réservables : rien tant que le guide du séjour n'est pas vérifié --------------------------------------
create or replace function public.stay_bookable(p_token text) returns jsonb
language sql stable security definer set search_path = public as $$
  select coalesce(jsonb_agg(jsonb_build_object('id', p.id, 'kind', reservation_kind_for(p.type)) order by p.name), '[]'::jsonb)
  from stays s join guides g on g.id = s.guide_id
  join partners p on p.city_id = g.city_id and p.status = 'active'
  where s.token = p_token and coalesce(p.booking_mode, '') <> 'none' and coalesce(p.booking_phone, '') <> ''
    and g.status = 'validated' and g.verified_at is not null   -- 157 : guide vérifié par Kombrio et actif
$$;
grant execute on function public.stay_bookable(text) to anon, authenticated;

-- 3. Demander une réservation (même circuit que le 154, avec les garde-fous du 157) ------------------------------------------
create or replace function public.reservation_request(p_token text, p_partner uuid, p_day date, p_time text, p_people int,
  p_note text default null, p_lang text default 'pt', p_by text default 'client') returns jsonb
language plpgsql security definer set search_path = public as $$
declare s stays; g guides; c cities; p partners; r reservations; today date; v_note text := nullif(trim(coalesce(p_note, '')), '');
begin
  select * into s from stays where token = p_token;
  if not found or s.archived_at is not null then return jsonb_build_object('ok', false, 'reason', 'stay'); end if;
  select * into g from guides where id = s.guide_id;
  -- 157 : le numéro Kombrio n'écrit que pour un guide vérifié par Kombrio et actif.
  if g.status is distinct from 'validated' or g.verified_at is null then return jsonb_build_object('ok', false, 'reason', 'guide'); end if;
  select * into c from cities where id = g.city_id;
  if p_by = 'guide' then
    if auth.uid() is distinct from s.guide_id then return jsonb_build_object('ok', false, 'reason', 'auth'); end if;
  elsif p_by <> 'client' then return jsonb_build_object('ok', false, 'reason', 'by'); end if;
  today := (now() at time zone c.timezone)::date;
  if today > s.end_day then return jsonb_build_object('ok', false, 'reason', 'ended'); end if;
  if p_day is null or p_day < today or p_day > s.end_day then return jsonb_build_object('ok', false, 'reason', 'day'); end if;
  if coalesce(p_time, '') !~ '^[0-2][0-9]:[0-5][0-9]$' or left(p_time, 2)::int > 23 then return jsonb_build_object('ok', false, 'reason', 'time'); end if;
  if p_day = today and (p_day + p_time::time) < (now() at time zone c.timezone) then return jsonb_build_object('ok', false, 'reason', 'time'); end if;
  if coalesce(p_people, 0) not between 1 and 60 then return jsonb_build_object('ok', false, 'reason', 'people'); end if;
  if char_length(coalesce(v_note, '')) > 500 then return jsonb_build_object('ok', false, 'reason', 'note'); end if;
  select * into p from partners where id = p_partner and city_id = g.city_id and status = 'active';
  if not found or coalesce(p.booking_mode, '') = 'none' or coalesce(p.booking_phone, '') = '' then
    return jsonb_build_object('ok', false, 'reason', 'partner');
  end if;
  -- 157 : une demande à la fois par guide et par établissement pendant le comptage (plafonds exacts même en rafale).
  perform pg_advisory_xact_lock(hashtext('kombrio_resa_guide'), hashtext(g.id::text));
  perform pg_advisory_xact_lock(hashtext('kombrio_resa_partner'), hashtext(p.id::text));
  -- Garde-fous : pas deux demandes en cours pour le même lieu et le même jour ; au plus 10 demandes par séjour et par jour.
  if exists (select 1 from reservations where stay_id = s.id and partner_id = p.id and day = p_day
             and status in ('new', 'sent', 'asking_time', 'proposed')) then
    return jsonb_build_object('ok', false, 'reason', 'pending');
  end if;
  if (select count(*) from reservations where stay_id = s.id and created_at > now() - interval '1 day') >= 10 then
    return jsonb_build_object('ok', false, 'reason', 'limit');
  end if;
  -- 157 : au plus 20 demandes par guide (tous ses séjours) et 15 par établissement (tous guides) sur 24 h.
  if (select count(*) from reservations where guide_id = g.id and created_at > now() - interval '1 day') >= 20
     or (select count(*) from reservations where partner_id = p.id and created_at > now() - interval '1 day') >= 15 then
    return jsonb_build_object('ok', false, 'reason', 'limit');
  end if;
  insert into reservations (stay_id, partner_id, guide_id, by_kind, kind, day, at_time, people, client_lang, note, wa_phone)
    values (s.id, p.id, s.guide_id, p_by, reservation_kind_for(p.type), p_day, p_time, p_people,
            case when p_lang in ('pt', 'fr', 'en', 'es', 'de') then p_lang else 'pt' end, v_note,
            regexp_replace(p.booking_phone, '\D', '', 'g'))
    returning * into r;
  perform log_event(p_by, 'reservation_requested', null, null, null,
    jsonb_build_object('reservation', r.id, 'stay', s.id, 'partner', p.id, 'day', p_day, 'time', p_time, 'people', p_people));
  perform reservation_wake(r.id, 'send');
  return jsonb_build_object('ok', true, 'id', r.id);
end $$;
revoke execute on function public.reservation_request(text, uuid, date, text, int, text, text, text) from public;
grant execute on function public.reservation_request(text, uuid, date, text, int, text, text, text) to anon, authenticated;

-- 4. Poser une question (même circuit que le 156, avec les garde-fous du 157) ----------------------------------------------
create or replace function public.question_ask(p_token text, p_partner uuid, p_text text, p_lang text default 'pt', p_by text default 'client')
returns jsonb language plpgsql security definer set search_path = public as $$
declare s stays; g guides; c cities; p partners; q partner_questions; v text := nullif(trim(coalesce(p_text, '')), '');
begin
  select * into s from stays where token = p_token;
  if not found or s.archived_at is not null then return jsonb_build_object('ok', false, 'reason', 'stay'); end if;
  select * into g from guides where id = s.guide_id;
  -- 157 : le numéro Kombrio n'écrit que pour un guide vérifié par Kombrio et actif.
  if g.status is distinct from 'validated' or g.verified_at is null then return jsonb_build_object('ok', false, 'reason', 'guide'); end if;
  select * into c from cities where id = g.city_id;
  if p_by = 'guide' then
    if auth.uid() is distinct from s.guide_id then return jsonb_build_object('ok', false, 'reason', 'auth'); end if;
  elsif p_by <> 'client' then return jsonb_build_object('ok', false, 'reason', 'by'); end if;
  if (now() at time zone c.timezone)::date > s.end_day then return jsonb_build_object('ok', false, 'reason', 'ended'); end if;
  if v is null or char_length(v) < 2 then return jsonb_build_object('ok', false, 'reason', 'empty'); end if;
  if char_length(v) > 500 then return jsonb_build_object('ok', false, 'reason', 'long'); end if;
  select * into p from partners where id = p_partner and city_id = g.city_id and status = 'active';
  if not found or coalesce(p.booking_mode, '') = 'none' or coalesce(p.booking_phone, '') = '' then
    return jsonb_build_object('ok', false, 'reason', 'partner');
  end if;
  -- 157 : une question à la fois par guide et par établissement pendant le comptage (plafonds exacts même en rafale).
  perform pg_advisory_xact_lock(hashtext('kombrio_question_guide'), hashtext(g.id::text));
  perform pg_advisory_xact_lock(hashtext('kombrio_question_partner'), hashtext(p.id::text));
  -- Une question sans réponse à la fois par lieu (pendant 24 h) ; au plus 10 questions par séjour et par jour.
  if exists (select 1 from partner_questions where stay_id = s.id and partner_id = p.id and status in ('new', 'sent')
             and created_at > now() - interval '1 day') then
    return jsonb_build_object('ok', false, 'reason', 'pending');
  end if;
  if (select count(*) from partner_questions where stay_id = s.id and created_at > now() - interval '1 day') >= 10 then
    return jsonb_build_object('ok', false, 'reason', 'limit');
  end if;
  -- 157 : au plus 20 questions par guide (tous ses séjours) et 15 par établissement (tous guides) sur 24 h.
  if (select count(*) from partner_questions where guide_id = g.id and created_at > now() - interval '1 day') >= 20
     or (select count(*) from partner_questions where partner_id = p.id and created_at > now() - interval '1 day') >= 15 then
    return jsonb_build_object('ok', false, 'reason', 'limit');
  end if;
  insert into partner_questions (stay_id, partner_id, guide_id, by_kind, client_lang, question, wa_phone)
    values (s.id, p.id, s.guide_id, p_by, case when p_lang in ('pt', 'fr', 'en', 'es', 'de') then p_lang else 'pt' end, v,
            regexp_replace(p.booking_phone, '\D', '', 'g'))
    returning * into q;
  perform log_event(p_by, 'question_asked', null, null, null, jsonb_build_object('question', q.id, 'stay', s.id, 'partner', p.id));
  perform question_wake(q.id);
  return jsonb_build_object('ok', true, 'id', q.id);
end $$;
revoke execute on function public.question_ask(text, uuid, text, text, text) from public;
grant execute on function public.question_ask(text, uuid, text, text, text) to anon, authenticated;

-- 5. Kombrio DÉMO : le numéro inscrit par « DEMO salle » (fonction whatsapp seulement) ----------------------------------
-- Une ligne par salle de démo. Écrite seulement quand Meta transmet un vrai message « DEMO salle » (signé) : c'est
-- l'accord du restaurateur. La démo publique ne peut ni lire ni choisir ce numéro.
create table if not exists demo_whatsapp (
  room      text primary key check (room ~ '^[a-z0-9-]{2,20}$'),
  wa        text not null check (wa ~ '^[0-9]{10,15}$'),   -- numéro WhatsApp du restaurateur (chiffres seulement)
  wa_at     timestamptz not null default now(),           -- son dernier « DEMO salle » (fenêtre de 24 h de Meta)
  sent_day  date,                                         -- jour (heure de Rio) du compteur d'envois
  sent_n    int not null default 0
);
alter table demo_whatsapp enable row level security;
revoke all on demo_whatsapp from anon, authenticated;

-- Inscription (ou nouvelle inscription) d'un numéro dans une salle ; on oublie au passage les numéros de plus de 30 jours.
create or replace function public.demo_wa_register(p_room text, p_wa text) returns boolean
language plpgsql security definer set search_path = public as $$
begin
  delete from demo_whatsapp where wa_at < now() - interval '30 days';
  if coalesce(p_room, '') !~ '^[a-z0-9-]{2,20}$' or coalesce(p_wa, '') !~ '^[0-9]{10,15}$' then return false; end if;
  insert into demo_whatsapp (room, wa, wa_at) values (p_room, p_wa, now())
    on conflict (room) do update set wa = excluded.wa, wa_at = excluded.wa_at;
  return true;
end $$;
revoke execute on function public.demo_wa_register(text, text) from public, anon, authenticated;
grant execute on function public.demo_wa_register(text, text) to service_role;

-- Avant chaque envoi : le numéro inscrit, s'il a moins de 30 jours et si la salle n'a pas déjà envoyé 20 messages
-- aujourd'hui. Le compteur augmente ici, en une seule fois (deux appels en même temps ne passent pas le plafond).
create or replace function public.demo_wa_take(p_room text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare d demo_whatsapp; today date := (now() at time zone 'America/Sao_Paulo')::date;
begin
  select * into d from demo_whatsapp where room = p_room for update;
  if not found or d.wa_at < now() - interval '30 days' then return jsonb_build_object('ok', false, 'reason', 'no_wa'); end if;
  if d.sent_day = today and d.sent_n >= 20 then return jsonb_build_object('ok', false, 'reason', 'cap'); end if;
  update demo_whatsapp set sent_n = case when sent_day = today then sent_n + 1 else 1 end, sent_day = today where room = p_room;
  return jsonb_build_object('ok', true, 'wa', d.wa, 'wa_at', (extract(epoch from d.wa_at) * 1000)::bigint);
end $$;
revoke execute on function public.demo_wa_take(text) from public, anon, authenticated;
grant execute on function public.demo_wa_take(text) to service_role;

-- Le numéro inscrit d'une salle : seul ce numéro peut répondre aux boutons de la démo.
create or replace function public.demo_wa_of(p_room text) returns text
language sql stable security definer set search_path = public as $$
  select wa from demo_whatsapp where room = p_room and wa_at > now() - interval '30 days'
$$;
revoke execute on function public.demo_wa_of(text) from public, anon, authenticated;
grant execute on function public.demo_wa_of(text) to service_role;

insert into ledger (actor_kind, event, data) select 'system', 'script_157_installed', jsonb_build_object('script', '157')
  where not exists (select 1 from ledger where event = 'script_157_installed');

-- Résultat : cinq « oui ».
select 'Réservations : guide vérifié exigé' as controle,
  case when pg_get_functiondef('public.reservation_request(text,uuid,date,text,int,text,text,text)'::regprocedure) like '%g.verified_at is null%'
        and pg_get_functiondef('public.stay_bookable(text)'::regprocedure) like '%g.verified_at is not null%' then 'oui' else 'NON' end as resultat
union all select 'Questions : guide vérifié exigé',
  case when pg_get_functiondef('public.question_ask(text,uuid,text,text,text)'::regprocedure) like '%g.verified_at is null%' then 'oui' else 'NON' end
union all select 'Plafonds par guide et par établissement',
  case when pg_get_functiondef('public.reservation_request(text,uuid,date,text,int,text,text,text)'::regprocedure) like '%where partner_id = p.id and created_at%'
        and pg_get_functiondef('public.question_ask(text,uuid,text,text,text)'::regprocedure) like '%where partner_id = p.id and created_at%' then 'oui' else 'NON' end
union all select 'Démo : numéro invisible du public',
  case when to_regclass('public.demo_whatsapp') is not null and not has_table_privilege('anon', 'public.demo_whatsapp', 'select')
        and not has_function_privilege('anon', 'public.demo_wa_take(text)', 'execute') then 'oui' else 'NON' end
union all select 'Fonction whatsapp autorisée (démo)',
  case when has_function_privilege('service_role', 'public.demo_wa_register(text,text)', 'execute')
        and has_function_privilege('service_role', 'public.demo_wa_take(text)', 'execute')
        and has_function_privilege('service_role', 'public.demo_wa_of(text)', 'execute') then 'oui' else 'NON' end;
