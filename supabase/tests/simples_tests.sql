-- Essais du script 111 (copie jetable seulement).
drop table if exists pg_temp.res; create temp table res(n int, c text, ok boolean);
do $$
declare o date := '2026-12-03'; j jsonb; adm uuid; r jsonb; best jsonb; ok boolean;
begin
  -- Test écrit avant le lancement du 11/12 : interrupteurs remis comme avant (scripts 147 et 149), le temps du test.
  update admin_settings set plans_open = false, trial_open = false, late_open = false, asaas_charges = false, nudges_on = false, mode2_fee_rate = 0.05 where id = 1;   -- frais de 5 % avant 146
  j := simples_core('2026-12-01',o,'{"2026-12":100000}','{}'); insert into res values (1,'déc. 2026 sans salaire : V',j->>'anexo'='V' and j->>'motivo'='rev_only' and (j->>'das_cents')::int=15500);
  j := simples_core('2026-12-01',o,'{"2026-12":100000}','{"2026-12":30000}'); insert into res values (2,'déc. 2026 30 % : III',j->>'anexo'='III' and (j->>'das_cents')::int=6000);
  j := simples_core('2026-12-01',o,'{}','{}'); insert into res values (3,'déc. 2026 sans recette : DAS 0, échéance 19/01 (20/01 férié à Rio depuis 115)',(j->>'das_cents')::int=0 and j->>'vencimento'='2027-01-19');
  j := simples_core('2027-01-01',o,'{"2027-01":100000}','{}'); insert into res values (4,'mois 2 : 0,28 → III',j->>'anexo'='III' and (j->>'fator_r')::numeric=0.28 and (j->>'meses_atividade')::int=2);
  j := simples_core('2027-02-01',o,'{"2027-02":100000}','{"2027-01":162100}'); insert into res values (5,'février : seul décembre compte',j->>'janela_ate'='2026-12' and j->>'anexo'='V');
  j := simples_core('2027-02-01',o,'{"2027-02":100000}','{"2026-12":162100}'); insert into res values (6,'février : salaire payé en décembre',j->>'anexo'='III' and j->>'motivo'='fs_only');
  j := simples_core('2027-03-01',o,'{"2027-03":100000}','{"2027-01":162100}'); insert into res values (7,'mars : salaire payé en janvier',j->>'anexo'='III' and (j->>'janela_meses')::int=2);
  j := simples_core('2027-04-01',o,'{"2027-02":100000,"2027-04":100000}','{"2027-01":27999}'); insert into res values (8,'27,999 % : V',j->>'anexo'='V');
  j := simples_core('2027-04-01',o,'{"2027-02":100000,"2027-04":100000}','{"2027-01":28000}'); insert into res values (9,'28 % : III',j->>'anexo'='III');
  j := simples_core('2027-04-01',o,'{"2027-02":100000,"2027-03":900000,"2027-04":100000}','{"2027-01":30000}'); insert into res values (10,'mars hors fenêtre en avril',(j->>'janela_receita_cents')::int=100000 and (j->>'rbt12_cents')::int=400000);
  j := simples_core('2027-12-01',o,'{"2026-12":500000,"2027-10":100000,"2027-12":1}','{}'); insert into res values (11,'mois 13 : proportionnel',(j->>'meses_atividade')::int=13 and (j->>'janela_meses')::int=11 and j->>'janela_de'='2026-12');
  j := simples_core('2028-01-01',o,'{"2026-12":500000,"2027-11":100000,"2028-01":1}','{}'); insert into res values (12,'mois 14 : 12 mois pleins',(j->>'meses_atividade')::int=14 and (j->>'janela_meses')::int=12 and (j->>'rbt12_cents')::int=600000 and j->>'janela_ate'='2027-11');
  j := simples_core('2028-03-01',o,'{"2027-02":20000000,"2028-03":1000000}','{"2027-02":6000000}'); insert into res values (13,'2e tranche : taux effectif',(j->>'faixa')::int=2 and round((j->>'aliquota_efetiva')::numeric,4)=0.0652 and (j->>'das_cents')::int=65200);
  insert into res values (14,'avant l''ouverture : rien',simples_core('2026-11-01',o,'{}','{}') is null);
  j := simples_core('2027-06-01',o,'{"2027-03":100000,"2027-06":100000}','{}','III'); insert into res values (15,'annexe forcée',j->>'anexo'='III');
  begin perform admin_simples(); ok:=false; exception when others then ok:=true; end; insert into res values (16,'non admin refusé',ok);
  select id into adm from profiles where role='admin' limit 1;
  perform set_config('request.jwt.claims', json_build_object('sub',adm,'role','authenticated')::text, true); perform set_config('request.jwt.claim.sub', adm::text, true);
  r := admin_prolabore_paid(null,'2026-12-01',current_date+400,162100,null,null,null); insert into res values (17,'date future refusée',r->>'reason'='values');
  r := admin_prolabore_paid(null,'2026-11-01',current_date,162100,null,null,null); insert into res values (18,'avant le CNPJ refusé',r->>'reason'='values');
  if current_date >= '2026-12-01' then
    r := admin_prolabore_paid(null,'2026-12-01',current_date,162100,'S-1200',null,null);
    insert into res values (19,'paiement noté',(r->>'ok')::boolean);
    insert into res values (20,'doublon refusé',admin_prolabore_paid(null,'2026-12-01',current_date,162100,null,null,null)->>'reason'='duplicate');
    insert into res values (21,'compte dans la masse payée',(simples_real()->'fs'->>to_char(current_date,'YYYY-MM'))::int=162100);
    perform admin_prolabore_paid((select max(id) from prolabore_payments),null,null,null,null,null,'erreur');
    insert into res values (22,'annulé : ne compte plus',simples_real()->'fs'='{}'::jsonb);
  else insert into res values (19,'x',true),(20,'x',true),(21,'x',true),(22,'x',true); end if;
  r := admin_simples_filing('2026-12-01',0,0,null,'2026-01-01','REC',null,null); insert into res values (23,'déclaration avant le mois refusée',r->>'reason'='values');
  r := simples_compare(array[0,0,50000,100000,200000,300000,400000,500000,600000,700000,800000,900000]::bigint[],162100);
  insert into res values (24,'comparateur : 37 scénarios',(r->>'ok')::boolean and jsonb_array_length(r->'scenarios')=37);
  best := r->'scenarios'->0; insert into res values (25,'trié par coût',(best->>'cost')::int <= (r->'scenarios'->5->>'cost')::int and jsonb_array_length(best->'rows')=12);
  insert into res values (26,'sans salaire : janvier III, ensuite V',(select (x->>'anexo3')::int=0 from jsonb_array_elements(r->'scenarios') x where x->>'level'='zero'));
  insert into res values (27,'DAS de la comptabilité', acc_das('2026-12-01')->>'regra'='2026' and acc_das('2027-01-01')->>'regra'='2027');
  insert into res values (28,'comparateur : valeurs refusées',simples_compare(array[]::bigint[],162100)->>'reason'='values' and simples_compare(array[1]::bigint[],0)->>'reason'='values');
end $$;
select count(*) as total, count(*) filter (where ok) as verts, string_agg(n||' '||c, ', ') filter (where ok is not true) as rouges from res;
