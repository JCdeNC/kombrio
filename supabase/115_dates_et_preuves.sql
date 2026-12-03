-- 115 · v186 : dates officielles en règles datées (DCTFWeb = dernier jour ouvrable), fériés de Rio, première période sans mouvement,
-- paiement reconnu par la Receita, rapprochement avec la référence, FS12 de 11 et 12/2026. Rien n'est transmis ni payé d'ici.
-- Sources : gov.br « Declarar débitos e créditos tributários federais » (12/11/2026) ; ADE Corat 95/2026, art. 1º §1º et art. 13 ; MOS eSocial
-- S-1.3 (NO 12/2026), cap. I item 12 et S-1299 ; Receita 13/11/2026 (PGDAS-D). Relançable sans effet de bord.
create table if not exists due_rules (
  kind text not null check (kind in ('pgdas', 'defis', 'esocial', 'dctfweb', 'darf', 'reinf')), valid_from date not null,
  offset_months int not null default 1, day int check (day between 1 and 31), business text not null check (business in ('prev', 'next', 'last')),
  source text not null, url text, checked_on date, primary key (kind, valid_from));
create table if not exists local_holidays (md text primary key check (md ~ '^\d{2}-\d{2}$'), name text not null);
do $$ declare x text; begin
  foreach x in array array['due_rules', 'local_holidays'] loop
    execute format('alter table %I enable row level security', x); execute format('drop policy if exists "admin lit" on %I', x);
    execute format('create policy "admin lit" on %I for select using (is_admin())', x); execute format('revoke insert, update, delete, truncate on %I from anon, authenticated', x);
  end loop;
end $$;
insert into local_holidays values ('01-20', 'São Sebastião (Rio)'), ('04-23', 'São Jorge (RJ)'), ('12-31', 'Sem expediente bancário ao público') on conflict do nothing;
insert into due_rules (kind, valid_from, offset_months, day, business, source, url, checked_on) values
  ('pgdas', '2018-01-01', 1, 20, 'next', 'Res. CGSN 140/2018, art. 38 et 40', 'https://www8.receita.fazenda.gov.br/SimplesNacional/', null),
  ('esocial', '2018-01-01', 1, 15, 'next', 'MOS eSocial S-1.3 (NO 12/2026), S-1299', 'https://www.gov.br/esocial/pt-br/documentacao-tecnica/manuais', '2026-12-03'),
  ('dctfweb', '2025-01-01', 1, null, 'last', 'Receita : último dia útil do mês seguinte', 'https://www.gov.br/pt-br/servicos/declarar-debitos-e-creditos-tributarios-federais', '2026-12-03'),
  ('darf', '2018-01-01', 1, 20, 'prev', 'ADE Corat 95/2026, art. 13', 'https://www.gov.br/receitafederal/pt-br/assuntos/agenda-tributaria', '2026-12-03'),
  ('reinf', '2018-01-01', 1, 15, 'prev', 'Receita, FAQ EFD-Reinf 1.12', 'https://www.gov.br/receitafederal/pt-br/acesso-a-informacao/perguntas-frequentes/sped/efd-reinf/efdr/1-geral/1-12-qual-e-o', '2026-12-03'),
  ('defis', '2018-01-01', 14, 31, 'prev', 'Res. CGSN 196/2026, art. 144-F ; date prudente', 'https://www8.receita.fazenda.gov.br/SimplesNacional/', null)
on conflict do nothing;

create or replace function public.local_holiday(d date) returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from local_holidays where md = to_char(d, 'MM-DD')) $$;
-- Échéance d'une période. Un férié local ne fait jamais gagner de jour : il avance la date, il ne la recule pas.
create or replace function public.tax_due(p_kind text, p_period date) returns date
language plpgsql stable security definer set search_path = public as $$
declare r due_rules; mm date; d date; m date := date_trunc('month', p_period)::date;
begin
  select * into r from due_rules where kind = p_kind and valid_from <= m order by valid_from desc limit 1;
  if r.kind is null then return null; end if;
  mm := (m + make_interval(months => r.offset_months))::date;
  d := agenda_due(extract(year from mm)::int, extract(month from mm)::int, r.day, r.business);
  while not br_business_day(d) or local_holiday(d) loop d := d - 1; end loop;
  return d;
end $$;
revoke execute on function public.tax_due(text, date), public.local_holiday(date) from public, anon, authenticated;

-- Dates des obligations liées à une règle : même source que les dossiers.
create or replace function public.obligation_dates(o admin_obligations, p_month date) returns setof date
language sql stable security definer set search_path = public as $$
  select d from (
    select coalesce(tax_due(case o.code when 'das' then 'pgdas' when 'prolabore_dctf' then 'dctfweb' when 'prolabore_darf' then 'darf' when 'kombrio_esocial' then 'esocial' when 'reinf' then 'reinf' when 'defis' then 'defis' end,
        case when o.code = 'defis' then (date_trunc('month', p_month) - interval '14 months')::date else (date_trunc('month', p_month) - interval '1 month')::date end),
      agenda_due(extract(year from p_month)::int, extract(month from p_month)::int, o.day, o.business)) as d
    where o.freq in ('monthly', 'yearly') and (o.months is null or extract(month from p_month)::int = any (o.months))
    union all
    select g::date from generate_series(date_trunc('month', p_month), date_trunc('month', p_month) + interval '1 month - 1 day', interval '1 day') g
    where o.freq = 'weekly' and extract(isodow from g)::int = o.weekday
    union all
    select o.once_on where o.freq = 'once' and o.once_on is not null and date_trunc('month', o.once_on) = date_trunc('month', p_month)
  ) x
$$;
revoke execute on function public.obligation_dates(admin_obligations, date) from public, anon, authenticated;
-- INSS des guides : le 15 est la date de l'eSocial ; la DCTFWeb se transmet ensuite, avant le DARF du 20 (toujours dû quand il y a une retenue).
create or replace function public.inss_due_dates(p_month date, out dctf date, out darf date)
language sql stable security definer set search_path = public as $$ select tax_due('esocial', p_month), tax_due('darf', p_month) $$;

-- Agenda de Kombrio : eSocial et DCTFWeb séparés.
update admin_obligations set title_fr = 'DCTFWeb de Kombrio', title_pt = 'DCTFWeb da Kombrio', day = null, business = 'last',
  detail_fr = 'Dernier jour ouvrable du mois suivant. À transmettre avant le 20 s''il y a un DARF de paie.', detail_pt = 'Último dia útil do mês seguinte. Transmitir antes do dia 20 se houver DARF da folha.', updated_at = now() where code = 'prolabore_dctf' and business is distinct from 'last';
insert into admin_obligations (code, category, title_fr, title_pt, detail_fr, detail_pt, freq, months, day, weekday, business, once_on, regime, needs_cnpj, active, link, sort)
select 'kombrio_esocial', 'impots', 'eSocial de Kombrio (S-1299, avec ou sans mouvement)', 'eSocial da Kombrio (S-1299, com ou sem movimento)', 'Compétence du mois précédent.', 'Competência do mês anterior.',
  'monthly', null, 15, null, 'next', null, 'all', true, true, 'declaracoes', 60 where not exists (select 1 from admin_obligations where code = 'kombrio_esocial');

-- Dossiers : reconnaissance par la Receita.
alter table tax_filings add column if not exists confirmed_on date;
alter table tax_filings add column if not exists confirm_ref text;
alter table tax_filings drop constraint if exists tax_filings_status_check;
alter table tax_filings add constraint tax_filings_status_check check (status in ('prepared', 'transmitted', 'accepted', 'guide', 'paid', 'reconciled', 'confirmed', 'closed', 'not_required', 'replaced'));
-- Dernier « sans mouvement » accepté, s'il n'y a pas eu de mouvement depuis.
create or replace function public.filing_sm(p_kind text, p_period date) returns date
language sql stable security definer set search_path = public as $$
  select max(f.period) from tax_filings f where f.kind = p_kind and f.status = 'closed' and (f.snapshot->>'no_movement')::boolean and f.period < p_period
    and not exists (select 1 from prolabore_payments x where x.cancelled_at is null and x.competence > f.period and x.competence < p_period)
    and not exists (select 1 from tax_filings z where z.kind = f.kind and z.status not in ('replaced', 'not_required') and z.period > f.period and z.period < p_period and not coalesce((z.snapshot->>'no_movement')::boolean, false)) $$;
-- La référence du paiement ou du document se retrouve-t-elle dans la ligne du relevé ?
create or replace function public.filing_same_ref(b bank_lines, f tax_filings) returns boolean
language sql stable security definer set search_path = public as $$
  with h as (select regexp_replace(upper(concat_ws('|', b.ext_id, b.e2e, b.title, b.description)), '[^A-Z0-9|]', '', 'g') x)
  select exists (select 1 from h, unnest(array[f.pay_ref, f.guide_no]) r, lateral (select regexp_replace(upper(coalesce(r, '')), '[^A-Z0-9]', '', 'g') v) q where length(q.v) >= 6 and position(q.v in h.x) > 0) $$;
revoke execute on function public.filing_sm(text, date), public.filing_same_ref(bank_lines, tax_filings) from public, anon, authenticated;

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
  select * into o from admin_obligations where code = case p_kind when 'pgdas' then 'das' when 'defis' then 'defis' when 'darf' then 'prolabore_darf' when 'esocial' then 'kombrio_esocial' else 'prolabore_dctf' end;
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
        union all select 'defis', y, tax_due('defis', y), y < date_trunc('year', ct_day(now())), 5) k),
    'docs', (select coalesce(jsonb_agg(jsonb_build_object('id', v.id, 'title', v.title || ' v' || v.version, 'cat', v.category) order by v.created_at desc), '[]'::jsonb) from vault_documents v where v.archived_at is null));
end $$;

-- Étapes : celles du 113, plus confirm (reconnu par la Receita).
create or replace function public.admin_filing_action(p_kind text, p_period date, p_action text, p jsonb default '{}'::jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare m date := date_trunc('month', p_period)::date; f tax_filings; td date := ct_day(now()); o date := (select cnpj_opened_on from admin_settings where id = 1); d date; ref text := nullif(trim(coalesce(p->>'ref', '')), ''); nt text := nullif(left(trim(coalesce(p->>'note', '')), 300), ''); n int; c bigint; sh jsonb; ended boolean; bl bank_lines; pt text;
begin
  if not is_admin() then raise exception 'réservé à l''administrateur'; end if;
  if p_kind not in ('pgdas', 'defis', 'esocial', 'dctfweb', 'darf') or m is null or (p_kind = 'defis' and extract(month from m) <> 1) then return jsonb_build_object('ok', false, 'reason', 'values'); end if;
  if o is not null and (case when p_kind = 'defis' then (m + interval '1 year - 1 day')::date else (m + interval '1 month - 1 day')::date end) < o then return jsonb_build_object('ok', false, 'reason', 'before'); end if;
  begin d := nullif(p->>'date', '')::date; exception when others then return jsonb_build_object('ok', false, 'reason', 'values'); end;
  if d > td then return jsonb_build_object('ok', false, 'reason', 'future'); end if;
  perform pg_advisory_xact_lock(hashtext('kombrio-filing-' || p_kind || m::text));
  select * into f from tax_filings where kind = p_kind and period = m and status <> 'replaced' for update;
  ended := case when p_kind = 'defis' then m < date_trunc('year', td) else m < date_trunc('month', td) end;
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
      update tax_filings set status = case when p_kind in ('defis', 'esocial') or c = 0 then 'closed' else 'accepted' end, accepted_on = d, accept_ref = ref, cents = c, anexo = nullif(p->>'anexo', '') where id = f.id returning * into f;
      if p_kind = 'pgdas' then
        perform admin_simples_filing(m, coalesce((f.snapshot->>'revenue')::bigint, 0), c, f.anexo, f.transmitted_on, f.receipt, null, null);
        if c = 0 then perform filing_mark('pgdas', m, f.receipt); end if;
      elsif p_kind = 'defis' then perform filing_mark('defis', m, f.receipt);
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
  foreach x in array array['admin_filings(date)', 'admin_filing_action(text, date, text, jsonb)'] loop
    execute 'revoke execute on function public.' || x || ' from public, anon'; execute 'grant execute on function public.' || x || ' to authenticated';
  end loop;
end $$;

-- Retouches ciblées de fonctions existantes (refus si le texte attendu n'est pas là).
create or replace function pg_temp.patch(f text, a text, b text) returns void language plpgsql as $$
declare s text := pg_get_functiondef(f::regprocedure);
begin
  if position(b in s) > 0 then return; end if;
  if position(a in s) = 0 then raise exception 'patch % : texte attendu absent', f; end if;
  execute replace(s, a, b);
end $$;
select pg_temp.patch('public.agenda_items(date,date)', 'filter (where status in (''dctfweb'', ''darf'', ''paid''))', 'filter (where status in (''esocial'', ''dctfweb'', ''darf'', ''paid''))');
select pg_temp.patch('public.agenda_reminder()', ''' : eSocial + DCTFWeb (''', ''' : eSocial (''');
select pg_temp.patch('public.agenda_reminder()', ''' : DARF à payer (''', ''' : DCTFWeb, puis DARF à payer (''');
select pg_temp.patch('public.admin_agenda(date)', 'where br_holiday(g::date))', 'where br_holiday(g::date) or local_holiday(g::date))');
select pg_temp.patch('public.simples_core(date,date,jsonb,jsonb,text)', 'agenda_due(extract(year from m + interval ''1 month'')::int, extract(month from m + interval ''1 month'')::int, 20, ''next'')', 'tax_due(''pgdas'', m)');
select pg_temp.patch('public.fiscal_alerts()', 'agenda_due(extract(year from r.g + interval ''1 month'')::int, extract(month from r.g + interval ''1 month'')::int, 20, ''next'') < td', 'tax_due(''pgdas'', r.g) < td');
select pg_temp.patch('public.fiscal_alerts()', 'for r in select kind, period, guide_due from tax_filings', 'for r in select kind, period from tax_filings where status in (''paid'', ''reconciled'') and paid_on < td - 10 loop out := out || jsonb_build_object(''k'', ''receita'', ''l'', ''attention'', ''v'', jsonb_build_object(''t'', r.kind, ''m'', to_char(r.period, ''YYYY-MM'')), ''h'', ''declaracoes/'' || to_char(r.period, ''YYYY-MM'')); end loop;
    for r in select kind, period, guide_due from tax_filings');
insert into fiscal_rules (code, title_fr, title_pt, body_fr, body_pt, source, url, valid_from, state, checked_on) values
 ('prazo_dctfweb', 'Échéance DCTFWeb', 'Prazo DCTFWeb', 'Dernier jour ouvrable du mois suivant. Le DARF de paie reste dû le 20.', 'Último dia útil do mês seguinte. O DARF da folha continua no dia 20.', 'Receita Federal', 'https://www.gov.br/pt-br/servicos/declarar-debitos-e-creditos-tributarios-federais', '2025-01-01', 'read', '2026-12-03'),
 ('esocial_sem_mov', 'eSocial sans mouvement', 'eSocial sem movimento', 'Société neuve sans mouvement : S-1299 « sans mouvement » dès le mois de constitution. Pas de répétition tant que rien ne change.', 'Empresa nova sem movimento: S-1299 "sem movimento" já no mês de constituição. Sem repetição enquanto nada mudar.', 'MOS eSocial S-1.3 (NO 12/2026), cap. I item 12', 'https://www.gov.br/esocial/pt-br/documentacao-tecnica/manuais', '2023-01-01', 'read', '2026-12-03'),
 ('esocial_723', 'Dirigeant sans rémunération', 'Sócio sem remuneração', 'Catégorie 723 : à informer seulement en cas de rémunération. Le S-2300 déjà envoyé reste à relire.', 'Categoria 723: informar somente se houver remuneração. O S-2300 já enviado deve ser revisto.', 'MOS eSocial S-1.3 (NO 12/2026)', 'https://www.gov.br/esocial/pt-br/documentacao-tecnica/manuais', null, 'partial', '2026-12-03'),
 ('pgdas_fs12', 'PGDAS-D de 11 et 12/2026', 'PGDAS-D de 11 e 12/2026', 'Masse salariale des 12 mois demandée pour toutes les activités ; plus de choix caisse / compétence.', 'FS12 exigida para todas as atividades; sem escolha entre caixa e competência.', 'Receita Federal, 13/11/2026', 'https://www.gov.br/receitafederal/pt-br/assuntos/noticias/2026/novembro/pgdas-d-e-atualizado-para-atender-a-reforma-tributaria-a-partir-de-novembro-de-2026/', '2026-11-01', 'read', '2026-12-03'),
 ('feriado_rio', 'Fériés de Rio', 'Feriados do Rio', 'Un férié local déplace les dates. Dans l''app il avance toujours l''échéance, jamais l''inverse.', 'Feriado local altera as datas. No app ele sempre antecipa, nunca posterga.', 'ADE Corat 95/2026, art. 1º §1º', 'https://www.gov.br/receitafederal/pt-br/assuntos/agenda-tributaria', null, 'partial', '2026-12-03')
on conflict (code) do nothing;
insert into ledger (actor_kind, event, data) select 'system', 'v186_installed', jsonb_build_object('script', '115') where not exists (select 1 from ledger where event = 'v186_installed');
-- Résultat : quatre « oui ».
select 'DCTFWeb de décembre : 29/01/2027' as controle, case when tax_due('dctfweb', '2026-12-01') = '2027-01-29' then 'oui' else 'NON' end as resultat
union all select 'DARF et PGDAS-D de décembre : 19/01/2027', case when tax_due('darf', '2026-12-01') = '2027-01-19' and tax_due('pgdas', '2026-12-01') = '2027-01-19' then 'oui' else 'NON' end
union all select 'eSocial de décembre : 15/01/2027', case when tax_due('esocial', '2026-12-01') = '2027-01-15' then 'oui' else 'NON' end
union all select 'DEFIS 2026 : 31/03/2027', case when tax_due('defis', '2026-01-01') = '2027-03-31' then 'oui' else 'NON' end;
