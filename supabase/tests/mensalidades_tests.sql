-- Kombrio · tests de la v169 (102) : abonnement par Pix séparé. Transaction annulée à la fin.
do $$
declare admin_id uuid := (select id from profiles where role = 'admin' limit 1); a uuid := '00000000-0000-4000-8000-0000000002b1'; b uuid := '00000000-0000-4000-8000-0000000002b2'; g uuid := '00000000-0000-4000-8000-0000000002a1';
  today date := (now() at time zone 'America/Sao_Paulo')::date; m date := date_trunc('month', today)::date; nd int; left_d int; exp bigint; r jsonb; i plan_invoices; i2 plan_invoices; gr uuid; ok boolean; n int; v visits; x jsonb; pass int := 0; fail int := 0; out text := '';
  rc jsonb := jsonb_build_object('name', 'r.jpg', 'type', 'image/jpeg', 'data', 'data:image/jpeg;base64,' || md5(random()::text)); rc2 jsonb := jsonb_build_object('name', 'r2.jpg', 'type', 'image/jpeg', 'data', 'data:image/jpeg;base64,' || md5(random()::text));
begin
  -- Test écrit avant le lancement du 11/12 : interrupteurs remis comme avant (scripts 147 et 149), le temps du test.
  update admin_settings set plans_open = false, trial_open = false, late_open = false, asaas_charges = false, nudges_on = false, mode2_fee_rate = 0.05 where id = 1;   -- frais de 5 % avant 146
  -- Ce test ne porte pas sur la photo du guide (obligatoire depuis le 09/12, script 077) : règle coupée le temps du test.
  update referral_settings set photo_rule_from = null where id = 1;
  nd := extract(day from (m + interval '1 month - 1 day'))::int; left_d := nd - extract(day from today)::int + 1;
  perform set_config('request.jwt.claims', json_build_object('sub', admin_id, 'role', 'authenticated')::text, true);
  update acc_settings set start_date = m - 40 where id = 1;
  insert into partners (id, city_id, type, name, token, manager_token, commission_rate, manager_email) values (a, 'rio', 'shop', 'ME A', 'P-MEA', 'G-MEA', 0.1, 'me@kombrio.test'), (b, 'rio', 'shop', 'ME B', 'P-MEB', 'G-MEB', 0.1, null);
  -- 1. Fermé : aucune mensualité.
  perform admin_plan_assign(a, null, 'profissional'); n := plan_invoice_run(null);
  if n = 0 then pass := pass + 1; else fail := fail + 1; out := out || ' [1]'; end if;
  perform admin_plan_assign(a, null, null); perform admin_set_plans_open(true); update partners set trial_until = today - 1, trial_start = today - 30 where id in (a, b);
  -- 2. Essencial : rien à payer. Profissional choisi aujourd'hui : prorata, une seule fois.
  perform partner_choose_plan('G-MEA', 'essencial'); ok := partner_invoices('G-MEA') = '[]'::jsonb;
  perform partner_choose_plan('G-MEA', 'profissional'); perform plan_invoice_run(null); perform plan_invoice_run(null);
  exp := case when extract(day from today) = 1 then 9900 else round(9900::numeric * left_d / nd) end;
  select * into i from plan_invoices where payer_id = a;
  if ok and (select count(*) = 1 from plan_invoices where payer_id = a) and i.amount_cents = exp and i.due_on >= today + 7 and i.status = 'open' then pass := pass + 1; else fail := fail + 1; out := out || format(' [2 %s/%s]', i.amount_cents, exp); end if;
  -- 3. Envoi du reçu ; le même reçu est refusé pour une commission, et inversement ; montant faux refusé ; confirmation.
  insert into auth.users (id, instance_id, aud, role, email, raw_user_meta_data, created_at, updated_at) values (g, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'me-g@kombrio.test', '{"role":"guide","name":"Guia ME","city_id":"rio","cpf":"11144477735","pix_key":"me-g@kombrio.test"}', now(), now());
  update guides set verified_at = now(), status = 'validated', pix_status = 'verified', photo_status = 'validated' where id = g;
  perform record_direct_sale('P-MEA', (select code from guides where id = g), 100000, 1); select * into v from visits where partner_id = a;
  if v.status = 'visited' then perform declare_visit('G-MEA', v.id, 100000, null, false, null, null, null); end if;
  r := partner_invoice_submit('G-MEA', i.id, 'E2E-ME-1', rc); ok := (r->>'ok')::boolean;
  ok := ok and submit_payment('G-MEA', array[v.id], 'pix', 'E2E-ME-9', rc)->>'reason' = 'duplicate';
  r := submit_payment('G-MEA', array[v.id], 'pix', 'E2E-ME-2', rc2); ok := ok and (r->>'ok')::boolean and (r->>'cents')::bigint = 10500;   -- l'abonnement n'entre pas dans le Pix des commissions
  ok := ok and partner_invoice_submit('G-MEB', i.id, null, rc2)->>'reason' = 'visits';
  ok := ok and admin_invoice_decide(i.id, 'paid', i.amount_cents - 1)->>'reason' = 'mismatch' and (admin_invoice_decide(i.id, 'paid', i.amount_cents)->>'ok')::boolean;
  if ok and (select status = 'paid' and received_cents = amount_cents from plan_invoices where id = i.id) then pass := pass + 1; else fail := fail + 1; out := out || ' [3 ' || r::text || ']'; end if;
  -- 4. Comptabilité : créance et recette « assinaturas », puis banque ; équilibré ; distinct des commissions.
  x := acc_sync_run();
  if (select sum(l.amount_cents) from acc_lines l join acc_entries e on e.id = l.entry_id where e.source = 'plan_rev' and e.source_id = i.id::text and l.account = '3.1.1.03') = -exp
     and (select sum(l.amount_cents) from acc_lines l join acc_entries e on e.id = l.entry_id where e.source = 'plan_pay' and e.source_id = i.id::text and l.account = '1.1.1.01') = exp
     and (select coalesce(sum(l.amount_cents), 0) from acc_lines l join acc_entries e on e.id = l.entry_id where e.source_id = i.id::text and l.account = '1.1.2.03') = 0
     and not exists (select 1 from acc_lines group by entry_id having sum(amount_cents) <> 0) then pass := pass + 1; else fail := fail + 1; out := out || ' [4 ' || x::text || ']'; end if;
  -- 5. Refus avec motif : redevient à payer ; annulation : contre-écriture en comptabilité.
  perform partner_choose_plan('G-MEB', 'profissional'); select * into i2 from plan_invoices where payer_id = b;
  perform acc_sync_run();
  r := partner_invoice_submit('G-MEB', i2.id, null, jsonb_build_object('data', 'data:x' || md5(random()::text)));
  ok := admin_invoice_decide(i2.id, 'reject')->>'reason' = 'motif' and (admin_invoice_decide(i2.id, 'reject', null, 'ilegível')->>'ok')::boolean;
  ok := ok and (select status = 'open' and note = 'ilegível' from plan_invoices where id = i2.id);
  -- 6 (avant annulation). Impayé : pause à 7 jours après l'échéance, commissions intactes ; payé : tout revient.
  ok := ok and feature_open(b, 'campaigns');
  update plan_invoices set due_on = today - 4 where id = i2.id; perform plan_invoice_reminders(); perform plan_invoice_reminders();
  ok := ok and feature_open(b, 'campaigns') and (select count(*) = 1 from mail_outbox where payload->>'plan_key' = i2.id || '|r3');
  update plan_invoices set due_on = today - 8 where id = i2.id; perform plan_invoice_reminders();
  ok := ok and not feature_open(b, 'campaigns') and feature_open(b, 'turbo') and (record_direct_sale('P-MEB', (select code from guides where id = g), 50000, 1)->>'reason') is distinct from 'partner'
    and exists (select 1 from mail_outbox where payload->>'plan_key' = i2.id || '|pause') and partner_late_days(b) <= 0;
  if ok then pass := pass + 1; else fail := fail + 1; out := out || ' [5]'; end if;
  r := admin_invoice_decide(i2.id, 'cancel', null, 'geste'); perform acc_sync_run();
  if feature_open(b, 'campaigns') and (select coalesce(sum(l.amount_cents), 0) = 0 from acc_lines l join acc_entries e on e.id = l.entry_id where e.source_id = i2.id::text and l.account = '3.1.1.03') then pass := pass + 1; else fail := fail + 1; out := out || ' [6]'; end if;
  -- 7. Business en cours de mois : la différence seulement, 7 lojas = 299 + 2 × 49 ; les lojas ne paient plus la leur.
  r := company_create('G-MEA', 'ME'); gr := (r->>'group_id')::uuid; update partners set group_id = gr, ownership = 'own' where id = b;
  for n in 1..5 loop insert into partners (city_id, type, name, token, manager_token, commission_rate, group_id, ownership) values ('rio', 'shop', 'ME X' || n, 'P-MEX' || n, 'G-MEX' || n, 0.1, gr, 'own'); end loop;
  perform partner_choose_plan('G-MEA', 'business');
  select * into i2 from plan_invoices where group_id = gr;
  exp := case when extract(day from today) = 1 then 39700 else round(39700::numeric * left_d / nd) end - round(9900::numeric * left_d / nd);
  if i2.amount_cents = exp and i2.payer_id = a and (i2.detail->>'month_total')::int = 39700 and (select count(*) = 1 from plan_invoices where group_id = gr) then pass := pass + 1; else fail := fail + 1; out := out || format(' [7 %s/%s]', i2.amount_cents, exp); end if;
  -- 8. Réservé à l'admin ; un partenaire ne voit que les siennes.
  ok := jsonb_array_length(partner_invoices('G-MEA')) = 2 and partner_invoices('G-MEB') = '[]'::jsonb;
  perform set_config('request.jwt.claims', '{}', true);
  begin perform admin_invoice_decide(i2.id, 'paid', i2.amount_cents); ok := false; exception when others then null; end;
  if ok then pass := pass + 1; else fail := fail + 1; out := out || ' [8]'; end if;
  raise exception 'RÉSULTATS : % réussi(s), % échec(s).%', pass, fail, case when out = '' then ' Tout est conforme.' else ' Échecs :' || out end;
end $$;
