-- Essais du script 109 (copie jetable seulement).
drop table if exists pg_temp.res; create temp table res(n int, c text, ok boolean);
do $$
declare adm uuid; p uuid; a uuid := gen_random_uuid(); b uuid := gen_random_uuid(); c uuid := gen_random_uuid(); e uuid := gen_random_uuid(); r jsonb; st text; t0 timestamptz := now();
  ref text := 'E00416968202612031200ABCDEFGHIJK'; ref2 text := 'E00416968202612031200ZZZZZZZZZZZ';
begin
  select id into adm from profiles where role='admin' limit 1; select id into p from partners limit 1;
  begin perform admin_pix_check(); insert into res values (1,'non admin refusé',false); exception when others then insert into res values (1,'non admin refusé',true); end;
  perform set_config('request.jwt.claims', json_build_object('sub',adm,'role','authenticated')::text, true); perform set_config('request.jwt.claim.sub', adm::text, true);
  delete from bank_lines; update bank_state set last_import=null, last_origin=null;
  insert into payments(id,partner_id,amount_cents,method,pix_ref,receipt_hash,status,submitted_at) values (a,p,777701,'pix',ref,'h109a','submitted',t0),(b,p,777702,'pix',null,'h109b','submitted',t0),(c,p,777703,'pix',ref2,'h109c','submitted',t0);
  insert into res values (2,'sans relevé : nodata', admin_pix_check()->'payments'->a::text->>'state'='nodata');
  r := verify_payment_checked(a,777701,ref); insert into res values (3,'bloqué sans confirmation', r->>'reason'='bank' and (select status='submitted' from payments where id=a));
  r := bank_import(jsonb_build_array(jsonb_build_object('ext_id','t1','day',ct_day(t0),'amount_cents',777701,'e2e',lower(ref),'counterpart','FULANO'),
        jsonb_build_object('ext_id','t2','day',ct_day(t0)-1,'amount_cents',777702,'title','Pix recebido'),
        jsonb_build_object('ext_id','t3','day',ct_day(t0),'amount_cents',100,'description','PIX '||ref2)),'ofx');
  insert into res values (4,'import sans date de départ', (r->>'ok')::boolean);
  r := admin_pix_check()->'payments';
  insert into res values (5,'identifiant trouvé', r->a::text->>'state'='found' and r->a::text->>'from'='FULANO');
  insert into res values (6,'montant trouvé', r->b::text->>'state'='likely');
  insert into res values (7,'autre montant', r->c::text->>'state'='amount' and (r->c::text->>'cents')::int=100);
  insert into payments(id,partner_id,amount_cents,method,receipt_hash,status,submitted_at) values (e,p,777702,'pix','h109e','submitted',t0);
  insert into res values (8,'deux paiements, une ligne', admin_pix_check()->'payments'->b::text->>'state'='ambiguous');
  r := bank_import(jsonb_build_array(jsonb_build_object('ext_id','csv-t2','day',ct_day(t0)-1,'amount_cents',777702,'title','Pix recebido')),'csv');
  insert into res values (9,'même ligne par CSV : pas doublée', admin_pix_check()->'payments'->b::text->>'state'='ambiguous');
  r := verify_payment_checked(a,777701,ref); insert into res values (10,'trouvé : confirmé', (r->>'ok')::boolean and (select status='verified' from payments where id=a) and exists (select 1 from ledger where event='pix_bank_check' and data->>'state'='found' and (data->>'forced')='false'));
  r := verify_payment_checked(b,777702,null,true); insert into res values (11,'forcé : noté', (r->>'ok')::boolean and exists (select 1 from ledger where event='pix_bank_check' and data->>'state'='ambiguous' and (data->>'forced')='true'));
  r := admin_pix_check(); st := r->'payments'->e::text->>'state';
  insert into res values (12,'ligne déjà prise', st in ('missing','nodata'));
  update bank_state set last_origin='api', last_import=clock_timestamp()+interval '1 minute';
  insert into res values (13,'relevé à jour : missing', admin_pix_check()->'payments'->e::text->>'state'='missing');
  r := verify_payment_checked(e,1,null,true); insert into res values (14,'montant différent toujours refusé', r->>'reason'='mismatch');
  insert into res values (15,'identifiant différent : montant seul ne suffit pas', pix_bank_state(777701,ref2||'X',t0)->>'state' <> 'likely');
end $$;
select count(*) as total, count(*) filter (where ok) as verts, string_agg(c, ', ') filter (where ok is not true) as rouges from res;
