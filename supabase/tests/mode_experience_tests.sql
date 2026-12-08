-- Kombrio · tests de la v213 (134) : mode Expérience. Transaction annulée à la fin (rien ne reste).
do $$
declare admin_id uuid := (select id from profiles where role = 'admin' limit 1); g uuid := '00000000-0000-4000-8000-0000000006a1'; a uuid := '00000000-0000-4000-8000-0000000006b1';
  today date := (now() at time zone 'America/Sao_Paulo')::date; st uuid; v visits; r jsonb; i_fix uuid; i_pct uuid; i_pp uuid; pass int := 0; fail int := 0; out text := ''; n int;
begin
  perform set_config('request.jwt.claims', json_build_object('sub', admin_id, 'role', 'authenticated')::text, true);
  insert into auth.users (id, instance_id, aud, role, email, raw_user_meta_data, created_at, updated_at) values
    (g, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'xp-g@kombrio.test', '{"role":"guide","name":"Guia XP","city_id":"rio","cpf":"52998224725","pix_key":"xp-g@kombrio.test"}', now(), now());
  update guides set verified_at = now(), status = 'validated', pix_status = 'verified', photo_status = 'validated' where id = g;
  insert into partners (id, city_id, type, name, token, manager_token, commission_rate, report_token) values (a, 'rio', 'flight', 'XP Voo', 'P-XP', 'G-XP', 0.1, 'R-XP');
  insert into stays (guide_id, client, people, start_day, end_day, token) values (g, 'Familia XP', 4, today - 6, today, 'C-XPT') returning id into st;

  -- 1. La carte : fixe (Rio2Fly), % avec palier (ROC Sail privé), par adulte / enfant (ROC Sail partagé). Mauvaises saisies refusées.
  i_fix := (partner_item_save('G-XP', '{"grp":"Carioquinha","label":"1 passageiro","rule":"fixed","price_cents":109900,"amount_cents":19900}')->>'id')::uuid;
  i_pct := (partner_item_save('G-XP', '{"grp":"Sunset privativo","rule":"pct","price_cents":250000,"rate":0.10,"tier":true}')->>'id')::uuid;
  i_pp := (partner_item_save('G-XP', '{"grp":"Pôr do sol compartilhado","rule":"pp","price_cents":32000,"child_price_cents":22000,"amount_cents":4800,"child_cents":3300}')->>'id')::uuid;
  if i_fix is not null and i_pct is not null and i_pp is not null and jsonb_array_length(partner_items_list('G-XP')) = 3
     and (partner_item_save('G-XP', '{"grp":"X","rule":"pct","rate":0.9}')->>'ok')::boolean is false
     and (partner_item_save('G-XX', '{"grp":"X","rule":"fixed","amount_cents":100}')->>'ok')::boolean is false then pass := pass + 1; else fail := fail + 1; out := out || ' [1 carte]'; end if;
  -- L'équipe (jeton de caisse) ne voit pas les commissions.
  if (partner_items_list('P-XP')->0->>'amount_cents') is null then pass := pass + 1; else fail := fail + 1; out := out || ' [2 caisse]'; end if;

  -- 2. Fixe : R$ 199 quel que soit le prix ; facture = prix de la carte.
  insert into visits (stay_id, partner_id, guide_id, people, people_served, visit_day) values (st, a, g, 1, 1, today - 6) returning * into v;
  r := declare_experience('G-XP', v.id, i_fix, 1, 0, null, 'client'); select * into v from visits where id = v.id;
  if (r->>'ok')::boolean and v.declared_cents = 19900 and v.invoice_cents = 109900 and v.status = 'declared' and v.item_id = i_fix then pass := pass + 1; else fail := fail + 1; out := out || ' [3 fixe ' || r::text || ']'; end if;
  -- 3. Par adulte et enfant : 3 × 48 + 1 × 33 = 177.
  insert into visits (stay_id, partner_id, guide_id, people, people_served, visit_day) values (st, a, g, 4, 4, today - 5) returning * into v;
  perform declare_experience('G-XP', v.id, i_pp, 3, 1, null, 'client'); select * into v from visits where id = v.id;
  if v.declared_cents = 17700 and v.invoice_cents = 3 * 32000 + 22000 and v.children = 1 then pass := pass + 1; else fail := fail + 1; out := out || format(' [4 pp %s %s]', v.declared_cents, v.invoice_cents); end if;
  -- 4. % avec palier : 10 % les deux premières, 15 % dès la 3e vente de la saison (prix basse saison saisi la 1re fois).
  perform set_commission_rules('G-XP', null, null, null, 2, 0.15, null); perform set_tier_scope('G-XP', 'sales', today - 30);
  insert into visits (stay_id, partner_id, guide_id, people, people_served, visit_day) values (st, a, g, 2, 2, today - 4) returning * into v;
  perform declare_experience('G-XP', v.id, i_pct, 2, 0, 230000, 'client'); select * into v from visits where id = v.id;
  n := v.declared_cents;
  insert into visits (stay_id, partner_id, guide_id, people, people_served, visit_day) values (st, a, g, 2, 2, today - 3) returning * into v;
  perform declare_experience('G-XP', v.id, i_pct, 2, 0, null, 'client');
  insert into visits (stay_id, partner_id, guide_id, people, people_served, visit_day) values (st, a, g, 2, 2, today - 2) returning * into v;
  perform declare_experience('G-XP', v.id, i_pct, 2, 0, null, 'client'); select * into v from visits where id = v.id;
  if n = 23000 and v.declared_cents = 37500 and v.commission_rate = 0.15 then pass := pass + 1; else fail := fail + 1; out := out || format(' [5 palier 1re=%s 3e=%s]', n, v.declared_cents); end if;
  -- 5. « O guia cobrou » : commission 0, statut zero, trace gardée ; deuxième saisie refusée.
  insert into visits (stay_id, partner_id, guide_id, people, people_served, visit_day) values (st, a, g, 1, 1, today - 1) returning * into v;
  perform declare_experience('G-XP', v.id, i_fix, 1, 0, null, 'guide'); select * into v from visits where id = v.id;
  if v.declared_cents = 0 and v.status = 'zero' and v.paid_by = 'guide' and v.item_label like 'Carioquinha%'
     and declare_experience('G-XP', v.id, i_fix, 1, 0, null, 'client')->>'reason' = 'already' then pass := pass + 1; else fail := fail + 1; out := out || ' [6 guia cobrou]'; end if;
  -- 6. Retrait : la carte ne montre plus la sortie ; le guide connecté voit la carte de la ville.
  perform partner_item_remove('G-XP', i_pp);
  if jsonb_array_length(partner_items_list('G-XP')) = 2 then pass := pass + 1; else fail := fail + 1; out := out || ' [7 retrait]'; end if;
  perform set_config('request.jwt.claims', json_build_object('sub', g, 'role', 'authenticated')::text, true);
  if (select count(*) from jsonb_array_elements(guide_partner_items('rio')) x where x->>'partner_id' = a::text) = 2 then pass := pass + 1; else fail := fail + 1; out := out || ' [8 guide]'; end if;

  raise exception 'RÉSULTATS : % réussi(s), % échec(s).%', pass, fail, case when out = '' then ' Tout est conforme.' else ' Échecs :' || out end;
end $$;
