-- Kombrio · tests de la v164 (097) : équipe, mes lieux, lojas. Transaction annulée à la fin.
do $$
declare
  a uuid := '00000000-0000-4000-8000-0000000007a1'; b uuid := '00000000-0000-4000-8000-0000000007a2'; c uuid := '00000000-0000-4000-8000-0000000007a3'; d uuid := '00000000-0000-4000-8000-0000000007a4';
  g uuid := '00000000-0000-4000-8000-0000000007b1'; r jsonb; e jsonb; ta text; tb text; tx text; sid uuid; gid uuid; ok boolean; n int; pass int := 0; fail int := 0; out text := ''; i int;
begin
  insert into partners (id, city_id, type, name, token, manager_token, commission_rate) values
    (a, 'rio', 'shop', 'EQ A', 'P-EQA', 'G-EQA', 0.1), (b, 'rio', 'shop', 'EQ B', 'P-EQB', 'G-EQB', 0.1), (c, 'rio', 'shop', 'EQ C', 'P-EQC', 'G-EQC', 0.1), (d, 'rio', 'shop', 'EQ D', 'P-EQD', 'G-EQD', 0.1);
  -- 1. Plus de 30 personnes.
  for i in 1..35 loop r := staff_invite('G-EQD', 'P' || i, 'waiter'); end loop;
  if (r->>'ok')::boolean then pass := pass + 1; else fail := fail + 1; out := out || ' [1 ' || r::text || ']'; end if;
  -- 2. Inscription, puis deux établissements sans lien sur le même téléphone : deux lieux, un même téléphone.
  e := staff_invite('G-EQA', 'Ana', 'cashier'); r := staff_enroll(e->>'enroll_token'); ta := r->>'token'; sid := (e->>'id')::uuid;
  e := staff_invite('G-EQD', 'Ana', 'waiter'); r := staff_enroll(e->>'enroll_token'); tx := r->>'token';
  r := staff_places(array[ta, tx, 'S-faux'], ta);
  if jsonb_array_length(r) = 2 and (select count(distinct person_key) = 1 and count(*) = 2 from partner_staff where token in (ta, tx))
    then pass := pass + 1; else fail := fail + 1; out := out || ' [2 ' || r::text || ']'; end if;
  -- 3. Seul le responsável choisit ; une loja hors groupe est refusée.
  r := company_create('G-EQA', 'Grupo EQ'); gid := (r->>'group_id')::uuid;
  update partners set group_id = gid, ownership = 'own' where id in (b, c);
  ok := company_staff('G-EQB') is null and company_staff_set('G-EQB', sid, array[b])->>'reason' = 'owner' and company_staff_set('G-EQA', sid, array[d])->>'reason' = 'shop';
  r := company_staff_set('G-EQA', sid, array[a, b, c]);
  if ok and (r->>'n')::int = 3 and jsonb_array_length(company_staff('G-EQA')->'shops') = 3 and jsonb_array_length(staff_places(array[ta], ta)) = 3
    then pass := pass + 1; else fail := fail + 1; out := out || ' [3 ' || ok || r::text || staff_places(array[ta], ta)::text || ']'; end if;
  -- 4. La clé de la loja B ouvre B (et B seulement) ; le gérant de B voit l'accès donné et ne peut pas changer le téléphone.
  select token into tb from partner_staff where granted_from = sid and partner_id = b;
  ok := (select partner_id = b and kind = 'staff' from partner_access(tb));
  ok := ok and exists (select 1 from jsonb_array_elements(staff_list('G-EQB')) x where (x->>'granted')::boolean and x->>'home' = 'EQ A');
  ok := ok and staff_reinvite('G-EQB', (select id from partner_staff where token = tb))->>'reason' = 'staff';
  if ok then pass := pass + 1; else fail := fail + 1; out := out || ' [4]'; end if;
  -- 5. Le responsável enlève B : B coupée tout de suite, C reste ; B remise : nouvelle clé.
  r := company_staff_set('G-EQA', sid, array[c]);
  ok := (select partner_id is null from partner_access(tb)) and jsonb_array_length(staff_places(array[ta], ta)) = 2;
  r := company_staff_set('G-EQA', sid, array[b, c]);
  if ok and (select token <> tb and revoked_at is null from partner_staff where granted_from = sid and partner_id = b) then pass := pass + 1; else fail := fail + 1; out := out || ' [5]'; end if;
  -- 6. Nouveau téléphone : toutes les clés changent, l'ancien téléphone est coupé partout.
  select token into tb from partner_staff where granted_from = sid and partner_id = b;
  e := staff_reinvite('G-EQA', sid); r := staff_enroll(e->>'enroll_token');
  ok := (select partner_id is null from partner_access(tb)) and (select partner_id is null from partner_access(ta)) and staff_places(array[ta, tb], ta) = '[]'::jsonb;
  ta := r->>'token';
  if ok and jsonb_array_length(staff_places(array[ta], ta)) = 3 then pass := pass + 1; else fail := fail + 1; out := out || ' [6]'; end if;
  -- 7. Pause après 30 jours ; réactivation par le gérant ; une clé en pause ne donne pas les autres lojas.
  update partner_staff set last_seen = now() - interval '31 days' where token = ta;
  r := staff_places(array[ta], ta);
  ok := (select partner_id is null from partner_access(ta)) and jsonb_array_length(r) = 1 and (r->0->>'paused')::boolean
    and staff_reactivate('G-EQB', sid)->>'reason' = 'staff';
  r := staff_reactivate('G-EQA', sid);
  if ok and (r->>'ok')::boolean and (select partner_id = a from partner_access(ta)) then pass := pass + 1; else fail := fail + 1; out := out || ' [7]'; end if;
  -- 8. B quitte le groupe : accès coupé. Retirer la personne dans sa loja : coupée partout.
  update partners set group_id = null where id = b;
  ok := not exists (select 1 from partner_staff where granted_from = sid and partner_id = b and revoked_at is null);
  r := staff_revoke('G-EQA', sid);
  if ok and not exists (select 1 from partner_staff where granted_from = sid and revoked_at is null) then pass := pass + 1; else fail := fail + 1; out := out || ' [8]'; end if;
  -- 9. Alerte interne : même téléphone, deux établissements sans lien en moins de 30 minutes ; une seule par jour.
  e := staff_invite('G-EQC', 'Ana', 'waiter'); r := staff_enroll(e->>'enroll_token'); perform staff_places(array[r->>'token', tx], tx);
  insert into auth.users (id, instance_id, aud, role, email, raw_user_meta_data, created_at, updated_at) values
    (g, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'eq-g@kombrio.test', '{"role":"guide","name":"Guia EQ","city_id":"rio","cpf":"11144477735","pix_key":"eq-g@kombrio.test"}', now(), now());
  update guides set verified_at = now(), status = 'validated', pix_status = 'verified', photo_status = 'validated' where id = g;
  select count(*) into n from alerts where message like 'Équipe : Ana%';
  for i in 1..2 loop
    insert into stays (guide_id, client, people, start_day, end_day, token) values (g, 'EQ', 2, current_date - 1, current_date + 1, 'C-EQ' || i);
    r := record_bill(tx, null, 'C-EQ' || i, null, 2);
    r := record_bill((select token from partner_staff where partner_id = c and name = 'Ana' and revoked_at is null and granted_from is null), null, 'C-EQ' || i, null, 2);
  end loop;
  if (select count(*) from alerts where message like 'Équipe : Ana%' and internal) = n + 1 then pass := pass + 1; else fail := fail + 1; out := out || ' [9 ' || r::text || ']'; end if;
  raise exception 'RÉSULTATS : % réussi(s), % échec(s).%', pass, fail, case when out = '' then ' Tout est conforme.' else ' Échecs :' || out end;
end $$;
