-- Kombrio · script 092 (01/12/2026, v158, décision de JC sur la G-3) : DÉPART D'UN GUIDE (« encerrar a conta »).
-- Rejouable sans danger : on peut le lancer deux fois, le résultat est le même.
--
--   Qui : le guide lui-même (Conta › « Encerrar minha conta », double confirmation) ou l'admin (Guides, motif obligatoire).
--   Effet : - statut « closed » (nouveau), date, auteur et motif gardés sur la fiche ;
--           - la PHOTO est effacée (elle est dans la fiche : guides.photo) avec son statut, son motif et ses dates ;
--           - le crachá et le lien du catalogue du guide ne marchent plus (jetons effacés) ;
--           - plus aucune nouvelle visite, ni « guide présent », ni nouveau client (tout le reste de l'app exige « validated ») ;
--           - l'historique d'argent est GARDÉ (passages, virements, retenues INSS/IRRF, journal : obligation de 5 ans), avec le
--             nom, le CPF/CNPJ et la clé Pix, nécessaires aux commissions encore dues et aux déclarations ;
--           - les commissions déjà dues restent payées par les virements habituels (G-3 art. 10) ;
--           - le guide disparaît des listes de l'admin (sauf « Guides partis ») ; il peut encore se connecter pour voir son
--             extrait et ses virements, rien d'autre.
--   Refusé tant qu'un virement est EN COURS pour ce guide (le payer, ou l'annuler s'il n'est pas parti chez Inter).
--   La photo disparaît aussi des sauvegardes de nuit au bout de 30 jours (rotation des sauvegardes).

-- 1. Nouveau statut et champs du départ ----------------------------------------------------------------------------------
alter table guides drop constraint if exists guides_status_check;
alter table guides add constraint guides_status_check check (status in ('pending', 'validated', 'refused', 'suspended', 'closed'));
alter table guides add column if not exists closed_at timestamptz;
alter table guides add column if not exists closed_by text check (closed_by is null or closed_by in ('guide', 'admin'));
alter table guides add column if not exists closed_reason text check (closed_reason is null or length(closed_reason) <= 300);

-- 2. Départ ----------------------------------------------------------------------------------------------------------------
-- p_guide vide = le guide connecté part lui-même ; sinon réservé à l'admin.
create or replace function public.guide_close(p_guide uuid default null, p_reason text default null) returns jsonb
language plpgsql security definer set search_path = public as $$
declare g guides; who text; why text := nullif(left(trim(coalesce(p_reason, '')), 300), ''); had_photo boolean; due bigint;
begin
  if p_guide is null or p_guide = auth.uid() then
    who := 'guide';
    select * into g from guides where id = auth.uid() for update;
  else
    if not is_admin() then raise exception 'réservé à l''administrateur'; end if;
    who := 'admin';
    if why is null then return jsonb_build_object('ok', false, 'reason', 'motif'); end if;
    select * into g from guides where id = p_guide for update;
  end if;
  if g.id is null then return jsonb_build_object('ok', false, 'reason', 'guide'); end if;
  if g.status = 'closed' then return jsonb_build_object('ok', true, 'already', true); end if;
  perform pg_advisory_xact_lock(hashtext('kombrio-payout-' || g.id::text));   -- même verrou que la préparation des virements
  if exists (select 1 from payouts where guide_id = g.id and status = 'in_progress') then
    return jsonb_build_object('ok', false, 'reason', 'payout');
  end if;
  had_photo := g.photo is not null;
  select coalesce(sum(guide_cents), 0) into due from visits where guide_id = g.id and status = 'received';
  update guides set status = 'closed', closed_at = now(), closed_by = who, closed_reason = why,
         photo = null, photo_status = 'none', photo_reason = null, photo_submitted_at = null, photo_validated_at = null,
         badge_token = null, catalog_token = null
  where id = g.id;
  perform log_event(who, 'guide_closed', null, null, null, jsonb_build_object(
    'guide', g.id, 'code', g.code, 'name', g.name, 'by', who, 'reason', why, 'previous_status', g.status,
    'photo_erased', had_photo, 'still_due_cents', due));
  return jsonb_build_object('ok', true, 'still_due_cents', due);
end $$;
revoke execute on function public.guide_close(uuid, text) from public, anon;
grant execute on function public.guide_close(uuid, text) to authenticated;

-- 3. Une photo ne peut plus être envoyée après le départ ---------------------------------------------------------------------
do $$ declare src text; begin
  select pg_get_functiondef('public.set_my_photo(text)'::regprocedure) into src;
  if src like '%v158 closed%' then return; end if;
  if src not like '%begin%' then raise exception 'set_my_photo : texte attendu introuvable, script arrêté'; end if;
  src := regexp_replace(src, '\mbegin\M', 'begin
  if exists (select 1 from guides where id = auth.uid() and status = ''closed'') then   -- v158 closed
    return jsonb_build_object(''ok'', false, ''reason'', ''closed'');
  end if;', '');
  execute src;
end $$;

-- 4. L'admin ne peut ni réactiver ni suspendre un guide parti (il repasserait « validé » sans photo ni accord) ---------------
-- (admin_set_guide_status n'accepte déjà que les guides « validated » ou « suspended » : rien à changer.)

-- Trace dans le journal --------------------------------------------------------------------------------------------------
insert into ledger (actor_kind, event, data)
values ('system', 'v158_installed', jsonb_build_object('script', '092', 'fixes', jsonb_build_array('départ du guide : photo effacée, historique gardé')));

-- Résultat : les trois lignes doivent dire « oui ».
select 'Statut « closed » et champs du départ' as controle,
       case when exists (select 1 from information_schema.columns where table_name = 'guides' and column_name = 'closed_at')
            then 'oui' else 'NON' end as resultat
union all
select 'Départ du guide (guide_close)',
       case when to_regprocedure('public.guide_close(uuid, text)') is not null
             and not has_function_privilege('anon', 'public.guide_close(uuid, text)', 'execute') then 'oui' else 'NON' end
union all
select 'Plus de photo après le départ (set_my_photo)',
       case when pg_get_functiondef('public.set_my_photo(text)'::regprocedure) like '%v158 closed%' then 'oui' else 'NON' end;
