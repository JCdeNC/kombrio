-- Essais du script 110 (copie jetable seulement).
drop table if exists pg_temp.res; create temp table res(n int, c text, ok boolean);
do $$
declare adm uuid; p uuid; g uuid; a uuid := gen_random_uuid(); b uuid := gen_random_uuid(); r jsonb; ok boolean; h text := repeat('a', 64); d date; sr uuid; n0 int;
begin
  -- Test écrit avant le lancement du 11/12 : interrupteurs remis comme avant (scripts 147 et 149), le temps du test.
  update admin_settings set plans_open = false, trial_open = false, late_open = false, funds_ok = false, asaas_charges = false, nudges_on = false, mode2_fee_rate = 0.05 where id = 1;   -- frais de 5 % avant 146
  select id into adm from profiles where role='admin' limit 1; select id into p from partners limit 1; select id into g from guides limit 1;
  begin perform admin_company(); insert into res values (1,'non admin refusé',false); exception when others then insert into res values (1,'non admin refusé',true); end;
  update guides set verified_at = now(), is_test = false where id = g; update partners set is_test = false where id = p;
  begin insert into payments(id,partner_id,amount_cents,method,receipt_hash,status) values (a,p,100,'pix','h110a','submitted'); ok := false; exception when others then ok := sqlerrm = 'funds_locked'; end;
  insert into res values (2,'Pix réel bloqué', ok);
  begin insert into payouts(guide_id,amount_cents,gross_cents,inss_cents,status) values (g,100,100,0,'in_progress'); ok := false; exception when others then ok := sqlerrm = 'funds_locked'; end;
  insert into res values (3,'virement réel bloqué', ok);
  perform set_config('request.jwt.claims', json_build_object('sub',adm,'role','authenticated')::text, true); perform set_config('request.jwt.claim.sub', adm::text, true);
  insert into res values (4,'établissement informé', partner_funds_open((select manager_token from partners where id=p)) = false and partner_funds_open('inconnu'));
  perform admin_set_test('partner', p, true);
  insert into payments(id,partner_id,amount_cents,method,receipt_hash,status) values (b,p,100,'pix','h110b','submitted');
  update payments set status='verified', received_cents=100, verified_at=now() where id=b;
  insert into res values (5,'essai permis', (select status='verified' from payments where id=b));
  insert into payments(id,partner_id,amount_cents,method,receipt_hash,status) values (a,p,100,'pix','h110a','submitted');
  perform admin_set_test('partner', p, false);
  begin update payments set status='verified', received_cents=100, verified_at=now() where id=a; ok := false; exception when others then ok := sqlerrm='funds_locked'; end;
  insert into res values (6,'confirmation réelle bloquée', ok);
  update payments set status='rejected' where id=a; insert into res values (7,'refuser reste possible', (select status='rejected' from payments where id=a));
  insert into res values (8,'ouvrir exige un motif', (admin_set_funds(true,'x')->>'reason')='note' and not funds_open());
  perform admin_set_funds(true,'validé pour essai'); insert into res values (9,'ouvert', funds_open() and exists (select 1 from ledger where event='funds_gate_set'));
  insert into payouts(guide_id,amount_cents,gross_cents,inss_cents,status) values (g,100,100,0,'in_progress'); insert into res values (10,'virement possible une fois ouvert', true);
  perform admin_fact_save('nire','111','2026-12-03','doc'); perform admin_fact_save('nire','222','2026-12-03','doc'); perform admin_fact_save('nire','333','2027-01-01','doc');
  insert into res values (11,'information datée', (select count(*)=2 from company_facts where key='nire') and (select value='222' and valid_to='2026-12-31' from company_facts where key='nire' and valid_to is not null) and (admin_fact_save('nire','0','2026-01-01',null)->>'reason')='date');
  r := admin_vault_add(jsonb_build_object('category','cnpj','title','Cartão CNPJ','path','cnpj/1','file_name','a.pdf','bytes',10,'sha256',h)); select series into sr from vault_documents where id=(r->>'id')::uuid;
  insert into res values (12,'coffre : doublon refusé', (admin_vault_add(jsonb_build_object('category','cnpj','title','X','path','cnpj/2','file_name','a.pdf','bytes',10,'sha256',h))->>'reason')='duplicate');
  r := admin_vault_add(jsonb_build_object('series',sr,'category','cnpj','title','Cartão CNPJ','path','cnpj/3','file_name','b.pdf','bytes',10,'sha256',repeat('b',64)));
  insert into res values (13,'coffre : version 2', (r->>'version')='2');
  begin update vault_documents set title='x' where series=sr; ok := false; exception when others then ok := true; end;
  begin delete from vault_documents where series=sr; ok := false; exception when others then ok := ok; end;
  insert into res values (14,'coffre : ni modifié ni effacé', ok and (select count(*)=2 from vault_documents where series=sr));
  perform admin_vault_archive((r->>'id')::uuid, true); insert into res values (15,'coffre : archiver', (select archived_at is not null from vault_documents where id=(r->>'id')::uuid));
  perform admin_point_save(null,'Alvará','x','attention',null);
  insert into res values (16,'point : clore exige une note', (admin_point_save((select max(id) from company_points),null,null,null,'')->>'reason')='note' and (admin_point_save((select max(id) from company_points),null,null,null,'réponse reçue')->>'ok')::boolean);
  update admin_settings set cnpj_opened_on='2026-12-03'; update admin_obligations set created_at='2026-12-03 10:00';
  -- Depuis 115, le 20/01 (São Sebastião, férié à Rio) avance l'échéance au 19/01.
  insert into res values (17,'DAS : pas en décembre, oui le 19/01', (select bool_and(e->>'status'='planned') from jsonb_array_elements(agenda_items('2026-12-01','2026-12-04')) e where e->>'code'='das')
     and exists (select 1 from jsonb_array_elements(agenda_items('2027-01-01','2027-01-04')) e where e->>'code'='das' and e->>'due'='2027-01-19' and e->>'status'='todo'));
  insert into res values (18,'DEFIS le 31/03/2027', exists (select 1 from jsonb_array_elements(agenda_items('2027-03-01','2027-03-04')) e where e->>'code'='defis' and e->>'due'='2027-03-31'));
  insert into res values (19,'DTE chaque lundi', exists (select 1 from jsonb_array_elements(agenda_items('2026-12-01','2026-12-04')) e where e->>'code'='dte_sn' and e->>'due'='2026-12-07'));
  delete from mail_outbox where payload ? 'fiscal_key';
  n0 := fiscal_reminder('2027-01-05'); insert into res values (20,'rappel J-15 du DAS', n0>=1 and exists (select 1 from mail_outbox where payload->>'fiscal_key'='fiscal|2027-01-05' and payload::text like '%J-15%'));
  insert into res values (21,'une fois par jour', fiscal_reminder('2027-01-05')=0);
  r := admin_rule_state('sn_fator_zero','read','lu'); insert into res values (22,'règle', (r->>'ok')::boolean and (select checked_on is not null from fiscal_rules where code='sn_fator_zero'));
  r := admin_company(); insert into res values (23,'vue société', jsonb_array_length(r->'rules')>=14 and (r->'funds'->>'open')::boolean);
  insert into res values (24,'message DTE', (admin_dte_save(null,'Aviso','2026-12-03',null,false,null)->>'ok')::boolean and (admin_dte_save(null,'x',null,null,false,null)->>'reason')='values');
end $$;
select count(*) as total, count(*) filter (where ok) as verts, string_agg(n||' '||c, ', ') filter (where ok is not true) as rouges from res;
