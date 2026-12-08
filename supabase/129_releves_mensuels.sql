-- Kombrio v206 (08/12/2026, demande de JC) : RELEVÉS MENSUELS POUR TOUT LE MONDE.
--   1. admin_month_statement(mois) : le relevé du mois de Kombrio (Admin) : activité, argent reçu des établissements,
--      virements aux guides (INSS/IRRF), résultat comptable, banque Asaas, positions de fin de mois, détail par
--      établissement et par guide. Lecture seule ; les comptes de test sont comptés à part.
--   2. auto_mails : interrupteurs des e-mails automatiques ajoutés ici, ÉTEINTS au départ (JC les allume dans l'Admin) :
--        releve_partner : le 2 du mois, e-mail au gérant de chaque établissement actif du mois (lien vers l'app, sans jeton) ;
--        releve_admin   : le 2 du mois, e-mail à l'administration avec le lien vers le relevé Kombrio.
--      Les e-mails déjà en place (guides et comptables, script 103, à partir de janvier 2027) ne changent pas.
-- Peut être relancé sans danger.

-- 1. Interrupteurs ------------------------------------------------------------------------------------------------------
create table if not exists auto_mails (
  kind       text primary key,
  active     boolean not null default false,
  updated_at timestamptz not null default now(),
  updated_by uuid
);
alter table auto_mails enable row level security;
revoke all on auto_mails from anon, authenticated;
insert into auto_mails (kind) values ('releve_partner'), ('releve_admin') on conflict (kind) do nothing;

create or replace function public.admin_auto_mails() returns jsonb
language sql stable security definer set search_path = public as $$
  select case when is_admin() then coalesce(jsonb_object_agg(kind, active), '{}'::jsonb) else null end from auto_mails
$$;
grant execute on function public.admin_auto_mails() to authenticated;

create or replace function public.admin_auto_mail_set(p_kind text, p_active boolean) returns jsonb
language plpgsql security definer set search_path = public as $$
begin
  if not is_admin() then raise exception 'réservé à l''administrateur'; end if;
  update auto_mails set active = coalesce(p_active, false), updated_at = now(), updated_by = auth.uid() where kind = p_kind;
  if not found then return jsonb_build_object('ok', false, 'reason', 'kind'); end if;
  perform log_event('admin', 'auto_mail_set', null, null, null, jsonb_build_object('kind', p_kind, 'active', p_active));
  return jsonb_build_object('ok', true);
end $$;
grant execute on function public.admin_auto_mail_set(text, boolean) to authenticated;

-- 2. Relevé du mois de Kombrio -----------------------------------------------------------------------------------------
create or replace function public.admin_month_statement(p_month date) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare m0 date := date_trunc('month', p_month)::date; m1 date := (date_trunc('month', p_month) + interval '1 month')::date;
        tz text := 'America/Sao_Paulo'; r jsonb;
begin
  if not is_admin() then raise exception 'réservé à l''administrateur'; end if;
  with v as (
    select v.*, coalesce(v.visit_day, (v.at at time zone tz)::date) as day, p.name as pname, coalesce(p.is_test, false) or coalesce(g.is_test, false) as test,
           coalesce(g.badge_name, g.name) as gname, g.code as gcode
    from visits v join partners p on p.id = v.partner_id join guides g on g.id = v.guide_id
    where coalesce(v.visit_day, (v.at at time zone tz)::date) >= m0 and coalesce(v.visit_day, (v.at at time zone tz)::date) < m1
      and v.status not in ('cancelled')),
  vr as (select * from v where not test),
  y as (select y.*, coalesce(p.is_test, false) as test, p.name as pname from payments y join partners p on p.id = y.partner_id
        where y.status = 'verified' and (y.verified_at at time zone tz)::date >= m0 and (y.verified_at at time zone tz)::date < m1),
  o as (select o.*, coalesce(g.is_test, false) as test, coalesce(g.badge_name, g.name) as gname from payouts o join guides g on g.id = o.guide_id
        where o.status = 'paid' and (coalesce(o.paid_at, o.at) at time zone tz)::date >= m0 and (coalesce(o.paid_at, o.at) at time zone tz)::date < m1),
  a as (select l.amount_cents, ac.kind, ac.code, ac.name_pt, ac.name_fr from acc_lines l join acc_entries e on e.id = l.entry_id join acc_accounts ac on ac.code = l.account
        where e.day >= m0 and e.day < m1 and e.reversed_by is null and e.reverses is null),
  b as (select * from bank_lines where day >= m0 and day < m1 and status <> 'ignored')
  select jsonb_build_object(
    'month', to_char(m0, 'YYYY-MM'),
    'activity', (select jsonb_build_object(
        'visits', count(*) filter (where parent_visit_id is null), 'people', coalesce(sum(coalesce(people_served, people)) filter (where parent_visit_id is null), 0),
        'sales', coalesce(sum(invoice_cents) filter (where parent_visit_id is null), 0),
        'commission', coalesce(sum(coalesce(declared_cents, 0) + coalesce(fee_cents, 0)), 0),
        'guides', count(distinct guide_id), 'partners', count(distinct partner_id),
        'present', count(*) filter (where mode = 2 and parent_visit_id is null),
        'disputed', count(*) filter (where status = 'disputed'), 'waiting', count(*) filter (where status = 'visited')) from vr),
    'stays', (select count(*) from stays s join guides g on g.id = s.guide_id where not coalesce(g.is_test, false)
              and (s.created_at at time zone tz)::date >= m0 and (s.created_at at time zone tz)::date < m1),
    'new_guides', (select count(*) from guides where not coalesce(is_test, false) and (created_at at time zone tz)::date >= m0 and (created_at at time zone tz)::date < m1),
    'new_partners', (select count(*) from partners where not coalesce(is_test, false) and (created_at at time zone tz)::date >= m0 and (created_at at time zone tz)::date < m1),
    'money_in', (select jsonb_build_object('n', count(*), 'cents', coalesce(sum(coalesce(received_cents, amount_cents)), 0),
        'asaas', coalesce(sum(coalesce(received_cents, amount_cents)) filter (where asaas_id is not null), 0)) from y where not test),
    'plans', (select jsonb_build_object('n', count(*), 'cents', coalesce(sum(i.amount_cents), 0)) from plan_invoices i
              where i.status = 'paid' and (i.paid_at at time zone tz)::date >= m0 and (i.paid_at at time zone tz)::date < m1),
    'money_out', (select jsonb_build_object('n', count(*), 'gross', coalesce(sum(gross_cents), 0), 'inss', coalesce(sum(inss_cents), 0),
        'irrf', coalesce(sum(coalesce(irrf_pf_cents, 0) + coalesce(irrf_pj_cents, 0)), 0), 'net', coalesce(sum(amount_cents), 0)) from o where not test),
    'result', (select jsonb_build_object('revenue', coalesce(-sum(amount_cents) filter (where kind = 'receita'), 0),
        'expenses', coalesce(sum(amount_cents) filter (where kind = 'despesa'), 0),
        'lines', coalesce((select jsonb_agg(jsonb_build_object('code', code, 'pt', name_pt, 'fr', name_fr, 'kind', kind, 'cents', c) order by code)
                           from (select code, name_pt, name_fr, kind, case when kind = 'receita' then -sum(amount_cents) else sum(amount_cents) end as c
                                 from a where kind in ('receita', 'despesa') group by 1, 2, 3, 4 having sum(amount_cents) <> 0) q), '[]'::jsonb)) from a),
    'bank', (select jsonb_build_object('in', coalesce(sum(amount_cents) filter (where amount_cents > 0), 0), 'out', coalesce(-sum(amount_cents) filter (where amount_cents < 0), 0),
        'lines', count(*), 'pending', count(*) filter (where status = 'pending'),
        'balance', (select balance_cents from bank_state where id = 1), 'balance_at', (select balance_at from bank_state where id = 1)) from b),
    'position', jsonb_build_object(
        'owed_guides', (select coalesce(sum(v.guide_cents), 0) from visits v join guides g on g.id = v.guide_id where v.status in ('received', 'payout_pending') and not coalesce(g.is_test, false)),
        'to_receive', (select coalesce(sum(coalesce(v.declared_cents, 0) + coalesce(v.fee_cents, 0)), 0) from visits v join partners p on p.id = v.partner_id
                       where v.status in ('declared', 'verifying') and not coalesce(p.is_test, false)),
        'late_partners', (select count(distinct v.partner_id) from visits v join partners p on p.id = v.partner_id
                          where v.status = 'declared' and not coalesce(p.is_test, false) and v.declared_at < now() - interval '10 days')),
    'by_partner', (select coalesce(jsonb_agg(jsonb_build_object('name', pname, 'visits', n, 'sales', s, 'commission', c, 'paid', pd, 'topay', tp) order by c desc), '[]'::jsonb)
        from (select pname, count(*) filter (where parent_visit_id is null) as n, coalesce(sum(invoice_cents) filter (where parent_visit_id is null), 0) as s,
                     coalesce(sum(coalesce(declared_cents, 0) + coalesce(fee_cents, 0)), 0) as c,
                     coalesce(sum(coalesce(declared_cents, 0) + coalesce(fee_cents, 0)) filter (where status in ('received', 'payout_pending', 'paid')), 0) as pd,
                     coalesce(sum(coalesce(declared_cents, 0) + coalesce(fee_cents, 0)) filter (where status in ('declared', 'verifying')), 0) as tp
              from vr where status <> 'disputed' group by pname) q),
    'by_guide', (select coalesce(jsonb_agg(jsonb_build_object('name', gname, 'code', gcode, 'visits', n, 'share', sh, 'paid', pd) order by sh desc), '[]'::jsonb)
        from (select gname, gcode, count(*) filter (where parent_visit_id is null) as n,
                     coalesce(sum(guide_cents) filter (where status in ('received', 'payout_pending', 'paid')), 0) as sh,
                     coalesce(sum(guide_cents) filter (where status = 'paid'), 0) as pd
              from vr where status <> 'disputed' group by gname, gcode) q),
    'tests', jsonb_build_object('visits', (select count(*) from v where test), 'payments', (select count(*) from y where test), 'payouts', (select count(*) from o where test)),
    'mails', (select coalesce(jsonb_object_agg(kind, active), '{}'::jsonb) from auto_mails))
  into r;
  return r;
end $$;
grant execute on function public.admin_month_statement(date) to authenticated;

-- 3. E-mails du 2 du mois : établissements et administration (si allumés) ------------------------------------------------
create or replace function public.statement_mails_more() returns int
language plpgsql security definer set search_path = public as $$
declare m0 date := (date_trunc('month', (now() at time zone 'America/Sao_Paulo')::date) - interval '1 month')::date; ym text; p record; k text; n int := 0; l text;
begin
  ym := to_char(m0, 'YYYY-MM');
  if exists (select 1 from auto_mails where kind = 'releve_partner' and active) then
    for p in select pa.id, pa.name, pa.manager_email, coalesce(nullif(pa.lang, ''), 'pt') as lang, pa.manager_name from partners pa
             where pa.status in ('active', 'paused') and not coalesce(pa.is_test, false) and coalesce(pa.manager_email, '') <> ''
               and exists (select 1 from visits v where v.partner_id = pa.id and v.status not in ('cancelled', 'zero', 'visited')
                           and coalesce(v.visit_day, (v.at at time zone 'America/Sao_Paulo')::date) >= m0
                           and coalesce(v.visit_day, (v.at at time zone 'America/Sao_Paulo')::date) < m0 + interval '1 month') loop
      k := 'st|p|' || p.id || '|' || ym; l := case when p.lang = 'fr' then 'fr' else 'pt' end;
      continue when exists (select 1 from mail_outbox where payload->>'st_key' = k);
      perform queue_mail('broadcast', p.manager_email, jsonb_build_object('st_key', k, 'lang', l, 'level', 'important',
        'name', split_part(coalesce(nullif(p.manager_name, ''), p.name), ' ', 1), 'app', 'partner', 'link', 'https://app.kombrio.com.br/partner/',
        'title', case l when 'fr' then 'Relevé de ' || to_char(m0, 'MM/YYYY') || ' · ' || p.name else 'Extrato de ' || to_char(m0, 'MM/YYYY') || ' · ' || p.name end,
        'body', case l
          when 'fr' then 'Le relevé du mois est prêt : passages des clients Kombrio, ventes, commissions, paiements et ce qui reste à payer. Ouvrez l''app › Réglages › Relevés pour le télécharger en PDF ou en Excel.'
          else 'O extrato do mês está pronto: passagens dos clientes Kombrio, vendas, comissões, pagamentos e o que falta pagar. Abra o app › Configurações › Relatórios para baixar em PDF ou Excel.' end));
      n := n + 1;
    end loop;
  end if;
  if exists (select 1 from auto_mails where kind = 'releve_admin' and active) then
    k := 'st|k|' || ym;
    if not exists (select 1 from mail_outbox where payload->>'st_key' = k) then
      perform queue_mail('broadcast', 'contato@kombrio.com.br', jsonb_build_object('st_key', k, 'lang', 'fr', 'level', 'important', 'name', 'JC',
        'app', 'admin', 'link', 'https://app.kombrio.com.br/admin/#/releve/' || ym,
        'title', 'Relevé Kombrio de ' || to_char(m0, 'MM/YYYY'),
        'body', 'Le relevé du mois de Kombrio est prêt : activité, argent reçu, virements aux guides, résultat, banque et positions de fin de mois.'));
      n := n + 1;
    end if;
  end if;
  return n;
end $$;
revoke execute on function public.statement_mails_more() from public, anon, authenticated;

do $$ begin
  perform cron.unschedule(jobid) from cron.job where jobname = 'kombrio_releves_plus';
  perform cron.schedule('kombrio_releves_plus', '5 13 2 * *', 'select public.statement_mails_more()');   -- le 2, 10 h 05 à Rio
end $$;

select log_event('admin', 'v206_installed', null, null, null, jsonb_build_object('script', 129));
select kind, active from auto_mails order by kind;
