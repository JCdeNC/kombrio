-- 132 · v210 : à l'inscription, les activités ne sont plus obligées de choisir « Restaurante » ou « Loja »
-- (demande de JC, 08/12/2026, pour ROC Sail). Nouveaux types : passeio / atividade, barco / veleiro, voo / helicóptero, van / transfer.
-- Le type n'est qu'une étiquette (et un filtre sur la page des touristes) : aucun calcul ne change. Relançable sans effet de bord.
do $$ declare src text; begin
  src := pg_get_functiondef('public.partner_self_signup(uuid,text,jsonb)'::regprocedure);
  if src like '%''activity''%' then return; end if;   -- déjà fait
  if src not like '%v_type not in (''restaurant'', ''shop'')%' then
    raise exception 'partner_self_signup : texte inattendu, script arrêté (rien n''est changé)';
  end if;
  execute replace(src, 'v_type not in (''restaurant'', ''shop'')', 'v_type not in (''restaurant'', ''shop'', ''activity'', ''boat'', ''flight'', ''transport'')');
end $$;

-- Contrôle : doit afficher true.
select pg_get_functiondef('public.partner_self_signup(uuid,text,jsonb)'::regprocedure) like '%''transport''%' as nouveaux_types;
