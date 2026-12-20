-- Kombrio · tests de la v165 (098) : retards de paiement. Transaction annulée à la fin.
do $$
declare
  admin_id uuid := (select id from profiles where role = 'admin' limit 1);
  g uuid := '00000000-0000-4000-8000-0000000006a1'; h uuid := '00000000-0000-4000-8000-0000000006a2'; q uuid := '00000000-0000-4000-8000-0000000006b1';
  today date := (now() at time zone 'America/Sao_Paulo')::date; v visits; r jsonb; ok boolean; n int; n2 int; pass int := 0; fail int := 0; out text := '';
  rc jsonb := jsonb_build_object('name', 'r.jpg', 'type', 'image/jpeg', 'data', 'data:image/jpeg;base64,' || md5(random()::text));
begin
  -- Test écrit avant le lancement du 11/12 : interrupteurs remis comme avant (scripts 147 et 149), le temps du test.
  update admin_settings set plans_open = false, trial_open = false, late_open = false, asaas_charges = false, nudges_on = false, mode2_fee_rate = 0.05 where id = 1;   -- frais de 5 % avant 146
  perform set_config('request.jwt.claims', json_build_object('sub', admin_id, 'role', 'authenticated')::text, true);
  insert into auth.users (id, instance_id, aud, role, email, raw_user_meta_data, created_at, updated_at) values
    (g, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'rt-g@kombrio.test', '{"role":"guide","name":"Guia RT","city_id":"rio","cpf":"11144477735","pix_key":"rt-g@kombrio.test"}', now(), now()),
    (h, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'rt-h@kombrio.test', '{"role":"guide","name":"Guia RH","city_id":"rio","cpf":"12345678909","pix_key":"rt-h@kombrio.test"}', now(), now());
  update guides set verified_at = now(), status = 'validated', pix_status = 'verified', photo_status = 'validated', lang = 'en' where id in (g, h);
  insert into partners (id, city_id, type, name, token, manager_token, commission_rate, manager_email) values (q, 'rio', 'shop', 'RT Loja', 'P-RT', 'G-RT', 0.1, 'rt-p@kombrio.test');
  perform record_direct_sale('P-RT', (select code from guides where id = g), 100000, 1);
  perform declare_visit('G-RT', (select id from visits where partner_id = q), 100000, null, false, null, null, null);
  select * into v from visits where partner_id = q;
  update visits set declared_at = now() - interval '5 days' where id = v.id;
  -- 1. Échéance à 7 jours ; fermé : rien ne part.
  if partner_oldest_due(q) = today + 2 and partner_late_days(q) = -2 and (late_run()->>'open') = 'false' and partner_mode2_terms(q)->'late'->>'days' = '-2'
    then pass := pass + 1; else fail := fail + 1; out := out || format(' [1 due=%s d=%s]', partner_oldest_due(q), partner_late_days(q)); end if;
  -- 2. À l'ouverture, les anciennes déclarations comptent à partir du jour d'ouverture.
  update visits set declared_at = now() - interval '60 days' where id = v.id;
  ok := admin_set_late(true, 7, 7, 15, 30) and not admin_set_late(true, 7, 15, 10, 30);
  if ok and partner_oldest_due(q) = today + 7 then pass := pass + 1; else fail := fail + 1; out := out || ' [2 ' || partner_oldest_due(q) || ']'; end if;
  -- 3. 7 jours de retard : un e-mail au patron, un au guide concerné (dans sa langue), pas aux autres ; pas d'affichage.
  update admin_settings set late_from = '2026-01-01' where id = 1;
  update visits set declared_at = now() - interval '14 days' where id = v.id;
  perform late_run();
  perform set_config('request.jwt.claims', json_build_object('sub', h, 'role', 'authenticated')::text, true);
  ok := not exists (select 1 from jsonb_array_elements(guide_late_partners()) x where x->>'id' = q::text);
  if ok and exists (select 1 from mail_outbox where payload->>'late_key' = 'p|' || q || '|warn' and payload->>'body' like '%' || to_char(today + 8, 'DD/MM/YYYY') || '%')
     and exists (select 1 from mail_outbox where payload->>'late_key' = 'g|' || g || '|' || q and payload->>'title' like '%has not paid%')
     and not exists (select 1 from mail_outbox where payload->>'late_key' like 'g|' || h || '%')
    then pass := pass + 1; else fail := fail + 1; out := out || ' [3]'; end if;
  -- 4. Pas de doublon le lendemain.
  select count(*) into n from mail_outbox where payload->>'late_key' like '%' || q || '%'; perform late_run();
  select count(*) into n2 from mail_outbox where payload->>'late_key' like '%' || q || '%';
  if n = n2 then pass := pass + 1; else fail := fail + 1; out := out || ' [4]'; end if;
  -- 5. 15 jours : tous les guides le voient (nom seulement) ; un touriste non.
  update visits set declared_at = now() - interval '22 days' where id = v.id;
  perform late_run();
  ok := exists (select 1 from jsonb_array_elements(guide_late_partners()) x where x->>'id' = q::text and not x ? 'cents' and not x ? 'days');
  perform set_config('request.jwt.claims', '{}', true);
  if ok and guide_late_partners() = '[]'::jsonb and not exists (select 1 from public_partners('rio') x where to_jsonb(x) ? 'late' or to_jsonb(x) ? 'paused_late_at') and exists (select 1 from mail_outbox where payload->>'late_key' = 'p|' || q || '|show')
    then pass := pass + 1; else fail := fail + 1; out := out || ' [5 ' || ok || ']'; end if;
  -- 6. 30 jours : suspension ; il peut payer ; validation = accès rendu.
  update visits set declared_at = now() - interval '37 days' where id = v.id;
  perform late_run();
  ok := (select status = 'paused' and paused_late_at is not null from partners where id = q);
  r := submit_payment('G-RT', array[v.id], 'pix', 'E2E-RT-1', rc);
  ok := ok and (r->>'ok')::boolean;
  perform late_run(); ok := ok and (select status = 'paused' from partners where id = q);   -- tant que le Pix n'est pas vérifié
  perform set_config('request.jwt.claims', json_build_object('sub', admin_id, 'role', 'authenticated')::text, true);
  r := verify_payment((r->>'payment_id')::uuid, (r->>'cents')::bigint, 'E2E-RT-1');
  if ok and (r->>'ok')::boolean and (select status = 'active' and paused_late_at is null from partners where id = q)
    then pass := pass + 1; else fail := fail + 1; out := out || format(' [6 ok=%s r=%s]', ok, r); end if;
  -- 7. Une suspension décidée par l'admin n'est jamais levée ; une réactivation par l'admin n'est pas reprise le lendemain.
  update partners set status = 'paused' where id = q; perform late_run();
  ok := (select status = 'paused' from partners where id = q);
  update partners set status = 'active' where id = q;
  perform record_direct_sale('P-RT', (select code from guides where id = g), 50000, 1);
  update visits set status = 'declared', declared_cents = 5000, declared_at = now() - interval '40 days' where partner_id = q and status in ('visited', 'declared');
  perform late_run(); update partners set status = 'active' where id = q; perform late_run();
  if ok and (select status = 'active' and paused_late_at is not null from partners where id = q) then pass := pass + 1; else fail := fail + 1; out := out || ' [7 ' || ok || ']'; end if;
  raise exception 'RÉSULTATS : % réussi(s), % échec(s).%', pass, fail, case when out = '' then ' Tout est conforme.' else ' Échecs :' || out end;
end $$;
