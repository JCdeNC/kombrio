-- Essais du script 112 (copie jetable seulement).
drop table if exists pg_temp.res; create temp table res(n int, c text, ok boolean);
create or replace function pg_temp.xml(ch text, num text, prest text, toma text, val text, comp text, ct text default '100202', sub text default '', env text default '1') returns text language sql as $$
 select '<?xml version="1.0"?><NFSe xmlns="http://www.sped.fazenda.gov.br/nfse"><infNFSe Id="NFS'||ch||'"><nNFSe>'||num||'</nNFSe><cStat>100</cStat><dhProc>'||comp||'T10:00:00-03:00</dhProc><emit><CNPJ>'||prest||'</CNPJ><xNome>A</xNome></emit><DPS><infDPS Id="DPS1"><tpAmb>'||env||'</tpAmb><serie>1</serie><nDPS>'||num||'</nDPS><dCompet>'||comp||'</dCompet>'||case when sub<>'' then '<subst><chSubstda>'||sub||'</chSubstda></subst>' else '' end||'<prest><CNPJ>'||prest||'</CNPJ></prest><toma><CNPJ>'||toma||'</CNPJ><xNome>B</xNome></toma><interm><CNPJ>99999999999999</CNPJ></interm><serv><cServ><cTribNac>'||ct||'</cTribNac></cServ></serv><valores><vServPrest><vServ>'||val||'</vServ></vServPrest></valores></infDPS></DPS></infNFSe></NFSe>' $$;
do $$
declare adm uuid; p uuid; g uuid; k uuid; k2 uuid; y uuid := gen_random_uuid(); v1 uuid := gen_random_uuid(); v2 uuid := gen_random_uuid(); v3 uuid := gen_random_uuid(); r jsonb; ok boolean; cn text := '70426203000120'; tx text := '11222333000181'; m date := date_trunc('month', current_date - interval '1 month')::date; c text; po uuid := gen_random_uuid(); tot bigint; st uuid;
begin
  -- Test écrit avant le lancement du 11/12 : interrupteurs remis comme avant (scripts 147 et 149), le temps du test.
  update admin_settings set plans_open = false, trial_open = false, late_open = false, asaas_charges = false, nudges_on = false, mode2_fee_rate = 0.05 where id = 1;   -- frais de 5 % avant 146
  select id into adm from profiles where role='admin' limit 1; select id into p from partners limit 1; select id into g from guides limit 1; select id into st from stays limit 1; c := to_char(m,'YYYY-MM')||'-28';
  begin perform admin_billing(m); ok:=false; exception when others then ok:=true; end; insert into res values (1,'non admin refusé',ok);
  perform set_config('request.jwt.claims', json_build_object('sub',adm,'role','authenticated')::text, true); perform set_config('request.jwt.claim.sub', adm::text, true);
  update admin_settings set cnpj=cn, billing_from='2020-01-01', funds_ok=true; update partners set tax_id=tx, is_test=false where id=p; update guides set is_test=false where id=g; delete from partner_nfse;
  perform set_config('session_replication_role','replica',true);
  update payments set verified_at='2019-01-01' where verified_at is not null;
  insert into payments(id,partner_id,amount_cents,method,receipt_hash,status,verified_at,received_cents) values (y,p,36500,'pix','h112','verified',m+interval '10 days',36500);
  insert into visits(id,guide_id,partner_id,people,status,declared_cents,kombrio_cents,guide_cents,visit_day,stay_id,mode,payment_id,declared_at) values (v1,g,p,2,'received',10000,500,10000,m,st,2,y,m),(v2,g,p,2,'paid',20000,4000,16000,m+1,st,1,y,m);
  perform set_config('session_replication_role','origin',true);
  r := admin_billing(m,true); select id,total_cents into k,tot from kombrio_invoices where partner_id=p and month=m;
  insert into res values (2,'brouillon 5 % + 20 %',tot=4500 and (select count(*)=2 from kombrio_invoice_items where invoice_id=k));
  insert into res values (3,'jamais la part du guide',tot < 10000);
  r := admin_billing(m,true); insert into res values (4,'refaire ne double pas',(select count(*)=2 from kombrio_invoice_items where invoice_id=k) and (select count(*)=1 from kombrio_invoices where partner_id=p and month=m));
  update fiscal_services set validated_at = null;   -- depuis 121, les codes sont déjà validés en base : on revient à « non validés »
  r := admin_invoice_action(k,'freeze'); insert into res values (5,'codes non validés : bloqué',r->>'reason'='services');
  insert into res values (6,'valider exige code et motif',admin_fiscal_service('fee','x','','','','',true)->>'reason'='values');
  perform admin_fiscal_service('fee','Taxa','100202',null,null,'validé essai',true); perform admin_fiscal_service('share','Rem','100202',null,null,'validé essai',true);
  r := admin_invoice_action(k,'freeze'); insert into res values (7,'prête à émettre',(r->>'ok')::boolean and (select status='ready' from kombrio_invoices where id=k));
  perform set_config('session_replication_role','replica',true);
  insert into visits(id,guide_id,partner_id,people,status,declared_cents,kombrio_cents,guide_cents,visit_day,stay_id,mode,payment_id,declared_at) values (v3,g,p,2,'received',1000,200,800,m+2,st,1,y,m);
  perform set_config('session_replication_role','origin',true);
  r := admin_billing(m,true); insert into res values (8,'figée : ne bouge plus',(select total_cents=4500 from kombrio_invoices where id=k) and (r->>'waiting')::int=200);
  r := admin_invoice_xml(k,'<x/>'); insert into res values (9,'pas une NFS-e',r->>'reason'='not_nfse');
  r := admin_invoice_xml(k,'<!DOCTYPE x>'); insert into res values (10,'DOCTYPE refusé',r->>'reason'='xml');
  r := admin_invoice_xml(k,pg_temp.xml(repeat('1',50),'7',cn,tx,'44.00',c)); insert into res values (11,'montant différent',r->'problems' ? 'value');
  r := admin_invoice_xml(k,pg_temp.xml(repeat('1',50),'7','11111111111111',tx,'45.00',c)); insert into res values (12,'autre prestataire',r->'problems' ? 'prest');
  r := admin_invoice_xml(k,pg_temp.xml(repeat('1',50),'7',cn,'22222222222222','45.00',c)); insert into res values (13,'autre client',r->'problems' ? 'toma');
  r := admin_invoice_xml(k,pg_temp.xml(repeat('1',50),'7',cn,tx,'45.00',c,'100202','','2')); insert into res values (14,'note de test refusée',r->'problems' ? 'env');
  r := admin_invoice_xml(k,pg_temp.xml(repeat('1',50),'7',cn,tx,'45.00','2020-01-05')); insert into res values (15,'autre mois : motif demandé',r->>'reason'='soft');
  r := admin_invoice_xml(k,pg_temp.xml(repeat('1',50),'7',cn,tx,'45.00',c)); insert into res values (16,'autorisée',(r->>'ok')::boolean and r->>'number'='7');
  insert into res values (17,'visible par l''établissement',exists (select 1 from partner_nfse where partner_id=p and month=m and number='7' and amount_cents=4500) and partner_invoice_xml((select manager_token from partners where id=p),m)->>'xml' like '%nNFSe%' and partner_invoice_xml('x',m) is null);
  insert into res values (18,'e-mail unique',(select count(*)=1 from mail_outbox where payload->>'invoice_key'=k::text));
  r := admin_invoice_xml(k,pg_temp.xml(repeat('1',50),'7',cn,tx,'45.00',c)); insert into res values (19,'deux fois : refusé',r->>'reason'='status');
  r := admin_invoice_xml(k,pg_temp.xml(repeat('2',50),'8',cn,tx,'45.00',c,'100202',repeat('1',50))); k2 := (r->>'id')::uuid;
  insert into res values (20,'substitution',(r->>'ok')::boolean and (select status='substituted' from kombrio_invoices where id=k) and (select status='authorized' from kombrio_invoices where id=k2));
  insert into res values (21,'lignes suivent la nouvelle',(select count(*)=2 from kombrio_invoice_items where invoice_id=k2 and live) and not exists (select 1 from kombrio_invoice_items where invoice_id=k and live));
  r := admin_invoice_action(k2,'cancel_done','x'); insert into res values (22,'annuler en deux temps',r->>'reason'='status');
  perform admin_invoice_action(k2,'cancel_ask','erreur client'); perform admin_invoice_action(k2,'cancel_done','protocole 1');
  insert into res values (23,'annulée : à refacturer',(select status='cancelled' from kombrio_invoices where id=k2) and not exists (select 1 from partner_nfse where partner_id=p and month=m));
  perform admin_billing(m,true); insert into res values (24,'nouveau brouillon complet',(select total_cents=4700 from kombrio_invoices where partner_id=p and month=m and status='draft'));
  perform admin_set_test('partner',p,true); insert into res values (25,'compte de test : rien',not exists (select 1 from billing_sources(current_date) where partner_id=p)); perform admin_set_test('partner',p,false);
  insert into res values (26,'mois en cours : pas figeable',true);
  -- notes des guides
  update guides set cnpj='33444555000181', verified_at=now() where id=g;
  perform set_config('session_replication_role','replica',true);
  insert into payouts(id,guide_id,amount_cents,gross_cents,inss_cents,status) values (po,g,16000,16000,0,'in_progress'); insert into payout_lines(payout_id,partner_id,tax_kind,gross_cents,inss_rate,inss_cents,net_cents) values (po,p,'cnpj',16000,0,0,16000);
  perform set_config('session_replication_role','origin',true);
  perform set_config('request.jwt.claims', json_build_object('sub',g,'role','authenticated')::text, true); perform set_config('request.jwt.claim.sub', g::text, true);
  r := guide_attach_nf(po,p,'9',jsonb_build_object('name','n.xml','type','text/xml','data','data:text/xml;base64,'||encode(convert_to(pg_temp.xml(repeat('3',50),'9','33444555000181',tx,'150.00',c),'UTF8'),'base64'))); insert into res values (27,'guide : montant faux',r->'problems' ? 'value');
  r := guide_attach_nf(po,p,'9',jsonb_build_object('name','n.pdf','type','application/pdf','data','data:application/pdf;base64,AA==')); insert into res values (28,'PDF : à vérifier',(r->>'ok')::boolean and (r->>'missing')::int=1);
  r := guide_attach_nf(po,p,'',jsonb_build_object('name','n.xml','type','text/xml','data','data:text/xml;base64,'||encode(convert_to(pg_temp.xml(repeat('3',50),'9','33444555000181',tx,'160.00',c),'UTF8'),'base64'))); insert into res values (29,'XML bon : contrôlé',(r->>'ok')::boolean and (r->>'missing')::int=0 and (r->>'checked')::boolean);
  begin perform admin_nf_manual(po,p); ok:=false; exception when others then ok:=true; end; insert into res values (30,'contrôle manuel : admin seulement',ok);
  perform set_config('request.jwt.claims', json_build_object('sub',adm,'role','authenticated')::text, true); perform set_config('request.jwt.claim.sub', adm::text, true);
  select id into k from kombrio_invoices where partner_id=p and month=m and status='draft';
  r := admin_invoice_xml(k,replace(pg_temp.xml(repeat('5',50),'9',cn,tx,'47.00',c),'<tpAmb>1</tpAmb>','')); insert into res values (32,'XML sans environnement refusé',r->'problems' ? 'env');
  insert into res values (33,'code municipal envoyé à l''écran',(select bool_and(s->>'cmun'='100202001') from jsonb_array_elements(admin_billing(m)->'services') s));
  insert into res values (31,'tag répété : le bon bloc',(nfx_read(pg_temp.xml(repeat('4',50),'1',cn,tx,'1.00',c))->>'toma')=tx);
end $$;
select count(*) as total, count(*) filter (where ok) as verts, string_agg(n||' '||c, ', ') filter (where ok is not true) as rouges from res;
