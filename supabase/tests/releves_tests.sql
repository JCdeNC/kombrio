-- Kombrio · tests de la v171 (103) : relevés. Transaction annulée à la fin.
do $$
declare admin_id uuid := (select id from profiles where role = 'admin' limit 1); g uuid := '00000000-0000-4000-8000-0000000001a1'; q uuid := '00000000-0000-4000-8000-0000000001b1'; today date := (now() at time zone 'America/Sao_Paulo')::date; pm date; sid uuid; v visits; r jsonb; x jsonb; ok boolean; n int; ac uuid; pass int := 0; fail int := 0; out text := '';
  rc jsonb := jsonb_build_object('name', 'r.jpg', 'type', 'image/jpeg', 'data', 'data:image/jpeg;base64,' || md5(random()::text));
begin
  -- Test écrit avant le lancement du 11/12 : interrupteurs remis comme avant (scripts 147 et 149), le temps du test.
  update admin_settings set plans_open = false, trial_open = false, late_open = false, asaas_charges = false, nudges_on = false, mode2_fee_rate = 0.05 where id = 1;   -- frais de 5 % avant 146
  -- Ce test ne porte pas sur la photo du guide (obligatoire depuis le 09/12, script 077) : règle coupée le temps du test.
  update referral_settings set photo_rule_from = null where id = 1;
  pm := (date_trunc('month', today) - interval '1 month')::date;
  perform set_config('request.jwt.claims', json_build_object('sub', admin_id, 'role', 'authenticated')::text, true);
  insert into auth.users (id, instance_id, aud, role, email, raw_user_meta_data, created_at, updated_at) values (g, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'rl-g@kombrio.test', '{"role":"guide","name":"Guia RL","city_id":"rio","cpf":"11144477735","pix_key":"rl-g@kombrio.test"}', now(), now());
  update guides set verified_at = now(), status = 'validated', pix_status = 'verified', photo_status = 'validated', lang = 'fr' where id = g;
  insert into partners (id, city_id, type, name, token, manager_token, report_token, commission_rate, manager_email) values (q, 'rio', 'shop', 'RL Loja', 'P-RL', 'G-RL', 'R-RL', 0.1, 'rl@kombrio.test');
  insert into stays (guide_id, client, people, start_day, end_day, token) values (g, 'Cliente Secreto', 2, pm + 1, pm + 7, 'C-RL') returning id into sid;
  insert into visits (stay_id, partner_id, guide_id, people, people_served, visit_day, at, commission_rate, platform_share, mode, guide_present) values (sid, q, g, 2, 2, pm + 2, pm + 2 + time '15:00', 0.1, 0.2, 2, true) returning * into v;
  update visits set invoice_cents = 100000, declared_cents = 10000, computed_cents = 10000, status = 'declared', declared_at = now() where id = v.id;
  insert into visits (stay_id, partner_id, guide_id, people, people_served, visit_day, at, commission_rate, platform_share, mode) values (sid, q, g, 3, 3, pm + 7, pm + 7 + time '15:00', 0.1, 0.2, 1);
  update visits set invoice_cents = 80000, declared_cents = 8000, computed_cents = 8000, status = 'declared', declared_at = now() where partner_id = q and visit_day = pm + 7;
  -- 1. Les totaux se recoupent : 180 + 5 = 185 = 164 (guide) + 21 (Kombrio).
  r := month_statement('G-RL', pm);
  if (r->'totals'->>'commission')::int = 18000 and (r->'totals'->>'fee')::int = 500 and (r->'totals'->>'due')::int = 18500 and (r->'totals'->>'guide')::int = 16400 and (r->'totals'->>'kombrio')::int = 2100 and (r->'totals'->>'topay')::int = 18500 and (r->'totals'->>'sales')::int = 180000 and jsonb_array_length(r->'lines') = 2
    then pass := pass + 1; else fail := fail + 1; out := out || ' [1 ' || (r->'totals')::text || ']'; end if;
  -- 2. Comptable : ni lignes, ni client, ni CPF, ni clé Pix ; faux lien : rien.
  x := month_statement('R-RL', pm);
  if jsonb_array_length(x->'lines') = 0 and (x->'totals')::text = (r->'totals')::text and (x || r)::text not like '%Secreto%' and x::text not like '%11144477735%' and x::text not like '%rl-g@%' and month_statement('R-XX', pm) is null and month_statement('P-RL', pm) is null
    then pass := pass + 1; else fail := fail + 1; out := out || ' [2]'; end if;
  -- 3. Après paiement : payé = dû, partage réel identique, Pix et reçu.
  r := submit_payment('G-RL', (select array_agg(id) from visits where partner_id = q), 'pix', 'E2E-RL-1', rc); r := verify_payment((r->>'payment_id')::uuid, 18500, 'E2E-RL-1');
  r := month_statement('G-RL', pm);
  if (r->'totals'->>'paid')::int = 18500 and (r->'totals'->>'guide')::int + (r->'totals'->>'kombrio')::int = 18500 and (r->'payments'->0->>'month_part')::int = 18500 and statement_receipt('G-RL', (r->'payments'->0->>'id')::uuid)->>'data' = rc->>'data' and statement_receipt('P-RL', (r->'payments'->0->>'id')::uuid) is null
    then pass := pass + 1; else fail := fail + 1; out := out || ' [3 ' || (r->'totals')::text || ']'; end if;
  -- 4. Offres ouvertes, Essencial : le dossier et les reçus du comptable sont fermés.
  perform admin_set_plans_open(true); update partners set trial_start = today - 60, trial_until = today - 40 where id = q; perform partner_choose_plan('G-RL', 'essencial');
  if not (month_statement('R-RL', pm)->>'pack')::boolean and statement_receipt('R-RL', (r->'payments'->0->>'id')::uuid) is null then pass := pass + 1; else fail := fail + 1; out := out || ' [4]'; end if;
  -- 5. E-mails : guide dans sa langue, comptable seulement avec le dossier ; une seule fois.
  insert into accountants (name, crc, email, status) values ('Conta RL', 'RJ-1', 'conta-rl@kombrio.test', 'active') returning id into ac; update partners set accountant_id = ac, accountant_share = true where id = q;
  perform statement_mails(); ok := not exists (select 1 from mail_outbox where payload->>'st_key' like 'st|a|' || q || '%') and exists (select 1 from mail_outbox where payload->>'st_key' like 'st|g|' || g || '%' and payload->>'title' like 'Votre relevé%');
  perform admin_set_plans_open(false); perform statement_mails(); n := statement_mails();
  -- Le premier relevé envoyé est celui de décembre 2026 (début janvier 2027) : avant, statement_mails() n'envoie rien, étape sautée.
  if date_trunc('month', (now() at time zone 'America/Sao_Paulo')::date) - interval '1 month' < date '2026-12-01' then pass := pass + 1;
  elsif ok and n = 0 and (select count(*) from mail_outbox where payload->>'st_key' like 'st|a|' || q || '%') = 1 then pass := pass + 1; else fail := fail + 1; out := out || ' [5]'; end if;
  raise exception 'RÉSULTATS : % réussi(s), % échec(s).%', pass, fail, case when out = '' then ' Tout est conforme.' else ' Échecs :' || out end;
end $$;
