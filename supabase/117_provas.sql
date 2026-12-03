-- 117 · v188 : fiches de preuve (accès, reçus, titres, API), dossiers conditionnels EFD-Reinf et MIT, certidões. Aucune donnée propre à la
-- société dans ce fichier : elles sont saisies à part (117b, hors dépôt). Rien n'est transmis d'ici. Relançable sans effet de bord.
create table if not exists company_proofs (
  code text primary key check (code ~ '^[a-z0-9_]{2,40}$'), area text not null check (area in ('registro', 'acesso', 'esocial', 'declaracao', 'nota', 'api', 'dinheiro', 'certidao')),
  title_fr text not null check (length(trim(title_fr)) between 2 and 120), title_pt text not null check (length(trim(title_pt)) between 2 and 120),
  state text not null default 'to_check' check (state in ('not_set', 'to_check', 'access_ok', 'param_done', 'accepted', 'api_set', 'homologated', 'production', 'conditional', 'postponed', 'anomaly')),
  mode text check (mode in ('founder', 'document', 'api', 'deduction')), authority text, ref text, seen_at timestamptz, valid_until date, checked_on date, next_check date, todo text, note text,
  vault_id uuid references vault_documents, url text, sort int not null default 100, updated_at timestamptz not null default now());
create table if not exists company_proof_events (id bigint generated always as identity primary key, code text not null references company_proofs, at timestamptz not null default now(), before jsonb not null, after jsonb not null);
do $$ declare x text; begin
  foreach x in array array['company_proofs', 'company_proof_events'] loop
    execute format('alter table %I enable row level security', x); execute format('drop policy if exists "admin lit" on %I', x);
    execute format('create policy "admin lit" on %I for select using (is_admin())', x); execute format('revoke insert, update, delete, truncate on %I from anon, authenticated', x);
  end loop;
end $$;
insert into company_proofs (code, area, title_fr, title_pt, state, authority, todo, url, sort) values
  ('cnpj', 'registro', 'CNPJ', 'CNPJ', 'to_check', 'Receita Federal', null, null, 10), ('nire', 'registro', 'NIRE et contrat enregistré', 'NIRE e contrato registrado', 'to_check', 'JUCERJA', null, null, 11),
  ('cpl', 'registro', 'Consulta Prévia de Local', 'Consulta Prévia de Local', 'to_check', 'Prefeitura do Rio', null, null, 12), ('inscricao', 'registro', 'Inscrição Municipal', 'Inscrição Municipal', 'to_check', 'Prefeitura do Rio', null, null, 13),
  ('alvara', 'registro', 'Alvará et ses restrictions', 'Alvará e suas restrições', 'to_check', 'Prefeitura do Rio', null, null, 14), ('simples', 'registro', 'Option Simples et date d''effet', 'Opção pelo Simples e data de efeito', 'to_check', 'Receita Federal', null, null, 15),
  ('a_govbr', 'acesso', 'Gov.br et représentation du CNPJ', 'Gov.br e representação do CNPJ', 'to_check', 'Gov.br', null, 'https://www.gov.br/', 20), ('a_receita', 'acesso', 'Portail Receita et e-CAC', 'Portal Receita e e-CAC', 'to_check', 'Receita Federal', null, 'https://servicos.receitafederal.gov.br/', 21),
  ('a_pgdas', 'acesso', 'Simples Nacional et PGDAS-D', 'Simples Nacional e PGDAS-D', 'to_check', 'Receita Federal', null, 'https://www8.receita.fazenda.gov.br/SimplesNacional/', 22), ('a_esocial', 'acesso', 'eSocial Geral', 'eSocial Geral', 'to_check', 'eSocial', null, 'https://www.gov.br/esocial/pt-br', 23),
  ('a_dctfweb', 'acesso', 'DCTFWeb et MIT', 'DCTFWeb e MIT', 'to_check', 'Receita Federal', null, 'https://servicos.receitafederal.gov.br/', 24), ('a_reinf', 'acesso', 'EFD-Reinf', 'EFD-Reinf', 'to_check', 'Receita Federal', null, 'https://servicos.receitafederal.gov.br/', 25),
  ('a_nfse', 'acesso', 'NFS-e Nacional', 'NFS-e Nacional', 'to_check', 'NFS-e Nacional', null, 'https://www.nfse.gov.br/EmissorNacional', 26), ('a_dte', 'acesso', 'DTE-SN et avis municipaux', 'DTE-SN e avisos municipais', 'to_check', 'Receita Federal', null, null, 27),
  ('e_s1000', 'esocial', 'S-1000 · Employeur', 'S-1000 · Empregador', 'to_check', 'eSocial', null, null, 30), ('e_s1005', 'esocial', 'S-1005 · Établissement', 'S-1005 · Estabelecimento', 'to_check', 'eSocial', null, null, 31),
  ('e_s1020', 'esocial', 'S-1020 · Lotação', 'S-1020 · Lotação', 'to_check', 'eSocial', null, null, 32), ('e_rub_prolabore', 'esocial', 'S-1010 · Pró-labore', 'S-1010 · Pró-labore', 'to_check', 'eSocial', null, null, 33),
  ('e_rub_inss', 'esocial', 'S-1010 · INSS', 'S-1010 · INSS', 'to_check', 'eSocial', null, null, 34), ('e_rub_irrf', 'esocial', 'S-1010 · IRRF', 'S-1010 · IRRF', 'to_check', 'eSocial', null, null, 35),
  ('e_s2300', 'esocial', 'S-2300 · Dirigeant', 'S-2300 · Sócio', 'to_check', 'eSocial', null, null, 36), ('d_primeira', 'declaracao', 'Première période : S-1299 et DCTFWeb', 'Primeiro período: S-1299 e DCTFWeb', 'conditional', 'Receita Federal', null, null, 40),
  ('d_reinf', 'declaracao', 'R-1000 et première Reinf', 'R-1000 e primeira Reinf', 'conditional', 'Receita Federal', null, null, 41), ('d_mit', 'declaracao', 'Première apuração MIT', 'Primeira apuração MIT', 'conditional', 'Receita Federal', null, null, 42),
  ('n_hab', 'nota', 'Habilitation à émettre', 'Habilitação para emitir', 'to_check', 'NFS-e Nacional', null, null, 50), ('n_codigos', 'nota', 'Codes de service', 'Códigos de serviço', 'to_check', 'NFS-e Nacional', null, null, 51),
  ('api_cert', 'api', 'Certificat e-CNPJ A1', 'Certificado e-CNPJ A1', 'postponed', 'ICP-Brasil', null, null, 60), ('api_nfse', 'api', 'API NFS-e', 'API NFS-e', 'not_set', 'NFS-e Nacional', null, null, 61),
  ('api_esocial', 'api', 'API eSocial', 'API eSocial', 'not_set', 'eSocial', null, null, 62), ('api_reinf', 'api', 'API EFD-Reinf', 'API EFD-Reinf', 'not_set', 'Receita Federal', null, null, 63),
  ('api_serpro', 'api', 'Serpro · Integra Contador', 'Serpro · Integra Contador', 'not_set', 'Serpro', null, null, 64), ('api_inter', 'api', 'API Banco Inter', 'API Banco Inter', 'not_set', 'Banco Inter', null, null, 65),
  ('conta', 'dinheiro', 'Compte bancaire de la société', 'Conta bancária da empresa', 'to_check', 'Banco Inter', null, null, 70), ('capital', 'dinheiro', 'Versement du capital', 'Integralização do capital', 'to_check', 'JUCERJA', null, null, 71),
  ('adiantamentos', 'dinheiro', 'Avances et frais d''ouverture', 'Adiantamentos e gastos de abertura', 'to_check', null, null, null, 72),
  ('c_federal', 'certidao', 'Certidão fédérale (Receita / PGFN)', 'Certidão federal (Receita / PGFN)', 'not_set', 'Receita Federal', null, 'https://www.gov.br/pt-br/servicos/emitir-certidao-de-regularidade-fiscal', 80),
  ('c_municipal', 'certidao', 'Certidão municipale (ISS)', 'Certidão municipal (ISS)', 'not_set', 'Prefeitura do Rio', null, null, 81), ('c_fgts', 'certidao', 'Régularité FGTS (si salariés)', 'Regularidade do FGTS (se houver empregados)', 'conditional', 'Caixa', null, null, 82)
on conflict (code) do nothing;
-- Coffre : catégorie « certidão » (les documents qui expirent sont déjà rappelés à J-30, J-15, J-7 et le jour J).
alter table vault_documents drop constraint if exists vault_documents_category_check;
alter table vault_documents add constraint vault_documents_category_check check (category in ('constituicao', 'receita', 'jucerja', 'cnpj', 'contrato', 'simples', 'alvara', 'municipal', 'banco', 'certificado',
  'nfse', 'esocial', 'dctfweb', 'pgdas', 'defis', 'prolabore', 'contabilidade', 'inpi', 'contratos', 'correspondencia', 'certidao', 'reinf'));

-- Une fiche verte demande une preuve : « accepté » = document ou API avec référence ; « essai » et « production » = API.
create or replace function public.admin_proof_save(p_code text, p jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare o company_proofs; n company_proofs; st text := p->>'state'; md text := nullif(p->>'mode', ''); rf text := nullif(left(trim(coalesce(p->>'ref', '')), 160), ''); td date := ct_day(now()); c text := p_code;
begin
  if not is_admin() then raise exception 'réservé à l''administrateur'; end if;
  if st = 'accepted' and (md is null or md not in ('document', 'api') or rf is null) then return jsonb_build_object('ok', false, 'reason', 'proof'); end if;
  if st in ('homologated', 'production') and (md is distinct from 'api' or rf is null) then return jsonb_build_object('ok', false, 'reason', 'api'); end if;
  if st in ('access_ok', 'param_done', 'api_set') and md is null then return jsonb_build_object('ok', false, 'reason', 'mode'); end if;
  if st in ('postponed', 'conditional', 'anomaly') and length(trim(coalesce(p->>'note', ''))) < 3 then return jsonb_build_object('ok', false, 'reason', 'note'); end if;
  begin
    if (p->>'seen')::date > td then return jsonb_build_object('ok', false, 'reason', 'future'); end if;
    if c is null then
      c := 'x_' || substr(md5(random()::text || clock_timestamp()::text), 1, 10);
      insert into company_proofs (code, area, title_fr, title_pt, sort) values (c, p->>'area', trim(p->>'title'), trim(p->>'title'), 90);
    end if;
    select * into o from company_proofs where code = c for update;
    if o.code is null then return jsonb_build_object('ok', false, 'reason', 'values'); end if;
    update company_proofs set state = st, mode = md, ref = rf, authority = coalesce(nullif(left(trim(coalesce(p->>'authority', '')), 120), ''), authority), seen_at = case when nullif(p->>'seen', '') is null then null else ((p->>'seen') || ' ' || coalesce(nullif(p->>'time', ''), '00:00'))::timestamp at time zone 'America/Sao_Paulo' end,
      valid_until = nullif(p->>'valid', '')::date, next_check = nullif(p->>'next', '')::date, todo = nullif(left(trim(coalesce(p->>'todo', '')), 300), ''), note = nullif(left(trim(coalesce(p->>'note', '')), 400), ''),
      vault_id = nullif(p->>'vault', '')::uuid, checked_on = td, updated_at = now() where code = c returning * into n;
  exception when check_violation or not_null_violation or invalid_text_representation or datetime_field_overflow or invalid_datetime_format or foreign_key_violation then return jsonb_build_object('ok', false, 'reason', 'values');
  end;
  insert into company_proof_events (code, before, after) values (c, to_jsonb(o), to_jsonb(n));
  perform log_event('admin', 'proof_saved', null, null, null, jsonb_build_object('code', c, 'state', st, 'mode', md, 'ref', rf));
  return jsonb_build_object('ok', true, 'code', c);
end $$;
create or replace function public.admin_proofs() returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare td date := ct_day(now());
begin
  if not is_admin() then raise exception 'réservé à l''administrateur'; end if;
  return jsonb_build_object('today', td, 'list', (select jsonb_agg(to_jsonb(c) || jsonb_build_object('vault', (select title || ' v' || version from vault_documents v where v.id = c.vault_id),
      'color', proof_color(c, td), 'events', (select coalesce(jsonb_agg(jsonb_build_object('at', e.at, 'from', e.before->>'state', 'to', e.after->>'state', 'ref', e.after->>'ref') order by e.id desc), '[]'::jsonb) from company_proof_events e where e.code = c.code)) order by c.sort, c.code) from company_proofs c),
    'docs', (select coalesce(jsonb_agg(jsonb_build_object('id', v.id, 'title', v.title || ' v' || v.version) order by v.created_at desc), '[]'::jsonb) from vault_documents v where v.archived_at is null));
end $$;
create or replace function public.proof_color(c company_proofs, td date) returns text language sql immutable as $$
  select case when c.state = 'anomaly' or c.valid_until < td then 'bad' when c.state in ('postponed', 'conditional', 'not_set') then 'grey' when c.next_check < td then 'warn'
    when c.state in ('accepted', 'homologated', 'production') then 'ok' when c.state in ('access_ok', 'param_done', 'api_set') and c.mode in ('document', 'api') then 'ok' else 'warn' end $$;
revoke execute on function public.proof_color(company_proofs, date) from public, anon, authenticated;

-- Dossiers conditionnels.
alter table tax_filings drop constraint if exists tax_filings_kind_check;
alter table tax_filings add constraint tax_filings_kind_check check (kind in ('pgdas', 'defis', 'esocial', 'dctfweb', 'darf', 'reinf', 'mit'));
create or replace function public.filing_sheet(p_kind text, p_period date) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare m date := date_trunc('month', p_period)::date; e date := (date_trunc('month', p_period) + interval '1 month - 1 day')::date; c jsonb; pl jsonb; fs jsonb; mv boolean; sm date; paid bigint; es text; gi bigint; rev bigint; nf bigint; w text[] := '{}';
begin
  if p_kind = 'pgdas' then
    c := acc_das(m); rev := -acc_sum('3.1', m, e);
    select coalesce(sum(total_cents), 0) into nf from kombrio_invoices where status in ('authorized', 'cancel_pending') and date_trunc('month', compet) = m;
    if nf <> rev then w := w || 'invoiced'::text; end if;
    if exists (select 1 from bank_lines where status = 'pending' and day between m and e) then w := w || 'bank'::text; end if;
    if exists (select 1 from kombrio_invoices where month = m and status not in ('authorized', 'cancelled', 'substituted')) then w := w || 'open_invoices'::text; end if;
    if c is null then w := w || 'no_calc'::text; end if;
    if exists (select 1 from fiscal_rules where code in ('sn_receita', 'cod_servico') and state not in ('read', 'validated')) then w := w || 'rules'::text; end if;
    fs := simples_real()->'fs';
    if m in (date '2026-11-01', date '2026-12-01') then w := w || 'fs12'::text; end if;
    return jsonb_build_object('fs12', case when m in (date '2026-11-01', date '2026-12-01') then (select coalesce(sum(value::numeric), 0) from jsonb_each_text(fs) where key >= to_char(m - interval '12 months', 'YYYY-MM') and key < to_char(m, 'YYYY-MM')) end, 'calc', c, 'revenue', rev, 'invoiced', nf, 'by_account', (select coalesce(jsonb_agg(jsonb_build_object('code', a.code, 'fr', a.name_fr, 'pt', a.name_pt, 'cents', q.c) order by a.code), '[]'::jsonb)
        from (select l.account, -sum(l.amount_cents) c from acc_lines l join acc_entries x on x.id = l.entry_id where l.account like '3.1%' and x.day between m and e and x.source <> 'year_close' group by 1) q join acc_accounts a on a.code = q.account), 'warnings', to_jsonb(w));
  elsif p_kind = 'defis' then
    return jsonb_build_object('items', acc_report('defis', m, (m + interval '1 year - 1 day')::date, null, false), 'warnings', to_jsonb(case when exists (select 1 from generate_series(greatest(m, date_trunc('month', coalesce(acc_start(), m))), m + interval '11 months', interval '1 month') g where not acc_is_closed(g::date)) then array['months_open'] else array[]::text[] end));
  end if;
  if p_kind in ('reinf', 'mit') then
    select coalesce(sum(irrf_pf_cents + irrf_pj_cents), 0) into gi from payouts where status = 'paid' and ct_day(paid_at) between m and e;
    select coalesce(sum(cents), 0) into rev from profit_distributions where status = 'paid' and paid_on between m and e;
    if p_kind = 'reinf' then
      if gi > 0 then w := w || 'rf_irrf'::text; end if;
      if rev > 0 then w := w || 'rf_lucros'::text; end if;
    elsif coalesce((select tax_regime from admin_settings where id = 1), 'simples') <> 'simples' then w := w || 'mit_regime'::text; end if;
    return jsonb_build_object('signals', array_length(w, 1) is not null, 'irrf_guides', case when p_kind = 'reinf' then gi end, 'lucros', case when p_kind = 'reinf' then rev end,
      'warnings', to_jsonb(w || (case when array_length(w, 1) is null then p_kind || '_none' else 'qualify' end)));
  end if;
  select sum(gross_cents), max(esocial_ref) into paid, es from prolabore_payments where competence = m and cancelled_at is null;
  pl := case when coalesce(paid, 0) > 0 then (select jsonb_build_object('gross', paid, 'inss', i, 'irrf', t, 'net', paid - i - t) from (select z.i, case when r.id is null then 0 else irrf_pf_tax(r, paid, z.i) end t
      from (select round(least(paid, coalesce((select ceiling_cents from tax_rules where kind = 'inss_ci' and valid_from <= m order by valid_from desc limit 1), paid)) * 0.11)::bigint i) z
      left join lateral (select * from tax_rules where kind = 'irrf_pf' and valid_from <= m order by valid_from desc limit 1) r on true) q) end;
  select coalesce(sum(irrf_pf_cents + irrf_pj_cents), 0) into gi from payouts where status = 'paid' and ct_day(paid_at) between m and e;
  mv := pl is not null or (p_kind <> 'esocial' and gi > 0);
  sm := filing_sm(p_kind, m);
  if not mv and p_kind in ('esocial', 'dctfweb') then w := w || (case when sm is null then 'sm_send' else 'sm_done' end); end if;
  if not mv and p_kind = 'darf' then w := w || 'sm_darf'::text; end if;
  if mv and p_kind = 'dctfweb' then w := w || 'before_darf'::text; end if;
  if pl is not null and (select ceiling_cents from tax_rules where kind = 'inss_ci' and valid_from <= m order by valid_from desc limit 1) is null then w := w || 'no_ceiling'::text; end if;
  if pl is not null and extract(year from m) > (select max(extract(year from valid_from)) from tax_rules where kind = 'irrf_pf') then w := w || 'irrf_old'::text; end if;
  return jsonb_build_object('no_movement', not mv, 'sm', sm, 'prolabore', pl, 'esocial', es, 'irrf_guides', gi, 'total', coalesce((pl->>'inss')::bigint, 0) + coalesce((pl->>'irrf')::bigint, 0) + gi, 'warnings', to_jsonb(w));
end $$;
revoke execute on function public.filing_sheet(text, date) from public, anon, authenticated;

create or replace function public.filing_mark(p_kind text, p_period date, p_ref text) returns void
language plpgsql security definer set search_path = public as $$
declare o admin_obligations; d date; mm date;
begin
  select * into o from admin_obligations where code = case p_kind when 'pgdas' then 'das' when 'defis' then 'defis' when 'darf' then 'prolabore_darf' when 'esocial' then 'kombrio_esocial' when 'reinf' then 'reinf' when 'dctfweb' then 'prolabore_dctf' end;
  if not found then return; end if;
  mm := case when p_kind = 'defis' then make_date(extract(year from p_period)::int + 1, 3, 1) else (p_period + interval '1 month')::date end;
  for d in select * from obligation_dates(o, mm) loop
    insert into admin_obligation_done (obligation_id, due_on, done_by, ref, note) values (o.id, d, auth.uid(), left(p_ref, 120), 'Déclarations') on conflict (obligation_id, due_on) do nothing;
  end loop;
end $$;
revoke execute on function public.filing_mark(text, date, text) from public, anon, authenticated;

create or replace function public.admin_filings(p_month date) returns jsonb
language plpgsql security definer set search_path = public as $$
declare m date := date_trunc('month', p_month)::date; y date := date_trunc('year', p_month)::date; o date := (select cnpj_opened_on from admin_settings where id = 1);
begin
  if not is_admin() then raise exception 'réservé à l''administrateur'; end if;
  return jsonb_build_object('month', m, 'opened', o, 'today', ct_day(now()),
    'list', (select jsonb_agg(jsonb_build_object('kind', k.kind, 'period', k.period, 'due', k.due, 'ended', k.ended,
        'filing', (select to_jsonb(f) || jsonb_build_object('vault', (select title || ' v' || version from vault_documents where id = f.vault_id), 'bank', (select to_char(day, 'DD/MM/YYYY') || ' · ' || coalesce(nullif(counterpart, ''), title, '') from bank_lines where id = f.bank_line),
            'events', (select coalesce(jsonb_agg(jsonb_build_object('at', e.at, 'event', e.event, 'data', e.data) order by e.id desc), '[]'::jsonb) from tax_filing_events e where e.filing_id = f.id)) from tax_filings f where f.kind = k.kind and f.period = k.period and f.status <> 'replaced'),
        'older', (select count(*) from tax_filings f where f.kind = k.kind and f.period = k.period and f.status = 'replaced'),
        'sheet', filing_sheet(k.kind, k.period),
        'lines', (select coalesce(jsonb_agg(jsonb_build_object('id', b.id, 'day', b.day, 'cents', b.amount_cents, 'title', coalesce(nullif(b.counterpart, ''), b.title), 'same', exists (select 1 from tax_filings f where f.kind = k.kind and f.period = k.period and f.status = 'paid' and filing_same_ref(b, f))) order by b.day), '[]'::jsonb) from bank_lines b
            where b.amount_cents < 0 and exists (select 1 from tax_filings f where f.kind = k.kind and f.period = k.period and f.status = 'paid' and f.cents = -b.amount_cents and abs(b.day - f.paid_on) <= 7) and not exists (select 1 from tax_filings z where z.bank_line = b.id and z.status <> 'replaced'))) order by k.ord)
      from (select 'pgdas' as kind, m as period, tax_due('pgdas', m) as due, m < date_trunc('month', ct_day(now())) as ended, 1 as ord
        union all select 'esocial', m, tax_due('esocial', m), m < date_trunc('month', ct_day(now())), 2
        union all select 'dctfweb', m, tax_due('dctfweb', m), m < date_trunc('month', ct_day(now())), 3
        union all select 'darf', m, tax_due('darf', m), m < date_trunc('month', ct_day(now())), 4
        union all select 'reinf', m, tax_due('reinf', m), m < date_trunc('month', ct_day(now())), 6
        union all select 'mit', m, tax_due('dctfweb', m), m < date_trunc('month', ct_day(now())), 7
        union all select 'defis', y, tax_due('defis', y), y < date_trunc('year', ct_day(now())), 8) k),
    'docs', (select coalesce(jsonb_agg(jsonb_build_object('id', v.id, 'title', v.title || ' v' || v.version, 'cat', v.category) order by v.created_at desc), '[]'::jsonb) from vault_documents v where v.archived_at is null));
end $$;

-- Étapes : celles du 115, plus reinf et mit.
create or replace function public.admin_filing_action(p_kind text, p_period date, p_action text, p jsonb default '{}'::jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare m date := date_trunc('month', p_period)::date; f tax_filings; td date := ct_day(now()); o date := (select cnpj_opened_on from admin_settings where id = 1); d date; ref text := nullif(trim(coalesce(p->>'ref', '')), ''); nt text := nullif(left(trim(coalesce(p->>'note', '')), 300), ''); n int; c bigint; sh jsonb; ended boolean; bl bank_lines; pt text;
begin
  if not is_admin() then raise exception 'réservé à l''administrateur'; end if;
  if p_kind not in ('pgdas', 'defis', 'esocial', 'dctfweb', 'darf', 'reinf', 'mit') or m is null or (p_kind = 'defis' and extract(month from m) <> 1) then return jsonb_build_object('ok', false, 'reason', 'values'); end if;
  if o is not null and (case when p_kind = 'defis' then (m + interval '1 year - 1 day')::date else (m + interval '1 month - 1 day')::date end) < o then return jsonb_build_object('ok', false, 'reason', 'before'); end if;
  begin d := nullif(p->>'date', '')::date; exception when others then return jsonb_build_object('ok', false, 'reason', 'values'); end;
  if d > td then return jsonb_build_object('ok', false, 'reason', 'future'); end if;
  perform pg_advisory_xact_lock(hashtext('kombrio-filing-' || p_kind || m::text));
  select * into f from tax_filings where kind = p_kind and period = m and status <> 'replaced' for update;
  ended := case when p_kind = 'defis' then m < date_trunc('year', td) else m < date_trunc('month', td) end;
  if p_action in ('prepare', 'transmit') and exists (select 1 from watch_items where status = 'hold' and (case p_kind when 'mit' then 'dctfweb' else p_kind end) = any (kinds)) then return jsonb_build_object('ok', false, 'reason', 'hold'); end if;
  if p_action = 'prepare' then
    if f.id is not null and f.status not in ('prepared', 'not_required') then return jsonb_build_object('ok', false, 'reason', 'status'); end if;
    if not ended then return jsonb_build_object('ok', false, 'reason', 'not_ended'); end if;
    sh := filing_sheet(p_kind, m);
    if f.id is null then insert into tax_filings (kind, period, snapshot) values (p_kind, m, sh) returning * into f;
    else update tax_filings set snapshot = sh, status = 'prepared', note = null where id = f.id returning * into f; end if;
  elsif p_action = 'not_required' then
    if nt is null or length(nt) < 5 then return jsonb_build_object('ok', false, 'reason', 'note'); end if;
    if p_kind = 'defis' then return jsonb_build_object('ok', false, 'reason', 'always'); end if;
    if not ended then return jsonb_build_object('ok', false, 'reason', 'not_ended'); end if;
    sh := filing_sheet(p_kind, m);
    -- Reinf / MIT : un fait connu demande un motif écrit (l'app signale, elle ne qualifie pas).
    if p_kind in ('reinf', 'mit') and (sh->>'signals')::boolean and length(nt) < 20 then return jsonb_build_object('ok', false, 'reason', 'why'); end if;
    if p_kind in ('esocial', 'dctfweb', 'darf') and not (sh->>'no_movement')::boolean then return jsonb_build_object('ok', false, 'reason', 'moved'); end if;
    if p_kind in ('esocial', 'dctfweb') and sh->>'sm' is null then return jsonb_build_object('ok', false, 'reason', 'sm'); end if;
    if p_kind = 'pgdas' then return jsonb_build_object('ok', false, 'reason', 'always'); end if;   -- le PGDAS-D se déclare chaque mois, même à zéro
    if f.id is not null and f.status <> 'prepared' then return jsonb_build_object('ok', false, 'reason', 'status'); end if;
    if f.id is null then insert into tax_filings (kind, period, status, snapshot, note) values (p_kind, m, 'not_required', filing_sheet(p_kind, m), nt) returning * into f;
    else update tax_filings set status = 'not_required', note = nt where id = f.id returning * into f; end if;
    perform filing_mark(p_kind, m, 'não aplicável');
  else
    if f.id is null then return jsonb_build_object('ok', false, 'reason', 'status'); end if;
    if p_action = 'transmit' then
      if f.status <> 'prepared' then return jsonb_build_object('ok', false, 'reason', 'status'); end if;
      if d is null or d < m or length(coalesce(ref, '')) < 3 then return jsonb_build_object('ok', false, 'reason', 'proof'); end if;
      update tax_filings set status = 'transmitted', transmitted_on = d, receipt = ref where id = f.id;
    elsif p_action = 'accept' then
      if f.status <> 'transmitted' then return jsonb_build_object('ok', false, 'reason', 'status'); end if;
      begin c := (p->>'cents')::bigint; exception when others then c := null; end;
      if d is null or d < f.transmitted_on or length(coalesce(ref, '')) < 3 or (p_kind in ('pgdas', 'dctfweb', 'darf') and (c is null or c < 0)) or (p_kind = 'pgdas' and c > 0 and coalesce(p->>'anexo', '') not in ('III', 'V')) then return jsonb_build_object('ok', false, 'reason', 'proof'); end if;
      update tax_filings set status = case when p_kind in ('defis', 'esocial', 'reinf', 'mit') or c = 0 then 'closed' else 'accepted' end, accepted_on = d, accept_ref = ref, cents = c, anexo = nullif(p->>'anexo', '') where id = f.id returning * into f;
      if p_kind = 'pgdas' then
        perform admin_simples_filing(m, coalesce((f.snapshot->>'revenue')::bigint, 0), c, f.anexo, f.transmitted_on, f.receipt, null, null);
        if c = 0 then perform filing_mark('pgdas', m, f.receipt); end if;
      elsif p_kind in ('defis', 'reinf') then perform filing_mark(p_kind, m, f.receipt);
      elsif p_kind = 'esocial' then update prolabore_payments set esocial_ref = coalesce(esocial_ref, f.receipt) where competence = m and cancelled_at is null;
      end if;
      if p_kind in ('esocial', 'dctfweb') then perform filing_mark(p_kind, m, f.receipt); end if;
      if p_kind = 'darf' and c = 0 then perform filing_mark('darf', m, f.receipt); end if;
    elsif p_action = 'guide' then
      if f.status <> 'accepted' then return jsonb_build_object('ok', false, 'reason', 'status'); end if;
      begin d := nullif(p->>'due', '')::date; exception when others then d := null; end;
      if d is null or length(coalesce(ref, '')) < 3 then return jsonb_build_object('ok', false, 'reason', 'proof'); end if;
      update tax_filings set status = 'guide', guide_no = ref, guide_due = d where id = f.id;
    elsif p_action = 'pay' then
      if f.status <> 'guide' then return jsonb_build_object('ok', false, 'reason', 'status'); end if;
      if d is null or d < f.accepted_on or length(coalesce(ref, '')) < 3 then return jsonb_build_object('ok', false, 'reason', 'proof'); end if;
      update tax_filings set status = 'paid', paid_on = d, pay_ref = ref where id = f.id;
      if p_kind = 'pgdas' then perform admin_simples_filing(m, coalesce((f.snapshot->>'revenue')::bigint, 0), f.cents, f.anexo, f.transmitted_on, f.receipt, d, ref); perform filing_mark('pgdas', m, ref);
      elsif p_kind = 'darf' then perform filing_mark('darf', m, ref); end if;
    elsif p_action = 'reconcile' then
      if f.status <> 'paid' then return jsonb_build_object('ok', false, 'reason', 'status'); end if;
      select * into bl from bank_lines b where b.id::text = p->>'line' and b.amount_cents = -f.cents and abs(b.day - f.paid_on) <= 7 and not exists (select 1 from tax_filings z where z.bank_line = b.id and z.status <> 'replaced');
      if bl.id is null then return jsonb_build_object('ok', false, 'reason', 'line'); end if;
      -- Montant et date ne suffisent pas : la référence doit se retrouver dans le relevé, sinon une explication écrite.
      if not filing_same_ref(bl, f) and length(coalesce(nt, '')) < 5 then return jsonb_build_object('ok', false, 'reason', 'ref'); end if;
      update tax_filings set status = 'reconciled', bank_line = bl.id where id = f.id;
    elsif p_action = 'confirm' then
      if f.status <> 'reconciled' then return jsonb_build_object('ok', false, 'reason', 'status'); end if;
      if d is null or d < f.paid_on or length(coalesce(ref, '')) < 3 or coalesce(p->>'cleared', '') not in ('yes', 'no') then return jsonb_build_object('ok', false, 'reason', 'proof'); end if;
      pt := 'imput_' || p_kind || '_' || to_char(m, 'YYYYMM');
      if p->>'cleared' = 'yes' then
        update tax_filings set status = 'confirmed', confirmed_on = d, confirm_ref = ref where id = f.id;
        update company_points set closed_at = now(), close_note = 'Reconnu par la Receita : ' || ref where code = pt and closed_at is null;
      else
        insert into company_points (code, title, detail, level) values (pt, 'Payé mais encore ouvert : ' || upper(p_kind) || ' ' || to_char(m, 'MM/YYYY'), 'Ne pas payer une seconde fois. Preuve bancaire gardée. Référence consultée : ' || ref, 'grave')
          on conflict (code) do update set closed_at = null, close_note = null, detail = excluded.detail;
      end if;
    elsif p_action = 'proof' then
      if not exists (select 1 from vault_documents where id = nullif(p->>'vault', '')::uuid and archived_at is null) then return jsonb_build_object('ok', false, 'reason', 'values'); end if;
      update tax_filings set vault_id = (p->>'vault')::uuid where id = f.id;
    elsif p_action = 'rectify' then
      if f.status in ('prepared', 'not_required') or nt is null or length(nt) < 5 then return jsonb_build_object('ok', false, 'reason', case when nt is null or length(nt) < 5 then 'note' else 'status' end); end if;
      update tax_filings set status = 'replaced', note = nt where id = f.id;
      insert into tax_filings (kind, period, version, snapshot) values (p_kind, m, f.version + 1, filing_sheet(p_kind, m)) returning * into f;
    else return jsonb_build_object('ok', false, 'reason', 'action'); end if;
  end if;
  update tax_filings set updated_at = now() where id = f.id;
  insert into tax_filing_events (filing_id, event, data) values (f.id, p_action, jsonb_strip_nulls(jsonb_build_object('ref', ref, 'date', p->>'date', 'cents', p->>'cents', 'cleared', p->>'cleared', 'note', nt)));
  perform log_event('admin', 'filing_' || p_action, null, null, null, jsonb_build_object('kind', p_kind, 'period', m, 'data', p));
  return jsonb_build_object('ok', true);
end $$;
do $$ declare x text; begin
  execute 'revoke execute on function public.filing_sheet(text, date) from public, anon, authenticated'; execute 'revoke execute on function public.filing_mark(text, date, text) from public, anon, authenticated';
  foreach x in array array['admin_filings(date)', 'admin_filing_action(text, date, text, jsonb)', 'admin_proofs()', 'admin_proof_save(text, jsonb)'] loop
    execute 'revoke execute on function public.' || x || ' from public, anon'; execute 'grant execute on function public.' || x || ' to authenticated';
  end loop;
end $$;
create or replace function pg_temp.patch(f text, a text, b text) returns void language plpgsql as $$
declare s text := pg_get_functiondef(f::regprocedure);
begin
  if position(b in s) > 0 then return; end if;
  if position(a in s) = 0 then raise exception 'patch % : texte attendu absent', f; end if;
  execute replace(s, a, b);
end $$;
select pg_temp.patch('public.admin_watch_item(bigint,text,text[],text,text)', 'array[''pgdas'', ''defis'', ''esocial'', ''dctfweb'', ''darf'']', 'array[''pgdas'', ''defis'', ''esocial'', ''dctfweb'', ''darf'', ''reinf'']');
select pg_temp.patch('public.fiscal_reminder(date)', 'd vault_documents;', 'd vault_documents; d_ company_proofs;');
select pg_temp.patch('public.fiscal_reminder(date)', '  if n = 0 then return 0; end if;', '  for d_ in select * from company_proofs where state not in (''postponed'', ''conditional'', ''not_set'') and (valid_until - td in (30, 15, 7, 0) or next_check = td) loop
    items := items || jsonb_build_object(''level'', case when d_.valid_until - td in (7, 0) then ''grave'' else ''attention'' end, ''text'', case when d_.next_check = td then ''À contrôler aujourd''''hui · '' else ''Valable jusqu''''au '' || to_char(d_.valid_until, ''DD/MM/YYYY'') || '' · '' end || d_.title_fr); n := n + 1;
  end loop;
  if n = 0 then return 0; end if;');
select pg_temp.patch('public.fiscal_alerts()', '  -- Facturation et déclarations.', '  select count(*) into n from company_proofs c where proof_color(c, td) = ''bad''; if n > 0 then out := out || jsonb_build_object(''k'', ''provas'', ''l'', ''grave'', ''v'', jsonb_build_object(''n'', n), ''h'', ''provas''); end if;
  for r in select z.k, to_char(m - interval ''1 month'', ''YYYY-MM'') p from (values (''reinf''), (''mit'')) z(k) where (o is null or m > o) and (filing_sheet(z.k, (m - interval ''1 month'')::date)->>''signals'')::boolean and not exists (select 1 from tax_filings f where f.kind = z.k and f.period = m - interval ''1 month'' and f.status not in (''prepared'', ''replaced'')) loop
    out := out || jsonb_build_object(''k'', ''condicional'', ''l'', ''attention'', ''v'', jsonb_build_object(''t'', r.k, ''m'', r.p), ''h'', ''declaracoes/'' || r.p); end loop;
  -- Facturation et déclarations.');
insert into ledger (actor_kind, event, data) select 'system', 'v188_installed', jsonb_build_object('script', '117') where not exists (select 1 from ledger where event = 'v188_installed');
-- Résultat : trois « oui ».
select 'Fiches de preuve' as controle, case when (select count(*) from company_proofs) >= 36 then 'oui' else 'NON' end as resultat
union all select 'Reinf et MIT', case when filing_sheet('reinf', '2026-12-01') ? 'signals' and filing_sheet('mit', '2026-12-01') ? 'signals' then 'oui' else 'NON' end
union all select 'Dates inchangées', case when tax_due('dctfweb', '2026-12-01') = '2027-01-29' and tax_due('darf', '2026-12-01') = '2027-01-19' then 'oui' else 'NON' end;
