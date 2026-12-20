-- Kombrio · script 158 (20/12/2026, v252) : les repas offerts au guide reviennent dans la réponse de record_bill.
-- Défaut trouvé par les tests automatiques de la base (bonus_et_repas_tests) : le script 042 (v69) avait ajouté
-- « meals » à la réponse de record_bill ; la réécriture de record_bill au script 076 (v135) l'a perdu.
-- Conséquence : après « Salvar » d'une addition avec le guide présent, le message du serveur n'affiche plus
-- « X refeições para o guia » (js/views/partner.js lit r.meals). La fiche du passage, elle, les affichait toujours.
-- Aucun montant n'est touché : seule la réponse affichée change. Rejouable sans danger.

do $$
declare
  f regprocedure := to_regprocedure('public.record_bill(text,text,text,bigint,integer,text,text,text,bigint,boolean)');
  src text; a text := '''offer_given'', v.offer_given and not dup,';
begin
  if f is null then raise exception 'record_bill introuvable, script arrêté'; end if;
  src := pg_get_functiondef(f);
  if position('''meals'', visit_meals(v)' in src) > 0 then return; end if;   -- déjà fait
  if position(a in src) = 0 then raise exception 'record_bill : texte attendu introuvable, script arrêté'; end if;
  execute replace(src, a, a || ' ''meals'', visit_meals(v),');
end $$;

insert into ledger (actor_kind, event, data) select 'system', 'script_158_installed', jsonb_build_object('script', '158')
where not exists (select 1 from ledger where event = 'script_158_installed');

-- Résultat : un « oui ».
select 'Repas du guide dans la réponse de record_bill' as controle,
       case when pg_get_functiondef('public.record_bill(text,text,text,bigint,integer,text,text,text,bigint,boolean)'::regprocedure)
                 like '%''meals'', visit_meals(v)%' then 'oui' else 'NON' end as resultat;
