-- Kombrio · script 138 (09/12/2026, v216) : LES CHIFFRES DES RECOMMANDATIONS (décisions JC du 09/12, D6 et D8).
-- À lancer APRÈS le 137. Rejouable sans danger. Aucun montant n'est touché.
--   1. Mesure de consultation SANS donnée personnelle : la page du client ouverte, « Itinéraire » touché.
--      On garde seulement : le séjour, l'établissement (pour l'itinéraire), le type et l'heure. Pas d'adresse IP, pas d'appareil.
--      Un même geste n'est compté qu'une fois par 30 minutes.
--   2. Un passage est « recommandé » si l'établissement était dans la liste du client au moment du passage, sinon « spontané ».
--      La commission est la même dans les deux cas (D10) : ce n'est qu'un indicateur.
--   3. Admin : tableau complet (catégories, établissements, guides, changements anormaux).
--      Établissement : SES chiffres seulement, jamais ceux des autres, aucun classement (D6, registre REV3 F5).
--      Guide : ses chiffres seulement, aucun classement entre guides.
-- Les recommandations ne sont JAMAIS triées selon la commission : les chiffres servent à parler aux partenaires, pas à trier.

create table if not exists stay_events (
  id          bigserial primary key,
  stay_id     uuid not null references stays on delete cascade,
  partner_id  uuid references partners on delete cascade,
  kind        text not null check (kind in ('open', 'map')),
  at          timestamptz not null default now()
);
create index if not exists stay_events_stay on stay_events (stay_id, kind, at);
create index if not exists stay_events_partner on stay_events (partner_id, at) where partner_id is not null;
alter table stay_events enable row level security;
drop policy if exists "admin lit les consultations" on stay_events;
create policy "admin lit les consultations" on stay_events for select using (is_admin());

-- Page du client : « j'ai ouvert la page », « j'ai touché Itinéraire ». Silencieux, ne renvoie jamais d'erreur au client.
create or replace function public.stay_track(p_token text, p_kind text, p_partner uuid default null) returns boolean
language plpgsql security definer set search_path = public as $$
declare sid uuid;
begin
  if p_kind not in ('open', 'map') then return false; end if;
  select id into sid from stays where p_token is not null and token = p_token;
  if sid is null then return false; end if;
  if p_kind = 'open' then p_partner := null;
  elsif p_partner is null or not exists (select 1 from partners where id = p_partner) then return false; end if;
  if exists (select 1 from stay_events where stay_id = sid and kind = p_kind and partner_id is not distinct from p_partner
             and at > now() - interval '30 minutes') then return true; end if;
  if (select count(*) from stay_events where stay_id = sid) >= 500 then return true; end if;   -- garde-fou
  insert into stay_events (stay_id, partner_id, kind) values (sid, p_partner, p_kind);
  return true;
end $$;
grant execute on function public.stay_track(text, text, uuid) to anon, authenticated;

-- Le passage était-il recommandé à ce client à ce moment-là ?
create or replace function public.visit_recommended(p_stay uuid, p_partner uuid, p_at timestamptz) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from stay_recommendations r where r.stay_id = p_stay and r.partner_id = p_partner
                 and r.added_at <= p_at and (r.removed_at is null or r.removed_at > p_at))
$$;
revoke execute on function public.visit_recommended(uuid, uuid, timestamptz) from public, anon, authenticated;

-- Base commune : recommandations « vivantes » pendant la période, et passages de la période.
-- Fuseau : Rio (Kombrio ne travaille qu'à Rio pour l'instant).
create or replace function public.reco_rows(p_from date, p_to date)
returns table (stay_id uuid, partner_id uuid, guide_id uuid, category text, added_by text, added_at timestamptz, removed_at timestamptz)
language sql stable security definer set search_path = public as $$
  select r.stay_id, r.partner_id, s.guide_id, r.category, r.added_by, r.added_at, r.removed_at
  from stay_recommendations r join stays s on s.id = r.stay_id
  where (r.added_at at time zone 'America/Sao_Paulo')::date <= p_to
    and (r.removed_at is null or (r.removed_at at time zone 'America/Sao_Paulo')::date >= p_from)
    and s.end_day >= p_from and s.start_day <= p_to
$$;
revoke execute on function public.reco_rows(date, date) from public, anon, authenticated;

create or replace function public.reco_visits(p_from date, p_to date)
returns table (visit_id uuid, stay_id uuid, partner_id uuid, guide_id uuid, recommended boolean, commission_cents bigint)
language sql stable security definer set search_path = public as $$
  select v.id, v.stay_id, v.partner_id, s.guide_id, visit_recommended(v.stay_id, v.partner_id, v.at),
         coalesce(v.received_cents, v.declared_cents, 0)::bigint
  from visits v join stays s on s.id = v.stay_id
  where v.status <> 'cancelled' and v.parent_visit_id is null
    and (v.at at time zone 'America/Sao_Paulo')::date between p_from and p_to
$$;
revoke execute on function public.reco_visits(date, date) from public, anon, authenticated;

-- Admin : le tableau des recommandations sur une période.
create or replace function public.admin_reco_stats(p_from date, p_to date) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare r jsonb;
begin
  if not is_admin() then raise exception 'réservé à l''administrateur'; end if;
  with rr as (select * from reco_rows(p_from, p_to)),
       vv as (select * from reco_visits(p_from, p_to)),
       ev as (select e.* from stay_events e where (e.at at time zone 'America/Sao_Paulo')::date between p_from and p_to),
       pairs as (select distinct stay_id, partner_id, guide_id, category from rr),
       st as (select distinct stay_id from rr)
  select jsonb_build_object(
    'totals', jsonb_build_object(
      'stays', (select count(*) from st),
      'opened', (select count(distinct e.stay_id) from ev e where e.kind = 'open' and e.stay_id in (select stay_id from st)),
      'recs', (select count(*) from pairs),
      'visits', (select count(*) from vv),
      'visits_rec', (select count(*) from vv where recommended),
      'commission_rec', (select coalesce(sum(commission_cents), 0) from vv where recommended),
      'changes', (select count(*) from rr where added_by = 'guide' and (added_at at time zone 'America/Sao_Paulo')::date >= p_from)
               + (select count(*) from rr where removed_at is not null and (removed_at at time zone 'America/Sao_Paulo')::date <= p_to)),
    'categories', (select coalesce(jsonb_agg(jsonb_build_object('key', c.key, 'max', c.max_visible,
        'recs', (select count(*) from pairs x where x.category = c.key),
        'partners', (select count(distinct x.partner_id) from pairs x where x.category = c.key),
        'at_max', (select count(*) from (select x.stay_id from stay_recommendations x where x.category = c.key and x.removed_at is null
                                          and x.stay_id in (select stay_id from st) group by x.stay_id having count(*) >= c.max_visible) m),
        'visits_rec', (select count(*) from vv join partners p on p.id = vv.partner_id where vv.recommended and rec_category_of(p.type) = c.key))
        order by c.position), '[]'::jsonb) from rec_categories c),
    'partners', (select coalesce(jsonb_agg(x order by (x->>'recs')::int desc, x->>'name'), '[]'::jsonb) from (
        select jsonb_build_object('id', p.id, 'name', p.name, 'category', rec_category_of(p.type), 'rate', p.commission_rate,
          'recs', (select count(*) from pairs x where x.partner_id = p.id),
          'guides', (select count(distinct x.guide_id) from pairs x where x.partner_id = p.id),
          'opened', (select count(distinct e.stay_id) from ev e where e.kind = 'open' and e.stay_id in (select x.stay_id from pairs x where x.partner_id = p.id)),
          'maps', (select count(*) from ev e where e.kind = 'map' and e.partner_id = p.id),
          'visits_rec', (select count(*) from vv where vv.partner_id = p.id and vv.recommended),
          'visits_spont', (select count(*) from vv where vv.partner_id = p.id and not vv.recommended),
          'commission_rec', (select coalesce(sum(commission_cents), 0) from vv where vv.partner_id = p.id and vv.recommended)) as x
        from partners p where p.status = 'active'
          and (exists (select 1 from pairs x where x.partner_id = p.id) or exists (select 1 from vv where vv.partner_id = p.id))) t),
    'guides', (select coalesce(jsonb_agg(x order by (x->>'recs')::int desc, x->>'name'), '[]'::jsonb) from (
        select jsonb_build_object('id', g.id, 'name', g.name,
          'stays', (select count(distinct x.stay_id) from pairs x where x.guide_id = g.id),
          'recs', (select count(*) from pairs x where x.guide_id = g.id),
          'opened', (select count(distinct e.stay_id) from ev e join stays s on s.id = e.stay_id where e.kind = 'open' and s.guide_id = g.id),
          'visits_rec', (select count(*) from vv where vv.guide_id = g.id and vv.recommended),
          'visits_spont', (select count(*) from vv where vv.guide_id = g.id and not vv.recommended)) as x
        from guides g where exists (select 1 from pairs x where x.guide_id = g.id)) t),
    'alerts', (select coalesce(jsonb_agg(jsonb_build_object('stay_id', a.stay_id, 'guide', a.guide, 'client', a.client, 'day', a.day, 'n', a.n) order by a.day desc), '[]'::jsonb) from (
        select r.stay_id, g.name as guide, s.client, d.day, count(*) as n
        from stay_recommendations r join stays s on s.id = r.stay_id join guides g on g.id = s.guide_id,
             lateral (select unnest(array[case when r.added_by = 'guide' then (r.added_at at time zone 'America/Sao_Paulo')::date end,
                                         (r.removed_at at time zone 'America/Sao_Paulo')::date]) as day) d
        where d.day between p_from and p_to
        group by r.stay_id, g.name, s.client, d.day having count(*) > 15) a)
  ) into r;
  return r;
end $$;
grant execute on function public.admin_reco_stats(date, date) to authenticated;

-- Établissement (gérant seulement) : SES chiffres du mois « AAAA-MM ». Aucun chiffre d'un autre établissement.
create or replace function public.partner_reco_stats(p_token text, p_month text) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare a record; d0 date; d1 date; r jsonb;
begin
  select * into a from partner_access(p_token);
  if a.partner_id is null or a.kind <> 'manager' then return null; end if;
  if p_month !~ '^\d{4}-\d{2}$' then return null; end if;
  d0 := (p_month || '-01')::date; d1 := (d0 + interval '1 month')::date - 1;
  with rr as (select * from reco_rows(d0, d1) where partner_id = a.partner_id),
       vv as (select * from reco_visits(d0, d1) where partner_id = a.partner_id)
  select jsonb_build_object(
    'recs', (select count(distinct stay_id) from rr),
    'guides', (select count(distinct guide_id) from rr),
    'opened', (select count(distinct e.stay_id) from stay_events e where e.kind = 'open' and e.stay_id in (select stay_id from rr)
                 and (e.at at time zone 'America/Sao_Paulo')::date between d0 and d1),
    'maps', (select count(*) from stay_events e where e.kind = 'map' and e.partner_id = a.partner_id
                 and (e.at at time zone 'America/Sao_Paulo')::date between d0 and d1),
    'visits_rec', (select count(*) from vv where recommended),
    'visits_spont', (select count(*) from vv where not recommended),
    'commission_rec', (select coalesce(sum(commission_cents), 0) from vv where recommended)) into r;
  return r;
end $$;
grant execute on function public.partner_reco_stats(text, text) to anon, authenticated;

-- Guide connecté : SES chiffres du mois « AAAA-MM ».
create or replace function public.guide_reco_stats(p_month text) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare d0 date; d1 date; r jsonb;
begin
  if auth.uid() is null or p_month !~ '^\d{4}-\d{2}$' then return null; end if;
  d0 := (p_month || '-01')::date; d1 := (d0 + interval '1 month')::date - 1;
  with rr as (select * from reco_rows(d0, d1) where guide_id = auth.uid()),
       vv as (select * from reco_visits(d0, d1) where guide_id = auth.uid())
  select jsonb_build_object(
    'stays', (select count(distinct stay_id) from rr),
    'opened', (select count(distinct e.stay_id) from stay_events e where e.kind = 'open' and e.stay_id in (select stay_id from rr)
                 and (e.at at time zone 'America/Sao_Paulo')::date between d0 and d1),
    'maps', (select count(*) from stay_events e where e.kind = 'map' and e.stay_id in (select stay_id from rr)
                 and (e.at at time zone 'America/Sao_Paulo')::date between d0 and d1),
    'visits_rec', (select count(*) from vv where recommended),
    'visits_spont', (select count(*) from vv where not recommended)) into r;
  return r;
end $$;
grant execute on function public.guide_reco_stats(text) to authenticated;

-- Contrôle : doit afficher true | true.
select to_regprocedure('public.admin_reco_stats(date,date)') is not null as tableau_admin,
       to_regprocedure('public.stay_track(text,text,uuid)') is not null as mesure;
