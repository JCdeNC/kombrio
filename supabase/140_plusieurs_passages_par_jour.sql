-- Kombrio · script 140 (09/12/2026, v217) : PLUSIEURS PASSAGES LE MÊME JOUR CHEZ LE MÊME ÉTABLISSEMENT (décision D3 de JC, 09/12).
-- À lancer APRÈS le 139. Rejouable sans danger. Aucun passage existant, aucun montant, aucun virement n'est modifié.
--
-- AVANT : deux règles se contredisaient.
--   · record_visit / record_bill : un 2e scan moins de revisit_hours (3 h par défaut) après le 1er = le même passage (doublon évité) ;
--   · index unique visits_one_per_day (script 063) : un seul passage par jour → au-delà de 3 h, le 2e passage
--     PLANTAIT à la caisse (erreur technique, rien d'enregistré). Ex. : déjeuner puis dîner au même restaurant.
-- APRÈS :
--   1. L'index unique est remplacé par un index simple : plusieurs passages le même jour sont possibles.
--   2. Moins de revisit_hours après le précédent : toujours le même passage (rien ne change).
--   3. Au-delà, le même jour : la caisse est AVERTIE (« déjà passé aujourd'hui à 13:05 : nouveau passage ? ») et doit confirmer
--      (p_force). « Non » → elle retrouve le passage de 13:05 pour y saisir l'addition.
--   4. À partir du 4e passage le même jour (même client, même établissement) : alerte interne dans l'Admin (Alertes).
-- Chaque passage garde son addition et sa commission (circuit inchangé). L'offre de bienvenue reste une seule fois par séjour.

-- 1. Index.
drop index if exists visits_one_per_day;
create index if not exists visits_same_day on visits (stay_id, partner_id, visit_day) where status <> 'cancelled' and parent_visit_id is null;

-- 2. Le passage précédent du même jour (le plus récent), s'il existe.
create or replace function public.visit_same_day_prev(p_stay uuid, p_partner uuid, p_day date) returns visits
language sql stable security definer set search_path = public as $$
  select * from visits where stay_id = p_stay and partner_id = p_partner and visit_day = p_day
    and status <> 'cancelled' and parent_visit_id is null order by at desc limit 1
$$;
revoke execute on function public.visit_same_day_prev(uuid, uuid, date) from public, anon, authenticated;

-- Réponse « déjà passé aujourd'hui » pour la caisse.
create or replace function public.visit_same_day_reply(v visits, p_tz text) returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object('ok', false, 'reason', 'same_day', 'visit_id', v.id, 'num', v.num,
    'time', to_char(v.at at time zone p_tz, 'HH24:MI'),
    'n', (select count(*) from visits where stay_id = v.stay_id and partner_id = v.partner_id and visit_day = v.visit_day
            and status <> 'cancelled' and parent_visit_id is null))
$$;
revoke execute on function public.visit_same_day_reply(visits, text) from public, anon, authenticated;

-- Après l'enregistrement d'un nouveau passage confirmé : journal, et alerte interne à partir du 4e passage du jour.
create or replace function public.visit_same_day_after(p_visit uuid, p_kind text, p_staff uuid) returns void
language plpgsql security definer set search_path = public as $$
declare v visits; n int; s stays; p partners; g guides;
begin
  select * into v from visits where id = p_visit;
  if not found then return; end if;
  select count(*) into n from visits where stay_id = v.stay_id and partner_id = v.partner_id and visit_day = v.visit_day
    and status <> 'cancelled' and parent_visit_id is null;
  if n < 2 then return; end if;
  perform log_event(p_kind, 'visit_same_day_confirmed', v.id, null, null, jsonb_build_object('n', n, 'staff', p_staff));
  if n >= 4 then
    select * into s from stays where id = v.stay_id;
    select * into p from partners where id = v.partner_id;
    select * into g from guides where id = v.guide_id;
    if alert_quota_ok('partner', p.id) then
      insert into alerts (author_kind, partner_id, guide_id, visit_id, topic, message)
      values ('partner', p.id, v.guide_id, v.id, 'conduct', left(format('%se passage aujourd''hui du même client (%s, guide %s) chez %s : à vérifier (enregistré automatiquement).',
              n, coalesce(s.client, '?'), coalesce(g.code, g.name, '?'), p.name), 1000));
    end if;
  end if;
end $$;
revoke execute on function public.visit_same_day_after(uuid, text, uuid) from public, anon, authenticated;

-- 3. Scan du QR du client (record_visit) : 3e paramètre p_force (confirmation de la caisse).
drop function if exists public.record_visit(text, text);
create or replace function public.record_visit(p_stay_token text, p_partner_token text, p_force boolean default false) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  a record; s stays; g guides; p partners; c cities; v visits; had_offer boolean; today date; kind text;
begin
  select * into a from partner_access(p_partner_token);
  select * into p from partners where id = a.partner_id and status = 'active';
  if not found then return jsonb_build_object('ok', false, 'reason', 'partner'); end if;
  kind := a.kind;
  if kind = 'staff' and (select count(*) from visits where staff_id = a.staff_id and at > now() - interval '1 hour') >= 60 then
    return jsonb_build_object('ok', false, 'reason', 'quota'); end if;
  select * into s from stays where token = p_stay_token;
  if not found then return jsonb_build_object('ok', false, 'reason', 'unknown'); end if;
  select * into g from guides where id = s.guide_id;
  select * into c from cities where id = p.city_id;
  today := (now() at time zone c.timezone)::date;
  if today > s.end_day and not stay_loyal_ok(s.id, p.id, today) then return jsonb_build_object('ok', false, 'reason', 'expired'); end if;
  if today < s.start_day then return jsonb_build_object('ok', false, 'reason', 'notyet'); end if;
  if g.status <> 'validated' then return jsonb_build_object('ok', false, 'reason', 'guide'); end if;
  if kind = 'staff' then update partner_staff set last_seen = now() where id = a.staff_id; end if;
  -- Deux scans presque simultanés (deux téléphones) : un seul passage.
  perform pg_advisory_xact_lock(hashtext(s.id::text || p.id::text));
  select * into v from visits
  where stay_id = s.id and partner_id = p.id and status <> 'cancelled'
    and at > now() - make_interval(hours => p.revisit_hours)
  order by at desc limit 1;
  if found then
    perform log_event(kind, 'visit_duplicate_blocked', v.id, null, null, jsonb_build_object('staff', a.staff_id));
    return jsonb_build_object('ok', true, 'visit_id', v.id, 'duplicate', true);
  end if;
  -- v217 (D3) : déjà passé plus tôt aujourd'hui → la caisse confirme qu'il s'agit bien d'un nouveau passage.
  if not coalesce(p_force, false) then
    v := visit_same_day_prev(s.id, p.id, today);
    if v.id is not null then return visit_same_day_reply(v, c.timezone); end if;
  end if;
  had_offer := exists (select 1 from visits where stay_id = s.id and partner_id = p.id and offer_given);
  insert into visits (stay_id, partner_id, guide_id, people, people_served, visit_day, offer_given, commission_rate, platform_share, staff_id)
  values (s.id, p.id, s.guide_id, s.people, s.people, today, nullif(p.offer, '') is not null and not had_offer,
          p.commission_rate, case when g.weekly_payout then 0.25 else c.platform_share end, a.staff_id)
  returning * into v;
  perform log_event(kind, 'visit_recorded', v.id, null, null,
    jsonb_build_object('num', v.num, 'people', v.people, 'rate', v.commission_rate, 'platform_share', v.platform_share, 'staff', a.staff_id));
  perform visit_same_day_after(v.id, kind, a.staff_id);
  return jsonb_build_object('ok', true, 'visit_id', v.id, 'duplicate', false);
end $$;
revoke execute on function public.record_visit(text, text, boolean) from public;
grant execute on function public.record_visit(text, text, boolean) to anon, authenticated;

-- 4. Saisie à la caisse (record_bill) : même règle. Modification ciblée du texte en vigueur (méthode des scripts 132 et 137),
--    pour ne rien changer d'autre dans cette fonction. p_force (déjà là pour la vente directe en double) vaut confirmation.
do $$ declare src text; a1 text; b1 text; a2 text; b2 text;
begin
  src := pg_get_functiondef('public.record_bill(text,text,text,bigint,integer,text,text,text,bigint,boolean)'::regprocedure);
  if src like '%visit_same_day_prev%' then return; end if;   -- déjà fait
  a1 := E'      had_offer := exists (select 1 from visits where stay_id = s.id and partner_id = p.id and offer_given);\n      ppl := coalesce(p_people, s.people);';
  b1 := E'      -- v217 (D3) : déjà passé plus tôt aujourd''hui → la caisse confirme qu''il s''agit bien d''un nouveau passage.\n'
     || E'      if not coalesce(p_force, false) then\n'
     || E'        v := visit_same_day_prev(s.id, p.id, today);\n'
     || E'        if v.id is not null then return visit_same_day_reply(v, c.timezone); end if;\n'
     || E'      end if;\n' || a1;
  a2 := E'              case when gr.guide_id is not null then 2 else 1 end, gr.guide_id is not null)\n      returning * into v;\n    end if;';
  b2 := E'              case when gr.guide_id is not null then 2 else 1 end, gr.guide_id is not null)\n      returning * into v;\n'
     || E'      perform visit_same_day_after(v.id, a.kind, a.staff_id);\n    end if;';
  if (length(src) - length(replace(src, a1, ''))) / length(a1) <> 1 or (length(src) - length(replace(src, a2, ''))) / length(a2) <> 1 then
    raise exception 'record_bill : texte inattendu, script arrêté (rien n''est changé)';
  end if;
  execute replace(replace(src, a1, b1), a2, b2);
end $$;

-- Contrôle : doit afficher true | true | true | false.
select to_regprocedure('public.record_visit(text,text,boolean)') is not null as scan_confirme,
       pg_get_functiondef('public.record_bill(text,text,text,bigint,integer,text,text,text,bigint,boolean)'::regprocedure) like '%visit_same_day_prev%' as caisse_confirme,
       to_regclass('public.visits_same_day') is not null as index_simple,
       to_regclass('public.visits_one_per_day') is not null as index_unique_encore_la;
