-- Kombrio · script 089 (01/12/2026, audit complet v155, points urgents 4 et 5, accord de JC) : DEUX PORTES FERMÉES.
-- Rejouable sans danger : on peut le lancer deux fois, le résultat est le même.
--
--   Point 4. La règle « guide : inscription » laissait n'importe quel compte connecté sans fiche guide (gérant d'établissement,
--            comptable) écrire lui-même une fiche guide dans la table, avec par exemple une clé Pix « vérifiée » ou une photo
--            « validée » : le test Pix de 1 R$ était contourné. Cette règle ne sert à rien : la fiche du guide est créée par la
--            base elle-même à l'inscription (déclencheur handle_new_user, qui n'est pas soumis aux règles d'accès), et l'app
--            n'écrit jamais directement dans « guides » pour s'inscrire. → règle supprimée.
--
--   Point 5. acc_sum, acc_start et acc_is_closed (script 088, comptabilité) étaient restées appelables par tout le monde,
--            même sans compte : avec la clé publique du site, on pouvait lire les totaux de n'importe quel compte (recette,
--            banque…). L'app ne les appelle jamais directement : seules les fonctions de la compta (réservées à l'admin et au
--            comptable) s'en servent, et elles gardent le droit de les utiliser. → fermées au public.

-- Point 4 ------------------------------------------------------------------------------------------------------------------
drop policy if exists "guide : inscription" on public.guides;

-- Point 5 ------------------------------------------------------------------------------------------------------------------
revoke execute on function public.acc_sum(text, date, date, boolean) from public, anon, authenticated;
revoke execute on function public.acc_start() from public, anon, authenticated;
revoke execute on function public.acc_is_closed(date) from public, anon, authenticated;

-- Trace dans le journal --------------------------------------------------------------------------------------------------
insert into ledger (actor_kind, event, data)
values ('system', 'security_fix_installed', jsonb_build_object('script', '089', 'audit', '2026-12-01',
        'fixes', jsonb_build_array('policy guide : inscription supprimée', 'acc_sum, acc_start, acc_is_closed fermées au public')));

-- Résultat : les deux lignes doivent dire « oui ».
select 'Règle « guide : inscription » supprimée' as controle,
       case when not exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'guides' and policyname = 'guide : inscription')
            then 'oui' else 'NON' end as resultat
union all
select 'acc_sum, acc_start, acc_is_closed fermées au public',
       case when not has_function_privilege('anon', 'public.acc_sum(text, date, date, boolean)', 'execute')
             and not has_function_privilege('authenticated', 'public.acc_sum(text, date, date, boolean)', 'execute')
             and not has_function_privilege('anon', 'public.acc_start()', 'execute')
             and not has_function_privilege('authenticated', 'public.acc_start()', 'execute')
             and not has_function_privilege('anon', 'public.acc_is_closed(date)', 'execute')
             and not has_function_privilege('authenticated', 'public.acc_is_closed(date)', 'execute')
            then 'oui' else 'NON' end;
