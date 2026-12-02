-- Kombrio · script 095 (02/12/2026, v161, décision de JC) : les 30 jours sans frais partent de la 1re commission AVEC GUIDE PRÉSENT.
-- Rejouable sans danger. À lancer après le 094. Un client seul avec son QR (80/20), une agence ou une TC ne lance plus la période.
do $$ declare src text; a text := 'if tg_op = ''UPDATE'' and old.status = ''declared'' and old.declared_cents is not distinct from new.declared_cents then return new; end if;';
begin
  src := pg_get_functiondef('public.visit_trial_start()'::regprocedure);
  if src like '%v161%' then return; end if;
  if src not like '%' || a || '%' then raise exception 'visit_trial_start : texte attendu introuvable, script arrêté'; end if;
  execute replace(src, a, 'if tg_op = ''UPDATE'' and old.status = ''declared'' and old.declared_cents is not distinct from new.declared_cents
     and old.mode is not distinct from new.mode and old.guide_present is not distinct from new.guide_present then return new; end if;
  -- v161 : seulement avec guide présent (jamais un client seul, une agence ou une TC).
  if new.mode <> 2 and not coalesce(new.guide_present, false) then return new; end if;
  if coalesce(new.actor_role, '''') in (''tc'', ''agency'') or (select coalesce(actor_kind, ''guide'') from guides where id = new.guide_id) <> ''guide'' then return new; end if;');
end $$;
insert into ledger (actor_kind, event, data) select 'system', 'v161_installed', jsonb_build_object('script', '095')
where not exists (select 1 from ledger where event = 'v161_installed');
-- Résultat : « oui », et l'offre reste comme elle était.
select 'Départ à la 1re commission avec guide présent' as controle,
       case when pg_get_functiondef('public.visit_trial_start()'::regprocedure) like '%v161%' then 'oui' else 'NON' end as resultat
union all select 'Offre', case when (select trial_open from admin_settings where id = 1) then 'ouverte' else 'fermée' end;
