-- Kombrio · tests de la v166 (099) : les trois offres. Transaction annulée à la fin.
do $$
declare admin_id uuid := (select id from profiles where role = 'admin' limit 1); a uuid := '00000000-0000-4000-8000-0000000005a1'; b uuid := '00000000-0000-4000-8000-0000000005a2';
  gr uuid; r jsonb; ok boolean; n int; pass int := 0; fail int := 0; out text := '';
begin
  perform set_config('request.jwt.claims', json_build_object('sub', admin_id, 'role', 'authenticated')::text, true);
  insert into partners (id, city_id, type, name, token, manager_token, commission_rate) values (a, 'rio', 'shop', 'OF A', 'P-OFA', 'G-OFA', 0.1), (b, 'rio', 'shop', 'OF B', 'P-OFB', 'G-OFB', 0.1);
  insert into partner_groups (name) values ('OF') returning id into gr;
  -- 1. Tarifs de départ : turbo en Essencial, campagnes en Pro, multisite en Business seulement.
  if (select price_cents = 0 and features = array['turbo'] from plans where code = 'essencial') and (select price_cents = 9900 and 'campaigns' = any(features) and not 'multisite' = any(features) from plans where code = 'profissional')
     and (select price_cents = 29900 and included_shops = 5 and extra_shop_cents = 4900 and 'multisite' = any(features) from plans where code = 'business') and partner_plan(a) is null
    then pass := pass + 1; else fail := fail + 1; out := out || ' [1]'; end if;
  -- 2. Offre prise à 99 ; le tarif passe à 129 : elle garde 99 ; la nouvelle paie 129 ; historique gardé.
  r := admin_plan_assign(a, null, 'profissional');
  r := admin_plan_save('profissional', 12900, 1, null, array['turbo', 'campaigns', 'inconnue', 'team']);
  perform admin_plan_assign(b, null, 'profissional');
  if (partner_plan(a)->>'price_cents')::int = 9900 and (partner_plan(b)->>'price_cents')::int = 12900 and (select count(*) from plan_versions where plan = 'profissional') = 2
     and (select features = array['turbo', 'campaigns'] from plans where code = 'profissional') and (admin_plan_save('profissional', 12900, 1, null, array['campaigns', 'turbo'])->>'unchanged')::boolean
    then pass := pass + 1; else fail := fail + 1; out := out || ' [2 ' || coalesce(partner_plan(a)::text, '-') || ']'; end if;
  -- 3. Business : groupe seulement ; la loja propre suit le groupe, la franchise garde la sienne.
  ok := admin_plan_assign(a, null, 'business')->>'reason' = 'group_only';
  perform admin_plan_assign(null, gr, 'business', 25000, 'accord');
  update partners set group_id = gr, ownership = 'own' where id = a; update partners set group_id = gr, ownership = 'franchise' where id = b;
  if ok and partner_plan(a)->>'plan' = 'business' and (partner_plan(a)->>'price_cents')::int = 25000 and partner_plan(b)->>'plan' = 'profissional' then pass := pass + 1; else fail := fail + 1; out := out || ' [3]'; end if;
  -- 4. Changer ou retirer : une seule en cours, l'ancienne fermée.
  perform admin_plan_assign(b, null, 'essencial'); perform admin_plan_assign(b, null, null);
  if partner_plan(b) is null and (select count(*) = 2 and bool_and(ended_at is not null) from plan_subscriptions where partner_id = b) then pass := pass + 1; else fail := fail + 1; out := out || ' [4]'; end if;
  -- 5. Valeurs refusées ; réservé à l'admin.
  ok := admin_plan_save('profissional', -1, 1, null, '{}')->>'reason' = 'value' and admin_plan_assign(a, gr, 'essencial')->>'reason' = 'target' and admin_plan_assign(b, null, 'x')->>'reason' = 'plan';
  perform set_config('request.jwt.claims', '{}', true);
  begin perform admin_plan_save('profissional', 1, 1, null, '{}'); ok := false; exception when others then null; end;
  begin perform admin_plan_assign(b, null, 'essencial'); ok := false; exception when others then null; end;
  if ok then pass := pass + 1; else fail := fail + 1; out := out || ' [5]'; end if;
  raise exception 'RÉSULTATS : % réussi(s), % échec(s).%', pass, fail, case when out = '' then ' Tout est conforme.' else ' Échecs :' || out end;
end $$;
