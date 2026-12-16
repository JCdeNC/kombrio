-- 154 · v244 : RÉSERVATIONS PAR WHATSAPP (décisions de JC, 16/12/2026).
--   • Le client (depuis la fiche d'un lieu recommandé, sur son lien) ou le guide (depuis la fiche du client) demande une
--     table ou une expérience. La demande est rattachée au séjour (donc au guide et au QR existant).
--   • Seulement chez un établissement actif dont « faut-il réserver ? » n'est pas « non » et qui a un numéro de réservation.
--   • La base appelle la fonction « whatsapp » : le numéro Kombrio Reservas envoie la demande au restaurateur, en portugais,
--     avec 3 boutons (Confirmar / Outro horário / Recusar). Le premier clic compte.
--   • « Outro horário » : Kombrio demande l'heure au restaurateur (texte en portugais) ; le client la reçoit traduite dans sa
--     langue et répond « J'accepte » / « Non merci » ; le restaurateur reçoit la décision en portugais.
--   • Textes libres traduits par DeepL (secret DEEPL_KEY de la fonction) ; texte original toujours gardé.
--   • Le guide reçoit une notification push à chaque réponse, et un rappel 2 h avant une réservation confirmée.
-- Le numéro de réservation de l'établissement reste invisible pour le client et le guide.
-- À lancer après le 153. Relançable sans effet de bord.

-- 1. Table ------------------------------------------------------------------------------------------------------------
create table if not exists reservations (
  id           uuid primary key default gen_random_uuid(),
  stay_id      uuid not null references stays on delete cascade,
  partner_id   uuid not null references partners,
  guide_id     uuid not null references guides,
  by_kind      text not null check (by_kind in ('client', 'guide')),
  kind         text not null default 'table' check (kind in ('table', 'experience')),
  day          date not null,
  at_time      text not null check (at_time ~ '^[0-2][0-9]:[0-5][0-9]$'),
  people       int  not null check (people between 1 and 60),
  client_lang  text not null default 'pt' check (client_lang in ('pt', 'fr', 'en', 'es', 'de')),
  note         text check (char_length(note) <= 500),       -- texte original du client ou du guide
  note_pt      text,                                         -- sa traduction en portugais (DeepL)
  status       text not null default 'new' check (status in ('new', 'sent', 'confirmed', 'refused', 'asking_time',
                 'proposed', 'accepted', 'declined', 'failed', 'cancelled')),
  wa_phone     text,                                         -- numéro WhatsApp du restaurateur (chiffres seulement)
  wa_out       text,                                         -- identifiant du message de demande (réponses à ce message)
  proposal_pt  text,                                         -- l'autre horaire écrit par le restaurateur (original)
  proposal_tr  text,                                         -- sa traduction dans la langue du client
  error        text,
  created_at   timestamptz not null default now(),
  sent_at      timestamptz,
  answered_at  timestamptz,
  decided_at   timestamptz,
  reminded_at  timestamptz,
  updated_at   timestamptz not null default now()
);
create index if not exists reservations_stay on reservations (stay_id, created_at desc);
create index if not exists reservations_wa on reservations (wa_out);
create index if not exists reservations_phone on reservations (wa_phone, status);
alter table reservations enable row level security;
revoke all on reservations from anon, authenticated;

-- 2. Qui peut-on réserver ? ------------------------------------------------------------------------------------------
create or replace function public.reservation_kind_for(p_type text) returns text language sql immutable set search_path = public as $$
  select case when p_type in ('restaurant', 'bar') then 'table' else 'experience' end
$$;

-- Les établissements de la ville du séjour où l'on peut demander une réservation : [{ id, kind }]. Sans le numéro.
create or replace function public.stay_bookable(p_token text) returns jsonb
language sql stable security definer set search_path = public as $$
  select coalesce(jsonb_agg(jsonb_build_object('id', p.id, 'kind', reservation_kind_for(p.type)) order by p.name), '[]'::jsonb)
  from stays s join guides g on g.id = s.guide_id
  join partners p on p.city_id = g.city_id and p.status = 'active'
  where s.token = p_token and coalesce(p.booking_mode, '') <> 'none' and coalesce(p.booking_phone, '') <> ''
$$;
grant execute on function public.stay_bookable(text) to anon, authenticated;

-- 3. Réveiller la fonction « whatsapp » (même circuit que queue_push) -----------------------------------------------------
create or replace function public.reservation_wake(p_id uuid, p_event text default 'send') returns void
language plpgsql security definer set search_path = public as $$
begin
  perform net.http_post(
    url := 'https://pdgmmucyzixfxzmrtwhh.supabase.co/functions/v1/whatsapp',
    body := jsonb_build_object('reservation', p_id, 'event', p_event),
    headers := jsonb_build_object('Content-Type', 'application/json', 'apikey', 'sb_publishable_xAkmmV2JSogQ7F45fp9OAQ_gqGhd6cb'));
exception when others then null;   -- ne bloque jamais la demande ; l'Admin voit les demandes restées « new »
end $$;
revoke execute on function public.reservation_wake(uuid, text) from public, anon, authenticated;

-- 4. Demander une réservation (client par son lien, ou guide connecté) ----------------------------------------------------
create or replace function public.reservation_request(p_token text, p_partner uuid, p_day date, p_time text, p_people int,
  p_note text default null, p_lang text default 'pt', p_by text default 'client') returns jsonb
language plpgsql security definer set search_path = public as $$
declare s stays; g guides; c cities; p partners; r reservations; today date; v_note text := nullif(trim(coalesce(p_note, '')), '');
begin
  select * into s from stays where token = p_token;
  if not found or s.archived_at is not null then return jsonb_build_object('ok', false, 'reason', 'stay'); end if;
  select * into g from guides where id = s.guide_id;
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
  -- Garde-fous : pas deux demandes en cours pour le même lieu et le même jour ; au plus 10 demandes par séjour et par jour.
  if exists (select 1 from reservations where stay_id = s.id and partner_id = p.id and day = p_day
             and status in ('new', 'sent', 'asking_time', 'proposed')) then
    return jsonb_build_object('ok', false, 'reason', 'pending');
  end if;
  if (select count(*) from reservations where stay_id = s.id and created_at > now() - interval '1 day') >= 10 then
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

-- 5. Les réservations d'un séjour (lien client et app guide) ------------------------------------------------------------
create or replace function public.stay_reservations(p_token text) returns jsonb
language sql stable security definer set search_path = public as $$
  select coalesce(jsonb_agg(jsonb_build_object('id', r.id, 'partner_id', r.partner_id, 'partner', p.name, 'kind', r.kind,
      'by', r.by_kind, 'day', r.day, 'time', r.at_time, 'people', r.people, 'note', r.note, 'status', r.status,
      'proposal', coalesce(r.proposal_tr, r.proposal_pt), 'proposal_pt', r.proposal_pt, 'lang', r.client_lang,
      'created_at', r.created_at, 'answered_at', r.answered_at) order by r.day desc, r.at_time desc, r.created_at desc), '[]'::jsonb)
  from stays s join reservations r on r.stay_id = s.id join partners p on p.id = r.partner_id
  where s.token = p_token
$$;
grant execute on function public.stay_reservations(text) to anon, authenticated;

-- 6. Le client (ou le guide) accepte ou refuse l'autre horaire proposé ----------------------------------------------------
create or replace function public.reservation_decide(p_token text, p_id uuid, p_accept boolean) returns jsonb
language plpgsql security definer set search_path = public as $$
declare r reservations; m text[];
begin
  select r2.* into r from reservations r2 join stays s on s.id = r2.stay_id where r2.id = p_id and s.token = p_token;
  if not found then return jsonb_build_object('ok', false, 'reason', 'unknown'); end if;
  if r.status <> 'proposed' then return jsonb_build_object('ok', false, 'reason', 'status'); end if;
  -- Heure lue dans la proposition (« 21h30 », « 21:30 », « às 21 h ») : sert au rappel ; sinon on garde l'heure demandée.
  m := regexp_match(coalesce(r.proposal_pt, ''), '([01]?[0-9]|2[0-3])\s*(?:h|:|horas?)\s*([0-5][0-9])?');
  update reservations set status = case when p_accept then 'accepted' else 'declined' end, decided_at = now(), updated_at = now(),
    at_time = case when p_accept and m is not null then lpad(m[1], 2, '0') || ':' || coalesce(m[2], '00') else at_time end
    where id = r.id;
  perform log_event('client', case when p_accept then 'reservation_accepted' else 'reservation_declined' end, null, null, null,
    jsonb_build_object('reservation', r.id));
  perform reservation_wake(r.id, 'decision');
  perform reservation_push(r.id);
  return jsonb_build_object('ok', true);
end $$;
grant execute on function public.reservation_decide(text, uuid, boolean) to anon, authenticated;

-- 7. Notification push au guide (dans sa langue) ------------------------------------------------------------------------
create or replace function public.reservation_push(p_id uuid) returns void
language plpgsql security definer set search_path = public as $$
declare r reservations; g guides; s stays; p partners; l text; head text; what text; link text;
begin
  select * into r from reservations where id = p_id;
  if not found then return; end if;
  select * into g from guides where id = r.guide_id;
  select * into s from stays where id = r.stay_id;
  select * into p from partners where id = r.partner_id;
  l := coalesce(nullif(g.lang, ''), 'pt');
  link := 'https://app.kombrio.com.br/guide/#/sejour/' || s.id;
  head := case r.status
    when 'confirmed' then case l when 'fr' then '✅ Réservation confirmée' when 'en' then '✅ Booking confirmed' when 'es' then '✅ Reserva confirmada' when 'de' then '✅ Reservierung bestätigt' else '✅ Reserva confirmada' end
    when 'accepted'  then case l when 'fr' then '✅ Réservation confirmée' when 'en' then '✅ Booking confirmed' when 'es' then '✅ Reserva confirmada' when 'de' then '✅ Reservierung bestätigt' else '✅ Reserva confirmada' end
    when 'refused'   then case l when 'fr' then '❌ Réservation refusée' when 'en' then '❌ Booking declined' when 'es' then '❌ Reserva rechazada' when 'de' then '❌ Reservierung abgelehnt' else '❌ Reserva recusada' end
    when 'declined'  then case l when 'fr' then 'Autre horaire refusé par le client' when 'en' then 'Client declined the other time' when 'es' then 'El cliente rechazó el otro horario' when 'de' then 'Kunde lehnt die andere Uhrzeit ab' else 'O cliente recusou o outro horário' end
    when 'proposed'  then case l when 'fr' then '🕐 Autre horaire proposé' when 'en' then '🕐 Another time proposed' when 'es' then '🕐 Otro horario propuesto' when 'de' then '🕐 Andere Uhrzeit vorgeschlagen' else '🕐 Outro horário proposto' end
    when 'failed'    then case l when 'fr' then '⚠️ Demande de réservation non envoyée' when 'en' then '⚠️ Booking request not sent' when 'es' then '⚠️ Solicitud de reserva no enviada' when 'de' then '⚠️ Reservierungsanfrage nicht gesendet' else '⚠️ Pedido de reserva não enviado' end
    else null end;
  if head is null then return; end if;
  what := p.name || ' · ' || s.client || ' · ' || to_char(r.day, 'DD/MM') || ' ' || r.at_time || ' · ' || r.people || ' pax'
    || case when r.status = 'proposed' and r.proposal_pt is not null then ' · « ' || left(r.proposal_pt, 80) || ' »' else '' end;
  perform queue_push(r.guide_id, head, what, link);
exception when others then null;   -- une notification ne bloque jamais la réservation
end $$;
revoke execute on function public.reservation_push(uuid) from public, anon, authenticated;

-- 8. Pour la fonction « whatsapp » (clé de service seulement) -------------------------------------------------------------
-- Tout ce qu'il faut pour écrire au restaurateur.
create or replace function public.reservation_for_wa(p_id uuid) returns jsonb
language sql stable security definer set search_path = public as $$
  select to_jsonb(r) || jsonb_build_object('partner', p.name, 'client', s.client, 'guide', coalesce(g.badge_name, g.name),
    'guide_kind', coalesce(g.actor_kind, 'guide'))
  from reservations r join partners p on p.id = r.partner_id join stays s on s.id = r.stay_id join guides g on g.id = r.guide_id
  where r.id = p_id
$$;
revoke execute on function public.reservation_for_wa(uuid) from public, anon, authenticated;
grant execute on function public.reservation_for_wa(uuid) to service_role;

-- Retrouver la réservation à laquelle le restaurateur répond : par le message (bouton), sinon la dernière en attente d'heure.
create or replace function public.reservation_find_wa(p_wa text, p_phone text) returns uuid
language sql stable security definer set search_path = public as $$
  select coalesce(
    (select id from reservations where p_wa is not null and wa_out = p_wa limit 1),
    (select id from reservations where wa_phone = p_phone and status = 'asking_time' order by answered_at desc nulls last limit 1))
$$;
revoke execute on function public.reservation_find_wa(text, text) from public, anon, authenticated;
grant execute on function public.reservation_find_wa(text, text) to service_role;

-- Enregistrer un changement venu de WhatsApp ; ne passe que d'un état attendu au suivant (le premier clic compte).
create or replace function public.reservation_set(p_id uuid, p_from text[], p_status text, p_data jsonb default '{}'::jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare r reservations;
begin
  update reservations set status = p_status, updated_at = now(),
    wa_out      = coalesce(p_data->>'wa_out', wa_out),
    note_pt     = coalesce(p_data->>'note_pt', note_pt),
    proposal_pt = coalesce(p_data->>'proposal_pt', proposal_pt),
    proposal_tr = coalesce(p_data->>'proposal_tr', proposal_tr),
    error       = coalesce(p_data->>'error', error),
    sent_at     = case when p_status = 'sent' then now() else sent_at end,
    answered_at = case when p_status in ('confirmed', 'refused', 'asking_time', 'proposed') then now() else answered_at end
    where id = p_id and status = any(p_from)
    returning * into r;
  if not found then return jsonb_build_object('ok', false, 'status', (select status from reservations where id = p_id)); end if;
  perform log_event('system', 'reservation_' || p_status, null, null, null, jsonb_build_object('reservation', r.id));
  perform reservation_push(r.id);
  return jsonb_build_object('ok', true, 'status', r.status);
end $$;
revoke execute on function public.reservation_set(uuid, text[], text, jsonb) from public, anon, authenticated;
grant execute on function public.reservation_set(uuid, text[], text, jsonb) to service_role;

-- 9. Rappel au guide, 2 h avant une réservation confirmée (toutes les 10 minutes) -----------------------------------------
create or replace function public.reservation_reminders() returns int
language plpgsql security definer set search_path = public as $$
declare x record; n int := 0; l text;
begin
  for x in select r.*, p.name as pname, s.client, c.timezone, g.lang as glang
    from reservations r join partners p on p.id = r.partner_id join stays s on s.id = r.stay_id
    join guides g on g.id = r.guide_id join cities c on c.id = g.city_id
    where r.status in ('confirmed', 'accepted') and r.reminded_at is null
      and ((r.day + r.at_time::time) at time zone c.timezone) between now() and now() + interval '2 hours'
  loop
    l := coalesce(nullif(x.glang, ''), 'pt');
    perform queue_push(x.guide_id,
      case l when 'fr' then '⏰ Rappel de réservation' when 'en' then '⏰ Booking reminder' when 'es' then '⏰ Recordatorio de reserva' when 'de' then '⏰ Reservierungserinnerung' else '⏰ Lembrete de reserva' end,
      x.pname || ' · ' || x.client || ' · ' || x.at_time || ' · ' || x.people || ' pax',
      'https://app.kombrio.com.br/guide/#/sejour/' || x.stay_id);
    update reservations set reminded_at = now() where id = x.id;
    n := n + 1;
  end loop;
  return n;
end $$;
revoke execute on function public.reservation_reminders() from public, anon, authenticated;

do $$ begin
  perform cron.unschedule('kombrio_rappel_reservations');
exception when others then null; end $$;
select cron.schedule('kombrio_rappel_reservations', '*/10 * * * *', 'select public.reservation_reminders()');

-- 10. Admin : toutes les demandes récentes ------------------------------------------------------------------------------
create or replace function public.admin_reservations(p_days int default 30) returns jsonb
language sql stable security definer set search_path = public as $$
  select case when not is_admin() then '[]'::jsonb else coalesce(jsonb_agg(jsonb_build_object('id', r.id, 'partner', p.name,
      'client', s.client, 'guide', g.name, 'by', r.by_kind, 'kind', r.kind, 'day', r.day, 'time', r.at_time, 'people', r.people,
      'status', r.status, 'note', r.note, 'proposal', r.proposal_pt, 'error', r.error, 'created_at', r.created_at)
      order by r.created_at desc), '[]'::jsonb) end
  from reservations r join partners p on p.id = r.partner_id join stays s on s.id = r.stay_id join guides g on g.id = r.guide_id
  where r.created_at > now() - make_interval(days => greatest(1, least(coalesce(p_days, 30), 365)))
$$;
grant execute on function public.admin_reservations(int) to authenticated;

insert into ledger (actor_kind, event, data) select 'system', 'script_154_installed', jsonb_build_object('script', '154')
  where not exists (select 1 from ledger where event = 'script_154_installed');

-- Résultat : cinq « oui ».
select 'Table des réservations' as controle, case when to_regclass('public.reservations') is not null then 'oui' else 'NON' end as resultat
union all select 'Client et guide peuvent demander', case when has_function_privilege('anon', 'public.reservation_request(text,uuid,date,text,int,text,text,text)', 'execute') then 'oui' else 'NON' end
union all select 'Numéro de réservation toujours caché', case when pg_get_functiondef('public.stay_bookable(text)'::regprocedure) not like '%''phone''%' then 'oui' else 'NON' end
union all select 'Fonction whatsapp autorisée', case when has_function_privilege('service_role', 'public.reservation_set(uuid,text[],text,jsonb)', 'execute') then 'oui' else 'NON' end
union all select 'Rappel toutes les 10 minutes', case when exists (select 1 from cron.job where jobname = 'kombrio_rappel_reservations') then 'oui' else 'NON' end;
