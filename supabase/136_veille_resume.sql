-- 136 · v215 : la veille juridique résumée en français par Claude (demande de JC, 08/12/2026).
-- Chaque jour ouvré à 6 h 50 (Rio), Claude (tâche programmée sur le Mac de JC, via la fonction « veille-notes ») analyse les nouveautés pas encore lues : résumé en français,
-- concerne Kombrio oui / non / à vérifier, pourquoi, ce que ça change. Elle écrit une PROPOSITION de fiche (auteur « Claude »).
-- À 7 h 30, l'e-mail de veille montre cette analyse pour chaque point, avec le lien, et son bouton ouvre la page Veille.
-- Rien ne change dans l'app sans la validation de JC. Prérequis : la fonction veille-notes et son secret VEILLE_TOKEN.
-- Relançable sans effet de bord.

-- 1. La fonction peut écrire la proposition de fiche (avec la clé de service).
grant execute on function public.watch_propose(bigint, text, text, text, text, text) to service_role;
grant select on watch_items to service_role;

-- 2. (09/12) Pas d'appel à l'API Anthropic : JC a préféré que Claude analyse depuis son Mac (tâche programmée 6 h 30,
--    fonction « veille-notes » protégée par le secret VEILLE_TOKEN). On retire l'ancien appel s'il existait.
drop function if exists public.watch_resume_call();
do $$ begin
  perform cron.unschedule('kombrio_veille_resume') where exists (select 1 from cron.job where jobname = 'kombrio_veille_resume');
exception when others then null;
end $$;
-- L'analyse sur le Mac part à 6 h 50 (jusqu'à 15 min de décalage) : l'e-mail passe de 6 h 40 à 7 h 30 à Rio.
-- 6 h 40 : dernière collecte seulement ; 7 h 30 : l'e-mail, avec les fiches de Claude.
do $$ begin
  perform cron.unschedule(jobid) from cron.job where jobname in ('kombrio_veille_4', 'kombrio_veille_5');
  perform cron.schedule('kombrio_veille_4', '40 9 * * 1-5', 'select public.watch_collect()');
  perform cron.schedule('kombrio_veille_5', '30 10 * * 1-5', 'select public.watch_report()');
exception when others then raise notice 'cron : %', sqlerrm;
end $$;

-- 3. L'e-mail : l'analyse de chaque point, et un bouton vers la Veille.
do $$ declare src text; begin
  src := pg_get_functiondef('public.watch_report()'::regprocedure);
  if src like '%''summary'', w.summary%' then return; end if;   -- déjà fait
  if src not like '%items := items || jsonb_build_object(''level'', ''attention'', ''text'', w.name || '' · '' || w.title%'
     or src not like '%''footer'', ''Admin › Société › Veille. Aucune règle ne change sans ta décision.'',%'
     or src not like '%where i.status = ''new'' and i.mailed_at is null%' then
    raise exception 'watch_report : texte inattendu, script arrêté (rien n''est changé)';
  end if;
  src := replace(src, 'items := items || jsonb_build_object(''level'', ''attention'', ''text'', w.name || '' · '' || w.title',
    'items := items || jsonb_build_object(''summary'', w.summary, ''impact'', w.impact, ''why'', w.why, ''change'', w.change, ''title'', w.title, ''source'', w.name, ''url'', w.url) || jsonb_build_object(''level'', case when w.impact = ''yes'' then ''grave'' when w.impact = ''no'' then ''info'' else ''attention'' end, ''text'', w.name || '' · '' || w.title');
  src := replace(src, 'where i.status = ''new'' and i.mailed_at is null', 'where i.status in (''new'', ''reading'') and i.mailed_at is null');
  src := replace(src, '''footer'', ''Admin › Société › Veille. Aucune règle ne change sans ta décision.'',',
    '''footer'', ''Résumés écrits par Claude à partir du texte officiel. Rien ne change dans l’app sans ta décision : valide chaque fiche dans Admin › Société › Veille.'', ''link'', ''https://app.kombrio.com.br/admin/#/veille'', ''cta'', ''Ouvrir la Veille'',');
  execute src;
end $$;

-- Contrôle : doit afficher true, true, true, true.
select pg_get_functiondef('public.watch_report()'::regprocedure) like '%''summary'', w.summary%' as email_avec_analyse,
       not exists (select 1 from cron.job where jobname = 'kombrio_veille_resume') as sans_appel_api,
       has_function_privilege('service_role', 'public.watch_propose(bigint,text,text,text,text,text)', 'execute') as fonction_autorisee,
       exists (select 1 from cron.job where jobname = 'kombrio_veille_5' and schedule = '30 10 * * 1-5') as email_7h30;
