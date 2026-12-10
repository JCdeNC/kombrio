-- Kombrio · script 141 (10/12/2026, v223) : TABLEAU DE BORD « ÉVOLUTION » DE L'ADMIN (demande de JC, 10/12).
-- À lancer APRÈS le 140. Rejouable sans danger. LECTURE SEULE : rien n'est modifié, aucune table n'est créée.
--
-- Mois par mois à partir de JANVIER 2027. Tout ce qui a été enregistré avant (décembre 2026 et plus tôt) compte dans janvier 2027.
-- Les comptes d'essai (guides.is_test, partners.is_test) sont exclus, sauf si p_tests = true (pour vérifier l'écran avec les essais).
--
-- Par mois :
--   Réseau   : établissements (nouveaux, total, actifs = au moins un passage), guides (idem), clients (séjours créés, personnes)
--   Activité : passages, ventes enregistrées, commissions déclarées par les établissements, délai moyen de paiement
--   Argent   : commissions reçues (date de réception), part des guides, part de Kombrio,
--              versé aux guides (date du virement : brut, INSS retenu, net envoyé), abonnements payés
--   Charges  : charges de la comptabilité (classe 4, pró-labore compris) et Simples Nacional (classe 3.2)
create or replace function public.admin_evolution(p_tests boolean default false) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare tz text := 'America/Sao_Paulo'; m0 date := date '2027-01-01'; mlast date;
begin
  if not is_admin() then raise exception 'réservé à l''administrateur'; end if;
  mlast := greatest(date_trunc('month', (now() at time zone tz)::date)::date, m0);
  return jsonb_build_object(
    'start', m0, 'tests', coalesce(p_tests, false),
    'months', (
      with mm as (
        select g.m::date m, (g.m + interval '1 month - 1 day')::date e from generate_series(m0, mlast, interval '1 month') g(m)
      ),
      v as (   -- passages (sans les lignes « suite » d'une même addition)
        select greatest(date_trunc('month', coalesce(v.visit_day, (v.at at time zone tz)::date))::date, m0) b,
               v.partner_id, v.guide_id, coalesce(v.invoice_cents, 0) inv, coalesce(v.declared_cents, 0) decl
          from visits v join guides g on g.id = v.guide_id join partners p on p.id = v.partner_id
         where v.status <> 'cancelled' and v.parent_visit_id is null
           and (p_tests or (not coalesce(g.is_test, false) and not coalesce(p.is_test, false)))
      ),
      r as (   -- argent reçu des établissements, à la date de réception
        select greatest(date_trunc('month', (v.received_at at time zone tz)::date)::date, m0) b,
               coalesce(v.received_cents, 0) rec, coalesce(v.guide_cents, 0) gc, coalesce(v.kombrio_cents, 0) kc,
               case when v.declared_at is not null then extract(epoch from (v.received_at - v.declared_at)) / 86400.0 end delay
          from visits v join guides g on g.id = v.guide_id join partners p on p.id = v.partner_id
         where v.received_at is not null and v.status in ('received', 'payout_pending', 'paid', 'disputed')
           and (p_tests or (not coalesce(g.is_test, false) and not coalesce(p.is_test, false)))
      ),
      po as (  -- virements aux guides, à la date du virement
        select greatest(date_trunc('month', (coalesce(o.paid_at, o.at) at time zone tz)::date)::date, m0) b,
               coalesce(o.gross_cents, coalesce(o.amount_cents, 0) + coalesce(o.inss_cents, 0)) gross,
               coalesce(o.inss_cents, 0) inss, coalesce(o.amount_cents, 0) net
          from payouts o join guides g on g.id = o.guide_id
         where o.status = 'paid' and (p_tests or not coalesce(g.is_test, false))
      ),
      pl as (  -- abonnements des établissements payés
        select greatest(date_trunc('month', (i.paid_at at time zone tz)::date)::date, m0) b, coalesce(i.received_cents, i.amount_cents) c
          from plan_invoices i join partners p on p.id = i.payer_id
         where i.status = 'paid' and i.paid_at is not null and (p_tests or not coalesce(p.is_test, false))
      ),
      st as (  -- clients : séjours créés
        select greatest(date_trunc('month', (s.created_at at time zone tz)::date)::date, m0) b, s.people
          from stays s join guides g on g.id = s.guide_id
         where (p_tests or not coalesce(g.is_test, false))
      )
      select coalesce(jsonb_agg(jsonb_build_object(
        'month', to_char(mm.m, 'YYYY-MM'),
        'partners_new', (select count(*) from partners p where greatest(date_trunc('month', (p.created_at at time zone tz)::date)::date, m0) = mm.m and (p_tests or not coalesce(p.is_test, false))),
        'partners_total', (select count(*) from partners p where (p.created_at at time zone tz)::date <= mm.e and (p_tests or not coalesce(p.is_test, false))),
        'partners_active', (select count(distinct partner_id) from v where v.b = mm.m),
        'guides_new', (select count(*) from guides g where greatest(date_trunc('month', (g.created_at at time zone tz)::date)::date, m0) = mm.m and (p_tests or not coalesce(g.is_test, false))),
        'guides_total', (select count(*) from guides g where (g.created_at at time zone tz)::date <= mm.e
                           and (g.closed_at is null or (g.closed_at at time zone tz)::date > mm.e) and (p_tests or not coalesce(g.is_test, false))),
        'guides_active', (select count(distinct guide_id) from v where v.b = mm.m),
        'clients_new', (select count(*) from st where st.b = mm.m),
        'people_new', (select coalesce(sum(people), 0) from st where st.b = mm.m),
        'clients_total', (select count(*) from st where st.b <= mm.m),
        'visits', (select count(*) from v where v.b = mm.m),
        'sales_cents', (select coalesce(sum(inv), 0) from v where v.b = mm.m),
        'declared_cents', (select coalesce(sum(decl), 0) from v where v.b = mm.m),
        'received_cents', (select coalesce(sum(rec), 0) from r where r.b = mm.m),
        'guide_share_cents', (select coalesce(sum(gc), 0) from r where r.b = mm.m),
        'kombrio_cents', (select coalesce(sum(kc), 0) from r where r.b = mm.m),
        'pay_delay_days', (select round(avg(delay)::numeric, 1) from r where r.b = mm.m),
        'paid_gross_cents', (select coalesce(sum(gross), 0) from po where po.b = mm.m),
        'inss_cents', (select coalesce(sum(inss), 0) from po where po.b = mm.m),
        'paid_net_cents', (select coalesce(sum(net), 0) from po where po.b = mm.m),
        'plans_cents', (select coalesce(sum(c), 0) from pl where pl.b = mm.m),
        'charges_cents', acc_sum('4', case when mm.m = m0 then null else mm.m end, mm.e),
        'das_cents', acc_sum('3.2', case when mm.m = m0 then null else mm.m end, mm.e)
      ) order by mm.m), '[]'::jsonb) from mm),
    -- Aujourd'hui (pas mois par mois) : ce qui attend.
    'now', jsonb_build_object(
      'to_receive_cents', (select coalesce(sum(coalesce(v.declared_cents, 0) + coalesce(v.fee_cents, 0)), 0)
                             from visits v join guides g on g.id = v.guide_id join partners p on p.id = v.partner_id
                            where v.status in ('declared', 'verifying') and (p_tests or (not coalesce(g.is_test, false) and not coalesce(p.is_test, false)))),
      'to_pay_cents', (select coalesce(sum(coalesce(v.guide_cents, 0)), 0)
                         from visits v join guides g on g.id = v.guide_id join partners p on p.id = v.partner_id
                        where v.status in ('received', 'payout_pending') and (p_tests or (not coalesce(g.is_test, false) and not coalesce(p.is_test, false))))
    ));
end $$;
revoke execute on function public.admin_evolution(boolean) from public, anon;
grant execute on function public.admin_evolution(boolean) to authenticated;
