-- Kombrio · script 142 (10/12/2026, v225) : L'INSS IGNORE LES COMPTES D'ESSAI (demande de JC, 10/12).
-- À lancer APRÈS le 141. Rejouable sans danger. Aucune donnée modifiée : seules 3 fonctions de lecture/préparation changent.
-- AVANT : Admin › INSS (« À faire », « Déclarations du mois », « Préparer le mois ») et le rappel e-mail du 10 et du 18
--         comptaient aussi les établissements marqués « compte de test » (ex. Frankresto · 2026-11 · 0,11 R$ « à préparer »).
-- APRÈS : un établissement marqué « compte de test » n'apparaît plus nulle part dans l'INSS et n'est jamais préparé.
--         S'il est démarqué, il revient tel quel (rien n'est effacé).
-- Copie exacte des fonctions du script 049, avec seulement les filtres « not is_test » ajoutés.

create or replace function public.admin_inss_prepare(p_month date) returns jsonb
language plpgsql security definer set search_path = public as $$
declare m0 date := date_trunc('month', p_month)::date; pid uuid; snap jsonb; d inss_declarations; pa partners;
        created int := 0; updated int := 0; frozen int := 0; dd record;
begin
  if not is_admin() then raise exception 'réservé à l''administrateur'; end if;
  if m0 > date_trunc('month', now())::date then return jsonb_build_object('ok', false, 'reason', 'future'); end if;
  perform pg_advisory_xact_lock(hashtext('kombrio-inss-' || m0::text));
  select * into dd from inss_due_dates(m0);
  for pid in
    select distinct l.partner_id from payout_lines l join payouts p on p.id = l.payout_id
    join partners px on px.id = l.partner_id join cities c on c.id = px.city_id
    where l.tax_kind = 'cpf' and p.status = 'paid' and date_trunc('month', p.paid_at at time zone c.timezone)::date = m0
      and not coalesce(px.is_test, false)   -- v225 : comptes d'essai ignorés
    union select d0.partner_id from inss_declarations d0 join partners x0 on x0.id = d0.partner_id where d0.month = m0 and not coalesce(x0.is_test, false)
  loop
    snap := inss_month_lines(pid, m0);
    select * into pa from partners where id = pid;
    select * into d from inss_declarations where partner_id = pid and month = m0;
    if d.id is null then
      insert into inss_declarations (partner_id, month, doc_code, declarant_name, declarant_tax_id, filing, lines, rules,
                                     gross_cents, inss_cents, guides, sha256, dctf_due, darf_due)
      values (pid, m0, 'INSS-' || to_char(m0, 'YYYY-MM') || '-' || upper(left(md5(pid::text), 8)),
              pa.name, pa.tax_id, pa.inss_filing, snap->'lines', snap->'rules',
              (snap->>'gross_cents')::bigint, (snap->>'inss_cents')::bigint, (snap->>'guides')::int, snap->>'sha256', dd.dctf, dd.darf)
      returning * into d;
      created := created + 1;
      perform log_event('admin', 'inss_declaration_prepared', null, null, null, jsonb_build_object(
        'declaration', d.id, 'doc', d.doc_code, 'partner', pid, 'month', m0, 'inss', d.inss_cents, 'sha256', d.sha256));
    elsif d.status = 'draft' then
      if d.sha256 is distinct from snap->>'sha256' or d.filing is distinct from pa.inss_filing
         or d.declarant_tax_id is distinct from pa.tax_id or d.declarant_name is distinct from pa.name then
        update inss_declarations set lines = snap->'lines', rules = snap->'rules', gross_cents = (snap->>'gross_cents')::bigint,
               inss_cents = (snap->>'inss_cents')::bigint, guides = (snap->>'guides')::int, sha256 = snap->>'sha256',
               filing = pa.inss_filing, declarant_name = pa.name, declarant_tax_id = pa.tax_id
        where id = d.id;
        updated := updated + 1;
        perform log_event('admin', 'inss_declaration_refreshed', null, null, null, jsonb_build_object(
          'declaration', d.id, 'doc', d.doc_code, 'inss_before', d.inss_cents, 'inss', (snap->>'inss_cents')::bigint, 'sha256', snap->>'sha256'));
      end if;
    elsif d.sha256 is distinct from snap->>'sha256' then
      frozen := frozen + 1;   -- écart signalé dans la vue, jamais corrigé ici
    end if;
  end loop;
  return jsonb_build_object('ok', true, 'created', created, 'updated', updated, 'gaps', frozen);
end $$;

create or replace function public.admin_inss_overview(p_month date) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare m0 date := date_trunc('month', p_month)::date; dd record; decls jsonb; missing jsonb;
begin
  if not is_admin() then raise exception 'réservé à l''administrateur'; end if;
  select * into dd from inss_due_dates(m0);
  select coalesce(jsonb_agg(inss_declaration_json(d, true) || jsonb_build_object(
           'partner_status', pa.status, 'partner_filing', pa.inss_filing, 'procuracao_at', pa.inss_procuracao_at,
           'procuracao_note', pa.inss_procuracao_note) order by d.declarant_name), '[]'::jsonb) into decls
  from inss_declarations d join partners pa on pa.id = d.partner_id where d.month = m0 and not coalesce(pa.is_test, false);
  select coalesce(jsonb_agg(jsonb_build_object('partner_id', x.partner_id, 'name', pa.name, 'inss_cents', x.inss)), '[]'::jsonb) into missing
  from (select l.partner_id, sum(l.inss_cents)::bigint inss from payout_lines l join payouts p on p.id = l.payout_id
        join partners pa on pa.id = l.partner_id join cities c on c.id = pa.city_id
        where l.tax_kind = 'cpf' and p.status = 'paid' and date_trunc('month', p.paid_at at time zone c.timezone)::date = m0
          and not coalesce(pa.is_test, false)
          and not exists (select 1 from inss_declarations d where d.partner_id = l.partner_id and d.month = m0)
        group by l.partner_id) x join partners pa on pa.id = x.partner_id;
  return jsonb_build_object('month', to_char(m0, 'YYYY-MM'), 'dctf_due', dd.dctf, 'darf_due', dd.darf,
    'declarations', decls, 'missing', missing,
    'inss_total_cents', (select coalesce(sum((x->>'inss_cents')::bigint), 0) from jsonb_array_elements(decls) x)
                        + (select coalesce(sum((x->>'inss_cents')::bigint), 0) from jsonb_array_elements(missing) x),
    'paid_total_cents', (select coalesce(sum((x->>'inss_cents')::bigint), 0) from jsonb_array_elements(decls) x where x->>'status' = 'paid'));
end $$;

create or replace function public.inss_todo() returns jsonb
language sql stable security definer set search_path = public as $$
  with months as (
    select l.partner_id, date_trunc('month', p.paid_at at time zone c.timezone)::date as month, sum(l.inss_cents)::bigint as inss
    from payout_lines l join payouts p on p.id = l.payout_id join partners pa on pa.id = l.partner_id join cities c on c.id = pa.city_id
    where l.tax_kind = 'cpf' and p.status = 'paid' and not coalesce(pa.is_test, false)   -- v225 : comptes d'essai ignorés
      and date_trunc('month', p.paid_at at time zone c.timezone)::date < date_trunc('month', now() at time zone c.timezone)::date
    group by 1, 2)
  select coalesce(jsonb_agg(jsonb_build_object('partner_id', m.partner_id, 'name', pa.name, 'month', to_char(m.month, 'YYYY-MM'),
           'inss_cents', m.inss, 'status', coalesce(d.status, 'none'), 'darf_due', (inss_due_dates(m.month)).darf,
           'dctf_due', (inss_due_dates(m.month)).dctf, 'gap', d.id is not null and d.status <> 'draft' and d.sha256 is distinct from (inss_month_lines(m.partner_id, m.month)->>'sha256'))
         order by m.month, pa.name), '[]'::jsonb)
  from months m join partners pa on pa.id = m.partner_id
  left join inss_declarations d on d.partner_id = m.partner_id and d.month = m.month
  where d.id is null or d.status <> 'paid' or d.sha256 is distinct from (inss_month_lines(m.partner_id, m.month)->>'sha256')
$$;

