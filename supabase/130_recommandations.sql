-- 130 · v207 : le parrainage devient la « recommandation » (décision de JC, 08/12/2026).
-- Personne ne gagne rien : ni celui qui recommande, ni celui qui arrive. On garde seulement « recommandé par ».
-- Trois sens : guide → guide, établissement → guide, établissement → établissement.
-- 1. Tout guide validé peut recommander (plus besoin que l'admin l'active guide par guide).
-- 2. Chacun lit la liste des personnes arrivées grâce à lui (nom et date, rien d'autre).
-- Les anciennes primes (referral_rewards) et réglages restent en base, intacts : plus aucun écran ne les montre.
-- Aucun montant, aucune commission, aucun virement n'est touché. Relançable sans effet de bord.

-- 1. Inscription : le code d'un guide validé suffit -----------------------------------------------------------------
do $$ declare src text; begin
  src := pg_get_functiondef('public.handle_new_user()'::regprocedure);
  if src not like '%g.referral_enabled and g.code is not null%' then
    if src like '%where g.status = ''validated'' and g.code is not null%' then return; end if;   -- déjà fait
    raise exception 'handle_new_user : repère du parrainage introuvable, script arrêté';
  end if;
  src := replace(src, 'g.referral_enabled and g.code is not null', 'g.code is not null');
  execute src;
end $$;

-- 2. Liste lue par le guide -------------------------------------------------------------------------------------------
create or replace function public.my_recommendations() returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare me guides;
begin
  select * into me from guides where id = auth.uid() and status = 'validated';
  if not found then return null; end if;
  return jsonb_build_object('code', me.code, 'list', (
    select coalesce(jsonb_agg(jsonb_build_object('kind', 'guide', 'name', coalesce(g.badge_name, g.name), 'at', g.created_at) order by g.created_at desc), '[]'::jsonb)
    from guides g
    where g.id <> me.id and g.status <> 'refused' and not coalesce(g.is_test, false)
      and (g.referred_by = me.id or exists (select 1 from signup_origins o where o.kind = 'guide' and o.subject_id = g.id and o.source = 'guide' and o.source_id = me.id))));
end $$;
revoke execute on function public.my_recommendations() from public, anon;
grant execute on function public.my_recommendations() to authenticated;

-- 3. Liste lue par l'établissement (guides et établissements arrivés par ses liens) -------------------------------------
create or replace function public.partner_recommendations(p_manager_token text) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare p partners;
begin
  select * into p from partners where p_manager_token is not null and manager_token = p_manager_token and status in ('active', 'paused');
  if not found then return null; end if;
  return jsonb_build_object('code', 'KP-' || upper(left(p.id::text, 8)), 'list', (
    select coalesce(jsonb_agg(x.j order by x.at desc), '[]'::jsonb) from (
      select jsonb_build_object('kind', 'guide', 'name', coalesce(g.badge_name, g.name), 'at', o.created_at) as j, o.created_at as at
        from signup_origins o join guides g on g.id = o.subject_id
        where o.kind = 'guide' and o.source = 'partner' and o.source_id = p.id and g.status <> 'refused' and not coalesce(g.is_test, false)
      union all
      select jsonb_build_object('kind', 'partner', 'name', y.name, 'at', o.created_at), o.created_at
        from signup_origins o join partners y on y.id = o.subject_id
        where o.kind = 'partner' and o.source = 'partner' and o.source_id = p.id and y.id <> p.id and not coalesce(y.is_test, false)) x));
end $$;
revoke execute on function public.partner_recommendations(text) from public;
grant execute on function public.partner_recommendations(text) to anon, authenticated;

-- Contrôle : doit afficher true, true.
select pg_get_functiondef('public.handle_new_user()'::regprocedure) not like '%g.referral_enabled%' as tout_guide_peut_recommander,
       to_regprocedure('public.partner_recommendations(text)') is not null as liste_etablissement;
