-- Kombrio · script 103 (02/12/2026, v171, décision de JC) : RELEVÉS À TÉLÉCHARGER (partenaire, guide, comptable).
-- Rejouable sans danger. À lancer après le 102.
--   - month_statement : le mois d'un établissement, par le lien du gérant ou celui du comptable (lecture seule, jamais de CPF ni de clé Pix).
--   - Le dossier du comptable suit l'offre (fonction « accountant_pack »).
--   - Le 2 de chaque mois : e-mail aux guides (dans leur langue) et aux comptables qui ont l'accès, avec le lien vers le relevé.

create or replace function public.month_statement(p_token text, p_month date) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare p partners; c cities; acc boolean; m0 date := date_trunc('month', p_month)::date; m1 date := (date_trunc('month', p_month) + interval '1 month')::date; lines jsonb; r jsonb;
begin
  if p_token is null or p_month is null then return null; end if;
  select * into p from partners where manager_token = p_token and status in ('active', 'paused');
  acc := not found;
  if acc then select * into p from partners where report_token = p_token and status in ('active', 'paused'); end if;
  if p.id is null then return null; end if;
  select * into c from cities where id = p.city_id;
  with v as (
    select v.*, coalesce(v.visit_day, (v.at at time zone c.timezone)::date) as day, coalesce(g.badge_name, g.name) as gname, g.code as gcode, g.weekly_payout, y.num as pnum, y.status as pstatus, y.id as pid
    from visits v join guides g on g.id = v.guide_id left join payments y on y.id = v.payment_id
    where v.partner_id = p.id and v.status not in ('cancelled', 'zero') and coalesce(v.visit_day, (v.at at time zone c.timezone)::date) >= m0 and coalesce(v.visit_day, (v.at at time zone c.timezone)::date) < m1),
  x as (select v.*, case when v.status in ('received', 'payout_pending', 'paid') then v.guide_cents when v.mode = 2 then v.declared_cents else (select sc.guide from split_cents(v.declared_cents, coalesce(v.platform_share, case when v.weekly_payout then 0.25 else c.platform_share end)) sc) end as gc,
               case when v.status in ('received', 'payout_pending', 'paid') then v.kombrio_cents when v.mode = 2 then v.fee_cents else (select sc.kombrio from split_cents(v.declared_cents, coalesce(v.platform_share, case when v.weekly_payout then 0.25 else c.platform_share end)) sc) end as kc
        from v where v.declared_cents is not null and v.declared_cents + coalesce(v.fee_cents, 0) > 0)
  select jsonb_build_object(
    'lines', case when acc then '[]'::jsonb else (select coalesce(jsonb_agg(jsonb_build_object('num', num, 'day', day, 'guide', gname, 'role', actor_role, 'child', parent_visit_id is not null, 'mode', mode, 'people', people_served,
        'invoice', invoice_cents, 'commission', declared_cents, 'fee', coalesce(fee_cents, 0), 'fee_rate', fee_rate, 'status', status, 'payment', pnum) order by day, num), '[]'::jsonb) from x) end,
    'pending', (select count(*) from v where status = 'visited'), 'disputed', (select count(*) from v where status = 'disputed'),
    'guides', (select coalesce(jsonb_agg(jsonb_build_object('name', gname, 'code', gcode, 'role', role, 'n', n, 'commission', com, 'guide', g, 'kombrio', k) order by gname), '[]'::jsonb)
               from (select gname, gcode, coalesce(actor_role, 'guide') as role, count(*) as n, sum(declared_cents) as com, sum(gc) as g, sum(kc) as k from x where status <> 'disputed' group by 1, 2, 3) q),
    'totals', (select jsonb_build_object('visits', count(*) filter (where parent_visit_id is null), 'people', coalesce(sum(people_served) filter (where parent_visit_id is null), 0),
        'sales', coalesce(sum(invoice_cents) filter (where parent_visit_id is null), 0), 'commission', coalesce(sum(declared_cents), 0), 'fee', coalesce(sum(fee_cents), 0), 'due', coalesce(sum(declared_cents + coalesce(fee_cents, 0)), 0),
        'paid', coalesce(sum(declared_cents + coalesce(fee_cents, 0)) filter (where status in ('received', 'payout_pending', 'paid')), 0),
        'verifying', coalesce(sum(declared_cents + coalesce(fee_cents, 0)) filter (where status = 'verifying'), 0),
        'topay', coalesce(sum(declared_cents + coalesce(fee_cents, 0)) filter (where status = 'declared'), 0), 'guide', coalesce(sum(gc), 0), 'kombrio', coalesce(sum(kc), 0)) from x where status <> 'disputed'),
    'payments', (select coalesce(jsonb_agg(jsonb_build_object('id', y.id, 'num', y.num, 'date', coalesce(y.verified_at, y.submitted_at), 'ref', y.pix_ref, 'status', y.status, 'amount', coalesce(y.received_cents, y.amount_cents), 'month_part', q.part, 'n', q.n,
        'receipt', y.receipt is not null, 'group', y.partner_id <> p.id) order by y.num), '[]'::jsonb)
        from (select pid, sum(declared_cents + coalesce(fee_cents, 0)) as part, count(*) as n from x where pid is not null and status <> 'disputed' group by 1) q join payments y on y.id = q.pid),
    'adjustments', (select coalesce(jsonb_agg(jsonb_build_object('num', a.num, 'delta', a.delta_cents, 'guide', a.guide_delta, 'kombrio', a.kombrio_delta, 'reason', a.reason, 'status', a.partner_status) order by a.num), '[]'::jsonb)
        from adjustments a where a.partner_id = p.id and (a.created_at at time zone c.timezone)::date >= m0 and (a.created_at at time zone c.timezone)::date < m1),
    'plans', (select coalesce(jsonb_agg(jsonb_build_object('id', i.id, 'num', i.num, 'plan', i.plan, 'amount', i.amount_cents, 'status', i.status, 'paid_at', i.paid_at, 'ref', i.pix_ref, 'nfse', i.nfse_number) order by i.num), '[]'::jsonb)
        from plan_invoices i where i.payer_id = p.id and i.month = m0 and i.status <> 'cancelled'))
  into r;
  return r || jsonb_build_object('month', to_char(m0, 'YYYY-MM'), 'accountant', acc, 'partner', jsonb_build_object('name', p.name, 'tax_id', p.tax_id, 'area', p.area), 'currency', c.currency, 'timezone', c.timezone,
    'code', upper(left(replace(p.id::text, '-', ''), 6)), 'doc', (select k.doc_code from partner_closings k where k.partner_id = p.id and k.month = m0 order by k.version desc limit 1),
    'nfse', (select jsonb_build_object('number', n.number, 'amount', n.amount_cents, 'file', n.file is not null) from partner_nfse n where n.partner_id = p.id and n.month = m0),
    'pack', feature_open(p.id, 'accountant_pack'), 'exports', feature_open(p.id, 'exports'));
end $$;
grant execute on function public.month_statement(text, date) to anon, authenticated;

-- Reçu d'un Pix de l'établissement (gérant, ou comptable avec le dossier).
create or replace function public.statement_receipt(p_token text, p_payment uuid) returns jsonb
language sql stable security definer set search_path = public as $$
  select y.receipt from payments y join partners p on p.id = y.partner_id
  where y.id = p_payment and p_token is not null and (p.manager_token = p_token or (p.report_token = p_token and feature_open(p.id, 'accountant_pack')))
$$;
grant execute on function public.statement_receipt(text, uuid) to anon, authenticated;

-- E-mails du mois (le 2, une seule fois par mois et par destinataire).
create or replace function public.statement_mails() returns int
language plpgsql security definer set search_path = public as $$
declare m0 date := (date_trunc('month', (now() at time zone 'America/Sao_Paulo')::date) - interval '1 month')::date; ym text; g record; a record; k text; n int := 0; l text;
begin
  ym := to_char(m0, 'YYYY-MM');
  for g in select gu.id, gu.email, coalesce(gu.lang, 'pt') as lang, coalesce(gu.badge_name, gu.name) as name from guides gu
           where gu.status = 'validated' and gu.email is not null and exists (select 1 from visits v where v.guide_id = gu.id and v.status not in ('cancelled', 'zero', 'visited')
             and coalesce(v.visit_day, (v.at at time zone 'America/Sao_Paulo')::date) >= m0 and coalesce(v.visit_day, (v.at at time zone 'America/Sao_Paulo')::date) < m0 + interval '1 month') loop
    k := 'st|g|' || g.id || '|' || ym; l := g.lang;
    continue when exists (select 1 from mail_outbox where payload->>'st_key' = k);
    perform queue_mail('broadcast', g.email, jsonb_build_object('st_key', k, 'lang', l, 'level', 'important', 'name', g.name, 'app', 'guide', 'link', 'https://app.kombrio.com.br/guide/#/releve/' || ym,
      'title', case l when 'fr' then 'Votre relevé de ' when 'en' then 'Your statement for ' when 'es' then 'Su extracto de ' when 'de' then 'Ihr Auszug für ' else 'Seu extrato de ' end || to_char(m0, 'MM/YYYY'),
      'body', case l when 'fr' then 'Votre relevé du mois est prêt : visites, votre part, virements. Vous pouvez le télécharger en PDF ou Excel.' when 'en' then 'Your monthly statement is ready: visits, your share, payouts. You can download it as PDF or Excel.'
        when 'es' then 'Su extracto del mes está listo: visitas, su parte, pagos. Puede descargarlo en PDF o Excel.' when 'de' then 'Ihr Monatsauszug ist fertig: Besuche, Ihr Anteil, Auszahlungen. Sie können ihn als PDF oder Excel herunterladen.'
        else 'O seu extrato do mês está pronto: visitas, a sua parte, repasses. Você pode baixar em PDF ou Excel.' end));
    n := n + 1;
  end loop;
  for a in select ac.email, ac.name, p.name as pname, p.id, p.report_token from partners p join accountants ac on ac.id = p.accountant_id
           where p.accountant_share and p.status in ('active', 'paused') and p.report_token is not null and ac.status = 'active' and feature_open(p.id, 'accountant_pack')
             and exists (select 1 from visits v where v.partner_id = p.id and v.status not in ('cancelled', 'zero', 'visited') and coalesce(v.visit_day, (v.at at time zone 'America/Sao_Paulo')::date) >= m0 and coalesce(v.visit_day, (v.at at time zone 'America/Sao_Paulo')::date) < m0 + interval '1 month') loop
    k := 'st|a|' || a.id || '|' || ym;
    continue when exists (select 1 from mail_outbox where payload->>'st_key' = k);
    perform queue_mail('broadcast', a.email, jsonb_build_object('st_key', k, 'lang', 'pt', 'level', 'important', 'name', a.name, 'app', 'partner', 'link', 'https://app.kombrio.com.br/partner/#/r/' || a.report_token || '/dossie/' || ym,
      'title', 'Dossiê de ' || to_char(m0, 'MM/YYYY') || ' · ' || a.pname, 'body', 'O dossiê do mês está pronto: resumo para lançar, valores por guia e conciliação dos Pix, em PDF e Excel.'));
    n := n + 1;
  end loop;
  return n;
end $$;
revoke execute on function public.statement_mails() from public, anon, authenticated;
do $$ begin
  perform cron.unschedule(jobid) from cron.job where jobname = 'kombrio_releves';
  perform cron.schedule('kombrio_releves', '0 13 2 * *', 'select public.statement_mails()');   -- le 2, 10 h à Rio
exception when others then raise notice 'pg_cron indisponible : e-mails des relevés non programmés';
end $$;

insert into ledger (actor_kind, event, data) select 'system', 'v171_installed', jsonb_build_object('script', '103')
where not exists (select 1 from ledger where event = 'v171_installed');

-- Résultat : trois « oui ».
select 'Relevé du mois et dossier' as controle, case when to_regprocedure('public.month_statement(text,date)') is not null then 'oui' else 'NON' end as resultat
union all select 'Reçus du dossier', case when to_regprocedure('public.statement_receipt(text,uuid)') is not null then 'oui' else 'NON' end
union all select 'E-mails le 2 du mois', case when to_regclass('cron.job') is not null and query_to_xml('select jobname from cron.job where jobname = ''kombrio_releves''', false, true, '')::text like '%kombrio_releves%' then 'oui' else 'NON' end;
