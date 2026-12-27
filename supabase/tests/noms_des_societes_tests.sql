-- Kombrio · tests du script 169 : nom entier des sociétés, prénom seulement pour les personnes. Transaction annulée à la fin.
do $$
declare
  admin_id uuid := (select id from profiles where role = 'admin' limit 1);
  ag uuid := '00000000-0000-4000-8000-0000000169a1'; tc uuid := '00000000-0000-4000-8000-0000000169a2';
  g1 uuid := '00000000-0000-4000-8000-0000000169a3'; g2 uuid := '00000000-0000-4000-8000-0000000169a4';
  pa uuid := '00000000-0000-4000-8000-0000000169a5'; ca uuid; u uuid; s uuid; b jsonb; n text;
  today date := (now() at time zone 'America/Sao_Paulo')::date;
  out text := ''; pass int := 0; fail int := 0;
begin
  perform set_config('request.jwt.claims', json_build_object('sub', admin_id, 'role', 'authenticated')::text, true);
  insert into auth.users (id, instance_id, aud, role, email, raw_user_meta_data, created_at, updated_at) values
    (ag, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'ns-ag@kombrio.test', '{"role":"guide","contact_name":"Contato Teste","actor_kind":"agency","name":"Rio Azul Viagens","city_id":"rio","cpf":"52998224725","cnpj":"11444777000161","pix_key":"ns-ag@kombrio.test"}', now(), now()),
    (tc, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'ns-tc@kombrio.test', '{"role":"guide","contact_name":"Contato Teste","actor_kind":"tc","name":"Carioca Tours Teste","city_id":"rio","cpf":"39053344705","cnpj":"11222333000181","pix_key":"ns-tc@kombrio.test"}', now(), now()),
    (g1, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'ns-g1@kombrio.test', '{"role":"guide","name":"Paula Teste Souza","city_id":"rio","cpf":"12345678909","pix_key":"ns-g1@kombrio.test"}', now(), now()),
    (g2, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'ns-g2@kombrio.test', '{"role":"guide","name":"Pedro Teste Lima","city_id":"rio","cpf":"98765432100","pix_key":"ns-g2@kombrio.test"}', now(), now());
  update guides set status = 'validated', pix_status = 'verified', badge_name = null where id in (ag, tc, g1);
  update guides set status = 'validated', pix_status = 'verified', badge_name = 'Pedrinho do Rio' where id = g2;
  update guides set referred_by = g2 where id in (tc, g1);
  insert into partners (id, city_id, type, name, token, manager_token, commission_rate) values (pa, 'rio', 'restaurant', 'Parceiro Ns', 'P-NSA', 'G-NSA', 0.1);
  insert into partner_campaigns (partner_id, title, start_day, end_day, target_clients, bonus_cents, fee_rate) values (pa, 'Campanha Ns', today - 1, today + 1, 500, 10000, 0.1) returning id into ca;
  foreach u in array array[ag, tc, g1, g2] loop
    insert into stays (guide_id, client, people, start_day, end_day, token) values (u, 'Grupo Ns', 2, today, today + 1, 'C-NS' || right(u::text, 2)) returning id into s;
    insert into visits (stay_id, partner_id, guide_id, people, visit_day) values (s, pa, u, 2, today);
  end loop;
  update visits set status = 'declared' where partner_id = pa;

  -- 1. Classement : société = nom entier ; personne = crachá, sinon prénom seulement (jamais le nom de famille).
  b := campaign_board(ca);
  select string_agg(x->>'name', ' | ' order by x->>'name') into n from jsonb_array_elements(b) x;
  if n = 'Carioca Tours Teste | Paula | Pedrinho do Rio | Rio Azul Viagens' then pass := pass + 1; else fail := fail + 1; out := out || ' [1 ' || coalesce(n, b::text) || ']'; end if;
  -- 2. Les chiffres du classement ne changent pas.
  if (select bool_and((x->>'clients')::int = 2) and count(*) = 4 from jsonb_array_elements(b) x) then pass := pass + 1; else fail := fail + 1; out := out || ' [2]'; end if;
  -- 3. Parrainage : société = nom entier ; personne = « Paula T. ».
  select string_agg(label, ' | ' order by label) into n from referral_filleuls(g2);
  if n = 'Carioca Tours Teste | Paula T.' then pass := pass + 1; else fail := fail + 1; out := out || ' [3 ' || coalesce(n, '-') || ']'; end if;
  -- 4. E-mail mensuel sur la clé Pix : « Olá Carioca Tours Teste », « Olá Paula », « Olá Pedrinho » (comme avant pour les personnes).
  perform pix_key_monthly_reminder();
  select string_agg(payload->>'name', ' | ' order by payload->>'name') into n from (select distinct on (to_email) payload from mail_outbox where to_email like 'ns-%@kombrio.test' and payload->>'link' like '%#/conta' order by to_email, created_at desc) m;
  if n = 'Carioca Tours Teste | Paula | Pedrinho | Rio Azul Viagens' then pass := pass + 1; else fail := fail + 1; out := out || ' [4 ' || coalesce(n, '-') || ']'; end if;
  -- 5. Les fonctions internes restent fermées au public.
  if not has_function_privilege('anon', 'public.actor_short_name(text,text,text)', 'execute') and not has_function_privilege('authenticated', 'public.actor_short_name(text,text,text)', 'execute')
     and not has_function_privilege('anon', 'public.campaign_board(uuid)', 'execute') and not has_function_privilege('authenticated', 'public.campaign_board(uuid)', 'execute')
     and not has_function_privilege('authenticated', 'public.referral_filleuls(uuid)', 'execute')
    then pass := pass + 1; else fail := fail + 1; out := out || ' [5 droits]'; end if;
  raise exception 'RÉSULTATS : % réussi(s), % échec(s).%', pass, fail, case when out = '' then ' Tout est conforme.' else ' Échecs :' || out end;
end $$;
