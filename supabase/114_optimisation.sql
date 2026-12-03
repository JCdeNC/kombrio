-- 114 · v183 : alertes fiscales et financières, bénéfices (jamais l'argent des guides), avis du comptable. Informatif : aucune alerte ne
-- déclenche un paiement, une rémunération ou une déclaration. Relançable sans effet de bord.

-- 1. Alertes --------------------------------------------------------------------------------------------------------------------------
create or replace function public.fiscal_alerts() returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare td date := ct_day(now()); m date := date_trunc('month', ct_day(now()))::date; o date := (select cnpj_opened_on from admin_settings where id = 1); out jsonb := '[]'::jsonb;
  a jsonb; b jsonb; p jsonb; lim bigint; cum bigint; mo int; bank bigint; third bigint; v bigint; n int; r record; up bigint; st date := acc_start();
begin
  -- Fator R et annexe : mois en cours et suivant.
  a := acc_das(m); b := acc_das((m + interval '1 month')::date); p := acc_das((m - interval '1 month')::date);
  if b is not null and (b->>'janela_meses')::int > 0 and coalesce((b->>'rbt12_cents')::numeric, 0) > 0 then
    if (b->>'fator_r')::numeric < 0.28 then out := out || jsonb_build_object('k', 'fr28', 'l', 'attention', 'v', jsonb_build_object('p', round((b->>'fator_r')::numeric * 100, 2), 'm', b->>'mes', 'x', greatest(0, ceil((b->>'rbt12_cents')::numeric * 0.28 - (b->>'folha12_cents')::numeric))), 'h', 'simples');
    elsif (b->>'fator_r')::numeric < 0.30 then out := out || jsonb_build_object('k', 'fr30', 'l', 'info', 'v', jsonb_build_object('p', round((b->>'fator_r')::numeric * 100, 2), 'm', b->>'mes'), 'h', 'simples'); end if;
  end if;
  if a is not null and b is not null and a->>'anexo' <> b->>'anexo' and (coalesce((a->>'receita_cents')::numeric, 0) > 0 or coalesce((b->>'rbt12_cents')::numeric, 0) > 0) then out := out || jsonb_build_object('k', 'anexo', 'l', case when b->>'anexo' = 'V' then 'attention' else 'info' end, 'v', jsonb_build_object('a', a->>'anexo', 'b', b->>'anexo', 'm', b->>'mes'), 'h', 'simples'); end if;
  if p is not null and a is not null and coalesce((p->>'receita_cents')::numeric, 0) > 0 and abs((a->>'aliquota_efetiva')::numeric - (p->>'aliquota_efetiva')::numeric) >= 0.005 then
    out := out || jsonb_build_object('k', 'taxa', 'l', 'info', 'v', jsonb_build_object('a', round((p->>'aliquota_efetiva')::numeric * 100, 2), 'b', round((a->>'aliquota_efetiva')::numeric * 100, 2)), 'h', 'simples'); end if;
  if b is not null and (b->>'rbt12_cents') is not null then
    select min(up_to_cents) into up from acc_simples_tables where anexo = b->>'anexo' and up_to_cents >= (b->>'rbt12_cents')::numeric;
    if up is not null and up < 480000000 and (b->>'rbt12_cents')::numeric >= up * 0.9 then out := out || jsonb_build_object('k', 'faixa', 'l', 'info', 'v', jsonb_build_object('v', (b->>'rbt12_cents')::numeric, 'u', up, 'f', b->>'faixa'), 'h', 'simples'); end if;
  end if;
  -- Limites : l'année d'ouverture, 400 000 R$ × mois d'activité (sous-limite 300 000) ; ensuite 4,8 M et 3,6 M.
  if o is not null then
    mo := case when extract(year from o) = extract(year from td) then 13 - extract(month from o)::int else 12 end;
    cum := -acc_sum('3.1', date_trunc('year', td)::date, td); lim := 40000000::bigint * mo;
    if cum >= lim * 0.8 then out := out || jsonb_build_object('k', 'limite', 'l', 'grave', 'v', jsonb_build_object('v', cum, 'u', lim), 'h', 'simples');
    elsif cum >= 30000000::bigint * mo * 0.8 then out := out || jsonb_build_object('k', 'sublimite', 'l', 'attention', 'v', jsonb_build_object('v', cum, 'u', 30000000::bigint * mo), 'h', 'simples'); end if;
  end if;
  -- Fonds des guides et trésorerie.
  if st is not null then
    bank := acc_sum('1.1.1', null, td, false); third := -acc_sum('2.1.1', null, td, false);
    if third > 0 and bank < third then out := out || jsonb_build_object('k', 'fundos', 'l', 'grave', 'v', jsonb_build_object('v', bank, 'u', third), 'h', 'compta'); end if;
    v := bank - third + acc_sum('2.1.2', null, td, false) + acc_sum('2.1.3', null, td, false);
    if v < 0 and bank >= third then out := out || jsonb_build_object('k', 'caixa', 'l', 'attention', 'v', jsonb_build_object('v', v), 'h', 'compta'); end if;
  end if;
  select count(*), coalesce(sum(guide_cents), 0) into n, v from visits where status = 'received' and received_at < now() - interval '35 days';
  if n > 0 then out := out || jsonb_build_object('k', 'repasses', 'l', 'attention', 'v', jsonb_build_object('n', n, 'v', v), 'h', 'payouts'); end if;
  select count(*) into n from bank_lines where status = 'pending' and day < td - 15; if n > 0 then out := out || jsonb_build_object('k', 'banco', 'l', 'info', 'v', jsonb_build_object('n', n), 'h', 'compta/banque'); end if;
  -- Facturation et déclarations.
  for r in select to_char(month, 'YYYY-MM') k, count(*) c from kombrio_invoices where status in ('draft', 'ready', 'rejected', 'uncertain') and month < m group by 1 order by 1 loop
    out := out || jsonb_build_object('k', 'notas', 'l', 'attention', 'v', jsonb_build_object('n', r.c, 'm', r.k), 'h', 'factures/' || r.k); end loop;
  if o is not null then
    for r in select g::date as g from generate_series(greatest(date_trunc('month', o), m - interval '11 months'), m - interval '1 month', interval '1 month') g loop
      v := null; select das_cents into v from simples_filings where month = r.g;
      if v is null then if agenda_due(extract(year from r.g + interval '1 month')::int, extract(month from r.g + interval '1 month')::int, 20, 'next') < td then out := out || jsonb_build_object('k', 'pgdas', 'l', 'grave', 'v', jsonb_build_object('m', to_char(r.g, 'YYYY-MM')), 'h', 'declaracoes/' || to_char(r.g, 'YYYY-MM')); end if;
      else a := acc_das(r.g); if a is not null and abs((a->>'das_cents')::bigint - v) > 100 then out := out || jsonb_build_object('k', 'das_dif', 'l', 'attention', 'v', jsonb_build_object('m', to_char(r.g, 'YYYY-MM'), 'e', (a->>'das_cents')::bigint, 'o', v), 'h', 'simples/das'); end if; end if;
    end loop;
    for r in select kind, period, guide_due from tax_filings where status = 'guide' and guide_due < td loop out := out || jsonb_build_object('k', 'guia', 'l', 'grave', 'v', jsonb_build_object('t', r.kind, 'm', to_char(r.period, 'YYYY-MM')), 'h', 'declaracoes/' || to_char(r.period, 'YYYY-MM')); end loop;
    if not exists (select 1 from tax_rules where kind = 'inss_ci' and ceiling_cents is not null and extract(year from valid_from) = extract(year from td)) then out := out || jsonb_build_object('k', 'teto', 'l', 'info', 'v', jsonb_build_object('y', extract(year from td)), 'h', 'inss'); end if;
    if not exists (select 1 from tax_rules where kind = 'irrf_pf' and extract(year from valid_from) = extract(year from td)) then out := out || jsonb_build_object('k', 'irrf', 'l', 'info', 'v', jsonb_build_object('y', extract(year from td)), 'h', 'inss'); end if;
    if (select salario_minimo_cents from acc_settings where id = 1) is null then out := out || jsonb_build_object('k', 'salmin', 'l', 'info', 'v', '{}'::jsonb, 'h', 'compta'); end if;
    for r in select competence from prolabore_payments where cancelled_at is null and esocial_ref is null and paid_on < td - 10 loop out := out || jsonb_build_object('k', 'esocial', 'l', 'attention', 'v', jsonb_build_object('m', to_char(r.competence, 'YYYY-MM')), 'h', 'declaracoes/' || to_char(r.competence, 'YYYY-MM')); end loop;
  end if;
  return (select coalesce(jsonb_agg(x order by case x->>'l' when 'grave' then 0 when 'attention' then 1 else 2 end), '[]'::jsonb) from jsonb_array_elements(out) x);
end $$;
revoke execute on function public.fiscal_alerts() from public, anon, authenticated;

-- 2. Bénéfices --------------------------------------------------------------------------------------------------------------------------
create table if not exists profit_distributions (
  id         bigint generated always as identity primary key,
  status     text not null default 'proposed' check (status in ('proposed', 'validated', 'paid', 'cancelled')),
  cents      bigint not null check (cents > 0),
  basis      jsonb not null,
  decision   text, validated_at timestamptz, paid_on date, pay_ref text, withheld_cents bigint check (withheld_cents >= 0), note text,
  vault_id   uuid references vault_documents,
  created_at timestamptz not null default now()
);
alter table profit_distributions enable row level security;
drop policy if exists "admin lit" on profit_distributions; create policy "admin lit" on profit_distributions for select using (is_admin());
revoke insert, update, delete, truncate on profit_distributions from anon, authenticated;

-- Le plus petit de : bénéfice comptable disponible, et argent propre (banque − guides − impôts − dû à l'associé) ; moins la réserve.
create or replace function public.profit_basis() returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare td date := ct_day(now()); luc bigint; bank bigint; third bigint; tax bigint; soc bigint; res bigint; prop bigint; av bigint;
begin
  luc := -(acc_sum('2.3.2', null, td, false) + acc_sum('3', null, td, false) + acc_sum('4', null, td, false));
  bank := acc_sum('1.1.1', null, td, false); third := greatest(0, -acc_sum('2.1.1', null, td, false)); tax := greatest(0, -(acc_sum('2.1.2', null, td, false) + acc_sum('2.1.3.01', null, td, false) + acc_sum('2.1.3.02', null, td, false)));
  soc := greatest(0, -acc_sum('2.1.3.03', null, td, false)); res := coalesce((select reserve_cents from acc_settings where id = 1), 0);
  select coalesce(sum(cents), 0) into prop from profit_distributions where status in ('proposed', 'validated');
  av := greatest(0, least(luc, bank - third - tax - soc) - res - prop);
  return jsonb_build_object('lucro', luc, 'banco', bank, 'terceiros', third, 'impostos', tax, 'socio', soc, 'reserva', res, 'previsto', prop, 'disponivel', av, 'receita', -acc_sum('3', date_trunc('year', td)::date, td), 'meses_abertos',
    (select count(*) from generate_series(date_trunc('month', coalesce(acc_start(), td)), date_trunc('month', td) - interval '1 month', interval '1 month') g where not acc_is_closed(g::date)), 'mes_pago', (select coalesce(sum(cents), 0) from profit_distributions where status = 'paid' and date_trunc('month', paid_on) = date_trunc('month', td)));
end $$;
revoke execute on function public.profit_basis() from public, anon, authenticated;

create or replace function public.admin_optim() returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
  if not is_admin() then raise exception 'réservé à l''administrateur'; end if;
  return jsonb_build_object('alerts', fiscal_alerts(), 'basis', profit_basis(), 'today', ct_day(now()), 'list', (select coalesce(jsonb_agg(to_jsonb(d) order by d.id desc), '[]'::jsonb) from profit_distributions d));
end $$;
create or replace function public.admin_profit(p_id bigint, p_action text, p jsonb default '{}'::jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare d profit_distributions; b jsonb; c bigint; nt text := nullif(trim(coalesce(p->>'note', '')), ''); dt date; av bigint; w bigint;
begin
  if not is_admin() then raise exception 'réservé à l''administrateur'; end if;
  perform pg_advisory_xact_lock(hashtext('kombrio-profit')); b := profit_basis(); av := (b->>'disponivel')::bigint;
  if p_action = 'propose' then
    begin c := (p->>'cents')::bigint; exception when others then c := null; end;
    if coalesce(c, 0) <= 0 then return jsonb_build_object('ok', false, 'reason', 'values'); end if;
    if c > av then return jsonb_build_object('ok', false, 'reason', 'too_much', 'available', av); end if;
    insert into profit_distributions (cents, basis, note) values (c, b, nt) returning * into d;
  else
    select * into d from profit_distributions where id = p_id for update;
    if not found then return jsonb_build_object('ok', false, 'reason', 'values'); end if;
    if p_action = 'validate' then
      if d.status <> 'proposed' or length(coalesce(nt, '')) < 5 then return jsonb_build_object('ok', false, 'reason', case when d.status <> 'proposed' then 'status' else 'note' end); end if;
      if least((b->>'lucro')::bigint, (b->>'banco')::bigint - (b->>'terceiros')::bigint - (b->>'impostos')::bigint - (b->>'socio')::bigint) - (b->>'reserva')::bigint < (b->>'previsto')::bigint then return jsonb_build_object('ok', false, 'reason', 'too_much', 'available', av); end if;
      if (b->>'meses_abertos')::int > 0 then return jsonb_build_object('ok', false, 'reason', 'months_open'); end if;   -- sur des mois clôturés seulement
      update profit_distributions set status = 'validated', decision = nt, validated_at = now(), basis = b where id = d.id;
    elsif p_action = 'pay' then
      begin dt := nullif(p->>'date', '')::date; w := coalesce(nullif(p->>'withheld', '')::bigint, 0); exception when others then return jsonb_build_object('ok', false, 'reason', 'values'); end;
      if d.status <> 'validated' then return jsonb_build_object('ok', false, 'reason', 'status'); end if;
      if dt is null or dt > ct_day(now()) or dt < ct_day(d.validated_at) or length(trim(coalesce(p->>'ref', ''))) < 3 or w < 0 or w > d.cents then return jsonb_build_object('ok', false, 'reason', 'values'); end if;
      update profit_distributions set status = 'paid', paid_on = dt, pay_ref = trim(p->>'ref'), withheld_cents = w where id = d.id;
    elsif p_action = 'cancel' then
      if d.status not in ('proposed', 'validated') or length(coalesce(nt, '')) < 5 then return jsonb_build_object('ok', false, 'reason', case when d.status not in ('proposed', 'validated') then 'status' else 'note' end); end if;
      update profit_distributions set status = 'cancelled', note = nt where id = d.id;
    else return jsonb_build_object('ok', false, 'reason', 'values'); end if;
  end if;
  perform log_event('admin', 'profit_' || p_action, null, null, null, jsonb_build_object('id', d.id, 'cents', d.cents, 'data', p));
  return jsonb_build_object('ok', true);
end $$;

-- 3. Avis du comptable de la LTDA : il valide ou demande une correction ; rien ne change tout seul ----------------------------------------
create table if not exists contador_reviews (
  id         bigint generated always as identity primary key,
  topic      text not null check (topic in ('rule', 'service', 'filing', 'closing', 'invoice', 'profit', 'question')),
  ref        text not null check (length(ref) between 1 and 80),
  verdict    text not null check (verdict in ('ok', 'correction', 'question')),
  message    text not null check (length(trim(message)) between 3 and 600),
  author     uuid, author_name text, created_at timestamptz not null default now(),
  answer     text, answered_at timestamptz
);
alter table contador_reviews enable row level security;
drop policy if exists "admin lit" on contador_reviews; create policy "admin lit" on contador_reviews for select using (is_admin());
revoke insert, update, delete, truncate on contador_reviews from anon, authenticated;

create or replace function public.contador_pendencias() returns jsonb
language plpgsql security definer set search_path = public as $$
begin
  perform contador_guard('contador_view', jsonb_build_object('kind', 'revisoes'));
  return jsonb_build_object(
    'rules', (select coalesce(jsonb_agg(jsonb_build_object('ref', r.code, 'title', r.title_pt, 'title_fr', r.title_fr, 'body', r.body_pt, 'body_fr', r.body_fr, 'source', r.source, 'url', r.url, 'state', r.state) order by r.state, r.code), '[]'::jsonb) from fiscal_rules r),
    'services', (select coalesce(jsonb_agg(jsonb_build_object('ref', s.code, 'title', s.desc_pt, 'body', concat_ws(' · ', 'cTribNac ' || coalesce(s.ctribnac, '—'), 'NBS ' || coalesce(s.nbs, '—')), 'state', case when s.validated_at is null then 'to_read' else 'validated' end) order by s.code), '[]'::jsonb) from fiscal_services s),
    'filings', (select coalesce(jsonb_agg(jsonb_build_object('ref', f.kind || ' ' || to_char(f.period, 'YYYY-MM') || ' v' || f.version, 'title', upper(f.kind) || ' ' || to_char(f.period, 'MM/YYYY'), 'body', concat_ws(' · ', f.receipt, case when f.cents is not null then 'R$ ' || replace(to_char(f.cents / 100.0, 'FM999999990.00'), '.', ',') end), 'state', f.status) order by f.period desc, f.kind), '[]'::jsonb) from tax_filings f where f.status <> 'replaced'),
    'reviews', (select coalesce(jsonb_agg(jsonb_build_object('id', v.id, 'topic', v.topic, 'ref', v.ref, 'verdict', v.verdict, 'message', v.message, 'who', v.author_name, 'at', v.created_at, 'answer', v.answer, 'answered', v.answered_at) order by v.id desc), '[]'::jsonb) from contador_reviews v));
end $$;
create or replace function public.contador_revisar(p_topic text, p_ref text, p_verdict text, p_message text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare n text;
begin
  if not is_contador() then raise exception 'réservé au comptable de Kombrio'; end if;
  if p_topic not in ('rule', 'service', 'filing', 'closing', 'invoice', 'profit', 'question') or p_verdict not in ('ok', 'correction', 'question') or length(trim(coalesce(p_message, ''))) not between 3 and 600 or length(coalesce(p_ref, '')) not between 1 and 80 then return jsonb_build_object('ok', false, 'reason', 'values'); end if;
  select name into n from ltda_contadores where user_id = auth.uid();
  insert into contador_reviews (topic, ref, verdict, message, author, author_name) values (p_topic, p_ref, p_verdict, trim(p_message), auth.uid(), n);
  perform contador_guard('contador_review', jsonb_build_object('topic', p_topic, 'ref', p_ref, 'verdict', p_verdict));
  if p_verdict <> 'ok' then insert into company_points (title, detail, level) values (left('Avis du comptable : ' || p_ref, 160), left(trim(p_message), 400), 'attention'); end if;
  return jsonb_build_object('ok', true);
end $$;
create or replace function public.admin_review_answer(p_id bigint, p_answer text) returns jsonb
language plpgsql security definer set search_path = public as $$
begin
  if not is_admin() then raise exception 'réservé à l''administrateur'; end if;
  if length(trim(coalesce(p_answer, ''))) < 2 then return jsonb_build_object('ok', false, 'reason', 'note'); end if;
  update contador_reviews set answer = left(trim(p_answer), 600), answered_at = now() where id = p_id;
  if not found then return jsonb_build_object('ok', false); end if;
  perform log_event('admin', 'review_answered', null, null, null, jsonb_build_object('id', p_id)); return jsonb_build_object('ok', true);
end $$;
do $$ declare x text; begin
  foreach x in array array['admin_optim()', 'admin_profit(bigint, text, jsonb)', 'contador_pendencias()', 'contador_revisar(text, text, text, text)', 'admin_review_answer(bigint, text)'] loop
    execute 'revoke execute on function public.' || x || ' from public, anon'; execute 'grant execute on function public.' || x || ' to authenticated';
  end loop;
end $$;
insert into ledger (actor_kind, event, data) select 'system', 'v183_installed', jsonb_build_object('script', '114') where not exists (select 1 from ledger where event = 'v183_installed');
-- Résultat : trois « oui ».
select 'Alertes' as controle, case when jsonb_typeof(fiscal_alerts()) = 'array' then 'oui' else 'NON' end as resultat
union all select 'Bénéfices', case when (profit_basis()->>'disponivel')::bigint >= 0 then 'oui' else 'NON' end
union all select 'Avis du comptable', case when to_regprocedure('public.contador_revisar(text,text,text,text)') is not null then 'oui' else 'NON' end;
