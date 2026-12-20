-- Kombrio · tests de la v167 (100) : Meu plano. Transaction annulée à la fin.
do $$
declare admin_id uuid := (select id from profiles where role = 'admin' limit 1); a uuid := '00000000-0000-4000-8000-0000000004a1'; b uuid := '00000000-0000-4000-8000-0000000004a2';
  today date := (now() at time zone 'America/Sao_Paulo')::date; gr uuid; r jsonb; ok boolean; n int; pass int := 0; fail int := 0; out text := '';
begin
  -- Test écrit avant le lancement du 11/12 : interrupteurs remis comme avant (scripts 147 et 149), le temps du test.
  update admin_settings set plans_open = false, trial_open = false, late_open = false, asaas_charges = false, nudges_on = false, mode2_fee_rate = 0.05 where id = 1;   -- frais de 5 % avant 146
  perform set_config('request.jwt.claims', json_build_object('sub', admin_id, 'role', 'authenticated')::text, true);
  insert into partners (id, city_id, type, name, token, manager_token, commission_rate, tax_id, manager_email) values
    (a, 'rio', 'shop', 'MP A', 'P-MPA', 'G-MPA', 0.1, '11222333000181', 'mp@kombrio.test'), (b, 'rio', 'shop', 'MP B', 'P-MPB', 'G-MPB', 0.1, null, null);
  -- 1. Fermé : rien à choisir, rien ne change.
  if (partner_plans('G-MPA')->>'open') = 'false' and partner_choose_plan('G-MPA', 'essencial')->>'reason' = 'closed' and not partner_must_choose(a)
    then pass := pass + 1; else fail := fail + 1; out := out || ' [1]'; end if;
  -- 2. Ouvert, offre de 30 jours ouverte : en attente = pas d'écran ; en cours = pas d'écran ; terminée = écran.
  perform admin_set_plans_open(true); perform admin_set_trial(true, 30, 60, 1000);
  ok := not partner_must_choose(a);
  update partners set trial_start = today, trial_until = today + 29 where id = a; ok := ok and not partner_must_choose(a);
  update partners set trial_start = today - 31, trial_until = today - 2 where id = a;
  if ok and partner_must_choose(a) and (partner_plans('G-MPA')->>'must')::boolean and (partner_mode2_terms(a)->'plan'->>'must')::boolean then pass := pass + 1; else fail := fail + 1; out := out || ' [2]'; end if;
  -- 3. L'équipe et la caisse continuent à ouvrir l'app.
  if (select kind = 'counter' from partner_access('P-MPA')) and partner_space('P-MPA') is not null then pass := pass + 1; else fail := fail + 1; out := out || ' [3]'; end if;
  -- 4. Choisir Essencial : plus d'écran, 0 R$ ; monter en Pro : tout de suite, payé dès aujourd'hui.
  r := partner_choose_plan('G-MPA', 'essencial'); ok := r->>'when' = 'now' and not partner_must_choose(a) and (partner_plan(a)->>'price_cents')::int = 0;
  r := partner_choose_plan('G-MPA', 'profissional');
  if ok and r->>'when' = 'now' and (r->>'billing_from')::date = today and partner_plan(a)->>'plan' = 'profissional' then pass := pass + 1; else fail := fail + 1; out := out || ' [4 ' || r::text || ']'; end if;
  -- 5. Choisi pendant les 30 jours : payé seulement après.
  update partners set trial_start = today - 5, trial_until = today + 24 where id = b;
  r := partner_choose_plan('G-MPB', 'profissional');
  if (r->>'billing_from')::date = today + 25 then pass := pass + 1; else fail := fail + 1; out := out || ' [5 ' || r::text || ']'; end if;
  -- 6. Descendre : à la fin du mois ; rechoisir l'offre actuelle annule ; appliqué le jour venu.
  r := partner_choose_plan('G-MPA', 'essencial'); ok := r->>'when' = 'later' and partner_plan(a)->>'plan' = 'profissional' and partner_plans('G-MPA')->'current'->>'next_plan' = 'essencial';
  r := partner_choose_plan('G-MPA', 'profissional'); ok := ok and r->>'when' = 'kept' and partner_plans('G-MPA')->'current'->>'next_on' is null;
  perform partner_choose_plan('G-MPA', 'essencial'); update plan_subscriptions set next_on = today where partner_id = a and ended_at is null;
  n := plan_apply_due();
  if ok and n = 1 and partner_plan(a)->>'plan' = 'essencial' then pass := pass + 1; else fail := fail + 1; out := out || ' [6]'; end if;
  -- 7. Business : seulement le responsável ; remplace les offres des lojas ; une autre loja ne peut pas changer ; quitter = fin du mois, puis chaque loja choisit.
  ok := partner_choose_plan('G-MPA', 'business')->>'reason' = 'group';
  r := company_create('G-MPA', 'MP'); gr := (r->>'group_id')::uuid; update partners set group_id = gr, ownership = 'own' where id = b;
  ok := ok and partner_choose_plan('G-MPB', 'business')->>'reason' = 'group';
  r := partner_choose_plan('G-MPA', 'business');
  ok := ok and r->>'when' = 'now' and partner_plan(b)->>'plan' = 'business' and not exists (select 1 from plan_subscriptions where partner_id in (a, b) and ended_at is null)
    and partner_choose_plan('G-MPB', 'essencial')->>'reason' = 'owner' and (partner_plans('G-MPA')->'group'->>'shops')::int = 2;
  r := partner_choose_plan('G-MPA', 'essencial'); ok := ok and r->>'when' = 'later';
  update plan_subscriptions set next_on = today where group_id = gr and ended_at is null; perform plan_apply_due();
  if ok and partner_plan(a) is null and partner_must_choose(a) then pass := pass + 1; else fail := fail + 1; out := out || ' [7 ' || r::text || ']'; end if;
  -- 8. Ouverture réservée à l'admin ; rappel avec l'invitation à choisir.
  update partners set trial_until = today + 3, group_id = null where id = a; perform trial_reminder();
  ok := exists (select 1 from mail_outbox where payload->>'trial_partner' = a::text and payload->>'body' like '%Meu plano%');
  perform set_config('request.jwt.claims', '{}', true);
  begin perform admin_set_plans_open(false); ok := false; exception when others then null; end;
  if ok then pass := pass + 1; else fail := fail + 1; out := out || ' [8]'; end if;
  raise exception 'RÉSULTATS : % réussi(s), % échec(s).%', pass, fail, case when out = '' then ' Tout est conforme.' else ' Échecs :' || out end;
end $$;
