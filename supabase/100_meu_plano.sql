-- Kombrio · script 100 (02/12/2026, v167, décisions de JC) : « MEU PLANO » ET ÉCRAN DE CHOIX (étape 3).
-- Rejouable sans danger. À lancer après le 099. FERMÉ au départ : rien ne change pour les partenaires tant que l'admin n'ouvre pas.
--   - Le gérant choisit Essencial ou Profissional ; le responsável d'un groupe peut prendre Business (lojas propres).
--   - Monter d'offre : tout de suite. Descendre : à la fin du mois. Choisir pendant les 30 jours ne fait rien perdre (payé ensuite).
--   - À la fin des 30 jours (ou sans période gratuite) : le gérant doit choisir avant d'entrer ; l'équipe continue à scanner.
--   - Rien n'est bloqué ni facturé à cette étape.

alter table admin_settings add column if not exists plans_open boolean not null default false;
alter table plan_subscriptions add column if not exists billing_from date;
alter table plan_subscriptions add column if not exists next_plan text references plans;
alter table plan_subscriptions add column if not exists next_on date;
alter table plan_subscriptions add column if not exists chosen_by text;

create or replace function public.partner_must_choose(p_partner uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select s.plans_open and p.status = 'active' and partner_plan(p.id) is null and coalesce(partner_trial(p.id)->>'state', 'ended') = 'ended'
  from partners p join admin_settings s on s.id = 1 where p.id = p_partner
$$;
revoke execute on function public.partner_must_choose(uuid) from public, anon, authenticated;

do $$ declare src text; a text := '''trial'', partner_trial(p.id), '; begin
  src := pg_get_functiondef('public.partner_mode2_terms(uuid)'::regprocedure);
  if src not like '%partner_must_choose%' then
    if src not like '%' || a || '%' then raise exception 'partner_mode2_terms : texte attendu introuvable, script arrêté'; end if;
    execute replace(src, a, a || '''plan'', jsonb_build_object(''open'', s.plans_open, ''must'', partner_must_choose(p.id), ''current'', partner_plan(p.id)), ');
  end if;
end $$;

-- Page « Meu plano » (gérant).
create or replace function public.partner_plans(p_manager_token text) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare p partners; g partner_groups; n int; cur plan_subscriptions; s admin_settings; own boolean;
begin
  select * into p from partners where p_manager_token is not null and manager_token = p_manager_token and status in ('active', 'paused');
  if not found then return null; end if;
  select * into s from admin_settings where id = 1;
  if not s.plans_open then return jsonb_build_object('open', false); end if;
  own := p.group_id is not null and p.ownership = 'own';
  if own then
    select * into g from partner_groups where id = p.group_id;
    select count(*) into n from partners where group_id = g.id and ownership = 'own' and status in ('active', 'paused');
    select * into cur from plan_subscriptions where group_id = g.id and ended_at is null;
  end if;
  if cur.id is null then select * into cur from plan_subscriptions where partner_id = p.id and ended_at is null; end if;
  return jsonb_build_object('open', true, 'must', partner_must_choose(p.id), 'trial', partner_trial(p.id),
    'group', case when own then jsonb_build_object('name', g.name, 'owner', g.owner_partner_id = p.id, 'shops', n) end,
    'current', case when cur.id is not null then jsonb_build_object('plan', cur.plan, 'price_cents', cur.price_cents, 'included', cur.included_shops, 'extra_cents', cur.extra_shop_cents,
      'via', case when cur.group_id is not null then 'group' else 'partner' end, 'since', cur.started_at, 'billing_from', cur.billing_from, 'next_plan', cur.next_plan, 'next_on', cur.next_on) end,
    'plans', (select jsonb_agg(jsonb_build_object('code', x.code, 'price_cents', x.price_cents, 'included', x.included_shops, 'extra_cents', x.extra_shop_cents, 'features', x.features) order by x.position) from plans x));
end $$;
grant execute on function public.partner_plans(text) to anon, authenticated;

-- Choisir. Renvoie ce qui va se passer : now (tout de suite), later (fin du mois), kept (annule un changement prévu).
create or replace function public.partner_choose_plan(p_manager_token text, p_code text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare p partners; g partner_groups; pl plans; cur plan_subscriptions; s admin_settings; today date; bill date; eom date; own boolean; is_owner boolean; gsub plan_subscriptions; tgt_group boolean;
begin
  select * into p from partners where p_manager_token is not null and manager_token = p_manager_token and status in ('active', 'paused');
  if not found then return jsonb_build_object('ok', false, 'reason', 'partner'); end if;
  select * into s from admin_settings where id = 1;
  if not s.plans_open then return jsonb_build_object('ok', false, 'reason', 'closed'); end if;
  select * into pl from plans where code = p_code;
  if not found then return jsonb_build_object('ok', false, 'reason', 'plan'); end if;
  select (now() at time zone c.timezone)::date into today from cities c where c.id = p.city_id;
  eom := (date_trunc('month', today) + interval '1 month')::date;
  own := p.group_id is not null and p.ownership = 'own';
  if own then
    select * into g from partner_groups where id = p.group_id; is_owner := g.owner_partner_id = p.id;
    select * into gsub from plan_subscriptions where group_id = g.id and ended_at is null;
  end if;
  if gsub.id is not null and not coalesce(is_owner, false) then return jsonb_build_object('ok', false, 'reason', 'owner'); end if;
  if p_code = 'business' and not coalesce(is_owner, false) then return jsonb_build_object('ok', false, 'reason', 'group'); end if;
  tgt_group := p_code = 'business' or gsub.id is not null;
  perform pg_advisory_xact_lock(hashtext('plan' || case when tgt_group then p.group_id else p.id end::text));
  if tgt_group then cur := gsub; else select * into cur from plan_subscriptions where partner_id = p.id and ended_at is null; end if;

  if cur.id is not null and cur.plan = p_code then
    if cur.next_on is null then return jsonb_build_object('ok', true, 'when', 'same'); end if;
    update plan_subscriptions set next_plan = null, next_on = null where id = cur.id;
    perform log_event('manager', 'plan_change_cancelled', null, null, null, jsonb_build_object('partner', p.id, 'plan', cur.plan));
    return jsonb_build_object('ok', true, 'when', 'kept');
  end if;
  -- Descendre : à la fin du mois (le groupe qui quitte Business : chaque loja choisira).
  if cur.id is not null and pl.position < (select position from plans where code = cur.plan) then
    update plan_subscriptions set next_plan = case when cur.group_id is null then p_code end, next_on = eom where id = cur.id;
    perform log_event('manager', 'plan_change_planned', null, null, null, jsonb_build_object('partner', p.id, 'group', cur.group_id, 'from', cur.plan, 'to', p_code, 'on', eom));
    return jsonb_build_object('ok', true, 'when', 'later', 'on', eom);
  end if;
  -- Prendre ou monter : tout de suite, payé après la période gratuite s'il y en a une.
  bill := greatest(today, coalesce(p.trial_until + 1, today));
  update plan_subscriptions set ended_at = now() where id = cur.id;
  if tgt_group and cur.id is null then   -- Business remplace les offres de chaque loja propre
    update plan_subscriptions x set ended_at = now() from partners q where x.partner_id = q.id and x.ended_at is null and q.group_id = p.group_id and q.ownership = 'own';
  end if;
  insert into plan_subscriptions (partner_id, group_id, plan, price_cents, included_shops, extra_shop_cents, billing_from, chosen_by)
  values (case when not tgt_group then p.id end, case when tgt_group then p.group_id end, pl.code, pl.price_cents, pl.included_shops, pl.extra_shop_cents, bill, 'manager');
  perform log_event('manager', 'plan_chosen', null, null, null, jsonb_build_object('partner', p.id, 'group', case when tgt_group then p.group_id end, 'from', cur.plan, 'to', pl.code, 'price', pl.price_cents, 'billing_from', bill));
  return jsonb_build_object('ok', true, 'when', 'now', 'billing_from', bill);
end $$;
grant execute on function public.partner_choose_plan(text, text) to anon, authenticated;

-- Changements prévus, chaque jour.
create or replace function public.plan_apply_due() returns int
language plpgsql security definer set search_path = public as $$
declare x record; pl plans; n int := 0;
begin
  for x in select * from plan_subscriptions where ended_at is null and next_on is not null and next_on <= (now() at time zone 'America/Sao_Paulo')::date for update loop
    update plan_subscriptions set ended_at = now() where id = x.id;
    if x.next_plan is not null then
      select * into pl from plans where code = x.next_plan;
      insert into plan_subscriptions (partner_id, group_id, plan, price_cents, included_shops, extra_shop_cents, billing_from, chosen_by)
      values (x.partner_id, x.group_id, pl.code, pl.price_cents, pl.included_shops, pl.extra_shop_cents, x.next_on, 'manager');
    end if;
    n := n + 1;
    perform log_event('system', 'plan_change_applied', null, null, null, jsonb_build_object('partner', x.partner_id, 'group', x.group_id, 'from', x.plan, 'to', x.next_plan));
  end loop;
  return n;
end $$;
revoke execute on function public.plan_apply_due() from public, anon, authenticated;

create or replace function public.admin_set_plans_open(p_open boolean) returns boolean
language plpgsql security definer set search_path = public as $$
begin
  if not is_admin() then raise exception 'réservé à l''administrateur'; end if;
  if p_open is null then return false; end if;
  update admin_settings set plans_open = p_open, updated_at = now() where id = 1;
  perform log_event('admin', 'plans_open_set', null, null, null, jsonb_build_object('open', p_open));
  return true;
end $$;
revoke execute on function public.admin_set_plans_open(boolean) from public, anon;
grant execute on function public.admin_set_plans_open(boolean) to authenticated;

-- Rappel de fin de gratuité : invite à choisir son offre quand les offres sont ouvertes.
do $$ declare src text; begin
  src := pg_get_functiondef('public.trial_reminder()'::regprocedure);
  if src not like '%v167%' then
    if src not like '%Sans frais d''''adhésion et sans engagement.''%' or src not like '%Sem taxa de adesão e sem fidelidade.''%' then
      raise exception 'trial_reminder : texte attendu introuvable, script arrêté'; end if;
    src := replace(src, 'Sans frais d''''adhésion et sans engagement.''', 'Sans frais d''''adhésion et sans engagement.'' || case when (select plans_open from admin_settings where id = 1) then '' Choisissez votre offre dans Réglages › Mon offre : à partir de 0 R$ par mois.'' else '''' end   -- v167');
    src := replace(src, 'Sem taxa de adesão e sem fidelidade.''', 'Sem taxa de adesão e sem fidelidade.'' || case when (select plans_open from admin_settings where id = 1) then '' Escolha o seu plano em Ajustes › Meu plano: a partir de R$ 0 por mês.'' else '''' end');
    execute src;
  end if;
end $$;
do $$ begin
  perform cron.unschedule(jobid) from cron.job where jobname = 'kombrio_offres';
  perform cron.schedule('kombrio_offres', '10 6 * * *', 'select public.plan_apply_due()');   -- 3 h 10 à Rio
exception when others then raise notice 'pg_cron indisponible : changements d''offre non programmés';
end $$;

insert into ledger (actor_kind, event, data) select 'system', 'v167_installed', jsonb_build_object('script', '100')
where not exists (select 1 from ledger where event = 'v167_installed');

-- Résultat : quatre « oui », puis « fermé ».
select 'Page « Meu plano »' as controle, case when to_regprocedure('public.partner_plans(text)') is not null then 'oui' else 'NON' end as resultat
union all select 'Choix de l''offre', case when to_regprocedure('public.partner_choose_plan(text,text)') is not null and pg_get_functiondef('public.partner_mode2_terms(uuid)'::regprocedure) like '%partner_must_choose%' then 'oui' else 'NON' end
union all select 'Rappel adapté', case when pg_get_functiondef('public.trial_reminder()'::regprocedure) like '%v167%' then 'oui' else 'NON' end
union all select 'Changements prévus chaque jour', case when to_regclass('cron.job') is not null and query_to_xml('select jobname from cron.job where jobname = ''kombrio_offres''', false, true, '')::text like '%kombrio_offres%' then 'oui' else 'NON' end
union all select 'Choix par les partenaires', case when (select plans_open from admin_settings where id = 1) then 'ouvert' else 'fermé' end;
