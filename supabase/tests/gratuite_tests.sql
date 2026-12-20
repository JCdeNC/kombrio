-- Kombrio · tests de la v160-v161 (094 à 096) : 30 jours sans frais. Transaction annulée à la fin.
do $$
declare
  admin_id uuid := (select id from profiles where role = 'admin' limit 1);
  g uuid := '00000000-0000-4000-8000-0000000009a1'; q1 uuid := '00000000-0000-4000-8000-0000000009b1'; q2 uuid := '00000000-0000-4000-8000-0000000009b2';
  q3 uuid := '00000000-0000-4000-8000-0000000009b3'; today date := (now() at time zone 'America/Sao_Paulo')::date;
  r jsonb; v visits; x jsonb; n int; pass int := 0; fail int := 0; out text := ''; ok boolean; sid uuid;
  rc jsonb := jsonb_build_object('name', 'r.jpg', 'type', 'image/jpeg', 'data', 'data:image/jpeg;base64,' || md5(random()::text));
begin
  -- Test écrit avant le lancement du 11/12 : interrupteurs remis comme avant (scripts 147 et 149), le temps du test.
  update admin_settings set plans_open = false, trial_open = false, late_open = false, asaas_charges = false, nudges_on = false, mode2_fee_rate = 0.05 where id = 1;   -- frais de 5 % avant 146
  -- Ce test ne porte pas sur la photo du guide (obligatoire depuis le 09/12, script 077) : règle coupée le temps du test.
  update referral_settings set photo_rule_from = null where id = 1;
  perform set_config('request.jwt.claims', json_build_object('sub', admin_id, 'role', 'authenticated')::text, true);
  insert into auth.users (id, instance_id, aud, role, email, raw_user_meta_data, created_at, updated_at) values
    (g, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'tr-g@kombrio.test', '{"role":"guide","name":"Guia TR","city_id":"rio","cpf":"11144477735","pix_key":"tr-g@kombrio.test"}', now(), now());
  update guides set verified_at = now(), status = 'validated', pix_status = 'verified', photo_status = 'validated' where id = g;
  insert into partners (id, city_id, type, name, token, manager_token, commission_rate, tax_id, manager_email) values
    (q1, 'rio', 'shop', 'TR Um', 'P-TR1', 'G-TR1', 0.10, '11222333000181', 'tr1@kombrio.test'), (q2, 'rio', 'shop', 'TR Dois', 'P-TR2', 'G-TR2', 0.10, '11222333000181', null),
    (q3, 'rio', 'shop', 'TR Tres', 'P-TR3', 'G-TR3', 0.10, '11444777000161', null);
  -- 1. Offre fermée : frais normaux, rien d'affiché.
  perform record_direct_sale('P-TR1', (select code from guides where id = g), 100000, 1);
  select * into v from visits where partner_id = q1;
  if v.fee_cents = 500 and (select trial_start from partners where id = q1) is null and partner_mode2_terms(q1)->>'trial' is null
    then pass := pass + 1; else fail := fail + 1; out := out || ' [1 fermée ' || v.fee_cents || ']'; end if;
  -- 2. Ouverte : en attente, date limite à 60 jours ; la 1re commission démarre 30 jours, frais 0.
  ok := admin_set_trial(true, 30, 60, 100); x := partner_mode2_terms(q1)->'trial';
  ok := ok and x->>'state' = 'waiting' and (x->>'activate_by')::date = today + 60;
  perform record_direct_sale('P-TR1', (select code from guides where id = g), 100000, 1);
  select * into v from visits where partner_id = q1 order by num desc limit 1; x := partner_mode2_terms(q1)->'trial';
  if ok and v.fee_cents = 0 and v.fee_rate = 0 and v.mode = 2 and x->>'state' = 'active' and (x->>'until')::date = today + 29 and (x->>'left')::int = 30
    then pass := pass + 1; else fail := fail + 1; out := out || ' [2 ' || coalesce(x::text, '-') || ' fee=' || v.fee_cents || ']'; end if;
  -- 3. Paiement : l'établissement paie la commission seule, guide 100 %, Kombrio 0.
  r := submit_payment('G-TR1', array[v.id], 'pix', 'E2E-TR-1', rc);
  ok := (r->>'cents')::bigint = 10000; r := verify_payment((r->>'payment_id')::uuid, 10000, 'E2E-TR-1');
  if ok and (r->>'ok')::boolean and (select guide_cents = 10000 and kombrio_cents = 0 from visits where id = v.id)
    then pass := pass + 1; else fail := fail + 1; out := out || ' [3 ' || r::text || ']'; end if;
  -- 4. Même CNPJ : pas d'offre, frais normaux.
  update visits set at = now() - interval '1 day', visit_day = today - 1 where partner_id = q1;
  r := record_direct_sale('P-TR2', (select code from guides where id = g), 100000, 1);
  select * into v from visits where partner_id = q2;
  if v.fee_cents = 500 and partner_mode2_terms(q2)->>'trial' is null then pass := pass + 1; else fail := fail + 1; out := out || ' [4 ' || r::text || ' ' || coalesce(v.fee_cents::text, '-') || ']'; end if;
  -- 5. Client seul avec QR (mode 1) : 80/20, ne démarre pas la période ; le guide identifié ensuite (présent) la démarre, frais 0.
  insert into stays (guide_id, client, people, start_day, end_day, token) values (g, 'TR', 2, today, today + 2, 'C-TR') returning id into sid;
  insert into visits (stay_id, partner_id, guide_id, people, people_served, visit_day, commission_rate, platform_share) values (sid, q3, g, 2, 2, today, 0.10, 0.20) returning * into v;
  update visits set mode = 1, guide_present = false, invoice_cents = 100000, declared_cents = 10000, computed_cents = 10000, status = 'declared', declared_at = now() where id = v.id returning * into v;
  ok := v.mode = 1 and v.fee_cents = 0 and v.platform_share = 0.20 and (select trial_start is null from partners where id = q3)
    and partner_mode2_terms(q3)->'trial'->>'state' = 'waiting';
  update visits set guide_present = true, mode = 2 where id = v.id returning * into v;
  if ok and v.mode = 2 and v.fee_cents = 0 and v.fee_rate = 0 and (select trial_start = today from partners where id = q3)
    then pass := pass + 1; else fail := fail + 1; out := out || format(' [5 ok=%s m=%s f=%s]', ok, v.mode, v.fee_cents); end if;
  -- 5 bis. Vente d'une Tour Company : ne démarre pas la période.
  update partners set trial_start = null, trial_until = null where id = q3;
  update visits set actor_role = 'tc', declared_cents = 10001 where id = v.id;
  if (select trial_start is null from partners where id = q3) then pass := pass + 1; else fail := fail + 1; out := out || ' [5b TC]'; end if;
  -- 6. Après la fin : 5 % de nouveau ; l'admin prolonge : 0.
  update partners set trial_start = today - 31, trial_until = today - 2 where id = q1;
  ok := (select fee = 500 and rate = 0.05 from mode2_fee(q1, gen_random_uuid(), 10000, now())) and (select fee = 0 from mode2_fee(q1, gen_random_uuid(), 10000, now() - interval '2 days'))
    and partner_mode2_terms(q1)->'trial'->>'state' = 'ended';
  update partners set trial_until = today + 5 where id = q1;
  if ok and (select fee = 0 from mode2_fee(q1, gen_random_uuid(), 10000, now())) then pass := pass + 1; else fail := fail + 1; out := out || ' [6 fin]'; end if;
  -- 7. Rappel : une seule fois par date de fin.
  n := trial_reminder(); ok := n >= 1; n := trial_reminder();
  if ok and n = 0 and (select payload->>'body' like '%5 % da comissão. Cliente sozinho%' from mail_outbox where payload->>'trial_partner' = q1::text)
    then pass := pass + 1; else fail := fail + 1; out := out || ' [7 ' || n || ' ' || coalesce((select payload->>'body' from mail_outbox where payload->>'trial_partner' = q1::text limit 1), '-') || ']'; end if;
  -- 7 bis. v163 : 5 % sans plafond ; un plafond particulier s'applique encore.
  update partners set trial_until = today - 2 where id = q1;
  ok := (select fee = 50000 from mode2_fee(q1, gen_random_uuid(), 1000000, now())) and partner_mode2_terms(q1)->>'cap_cents' is null;
  update partners set mode2_fee_cap_cents = 30000 where id = q1;
  ok := ok and (select fee <= 30000 and fee > 0 from mode2_fee(q1, gen_random_uuid(), 1000000, now())) and (partner_mode2_terms(q1)->>'cap_cents')::int = 30000;
  ok := ok and admin_set_mode2_defaults(0.05, null) and (select fee <= 30000 from mode2_fee(q1, gen_random_uuid(), 1000000, now()));
  if ok then pass := pass + 1; else fail := fail + 1; out := out || ' [7b plafond]'; end if;
  -- 8. Plus de place, ou délai dépassé : pas d'offre. Réglage réservé à l'admin.
  update partners set tax_id = '99999999000191' where id = q2;
  ok := trial_eligible((select p from partners p where id = q2), today);
  perform admin_set_trial(true, 30, 60, 0); ok := ok and not trial_eligible((select p from partners p where id = q2), today);
  perform admin_set_trial(true, 30, 60, 100); ok := ok and not trial_eligible((select p from partners p where id = q2), today + 61);
  perform set_config('request.jwt.claims', '{}', true);
  begin perform admin_set_trial(true, 30, 60, 5); ok := false; exception when others then null; end;
  if ok then pass := pass + 1; else fail := fail + 1; out := out || ' [8 limites]'; end if;
  raise exception 'RÉSULTATS : % réussi(s), % échec(s).%', pass, fail, case when out = '' then ' Tout est conforme.' else ' Échecs :' || out end;
end $$;
