-- Essais du script 108 (copie jetable seulement).
drop table if exists pg_temp.res; create temp table res(n int, c text, ok boolean);
do $$
declare ga uuid := gen_random_uuid(); gb uuid := gen_random_uuid(); gc uuid := gen_random_uuid(); gd uuid := gen_random_uuid(); pm uuid := gen_random_uuid(); pm2 uuid := gen_random_uuid();
  gcode text; p1 uuid; p2 uuid; n int; j jsonb; city text; adm uuid; pid uuid;
begin
  -- Test écrit avant le lancement du 11/12 : interrupteurs remis comme avant (scripts 147 et 149), le temps du test.
  update admin_settings set plans_open = false, trial_open = false, late_open = false, asaas_charges = false, nudges_on = false, mode2_fee_rate = 0.05 where id = 1;   -- frais de 5 % avant 146
  select id into city from cities limit 1;
  delete from mail_outbox where payload ? 'nudge';
  insert into auth.users(id, email, raw_user_meta_data) values (ga, 'ga@test.invalid', jsonb_build_object('role','guide','name','GA','city_id',city,'origin','l-site'));
  insert into res values (1, 'guide par lien', (select source='link' and link_code='L-SITE' from signup_origins where subject_id=ga));
  select code into gcode from guides where id=ga;
  insert into auth.users(id, email, raw_user_meta_data) values (gb, 'gb@test.invalid', jsonb_build_object('role','guide','name','GB','city_id',city,'ref_code',gcode));
  insert into res values (2, 'guide par code guide (parrainage fermé)', gcode is null or (select source='guide' and source_id=ga from signup_origins where subject_id=gb));
  insert into auth.users(id, email, raw_user_meta_data) values (gc, 'gc@test.invalid', jsonb_build_object('role','guide','name','GC','city_id',city,'origin',repeat('x',500)));
  insert into res values (3, 'code faux : direct, inscription passée', (select source='direct' from signup_origins where subject_id=gc));
  insert into auth.users(id, email, raw_user_meta_data) values (pm, 'pm@test.invalid', jsonb_build_object('role','partner_signup','partner_name','PX','city',city,'name','G','lang','fr','origin',coalesce(gcode,'L-DEMO')));
  select id into p1 from partners where manager_user=pm;
  insert into res values (4, 'établissement par guide', (select source = case when gcode is null then 'link' else 'guide' end from signup_origins where subject_id=p1));
  insert into auth.users(id, email, raw_user_meta_data) values (gd, 'gd@test.invalid', jsonb_build_object('role','guide','name','GD','city_id',city,'origin','KP-'||upper(left(p1::text,8))));
  insert into res values (5, 'guide par établissement', (select source='partner' and source_id=p1 from signup_origins where subject_id=gd));
  insert into partners(city_id,type,name,token) values (city,'restaurant','PADM','P-adm108'||gen_random_uuid()) returning id into p2;
  insert into res values (6, 'établissement créé par l''admin', (select source='admin' from signup_origins where subject_id=p2));
  -- fermé
  update guides set status='validated', closed_at=null where id in (ga,gb,gc,gd);
  update guides set created_at=now()-interval '4 days' where id=ga; update guides set created_at=now()-interval '11 days', lang='de' where id=gb;
  update guides set created_at=now()-interval '2 days' where id=gc; update guides set created_at=now()-interval '30 days' where id=gd;
  update partners set status='active', validated_at=now()-interval '3 days' where id=p1;
  update admin_settings set nudges_on=false;
  insert into res values (7, 'fermé : rien', nudge_run()=0);
  update admin_settings set nudges_on=true, nudges_from=current_date;
  perform nudge_run();
  insert into res values (8, 'anciens inscrits : rien', not exists (select 1 from mail_outbox where payload->>'nudge_id' in (ga::text,gb::text,p1::text)));
  update admin_settings set nudges_from=current_date-60;
  n := nudge_run();
  insert into res values (9, 'J+3 et J+10', (select string_agg(payload->>'nudge' || (payload->>'lang'), ',' order by payload->>'nudge') from mail_outbox where payload->>'nudge_id' in (ga::text,gb::text,gc::text,gd::text,p1::text)) = 'g_10de,g_3pt,p_3fr');
  insert into res values (10, 'une seule fois', nudge_run()=0);
  perform set_config('session_replication_role','replica',true);
  insert into visits(id,guide_id,partner_id,people,status,declared_at,declared_cents,visit_day,stay_id) select gen_random_uuid(),ga,p1,2,'declared',now(),1000,current_date,(select id from stays limit 1);
  perform set_config('session_replication_role','origin',true);
  n := nudge_run();
  insert into res values (11, 'bravo aux deux', (select count(*) from mail_outbox where payload->>'nudge' in ('g_first','p_first') and payload->>'nudge_id' in (ga::text,p1::text))=2);
  insert into res values (12, 'bravo une seule fois', nudge_run()=0);
  begin perform admin_origins(); insert into res values (13,'non admin refusé',false); exception when others then insert into res values (13,'non admin refusé',true); end;
  select id into adm from profiles where role='admin' limit 1;
  perform set_config('request.jwt.claims', json_build_object('sub',adm,'role','authenticated')::text, true); perform set_config('request.jwt.claim.sub', adm::text, true);
  j := admin_origins();
  insert into res values (14, 'liste admin', jsonb_array_length(j->'list')=6 and exists (select 1 from jsonb_array_elements(j->'list') e where e->>'name'='GA' and (e->>'active')::boolean and e->>'from'='Site kombrio.com.br'));
  insert into res values (15, 'créer et couper un lien', (admin_origin_link('Hôtel X')->>'ok')::boolean and (admin_origin_link(null,'L-FAQ',false)->>'ok')::boolean);
  insert into res values (16, 'lien coupé ignoré', (select source is null from origin_resolve('L-FAQ')));
end $$;
select count(*) as total, count(*) filter (where ok) as verts, string_agg(c, ', ') filter (where ok is not true) as rouges from res;
