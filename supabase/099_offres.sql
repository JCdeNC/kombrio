-- Kombrio · script 099 (02/12/2026, v166, décisions de JC) : LES TROIS OFFRES (étape 2), sans rien bloquer ni facturer.
-- Rejouable sans danger. À lancer après le 098.
--   Essencial 0 R$ (1 établissement), Profissional 99 R$ (1), Business 299 R$ (5 établissements, puis 49 R$ chacun).
--   Prix, établissements inclus et fonctions modifiables dans l'Admin ; chaque changement est gardé dans l'historique.
--   Une offre donnée à un établissement ou à un groupe garde SON prix : changer le tarif ne change pas les offres déjà prises.
--   Aucune fonction n'est bloquée et rien n'est facturé à cette étape.

create table if not exists plans (
  code             text primary key check (code in ('essencial', 'profissional', 'business')),
  position         int not null,
  price_cents      bigint not null check (price_cents between 0 and 10000000),
  included_shops   int not null default 1 check (included_shops between 1 and 1000),
  extra_shop_cents bigint check (extra_shop_cents is null or extra_shop_cents between 0 and 10000000),
  features         text[] not null default '{}',
  updated_at       timestamptz not null default now()
);
create table if not exists plan_versions (
  id uuid primary key default gen_random_uuid(), plan text not null references plans, price_cents bigint not null, included_shops int not null,
  extra_shop_cents bigint, features text[] not null, from_at timestamptz not null default now(), by_user uuid
);
-- Offre d'un établissement OU d'un groupe, avec son prix gardé ; une seule en cours.
create table if not exists plan_subscriptions (
  id uuid primary key default gen_random_uuid(),
  partner_id uuid references partners on delete cascade, group_id uuid references partner_groups on delete cascade,
  plan text not null references plans, price_cents bigint not null check (price_cents between 0 and 10000000), included_shops int not null, extra_shop_cents bigint,
  started_at timestamptz not null default now(), ended_at timestamptz, note text, created_by uuid,
  check ((partner_id is null) <> (group_id is null))
);
create unique index if not exists plan_sub_partner_one on plan_subscriptions (partner_id) where ended_at is null and partner_id is not null;
create unique index if not exists plan_sub_group_one on plan_subscriptions (group_id) where ended_at is null and group_id is not null;
alter table plans enable row level security;
alter table plan_versions enable row level security;
alter table plan_subscriptions enable row level security;
drop policy if exists "admin lit les offres" on plans;
create policy "admin lit les offres" on plans for select using (is_admin());
drop policy if exists "admin lit les versions" on plan_versions;
create policy "admin lit les versions" on plan_versions for select using (is_admin());
drop policy if exists "admin lit les abonnements" on plan_subscriptions;
create policy "admin lit les abonnements" on plan_subscriptions for select using (is_admin());

-- Fonctions connues (liste fermée). « base » : toujours ouvertes, jamais retirables.
create or replace function public.plan_features() returns table (key text, base boolean, pos int)
language sql immutable as $$
  values ('commissions', true, 1), ('receipts', true, 2), ('dashboard', true, 3), ('invites', true, 4), ('protections', true, 5), ('team', true, 6), ('accountant_view', true, 7),
         ('turbo', false, 8), ('tiers', false, 9), ('bonus', false, 10), ('loyal', false, 11), ('campaigns', false, 12), ('import', false, 13),
         ('reports', false, 14), ('accountant_pack', false, 15), ('exports', false, 16), ('reconciliation', false, 17), ('stats', false, 18), ('team_plus', false, 19),
         ('multisite', false, 20), ('consolidation', false, 21), ('compare', false, 22), ('custom_reports', false, 23), ('priority_help', false, 24)
$$;

do $$ declare pro text[] := array['turbo', 'tiers', 'bonus', 'loyal', 'campaigns', 'import', 'reports', 'accountant_pack', 'exports', 'reconciliation', 'stats', 'team_plus'];
begin
  insert into plans (code, position, price_cents, included_shops, extra_shop_cents, features) values
    ('essencial', 1, 0, 1, null, array['turbo']),
    ('profissional', 2, 9900, 1, null, pro),
    ('business', 3, 29900, 5, 4900, pro || array['multisite', 'consolidation', 'compare', 'custom_reports', 'priority_help'])
  on conflict (code) do nothing;
  insert into plan_versions (plan, price_cents, included_shops, extra_shop_cents, features)
  select p.code, p.price_cents, p.included_shops, p.extra_shop_cents, p.features from plans p
  where not exists (select 1 from plan_versions v where v.plan = p.code);
end $$;

-- Offre qui s'applique à un établissement : celle de son groupe (loja propre), sinon la sienne ; null = aucune choisie.
create or replace function public.partner_plan(p_partner uuid) returns jsonb
language sql stable security definer set search_path = public as $$
  select coalesce(
    (select jsonb_build_object('plan', s.plan, 'price_cents', s.price_cents, 'via', 'group', 'since', s.started_at) from partners p join plan_subscriptions s on s.group_id = p.group_id and s.ended_at is null
      where p.id = p_partner and p.ownership = 'own'),
    (select jsonb_build_object('plan', s.plan, 'price_cents', s.price_cents, 'via', 'partner', 'since', s.started_at) from plan_subscriptions s where s.partner_id = p_partner and s.ended_at is null))
$$;
revoke execute on function public.partner_plan(uuid) from public, anon, authenticated;

-- Admin --------------------------------------------------------------------------------------------------------------------
create or replace function public.admin_plan_save(p_code text, p_price_cents bigint, p_included int, p_extra_cents bigint, p_features text[]) returns jsonb
language plpgsql security definer set search_path = public as $$
declare old plans; f text[];
begin
  if not is_admin() then raise exception 'réservé à l''administrateur'; end if;
  select * into old from plans where code = p_code for update;
  if not found then return jsonb_build_object('ok', false, 'reason', 'plan'); end if;
  if p_price_cents is null or p_price_cents not between 0 and 10000000 or p_included is null or p_included not between 1 and 1000
     or (p_extra_cents is not null and p_extra_cents not between 0 and 10000000) then return jsonb_build_object('ok', false, 'reason', 'value'); end if;
  select coalesce(array_agg(k.key order by k.pos), '{}') into f from plan_features() k where not k.base and k.key = any(coalesce(p_features, '{}'));
  if (old.price_cents, old.included_shops, old.extra_shop_cents) is not distinct from (p_price_cents, p_included, p_extra_cents)
     and old.features @> f and f @> old.features then return jsonb_build_object('ok', true, 'unchanged', true); end if;
  update plans set price_cents = p_price_cents, included_shops = p_included, extra_shop_cents = p_extra_cents, features = f, updated_at = now() where code = p_code;
  insert into plan_versions (plan, price_cents, included_shops, extra_shop_cents, features, by_user) values (p_code, p_price_cents, p_included, p_extra_cents, f, auth.uid());
  perform log_event('admin', 'plan_saved', null, null, null, jsonb_build_object('plan', p_code, 'from', old.price_cents, 'to', p_price_cents, 'features', to_jsonb(f)));
  return jsonb_build_object('ok', true);
end $$;
revoke execute on function public.admin_plan_save(text, bigint, int, bigint, text[]) from public, anon;
grant execute on function public.admin_plan_save(text, bigint, int, bigint, text[]) to authenticated;

-- Donner une offre (p_plan null = aucune). p_price_cents null = prix du tarif du jour.
create or replace function public.admin_plan_assign(p_partner uuid, p_group uuid, p_plan text, p_price_cents bigint default null, p_note text default null) returns jsonb
language plpgsql security definer set search_path = public as $$
declare pl plans; cur plan_subscriptions;
begin
  if not is_admin() then raise exception 'réservé à l''administrateur'; end if;
  if (p_partner is null) = (p_group is null) or (p_partner is not null and not exists (select 1 from partners where id = p_partner))
     or (p_group is not null and not exists (select 1 from partner_groups where id = p_group)) then return jsonb_build_object('ok', false, 'reason', 'target'); end if;
  if p_price_cents is not null and p_price_cents not between 0 and 10000000 then return jsonb_build_object('ok', false, 'reason', 'value'); end if;
  if p_plan is not null then
    select * into pl from plans where code = p_plan;
    if not found then return jsonb_build_object('ok', false, 'reason', 'plan'); end if;
    if p_plan = 'business' and p_group is null then return jsonb_build_object('ok', false, 'reason', 'group_only'); end if;
  end if;
  perform pg_advisory_xact_lock(hashtext('plan' || coalesce(p_partner, p_group)::text));
  select * into cur from plan_subscriptions where ended_at is null and (partner_id = p_partner or group_id = p_group);
  if cur.id is not null and cur.plan is not distinct from p_plan and cur.price_cents = coalesce(p_price_cents, cur.price_cents) then
    return jsonb_build_object('ok', true, 'unchanged', true); end if;
  update plan_subscriptions set ended_at = now() where id = cur.id;
  if p_plan is not null then
    insert into plan_subscriptions (partner_id, group_id, plan, price_cents, included_shops, extra_shop_cents, note, created_by)
    values (p_partner, p_group, p_plan, coalesce(p_price_cents, pl.price_cents), pl.included_shops, pl.extra_shop_cents, nullif(left(trim(coalesce(p_note, '')), 200), ''), auth.uid());
  end if;
  perform log_event('admin', 'plan_assigned', null, null, null, jsonb_build_object('partner', p_partner, 'group', p_group, 'from', cur.plan, 'to', p_plan, 'price', coalesce(p_price_cents, pl.price_cents)));
  return jsonb_build_object('ok', true);
end $$;
revoke execute on function public.admin_plan_assign(uuid, uuid, text, bigint, text) from public, anon;
grant execute on function public.admin_plan_assign(uuid, uuid, text, bigint, text) to authenticated;

insert into ledger (actor_kind, event, data) select 'system', 'v166_installed', jsonb_build_object('script', '099')
where not exists (select 1 from ledger where event = 'v166_installed');

-- Résultat : trois « oui », puis le nombre d'établissements qui ont déjà une offre (0 au premier lancement).
select 'Trois offres et leurs prix' as controle, case when (select count(*) from plans) = 3 then 'oui' else 'NON' end as resultat
union all select 'Historique des prix', case when (select count(distinct plan) from plan_versions) = 3 then 'oui' else 'NON' end
union all select 'Réglages dans l''Admin', case when to_regprocedure('public.admin_plan_save(text,bigint,int,bigint,text[])') is not null and to_regprocedure('public.admin_plan_assign(uuid,uuid,text,bigint,text)') is not null then 'oui' else 'NON' end
union all select 'Offres déjà données', count(*)::text from plan_subscriptions where ended_at is null;
