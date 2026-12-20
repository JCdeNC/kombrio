-- Essais du script 113 (copie jetable seulement).
drop table if exists pg_temp.res; create temp table res(n int, c text, ok boolean);
do $$
declare adm uuid; r jsonb; ok boolean; m date := date_trunc('month', current_date - interval '1 month')::date; y date := (date_trunc('year', current_date) - interval '1 year')::date; b uuid; a date := current_date;
  function_dummy int;
begin
  -- Test écrit avant le lancement du 11/12 : interrupteurs remis comme avant (scripts 147 et 149), le temps du test.
  update admin_settings set plans_open = false, trial_open = false, late_open = false, asaas_charges = false, nudges_on = false, mode2_fee_rate = 0.05 where id = 1;   -- frais de 5 % avant 146
  begin perform admin_filings(m); ok:=false; exception when others then ok:=true; end; insert into res values (1,'non admin refusé',ok);
  select id into adm from profiles where role='admin' limit 1;
  perform set_config('request.jwt.claims', json_build_object('sub',adm,'role','authenticated')::text, true); perform set_config('request.jwt.claim.sub', adm::text, true);
  update admin_settings set cnpj_opened_on = y; delete from tax_filings; update admin_obligations set created_at=y;
  insert into res values (2,'sept dossiers (EFD-Reinf et MIT ajoutés par 115 et 117)', jsonb_array_length(admin_filings(m)->'list')=7);
  insert into res values (3,'mois pas fini', admin_filing_action('pgdas',current_date,'prepare')->>'reason'='not_ended');
  insert into res values (4,'avant le CNPJ', admin_filing_action('pgdas',(y - interval '2 months')::date,'prepare')->>'reason'='before');
  insert into res values (5,'transmettre sans préparer', admin_filing_action('pgdas',m,'transmit',jsonb_build_object('date',a,'ref','R1'))->>'reason'='status');
  insert into res values (6,'PGDAS jamais « pas nécessaire »', admin_filing_action('pgdas',m,'not_required','{"note":"aucune raison"}')->>'reason'='always');
  r := admin_filing_action('pgdas',m,'prepare'); insert into res values (7,'préparée',(r->>'ok')::boolean and (select status='prepared' and snapshot ? 'calc' from tax_filings where kind='pgdas' and period=m));
  insert into res values (8,'transmettre sans reçu', admin_filing_action('pgdas',m,'transmit',jsonb_build_object('date',a))->>'reason'='proof');
  insert into res values (9,'date future', admin_filing_action('pgdas',m,'transmit',jsonb_build_object('date',a+5,'ref','R123'))->>'reason'='future');
  insert into res values (10,'préparée n''est pas transmise', not exists (select 1 from simples_filings where month=m));
  r := admin_filing_action('pgdas',m,'transmit',jsonb_build_object('date',a,'ref','R123')); insert into res values (11,'transmise',(r->>'ok')::boolean);
  insert into res values (12,'accepter sans annexe', admin_filing_action('pgdas',m,'accept',jsonb_build_object('date',a,'ref','A123','cents','1000'))->>'reason'='proof');
  r := admin_filing_action('pgdas',m,'accept',jsonb_build_object('date',a,'ref','A123','cents','1000','anexo','III')); insert into res values (13,'acceptée : DAS officiel noté',(r->>'ok')::boolean and (select das_cents=1000 and anexo='III' and receipt='R123' from simples_filings where month=m));
  insert into res values (14,'payer sans guia', admin_filing_action('pgdas',m,'pay',jsonb_build_object('date',a,'ref','P123'))->>'reason'='status');
  r := admin_filing_action('pgdas',m,'guide',jsonb_build_object('ref','G123','due',a+10)); r := admin_filing_action('pgdas',m,'pay',jsonb_build_object('date',a,'ref','P123'));
  insert into res values (15,'payée : reliée au Simples',(r->>'ok')::boolean and (select paid_on=a from simples_filings where month=m));
  insert into res values (16,'calendrier coché',exists (select 1 from admin_obligation_done x join admin_obligations o on o.id=x.obligation_id where o.code='das' and x.ref='P123'));
  insert into bank_lines(ext_id,day,amount_cents,title,origin,status) values ('t113a',a,-999,'DAS','ofx','ignored') returning id into b;
  insert into res values (17,'rapprocher : mauvais montant', admin_filing_action('pgdas',m,'reconcile',jsonb_build_object('line',b))->>'reason'='line');
  insert into bank_lines(ext_id,day,amount_cents,title,origin,status) values ('t113b',a,-1000,'DAS','ofx','ignored') returning id into b;
  -- Depuis 115 : sans la référence du paiement dans la ligne du relevé, il faut un motif (≥ 5 caractères).
  r := admin_filing_action('pgdas',m,'reconcile',jsonb_build_object('line',b,'note','DAS do mês, valor conferido')); insert into res values (18,'rapprochée',(r->>'ok')::boolean and (select status='reconciled' from tax_filings where kind='pgdas' and period=m));
  insert into res values (19,'rectifier exige un motif', admin_filing_action('pgdas',m,'rectify','{}')->>'reason'='note');
  r := admin_filing_action('pgdas',m,'rectify','{"note":"recette corrigée"}'); insert into res values (20,'rectification : version 2',(r->>'ok')::boolean and (select version=2 and status='prepared' from tax_filings where kind='pgdas' and period=m and status<>'replaced'));
  insert into res values (21,'ancienne gardée',exists (select 1 from tax_filings where kind='pgdas' and period=m and status='replaced' and receipt='R123'));
  -- Depuis 115 : « pas nécessaire » seulement après une première déclaration « sans mouvement » (S-1299), ici le mois d'avant.
  insert into tax_filings (kind, period, status, snapshot) values
    ('esocial', (m - interval '1 month')::date, 'closed', '{"no_movement": true}'), ('dctfweb', (m - interval '1 month')::date, 'closed', '{"no_movement": true}');
  r := admin_filing_action('esocial',m,'not_required','{"note":"sem pró-labore no mês"}'); insert into res values (22,'eSocial pas nécessaire',(r->>'ok')::boolean and not exists (select 1 from admin_obligation_done x join admin_obligations o on o.id=x.obligation_id where o.code='prolabore_dctf' and x.ref='não aplicável'));
  r := admin_filing_action('dctfweb',m,'not_required','{"note":"sem movimento no mês"}'); insert into res values (23,'les deux : calendrier coché',(r->>'ok')::boolean);
  insert into res values (24,'les deux : coché',exists (select 1 from admin_obligation_done x join admin_obligations o on o.id=x.obligation_id where o.code='prolabore_dctf' and x.ref='não aplicável'));
  r := filing_sheet('esocial',m); insert into res values (25,'feuille sans pró-labore', r->'warnings' ? 'no_prolabore' or r->'warnings' ? 'sm_done');   -- 115 : « sm_done »
  insert into prolabore_payments(competence,paid_on,gross_cents) values (m,a,162100); r := filing_sheet('dctfweb',m);
  insert into res values (26,'INSS 178,31 · net 1 442,69',(r->'prolabore'->>'inss')::int=17831 and (r->'prolabore'->>'gross')::int-(r->'prolabore'->>'inss')::int=144269 and r->'warnings' ? 'no_ceiling');
  r := admin_filing_action('defis',y,'prepare'); insert into res values (27,'DEFIS préparée',(r->>'ok')::boolean and (select jsonb_array_length(snapshot->'items')>5 from tax_filings where kind='defis'));
  insert into res values (28,'DEFIS : 1er janvier seulement', admin_filing_action('defis',(y+interval '1 month')::date,'prepare')->>'reason'='values');
  perform admin_filing_action('defis',y,'transmit',jsonb_build_object('date',a,'ref','D123')); perform admin_filing_action('defis',y,'accept',jsonb_build_object('date',a,'ref','DA12'));
  insert into res values (29,'DEFIS close sans paiement',(select status='closed' from tax_filings where kind='defis'));
end $$;
select count(*) as total, count(*) filter (where ok) as verts, string_agg(n||' '||c, ', ') filter (where ok is not true) as rouges from res;
