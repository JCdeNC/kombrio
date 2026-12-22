-- 159 · v253 : NFS-e, trois corrections (22/12/2026). Rejouable sans danger. Aucun montant n'est touché, rien n'est émis.
--   1. Le code complémentaire municipal de Rio (10.02.02.001, validé le 04/12) a son propre champ : il n'était que dans une note,
--      donc absent des données à copier dans l'Emissor Nacional.
--   2. Un XML sans « tpAmb » (production ou essai ?) était accepté comme une note de production : il est maintenant refusé.
--   3. Agenda : l'ISS de Rio hors Simples ne parle plus de la Nota Carioca, remplacée par l'Emissor Nacional.

alter table fiscal_services add column if not exists cmun text check (cmun is null or cmun ~ '^[0-9]{9}$');
update fiscal_services set cmun = '100202001' where ctribnac = '100202' and cmun is null;

do $$
declare
  f regprocedure := to_regprocedure('public.admin_invoice_xml(uuid,text,jsonb,text)');
  src text; a text := 'if x->>''env'' <> ''1'' then'; b text := 'if x->>''env'' is distinct from ''1'' then';
begin
  if f is null then raise exception 'admin_invoice_xml introuvable, script arrêté'; end if;
  src := pg_get_functiondef(f);
  if position(b in src) > 0 then return; end if;   -- déjà fait
  if position(a in src) = 0 then raise exception 'admin_invoice_xml : texte attendu introuvable, script arrêté'; end if;
  execute replace(src, a, b);
end $$;

update admin_obligations set title_fr = 'ISS Rio sur les NFS-e émises', title_pt = 'ISS Rio sobre as NFS-e emitidas'
where code = 'iss_rio' and title_fr like '%(Nota Carioca)%';

insert into ledger (actor_kind, event, data) select 'system', 'script_159_installed', jsonb_build_object('script', '159')
where not exists (select 1 from ledger where event = 'script_159_installed');

-- Résultat : trois « oui ».
select 'Code municipal de Rio enregistré' as controle,
       case when (select count(*) from fiscal_services where cmun = '100202001') = 3 then 'oui' else 'NON' end as resultat
union all select 'XML sans environnement refusé',
       case when pg_get_functiondef('public.admin_invoice_xml(uuid,text,jsonb,text)'::regprocedure) like '%''env'' is distinct from ''1''%' then 'oui' else 'NON' end
union all select 'Agenda sans Nota Carioca',
       case when not exists (select 1 from admin_obligations where title_fr like '%Nota Carioca%' or title_pt like '%Nota Carioca%') then 'oui' else 'NON' end;
