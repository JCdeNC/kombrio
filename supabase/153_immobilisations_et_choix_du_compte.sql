-- Kombrio v243 (15/12/2026, demande de JC) : IMMOBILISATIONS ET CHOIX DU COMPTE À CHAQUE PAIEMENT.
-- 1. Plan de comptes : immobilisations (travaux dans le local d'un tiers, mobilier, informatique), leurs amortissements
--    cumulés et la charge « Depreciação e amortização ». JC a payé plus de R$ 2 800 de travaux d'aménagement du bureau
--    du siège (local qui n'appartient pas à Kombrio) : compte 1.2.3.01, étalé sur 10 ans (120 mois).
-- 2. Amortissement automatique : tout achat passé au débit d'un compte d'immobilisation (paiement classé depuis la banque
--    ou frais saisi) est étalé mois par mois, une écriture datée du dernier jour de chaque mois écoulé
--    (D 4.1.1.11 / C amortissement cumulé). Durées : travaux et mobilier 120 mois (10 % par an), informatique 60 mois.
--    L'achat annulé ou reclassé → ses amortissements sont annulés tout seuls (contre-écriture), comme le reste.
-- 3. « Toujours me demander » (choix de JC) : une règle mémorisée ne classe plus un paiement toute seule ; elle PROPOSE
--    le compte habituel (colonne bank_lines.suggest) et le paiement attend la confirmation de l'admin (un clic).
--    Les rapprochements avec les événements de l'app (Pix, virements, INSS, frais déjà saisis…) restent automatiques.
-- 4. L'écran Frais accepte aussi les comptes d'immobilisation.
-- Aucune donnée existante n'est modifiée. À lancer une fois dans Supabase › SQL Editor. Peut être relancé sans danger.

-- 1. Comptes ----------------------------------------------------------------------------------------------------------
insert into acc_accounts (code, name_pt, name_fr, kind, nature, analytic, sort, system) values
  ('1.2',      'Ativo não circulante', 'Actif non circulant', 'ativo', 'D', false, 18, true),
  ('1.2.3',    'Imobilizado', 'Immobilisations', 'ativo', 'D', false, 19, true),
  ('1.2.3.01', 'Benfeitorias em imóveis de terceiros (10 anos)', 'Travaux dans un local de tiers (10 ans)', 'ativo', 'D', true, 20, true),
  ('1.2.3.02', 'Móveis e utensílios (10 anos)', 'Mobilier (10 ans)', 'ativo', 'D', true, 20, true),
  ('1.2.3.03', 'Equipamentos de informática (5 anos)', 'Matériel informatique (5 ans)', 'ativo', 'D', true, 20, true),
  ('1.2.3.91', '(−) Amortização acumulada', '(−) Amortissements cumulés', 'ativo', 'C', true, 20, true),
  ('1.2.3.92', '(−) Depreciação acumulada', '(−) Dépréciations cumulées', 'ativo', 'C', true, 20, true),
  ('4.1.1.11', 'Depreciação e amortização', 'Dotations aux amortissements', 'despesa', 'D', true, 83, true)
on conflict (code) do nothing;

alter table acc_entries drop constraint if exists acc_entries_source_check;
alter table acc_entries add constraint acc_entries_source_check check (source in ('payment', 'visit', 'visit_rev', 'expense_simple', 'payout', 'adj', 'adj_settle', 'expense', 'reward', 'reward_paid',
  'inss_paid', 'das', 'prolabore', 'bank', 'manual', 'capital', 'year_close', 'plan_rev', 'plan_pay', 'amort'));

alter table bank_lines add column if not exists suggest text references acc_accounts;

create or replace function public.patch_once(p_fn regprocedure, p_mark text, p_from text, p_to text) returns void
language plpgsql as $$
declare src text := pg_get_functiondef(p_fn);
begin
  if position(p_mark in src) > 0 then return; end if;
  if position(p_from in src) = 0 then raise exception '% : texte attendu introuvable, script arrêté', p_fn; end if;
  execute replace(src, p_from, p_to);
end $$;

-- 2. Amortissements, dans la synchronisation (chaque nuit, au bouton « Mettre à jour », après chaque frais saisi) -----
select patch_once('public.acc_sync_run()', 'amort', '  -- 8. Mois terminés et encore ouverts', '  -- 7 ter. Immobilisations (v243) : chaque achat au débit d''un compte 1.2.3.0x est amorti mois par mois.
  for r in select e.id eid, e.day d0, e.memo, l.account acc, sum(l.amount_cents) c from acc_lines l join acc_entries e on e.id = l.entry_id
           where l.account in (''1.2.3.01'', ''1.2.3.02'', ''1.2.3.03'') and e.reverses is null and e.reversed_by is null and e.source <> ''amort''
           group by e.id, e.day, e.memo, l.account having sum(l.amount_cents) > 0 loop
    declare nm int := case r.acc when ''1.2.3.03'' then 60 else 120 end; per bigint := round(r.c::numeric / nm); md date; amt bigint;
    begin
      for i in 0 .. nm - 1 loop
        md := (date_trunc(''month'', r.d0) + make_interval(months => i + 1) - interval ''1 day'')::date;
        exit when md > today;
        amt := case when i = nm - 1 then r.c - per * (nm - 1) else per end;
        if amt > 0 then
          k := acc_post(''amort'', r.eid || ''-'' || r.acc || ''-'' || i, md, left(''Amortização '' || (i + 1) || ''/'' || nm || '' · '' || r.memo, 300), ''AMO-'' || r.eid,
            jsonb_build_array(acc_l(''4.1.1.11'', amt), acc_l(case r.acc when ''1.2.3.01'' then ''1.2.3.91'' else ''1.2.3.92'' end, -amt)));
          seen := seen || (''amort|'' || r.eid || ''-'' || r.acc || ''-'' || i); cnt[greatest(k, 1)] := cnt[greatest(k, 1)] + (k > 0)::int;
        end if;
      end loop;
    end;
  end loop;

  -- 8. Mois terminés et encore ouverts');
select patch_once('public.acc_sync_run()', '''plan_pay'', ''amort'')', '''plan_rev'', ''plan_pay'')', '''plan_rev'', ''plan_pay'', ''amort'')');

-- 3. Une règle propose le compte, l'admin confirme ------------------------------------------------------------------------
select patch_once('public.bank_auto()', 'suggest = ru.account', '      update bank_lines set status = ''classified'', account = ru.account, rule_id = ru.id, done_at = now() where id = l.id;
      update bank_rules set uses = uses + 1 where id = ru.id;
      perform bank_post(l.id);
      n := n + 1;', '      update bank_lines set suggest = ru.account, rule_id = ru.id where id = l.id;   -- v243 : proposé, pas classé');
select patch_once('public.bank_classify(uuid,text,text,text,jsonb)', 'v243', '  update bank_lines set status = ''classified'', account = p_account,',
  '  if l.rule_id is not null and l.suggest = p_account then update bank_rules set uses = uses + 1 where id = l.rule_id; end if;   -- v243 : proposition confirmée
  update bank_lines set status = ''classified'', account = p_account,');

-- 4. Frais : immobilisations acceptées --------------------------------------------------------------------------------
select patch_once('public.acc_expense_add(date,text,bigint,text,text,text,jsonb)', '1.2.3.0', 'and analytic and active and kind = ''despesa'')',
  'and analytic and active and (kind = ''despesa'' or code in (''1.2.3.01'', ''1.2.3.02'', ''1.2.3.03'')))');

-- La liste « À classer » renvoie aussi le compte proposé.
select patch_once('public.bank_lines_list(text,date,date)', 'suggest', '''account'', l.account,', '''account'', l.account, ''suggest'', l.suggest,');

drop function public.patch_once(regprocedure, text, text, text);

-- Les paiements déjà en attente reçoivent tout de suite leur proposition.
select public.bank_auto();

insert into ledger (actor_kind, event, data) select 'system', 'v243_installed', jsonb_build_object('script', '153')
where not exists (select 1 from ledger where event = 'v243_installed');

-- Résultat : cinq « oui ».
select 'Comptes d''immobilisation' as controle, case when (select count(*) from acc_accounts where code in ('1.2.3.01', '1.2.3.02', '1.2.3.03', '1.2.3.91', '1.2.3.92', '4.1.1.11')) = 6 then 'oui' else 'NON' end as resultat
union all select 'Amortissement automatique', case when pg_get_functiondef('public.acc_sync_run()'::regprocedure) like '%7 ter. Immobilisations%' and pg_get_functiondef('public.acc_sync_run()'::regprocedure) like '%''plan_pay'', ''amort'')%' then 'oui' else 'NON' end
union all select 'Toujours demander le compte', case when pg_get_functiondef('public.bank_auto()'::regprocedure) like '%suggest = ru.account%' and pg_get_functiondef('public.bank_auto()'::regprocedure) not like '%status = ''classified'', account = ru.account%' then 'oui' else 'NON' end
union all select 'Compte proposé à l''écran', case when pg_get_functiondef('public.bank_lines_list(text,date,date)'::regprocedure) like '%suggest%' then 'oui' else 'NON' end
union all select 'Frais : immobilisations', case when pg_get_functiondef('public.acc_expense_add(date,text,bigint,text,text,text,jsonb)'::regprocedure) like '%1.2.3.01%' then 'oui' else 'NON' end;
