-- Kombrio · test de la durée maximale d'un séjour (K-15). Transaction annulée à la fin : la base n'est pas modifiée.
-- Mis à jour le 20/12/2026 : depuis 137 (v216), la durée maximale est un réglage de l'Admin (stay_max_days(), 14 jours
-- par défaut) contrôlé par un déclencheur (erreur « stay_too_long »), et non plus la contrainte fixe de 7 jours de 014.
do $$
declare g uuid := '00000000-0000-4000-8000-0000000000e1'; today date := current_date; mx int := stay_max_days();
        pass int := 0; fail int := 0; out text := '';
begin
  insert into auth.users (id, instance_id, aud, role, email, raw_user_meta_data, created_at, updated_at)
  values (g, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'test-duree@kombrio.test',
          '{"role":"guide","name":"Guia Duree","city_id":"rio"}', now(), now());
  update guides set status = 'validated' where id = g;
  -- 1. Séjour de la durée maximale : accepté.
  begin insert into stays (guide_id, client, people, start_day, end_day, token) values (g, 'Duração máxima', 2, today, today + mx, 'C-DURMAX');
    pass := pass + 1; exception when others then fail := fail + 1; out := out || format(' [1 %s jours refusé : %s] ', mx, sqlerrm); end;
  -- 2. Un jour de plus : refusé.
  begin insert into stays (guide_id, client, people, start_day, end_day, token) values (g, 'Um dia a mais', 2, today, today + mx + 1, 'C-DURMAX1');
    fail := fail + 1; out := out || ' [2 un jour de trop accepté] ';
  exception when others then if sqlerrm like 'stay_too_long%' then pass := pass + 1; else fail := fail + 1; out := out || ' [2 ' || sqlerrm || '] '; end if; end;
  -- 3. Allonger un séjour existant au-delà : refusé.
  begin update stays set end_day = start_day + mx + 10 where token = 'C-DURMAX';
    fail := fail + 1; out := out || ' [3 allongement accepté] ';
  exception when others then if sqlerrm like 'stay_too_long%' then pass := pass + 1; else fail := fail + 1; out := out || ' [3 ' || sqlerrm || '] '; end if; end;
  raise exception 'RÉSULTATS : % réussi(s), % échec(s).%', pass, fail, case when out = '' then ' Tout est conforme.' else ' Échecs :' || out end;
end $$;
