-- Kombrio · tests de la v216 (scripts 137 + 138) : recommandations de qualité. Transaction annulée à la fin (rien ne reste).
-- À lancer après le 137 et le 138. Doit afficher « RÉSULTATS : N réussi(s), 0 échec(s). »
do $$
declare admin_id uuid := (select id from profiles where role = 'admin' limit 1); g uuid := '00000000-0000-4000-8000-0000000007a1';
  today date := (now() at time zone 'America/Sao_Paulo')::date; st uuid; st2 uuid; r jsonb; v visits; ids uuid[] := '{}'; i int; x uuid;
  bar uuid := '00000000-0000-4000-8000-0000000007b9';
  pass int := 0; fail int := 0; out text := ''; n int; old_max int; ok boolean;
begin
  -- Préparation : un guide validé, 6 restaurants et 1 bar à Rio.
  insert into auth.users (id, instance_id, aud, role, email, raw_user_meta_data, created_at, updated_at) values
    (g, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'rc-g@kombrio.test', '{"role":"guide","name":"Guia RC","city_id":"rio","cpf":"52998224725","pix_key":"rc-g@kombrio.test"}', now(), now());
  update guides set verified_at = now(), status = 'validated', pix_status = 'verified', photo_status = 'validated' where id = g;
  for i in 1..6 loop
    x := ('00000000-0000-4000-8000-0000000007b' || i)::uuid; ids := ids || x;
    insert into partners (id, city_id, type, name, token, manager_token, commission_rate, report_token)
    values (x, 'rio', 'restaurant', 'RC Resto ' || i, 'P-RC' || i, 'G-RC' || i, 0.1, 'R-RC' || i);
    insert into guide_favorites (guide_id, partner_id, note, position) values (g, x, 'Mot ' || i, i);
  end loop;
  insert into partners (id, city_id, type, name, token, manager_token, commission_rate, report_token) values (bar, 'rio', 'bar', 'RC Bar', 'P-RCB', 'G-RCB', 0.1, 'R-RCB');
  insert into guide_favorites (guide_id, partner_id, note, position) values (g, bar, 'Caipirinha', 7);

  -- 1. Les 8 catégories et leurs limites de départ.
  if (select count(*) from rec_categories) = 8 and rec_limit_of('restaurants') = 5 and rec_limit_of('jewelry') = 2
     and rec_category_of('boat') = 'activities' and rec_category_of('shop') = 'souvenirs' and rec_category_of('xyz') = 'other'
  then pass := pass + 1; else fail := fail + 1; out := out || ' [1 catégories]'; end if;

  -- 2. Nouveau séjour : pré-rempli avec « Mes lieux », 5 restaurants au plus (le 6e attend) + le bar.
  insert into stays (guide_id, client, people, start_day, end_day, token) values (g, 'Familia RC', 3, today, today + 5, 'C-RCT1') returning id into st;
  if (select count(*) from stay_recommendations where stay_id = st and removed_at is null and category = 'restaurants') = 5
     and exists (select 1 from stay_recommendations where stay_id = st and partner_id = bar and added_by = 'auto')
     and not exists (select 1 from stay_recommendations where stay_id = st and partner_id = ids[6])
  then pass := pass + 1; else fail := fail + 1; out := out || ' [2 pré-remplissage]'; end if;

  -- 3. Le guide (connecté) : le 6e restaurant est refusé (limite), puis accepté après en avoir retiré un.
  perform set_config('request.jwt.claims', json_build_object('sub', g, 'role', 'authenticated')::text, true);
  r := stay_rec_set(st, ids[6], true, null);
  if r->>'reason' = 'limit' and (r->>'max')::int = 5 then pass := pass + 1; else fail := fail + 1; out := out || ' [3 limite]'; end if;
  perform stay_rec_set(st, ids[1], false);
  r := stay_rec_set(st, ids[6], true, 'Peça a moqueca');
  if (r->>'ok')::boolean and (select note from stay_recommendations where stay_id = st and partner_id = ids[6] and removed_at is null) = 'Peça a moqueca'
     and (select removed_at from stay_recommendations where stay_id = st and partner_id = ids[1]) is not null
  then pass := pass + 1; else fail := fail + 1; out := out || ' [4 remplacer]'; end if;

  -- 4. Historique : on peut remettre un lieu retiré (nouvelle ligne), les changements sont comptés.
  perform stay_rec_set(st, ids[6], false);
  perform stay_rec_set(st, ids[1], true);
  if (select count(*) from stay_recommendations where stay_id = st and partner_id = ids[1]) = 2
     and (stay_recs_guide(st)->>'changes')::int = 4 and jsonb_array_length(stay_recs_guide(st)->'recs') = 6
  then pass := pass + 1; else fail := fail + 1; out := out || ' [5 historique]'; end if;

  -- 5. Le séjour d'un autre guide est refusé ; la page du client voit les recommandations actives.
  if stay_recs_guide('00000000-0000-4000-8000-000000000000') is null
     and jsonb_array_length(stay_guide_picks('C-RCT1')) = 6
     and stay_guide_picks('C-RCT1')->0->>'category' = 'restaurants'
  then pass := pass + 1; else fail := fail + 1; out := out || ' [6 page client]'; end if;

  -- 6. Lien public du guide : « Mes lieux » limités (5 restaurants + 1 bar = 6, pas 7).
  if jsonb_array_length(guide_picks_of(g)) = 6 then pass := pass + 1; else fail := fail + 1; out := out || ' [7 lien public]'; end if;

  -- 7. Séjour terminé : plus de changement.
  insert into stays (guide_id, client, people, start_day, end_day, token) values (g, 'Fim RC', 2, today - 5, today - 1, 'C-RCT2') returning id into st2;
  if stay_rec_set(st2, ids[6], true)->>'reason' = 'ended' then pass := pass + 1; else fail := fail + 1; out := out || ' [8 séjour fini]'; end if;

  -- 8. Admin : limite baissée à 3 → rien n'est retiré au séjour en cours, mais on ne peut plus ajouter.
  perform set_config('request.jwt.claims', json_build_object('sub', admin_id, 'role', 'authenticated', 'aal', 'aal2')::text, true);
  old_max := rec_limit_of('restaurants');
  perform admin_set_rec_limit('restaurants', 3);
  perform set_config('request.jwt.claims', json_build_object('sub', g, 'role', 'authenticated')::text, true);
  perform stay_rec_set(st, ids[2], false);
  r := stay_rec_set(st, ids[6], true);
  if r->>'reason' = 'limit' and (select count(*) from stay_recommendations where stay_id = st and category = 'restaurants' and removed_at is null) = 4
  then pass := pass + 1; else fail := fail + 1; out := out || ' [9 limite baissée]'; end if;

  -- 9. Durée du séjour : 14 jours acceptés, 15 refusés.
  begin
    insert into stays (guide_id, client, people, start_day, end_day, token) values (g, 'Longo RC', 2, today, today + 14, 'C-RCT3');
    begin
      insert into stays (guide_id, client, people, start_day, end_day, token) values (g, 'Longo demais', 2, today, today + 15, 'C-RCT4');
      fail := fail + 1; out := out || ' [10 séjour 15 j accepté]';
    exception when others then pass := pass + 1;
    end;
  exception when others then fail := fail + 1; out := out || ' [10 séjour 14 j refusé]';
  end;

  -- 10. Type : le gérant change son type tant que l'Admin n'a pas confirmé ; après, il ne fait que demander.
  -- (appel et vérification dans deux instructions séparées : sinon l'instantané montre l'ancienne valeur)
  ok := partner_set_type('G-RCB', 'show');
  if ok and (select type from partners where id = bar) = 'show' then pass := pass + 1; else fail := fail + 1; out := out || ' [11 type libre]'; end if;
  perform set_config('request.jwt.claims', json_build_object('sub', admin_id, 'role', 'authenticated', 'aal', 'aal2')::text, true);
  perform admin_partner_type(bar, 'bar');
  ok := partner_set_type('G-RCB', 'wellness');
  if not ok and (select type from partners where id = bar) = 'bar'
     and (select type_requested from partners where id = bar) = 'wellness'
     and exists (select 1 from jsonb_array_elements(admin_rec_overview()->'partners') y where y->>'id' = bar::text and y->>'requested' = 'wellness')
  then pass := pass + 1; else fail := fail + 1; out := out || ' [12 type confirmé]'; end if;

  -- 11. Mesure : page ouverte comptée une fois par 30 min ; un passage chez un lieu recommandé est « recommandé ».
  perform stay_track('C-RCT1', 'open'); perform stay_track('C-RCT1', 'open'); perform stay_track('C-RCT1', 'map', ids[3]);
  if (select count(*) from stay_events where stay_id = st and kind = 'open') = 1 and (select count(*) from stay_events where stay_id = st and kind = 'map') = 1
     and not stay_track('C-NAO-EXISTE', 'open')
  then pass := pass + 1; else fail := fail + 1; out := out || ' [13 mesure]'; end if;
  insert into visits (stay_id, partner_id, guide_id, people, people_served, visit_day) values (st, ids[3], g, 3, 3, today) returning * into v;
  if visit_recommended(st, ids[3], now() + interval '1 second') and not visit_recommended(st, ids[2], now() + interval '1 second') then pass := pass + 1; else fail := fail + 1; out := out || ' [14 recommandé]'; end if;

  -- 12. Chiffres : l'établissement voit les siens (gérant seulement), l'Admin voit tout.
  r := partner_reco_stats('G-RC3', to_char(today, 'YYYY-MM'));
  -- recs = séjours du mois où il est recommandé (C-RCT1, C-RCT2 et C-RCT3 sont pré-remplis avec lui) : au moins 1.
  if (r->>'recs')::int >= 1 and (r->>'visits_rec')::int = 1 and (r->>'maps')::int = 1 and partner_reco_stats('P-RC3', to_char(today, 'YYYY-MM')) is null
  then pass := pass + 1; else fail := fail + 1; out := out || ' [15 chiffres établissement]'; end if;
  r := admin_reco_stats(today - 30, today);
  if (r->'totals'->>'visits_rec')::int >= 1 and jsonb_array_length(r->'categories') = 8 and r ? 'partners' and r ? 'guides'
  then pass := pass + 1; else fail := fail + 1; out := out || ' [16 tableau admin]'; end if;
  perform set_config('request.jwt.claims', json_build_object('sub', g, 'role', 'authenticated')::text, true);
  r := guide_reco_stats(to_char(today, 'YYYY-MM'));
  if (r->>'stays')::int >= 1 and (r->>'opened')::int = 1 then pass := pass + 1; else fail := fail + 1; out := out || ' [17 chiffres guide]'; end if;

  raise exception 'RÉSULTATS : % réussi(s), % échec(s).%', pass, fail, case when out = '' then ' Tout est conforme.' else ' Échecs :' || out end;
end $$;
