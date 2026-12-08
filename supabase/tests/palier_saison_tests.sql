-- Kombrio · tests de la v209 (131) : palier par vente sur la saison. Transaction annulée à la fin (rien ne reste).
do $$
declare admin_id uuid := (select id from profiles where role = 'admin' limit 1); g uuid := '00000000-0000-4000-8000-0000000004a1'; a uuid := '00000000-0000-4000-8000-0000000004b1';
  today date := (now() at time zone 'America/Sao_Paulo')::date; v visits; gc text; pass int := 0; fail int := 0; out text := ''; rates text := '';
begin
  perform set_config('request.jwt.claims', json_build_object('sub', admin_id, 'role', 'authenticated')::text, true);
  insert into auth.users (id, instance_id, aud, role, email, raw_user_meta_data, created_at, updated_at) values
    (g, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'ps-g@kombrio.test', '{"role":"guide","name":"Guia PS","city_id":"rio","cpf":"52998224725","pix_key":"ps-g@kombrio.test"}', now(), now());
  update guides set verified_at = now(), status = 'validated', pix_status = 'verified', photo_status = 'validated' where id = g; select code into gc from guides where id = g;
  insert into partners (id, city_id, type, name, token, manager_token, commission_rate, report_token) values (a, 'rio', 'shop', 'PS Barco', 'P-PS', 'G-PS', 0.1, 'R-PS');

  -- 1. Comme ROC Sail : 10 %, puis 15 % après 2 ventes de la saison (6 personnes par sortie).
  if set_commission_rules('G-PS', null, null, null, 2, 0.15, null) and set_tier_scope('G-PS', 'sales', today - 30) then pass := pass + 1; else fail := fail + 1; out := out || ' [1 réglage]'; end if;
  perform record_direct_sale('P-PS', gc, 250000, 6); select * into v from visits where partner_id = a order by num desc limit 1; rates := rates || v.commission_rate || ' ';
  if v.commission_rate = 0.1 then pass := pass + 1; else fail := fail + 1; out := out || ' [2 1re vente ' || v.commission_rate || ']'; end if;
  perform record_direct_sale('P-PS', gc, 250000, 6); select * into v from visits where partner_id = a order by num desc limit 1; rates := rates || v.commission_rate || ' ';
  if v.commission_rate = 0.1 then pass := pass + 1; else fail := fail + 1; out := out || ' [3 2e vente ' || v.commission_rate || ']'; end if;
  perform record_direct_sale('P-PS', gc, 250000, 6); select * into v from visits where partner_id = a order by num desc limit 1; rates := rates || v.commission_rate || ' ';
  if v.commission_rate = 0.15 and v.incentive = 'tier' then pass := pass + 1; else fail := fail + 1; out := out || ' [4 3e vente ' || v.commission_rate || ']'; end if;

  -- 2. Saison qui commence demain : rien ne compte encore, pas de palier.
  perform set_tier_scope('G-PS', 'sales', today + 1);
  perform record_direct_sale('P-PS', gc, 250000, 6); select * into v from visits where partner_id = a order by num desc limit 1;
  if v.commission_rate = 0.1 then pass := pass + 1; else fail := fail + 1; out := out || ' [5 avant saison ' || v.commission_rate || ']'; end if;

  -- 3. Ancien réglage (clients du mois) : inchangé, 4 ventes de 6 personnes déjà ce mois → palier tout de suite.
  perform set_tier_scope('G-PS', 'clients', null);
  perform record_direct_sale('P-PS', gc, 250000, 6); select * into v from visits where partner_id = a order by num desc limit 1;
  if v.commission_rate = 0.15 then pass := pass + 1; else fail := fail + 1; out := out || ' [6 clients du mois ' || v.commission_rate || ']'; end if;

  -- 4. Mauvais jeton refusé ; la carte du guide montre la façon de compter.
  perform set_tier_scope('G-PS', 'sales', today - 30);
  perform set_config('request.jwt.claims', json_build_object('sub', g, 'role', 'authenticated')::text, true);
  if not set_tier_scope('G-XX', 'sales', today) and exists (select 1 from jsonb_array_elements(guide_incentives('rio')) x where x->>'partner_id' = a::text and x->'tier'->>'unit' = 'sales' and x->'tier'->>'from' = (today - 30)::text)
    then pass := pass + 1; else fail := fail + 1; out := out || ' [7 jeton ou carte guide]'; end if;

  raise exception 'RÉSULTATS : % réussi(s), % échec(s). Taux : %.%', pass, fail, rates, case when out = '' then ' Tout est conforme.' else ' Échecs :' || out end;
end $$;
