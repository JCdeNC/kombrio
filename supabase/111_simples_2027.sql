-- 111 · v181 : calcul du Simples Nacional daté (règles 2026 et 2027), Fator R, pró-labore payé, DAS officiel, comparateur de dates.
-- Sources : Res. CGSN 140/2018 art. 21, 22, 26 (2026) ; Res. CGSN 190 et 196/2026 (à partir du 01/01/2027) ; Perguntas e Respostas da
-- Receita, questions 5.4 et 5.11 (09/10/2026). Estimations : rien n'est déclaré ni payé. Relançable sans effet de bord.

-- 1. Tables 2027 (mêmes 5 premières tranches, 6e changée) et part de la contribution patronale (CPP) --------------------------------
alter table acc_simples_tables add column if not exists cpp_share numeric check (cpp_share between 0 and 1);
insert into acc_simples_tables (anexo, faixa, up_to_cents, rate, deduction_cents, valid_from) values
  ('III', 1,  18000000, 0.060,        0, '2027-01-01'), ('III', 2,  36000000, 0.112,   936000, '2027-01-01'), ('III', 3,  72000000, 0.135,  1764000, '2027-01-01'),
  ('III', 4, 180000000, 0.160,  3564000, '2027-01-01'), ('III', 5, 360000000, 0.210, 12564000, '2027-01-01'), ('III', 6, 480000000, 0.329, 64800000, '2027-01-01'),
  ('V',   1,  18000000, 0.155,        0, '2027-01-01'), ('V',   2,  36000000, 0.180,   450000, '2027-01-01'), ('V',   3,  72000000, 0.195,   990000, '2027-01-01'),
  ('V',   4, 180000000, 0.205,  1710000, '2027-01-01'), ('V',   5, 360000000, 0.230,  6210000, '2027-01-01'), ('V',   6, 480000000, 0.304, 54000000, '2027-01-01')
on conflict do nothing;
update acc_simples_tables set cpp_share = case when anexo = 'III' then case when faixa < 6 then 0.4340 else 0.3050 end
  else (array[0.2885, 0.2785, 0.2385, 0.2385, 0.2385, 0.2950])[faixa] end where cpp_share is null and valid_from < '2027-01-01';
update acc_simples_tables set cpp_share = case when anexo = 'III' then case when faixa < 6 then 0.4340 else 0.3058 end
  else (array[0.2885, 0.2785, 0.2385, 0.2385, 0.2385, 0.2958])[faixa] end where cpp_share is null and valid_from = '2027-01-01';

-- 2. Ce qui est réellement payé et déclaré ------------------------------------------------------------------------------------------
-- Pró-labore : le Fator R compte ce qui est PAYÉ (mois du paiement) et informé à l'eSocial.
create table if not exists prolabore_payments (
  id          bigint generated always as identity primary key,
  competence  date not null check (extract(day from competence) = 1),
  paid_on     date not null,
  gross_cents bigint not null check (gross_cents > 0),
  esocial_ref text, ref text, note text,
  cancelled_at timestamptz, cancel_note text,
  created_at  timestamptz not null default now(),
  check (paid_on >= competence)
);
-- DAS : valeurs officielles du PGDAS-D (jamais remplies automatiquement).
create table if not exists simples_filings (
  month       date primary key check (extract(day from month) = 1),
  revenue_cents bigint not null check (revenue_cents >= 0),
  das_cents   bigint not null check (das_cents >= 0),
  anexo       text check (anexo in ('III', 'V')),
  declared_on date not null,
  receipt     text not null check (length(trim(receipt)) >= 3),
  paid_on     date, pay_ref text,
  updated_at  timestamptz not null default now()
);
do $$ declare x text; begin
  foreach x in array array['prolabore_payments', 'simples_filings'] loop
    execute format('alter table %I enable row level security', x);
    execute format('drop policy if exists "admin lit" on %I', x);
    execute format('create policy "admin lit" on %I for select using (is_admin())', x);
    execute format('revoke insert, update, delete, truncate on %I from anon, authenticated', x);
  end loop;
end $$;

-- 3. Le calcul, une seule fois pour tout (réel, projection, comparateur) -------------------------------------------------------------
--    p_rev, p_fs : {"2026-12": centavos, …} recette (competência) et masse salariale payée (avec la CPP payée) par mois.
create or replace function public.simples_core(p_month date, p_opened date, p_rev jsonb, p_fs jsonb, p_force text default null) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare m date := date_trunc('month', p_month)::date; o date := date_trunc('month', p_opened)::date; n int; a date; z date; k int; i int; key text;
  rec numeric; sr numeric := 0; sf numeric := 0; rbt numeric; fs numeric; fr numeric; rule text; why text; ax text; b acc_simples_tables; eff numeric; das bigint; first_band boolean := false;
begin
  n := ((extract(year from m) - extract(year from o)) * 12 + extract(month from m) - extract(month from o))::int + 1;   -- NMIA : mois d'activité
  rec := coalesce((p_rev->>to_char(m, 'YYYY-MM'))::numeric, 0);
  if n < 1 then return null; end if;
  if m < date '2027-01-01' then
    rule := '2026';
    if n = 1 then a := m; z := m; k := 1; else z := (m - interval '1 month')::date; k := least(n - 1, 12); a := (z - make_interval(months => k - 1))::date; end if;
  else
    rule := '2027';
    if n <= 2 then k := 0; first_band := true; else z := (m - interval '2 months')::date; k := least(n - 2, 12); a := (z - make_interval(months => k - 1))::date; end if;
  end if;
  for i in 0 .. k - 1 loop
    key := to_char(a + make_interval(months => i), 'YYYY-MM');
    sr := sr + coalesce((p_rev->>key)::numeric, 0); sf := sf + coalesce((p_fs->>key)::numeric, 0);
  end loop;
  if first_band then rbt := null; fs := null; fr := 0.28; why := 'm12';
  else
    if rule = '2026' and n = 1 then rbt := sr * 12; fs := sf * 12;
    elsif k < 12 then rbt := round(sr / k * 12); fs := round(sf / k * 12);
    else rbt := sr; fs := sf; end if;
    if fs > 0 and rbt = 0 then fr := 0.28; why := 'fs_only';
    elsif fs = 0 and rbt > 0 then fr := 0.01; why := 'rev_only';
    elsif fs = 0 and rbt = 0 then fr := 0.01; why := 'none';
    else fr := fs / rbt; why := 'ratio'; end if;
  end if;
  ax := case when p_force in ('III', 'V') then p_force when fr >= 0.28 then 'III' else 'V' end;
  select * into b from acc_simples_tables t where t.anexo = ax and t.up_to_cents >= greatest(coalesce(rbt, 0), 1)
     and t.valid_from = (select max(valid_from) from acc_simples_tables where valid_from <= m) order by t.faixa limit 1;
  if not found then select * into b from acc_simples_tables t where t.anexo = ax and t.valid_from = (select max(valid_from) from acc_simples_tables where valid_from <= m) order by t.faixa desc limit 1; end if;
  eff := case when coalesce(rbt, 0) > 0 then greatest(0, (rbt * b.rate - b.deduction_cents) / rbt) else b.rate end;
  das := case when rec > 0 then round(rec * eff) else 0 end;
  return jsonb_build_object('mes', to_char(m, 'YYYY-MM'), 'regra', rule, 'meses_atividade', n, 'receita_cents', rec,
    'janela_de', case when k > 0 then to_char(a, 'YYYY-MM') end, 'janela_ate', case when k > 0 then to_char(z, 'YYYY-MM') end, 'janela_meses', k, 'janela_receita_cents', sr, 'janela_folha_cents', sf,
    'rbt12_cents', rbt, 'folha12_cents', fs, 'fator_r', round(fr, 6), 'motivo', why, 'anexo', ax, 'faixa', b.faixa, 'aliquota_nominal', b.rate, 'deducao_cents', b.deduction_cents,
    'aliquota_efetiva', round(eff, 8), 'das_cents', das, 'cpp_share', b.cpp_share, 'vencimento', agenda_due(extract(year from m + interval '1 month')::int, extract(month from m + interval '1 month')::int, 20, 'next'));
end $$;
revoke execute on function public.simples_core(date, date, jsonb, jsonb, text) from public, anon, authenticated;

-- Données réelles : recette de la comptabilité ; pró-labore payé + CPP contenue dans les DAS payés.
create or replace function public.simples_real() returns jsonb
language sql stable security definer set search_path = public as $$
  with r as (select to_char(e.day, 'YYYY-MM') k, -sum(l.amount_cents) c from acc_lines l join acc_entries e on e.id = l.entry_id where l.account like '3.1%' and e.source <> 'year_close' group by 1),
  f as (select to_char(paid_on, 'YYYY-MM') k, sum(gross_cents) c from prolabore_payments where cancelled_at is null group by 1
        union all
        select to_char(s.paid_on, 'YYYY-MM'), round(s.das_cents * coalesce((select t.cpp_share from acc_simples_tables t where t.anexo = s.anexo and t.faixa = 1 and t.valid_from <= s.month order by t.valid_from desc limit 1), 0))
        from simples_filings s where s.paid_on is not null and s.anexo is not null)
  select jsonb_build_object('rev', (select coalesce(jsonb_object_agg(k, c), '{}'::jsonb) from r), 'fs', (select coalesce(jsonb_object_agg(k, c), '{}'::jsonb) from (select k, sum(c) c from f group by k) q))
$$;
revoke execute on function public.simples_real() from public, anon, authenticated;

-- Même fonction qu'avant pour la comptabilité : le DAS estimé du mois.
create or replace function public.acc_das(p_month date) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare o date; d jsonb; ax text; r jsonb;
begin
  if acc_start() is null then return null; end if;
  o := coalesce((select cnpj_opened_on from admin_settings where id = 1), acc_start());
  d := simples_real(); ax := (select anexo from acc_settings where id = 1);
  r := simples_core(p_month, o, d->'rev', d->'fs', ax);
  if r is null then return null; end if;
  return r || jsonb_build_object('regime', (select tax_regime from admin_settings where id = 1));
end $$;
revoke execute on function public.acc_das(date) from public, anon, authenticated;

-- 4. Admin -----------------------------------------------------------------------------------------------------------------------------
create or replace function public.admin_simples() returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare td date := ct_day(now()); o date; d jsonb; ax text;
begin
  if not is_admin() then raise exception 'réservé à l''administrateur'; end if;
  o := (select cnpj_opened_on from admin_settings where id = 1); d := simples_real(); ax := (select anexo from acc_settings where id = 1);
  return jsonb_build_object('opened', o, 'start', acc_start(), 'forced', case when ax in ('III', 'V') then ax end, 'today', td,
    'salario_minimo_cents', (select salario_minimo_cents from acc_settings where id = 1),
    'months', case when o is null then '[]'::jsonb else (select coalesce(jsonb_agg(simples_core(g::date, o, d->'rev', d->'fs', ax) order by g), '[]'::jsonb)
       from generate_series(greatest(date_trunc('month', o), date_trunc('month', td) - interval '11 months'), date_trunc('month', td) + interval '3 months', interval '1 month') g) end,
    'filings', (select coalesce(jsonb_agg(to_jsonb(s) order by s.month desc), '[]'::jsonb) from simples_filings s),
    'payments', (select coalesce(jsonb_agg(to_jsonb(p) order by p.paid_on desc, p.id desc), '[]'::jsonb) from prolabore_payments p));
end $$;

create or replace function public.admin_simples_filing(p_month date, p_rev bigint, p_das bigint, p_anexo text, p_declared date, p_receipt text, p_paid date, p_pay_ref text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare m date := date_trunc('month', p_month)::date; td date := ct_day(now()); before simples_filings;
begin
  if not is_admin() then raise exception 'réservé à l''administrateur'; end if;
  if m is null or p_rev is null or p_das is null or p_rev < 0 or p_das < 0 or p_declared is null or p_declared > td or p_declared < m or p_paid > td or length(trim(coalesce(p_receipt, ''))) < 3
     or (p_das > 0 and coalesce(p_anexo, '') not in ('III', 'V')) then return jsonb_build_object('ok', false, 'reason', 'values'); end if;
  select * into before from simples_filings where month = m;
  insert into simples_filings (month, revenue_cents, das_cents, anexo, declared_on, receipt, paid_on, pay_ref)
  values (m, p_rev, p_das, nullif(p_anexo, ''), p_declared, trim(p_receipt), p_paid, nullif(trim(coalesce(p_pay_ref, '')), ''))
  on conflict (month) do update set revenue_cents = excluded.revenue_cents, das_cents = excluded.das_cents, anexo = excluded.anexo, declared_on = excluded.declared_on,
    receipt = excluded.receipt, paid_on = excluded.paid_on, pay_ref = excluded.pay_ref, updated_at = now();
  perform log_event('admin', 'simples_filing_saved', null, null, null, jsonb_build_object('month', m, 'das', p_das, 'receipt', p_receipt, 'before', to_jsonb(before)));
  return jsonb_build_object('ok', true);
end $$;

create or replace function public.admin_prolabore_paid(p_id bigint, p_competence date, p_paid date, p_gross bigint, p_esocial text, p_ref text, p_cancel text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare td date := ct_day(now()); c date := date_trunc('month', p_competence)::date; o date := (select cnpj_opened_on from admin_settings where id = 1);
begin
  if not is_admin() then raise exception 'réservé à l''administrateur'; end if;
  if p_id is not null then
    if length(trim(coalesce(p_cancel, ''))) < 3 then return jsonb_build_object('ok', false, 'reason', 'note'); end if;
    update prolabore_payments set cancelled_at = now(), cancel_note = trim(p_cancel) where id = p_id and cancelled_at is null;
    if not found then return jsonb_build_object('ok', false, 'reason', 'payment'); end if;
  else
    if c is null or p_paid is null or p_paid > td or p_paid < c or c < date_trunc('month', coalesce(o, c)) or coalesce(p_gross, 0) <= 0 then return jsonb_build_object('ok', false, 'reason', 'values'); end if;
    if exists (select 1 from prolabore_payments where competence = c and cancelled_at is null) then return jsonb_build_object('ok', false, 'reason', 'duplicate'); end if;
    insert into prolabore_payments (competence, paid_on, gross_cents, esocial_ref, ref) values (c, p_paid, p_gross, nullif(trim(coalesce(p_esocial, '')), ''), nullif(trim(coalesce(p_ref, '')), ''));
  end if;
  perform log_event('admin', 'prolabore_payment_saved', null, null, null, jsonb_build_object('id', p_id, 'competence', c, 'paid', p_paid, 'gross', p_gross, 'cancel', p_cancel));
  return jsonb_build_object('ok', true);
end $$;

-- Comparateur : p_rev = recettes prévues (centavos) à partir du mois d'ouverture du CNPJ. Pró-labore payé dans son mois ; DAS payé le mois suivant.
create or replace function public.simples_compare(p_rev bigint[], p_min bigint, p_target numeric default 0.30) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare o date; h int := coalesce(array_length(p_rev, 1), 0); out jsonb := '[]'::jsonb; st int; lv text; i int; m date; rev jsonb := '{}'::jsonb; fs jsonb; g bigint; c jsonb; inss bigint; ir bigint; ceil bigint; r tax_rules;
  t_das bigint; t_inss bigint; t_ir bigint; t_pl bigint; n3 int; rows jsonb; prev_cpp bigint; k text; starts int[];
begin
  if not is_admin() then raise exception 'réservé à l''administrateur'; end if;
  o := date_trunc('month', coalesce((select cnpj_opened_on from admin_settings where id = 1), date '2026-12-03'))::date;
  if h < 1 or h > 36 or p_min is null or p_min <= 0 or p_target < 0.28 or p_target > 0.60 then return jsonb_build_object('ok', false, 'reason', 'values'); end if;
  select ceiling_cents into ceil from tax_rules where kind = 'inss_ci' order by valid_from desc limit 1;
  select * into r from tax_rules where kind = 'irrf_pf' order by valid_from desc limit 1;
  for i in 1 .. h loop rev := rev || jsonb_build_object(to_char(o + make_interval(months => i - 1), 'YYYY-MM'), greatest(0, p_rev[i])); end loop;
  starts := array(select x from generate_series(1, least(h, 12)) x);
  for st in select 0 union all select unnest(starts) order by 1 loop
    foreach lv in array case when st = 0 then array['zero'] else array['min', 'r28', 'target'] end loop
      fs := '{}'::jsonb; t_das := 0; t_inss := 0; t_ir := 0; t_pl := 0; n3 := 0; rows := '[]'::jsonb; prev_cpp := 0;
      for i in 1 .. h loop
        m := (o + make_interval(months => i - 1))::date; k := to_char(m, 'YYYY-MM');
        g := case when st = 0 or i < st then 0 when lv = 'min' then p_min when lv = 'r28' then greatest(p_min, ceil(0.28 * p_rev[i])::bigint) else greatest(p_min, ceil(p_target * p_rev[i])::bigint) end;
        fs := fs || jsonb_build_object(k, g + prev_cpp);
        c := simples_core(m, o, rev, fs, null);
        prev_cpp := round((c->>'das_cents')::numeric * coalesce((c->>'cpp_share')::numeric, 0));
        inss := round(least(g, coalesce(ceil, g)) * 0.11); ir := case when g > 0 and r.id is not null then irrf_pf_tax(r, g, inss) else 0 end;
        t_das := t_das + (c->>'das_cents')::bigint; t_inss := t_inss + inss; t_ir := t_ir + ir; t_pl := t_pl + g;
        if (c->>'receita_cents')::numeric > 0 and c->>'anexo' = 'III' then n3 := n3 + 1; end if;
        rows := rows || jsonb_build_object('m', k, 'rev', p_rev[i], 'pl', g, 'fr', c->'fator_r', 'why', c->>'motivo', 'anexo', c->>'anexo', 'eff', c->'aliquota_efetiva', 'das', c->'das_cents', 'inss', inss, 'ir', ir);
      end loop;
      out := out || jsonb_build_object('start', case when st > 0 then to_char(o + make_interval(months => st - 1), 'YYYY-MM') end, 'level', lv, 'das', t_das, 'inss', t_inss, 'ir', t_ir, 'prolabore', t_pl, 'cost', t_das + t_inss + t_ir, 'anexo3', n3, 'rows', rows);
    end loop;
  end loop;
  return jsonb_build_object('ok', true, 'opened', o, 'ceiling', ceil, 'irrf_from', r.valid_from,
    'scenarios', (select jsonb_agg(x order by (x->>'cost')::bigint, (x->>'prolabore')::bigint) from jsonb_array_elements(out) x));
end $$;

do $$ declare f text; begin
  foreach f in array array['admin_simples()', 'admin_simples_filing(date, bigint, bigint, text, date, text, date, text)', 'admin_prolabore_paid(bigint, date, date, bigint, text, text, text)', 'simples_compare(bigint[], bigint, numeric)'] loop
    execute 'revoke execute on function public.' || f || ' from public, anon'; execute 'grant execute on function public.' || f || ' to authenticated';
  end loop;
end $$;

-- 5. Registre des règles -----------------------------------------------------------------------------------------------------------------
update fiscal_rules set state = 'read', checked_on = '2026-12-03', url = 'https://guiatributario.net/wp-content/uploads/2025/10/resolucao-140-cgsn.pdf',
  body_fr = 'Salaire payé et recette nulle : 0,28. Salaire nul : 0,01. Les deux : salaire ÷ recette. Mêmes cas en 2027 après le mois 2.',
  body_pt = 'Folha paga e receita zero: 0,28. Folha zero: 0,01. As duas: folha ÷ receita. Mesmos casos em 2027 após o mês 2.' where code = 'sn_fator_zero' and state = 'to_read';
update fiscal_rules set state = 'read', checked_on = '2026-12-03', url = 'https://www8.receita.fazenda.gov.br/SimplesNacional/Arquivos/manual/PERGUNTAOSN.pdf', source = 'Perguntas e Respostas da Receita, 5.4.1 ; Res. CGSN 140/2018, art. 22 et 26',
  body_fr = 'Mois 1 : recette du mois × 12, Fator R du mois lui-même. Ensuite : moyenne des mois précédents × 12.',
  body_pt = 'Mês 1: receita do mês × 12, fator r do próprio mês. Depois: média dos meses anteriores × 12.' where code = 'sn_2026' and state = 'to_read';
insert into fiscal_rules (code, title_fr, title_pt, body_fr, body_pt, source, url, valid_from, state, checked_on) values
 ('sn_folha_paga', 'Masse salariale : payée et déclarée', 'Folha: paga e declarada', 'Compte ce qui est payé (mois du paiement) et informé à l''eSocial, plus la contribution patronale payée dans le DAS.', 'Conta o que foi pago (mês do pagamento) e informado no eSocial, mais a contribuição patronal paga no DAS.', 'Perguntas e Respostas da Receita, 5.11', 'https://www8.receita.fazenda.gov.br/SimplesNacional/Arquivos/manual/PERGUNTAOSN.pdf', null, 'read', '2026-12-03'),
 ('sn_tabelas_2027', 'Tables 2027-2028', 'Tabelas 2027-2028', 'Annexes III et V : mêmes cinq premières tranches ; 6e à 32,90 % et 30,40 %.', 'Anexos III e V: mesmas cinco primeiras faixas; 6ª a 32,90 % e 30,40 %.', 'Res. CGSN 196/2026, art. 3º', 'https://www.contadores.cnt.br/legislacoes/resolucao-cgsn-no-196-de-16-11-2026.html', '2027-01-01', 'read', '2026-12-03')
on conflict (code) do nothing;

insert into ledger (actor_kind, event, data) select 'system', 'v181_installed', jsonb_build_object('script', '111')
where not exists (select 1 from ledger where event = 'v181_installed');

-- Résultat : quatre « oui » (exemples officiels de la Receita recalculés ici).
select 'Exemples 2026 (294 000 et 240 000)' as controle, case when (simples_core('2026-09-01', '2026-07-01', '{"2026-07":900000,"2026-08":4000000,"2026-09":600000}', '{}')->>'rbt12_cents')::numeric = 29400000
   and (simples_core('2026-10-01', '2026-07-01', '{"2026-09":6000000,"2026-10":5000000}', '{}')->>'rbt12_cents')::numeric = 24000000 then 'oui' else 'NON' end as resultat
union all select 'Exemples 2027 (96 000 et 90 000)', case when (simples_core('2027-05-01', '2027-03-02', '{"2027-03":800000,"2027-04":700000,"2027-05":900000}', '{}')->>'rbt12_cents')::numeric = 9600000
   and (simples_core('2027-06-01', '2027-03-02', '{"2027-03":800000,"2027-04":700000,"2027-05":900000}', '{}')->>'rbt12_cents')::numeric = 9000000 then 'oui' else 'NON' end
union all select 'Mois 2 de Kombrio (janvier) : Anexo III', case when simples_core('2027-01-01', '2026-12-03', '{"2027-01":100000}', '{}')->>'anexo' = 'III' then 'oui' else 'NON' end
union all select 'Comptabilité branchée', case when pg_get_functiondef('public.acc_das(date)'::regprocedure) like '%simples_core%' then 'oui' else 'NON' end;
