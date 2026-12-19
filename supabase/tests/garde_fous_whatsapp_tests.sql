-- Kombrio · tests du script 157 (garde-fous du numéro Kombrio Reservas, audit du 19/12/2026). À lancer APRÈS le 157.
-- Transaction annulée à la fin : la base n'est pas modifiée (aucun WhatsApp ne part : les appels à la fonction sont annulés aussi).
-- Doit afficher « RÉSULTATS : N réussi(s), 0 échec(s). »
do $$
declare
  g1 uuid := '00000000-0000-4000-8000-0000000157a1';   -- guide vérifié
  g2 uuid := '00000000-0000-4000-8000-0000000157a2';   -- e-mail confirmé seulement (pas encore vérifié par Kombrio)
  g3 uuid := '00000000-0000-4000-8000-0000000157a3';   -- autre guide vérifié
  pa uuid := '00000000-0000-4000-8000-0000000157b1';
  pb uuid := '00000000-0000-4000-8000-0000000157b2';
  pc uuid := '00000000-0000-4000-8000-0000000157b3';
  today date := (now() at time zone 'America/Sao_Paulo')::date;
  s1b uuid; r jsonb; i int; ok1 boolean; ok2 boolean; pass int := 0; fail int := 0; out text := '';
begin
  -- Préparation : 3 guides, 3 restaurants qui prennent les réservations, 4 séjours.
  insert into auth.users (id, instance_id, aud, role, email, raw_user_meta_data, created_at, updated_at) values
    (g1, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'gf-g1@kombrio.test', '{"role":"guide","name":"Guia GF1","city_id":"rio","cpf":"52998224725","pix_key":"gf-g1@kombrio.test"}', now(), now()),
    (g2, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'gf-g2@kombrio.test', '{"role":"guide","name":"Guia GF2","city_id":"rio","cpf":"11144477735","pix_key":"gf-g2@kombrio.test"}', now(), now()),
    (g3, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'gf-g3@kombrio.test', '{"role":"guide","name":"Guia GF3","city_id":"rio","cpf":"39053344705","pix_key":"gf-g3@kombrio.test"}', now(), now());
  update guides set status = 'validated', verified_at = now() where id in (g1, g3);
  update guides set status = 'validated', verified_at = null where id = g2;
  insert into partners (id, city_id, type, name, token, manager_token, commission_rate, report_token, status, booking_mode, booking_phone) values
    (pa, 'rio', 'restaurant', 'GF Resto A', 'P-GFA', 'G-GFA', 0.1, 'R-GFA', 'active', 'optional', '+55 21999990001'),
    (pb, 'rio', 'restaurant', 'GF Resto B', 'P-GFB', 'G-GFB', 0.1, 'R-GFB', 'active', 'optional', '+55 21999990002'),
    (pc, 'rio', 'restaurant', 'GF Resto C', 'P-GFC', 'G-GFC', 0.1, 'R-GFC', 'active', 'optional', '+55 21999990003');
  insert into stays (guide_id, client, people, start_day, end_day, token) values
    (g1, 'Cliente GF1', 2, today, today + 5, 'C-GF1'), (g2, 'Cliente GF2', 2, today, today + 5, 'C-GF2'),
    (g3, 'Cliente GF3', 2, today, today + 5, 'C-GF3');
  insert into stays (guide_id, client, people, start_day, end_day, token) values (g1, 'Cliente GF1 bis', 2, today, today + 5, 'C-GF1B')
    returning id into s1b;

  -- 1. Boutons : le client d'un guide non vérifié ne voit aucun établissement réservable ; celui d'un guide vérifié, oui.
  if stay_bookable('C-GF2') = '[]'::jsonb and stay_bookable('C-GF1') @> jsonb_build_array(jsonb_build_object('id', pa))
  then pass := pass + 1; else fail := fail + 1; out := out || ' [1 boutons]'; end if;

  -- 2. Guide non vérifié : ni réservation ni question (le numéro Kombrio n'écrit pas).
  if reservation_request('C-GF2', pa, today + 1, '20:00', 2)->>'reason' = 'guide'
     and question_ask('C-GF2', pa, 'Vocês têm opção vegetariana?')->>'reason' = 'guide'
     and not exists (select 1 from reservations where guide_id = g2) and not exists (select 1 from partner_questions where guide_id = g2)
  then pass := pass + 1; else fail := fail + 1; out := out || ' [2 non vérifié]'; end if;

  -- 3. Guide vérifié : la réservation et la question passent comme avant.
  if (reservation_request('C-GF1', pa, today + 1, '20:00', 2)->>'ok')::boolean
     and (question_ask('C-GF1', pa, 'Avez-vous un menu végétarien ?', 'fr')->>'ok')::boolean
  then pass := pass + 1; else fail := fail + 1; out := out || ' [3 vérifié]'; end if;

  -- 4. Guide suspendu : plus rien, même avec un séjour ouvert ; réactivé : de nouveau visible.
  update guides set status = 'suspended' where id = g1;
  if reservation_request('C-GF1', pb, today + 1, '20:00', 2)->>'reason' = 'guide'
     and question_ask('C-GF1', pb, 'Ainda tem mesa?')->>'reason' = 'guide' and stay_bookable('C-GF1') = '[]'::jsonb
  then pass := pass + 1; else fail := fail + 1; out := out || ' [4 suspendu]'; end if;
  update guides set status = 'validated' where id = g1;

  -- 5. Plafond par guide : 20 demandes sur 24 h, tous séjours confondus (ici 1 + 19 sur son autre séjour).
  insert into reservations (stay_id, partner_id, guide_id, by_kind, day, at_time, people, status)
    select s1b, pc, g1, 'client', today + 1, '20:00', 2, 'confirmed' from generate_series(1, 19);
  r := reservation_request('C-GF1', pb, today + 2, '20:00', 2);
  if r->>'reason' = 'limit' and not exists (select 1 from reservations where partner_id = pb)
  then pass := pass + 1; else fail := fail + 1; out := out || ' [5 plafond guide ' || coalesce(r::text, '') || ']'; end if;

  -- 6. Plafond par établissement : 15 demandes sur 24 h, tous guides confondus ; un autre établissement reste ouvert.
  insert into reservations (stay_id, partner_id, guide_id, by_kind, day, at_time, people, status)
    select s1b, pb, g1, 'client', today + 2, '21:00', 2, 'confirmed' from generate_series(1, 15);
  if reservation_request('C-GF3', pb, today + 1, '20:00', 2)->>'reason' = 'limit'
     and (reservation_request('C-GF3', pa, today + 1, '20:00', 2)->>'ok')::boolean
  then pass := pass + 1; else fail := fail + 1; out := out || ' [6 plafond établissement]'; end if;

  -- 7. Mêmes plafonds pour les questions (guide : 1 + 19 ; établissement : 15).
  insert into partner_questions (stay_id, partner_id, guide_id, by_kind, question, status)
    select s1b, pc, g1, 'client', 'Pergunta ' || k, 'answered' from generate_series(1, 19) as n(k);
  insert into partner_questions (stay_id, partner_id, guide_id, by_kind, question, status)
    select s1b, pb, g1, 'client', 'Pergunta B ' || k, 'answered' from generate_series(1, 15) as n(k);
  if question_ask('C-GF1', pb, 'Tem estacionamento?')->>'reason' = 'limit'
     and question_ask('C-GF3', pb, 'Tem estacionamento?')->>'reason' = 'limit'
     and (question_ask('C-GF3', pa, 'Tem estacionamento?')->>'ok')::boolean
  then pass := pass + 1; else fail := fail + 1; out := out || ' [7 plafonds questions]'; end if;

  -- 8. Les demandes de plus de 24 h ne comptent plus.
  update reservations set created_at = now() - interval '25 hours' where stay_id = s1b;
  if (reservation_request('C-GF1', pc, today + 3, '20:00', 2)->>'ok')::boolean
  then pass := pass + 1; else fail := fail + 1; out := out || ' [8 fenêtre de 24 h]'; end if;

  -- 9. Démo : la table et les fonctions du numéro inscrit sont fermées au public (clé publique = rôle anon).
  if not has_table_privilege('anon', 'public.demo_whatsapp', 'select') and not has_table_privilege('anon', 'public.demo_whatsapp', 'insert')
     and not has_function_privilege('anon', 'public.demo_wa_register(text,text)', 'execute')
     and not has_function_privilege('anon', 'public.demo_wa_take(text)', 'execute')
     and not has_function_privilege('authenticated', 'public.demo_wa_of(text)', 'execute')
  then pass := pass + 1; else fail := fail + 1; out := out || ' [9 démo fermée]'; end if;

  -- 10. Démo : inscription (refusée si salle ou numéro invalides), lecture du numéro, 20 envois puis plafond.
  ok1 := demo_wa_register('gf-test', '5521999990000');
  ok2 := not demo_wa_register('GF TEST', '5521999990000');
  ok2 := ok2 and not demo_wa_register('gf-test', '+55 21');
  r := demo_wa_take('gf-test');
  if ok1 and ok2 and demo_wa_of('gf-test') = '5521999990000' and r->>'wa' = '5521999990000'
  then pass := pass + 1; else fail := fail + 1; out := out || ' [10 inscription démo]'; end if;
  for i in 2..20 loop r := demo_wa_take('gf-test'); end loop;
  if (r->>'ok')::boolean and demo_wa_take('gf-test')->>'reason' = 'cap'
  then pass := pass + 1; else fail := fail + 1; out := out || ' [11 plafond démo]'; end if;

  -- 12. Nouvelle inscription dans la même salle : nouveau numéro, mais le plafond du jour reste ; le lendemain, il repart.
  perform demo_wa_register('gf-test', '5521999990001');
  if demo_wa_of('gf-test') = '5521999990001' and demo_wa_take('gf-test')->>'reason' = 'cap' then
    update demo_whatsapp set sent_day = today - 1 where room = 'gf-test';
    r := demo_wa_take('gf-test');   -- appel à part : une même instruction verrait encore l'ancien compteur
    if (r->>'ok')::boolean and (select sent_n from demo_whatsapp where room = 'gf-test') = 1
    then pass := pass + 1; else fail := fail + 1; out := out || ' [12 lendemain]'; end if;
  else fail := fail + 1; out := out || ' [12 réinscription]'; end if;

  -- 13. Après 30 jours : numéro inutilisable, puis effacé à la prochaine inscription (dans n'importe quelle salle).
  update demo_whatsapp set wa_at = now() - interval '31 days' where room = 'gf-test';
  if demo_wa_of('gf-test') is null and demo_wa_take('gf-test')->>'reason' = 'no_wa' and demo_wa_take('gf-aucune')->>'reason' = 'no_wa' then
    perform demo_wa_register('gf-test2', '5521999990002');
    if not exists (select 1 from demo_whatsapp where room = 'gf-test') then pass := pass + 1;
    else fail := fail + 1; out := out || ' [13 effacement]'; end if;
  else fail := fail + 1; out := out || ' [13 expiration]'; end if;

  raise exception 'RÉSULTATS : % réussi(s), % échec(s).%', pass, fail, case when out = '' then ' Tout est conforme.' else ' Échecs :' || out end;
end $$;
