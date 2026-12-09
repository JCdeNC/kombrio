-- Kombrio · tests du script 140 (D3 : plusieurs passages le même jour). Transaction annulée à la fin (rien ne reste).
-- Doit afficher « RÉSULTATS : 8 réussi(s), 0 échec(s). »
do $$
declare g uuid := '00000000-0000-4000-8000-0000000008a1'; pt uuid := '00000000-0000-4000-8000-0000000008b1';
  today date := (now() at time zone 'America/Sao_Paulo')::date; st uuid; r jsonb; v1 uuid; v2 uuid; v3 uuid; v4 uuid; n int;
  pass int := 0; fail int := 0; out text := '';
begin
  insert into auth.users (id, instance_id, aud, role, email, raw_user_meta_data, created_at, updated_at) values
    (g, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'pd-g@kombrio.test', '{"role":"guide","name":"Guia PD","city_id":"rio","cpf":"52998224725","pix_key":"pd-g@kombrio.test"}', now(), now());
  update guides set verified_at = now(), status = 'validated', pix_status = 'verified', photo_status = 'validated' where id = g;
  insert into partners (id, city_id, type, name, token, manager_token, commission_rate, report_token)
  values (pt, 'rio', 'restaurant', 'PD Resto', 'P-PD1', 'G-PD1', 0.1, 'R-PD1');
  insert into stays (guide_id, client, people, start_day, end_day, token) values (g, 'Familia PD', 2, today, today + 3, 'C-PDT1') returning id into st;

  -- 1. Premier passage (scan du QR).
  r := record_visit('C-PDT1', 'G-PD1');
  v1 := (r->>'visit_id')::uuid;
  if (r->>'ok')::boolean and not (r->>'duplicate')::boolean then pass := pass + 1; else fail := fail + 1; out := out || ' [1 premier] ' || r::text; end if;

  -- 2. Re-scan tout de suite : même passage (doublon évité, comme avant).
  r := record_visit('C-PDT1', 'G-PD1');
  if (r->>'duplicate')::boolean and (r->>'visit_id')::uuid = v1 then pass := pass + 1; else fail := fail + 1; out := out || ' [2 doublon] ' || r::text; end if;

  -- 3. Plus de 3 heures plus tard (le premier est reculé de 6 h) : la caisse est avertie, rien n'est créé.
  update visits set at = now() - interval '6 hours' where id = v1;
  r := record_visit('C-PDT1', 'G-PD1');
  if r->>'reason' = 'same_day' and (r->>'visit_id')::uuid = v1 and r->>'time' ~ '^\d\d:\d\d$' and (r->>'n')::int = 1
  then pass := pass + 1; else fail := fail + 1; out := out || ' [3 avertissement] ' || r::text; end if;

  -- 4. Confirmé : nouveau passage (avant le script 140 : erreur à la caisse).
  r := record_visit('C-PDT1', 'G-PD1', true);
  v2 := (r->>'visit_id')::uuid;
  if (r->>'ok')::boolean and v2 <> v1 then pass := pass + 1; else fail := fail + 1; out := out || ' [4 confirmé] ' || r::text; end if;

  -- 5. Saisie à la caisse (record_bill) avec le QR du client, 4 h après : avertie aussi, puis confirmée.
  update visits set at = now() - interval '5 hours' where id = v2;
  r := record_bill('G-PD1', null, 'C-PDT1', null, null, null, null, null, null, false);
  if r->>'reason' = 'same_day' and (r->>'visit_id')::uuid = v2 and (r->>'n')::int = 2 then pass := pass + 1; else fail := fail + 1; out := out || ' [5 caisse avertie] ' || r::text; end if;
  r := record_bill('G-PD1', null, 'C-PDT1', null, null, null, null, null, null, true);
  v3 := (r->>'visit_id')::uuid;
  if (r->>'ok')::boolean and v3 not in (v1, v2) then pass := pass + 1; else fail := fail + 1; out := out || ' [6 caisse confirmée] ' || r::text; end if;

  -- 7. Pas d'alerte au 3e passage ; alerte interne au 4e.
  if not exists (select 1 from alerts where partner_id = pt) then pass := pass + 1; else fail := fail + 1; out := out || ' [7 alerte trop tôt]'; end if;
  update visits set at = now() - interval '4 hours' where id = v3;   -- heures toutes différentes : « le plus récent » sans ambiguïté
  r := record_visit('C-PDT1', 'G-PD1', true);
  v4 := (r->>'visit_id')::uuid;
  select count(*) into n from visits where stay_id = st and partner_id = pt and visit_day = today and status <> 'cancelled' and parent_visit_id is null;
  if n = 4 and exists (select 1 from alerts where partner_id = pt and visit_id = v4 and topic = 'conduct')
  then pass := pass + 1; else fail := fail + 1; out := out || format(' [8 alerte 4e] n=%s %s', n, r::text); end if;

  raise exception 'RÉSULTATS : % réussi(s), % échec(s).%', pass, fail, case when out = '' then ' Tout est conforme.' else ' Échecs :' || out end;
end $$;
