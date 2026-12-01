-- Kombrio · script 091 (01/12/2026, v157, décision de JC sur la G-3) : FRAIS DU MODE « GUIDE PRÉSENT » RÉGLABLES.
-- Rejouable sans danger : on peut le lancer deux fois, le résultat est le même.
--
--   Avant : chaque établissement avait son propre taux et son plafond (3 % et R$ 99 par mois, écrits sur sa fiche à la création).
--           Changer la valeur pour tout le monde obligeait à modifier chaque fiche.
--   Après : - une VALEUR GÉNÉRALE dans Admin › Partenaires (admin_settings.mode2_fee_rate / mode2_fee_cap_cents), 3 % et R$ 99 au départ ;
--           - sur la fiche d'un établissement, une VALEUR PROPRE FACULTATIVE (taux, plafond, ou les deux) ; vide = valeur générale ;
--           - l'établissement voit dans son espace les conditions qui s'appliquent à lui (générales ou convenues avec lui) ;
--           - rien ne change pour les passages déjà enregistrés (le taux est gardé sur chaque passage, visits.fee_rate).
--   Reprise des fiches existantes : une fiche restée à 3 % / R$ 99 (valeurs d'origine) suit désormais la valeur générale ;
--   une fiche modifiée à la main garde sa valeur propre (liste dans le journal).

-- 1. Valeur générale ------------------------------------------------------------------------------------------------------
alter table admin_settings add column if not exists mode2_fee_rate numeric not null default 0.03;
alter table admin_settings add column if not exists mode2_fee_cap_cents bigint not null default 9900;
alter table admin_settings drop constraint if exists admin_settings_mode2_fee_chk;
alter table admin_settings add constraint admin_settings_mode2_fee_chk
  check (mode2_fee_rate >= 0 and mode2_fee_rate <= 0.5 and mode2_fee_cap_cents >= 0);

-- 2. Valeur propre facultative sur la fiche de l'établissement (une seule fois : tant que la colonne est encore obligatoire)
do $$
declare kept jsonb;
begin
  if exists (select 1 from pg_attribute where attrelid = 'public.partners'::regclass and attname = 'mode2_fee_rate' and attnotnull) then
    select coalesce(jsonb_agg(jsonb_build_object('partner', id, 'name', name, 'rate', mode2_fee_rate, 'cap', mode2_fee_cap_cents)), '[]'::jsonb)
    into kept from partners where mode2_fee_rate <> 0.03 or mode2_fee_cap_cents <> 9900;
    alter table partners alter column mode2_fee_rate drop not null, alter column mode2_fee_rate drop default;
    alter table partners alter column mode2_fee_cap_cents drop not null, alter column mode2_fee_cap_cents drop default;
    update partners set mode2_fee_rate = null where mode2_fee_rate = 0.03;
    update partners set mode2_fee_cap_cents = null where mode2_fee_cap_cents = 9900;
    insert into ledger (actor_kind, event, data)
    values ('system', 'mode2_fee_defaults_migrated', jsonb_build_object('own_values_kept', kept));
  end if;
end $$;

-- 3. Conditions qui s'appliquent à un établissement ------------------------------------------------------------------------
create or replace function public.partner_mode2_terms(p_partner uuid) returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
    'rate', coalesce(p.mode2_fee_rate, s.mode2_fee_rate, 0.03),
    'cap_cents', coalesce(p.mode2_fee_cap_cents, s.mode2_fee_cap_cents, 9900),
    'rate_own', p.mode2_fee_rate is not null, 'cap_own', p.mode2_fee_cap_cents is not null,
    'general_rate', coalesce(s.mode2_fee_rate, 0.03), 'general_cap_cents', coalesce(s.mode2_fee_cap_cents, 9900))
  from partners p left join admin_settings s on s.id = 1
  where p.id = p_partner
$$;
revoke execute on function public.partner_mode2_terms(uuid) from public, anon, authenticated;

-- 4. Calcul des frais d'un passage « guide présent » : valeur propre, sinon valeur générale ---------------------------------
create or replace function public.mode2_fee(p_partner uuid, p_visit uuid, p_com bigint, p_at timestamptz, out rate numeric, out fee bigint)
language plpgsql stable security definer set search_path = public as $$
declare p partners; tz text; used bigint; cap bigint; s admin_settings;
begin
  select * into p from partners where id = p_partner;
  select * into s from admin_settings where id = 1;
  select c.timezone into tz from cities c where c.id = p.city_id;
  rate := coalesce(p.mode2_fee_rate, s.mode2_fee_rate, 0.03);
  cap := coalesce(p.mode2_fee_cap_cents, s.mode2_fee_cap_cents, 9900);
  select coalesce(sum(v.fee_cents), 0) into used from visits v
  where v.partner_id = p_partner and v.mode = 2 and v.id <> p_visit and v.status <> 'cancelled' and v.campaign_id is null
    and date_trunc('month', v.at at time zone tz) = date_trunc('month', p_at at time zone tz);
  fee := least(round(coalesce(p_com, 0) * rate)::bigint, greatest(cap - used, 0));
end $$;
revoke execute on function public.mode2_fee(uuid, uuid, bigint, timestamptz) from public, anon, authenticated;

-- 5. Valeur générale réglée par l'admin -----------------------------------------------------------------------------------
create or replace function public.admin_set_mode2_defaults(p_rate numeric, p_cap_cents bigint) returns boolean
language plpgsql security definer set search_path = public as $$
declare old admin_settings;
begin
  if not is_admin() then raise exception 'réservé à l''administrateur'; end if;
  if p_rate is null or p_rate < 0 or p_rate > 0.5 or p_cap_cents is null or p_cap_cents < 0 then return false; end if;
  select * into old from admin_settings where id = 1;
  update admin_settings set mode2_fee_rate = p_rate, mode2_fee_cap_cents = p_cap_cents, updated_at = now() where id = 1;
  perform log_event('admin', 'mode2_fee_defaults_set', null, null, null, jsonb_build_object(
    'from_rate', old.mode2_fee_rate, 'from_cap', old.mode2_fee_cap_cents, 'rate', p_rate, 'cap', p_cap_cents));
  return true;
end $$;
revoke execute on function public.admin_set_mode2_defaults(numeric, bigint) from public, anon;
grant execute on function public.admin_set_mode2_defaults(numeric, bigint) to authenticated;

-- 6. Espace de l'établissement : les conditions qui s'appliquent (gérant et caisse, pas l'équipe) -------------------------
do $$ declare src text; begin
  select pg_get_functiondef('public.partner_space(text)'::regprocedure) into src;
  if src like '%''mode2_terms''%' then return; end if;   -- déjà fait
  if (length(src) - length(replace(src, '''city'', to_jsonb(c),', ''))) / length('''city'', to_jsonb(c),') <> 1 then
    raise exception 'partner_space : texte attendu introuvable, script arrêté';
  end if;
  src := replace(src, '''city'', to_jsonb(c),',
    '''mode2_terms'', case when a.kind <> ''staff'' then partner_mode2_terms(p.id) end,   -- v157
    ''city'', to_jsonb(c),');
  execute src;
end $$;

-- Trace dans le journal --------------------------------------------------------------------------------------------------
insert into ledger (actor_kind, event, data)
values ('system', 'v157_installed', jsonb_build_object('script', '091', 'fixes', jsonb_build_array('frais du mode 2 : valeur générale + valeur propre facultative')));

-- Résultat : les trois lignes doivent dire « oui ».
select 'Valeur générale des frais (Admin › Partenaires)' as controle,
       case when exists (select 1 from information_schema.columns where table_name = 'admin_settings' and column_name = 'mode2_fee_cap_cents')
            then 'oui' else 'NON' end as resultat
union all
select 'Valeur propre facultative sur la fiche',
       case when not exists (select 1 from pg_attribute where attrelid = 'public.partners'::regclass and attname = 'mode2_fee_rate' and attnotnull)
             and pg_get_functiondef('public.mode2_fee(uuid, uuid, bigint, timestamptz)'::regprocedure) like '%coalesce(p.mode2_fee_rate, s.mode2_fee_rate%'
            then 'oui' else 'NON' end
union all
select 'Conditions visibles dans l''espace de l''établissement',
       case when pg_get_functiondef('public.partner_space(text)'::regprocedure) like '%''mode2_terms''%' then 'oui' else 'NON' end;
