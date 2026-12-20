-- Essai du script 142 (lecture + annulation) : tout est annulé à la fin (raise), rien ne reste.
-- Réécrit le 20/12/2026 pour tourner sur une base vide : avant, il prenait l'établissement réel « Frankresto » ;
-- il crée maintenant son propre établissement d'essai, avec un virement payé le mois dernier et 0,11 R$ d'INSS.
do $$
declare
  fr uuid := '00000000-0000-4000-8000-0000000014a1';
  g uuid := '00000000-0000-4000-8000-0000000014a2';
  po uuid := '00000000-0000-4000-8000-0000000014a3';
  last_month timestamptz := date_trunc('month', now()) - interval '10 days';
  n_before int; n_after int; msg text := '';
begin
  insert into auth.users (id, instance_id, aud, role, email, raw_user_meta_data, created_at, updated_at)
  values (g, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'inss-essai@kombrio.test',
          '{"role":"guide","name":"Guia INSS","city_id":"rio","cpf":"529.982.247-25"}', now(), now());
  insert into partners (id, city_id, type, name, token, manager_token, commission_rate, is_test)
  values (fr, 'rio', 'restaurant', 'Frankresto Teste', 'P-INSS142', 'G-INSS142', 0.10, true);
  -- Virement payé le mois dernier, avec une ligne CPF (INSS retenu) pour cet établissement (déclencheurs coupés : données posées telles quelles).
  perform set_config('session_replication_role', 'replica', true);
  insert into payouts (id, guide_id, amount_cents, gross_cents, inss_cents, status, paid_at, at)
  values (po, g, 89, 100, 11, 'paid', last_month, last_month);
  insert into payout_lines (payout_id, partner_id, tax_kind, gross_cents, inss_cents, net_cents) values (po, fr, 'cpf', 100, 11, 89);
  perform set_config('session_replication_role', 'origin', true);
  -- 1. Établissement marqué « test » : absent de l'INSS.
  select count(*) into n_before from jsonb_array_elements(inss_todo()) x where (x->>'partner_id')::uuid = fr;
  msg := msg || case when n_before = 0 then 'OK ' else 'ÉCHEC ' end || 'test ignoré dans À faire (' || n_before || ') · ';
  -- 2. Démarqué : il revient (preuve que seul le filtre joue).
  update partners set is_test = false where id = fr;
  select count(*) into n_after from jsonb_array_elements(inss_todo()) x where (x->>'partner_id')::uuid = fr;
  msg := msg || case when n_after = 1 then 'OK ' else 'ÉCHEC ' end || 'démarqué il revient (' || n_after || ')';
  raise exception 'RÉSULTAT : %', msg;   -- annule tout
end $$;
