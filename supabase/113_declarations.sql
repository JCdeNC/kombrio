-- 113 · v184 : un dossier par déclaration (PGDAS-D, DEFIS, eSocial du pró-labore, DCTFWeb, DARF) : préparée, transmise, acceptée, document de
-- paiement, payée, rapprochée. Rien n'est transmis ni payé d'ici. Une étape ne se franchit qu'avec sa preuve. Relançable sans effet de bord.
create table if not exists tax_filings (
  id           uuid primary key default gen_random_uuid(),
  kind         text not null check (kind in ('pgdas', 'defis', 'esocial', 'dctfweb', 'darf')),
  period       date not null check (extract(day from period) = 1),          -- mois (ou 1er janvier de l'année pour la DEFIS)
  version      int not null default 1 check (version > 0),                   -- 2, 3… = retificadora
  status       text not null default 'prepared' check (status in ('prepared', 'transmitted', 'accepted', 'guide', 'paid', 'reconciled', 'closed', 'not_required', 'replaced')),
  snapshot     jsonb not null,
  transmitted_on date, receipt text, accepted_on date, accept_ref text, cents bigint check (cents >= 0), anexo text,
  guide_no text, guide_due date, paid_on date, pay_ref text, bank_line uuid references bank_lines, vault_id uuid references vault_documents,
  note         text, created_at timestamptz not null default now(), updated_at timestamptz not null default now(),
  unique (kind, period, version)
);
create unique index if not exists tax_filings_live on tax_filings (kind, period) where status <> 'replaced';
create unique index if not exists tax_filings_bank on tax_filings (bank_line) where bank_line is not null and status <> 'replaced';
create table if not exists tax_filing_events (id bigint generated always as identity primary key, filing_id uuid not null references tax_filings, at timestamptz not null default now(), event text not null, data jsonb not null default '{}'::jsonb);
do $$ declare x text; begin
  foreach x in array array['tax_filings', 'tax_filing_events'] loop
    execute format('alter table %I enable row level security', x); execute format('drop policy if exists "admin lit" on %I', x);
    execute format('create policy "admin lit" on %I for select using (is_admin())', x); execute format('revoke insert, update, delete, truncate on %I from anon, authenticated', x);
  end loop;
end $$;

-- Feuille de travail : ce que l'app sait, au moment où on regarde.
create or replace function public.filing_sheet(p_kind text, p_period date) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare m date := date_trunc('month', p_period)::date; e date := (date_trunc('month', p_period) + interval '1 month - 1 day')::date; c jsonb; pl jsonb; paid bigint; es text; gi bigint; rev bigint; nf bigint; w text[] := '{}';
begin
  if p_kind = 'pgdas' then
    c := acc_das(m); rev := -acc_sum('3.1', m, e);
    select coalesce(sum(total_cents), 0) into nf from kombrio_invoices where status in ('authorized', 'cancel_pending') and date_trunc('month', compet) = m;
    if nf <> rev then w := w || 'invoiced'::text; end if;
    if exists (select 1 from bank_lines where status = 'pending' and day between m and e) then w := w || 'bank'::text; end if;
    if exists (select 1 from kombrio_invoices where month = m and status not in ('authorized', 'cancelled', 'substituted')) then w := w || 'open_invoices'::text; end if;
    if c is null then w := w || 'no_calc'::text; end if;
    if exists (select 1 from fiscal_rules where code in ('sn_receita', 'cod_servico') and state not in ('read', 'validated')) then w := w || 'rules'::text; end if;
    return jsonb_build_object('calc', c, 'revenue', rev, 'invoiced', nf, 'by_account', (select coalesce(jsonb_agg(jsonb_build_object('code', a.code, 'fr', a.name_fr, 'pt', a.name_pt, 'cents', q.c) order by a.code), '[]'::jsonb)
        from (select l.account, -sum(l.amount_cents) c from acc_lines l join acc_entries x on x.id = l.entry_id where l.account like '3.1%' and x.day between m and e and x.source <> 'year_close' group by 1) q join acc_accounts a on a.code = q.account), 'warnings', to_jsonb(w));
  elsif p_kind = 'defis' then
    return jsonb_build_object('items', acc_report('defis', m, (m + interval '1 year - 1 day')::date, null, false), 'warnings', to_jsonb(case when exists (select 1 from generate_series(greatest(m, date_trunc('month', coalesce(acc_start(), m))), m + interval '11 months', interval '1 month') g where not acc_is_closed(g::date)) then array['months_open'] else array[]::text[] end));
  end if;
  select sum(gross_cents), max(esocial_ref) into paid, es from prolabore_payments where competence = m and cancelled_at is null;
  pl := case when coalesce(paid, 0) > 0 then (select jsonb_build_object('gross', paid, 'inss', i, 'irrf', t, 'net', paid - i - t) from (select z.i, case when r.id is null then 0 else irrf_pf_tax(r, paid, z.i) end t
      from (select round(least(paid, coalesce((select ceiling_cents from tax_rules where kind = 'inss_ci' and valid_from <= m order by valid_from desc limit 1), paid)) * 0.11)::bigint i) z
      left join lateral (select * from tax_rules where kind = 'irrf_pf' and valid_from <= m order by valid_from desc limit 1) r on true) q) end;
  select coalesce(sum(irrf_pf_cents + irrf_pj_cents), 0) into gi from payouts where status = 'paid' and ct_day(paid_at) between m and e;
  if pl is null then w := w || 'no_prolabore'::text; end if;
  if pl is not null and (select ceiling_cents from tax_rules where kind = 'inss_ci' and valid_from <= m order by valid_from desc limit 1) is null then w := w || 'no_ceiling'::text; end if;
  if pl is not null and extract(year from m) > (select max(extract(year from valid_from)) from tax_rules where kind = 'irrf_pf') then w := w || 'irrf_old'::text; end if;
  return jsonb_build_object('prolabore', pl, 'esocial', es, 'irrf_guides', gi, 'total', coalesce((pl->>'inss')::bigint, 0) + coalesce((pl->>'irrf')::bigint, 0) + gi, 'warnings', to_jsonb(w));
end $$;
revoke execute on function public.filing_sheet(text, date) from public, anon, authenticated;

-- Coche l'échéance du calendrier correspondante (mois suivant ; DEFIS : mars suivant).
create or replace function public.filing_mark(p_kind text, p_period date, p_ref text) returns void
language plpgsql security definer set search_path = public as $$
declare o admin_obligations; d date; mm date;
begin
  select * into o from admin_obligations where code = case p_kind when 'pgdas' then 'das' when 'defis' then 'defis' when 'darf' then 'prolabore_darf' else 'prolabore_dctf' end;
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
        'lines', (select coalesce(jsonb_agg(jsonb_build_object('id', b.id, 'day', b.day, 'cents', b.amount_cents, 'title', coalesce(nullif(b.counterpart, ''), b.title)) order by b.day), '[]'::jsonb) from bank_lines b
            where b.amount_cents < 0 and exists (select 1 from tax_filings f where f.kind = k.kind and f.period = k.period and f.status = 'paid' and f.cents = -b.amount_cents and abs(b.day - f.paid_on) <= 7) and not exists (select 1 from tax_filings z where z.bank_line = b.id and z.status <> 'replaced'))) order by k.ord)
      from (select 'pgdas' as kind, m as period, agenda_due(extract(year from m + interval '1 month')::int, extract(month from m + interval '1 month')::int, 20, 'next') as due, m < date_trunc('month', ct_day(now())) as ended, 1 as ord
        union all select 'esocial', m, agenda_due(extract(year from m + interval '1 month')::int, extract(month from m + interval '1 month')::int, 15, 'next'), m < date_trunc('month', ct_day(now())), 2
        union all select 'dctfweb', m, agenda_due(extract(year from m + interval '1 month')::int, extract(month from m + interval '1 month')::int, 15, 'next'), m < date_trunc('month', ct_day(now())), 3
        union all select 'darf', m, agenda_due(extract(year from m + interval '1 month')::int, extract(month from m + interval '1 month')::int, 20, 'prev'), m < date_trunc('month', ct_day(now())), 4
        union all select 'defis', y, agenda_due(extract(year from y)::int + 1, 3, 31, 'prev'), y < date_trunc('year', ct_day(now())), 5) k),
    'docs', (select coalesce(jsonb_agg(jsonb_build_object('id', v.id, 'title', v.title || ' v' || v.version, 'cat', v.category) order by v.created_at desc), '[]'::jsonb) from vault_documents v where v.archived_at is null));
end $$;

-- Étapes : prepare, transmit, accept, guide, pay, reconcile, not_required, rectify, proof.
create or replace function public.admin_filing_action(p_kind text, p_period date, p_action text, p jsonb default '{}'::jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare m date := date_trunc('month', p_period)::date; f tax_filings; td date := ct_day(now()); o date := (select cnpj_opened_on from admin_settings where id = 1); d date; ref text := nullif(trim(coalesce(p->>'ref', '')), ''); nt text := nullif(left(trim(coalesce(p->>'note', '')), 300), ''); n int; c bigint; sh jsonb; ended boolean;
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
    if p_kind = 'pgdas' then return jsonb_build_object('ok', false, 'reason', 'always'); end if;   -- le PGDAS-D se déclare chaque mois, même à zéro
    if f.id is not null and f.status <> 'prepared' then return jsonb_build_object('ok', false, 'reason', 'status'); end if;
    if f.id is null then insert into tax_filings (kind, period, status, snapshot, note) values (p_kind, m, 'not_required', filing_sheet(p_kind, m), nt) returning * into f;
    else update tax_filings set status = 'not_required', note = nt where id = f.id returning * into f; end if;
    if p_kind in ('darf', 'defis') or not exists (select 1 from unnest(array['esocial', 'dctfweb']) z where not exists (select 1 from tax_filings t where t.kind = z and t.period = m and t.status not in ('prepared', 'replaced'))) then
      perform filing_mark(p_kind, m, 'não aplicável'); end if;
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
      if p_kind in ('esocial', 'dctfweb') and not exists (select 1 from unnest(array['esocial', 'dctfweb']) z where not exists (select 1 from tax_filings t where t.kind = z and t.period = m and t.status in ('accepted', 'guide', 'paid', 'reconciled', 'closed', 'not_required'))) then perform filing_mark(p_kind, m, f.receipt); end if;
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
      if not exists (select 1 from bank_lines b where b.id = nullif(p->>'line', '')::uuid and b.amount_cents = -f.cents and abs(b.day - f.paid_on) <= 7) then return jsonb_build_object('ok', false, 'reason', 'line'); end if;
      update tax_filings set status = 'reconciled', bank_line = (p->>'line')::uuid where id = f.id;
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
  insert into tax_filing_events (filing_id, event, data) values (f.id, p_action, jsonb_strip_nulls(jsonb_build_object('ref', ref, 'date', p->>'date', 'cents', p->>'cents', 'note', nt)));
  perform log_event('admin', 'filing_' || p_action, null, null, null, jsonb_build_object('kind', p_kind, 'period', m, 'data', p));
  return jsonb_build_object('ok', true);
end $$;
do $$ declare x text; begin
  foreach x in array array['admin_filings(date)', 'admin_filing_action(text, date, text, jsonb)'] loop
    execute 'revoke execute on function public.' || x || ' from public, anon'; execute 'grant execute on function public.' || x || ' to authenticated';
  end loop;
end $$;
update admin_obligations set link = 'declaracoes' where code in ('das', 'defis', 'prolabore_dctf', 'prolabore_darf') and link is null;
insert into ledger (actor_kind, event, data) select 'system', 'v184_installed', jsonb_build_object('script', '113') where not exists (select 1 from ledger where event = 'v184_installed');
-- Résultat : deux « oui ».
select 'Dossiers de déclaration' as controle, case when to_regclass('public.tax_filings') is not null and to_regprocedure('public.admin_filing_action(text,date,text,jsonb)') is not null then 'oui' else 'NON' end as resultat
union all select 'Calendrier relié', case when (select count(*) from admin_obligations where link = 'declaracoes') >= 4 then 'oui' else 'NON' end;
