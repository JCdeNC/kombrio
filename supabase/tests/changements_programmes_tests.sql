-- Kombrio · tests de la v211 (133) : date de changement de la commission. Transaction annulée à la fin (rien ne reste).
do $$
declare admin_id uuid := (select id from profiles where role = 'admin' limit 1); g uuid := '00000000-0000-4000-8000-0000000005a1'; a uuid := '00000000-0000-4000-8000-0000000005b1';
  today date := (now() at time zone 'America/Sao_Paulo')::date; r jsonb; cid uuid; pass int := 0; fail int := 0; out text := ''; n int; ok boolean;
begin
  perform set_config('request.jwt.claims', json_build_object('sub', admin_id, 'role', 'authenticated')::text, true);
  insert into auth.users (id, instance_id, aud, role, email, raw_user_meta_data, created_at, updated_at) values
    (g, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'cp-g@kombrio.test', '{"role":"guide","name":"Guia CP","city_id":"rio","cpf":"52998224725","pix_key":"cp-g@kombrio.test"}', now(), now());
  update guides set verified_at = now(), status = 'validated' where id = g;
  insert into partners (id, city_id, type, name, token, manager_token, commission_rate, report_token) values (a, 'rio', 'boat', 'CP Barco', 'P-CP', 'G-CP', 0.1, 'R-CP');

  -- 1. Aujourd'hui : refusé (l'app applique tout de suite) ; date future : programmé, le taux actuel ne bouge pas.
  r := rule_change_schedule('G-CP', 'taxa', '{"model":"percent","rate":0.12}', today);
  if r->>'reason' = 'today' then pass := pass + 1; else fail := fail + 1; out := out || ' [1 ' || r::text || ']'; end if;
  r := rule_change_schedule('G-CP', 'taxa', '{"model":"percent","rate":0.12}', today + 10); cid := (r->>'id')::uuid;
  if (r->>'ok')::boolean and (select commission_rate from partners where id = a) = 0.1 and jsonb_array_length(rule_changes_list('G-CP')) = 1 then pass := pass + 1; else fail := fail + 1; out := out || ' [2 ' || r::text || ']'; end if;
  -- 2. Règle impossible (33 %) : refusée par l'essai ; rien n'est enregistré, le journal non plus.
  r := rule_change_schedule('G-CP', 'taxa', '{"model":"percent","rate":0.33}', today + 5);
  if r->>'reason' = 'invalid' and jsonb_array_length(rule_changes_list('G-CP')) = 1 and (select commission_rate from partners where id = a) = 0.1 then pass := pass + 1; else fail := fail + 1; out := out || ' [3 ' || r::text || ']'; end if;
  -- 3. Le guide connecté voit l'annonce.
  perform set_config('request.jwt.claims', json_build_object('sub', g, 'role', 'authenticated')::text, true);
  if exists (select 1 from jsonb_array_elements(guide_rule_changes('rio')) x where x->>'partner_id' = a::text and x->>'rate' = '0.12' and x->>'on' = (today + 10)::text) then pass := pass + 1; else fail := fail + 1; out := out || ' [4 guide]'; end if;
  perform set_config('request.jwt.claims', json_build_object('sub', admin_id, 'role', 'authenticated')::text, true);
  -- 4. Annulation puis nouvelle programmation ; à l'échéance, la nuit applique.
  ok := rule_change_cancel('G-CP', cid);
  if ok and jsonb_array_length(rule_changes_list('G-CP')) = 0 then pass := pass + 1; else fail := fail + 1; out := out || ' [5 annulation]'; end if;
  r := rule_change_schedule('G-CP', 'rules', '{"ex":"Foto e vídeo","tc":2,"tr":0.15,"unit":"sales","from":"2026-12-01"}', today + 3);
  update partner_rule_changes set effective_on = today where id = (r->>'id')::uuid;
  n := rule_changes_apply_due();
  if n >= 1 and (select tier_clients = 2 and tier_rate = 0.15 and tier_unit = 'sales' and tier_from = '2026-12-01' and excluded_label = 'Foto e vídeo' from partners where id = a)
     and (select result from partner_rule_changes where id = (r->>'id')::uuid) = 'applied' then pass := pass + 1; else fail := fail + 1; out := out || ' [6 nuit]'; end if;
  -- 5. Mauvais jeton refusé.
  if (rule_change_schedule('G-XX', 'taxa', '{"model":"percent","rate":0.12}', today + 2)->>'ok')::boolean is not true and not rule_change_cancel('G-XX', cid) then pass := pass + 1; else fail := fail + 1; out := out || ' [7 jeton]'; end if;

  raise exception 'RÉSULTATS : % réussi(s), % échec(s).%', pass, fail, case when out = '' then ' Tout est conforme.' else ' Échecs :' || out end;
end $$;
