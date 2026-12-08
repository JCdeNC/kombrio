-- 134 · v213 : mode Expérience (maquette validée par JC le 08/12/2026, pour ROC Sail, Rio2Fly, vans, hélicoptères).
-- 1. La carte des sorties : chaque sortie / formule a sa commission (montant fixe, % du prix, ou par adulte et par enfant).
-- 2. L'embarquement : après le scan, l'équipe choisit la sortie et la formule ; le serveur calcule la commission
--    (jamais tapée à la main). Palier de l'établissement appliqué aux sorties « avec palier » (ex. privées de ROC Sail).
-- 3. Décisions de JC : carte bancaire = +6 % payés par le client, hors commission (rien à enregistrer) ;
--    « o guia cobrou » : le guide a encaissé et paie le NET lui-même → passage gardé pour la trace, commission 0.
-- Les établissements sans carte (restaurants, boutiques) ne voient aucun changement. Relançable sans effet de bord.

create table if not exists partner_items (
  id            uuid primary key default gen_random_uuid(),
  partner_id    uuid not null references partners on delete cascade,
  grp           text not null check (length(trim(grp)) between 1 and 60),        -- la sortie (ex. Carioquinha)
  label         text check (label is null or length(label) <= 60),               -- la formule (ex. 1 passageiro)
  duration      text check (duration is null or length(duration) <= 30),
  rule          text not null check (rule in ('fixed', 'pct', 'pp')),
  price_cents   bigint check (price_cents is null or price_cents between 0 and 100000000),   -- prix public (adulte pour « pp »)
  child_price_cents bigint check (child_price_cents is null or child_price_cents between 0 and 100000000),
  amount_cents  bigint check (amount_cents is null or amount_cents between 0 and 10000000),  -- commission fixe, ou par adulte
  child_cents   bigint check (child_cents is null or child_cents between 0 and 10000000),    -- commission par enfant
  rate          numeric check (rate is null or (rate >= 0 and rate <= 0.5)),
  tier          boolean not null default false,   -- compte et profite du palier de l'établissement
  sort          int not null default 0,
  active        boolean not null default true,
  created_at    timestamptz not null default now()
);
create index if not exists partner_items_partner on partner_items (partner_id) where active;
alter table partner_items enable row level security;   -- lu seulement par les fonctions ci-dessous

alter table visits add column if not exists item_id uuid references partner_items on delete set null;
alter table visits add column if not exists item_label text;
alter table visits add column if not exists paid_by text check (paid_by is null or paid_by in ('client', 'guide'));

-- 1. Carte : lecture (gérant et équipe ; l'équipe ne voit pas les commissions), ajout et retrait (gérant) ------------------
create or replace function public.partner_items_list(p_token text) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare a record;
begin
  select * into a from partner_access(p_token);
  if a.partner_id is null then return null; end if;
  return (select coalesce(jsonb_agg(jsonb_build_object('id', i.id, 'grp', i.grp, 'label', i.label, 'duration', i.duration, 'rule', i.rule,
            'price_cents', i.price_cents, 'child_price_cents', i.child_price_cents,
            'amount_cents', case when a.kind = 'manager' then i.amount_cents end, 'child_cents', case when a.kind = 'manager' then i.child_cents end,
            'rate', case when a.kind = 'manager' then i.rate end, 'tier', i.tier) order by i.sort, i.grp, i.created_at), '[]'::jsonb)
          from partner_items i where i.partner_id = a.partner_id and i.active);
end $$;
revoke execute on function public.partner_items_list(text) from public;
grant execute on function public.partner_items_list(text) to anon, authenticated;

create or replace function public.partner_item_save(p_manager_token text, x jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare p partners; r text := x->>'rule'; id_ uuid; n int;
begin
  select * into p from partners where p_manager_token is not null and manager_token = p_manager_token and status = 'active';
  if not found then return jsonb_build_object('ok', false, 'reason', 'token'); end if;
  if r not in ('fixed', 'pct', 'pp') or length(trim(coalesce(x->>'grp', ''))) = 0 then return jsonb_build_object('ok', false, 'reason', 'invalid'); end if;
  if r = 'fixed' and coalesce((x->>'amount_cents')::bigint, 0) <= 0 then return jsonb_build_object('ok', false, 'reason', 'amount'); end if;
  if r = 'pct' and (coalesce((x->>'rate')::numeric, 0) <= 0 or (x->>'rate')::numeric > 0.5) then return jsonb_build_object('ok', false, 'reason', 'rate'); end if;
  if r = 'pp' and coalesce((x->>'amount_cents')::bigint, 0) <= 0 then return jsonb_build_object('ok', false, 'reason', 'amount'); end if;
  select count(*) into n from partner_items where partner_id = p.id and active;
  if n >= 200 then return jsonb_build_object('ok', false, 'reason', 'many'); end if;
  insert into partner_items (partner_id, grp, label, duration, rule, price_cents, child_price_cents, amount_cents, child_cents, rate, tier, sort)
  values (p.id, left(trim(x->>'grp'), 60), nullif(left(trim(coalesce(x->>'label', '')), 60), ''), nullif(left(trim(coalesce(x->>'duration', '')), 30), ''), r,
          (x->>'price_cents')::bigint, (x->>'child_price_cents')::bigint,
          case when r in ('fixed', 'pp') then (x->>'amount_cents')::bigint end, case when r = 'pp' then (x->>'child_cents')::bigint end,
          case when r = 'pct' then round((x->>'rate')::numeric, 4) end, r = 'pct' and coalesce((x->>'tier')::boolean, false), n)
  returning id into id_;
  perform log_event('manager', 'partner_item_added', null, null, null, jsonb_build_object('partner', p.id, 'item', id_, 'data', x));
  return jsonb_build_object('ok', true, 'id', id_);
end $$;
revoke execute on function public.partner_item_save(text, jsonb) from public;
grant execute on function public.partner_item_save(text, jsonb) to anon, authenticated;

create or replace function public.partner_item_remove(p_manager_token text, p_id uuid) returns boolean
language plpgsql security definer set search_path = public as $$
declare p partners;
begin
  select * into p from partners where p_manager_token is not null and manager_token = p_manager_token and status = 'active';
  if not found then return false; end if;
  update partner_items set active = false where id = p_id and partner_id = p.id and active;
  if not found then return false; end if;
  perform log_event('manager', 'partner_item_removed', null, null, null, jsonb_build_object('partner', p.id, 'item', p_id));
  return true;
end $$;
revoke execute on function public.partner_item_remove(text, uuid) from public;
grant execute on function public.partner_item_remove(text, uuid) to anon, authenticated;

-- 2. Embarquement : commission calculée ici, d'après la carte ----------------------------------------------------------------
create or replace function public.declare_experience(p_token text, p_visit uuid, p_item uuid, p_adults int, p_children int,
  p_paid_cents bigint, p_paid_by text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare a record; p partners; v visits; i partner_items; tz text; d date; prior bigint; rate numeric; inv bigint; com bigint;
        ad int := greatest(coalesce(p_adults, 0), 0); ch int := greatest(coalesce(p_children, 0), 0); by_ text := coalesce(p_paid_by, 'client');
begin
  select * into a from partner_access(p_token);
  select * into p from partners where id = a.partner_id and status = 'active';
  if not found then return jsonb_build_object('ok', false, 'reason', 'partner'); end if;
  select * into i from partner_items where id = p_item and partner_id = p.id and active;
  if not found then return jsonb_build_object('ok', false, 'reason', 'item'); end if;
  if by_ not in ('client', 'guide') or ad + ch < 1 or ad + ch > 500 then return jsonb_build_object('ok', false, 'reason', 'people'); end if;
  select * into v from visits where id = p_visit and partner_id = p.id for update;
  if not found then return jsonb_build_object('ok', false, 'reason', 'visit'); end if;
  if v.status <> 'visited' then return jsonb_build_object('ok', false, 'reason', 'already'); end if;
  if a.kind <> 'manager' and v.at < now() - interval '16 hours' then return jsonb_build_object('ok', false, 'reason', 'counter_late'); end if;
  -- Montant payé par le client : celui saisi (« pct », ex. basse saison) sinon le prix de la carte.
  inv := case
    when i.rule = 'pp' then ad * coalesce(i.price_cents, 0) + ch * coalesce(i.child_price_cents, i.price_cents, 0)
    when i.rule = 'pct' then coalesce(p_paid_cents, i.price_cents, 0)
    else coalesce(i.price_cents, 0) end;
  if inv < 0 or inv > 100000000 then return jsonb_build_object('ok', false, 'reason', 'amount'); end if;
  rate := i.rate;
  if i.rule = 'pct' and i.tier and coalesce(p.tier_clients, 0) > 0 and coalesce(p.tier_rate, 0) > coalesce(rate, 0) then
    select c.timezone into tz from cities c where c.id = p.city_id;
    d := coalesce(v.visit_day, (v.at at time zone coalesce(tz, 'America/Sao_Paulo'))::date);
    select count(*) into prior from visits x join partner_items y on y.id = x.item_id
     where x.partner_id = p.id and x.guide_id = v.guide_id and x.id <> v.id and y.tier and x.paid_by = 'client'
       and x.status not in ('cancelled', 'zero', 'visited')
       and coalesce(x.visit_day, (x.at at time zone coalesce(tz, 'America/Sao_Paulo'))::date) >= coalesce(p.tier_from, date_trunc('month', d)::date)
       and coalesce(x.visit_day, (x.at at time zone coalesce(tz, 'America/Sao_Paulo'))::date) <= d;
    if prior >= p.tier_clients then rate := p.tier_rate; end if;
  end if;
  com := case
    when by_ = 'guide' then 0
    when i.rule = 'fixed' then coalesce(i.amount_cents, 0)
    when i.rule = 'pp' then ad * coalesce(i.amount_cents, 0) + ch * coalesce(i.child_cents, i.amount_cents, 0)
    else round(inv * coalesce(rate, 0))::bigint end;
  update visits set invoice_cents = inv, commission_rate = case when i.rule = 'pct' then rate end, computed_cents = com, declared_cents = com,
         declared_at = now(), declared_by = a.kind, declared_staff_id = a.staff_id, people_served = ad + ch, children = ch,
         item_id = i.id, item_label = left(i.grp || coalesce(' · ' || i.label, ''), 130), paid_by = by_,
         incentive = case when i.rule = 'pct' and rate is distinct from i.rate then 'tier' else incentive end,
         commission_note = case when by_ = 'guide' then 'O guia cobrou do cliente e paga o NET' else commission_note end,
         status = case when com = 0 then 'zero' else 'declared' end
  where id = v.id returning * into v;
  if a.kind = 'staff' then update partner_staff set last_seen = now() where id = a.staff_id; end if;
  perform log_event(a.kind, 'experience_declared', v.id, null, null, jsonb_build_object('item', i.id, 'label', v.item_label, 'invoice', inv,
    'rate', rate, 'cents', com, 'adults', ad, 'children', ch, 'paid_by', by_, 'by', a.kind, 'staff', a.staff_id));
  return jsonb_build_object('ok', true, 'status', v.status, 'declared_cents', v.declared_cents, 'invoice_cents', inv, 'fee_cents', v.fee_cents, 'mode', v.mode);
end $$;
revoke execute on function public.declare_experience(text, uuid, uuid, int, int, bigint, text) from public;
grant execute on function public.declare_experience(text, uuid, uuid, int, int, bigint, text) to anon, authenticated;

-- 3. Pour les guides connectés : la carte de chaque établissement de leur ville -------------------------------------------
create or replace function public.guide_partner_items(p_city text) returns jsonb
language sql stable security definer set search_path = public as $$
  select case when not exists (select 1 from guides where id = auth.uid()) then '[]'::jsonb else coalesce((
    select jsonb_agg(jsonb_build_object('partner_id', i.partner_id, 'grp', i.grp, 'label', i.label, 'duration', i.duration, 'rule', i.rule,
             'price_cents', i.price_cents, 'amount_cents', i.amount_cents, 'child_cents', i.child_cents, 'rate', i.rate, 'tier', i.tier,
             'tier_rate', case when i.tier then p.tier_rate end, 'tier_after', case when i.tier then p.tier_clients end) order by p.name, i.sort, i.created_at)
    from partner_items i join partners p on p.id = i.partner_id
    where p.city_id = p_city and p.status = 'active' and i.active), '[]'::jsonb) end
$$;
grant execute on function public.guide_partner_items(text) to authenticated;

-- Contrôle : doit afficher true, true.
select to_regprocedure('public.declare_experience(text,uuid,uuid,integer,integer,bigint,text)') is not null as embarquement,
       to_regprocedure('public.guide_partner_items(text)') is not null as carte_guide;
