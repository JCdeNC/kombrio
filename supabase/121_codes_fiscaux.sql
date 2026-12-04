-- Kombrio · script 121 (04/12/2026) : CODES FISCAUX DES SERVICES VALIDÉS. Rejouable sans danger. Aucun changement dans l'app.
-- Vérifié par le fondateur dans l'Emissor Nacional (Emissão Completa › Serviço, CNPJ 70.426.203/0001-20, Rio de Janeiro), le 04/12/2026 :
--   · Código de Tributação Nacional 10.02.02 « Agenciamento, corretagem ou intermediação de contratos quaisquer » ;
--   · Código Complementar Municipal 10.02.02.001 (même libellé ; le 10.02.02.002 « entre pessoas físicas, exclusivamente pela internet » ne convient pas) ;
--   · ISSQN : ni immunité, ni exportation, ni non-incidence ; incidence à Rio de Janeiro.
-- NBS choisie dans la liste officielle (Anexo B, NBS 2.0, v1.01 du 22/01/2026) : 1.1413.00.00 « Serviços de prospecção de clientes ».
--   Ce que l'établissement paie à Kombrio (5 %, 20 %, abonnement), c'est l'apport de clients par les guides. Les NBS que le tableau provisoire
--   Anexo VIII associe au 10.02 (1.0905.11.00 et 1.0905.12.00) visent le courtage de titres et de dérivés, pas notre activité ; ce tableau est
--   provisoire et ne bloque aucun choix. Repli si un jour refusé : 1.1806.90.00 « Serviços de apoio não classificados ».
-- Les trois recettes gardent leurs noms séparés sur la facture et portent les mêmes codes.

update fiscal_services set ctribnac = '100202', nbs = '1.1413.00.00',
  note = 'Validé le 04/12/2026 dans l''Emissor Nacional : cTribNac 10.02.02, code municipal Rio 10.02.02.001, ISSQN dû à Rio. NBS 1.1413.00.00 (prospecção de clientes), liste officielle Anexo B v1.01 ; repli 1.1806.90.00.',
  validated_at = coalesce(validated_at, now()), valid_from = coalesce(valid_from, ct_day(now()))
where code in ('fee', 'share', 'plan') and (validated_at is null or nbs is distinct from '1.1413.00.00');

update fiscal_rules set state = 'validated', checked_on = ct_day(now()),
  body_fr = 'Un seul code pour les 3 recettes : cTribNac 10.02.02 ; code municipal de Rio 10.02.02.001 ; NBS 1.1413.00.00 (prospection de clients) ; ISSQN dû à Rio. Vérifié dans l''Emissor Nacional le 04/12/2026.',
  body_pt = 'Um só código para as 3 receitas: cTribNac 10.02.02; código municipal do Rio 10.02.02.001; NBS 1.1413.00.00 (prospecção de clientes); ISSQN devido no Rio. Conferido no Emissor Nacional em 04/12/2026.',
  note = 'Capture du fondateur, Emissor Nacional, 04/12/2026.'
where code = 'cod_servico';

insert into ledger (actor_kind, event, data) select 'system', 'fiscal_codes_validated',
  jsonb_build_object('script', '121', 'ctribnac', '100202', 'municipal', '10.02.02.001', 'nbs', '1.1413.00.00', 'checked', '2026-12-04')
where not exists (select 1 from ledger where event = 'fiscal_codes_validated');

-- Résultat : deux « oui ».
select 'Codes des 3 services validés' as controle,
       case when (select count(*) from fiscal_services where ctribnac = '100202' and nbs = '1.1413.00.00' and validated_at is not null) = 3 then 'oui' else 'NON' end as resultat
union all select 'Règle « codes de service » validée',
       case when exists (select 1 from fiscal_rules where code = 'cod_servico' and state = 'validated') then 'oui' else 'NON' end;
