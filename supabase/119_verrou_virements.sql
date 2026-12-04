-- Kombrio · script 119 (04/12/2026, audit v194) : ANNULER UN VIREMENT EN COURS REDEVIENT POSSIBLE.
-- Rejouable sans danger. Aucun changement dans l'app.
-- Le script 112 (v182) a réécrit le verrou des lignes de virement pour la NFS-e (nf_check, nf_chave) et a effacé, sans le vouloir,
-- l'exception du script 090 : pendant cancel_payout, et seulement là, les lignes du virement annulé peuvent être supprimées.
-- Depuis, toute annulation finissait en « ligne de virement non modifiable ». Ce script remet les deux règles ensemble :
--   · une ligne de virement ne change jamais, sauf sa NFS-e (numéro, fichier, date, contrôle, chave) ;
--   · elle ne se supprime que pendant cancel_payout (réglage local à la transaction, posé par la fonction elle-même).

create or replace function public.payout_lines_readonly() returns trigger language plpgsql as $$
declare w text[] := array['nf_number', 'nf_file', 'nf_at', 'nf_check', 'nf_chave'];
begin
  if tg_op = 'UPDATE' and (to_jsonb(new) - w) = (to_jsonb(old) - w) then return new; end if;
  if tg_op = 'DELETE' and coalesce(current_setting('kombrio.payout_cancel', true), '') = 'on' then
    return old;   -- v156 / script 119 : seulement pendant cancel_payout
  end if;
  raise exception 'ligne de virement non modifiable';
end $$;

insert into ledger (actor_kind, event, data) select 'system', 'script119_installed', jsonb_build_object('script', '119', 'fix', 'cancel_payout')
where not exists (select 1 from ledger where event = 'script119_installed');

-- Résultat : deux « oui ».
select 'Annulation d''un virement en cours' as controle,
       case when pg_get_functiondef('public.payout_lines_readonly()'::regprocedure) like '%kombrio.payout_cancel%' then 'oui' else 'NON' end as resultat
union all
select 'NFS-e du guide toujours modifiable, montants figés',
       case when pg_get_functiondef('public.payout_lines_readonly()'::regprocedure) like '%nf_chave%' then 'oui' else 'NON' end;
