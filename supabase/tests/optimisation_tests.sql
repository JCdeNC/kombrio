-- Essais du script 114 (copie jetable seulement).
drop table if exists pg_temp.res; create temp table res(n int, c text, ok boolean);
do $$
declare adm uuid; r jsonb; ok boolean; e bigint; b jsonb; i bigint; ct uuid := gen_random_uuid(); td date := current_date; m date := date_trunc('month', current_date)::date;
begin
  -- Test écrit avant le lancement du 11/12 : interrupteurs remis comme avant (scripts 147 et 149), le temps du test.
  update admin_settings set plans_open = false, trial_open = false, late_open = false, asaas_charges = false, nudges_on = false, mode2_fee_rate = 0.05 where id = 1;   -- frais de 5 % avant 146
  begin perform admin_optim(); ok:=false; exception when others then ok:=true; end; insert into res values (1,'non admin refusé',ok);
  begin perform contador_pendencias(); ok:=false; exception when others then ok:=true; end; insert into res values (2,'comptable : autre refusé',ok);
  select id into adm from profiles where role='admin' limit 1;
  perform set_config('request.jwt.claims', json_build_object('sub',adm,'role','authenticated')::text, true); perform set_config('request.jwt.claim.sub', adm::text, true);
  update admin_settings set cnpj_opened_on = m - interval '14 months'; perform set_config('session_replication_role','replica',true); delete from acc_lines; delete from acc_entries; delete from acc_periods; perform set_config('session_replication_role','origin',true); update acc_settings set start_date = m, reserve_cents = 10000;
  r := admin_optim(); insert into res values (3,'sans argent : 0 disponible',(r->'basis'->>'disponivel')::int=0);
  insert into res values (4,'proposer trop',admin_profit(null,'propose','{"cents":"1"}')->>'reason'='too_much');
  -- banque 1 000 R$ dont 600 aux guides ; recette 300 R$
  perform acc_manual(td,'essai banque',null,jsonb_build_array(jsonb_build_object('a','1.1.1.01','c',100000),jsonb_build_object('a','2.1.1.01','c',-60000),jsonb_build_object('a','3.1.1.01','c',-40000)));
  b := profit_basis(); insert into res values (5,'argent des guides exclu',(b->>'terceiros')::int=60000 and (b->>'lucro')::int=40000 and (b->>'disponivel')::int=30000);
  insert into res values (6,'au-delà : refusé',admin_profit(null,'propose','{"cents":"30001"}')->>'reason'='too_much');
  r := admin_profit(null,'propose','{"cents":"20000"}'); select max(id) into i from profit_distributions; insert into res values (7,'proposé',(r->>'ok')::boolean);
  insert into res values (8,'réservé dans le disponible',(profit_basis()->>'disponivel')::int=10000);
  insert into res values (9,'payer sans valider',admin_profit(i,'pay',jsonb_build_object('date',td,'ref','P12'))->>'reason'='status');
  insert into res values (10,'valider exige une décision',admin_profit(i,'validate','{}')->>'reason'='note');
  r := admin_profit(i,'validate','{"note":"décision de l associé"}'); insert into res values (11,'validé',(r->>'ok')::boolean);
  insert into res values (12,'retenue supérieure refusée',admin_profit(i,'pay',jsonb_build_object('date',td,'ref','P12','withheld','30000'))->>'reason'='values');
  r := admin_profit(i,'pay',jsonb_build_object('date',td,'ref','P12','withheld','0')); insert into res values (13,'payé noté',(r->>'ok')::boolean);
  insert into res values (14,'annuler un payé refusé',admin_profit(i,'cancel','{"note":"erreur ici"}')->>'reason'='status');
  -- alertes
  insert into res values (15,'PGDAS manquants signalés',exists (select 1 from jsonb_array_elements(fiscal_alerts()) x where x->>'k'='pgdas'));
  perform acc_manual(td,'banque en moins',null,jsonb_build_array(jsonb_build_object('a','1.1.1.01','c',-90000),jsonb_build_object('a','4.1.1.01','c',90000)));
  insert into res values (16,'fonds des guides entamés',exists (select 1 from jsonb_array_elements(fiscal_alerts()) x where x->>'k'='fundos' and x->>'l'='grave'));
  insert into res values (17,'le plus grave d''abord',fiscal_alerts()->0->>'l'='grave');
  insert into res values (18,'bénéfice retombe à 0',(profit_basis()->>'disponivel')::int=0);
  -- comptable
  insert into auth.users(id,email,raw_user_meta_data) values (ct,'ct@test.invalid','{"role":"guide","name":"CT"}'); update profiles set role='contador' where id=ct;
  insert into ltda_contadores(name,email,user_id,status) values ('CT','ct@test.invalid',ct,'active');
  perform set_config('request.jwt.claims', json_build_object('sub',ct,'role','authenticated')::text, true); perform set_config('request.jwt.claim.sub', ct::text, true);
  r := contador_pendencias(); insert into res values (19,'comptable : listes',jsonb_array_length(r->'rules')>=14 and r ? 'services' and not (r ? 'payouts'));
  r := contador_revisar('rule','cod_servico','correction','Usar 17.12'); insert into res values (20,'correction demandée',(r->>'ok')::boolean and exists (select 1 from company_points where title like 'Avis du comptable%'));
  insert into res values (21,'rien ne change tout seul',(select state='validated' from fiscal_rules where code='cod_servico'));   -- « validated » depuis 121 (avant : « partial »)
  insert into res values (22,'valeurs refusées',contador_revisar('x','y','ok','abc')->>'reason'='values');
  begin perform admin_profit(null,'propose','{"cents":"1"}'); ok:=false; exception when others then ok:=true; end; insert into res values (23,'comptable : pas de bénéfices',ok);
  begin perform admin_review_answer(1,'ok'); ok:=false; exception when others then ok:=true; end; insert into res values (24,'comptable : ne répond pas à la place',ok);
  perform set_config('request.jwt.claims', json_build_object('sub',adm,'role','authenticated')::text, true); perform set_config('request.jwt.claim.sub', adm::text, true);
  begin perform contador_revisar('rule','x','ok','abc'); ok:=false; exception when others then ok:=true; end; insert into res values (25,'admin n''écrit pas pour le comptable',ok);
  r := admin_review_answer((select max(id) from contador_reviews),'Merci'); insert into res values (26,'réponse',(r->>'ok')::boolean);
end $$;
select count(*) as total, count(*) filter (where ok) as verts, string_agg(n||' '||c, ', ') filter (where ok is not true) as rouges from res;
