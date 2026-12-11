-- 148 · Vérification de lancement (11/12/2026) : l'ancien « QR caisse » partagé (accès « counter ») suit la même règle que l'équipe.
-- Trouvé par l'essai complet : avec le 146, seul l'accès « staff » était tenu ; le QR caisse partagé pouvait baisser
-- la commission sans l'autorisation du gérant (essai annulé : R$ 160 → R$ 10). Désormais : tout accès qui n'est pas le gérant
-- enregistre la commission calculée, sauf si le gérant autorise la baisse (jamais la hausse).
-- Retouche ciblée : refus si le texte attendu n'est pas là ; relançable.

create or replace function pg_temp.patch(f text, a text, b text) returns void language plpgsql as $$
declare s text := pg_get_functiondef(f::regprocedure);
begin
  if position(b in s) > 0 then return; end if;
  if position(a in s) = 0 then raise exception 'patch % : texte attendu absent', f; end if;
  execute replace(s, a, b);
end $$;

select pg_temp.patch('public.declare_visit(text,uuid,bigint,bigint,boolean,text,text,text)',
  'com := case when kind = ''staff'' and not (p.staff_can_lower',
  'com := case when kind <> ''manager'' /* 148 */ and not (p.staff_can_lower');

insert into ledger (actor_kind, event, data) select 'system', 'script_148_installed', jsonb_build_object('script', '148')
  where not exists (select 1 from ledger where event = 'script_148_installed');

-- Résultat : un « oui ».
select 'QR caisse partagé = règle de l''équipe' as controle,
       case when pg_get_functiondef('public.declare_visit(text,uuid,bigint,bigint,boolean,text,text,text)'::regprocedure) like '%kind <> ''manager'' /* 148 */ and not (p.staff_can_lower%'
            then 'oui' else 'NON' end as resultat;
