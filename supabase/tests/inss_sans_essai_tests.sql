-- Essai du script 142 (lecture + annulation) : tout est annulé à la fin (raise), rien ne reste.
do $$
declare fr uuid; n_before int; n_after int; msg text := '';
begin
  select id into fr from partners where name = 'Frankresto' limit 1;
  -- 1. Frankresto marqué « test » : absent de l'INSS.
  select count(*) into n_before from jsonb_array_elements(inss_todo()) x where (x->>'partner_id')::uuid = fr;
  msg := msg || case when n_before = 0 then 'OK ' else 'ÉCHEC ' end || 'test ignoré dans À faire (' || n_before || ') · ';
  -- 2. Démarqué : il revient (preuve que seul le filtre joue).
  update partners set is_test = false where id = fr;
  select count(*) into n_after from jsonb_array_elements(inss_todo()) x where (x->>'partner_id')::uuid = fr;
  msg := msg || case when n_after = 1 then 'OK ' else 'ÉCHEC ' end || 'démarqué il revient (' || n_after || ')';
  raise exception 'RÉSULTAT : %', msg;   -- annule tout
end $$;
