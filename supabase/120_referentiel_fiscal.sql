-- Kombrio · script 120 (04/12/2026, v195) : RÉFÉRENTIEL FISCAL VÉRIFIÉ (lot 1 du référentiel 2027).
-- Rejouable sans danger. À lancer AVANT de publier la v195.
--   1. Catalogue des tables officielles (tax_refs) : une valeur par table et par année, avec source, lien, date de publication,
--      statut (applicable · publiée à effet futur · en attente · remplacée) et historique. Une valeur « en attente » n'est jamais
--      utilisée dans un calcul.
--   2. Valeurs 2026 vérifiées : salaire minimum 1 621 R$ (Décret 12.797/2025), plafond INSS 8 475,55 R$ (Portaria MPS/MF 13/2026),
--      11 % du contribuable individuel, IRRF + réduction (lois 15.191 et 15.270/2025), dividendes (10 % au-delà de 50 000 R$/mois),
--      tables du Simples. 2027 : salaire minimum proposé (1 741 R$), plafond INSS et IRRF attendus en janvier.
--   3. Le plafond INSS s'applique aux retenues à partir d'aujourd'hui (règle datée, l'historique des virements ne change pas).
--   4. Dividendes : la retenue de 10 % est calculée par la base (même mois, même associé) ; une retenue plus faible est refusée.
--   5. Un seul code de service pour les trois recettes : cTribNac 10.02.02, « à confirmer dans l'Emissor Nacional » (pas validé).
--   6. Contrôle quotidien : alerte grave si une table manque ou n'est que proposée pour l'année en cours ; information en décembre
--      pour les tables de l'année suivante. Passage automatique au 1er janvier (effet futur → applicable, salaire minimum à jour).

-- 1. Catalogue ------------------------------------------------------------------------------------------------------------
create table if not exists tax_refs (
  id           bigserial primary key,
  kind         text not null check (kind in ('salario_minimo', 'inss_teto', 'inss_rate_ci', 'irrf_pf', 'irrf_dividendos', 'simples_tabelas', 'irpfm')),
  year         int not null check (year between 2018 and 2100),
  value_cents  bigint check (value_cents is null or value_cents > 0),
  rate         numeric check (rate is null or (rate >= 0 and rate < 1)),
  params       jsonb not null default '{}'::jsonb,
  status       text not null check (status in ('applicable', 'future', 'pending', 'replaced')),
  source       text not null check (length(trim(source)) >= 5),
  url          text,
  published_on date,
  checked_on   date,
  note         text,
  created_at   timestamptz not null default now(),
  confirmed_at timestamptz,
  confirmed_by text
);
create unique index if not exists tax_refs_live on tax_refs (kind, year) where status <> 'replaced';
alter table tax_refs enable row level security;
revoke all on tax_refs from anon, authenticated;
revoke all on sequence tax_refs_id_seq from anon, authenticated;

-- Une ligne ne se réécrit pas : on la remplace (statut « remplacée ») par une nouvelle. Seuls statut et vérification bougent.
create or replace function public.tax_refs_guard() returns trigger language plpgsql as $$
declare w text[] := array['status', 'checked_on', 'confirmed_at', 'confirmed_by'];
begin
  if tg_op = 'DELETE' then raise exception 'référentiel : une table officielle ne se supprime pas (la remplacer)'; end if;
  if (to_jsonb(new) - w) <> (to_jsonb(old) - w) then raise exception 'référentiel : une valeur officielle ne se modifie pas (la remplacer)'; end if;
  return new;
end $$;
drop trigger if exists tax_refs_guard on tax_refs;
create trigger tax_refs_guard before update or delete on tax_refs for each row execute function public.tax_refs_guard();

-- 2. Valeurs vérifiées le 04/12/2026 ----------------------------------------------------------------------------------------
insert into tax_refs (kind, year, value_cents, rate, params, status, source, url, published_on, checked_on, note)
select x.kind, x.year, x.v, x.r, x.p::jsonb, x.s, x.src, x.url, x.pub::date, '2026-12-04', x.note
from (values
  ('salario_minimo', 2026, 162100, null::numeric, '{}', 'applicable', 'Decreto nº 12.797, de 23/12/2025', 'https://www.planalto.gov.br/ccivil_03/_ato2023-2026/2025/decreto/d12797.htm', '2025-12-24', null),
  ('salario_minimo', 2027, 174100, null, '{}', 'pending', 'PLOA 2027 (proposta do governo, 31/08/2026)', 'https://www.congressoemfoco.com.br/noticia/121825/projeto-de-orcamento-de-2027-preve-salario-minimo-de-r-1-741',
     null, 'Valeur proposée, jamais utilisée dans un calcul. Décret attendu fin décembre, après l''INPC de novembre.'),
  ('inss_teto', 2026, 847555, null, '{}', 'applicable', 'Portaria Interministerial MPS/MF nº 13, de 09/01/2026', 'https://www.gov.br/inss/pt-br/direitos-e-deveres/inscricao-e-contribuicao/tabela-de-contribuicao-mensal/', '2026-01-09',
     'Retenue maximale de 11 % : 932,31 R$.'),
  ('inss_teto', 2027, null, null, '{}', 'pending', 'Portaria interministerial MPS/MF attendue en janvier 2027', null, null, 'Jusque-là, le plafond 2026 reste appliqué : alerte grave à partir du 1er janvier.'),
  ('inss_rate_ci', 2026, null, 0.11, '{}', 'applicable', 'Lei 10.666/2003, art. 4º ; IN RFB 2.110/2022', 'https://www.planalto.gov.br/ccivil_03/leis/2003/l10.666.htm', null,
     'Contribuable individuel (guide CPF, pró-labore) : 11 % retenus par l''entreprise, dans la limite du plafond.'),
  ('inss_rate_ci', 2027, null, 0.11, '{}', 'future', 'Lei 10.666/2003, art. 4º ; IN RFB 2.110/2022', 'https://www.planalto.gov.br/ccivil_03/leis/2003/l10.666.htm', null, 'Texte permanent.'),
  ('irrf_pf', 2026, null, null, '{"table":"tax_rules irrf_pf 2026-01-01","reducer":{"a_cents":97862,"b":0.133145,"full_up_to_cents":500000,"partial_up_to_cents":735000}}', 'applicable',
     'Lei 15.191/2025 (tabela) ; Lei 15.270/2025 (redução)', 'https://planalto.gov.br/ccivil_03/_ato2023-2026/2025/lei/l15270.htm', '2025-11-27',
     'Barème en base (Admin › INSS › Taux) ; réduction : 978,62 − 0,133145 × revenu, nulle au-delà de 7 350 R$.'),
  ('irrf_pf', 2027, null, null, '{}', 'pending', 'Barème 2027 à confirmer (Receita Federal, janvier 2027)', 'https://www.gov.br/receitafederal/pt-br/assuntos/meu-imposto-de-renda/tabelas', null,
     'Si rien ne change, confirmer « inchangé » avec la source.'),
  ('irrf_dividendos', 2026, null, 0.10, '{"threshold_cents":5000000,"scope":"même société, même personne physique, même mois"}', 'applicable',
     'Lei 15.270/2025 (art. 6º-A da Lei 9.250/1995)', 'https://planalto.gov.br/ccivil_03/_ato2023-2026/2025/lei/l15270.htm', '2025-11-27', '10 % sur le total du mois dès qu''il dépasse 50 000 R$.'),
  ('irrf_dividendos', 2027, null, 0.10, '{"threshold_cents":5000000,"scope":"même société, même personne physique, même mois"}', 'future',
     'Lei 15.270/2025 (art. 6º-A da Lei 9.250/1995)', 'https://planalto.gov.br/ccivil_03/_ato2023-2026/2025/lei/l15270.htm', '2025-11-27', 'Texte permanent.'),
  ('irpfm', 2026, null, 0.10, '{"from_cents":60000000,"full_cents":120000000}', 'applicable', 'Lei 15.270/2025 (IRPFM)', 'https://planalto.gov.br/ccivil_03/_ato2023-2026/2025/lei/l15270.htm', '2025-11-27',
     'Imposition minimale annuelle des hauts revenus : à partir de 600 000 R$ par an, jusqu''à 10 % à 1 200 000 R$. Information seulement.'),
  ('simples_tabelas', 2026, null, null, '{"anexos":["III","V"]}', 'applicable', 'LC 123/2006, anexos III e V', 'https://planalto.gov.br/ccivil_03/leis/lcp/lcp123.htm', null, 'En base : acc_simples_tables.'),
  ('simples_tabelas', 2027, null, null, '{"anexos":["III","V"],"faixa6":{"III":0.329,"V":0.304}}', 'future', 'Res. CGSN 196/2026, art. 3º', 'https://www.contadores.cnt.br/legislacoes/resolucao-cgsn-no-196-de-16-11-2026.html',
     '2026-11-16', 'En base depuis le script 111 ; 6e tranche 32,90 % (III) et 30,40 % (V).')
) as x(kind, year, v, r, p, s, src, url, pub, note)
where not exists (select 1 from tax_refs t where t.kind = x.kind and t.year = x.year and t.status <> 'replaced');

-- 3. Plafond INSS dans les retenues (règle datée à partir d'aujourd'hui, jamais avant un virement déjà calculé) -------------
do $$
declare d date := ct_day(now()); lu date; r tax_rules;
begin
  if exists (select 1 from tax_rules where kind = 'inss_ci' and city_id = 'rio' and ceiling_cents = 847555) then return; end if;
  lu := tax_rule_last_use('rio', 'inss_ci');
  if lu is not null and d <= lu then d := lu + 1; end if;
  select * into r from tax_rules where kind = 'inss_ci' and city_id = 'rio' and valid_from <= d and (valid_to is null or valid_to >= d) order by valid_from desc limit 1;
  update tax_rules set valid_to = d - 1 where kind = 'inss_ci' and city_id = 'rio' and valid_from < d and (valid_to is null or valid_to >= d);
  insert into tax_rules (city_id, kind, rate, ceiling_cents, valid_from, note, source)
  values ('rio', 'inss_ci', coalesce(r.rate, 0.11), 847555, d,
          'Plafond 2026 en vigueur depuis le 01/01/2026, appliqué par Kombrio à partir de cette date (aucun virement antérieur ne l''atteignait).',
          'Portaria Interministerial MPS/MF nº 13, de 09/01/2026')
  on conflict (city_id, kind, valid_from) do update set ceiling_cents = excluded.ceiling_cents, note = excluded.note, source = excluded.source;
  perform log_event('system', 'tax_rule_set', null, null, null, jsonb_build_object('kind', 'inss_ci', 'ceiling', 847555, 'from', d, 'script', '120'));
end $$;
update acc_settings set salario_minimo_cents = 162100 where id = 1 and salario_minimo_cents is null;

-- 4. Statut d'une année : chaque table obligatoire doit être applicable (ou publiée à effet futur) --------------------------
create or replace function public.tax_refs_year(p_year int) returns jsonb
language sql stable security definer set search_path = public as $$
  select coalesce(jsonb_agg(jsonb_build_object('k', k.kind, 'state',
    case when exists (select 1 from tax_refs t where t.kind = k.kind and t.year = p_year and t.status in ('applicable', 'future')) then 'ok'
         when exists (select 1 from tax_refs t where t.kind = k.kind and t.year = p_year and t.status = 'pending') then 'pending'
         else 'missing' end) order by k.ord), '[]'::jsonb)
  from (values ('salario_minimo', 1), ('inss_teto', 2), ('inss_rate_ci', 3), ('irrf_pf', 4), ('irrf_dividendos', 5), ('simples_tabelas', 6)) k(kind, ord)
$$;

create or replace function public.ref_alerts() returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare td date := ct_day(now()); y int := extract(year from ct_day(now()))::int; out jsonb := '[]'::jsonb; x jsonb; n int;
begin
  for x in select * from jsonb_array_elements(tax_refs_year(y)) loop
    if x->>'state' <> 'ok' then out := out || jsonb_build_object('k', 'ref_manque', 'l', 'grave', 'v', jsonb_build_object('t', x->>'k', 'y', y, 's', x->>'state'), 'h', 'regles'); end if;
  end loop;
  if not exists (select 1 from tax_rules where kind = 'inss_ci' and ceiling_cents is not null and valid_from <= td and (valid_to is null or valid_to >= td)) then
    out := out || jsonb_build_object('k', 'teto', 'l', 'grave', 'v', jsonb_build_object('y', y), 'h', 'inss'); end if;
  if extract(month from td) = 12 then
    select count(*) into n from jsonb_array_elements(tax_refs_year(y + 1)) z where z->>'state' <> 'ok';
    if n > 0 then out := out || jsonb_build_object('k', 'ref_attendu', 'l', 'info', 'v', jsonb_build_object('n', n, 'y', y + 1), 'h', 'regles'); end if;
  end if;
  return out;
end $$;

-- fiscal_alerts : les anciennes alertes « plafond / IRRF / salaire minimum pas saisis » sont remplacées par celles du référentiel.
do $$
declare src text := pg_get_functiondef('public.fiscal_alerts()'::regprocedure);
        a text := '  return (select coalesce(jsonb_agg(x order by';
        b text := '  out := (select coalesce(jsonb_agg(z), ''[]''::jsonb) from jsonb_array_elements(out) z where z->>''k'' not in (''teto'', ''irrf'', ''salmin'')) || ref_alerts();   -- v195
  return (select coalesce(jsonb_agg(x order by';
begin
  if position('ref_alerts()' in src) > 0 then return; end if;
  if position(a in src) = 0 then raise exception 'fiscal_alerts : texte attendu introuvable, script arrêté'; end if;
  execute replace(src, a, b);
end $$;

-- 5. Passage d'année et salaire minimum à jour (chaque jour, 7 h 05 à Rio) ----------------------------------------------------
create or replace function public.tax_refs_daily() returns jsonb
language plpgsql security definer set search_path = public as $$
declare y int := extract(year from ct_day(now()))::int; n int; sm bigint;
begin
  update tax_refs set status = 'applicable' where status = 'future' and year <= y;
  get diagnostics n = row_count;
  select value_cents into sm from tax_refs where kind = 'salario_minimo' and year = y and status = 'applicable';
  if sm is not null then update acc_settings set salario_minimo_cents = sm where id = 1 and salario_minimo_cents is distinct from sm; end if;
  if n > 0 then perform log_event('system', 'tax_refs_year', null, null, null, jsonb_build_object('year', y, 'now_applicable', n)); end if;
  return jsonb_build_object('year', y, 'now_applicable', n, 'salario_minimo', sm, 'status', tax_refs_year(y));
end $$;
do $$ begin
  perform cron.unschedule(jobid) from cron.job where jobname = 'kombrio_referentiel';
  perform cron.schedule('kombrio_referentiel', '5 10 * * *', 'select public.tax_refs_daily()');   -- 7 h 05 à Rio
exception when others then raise notice 'cron : %', sqlerrm; end $$;

-- 6. Écran : liste et confirmation d'une valeur officielle ------------------------------------------------------------------
create or replace function public.admin_tax_refs() returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare y int := extract(year from ct_day(now()))::int;
begin
  if not is_admin() then raise exception 'réservé à l''administrateur'; end if;
  return jsonb_build_object('year', y,
    'status', jsonb_build_object(y::text, tax_refs_year(y), (y + 1)::text, tax_refs_year(y + 1)),
    'list', (select coalesce(jsonb_agg(to_jsonb(t) order by t.kind, t.year desc, t.id desc), '[]'::jsonb) from tax_refs t),
    'teto_rule', (select to_jsonb(r) from tax_rules r where kind = 'inss_ci' and city_id = 'rio' order by valid_from desc limit 1));
end $$;

create or replace function public.admin_tax_ref_save(p_kind text, p_year int, p jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare y int := extract(year from ct_day(now()))::int; old tax_refs; nw tax_refs; v bigint; r numeric; src text := trim(coalesce(p->>'source', ''));
        pub date; d date; lu date; cur tax_rules;
begin
  if not is_admin() then raise exception 'réservé à l''administrateur'; end if;
  if p_kind not in ('salario_minimo', 'inss_teto', 'inss_rate_ci', 'irrf_pf', 'irrf_dividendos', 'simples_tabelas', 'irpfm') or p_year is null or p_year < y - 1 or p_year > y + 1 then
    return jsonb_build_object('ok', false, 'reason', 'values'); end if;
  if length(src) < 5 then return jsonb_build_object('ok', false, 'reason', 'source'); end if;
  begin v := nullif(p->>'value_cents', '')::bigint; r := nullif(p->>'rate', '')::numeric; pub := nullif(p->>'published_on', '')::date;
  exception when others then return jsonb_build_object('ok', false, 'reason', 'values'); end;
  if p_kind in ('salario_minimo', 'inss_teto') and coalesce(v, 0) <= 0 then return jsonb_build_object('ok', false, 'reason', 'values'); end if;
  if p_kind in ('inss_rate_ci', 'irrf_dividendos') and (r is null or r < 0 or r >= 1) then return jsonb_build_object('ok', false, 'reason', 'values'); end if;
  if p_kind = 'irrf_pf' and not coalesce((p->>'unchanged')::boolean, false)
     and not exists (select 1 from tax_rules where kind = 'irrf_pf' and extract(year from valid_from) = p_year) then
    return jsonb_build_object('ok', false, 'reason', 'irrf_table'); end if;   -- nouveau barème : d'abord Admin › INSS › Taux
  perform pg_advisory_xact_lock(hashtext('kombrio-tax-refs-' || p_kind));
  select * into old from tax_refs where kind = p_kind and year = p_year and status <> 'replaced' for update;
  if found then update tax_refs set status = 'replaced' where id = old.id; end if;
  insert into tax_refs (kind, year, value_cents, rate, params, status, source, url, published_on, checked_on, note, confirmed_at, confirmed_by)
  values (p_kind, p_year, v, r, coalesce(p->'params', old.params, '{}'::jsonb), case when p_year > y then 'future' else 'applicable' end, src,
          nullif(trim(coalesce(p->>'url', '')), ''), pub, ct_day(now()), nullif(trim(coalesce(p->>'note', '')), ''), now(), auth.uid()::text)
  returning * into nw;
  -- Effets dans les calculs : salaire minimum de l'année en cours ; plafond INSS daté (1er janvier, ou demain si un virement l'a déjà utilisé).
  if p_kind = 'salario_minimo' and p_year = y then update acc_settings set salario_minimo_cents = v where id = 1; end if;
  if p_kind = 'inss_teto' then
    d := make_date(p_year, 1, 1); lu := tax_rule_last_use('rio', 'inss_ci');
    if lu is not null and d <= lu then d := lu + 1; end if;
    select * into cur from tax_rules where kind = 'inss_ci' and city_id = 'rio' and valid_from <= d and (valid_to is null or valid_to >= d) order by valid_from desc limit 1;
    update tax_rules set valid_to = d - 1 where kind = 'inss_ci' and city_id = 'rio' and valid_from < d and (valid_to is null or valid_to >= d);
    insert into tax_rules (city_id, kind, rate, ceiling_cents, valid_from, note, source, created_by)
    values ('rio', 'inss_ci', coalesce((select t.rate from tax_refs t where t.kind = 'inss_rate_ci' and t.year = p_year and t.status <> 'replaced'), cur.rate, 0.11), v, d,
            'Référentiel ' || p_year, src, auth.uid())
    on conflict (city_id, kind, valid_from) do update set ceiling_cents = excluded.ceiling_cents, source = excluded.source, note = excluded.note;
  end if;
  perform log_event('admin', 'tax_ref_saved', null, null, null, jsonb_build_object('kind', p_kind, 'year', p_year, 'old', to_jsonb(old), 'new', to_jsonb(nw)));
  return jsonb_build_object('ok', true, 'id', nw.id);
end $$;

-- 7. Dividendes : retenue de 10 % calculée -------------------------------------------------------------------------------------
create or replace function public.irrf_dividend_due(p_paid_on date, p_cents bigint, p_except bigint default null) returns bigint
language plpgsql stable security definer set search_path = public as $$
declare t tax_refs; m date := date_trunc('month', p_paid_on)::date; cum bigint; already bigint;
begin
  select * into t from tax_refs where kind = 'irrf_dividendos' and year = extract(year from p_paid_on)::int and status in ('applicable', 'future');
  if not found or p_cents is null or p_cents <= 0 then return 0; end if;
  select coalesce(sum(cents), 0) + p_cents, coalesce(sum(withheld_cents), 0) into cum, already from profit_distributions
   where status = 'paid' and date_trunc('month', paid_on) = m and id is distinct from p_except;
  if cum <= coalesce((t.params->>'threshold_cents')::bigint, 5000000) then return 0; end if;
  return greatest(0, round(cum * t.rate)::bigint - already);
end $$;

do $$
declare src text := pg_get_functiondef('public.admin_profit(bigint,text,jsonb)'::regprocedure);
        a1 text := 'w := coalesce(nullif(p->>''withheld'', '''')::bigint, 0);';
        b1 text := 'w := nullif(p->>''withheld'', '''')::bigint;';
        a2 text := '      update profit_distributions set status = ''paid'', paid_on = dt';
        b2 text := '      if w is null then w := irrf_dividend_due(dt, d.cents, d.id); end if;   -- v195 : retenue calculée (loi 15.270)
      if w < irrf_dividend_due(dt, d.cents, d.id) then return jsonb_build_object(''ok'', false, ''reason'', ''withheld'', ''expected'', irrf_dividend_due(dt, d.cents, d.id)); end if;
      update profit_distributions set status = ''paid'', paid_on = dt';
begin
  if position('irrf_dividend_due' in src) > 0 then return; end if;
  if position(a1 in src) = 0 or position(a2 in src) = 0 then raise exception 'admin_profit : texte attendu introuvable, script arrêté'; end if;
  execute replace(replace(src, a1, b1), a2, b2);
end $$;

-- 8. Un seul code de service pour les trois recettes (à confirmer dans l'Emissor Nacional) --------------------------------------
update fiscal_services set ctribnac = '100202',
  note = 'Une seule activité autorisée (CNAE 7490-1/04, cartão CNPJ et alvará) : intermédiation, item 10.02 de la LC 116. À confirmer dans la liste de l''Emissor Nacional ; NBS à lire dans l''Anexo VIII.'
where ctribnac is null and validated_at is null;
update fiscal_rules set body_fr = 'Un seul code pour les 3 recettes : 10.02.02 (intermédiation de contrats quelconques). Seule activité autorisée : CNAE 7490-1/04 (cartão CNPJ, alvará) ; le contrat social exclut la vente de licences. À voir dans l''Emissor Nacional ; NBS à lire.',
  body_pt = 'Um só código para as 3 receitas: 10.02.02 (intermediação de contratos quaisquer). Única atividade autorizada: CNAE 7490-1/04 (cartão CNPJ, alvará); o contrato social exclui venda de licenças. Conferir no Emissor Nacional; NBS a ler.',
  checked_on = '2026-12-04'
where code = 'cod_servico' and body_fr not like 'Un seul code%';

-- 9. Droits ------------------------------------------------------------------------------------------------------------------
do $$ declare x text; begin
  foreach x in array array['tax_refs_year(int)', 'ref_alerts()', 'tax_refs_daily()', 'irrf_dividend_due(date, bigint, bigint)', 'tax_refs_guard()'] loop
    execute 'revoke execute on function public.' || x || ' from public, anon, authenticated';
  end loop;
  foreach x in array array['admin_tax_refs()', 'admin_tax_ref_save(text, int, jsonb)'] loop
    execute 'revoke execute on function public.' || x || ' from public, anon'; execute 'grant execute on function public.' || x || ' to authenticated';
  end loop;
end $$;

insert into ledger (actor_kind, event, data) select 'system', 'v195_installed', jsonb_build_object('script', '120')
where not exists (select 1 from ledger where event = 'v195_installed');

-- Résultat : quatre « oui ».
select 'Référentiel : tables 2026 complètes' as controle,
       case when not exists (select 1 from jsonb_array_elements(tax_refs_year(2026)) z where z->>'state' <> 'ok') then 'oui' else 'NON' end as resultat
union all select 'Plafond INSS appliqué aux retenues',
       case when exists (select 1 from tax_rules where kind = 'inss_ci' and ceiling_cents = 847555 and (valid_to is null or valid_to >= ct_day(now()))) then 'oui' else 'NON' end
union all select 'Retenue sur dividendes calculée',
       case when pg_get_functiondef('public.admin_profit(bigint,text,jsonb)'::regprocedure) like '%irrf_dividend_due%' then 'oui' else 'NON' end
union all select 'Alertes du référentiel branchées',
       case when pg_get_functiondef('public.fiscal_alerts()'::regprocedure) like '%ref_alerts()%' then 'oui' else 'NON' end;
