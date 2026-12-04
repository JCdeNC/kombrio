-- Kombrio · script 122 (04/12/2026, v196) : ARGENT SORTANT CONTRÔLÉ + CONSEIL FISCAL DU MOIS (lot 2 du référentiel).
-- Rejouable sans danger. À lancer AVANT de publier la v196.
--   1. Un virement marqué « payé » à la main est cherché dans le relevé bancaire (montant sortant, E2E). Pas trouvé : il faut
--      « forcer » avec un motif, gardé au journal. Le suivi par Inter (E2E confirmé par la banque) ne change pas.
--   2. Conseil du mois (règle d'or : coût fiscal global le plus bas pour Kombrio ET le fondateur, légalement) : pró-labore conseillé
--      ce mois-ci d'après le comparateur du Simples sur 12 mois, marge de dividendes sans impôt, gain estimé. Une phrase, un bouton
--      « Je valide », chaque conseil daté et gardé (« pourquoi avez-vous fait ça ? »). Recalculé le 1er de chaque mois et à la demande.
--   3. Petits points de l'audit v194 : verify_payment réservé à l'usage interne ; compteur de la FAQ limité ; séjour de 99 personnes
--      au plus ; bilan de santé à jour (formule Pro, toutes les tâches programmées).
--   4. ISS à Rio : pas de retenue par l'établissement pour le code 10.02 quand Kombrio et lui sont à Rio (Lei 691/1984, art. 14) —
--      règle rangée dans le registre, avec la condition : toujours émettre la NFS-e.

-- 1. Virements : contrôle avec le relevé --------------------------------------------------------------------------------------
create or replace function public.payout_bank_state(p_cents bigint, p_ref text, p_at timestamptz, p_payout uuid default null) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare ref text := upper(nullif(trim(coalesce(p_ref, '')), '')); d date := ct_day(coalesce(p_at, now())); l bank_lines; s bank_state; n int; covered boolean;
begin
  select * into s from bank_state where id = 1;
  if ref is not null then
    select * into l from bank_lines b where b.amount_cents < 0 and (upper(b.e2e) = ref
        or (length(ref) >= 20 and position(ref in upper(coalesce(b.title, '') || ' ' || coalesce(b.description, '') || ' ' || coalesce(b.counterpart, ''))) > 0))
      order by (b.amount_cents = -p_cents) desc, b.day desc limit 1;
    if found then
      return jsonb_build_object('state', case when l.amount_cents = -p_cents then 'found' else 'amount' end, 'day', l.day, 'cents', -l.amount_cents, 'to', coalesce(nullif(l.counterpart, ''), l.title));
    end if;
  end if;
  -- Sans identifiant : une sortie du même montant, pas encore rattachée à un autre virement.
  select count(*) into n from bank_lines b where b.amount_cents = -p_cents and b.day between d - 3 and d + 3 and (b.e2e is null or ref is null)
     and (coalesce(b.match_kind, '') <> 'payout' or b.match_id = p_payout::text);
  if n > 0 then
    return (select jsonb_build_object('state', 'likely', 'day', b.day, 'cents', -b.amount_cents, 'to', coalesce(nullif(b.counterpart, ''), b.title), 'lines', n)
              from bank_lines b where b.amount_cents = -p_cents and b.day between d - 3 and d + 3 and (b.e2e is null or ref is null)
               and (coalesce(b.match_kind, '') <> 'payout' or b.match_id = p_payout::text) order by abs(b.day - d) limit 1);
  end if;
  covered := (s.last_origin = 'api' and s.last_import > coalesce(p_at, now())) or exists (select 1 from bank_lines b where b.day > d);
  return jsonb_build_object('state', case when covered then 'missing' else 'nodata' end);
end $$;

create or replace function public.confirm_payout_checked(p_payout uuid, p_reference text, p_force boolean default false, p_why text default null) returns jsonb
language plpgsql security definer set search_path = public as $$
declare po payouts; b jsonb; ok boolean; why text := left(trim(coalesce(p_why, '')), 300);
begin
  if not is_admin() then raise exception 'réservé à l''administrateur'; end if;
  if coalesce(trim(p_reference), '') = '' then return jsonb_build_object('ok', false, 'reason', 'ref'); end if;
  select * into po from payouts where id = p_payout and status = 'in_progress';
  if not found then return jsonb_build_object('ok', false, 'reason', 'status'); end if;
  b := payout_bank_state(po.amount_cents, p_reference, now(), po.id);
  if b->>'state' not in ('found', 'likely') then
    if not coalesce(p_force, false) then return jsonb_build_object('ok', false, 'reason', 'bank', 'bank', b); end if;
    if length(why) < 5 then return jsonb_build_object('ok', false, 'reason', 'why', 'bank', b); end if;
  end if;
  ok := confirm_payout(p_payout, p_reference);
  if not coalesce(ok, false) then return jsonb_build_object('ok', false, 'reason', case when payout_nf_missing(p_payout) > 0 then 'nf' else 'other' end); end if;
  perform log_event('admin', 'payout_bank_check', null, null, p_payout, b || jsonb_build_object('forced', b->>'state' not in ('found', 'likely'), 'why', nullif(why, ''), 'reference', trim(p_reference)));
  return jsonb_build_object('ok', true, 'bank', b);
end $$;

-- 2. Conseil fiscal du mois --------------------------------------------------------------------------------------------------
-- Le comparateur du Simples devient appelable par la base (tâche du 1er du mois) ; l'écran garde le contrôle administrateur.
do $$
declare src text := pg_get_functiondef('public.simples_compare(bigint[],bigint,numeric)'::regprocedure);
        chk text := '  if not is_admin() then raise exception ''réservé à l''''administrateur''; end if;';
begin
  if to_regprocedure('public.simples_compare_(bigint[],bigint,numeric)') is null then
    if position(chk in src) = 0 then raise exception 'simples_compare : texte attendu introuvable, script arrêté'; end if;
    execute replace(replace(src, 'FUNCTION public.simples_compare(', 'FUNCTION public.simples_compare_('), chk, '');
  end if;
end $$;
create or replace function public.simples_compare(p_rev bigint[], p_min bigint, p_target numeric default 0.30) returns jsonb
language plpgsql security definer set search_path = public as $$
begin
  if not is_admin() then raise exception 'réservé à l''administrateur'; end if;
  return simples_compare_(p_rev, p_min, p_target);
end $$;

create table if not exists optim_advices (
  id           bigserial primary key,
  month        date not null,
  status       text not null default 'proposed' check (status in ('proposed', 'validated', 'dismissed', 'replaced')),
  kind         text not null,                -- none · start · keep · dividends
  sentence_fr  text not null,
  sentence_pt  text not null,
  gain_cents   bigint not null default 0,
  prolabore_cents bigint not null default 0,
  dividends_cents bigint not null default 0,
  basis        jsonb not null,               -- tout ce qui a servi au calcul (recettes prévues, scénarios, bénéfice, tables)
  created_at   timestamptz not null default now(),
  decided_at   timestamptz,
  note         text
);
create unique index if not exists optim_advices_live on optim_advices (month) where status in ('proposed', 'validated');
alter table optim_advices enable row level security;
revoke all on optim_advices from anon, authenticated;
revoke all on sequence optim_advices_id_seq from anon, authenticated;

create or replace function public.optim_advice_run(p_force boolean default false) returns jsonb
language plpgsql security definer set search_path = public as $$
declare td date := ct_day(now()); m date := date_trunc('month', ct_day(now()))::date; o date; h int; i int; mm date; past bigint[] := '{}'; avg3 bigint;
        revs bigint[] := '{}'; smin bigint; cmp jsonb; best jsonb; zero jsonb; startnow jsonb; cur jsonb; pb jsonb; kind text; pl bigint := 0; gain bigint := 0;
        divs bigint; sfr text; spt text; a optim_advices; brl text;
begin
  select * into a from optim_advices where month = m and status in ('proposed', 'validated');
  if found and (a.status = 'validated' or not coalesce(p_force, false)) and a.created_at > now() - interval '20 days' then return to_jsonb(a); end if;
  o := date_trunc('month', coalesce((select cnpj_opened_on from admin_settings where id = 1), td))::date;
  smin := coalesce((select salario_minimo_cents from acc_settings where id = 1), 162100);
  -- Recettes : réelles jusqu'au mois dernier, puis la moyenne des 3 derniers mois complets (jamais une hypothèse optimiste).
  h := (extract(year from age(m, o)) * 12 + extract(month from age(m, o)))::int + 12;   -- de l'ouverture à m + 11
  h := least(greatest(h, 1), 36);
  for i in 1 .. h loop
    mm := (o + make_interval(months => i - 1))::date;
    if mm < m then past := past || greatest(0, -acc_sum('3.1', mm, (mm + interval '1 month - 1 day')::date)); end if;
  end loop;
  avg3 := coalesce((select round(avg(x))::bigint from (select unnest(past[greatest(1, array_length(past, 1) - 2):]) x) z), 0);
  for i in 1 .. h loop revs := revs || case when i <= coalesce(array_length(past, 1), 0) then past[i] else avg3 end; end loop;
  cmp := simples_compare_(revs, smin, 0.30);
  select x into best from jsonb_array_elements(cmp->'scenarios') x order by (x->>'cost')::bigint, (x->>'prolabore')::bigint limit 1;
  select x into zero from jsonb_array_elements(cmp->'scenarios') x where x->>'level' = 'zero' limit 1;
  select x into startnow from jsonb_array_elements(cmp->'scenarios') x where x->>'start' = to_char(m, 'YYYY-MM') and x->>'level' = 'min' limit 1;
  select r into cur from jsonb_array_elements(best->'rows') r where r->>'m' = to_char(m, 'YYYY-MM');
  pl := coalesce((cur->>'pl')::bigint, 0);
  if best->>'level' = 'zero' or pl = 0 then
    kind := 'none'; gain := greatest(0, coalesce((startnow->>'cost')::bigint, 0) - (zero->>'cost')::bigint);
  else
    kind := case when exists (select 1 from prolabore_payments where cancelled_at is null and competence >= m - interval '1 month') then 'keep' else 'start' end;
    gain := greatest(0, (zero->>'cost')::bigint - (best->>'cost')::bigint);
  end if;
  pb := profit_basis(); divs := least(greatest(0, (pb->>'disponivel')::bigint), 5000000 - least(5000000, coalesce((pb->>'mes_pago')::bigint, 0)));
  brl := 'FM999G999G990D00';
  sfr := case kind
    when 'none' then 'Ce mois-ci, pas de pró-labore : avec les recettes prévues, en commencer un coûterait ' || replace(replace(to_char(gain / 100.0, brl), ',', chr(160)), '.', ',') || ' R$ d''impôts et cotisations sur 12 mois, sans rien faire gagner.'
    else 'Ce mois-ci, verse ' || replace(replace(to_char(pl / 100.0, brl), ',', chr(160)), '.', ',') || ' R$ de pró-labore : sur 12 mois, le coût total (DAS + INSS + IRRF) baisse d''environ ' || replace(replace(to_char(gain / 100.0, brl), ',', chr(160)), '.', ',') || ' R$.' end
    || case when divs > 0 then ' Tu peux aussi te verser jusqu''à ' || replace(replace(to_char(divs / 100.0, brl), ',', chr(160)), '.', ',') || ' R$ de dividendes, sans impôt.' else '' end;
  spt := case kind
    when 'none' then 'Neste mês, sem pró-labore: com as receitas previstas, começar agora custaria R$ ' || replace(replace(replace(to_char(gain / 100.0, brl), ',', '#'), '.', ','), '#', '.') || ' em tributos em 12 meses, sem ganho.'
    else 'Neste mês, pague R$ ' || replace(replace(replace(to_char(pl / 100.0, brl), ',', '#'), '.', ','), '#', '.') || ' de pró-labore: em 12 meses, o custo total (DAS + INSS + IRRF) cai cerca de R$ ' || replace(replace(replace(to_char(gain / 100.0, brl), ',', '#'), '.', ','), '#', '.') || '.' end
    || case when divs > 0 then ' Você também pode receber até R$ ' || replace(replace(replace(to_char(divs / 100.0, brl), ',', '#'), '.', ','), '#', '.') || ' de dividendos, sem imposto.' else '' end;
  if a.id is not null then update optim_advices set status = 'replaced' where id = a.id; end if;
  insert into optim_advices (month, kind, sentence_fr, sentence_pt, gain_cents, prolabore_cents, dividends_cents, basis)
  values (m, kind, sfr, spt, gain, pl, divs, jsonb_build_object('revenues', to_jsonb(revs), 'months_known', coalesce(array_length(past, 1), 0), 'avg3', avg3,
          'salario_minimo', smin, 'best', best - 'rows', 'zero', zero - 'rows', 'start_now', startnow - 'rows', 'month_row', cur, 'profit', pb,
          'ceiling', cmp->'ceiling', 'irrf_from', cmp->'irrf_from', 'tables', tax_refs_year(extract(year from td)::int)))
  returning * into a;
  perform log_event('system', 'optim_advice', null, null, null, jsonb_build_object('month', m, 'kind', kind, 'gain', gain, 'prolabore', pl, 'dividends', divs));
  return to_jsonb(a);
end $$;

create or replace function public.admin_optim_advice(p_action text, p_note text default null) returns jsonb
language plpgsql security definer set search_path = public as $$
declare a optim_advices; m date := date_trunc('month', ct_day(now()))::date; nt text := nullif(left(trim(coalesce(p_note, '')), 300), '');
begin
  if not is_admin() then raise exception 'réservé à l''administrateur'; end if;
  if p_action = 'run' then return jsonb_build_object('ok', true, 'advice', optim_advice_run(true)); end if;
  select * into a from optim_advices where month = m and status = 'proposed' for update;
  if not found then return jsonb_build_object('ok', false, 'reason', 'status'); end if;
  if p_action = 'validate' then update optim_advices set status = 'validated', decided_at = now(), note = nt where id = a.id;
  elsif p_action = 'dismiss' then
    if length(coalesce(nt, '')) < 5 then return jsonb_build_object('ok', false, 'reason', 'note'); end if;
    update optim_advices set status = 'dismissed', decided_at = now(), note = nt where id = a.id;
  else return jsonb_build_object('ok', false, 'reason', 'values'); end if;
  perform log_event('admin', 'optim_advice_' || p_action, null, null, null, jsonb_build_object('id', a.id, 'month', m, 'note', nt));
  return jsonb_build_object('ok', true);
end $$;

-- L'écran Optimisation reçoit le conseil du mois et l'historique.
create or replace function public.admin_optim() returns jsonb
language plpgsql security definer set search_path = public as $$
declare adv jsonb;
begin
  if not is_admin() then raise exception 'réservé à l''administrateur'; end if;
  begin adv := optim_advice_run(false); exception when others then adv := jsonb_build_object('error', left(sqlerrm, 200)); end;
  return jsonb_build_object('alerts', fiscal_alerts(), 'basis', profit_basis(), 'today', ct_day(now()),
    'list', (select coalesce(jsonb_agg(to_jsonb(d) order by d.id desc), '[]'::jsonb) from profit_distributions d),
    'advice', adv,
    'advices', (select coalesce(jsonb_agg(jsonb_build_object('month', x.month, 'status', x.status, 'kind', x.kind, 'fr', x.sentence_fr, 'pt', x.sentence_pt,
                 'gain', x.gain_cents, 'decided_at', x.decided_at, 'note', x.note) order by x.month desc, x.id desc), '[]'::jsonb)
                from optim_advices x where x.status <> 'replaced'));
end $$;

do $$ begin
  perform cron.unschedule(jobid) from cron.job where jobname = 'kombrio_conseil_mois';
  perform cron.schedule('kombrio_conseil_mois', '0 11 1 * *', 'select public.optim_advice_run(true)');   -- le 1er, 8 h à Rio
exception when others then raise notice 'cron : %', sqlerrm; end $$;

-- 3. Petits points de l'audit v194 ---------------------------------------------------------------------------------------------
revoke execute on function public.verify_payment(uuid, bigint, text) from public, anon, authenticated;   -- seulement via verify_payment_checked
create or replace function public.count_faq_solved(p_kind text, p_topic text) returns void
language sql security definer set search_path = public as $$
  insert into faq_solved (author_kind, topic)
  select p_kind, left(coalesce(p_topic, 'other'), 20)
  where (select count(*) from faq_solved where at > now() - interval '1 day') < 500
$$;
do $$ begin
  alter table stays add constraint stays_people_max check (people <= 99) not valid;
exception when duplicate_object then null; end $$;

do $$
declare src text := pg_get_functiondef('public.health_report()'::regprocedure); s2 text;
begin
  if position('formule Pro' in src) > 0 then return; end if;
  s2 := replace(src, $a$where jobname in ('kombrio_rappel_passages', 'kombrio_relance_emails')$a$, $a$where jobname like 'kombrio%' and active$a$);
  s2 := replace(s2, $a$case when n = 2 and n2 = 0 then 'ok' else 'attention' end$a$, $a$case when n >= 2 and n2 = 0 then 'ok' else 'attention' end$a$);
  s2 := replace(s2, $a$n || '/2 tâche(s) programmée(s) en place, '$a$, $a$n || ' tâche(s) programmée(s) en place, '$a$);
  s2 := replace(s2, $a$case when sz > 450e6 then 'grave' when sz > 300e6 then 'attention' else 'ok' end$a$, $a$case when sz > 7e9 then 'grave' when sz > 5e9 then 'attention' else 'ok' end$a$);
  s2 := replace(s2, $a$' Mo sur 500 Mo (formule gratuite).'$a$, $a$' Mo sur 8 000 Mo (formule Pro).'$a$);
  if position('formule Pro' in s2) = 0 or position($a$like 'kombrio%'$a$ in s2) = 0 then raise exception 'health_report : texte attendu introuvable, script arrêté'; end if;
  execute s2;
end $$;

-- 4. ISS à Rio : règle rangée dans le registre ----------------------------------------------------------------------------------
insert into fiscal_rules (code, title_fr, title_pt, body_fr, body_pt, source, url, valid_from, state, checked_on, note)
select 'iss_retencao_rio', 'ISS : pas de retenue par le client à Rio', 'ISS: sem retenção pelo tomador no Rio',
  'Code 10.02 : aucun cas de retenue par l''établissement quand Kombrio et lui sont à Rio (l''art. 14 ne vise le 10.02 dans aucun inciso). Condition : toujours émettre la NFS-e, sinon le client devient responsable (inciso IX). Sur la NFS-e : « retenção do ISSQN » = Não.',
  'Item 10.02: nenhuma hipótese de retenção pelo tomador quando a Kombrio e ele estão no Rio (o art. 14 não inclui o 10.02). Condição: sempre emitir a NFS-e, senão o tomador passa a responder (inciso IX). Na NFS-e: « retenção do ISSQN » = Não.',
  'Lei 691/1984 (CTM Rio), art. 14, incisos IX e XX, texto consolidado da Câmara', 'https://e.camara.rj.gov.br/Arquivo/Documents/legislacao/html/l6911984.html',
  '2026-12-04', 'read', '2026-12-04', 'L''Emissor affiche un « indicativo de retenção » générique pour ce code : répondre « Não ». À relire si Kombrio sert un organe public (inciso XXV).'
where not exists (select 1 from fiscal_rules where code = 'iss_retencao_rio');

-- 5. Droits ---------------------------------------------------------------------------------------------------------------------
do $$ declare x text; begin
  foreach x in array array['payout_bank_state(bigint, text, timestamptz, uuid)', 'optim_advice_run(boolean)', 'simples_compare_(bigint[], bigint, numeric)'] loop
    execute 'revoke execute on function public.' || x || ' from public, anon, authenticated';
  end loop;
  foreach x in array array['confirm_payout_checked(uuid, text, boolean, text)', 'admin_optim_advice(text, text)', 'admin_optim()', 'simples_compare(bigint[], bigint, numeric)', 'count_faq_solved(text, text)'] loop
    execute 'revoke execute on function public.' || x || ' from public'; execute 'grant execute on function public.' || x || ' to authenticated';
  end loop;
  execute 'revoke execute on function public.admin_optim() from anon'; execute 'revoke execute on function public.admin_optim_advice(text, text) from anon';
  execute 'revoke execute on function public.confirm_payout_checked(uuid, text, boolean, text) from anon'; execute 'revoke execute on function public.simples_compare(bigint[], bigint, numeric) from anon';
  execute 'grant execute on function public.count_faq_solved(text, text) to anon';
end $$;

insert into ledger (actor_kind, event, data) select 'system', 'v196_installed', jsonb_build_object('script', '122')
where not exists (select 1 from ledger where event = 'v196_installed');

-- Premier conseil du mois, tout de suite.
select optim_advice_run(true) is not null as premier_conseil;

-- Résultat : quatre « oui ».
select 'Virements contrôlés avec le relevé' as controle, case when to_regprocedure('public.confirm_payout_checked(uuid,text,boolean,text)') is not null then 'oui' else 'NON' end as resultat
union all select 'Conseil fiscal du mois', case when exists (select 1 from optim_advices where status = 'proposed' and month = date_trunc('month', ct_day(now()))) then 'oui' else 'NON' end
union all select 'Bilan de santé à jour', case when pg_get_functiondef('public.health_report()'::regprocedure) like '%formule Pro%' then 'oui' else 'NON' end
union all select 'Règle ISS de Rio rangée', case when exists (select 1 from fiscal_rules where code = 'iss_retencao_rio') then 'oui' else 'NON' end;
