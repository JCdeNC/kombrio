-- Kombrio · script 096 (02/12/2026, v163, décision de JC) : PLUS DE PLAFOND GÉNÉRAL sur les frais de 5 %.
-- Rejouable sans danger. À lancer après le 095.
--   - Guide présent : 5 % de la commission, sans plafond, pour tous les établissements.
--   - Un plafond particulier reste possible sur la fiche d'un établissement (accord) ; ceux qui existent sont gardés.
--   - Les passages déjà déclarés ne changent pas.
alter table admin_settings alter column mode2_fee_cap_cents drop not null, alter column mode2_fee_cap_cents drop default;
do $$ declare old_cap bigint; begin
  select mode2_fee_cap_cents into old_cap from admin_settings where id = 1;
  if old_cap is not null then
    update admin_settings set mode2_fee_cap_cents = null, updated_at = now() where id = 1;
    insert into ledger (actor_kind, event, data) values ('system', 'mode2_fee_defaults_set', jsonb_build_object('from_cap', old_cap, 'cap', null, 'script', '096'));
  end if;
end $$;

do $$ declare src text; a text; b text; begin
  src := pg_get_functiondef('public.mode2_fee(uuid, uuid, bigint, timestamptz)'::regprocedure);
  if src not like '%v163%' then
    a := 'cap := coalesce(p.mode2_fee_cap_cents, s.mode2_fee_cap_cents, 9900);';
    b := 'fee := least(round(coalesce(p_com, 0) * rate)::bigint, greatest(cap - used, 0));';
    if src not like '%' || a || '%' or src not like '%' || b || '%' then raise exception 'mode2_fee : texte attendu introuvable, script arrêté'; end if;
    src := replace(src, a, 'cap := p.mode2_fee_cap_cents;   -- v163 : plafond particulier seulement');
    src := replace(src, b, 'fee := round(coalesce(p_com, 0) * rate)::bigint;
  if cap is not null then fee := least(fee, greatest(cap - used, 0)); end if;');
    execute src;
  end if;
  src := pg_get_functiondef('public.partner_mode2_terms(uuid)'::regprocedure);
  if src not like '%''cap_cents'', p.mode2_fee_cap_cents,%' then
    a := 'coalesce(p.mode2_fee_cap_cents, s.mode2_fee_cap_cents, 9900)';
    b := 'coalesce(s.mode2_fee_cap_cents, 9900)';
    if src not like '%' || a || '%' or src not like '%' || b || '%' then raise exception 'partner_mode2_terms : texte attendu introuvable, script arrêté'; end if;
    execute replace(replace(src, a, 'p.mode2_fee_cap_cents'), b, 'null');
  end if;
  src := pg_get_functiondef('public.admin_set_mode2_defaults(numeric,bigint)'::regprocedure);
  a := 'or p_cap_cents is null or p_cap_cents < 0 then';
  if src like '%' || a || '%' then
    execute replace(replace(src, a, 'then'), 'mode2_fee_cap_cents = p_cap_cents', 'mode2_fee_cap_cents = null');
  end if;
  src := pg_get_functiondef('public.trial_reminder()'::regprocedure);
  if src not like '%v163%' then
    a := 'coalesce(pa.mode2_fee_cap_cents, s.mode2_fee_cap_cents) as cap_c';
    if src not like '%' || a || '%' or src not like '%'' % de la commission, plafonnés à R$ '' || cap || '' par mois pour cet établissement.%'
       or src not like '%'' % da comissão, com teto de R$ '' || cap || '' por mês para este estabelecimento.%' then
      raise exception 'trial_reminder : texte attendu introuvable, script arrêté'; end if;
    src := replace(src, a, 'pa.mode2_fee_cap_cents as cap_c');   -- v163
    src := replace(src, 'cap := replace(to_char(p.cap_c / 100.0, ''FM999990.00''), ''.'', '','');',
      '-- v163 : plafond particulier seulement
    cap := case when p.cap_c is null then '''' when fr then '', plafonnés à R$ '' || replace(to_char(p.cap_c / 100.0, ''FM999990.00''), ''.'', '','') || '' par mois pour cet établissement''
      else '', com teto de R$ '' || replace(to_char(p.cap_c / 100.0, ''FM999990.00''), ''.'', '','') || '' por mês para este estabelecimento'' end;');
    src := replace(src, ''' % de la commission, plafonnés à R$ '' || cap || '' par mois pour cet établissement.', ''' % de la commission'' || cap || ''.');
    src := replace(src, ''' % da comissão, com teto de R$ '' || cap || '' por mês para este estabelecimento.', ''' % da comissão'' || cap || ''.');
    execute src;
  end if;
end $$;
insert into ledger (actor_kind, event, data) select 'system', 'v163_installed', jsonb_build_object('script', '096')
where not exists (select 1 from ledger where event = 'v163_installed');

-- Résultat : trois « oui » ; la 4e ligne compte les plafonds particuliers gardés ; la 5e dit si l'offre est ouverte.
select 'Plus de plafond général' as controle, case when exists (select 1 from admin_settings where id = 1 and mode2_fee_cap_cents is null) then 'oui' else 'NON' end as resultat
union all select 'Calcul et affichage sans plafond', case when pg_get_functiondef('public.mode2_fee(uuid, uuid, bigint, timestamptz)'::regprocedure) not like '%9900%'
  and pg_get_functiondef('public.partner_mode2_terms(uuid)'::regprocedure) not like '%9900%' then 'oui' else 'NON' end
union all select 'Rappel de fin de gratuité adapté', case when pg_get_functiondef('public.trial_reminder()'::regprocedure) like '%v163%' then 'oui' else 'NON' end
union all select 'Plafonds particuliers gardés', count(*)::text from partners where mode2_fee_cap_cents is not null
union all select 'Offre', case when (select trial_open from admin_settings where id = 1) then 'ouverte' else 'fermée' end;
