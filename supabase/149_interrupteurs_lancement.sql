-- 149 · Lancement (accord de JC, 11/12/2026 : « Oui, applique tout ») : les interrupteurs qui bloquaient un vrai établissement.
--   1. Verrou « fonds de tiers » ouvert : vrais Pix des établissements et vrais virements aux guides autorisés.
--   2. Paiement par QR Pix Asaas pour tous les établissements (validé en réel le 07/12).
--   3. Clé Pix de Kombrio pour Rio : la clé CNPJ du compte Asaas (70426203000120) — Pix de secours et abonnements.
--   4. Accompagnement (relances aux nouveaux inscrits) allumé.
-- Relançable sans effet de bord.

do $$
declare s admin_settings; d date := (now() at time zone 'America/Sao_Paulo')::date; old_pay text;
begin
  select * into s from admin_settings where id = 1;
  select pay_to into old_pay from cities where code = 'RIO';
  update admin_settings set
    funds_ok = true, funds_at = coalesce(case when s.funds_ok then s.funds_at end, now()),
    funds_note = coalesce(nullif(s.funds_note, ''), 'Lancement 11/12/2026 (accord de JC)'),
    asaas_charges = true,
    nudges_on = true, nudges_from = coalesce(s.nudges_from, d),
    updated_at = now()
  where id = 1;
  update cities set pay_to = '70426203000120' where code = 'RIO' and pay_to is distinct from '70426203000120';
  if not (s.funds_ok and s.asaas_charges and s.nudges_on) or old_pay is distinct from '70426203000120' then
    insert into ledger (actor_kind, event, data) values ('system', 'launch_switches_on', jsonb_build_object('script', '149',
      'before', jsonb_build_object('funds_ok', s.funds_ok, 'asaas_charges', s.asaas_charges, 'nudges_on', s.nudges_on, 'pay_to', old_pay)));
  end if;
end $$;

insert into ledger (actor_kind, event, data) select 'system', 'script_149_installed', jsonb_build_object('script', '149')
  where not exists (select 1 from ledger where event = 'script_149_installed');

-- Résultat : quatre « oui ».
select 'Fonds de tiers ouverts' as controle, case when (select funds_ok from admin_settings where id = 1) and funds_open() then 'oui' else 'NON' end as resultat
union all select 'QR Asaas pour tous les établissements', case when (select asaas_charges from admin_settings where id = 1) then 'oui' else 'NON' end
union all select 'Clé Pix Kombrio (Rio)', case when (select pay_to from cities where code = 'RIO') = '70426203000120' then 'oui' else 'NON' end
union all select 'Accompagnement allumé', case when (select nudges_on and nudges_from is not null from admin_settings where id = 1) then 'oui' else 'NON' end;
