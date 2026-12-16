-- 156 · v248 : « POSER UNE QUESTION » À UN ÉTABLISSEMENT PAR WHATSAPP (lot 4 de la fiche partenaire, 16/12/2026).
--   • Le client (sur son lien) ou le guide (fiche du client) écrit une question dans sa langue à un établissement qui prend
--     les réservations par Kombrio (même liste que stay_bookable : actif, numéro de réservation, « faut-il réserver ? » ≠ non).
--   • La fonction « whatsapp » traduit la question en portugais et l'envoie depuis Kombrio Reservas. Le restaurateur répond
--     par un simple message ; la réponse est traduite dans la langue de la personne et s'affiche sur le lien et chez le guide.
--   • Le guide reçoit une notification push à chaque réponse. Le numéro de l'établissement n'est jamais montré.
-- À lancer après le 155. Relançable sans effet de bord.

-- 1. Table ------------------------------------------------------------------------------------------------------------
create table if not exists partner_questions (
  id           uuid primary key default gen_random_uuid(),
  stay_id      uuid not null references stays on delete cascade,
  partner_id   uuid not null references partners,
  guide_id     uuid not null references guides,
  by_kind      text not null check (by_kind in ('client', 'guide')),
  client_lang  text not null default 'pt' check (client_lang in ('pt', 'fr', 'en', 'es', 'de')),
  question     text not null check (char_length(question) between 2 and 500),   -- texte original
  question_pt  text,                                                              -- sa traduction en portugais
  status       text not null default 'new' check (status in ('new', 'sent', 'answered', 'failed')),
  wa_phone     text,
  wa_out       text,
  answer_pt    text,                                                              -- réponse du restaurateur (original)
  answer_tr    text,                                                              -- sa traduction
  error        text,
  created_at   timestamptz not null default now(),
  sent_at      timestamptz,
  answered_at  timestamptz,
  updated_at   timestamptz not null default now()
);
create index if not exists partner_questions_stay on partner_questions (stay_id, created_at desc);
create index if not exists partner_questions_wa on partner_questions (wa_out);
create index if not exists partner_questions_phone on partner_questions (wa_phone, status, sent_at desc);
alter table partner_questions enable row level security;
revoke all on partner_questions from anon, authenticated;

-- 2. Réveiller la fonction « whatsapp » ---------------------------------------------------------------------------------
create or replace function public.question_wake(p_id uuid) returns void
language plpgsql security definer set search_path = public as $$
begin
  perform net.http_post(
    url := 'https://pdgmmucyzixfxzmrtwhh.supabase.co/functions/v1/whatsapp',
    body := jsonb_build_object('question', p_id),
    headers := jsonb_build_object('Content-Type', 'application/json', 'apikey', 'sb_publishable_xAkmmV2JSogQ7F45fp9OAQ_gqGhd6cb'));
exception when others then null;
end $$;
revoke execute on function public.question_wake(uuid) from public, anon, authenticated;

-- 3. Poser une question (client par son lien, ou guide connecté) ----------------------------------------------------------
create or replace function public.question_ask(p_token text, p_partner uuid, p_text text, p_lang text default 'pt', p_by text default 'client')
returns jsonb language plpgsql security definer set search_path = public as $$
declare s stays; g guides; c cities; p partners; q partner_questions; v text := nullif(trim(coalesce(p_text, '')), '');
begin
  select * into s from stays where token = p_token;
  if not found or s.archived_at is not null then return jsonb_build_object('ok', false, 'reason', 'stay'); end if;
  select * into g from guides where id = s.guide_id;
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
  -- Une question sans réponse à la fois par lieu (pendant 24 h) ; au plus 10 questions par séjour et par jour.
  if exists (select 1 from partner_questions where stay_id = s.id and partner_id = p.id and status in ('new', 'sent')
             and created_at > now() - interval '1 day') then
    return jsonb_build_object('ok', false, 'reason', 'pending');
  end if;
  if (select count(*) from partner_questions where stay_id = s.id and created_at > now() - interval '1 day') >= 10 then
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

-- 4. Les questions d'un séjour (lien client et app guide) -----------------------------------------------------------------
create or replace function public.stay_questions(p_token text) returns jsonb
language sql stable security definer set search_path = public as $$
  select coalesce(jsonb_agg(jsonb_build_object('id', q.id, 'partner_id', q.partner_id, 'partner', p.name, 'by', q.by_kind,
      'question', q.question, 'status', q.status, 'answer', coalesce(q.answer_tr, q.answer_pt), 'answer_pt', q.answer_pt,
      'lang', q.client_lang, 'created_at', q.created_at, 'answered_at', q.answered_at) order by q.created_at desc), '[]'::jsonb)
  from stays s join partner_questions q on q.stay_id = s.id join partners p on p.id = q.partner_id
  where s.token = p_token
$$;
grant execute on function public.stay_questions(text) to anon, authenticated;

-- 5. Notification push au guide quand l'établissement répond (dans sa langue) ----------------------------------------------
create or replace function public.question_push(p_id uuid) returns void
language plpgsql security definer set search_path = public as $$
declare q partner_questions; g guides; s stays; p partners; l text; head text;
begin
  select * into q from partner_questions where id = p_id;
  if not found or q.status not in ('answered', 'failed') then return; end if;
  select * into g from guides where id = q.guide_id;
  select * into s from stays where id = q.stay_id;
  select * into p from partners where id = q.partner_id;
  l := coalesce(nullif(g.lang, ''), 'pt');
  head := case when q.status = 'answered' then
      case l when 'fr' then '💬 Réponse de ' when 'en' then '💬 Answer from ' when 'es' then '💬 Respuesta de ' when 'de' then '💬 Antwort von ' else '💬 Resposta de ' end || p.name
    else case l when 'fr' then '⚠️ Question non envoyée' when 'en' then '⚠️ Question not sent' when 'es' then '⚠️ Pregunta no enviada' when 'de' then '⚠️ Frage nicht gesendet' else '⚠️ Pergunta não enviada' end end;
  perform queue_push(q.guide_id, head, s.client || ' · « ' || left(coalesce(q.answer_pt, q.question), 100) || ' »',
    'https://app.kombrio.com.br/guide/#/sejour/' || s.id);
exception when others then null;
end $$;
revoke execute on function public.question_push(uuid) from public, anon, authenticated;

-- 6. Pour la fonction « whatsapp » (clé de service seulement) -------------------------------------------------------------
create or replace function public.question_for_wa(p_id uuid) returns jsonb
language sql stable security definer set search_path = public as $$
  select to_jsonb(q) || jsonb_build_object('partner', p.name, 'client', s.client, 'guide', coalesce(g.badge_name, g.name))
  from partner_questions q join partners p on p.id = q.partner_id join stays s on s.id = q.stay_id join guides g on g.id = q.guide_id
  where q.id = p_id
$$;
revoke execute on function public.question_for_wa(uuid) from public, anon, authenticated;
grant execute on function public.question_for_wa(uuid) to service_role;

-- La question à laquelle répond un message : celle du message cité (réponse WhatsApp « Responder »), sinon, si p_last,
-- la dernière question envoyée à ce numéro depuis moins de 3 jours.
create or replace function public.question_find_wa(p_wa text, p_phone text, p_last boolean default false) returns uuid
language sql stable security definer set search_path = public as $$
  select coalesce(
    (select id from partner_questions where p_wa is not null and wa_out = p_wa limit 1),
    (select id from partner_questions where p_last and wa_phone = p_phone and status in ('sent', 'answered')
       and sent_at > now() - interval '3 days' order by sent_at desc limit 1))
$$;
revoke execute on function public.question_find_wa(text, text, boolean) from public, anon, authenticated;
grant execute on function public.question_find_wa(text, text, boolean) to service_role;

-- Enregistrer un changement : envoi (new → sent / failed), réponse (sent / answered → answered ; une 2e réponse s'ajoute).
create or replace function public.question_set(p_id uuid, p_from text[], p_status text, p_data jsonb default '{}'::jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare q partner_questions; ans text := p_data->>'answer_pt'; tr text := p_data->>'answer_tr';
begin
  update partner_questions set status = p_status, updated_at = now(),
    wa_out      = coalesce(p_data->>'wa_out', wa_out),
    question_pt = coalesce(p_data->>'question_pt', question_pt),
    error       = coalesce(p_data->>'error', error),
    answer_pt   = case when ans is null then answer_pt else left(coalesce(answer_pt || E'\n', '') || ans, 2000) end,
    answer_tr   = case when ans is null then answer_tr
                       when tr is null and answer_tr is null then null
                       else left(coalesce(coalesce(answer_tr, answer_pt) || E'\n', '') || coalesce(tr, ans), 2000) end,
    sent_at     = case when p_status = 'sent' then now() else sent_at end,
    answered_at = case when p_status = 'answered' then now() else answered_at end
    where id = p_id and status = any(p_from)
    returning * into q;
  if not found then return jsonb_build_object('ok', false, 'status', (select status from partner_questions where id = p_id)); end if;
  perform log_event('system', 'question_' || p_status, null, null, null, jsonb_build_object('question', q.id));
  perform question_push(q.id);
  return jsonb_build_object('ok', true, 'status', q.status);
end $$;
revoke execute on function public.question_set(uuid, text[], text, jsonb) from public, anon, authenticated;
grant execute on function public.question_set(uuid, text[], text, jsonb) to service_role;

insert into ledger (actor_kind, event, data) select 'system', 'script_156_installed', jsonb_build_object('script', '156')
  where not exists (select 1 from ledger where event = 'script_156_installed');

-- Résultat : quatre « oui ».
select 'Table des questions' as controle, case when to_regclass('public.partner_questions') is not null then 'oui' else 'NON' end as resultat
union all select 'Client et guide peuvent demander', case when has_function_privilege('anon', 'public.question_ask(text,uuid,text,text,text)', 'execute') then 'oui' else 'NON' end
union all select 'Numéro toujours caché', case when pg_get_functiondef('public.stay_questions(text)'::regprocedure) not like '%phone%' then 'oui' else 'NON' end
union all select 'Fonction whatsapp autorisée', case when has_function_privilege('service_role', 'public.question_set(uuid,text[],text,jsonb)', 'execute') then 'oui' else 'NON' end;
