-- Kombrio · script 094 (02/12/2026, v160, décision de JC) : 30 JOURS SANS FRAIS DE GESTION (« Parceiros Fundadores »).
-- Rejouable sans danger. À lancer après le 093.
--   - La gratuité porte sur les frais Kombrio de 5 % seulement (guide présent et primes de campagne).
--     La commission du guide reste due. Client avec QR (80/20), agences et TC : rien ne change.
--   - Elle part de la 1re commission valide de l'établissement et dure 30 jours (jour de la 1re commission compris).
--   - À activer dans les 60 jours ; 100 places ; un même CNPJ n'en profite qu'une fois.
--   - Rappel par e-mail 7 jours avant la fin (modèle d'e-mail existant). La fin peut être changée à la main par l'admin.
--   - Tout est réglable dans Admin › Parceiros. L'offre est FERMÉE au départ : rien ne change tant que l'admin ne l'ouvre pas.

-- 1. Réglages et dates -------------------------------------------------------------------------------------------------
alter table admin_settings add column if not exists trial_open boolean not null default false;
alter table admin_settings add column if not exists trial_from date;
alter table admin_settings add column if not exists trial_days int not null default 30;
alter table admin_settings add column if not exists trial_activation_days int not null default 60;
alter table admin_settings add column if not exists trial_max int not null default 100;
alter table admin_settings drop constraint if exists admin_settings_trial_chk;
alter table admin_settings add constraint admin_settings_trial_chk
  check (trial_days between 1 and 365 and trial_activation_days between 1 and 365 and trial_max between 0 and 100000);
alter table partners add column if not exists trial_start date;
alter table partners add column if not exists trial_until date;

-- 2. Dernier jour pour activer (null = pas d'offre pour cet établissement) -----------------------------------------------
create or replace function public.trial_activate_by(p partners) returns date
language sql stable security definer set search_path = public as $$
  select case when s.trial_open and p.status = 'active' and p.trial_start is null and p.trial_until is null
    then greatest((coalesce(p.validated_at, p.created_at) at time zone 'America/Sao_Paulo')::date, coalesce(s.trial_from, current_date)) + s.trial_activation_days
    end from admin_settings s where s.id = 1
$$;
revoke execute on function public.trial_activate_by(partners) from public, anon, authenticated;

create or replace function public.trial_eligible(p partners, p_day date) returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce(p_day <= trial_activate_by(p), false)
     and (select count(*) from partners x where x.trial_start is not null) < (select trial_max from admin_settings where id = 1)
     and not exists (select 1 from partners x where x.id <> p.id and x.trial_start is not null and nullif(x.tax_id, '') is not null
                       and regexp_replace(x.tax_id, '\D', '', 'g') = regexp_replace(coalesce(p.tax_id, ''), '\D', '', 'g'))
$$;
revoke execute on function public.trial_eligible(partners, date) from public, anon, authenticated;

-- Un passage est-il dans la période gratuite ? (jour local du passage, dernier jour compris)
create or replace function public.trial_free(p_partner uuid, p_at timestamptz) returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce((select (p_at at time zone c.timezone)::date <= p.trial_until from partners p join cities c on c.id = p.city_id where p.id = p_partner), false)
$$;
revoke execute on function public.trial_free(uuid, timestamptz) from public, anon, authenticated;

-- 3. Départ : première commission valide ----------------------------------------------------------------------------------
--    « visits_ga… » : après les présences (visits_guide_present), avant le calcul des frais (visits_mode_fee).
create or replace function public.visit_trial_start() returns trigger
language plpgsql security definer set search_path = public as $$
declare p partners; s admin_settings; tz text; today date; d date;
begin
  if new.status <> 'declared' or coalesce(new.declared_cents, 0) <= 0 or coalesce(new.no_commission, false) then return new; end if;
  if tg_op = 'UPDATE' and old.status = 'declared' and old.declared_cents is not distinct from new.declared_cents then return new; end if;
  select * into s from admin_settings where id = 1;
  if not coalesce(s.trial_open, false) then return new; end if;
  select * into p from partners where id = new.partner_id;
  if p.trial_start is not null or p.trial_until is not null then return new; end if;
  perform pg_advisory_xact_lock(hashtext('kombrio_trial'));
  select * into p from partners where id = new.partner_id;
  if p.trial_start is not null then return new; end if;
  select c.timezone into tz from cities c where c.id = p.city_id;
  today := (now() at time zone coalesce(tz, 'America/Sao_Paulo'))::date;
  if not trial_eligible(p, today) then return new; end if;
  -- Jour de la vente (un relevé du mois passé commence à sa 1re vente), jamais plus de 31 jours en arrière.
  d := least(greatest((new.at at time zone coalesce(tz, 'America/Sao_Paulo'))::date, today - 31), today);
  update partners set trial_start = d, trial_until = d + s.trial_days - 1 where id = p.id;
  perform log_event('system', 'trial_started', new.id, null, null, jsonb_build_object('partner', p.id, 'start', d, 'until', d + s.trial_days - 1));
  return new;
end $$;
revoke execute on function public.visit_trial_start() from public, anon, authenticated;
drop trigger if exists visits_h_trial on visits;
create trigger visits_h_trial before insert or update on visits for each row execute function public.visit_trial_start();

-- 4. Frais à 0 pendant la période ------------------------------------------------------------------------------------------
do $$ declare src text; a text; begin
  src := pg_get_functiondef('public.mode2_fee(uuid, uuid, bigint, timestamptz)'::regprocedure);
  if src not like '%trial_free%' then
    a := 'cap := coalesce(p.mode2_fee_cap_cents, s.mode2_fee_cap_cents, 9900);';
    if src not like '%' || a || '%' then raise exception 'mode2_fee : texte attendu introuvable, script arrêté'; end if;
    execute replace(src, a, 'if trial_free(p_partner, p_at) then rate := 0; fee := 0; return; end if;   -- v160
  ' || a);
  end if;
  src := pg_get_functiondef('public.visit_mode_fee()'::regprocedure);
  if src not like '%trial_free%' then
    a := 'new.fee_cents := round(coalesce(new.declared_cents, 0) * coalesce(new.fee_rate, 0))::bigint;';
    if src not like '%' || a || '%' then raise exception 'visit_mode_fee : texte attendu introuvable, script arrêté'; end if;
    execute replace(src, a, 'if tg_op = ''INSERT'' and trial_free(new.partner_id, new.at) then new.fee_rate := 0; end if;   -- v160
    ' || a);
  end if;
end $$;

-- 5. Ce que l'établissement voit ---------------------------------------------------------------------------------------------
create or replace function public.partner_trial(p_partner uuid) returns jsonb
language sql stable security definer set search_path = public as $$
  select case
    when p.trial_until is not null then jsonb_build_object('state', case when today.d <= p.trial_until then 'active' else 'ended' end,
      'start', p.trial_start, 'until', p.trial_until, 'left', greatest(p.trial_until - today.d + 1, 0))
    when trial_eligible(p, today.d) then jsonb_build_object('state', 'waiting', 'days', s.trial_days, 'activate_by', trial_activate_by(p))
    end
  from partners p join cities c on c.id = p.city_id join admin_settings s on s.id = 1,
       lateral (select (now() at time zone c.timezone)::date as d) today
  where p.id = p_partner
$$;
revoke execute on function public.partner_trial(uuid) from public, anon, authenticated;

do $$ declare src text; a text := '''general_rate'', '; begin
  src := pg_get_functiondef('public.partner_mode2_terms(uuid)'::regprocedure);
  if src not like '%partner_trial%' then
    if src not like '%' || a || '%' then raise exception 'partner_mode2_terms : texte attendu introuvable, script arrêté'; end if;
    execute replace(src, a, '''trial'', partner_trial(p.id), ' || a);
  end if;
end $$;

-- 6. Admin -------------------------------------------------------------------------------------------------------------------
create or replace function public.admin_set_trial(p_open boolean, p_days int, p_activation int, p_max int) returns boolean
language plpgsql security definer set search_path = public as $$
declare old admin_settings;
begin
  if not is_admin() then raise exception 'réservé à l''administrateur'; end if;
  if p_open is null or p_days is null or p_days not between 1 and 365 or p_activation is null or p_activation not between 1 and 365
     or p_max is null or p_max not between 0 and 100000 then return false; end if;
  select * into old from admin_settings where id = 1;
  update admin_settings set trial_open = p_open, trial_days = p_days, trial_activation_days = p_activation, trial_max = p_max, updated_at = now(),
         trial_from = case when p_open and (not old.trial_open or old.trial_from is null) then (now() at time zone 'America/Sao_Paulo')::date else old.trial_from end
  where id = 1;
  perform log_event('admin', 'trial_settings_set', null, null, null, jsonb_build_object('open', p_open, 'days', p_days, 'activation', p_activation, 'max', p_max));
  return true;
end $$;
revoke execute on function public.admin_set_trial(boolean, int, int, int) from public, anon;
grant execute on function public.admin_set_trial(boolean, int, int, int) to authenticated;

-- 7. Rappel 7 jours avant la fin (une fois par date de fin) -------------------------------------------------------------------
create or replace function public.trial_reminder() returns int
language plpgsql security definer set search_path = public as $$
declare p record; n int := 0; today date := (now() at time zone 'America/Sao_Paulo')::date; tr text; cap text; fr boolean;
begin
  for p in select pa.*, coalesce(pa.mode2_fee_cap_cents, s.mode2_fee_cap_cents) as cap_c, s.mode2_fee_rate as rate_g
           from partners pa join admin_settings s on s.id = 1
           where pa.status = 'active' and pa.trial_until between today and today + 7 loop
    continue when exists (select 1 from mail_outbox m where m.kind = 'broadcast' and m.payload->>'trial_partner' = p.id::text
                            and m.payload->>'trial_until' = p.trial_until::text);
    fr := p.lang = 'fr';
    tr := replace(rtrim(rtrim((round(p.rate_g * 100, 2))::text, '0'), '.'), '.', ',');
    cap := replace(to_char(p.cap_c / 100.0, 'FM999990.00'), '.', ',');
    perform queue_mail('broadcast', p.manager_email, jsonb_build_object(
      'trial_partner', p.id, 'trial_until', p.trial_until, 'lang', case when fr then 'fr' else 'pt' end, 'level', 'important', 'name', coalesce(p.manager_name, p.name),
      'app', 'partner', 'link', 'https://app.kombrio.com.br/partner/',
      'title', case when fr then 'Votre période sans frais se termine le ' else 'Seu período sem taxa termina em ' end || to_char(p.trial_until, 'DD/MM/YYYY'),
      'body', case when fr then
        'Jusqu''à cette date, vous ne payez aucuns frais de gestion Kombrio pour ' || p.name || '. Ensuite, quand le guide est présent, les frais sont de ' || tr
        || ' % de la commission, plafonnés à R$ ' || cap || ' par mois pour cet établissement. Client seul avec QR : rien ne change. Sans frais d''adhésion et sans engagement.'
      else
        'Até esta data, você não paga nenhuma taxa de gestão Kombrio em ' || p.name || '. Depois, quando o guia está presente, a taxa é de ' || tr
        || ' % da comissão, com teto de R$ ' || cap || ' por mês para este estabelecimento. Cliente sozinho com QR: nada muda. Sem taxa de adesão e sem fidelidade.' end));
    n := n + 1;
  end loop;
  return n;
end $$;
revoke execute on function public.trial_reminder() from public, anon, authenticated;
do $$ begin
  perform cron.unschedule(jobid) from cron.job where jobname = 'kombrio_fin_gratuite';
  perform cron.schedule('kombrio_fin_gratuite', '15 12 * * *', 'select public.trial_reminder()');   -- 9 h 15 à Rio
exception when others then raise notice 'pg_cron indisponible : rappel de fin de gratuité non programmé';
end $$;

insert into ledger (actor_kind, event, data) select 'system', 'v160_installed', jsonb_build_object('script', '094')
where not exists (select 1 from ledger where event = 'v160_installed');

-- Résultat : les cinq lignes doivent dire « oui » ; l'offre doit être « fermée » au premier lancement.
select 'Réglages de la gratuité' as controle, case when exists (select 1 from information_schema.columns where table_name = 'admin_settings' and column_name = 'trial_open') then 'oui' else 'NON' end as resultat
union all select 'Départ à la 1re commission', case when exists (select 1 from pg_trigger where tgname = 'visits_h_trial') then 'oui' else 'NON' end
union all select 'Frais à 0 pendant la période', case when pg_get_functiondef('public.mode2_fee(uuid, uuid, bigint, timestamptz)'::regprocedure) like '%trial_free%'
  and pg_get_functiondef('public.visit_mode_fee()'::regprocedure) like '%trial_free%' then 'oui' else 'NON' end
union all select 'Visible par l''établissement', case when pg_get_functiondef('public.partner_mode2_terms(uuid)'::regprocedure) like '%partner_trial%' then 'oui' else 'NON' end
union all select 'Rappel programmé', case when to_regclass('cron.job') is not null and
  query_to_xml('select jobname from cron.job where jobname = ''kombrio_fin_gratuite''', false, true, '')::text like '%kombrio_fin_gratuite%' then 'oui' else 'NON' end
union all select 'Offre', case when (select trial_open from admin_settings where id = 1) then 'ouverte' else 'fermée' end;
