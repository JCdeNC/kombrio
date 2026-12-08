-- 133 · v211 : date de changement de la commission (demande de JC, 08/12/2026 : « il faut mettre une date de changement »).
-- L'établissement choisit la date à partir de laquelle sa nouvelle règle s'applique (date libre, décision de JC) :
--   - aujourd'hui → tout de suite, comme avant ;
--   - plus tard → le changement est gardé, visible par lui et par les guides (« à partir du … »), et appliqué
--     automatiquement ce jour-là à 00:05 (heure de Rio). Il peut l'annuler tant qu'il n'est pas appliqué.
-- Ce qui peut être programmé : taux et modèle (%, par personne, enfant), règles (part exclue, min/max, palier),
-- taux Tour Companies / agences. Les ventes déjà enregistrées ne changent jamais (taux figé au scan).
-- Le changement réutilise les fonctions de réglage existantes : mêmes contrôles, même journal. Relançable sans effet de bord.

create table if not exists partner_rule_changes (
  id           uuid primary key default gen_random_uuid(),
  partner_id   uuid not null references partners on delete cascade,
  kind         text not null check (kind in ('taxa', 'rules', 'roles')),
  payload      jsonb not null,
  effective_on date not null,
  created_at   timestamptz not null default now(),
  applied_at   timestamptz,
  cancelled_at timestamptz,
  result       text
);
create index if not exists partner_rule_changes_due on partner_rule_changes (effective_on) where applied_at is null and cancelled_at is null;
alter table partner_rule_changes enable row level security;   -- lecture seulement par les fonctions ci-dessous

-- 1. Appliquer un changement (avec les fonctions de réglage de l'établissement) ---------------------------------------------
create or replace function public.rule_change_run(p_partner uuid, p_kind text, x jsonb) returns boolean
language plpgsql security definer set search_path = public as $$
declare tok text; cur text; ok boolean := true;
begin
  select manager_token, commission_model into tok, cur from partners where id = p_partner and status = 'active';
  if tok is null then return false; end if;
  if p_kind = 'taxa' then
    if x->>'model' = 'per_person' then
      ok := set_commission_model(tok, 'per_person', (x->>'pp')::bigint)
        and set_child_cents(tok, coalesce((x->>'child')::bigint, 0));
    else
      ok := set_commission_rate(tok, (x->>'rate')::numeric);
      if ok and cur = 'per_person' then ok := set_commission_model(tok, 'percent', null); end if;
    end if;
  elsif p_kind = 'rules' then
    ok := set_commission_rules(tok, x->>'ex', (x->>'cap')::bigint, (x->>'min')::bigint,
            (x->>'tc')::int, (x->>'tr')::numeric, (x->>'tp')::bigint)
      and set_tier_scope(tok, coalesce(x->>'unit', 'clients'), (x->>'from')::date);
  elsif p_kind = 'roles' then
    ok := set_partner_role_rates(tok, (x->>'tc')::numeric, (x->>'agency')::numeric);
  else
    ok := false;
  end if;
  return coalesce(ok, false);
end $$;
revoke execute on function public.rule_change_run(uuid, text, jsonb) from public, anon, authenticated;

-- 2. Programmer (gérant) : vérifié tout de suite par un essai annulé, puis gardé jusqu'à la date -------------------------
create or replace function public.rule_change_schedule(p_manager_token text, p_kind text, p_payload jsonb, p_on date) returns jsonb
language plpgsql security definer set search_path = public as $$
declare p partners; tz text; today date; ok boolean := false; id_ uuid;
begin
  select * into p from partners where p_manager_token is not null and manager_token = p_manager_token and status = 'active';
  if not found then return jsonb_build_object('ok', false, 'reason', 'token'); end if;
  if p_kind not in ('taxa', 'rules', 'roles') or p_payload is null then return jsonb_build_object('ok', false, 'reason', 'kind'); end if;
  select timezone into tz from cities where id = p.city_id;
  today := (now() at time zone coalesce(tz, 'America/Sao_Paulo'))::date;
  if p_on is null or p_on <= today then return jsonb_build_object('ok', false, 'reason', 'today'); end if;
  if p_on > today + 400 then return jsonb_build_object('ok', false, 'reason', 'far'); end if;
  begin   -- essai : on applique, on note le résultat, puis on annule tout
    ok := rule_change_run(p.id, p_kind, p_payload);
    raise exception 'kb_dry_run';
  exception when raise_exception then
    if sqlerrm <> 'kb_dry_run' then ok := false; end if;
  end;
  if not ok then return jsonb_build_object('ok', false, 'reason', 'invalid'); end if;
  update partner_rule_changes set cancelled_at = now(), result = 'replaced'
   where partner_id = p.id and kind = p_kind and effective_on = p_on and applied_at is null and cancelled_at is null;
  insert into partner_rule_changes (partner_id, kind, payload, effective_on) values (p.id, p_kind, p_payload, p_on) returning id into id_;
  perform log_event('manager', 'commission_change_scheduled', null, null, null,
    jsonb_build_object('partner', p.id, 'kind', p_kind, 'on', p_on, 'payload', p_payload));
  return jsonb_build_object('ok', true, 'id', id_, 'on', p_on);
end $$;
revoke execute on function public.rule_change_schedule(text, text, jsonb, date) from public;
grant execute on function public.rule_change_schedule(text, text, jsonb, date) to anon, authenticated;

-- 3. Liste et annulation (gérant) --------------------------------------------------------------------------------------------
create or replace function public.rule_changes_list(p_manager_token text) returns jsonb
language sql stable security definer set search_path = public as $$
  select coalesce(jsonb_agg(jsonb_build_object('id', c.id, 'kind', c.kind, 'payload', c.payload, 'on', c.effective_on, 'at', c.created_at)
           order by c.effective_on, c.created_at), '[]'::jsonb)
  from partner_rule_changes c join partners p on p.id = c.partner_id
  where p_manager_token is not null and p.manager_token = p_manager_token and c.applied_at is null and c.cancelled_at is null
$$;
grant execute on function public.rule_changes_list(text) to anon, authenticated;

create or replace function public.rule_change_cancel(p_manager_token text, p_id uuid) returns boolean
language plpgsql security definer set search_path = public as $$
declare c partner_rule_changes;
begin
  select c0.* into c from partner_rule_changes c0 join partners p on p.id = c0.partner_id
   where c0.id = p_id and p_manager_token is not null and p.manager_token = p_manager_token and c0.applied_at is null and c0.cancelled_at is null;
  if not found then return false; end if;
  update partner_rule_changes set cancelled_at = now(), result = 'cancelled' where id = c.id;
  perform log_event('manager', 'commission_change_cancelled', null, null, null, jsonb_build_object('partner', c.partner_id, 'kind', c.kind, 'on', c.effective_on));
  return true;
end $$;
revoke execute on function public.rule_change_cancel(text, uuid) from public;
grant execute on function public.rule_change_cancel(text, uuid) to anon, authenticated;

-- 4. Pour les guides connectés : changements à venir dans leur ville --------------------------------------------------------
create or replace function public.guide_rule_changes(p_city text) returns jsonb
language sql stable security definer set search_path = public as $$
  select case when not exists (select 1 from guides where id = auth.uid()) then '[]'::jsonb else coalesce((
    select jsonb_agg(jsonb_build_object('partner_id', p.id, 'name', p.name, 'kind', c.kind, 'on', c.effective_on,
             'model', c.payload->>'model', 'rate', c.payload->>'rate', 'pp', c.payload->>'pp', 'child', c.payload->>'child')
           order by c.effective_on, p.name)
    from partner_rule_changes c join partners p on p.id = c.partner_id
    where p.city_id = p_city and p.status = 'active' and not coalesce(p.is_test, false)
      and c.applied_at is null and c.cancelled_at is null), '[]'::jsonb) end
$$;
grant execute on function public.guide_rule_changes(text) to authenticated;

-- 5. Chaque nuit à 00:05 (Rio) : appliquer ce qui arrive à échéance ------------------------------------------------------------
create or replace function public.rule_changes_apply_due() returns int
language plpgsql security definer set search_path = public as $$
declare c record; n int := 0; ok boolean;
begin
  for c in select r.* from partner_rule_changes r join partners p on p.id = r.partner_id left join cities ci on ci.id = p.city_id
            where r.applied_at is null and r.cancelled_at is null
              and r.effective_on <= (now() at time zone coalesce(ci.timezone, 'America/Sao_Paulo'))::date
            order by r.effective_on, r.created_at loop
    begin
      ok := rule_change_run(c.partner_id, c.kind, c.payload);
    exception when others then ok := false;
    end;
    update partner_rule_changes set applied_at = now(), result = case when ok then 'applied' else 'failed' end where id = c.id;
    perform log_event('system', case when ok then 'commission_change_applied' else 'commission_change_failed' end, null, null, null,
      jsonb_build_object('partner', c.partner_id, 'kind', c.kind, 'on', c.effective_on));
    n := n + 1;
  end loop;
  return n;
end $$;
revoke execute on function public.rule_changes_apply_due() from public, anon, authenticated;

do $$ begin
  perform cron.unschedule('kombrio_changements_commission') where exists (select 1 from cron.job where jobname = 'kombrio_changements_commission');
  perform cron.schedule('kombrio_changements_commission', '5 3 * * *', 'select public.rule_changes_apply_due()');
exception when others then raise notice 'pg_cron indisponible : changements programmés non appliqués automatiquement';
end $$;

-- Contrôle : doit afficher true, true.
select to_regprocedure('public.rule_change_schedule(text,text,jsonb,date)') is not null as programmer,
       exists (select 1 from cron.job where jobname = 'kombrio_changements_commission') as tache_de_nuit;
