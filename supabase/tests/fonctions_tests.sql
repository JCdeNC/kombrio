-- Kombrio · tests de la v168 (101) : fonctions selon l'offre. Transaction annulée à la fin.
do $$
declare admin_id uuid := (select id from profiles where role = 'admin' limit 1); g uuid := '00000000-0000-4000-8000-0000000003a1'; a uuid := '00000000-0000-4000-8000-0000000003b1';
  today date := (now() at time zone 'America/Sao_Paulo')::date; eom date := (date_trunc('month', today))::date - 1; r jsonb; v visits; cid uuid; ok boolean; gc text; pass int := 0; fail int := 0; out text := '';
begin
  perform set_config('request.jwt.claims', json_build_object('sub', admin_id, 'role', 'authenticated')::text, true);
  insert into auth.users (id, instance_id, aud, role, email, raw_user_meta_data, created_at, updated_at) values
    (g, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'fo-g@kombrio.test', '{"role":"guide","name":"Guia FO","city_id":"rio","cpf":"11144477735","pix_key":"fo-g@kombrio.test"}', now(), now());
  update guides set verified_at = now(), status = 'validated', pix_status = 'verified', photo_status = 'validated' where id = g; select code into gc from guides where id = g;
  insert into partners (id, city_id, type, name, token, manager_token, commission_rate, report_token) values (a, 'rio', 'shop', 'FO Loja', 'P-FO', 'G-FO', 0.1, 'R-FO');
  -- 1. Offres fermées : tout est ouvert (aujourd'hui).
  ok := feature_open(a, 'campaigns') and feature_open(a, 'import') and set_partner_extras('G-FO', 2, 1000, 0) and set_commission_rules('G-FO', null, null, null, 2, 0.12, null) and (set_loyalty('G-FO', 90, 0.05, null)->>'ok')::boolean;
  r := campaign_create('G-FO', 'Campanha FO', today, today + 10, 100, 5000); cid := (r->>'id')::uuid;
  if ok and (r->>'ok')::boolean then pass := pass + 1; else fail := fail + 1; out := out || ' [1 ' || r::text || ']'; end if;
  -- 2. Ouvertes, période gratuite en cours : tout ouvert.
  perform admin_set_plans_open(true);
  update partners set trial_start = today - 5, trial_until = today + 24 where id = a;
  if feature_open(a, 'campaigns') and feature_open(a, 'multisite') then pass := pass + 1; else fail := fail + 1; out := out || ' [2]'; end if;
  -- 3. Période finie le mois dernier, pas d'offre : Essencial (turbo et bases), le reste fermé.
  update partners set trial_start = eom - 35, trial_until = eom - 3 where id = a;
  if feature_open(a, 'turbo') and feature_open(a, 'team') and feature_open(a, 'accountant_view') and not feature_open(a, 'tiers') and not feature_open(a, 'campaigns') and not feature_open(a, 'exports')
     and report_features('R-FO') ? 'accountant_view' and not report_features('R-FO') ? 'accountant_pack' then pass := pass + 1; else fail := fail + 1; out := out || ' [3 ' || partner_features(a)::text || ']'; end if;
  -- 4. Réglages refusés, mais gardés ; le palier ne s'efface pas quand on change le minimum.
  ok := not set_partner_extras('G-FO', 0, 0, 0) and set_loyalty('G-FO', 0, null, null)->>'reason' = 'plan' and campaign_create('G-FO', 'Autre', today, today + 5, 10, 1000)->>'reason' = 'plan'
    and import_sales('G-FO', today, 'x.csv', '[{"day":"2026-12-01"}]'::jsonb)->>'reason' = 'plan' and set_commission_rules('G-FO', null, null, 500, null, null, null);
  if ok and (select bonus_every = 2 and loyal_days = 90 and tier_clients = 2 and tier_rate = 0.12 and commission_min_cents = 500 from partners where id = a) then pass := pass + 1; else fail := fail + 1; out := out || ' [4 ' || ok || ']'; end if;
  perform set_commission_rules('G-FO', null, null, null, null, null, null);
  -- 5. Passages : pas de bonus ni de palier en pause ; la campagne lancée continue à compter.
  perform record_direct_sale('P-FO', gc, 100000, 3); perform record_direct_sale('P-FO', gc, 100000, 3);
  select * into v from visits where partner_id = a and campaign_id is null order by num desc limit 1;
  if v.bonus_every is null and v.commission_rate = 0.1 and campaign_progress(cid, g) = 6 and (select status from partner_campaigns where id = cid) = 'active' then pass := pass + 1; else fail := fail + 1; out := out || format(' [5 b=%s r=%s n=%s]', v.bonus_every, v.commission_rate, campaign_progress(cid, g)); end if;
  -- 6. Profissional : tout repart avec les anciens réglages.
  perform partner_choose_plan('G-FO', 'profissional'); perform record_direct_sale('P-FO', gc, 100000, 2);
  select * into v from visits where partner_id = a and campaign_id is null order by num desc limit 1;
  if v.bonus_every = 2 and v.commission_rate = 0.12 and v.incentive = 'tier' and feature_open(a, 'exports') and not feature_open(a, 'multisite') then pass := pass + 1; else fail := fail + 1; out := out || format(' [6 b=%s r=%s]', v.bonus_every, v.commission_rate); end if;
  -- 7. Fin de gratuité ce mois-ci, sans offre : palier et bonus tiennent jusqu'à la fin du mois, pas les campagnes.
  perform admin_plan_assign(a, null, null);
  if extract(day from today) > 1 then
    update partners set trial_until = today - 1 where id = a;
    ok := feature_open(a, 'tiers') and feature_open(a, 'bonus') and not feature_open(a, 'campaigns');
  else ok := true; end if;
  if ok then pass := pass + 1; else fail := fail + 1; out := out || ' [7]'; end if;
  -- 8. « Meu plano » ne montre que ce qui existe.
  if not (partner_plans('G-FO')->'plans')::text like '%custom_reports%' and (partner_plans('G-FO')->'plans')::text like '%reconciliation%' then pass := pass + 1; else fail := fail + 1; out := out || ' [8]'; end if;
  raise exception 'RÉSULTATS : % réussi(s), % échec(s).%', pass, fail, case when out = '' then ' Tout est conforme.' else ' Échecs :' || out end;
end $$;
