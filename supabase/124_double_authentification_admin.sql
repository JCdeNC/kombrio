-- Kombrio · script 124 (07/12/2026, v199) : DOUBLE AUTHENTIFICATION DE L'ADMIN EXIGÉE PAR LA BASE.
-- Rejouable sans danger. À lancer AVEC la v199 (avant ou après : sans facteur activé, rien ne change).
--   1. is_admin() : un administrateur qui a activé la double authentification (Google Authenticator) n'est reconnu comme admin
--      que si sa session a donné le code (aal2). Mot de passe volé = aucune action d'admin possible (lecture comprise).
--      Tant qu'il n'a pas activé de facteur : comme avant (pour ne bloquer personne pendant l'activation).
--   2. asaas_payment_received (script 123) agit au nom du premier admin avec une session « aal2 » (avis de paiement Asaas).
--   Secours (téléphone perdu) : dans Supabase › SQL, supprimer le facteur de l'admin :
--     delete from auth.mfa_factors where user_id = (select id from auth.users where email = 'ADRESSE_ADMIN');

create or replace function public.is_admin() returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from profiles where id = auth.uid() and role = 'admin')
     and (coalesce(auth.jwt() ->> 'aal', 'aal1') = 'aal2'
          or not exists (select 1 from auth.mfa_factors f where f.user_id = auth.uid() and f.status = 'verified'))
$$;

create or replace function public.asaas_payment_received(p_payment uuid, p_asaas_id text, p_cents bigint, p_ref text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare y payments; adm uuid; r jsonb;
begin
  select * into y from payments where id = p_payment;
  if not found then return jsonb_build_object('ok', false, 'reason', 'payment'); end if;
  if y.status = 'verified' then return jsonb_build_object('ok', true, 'already', true); end if;
  if y.status <> 'submitted' or y.method <> 'asaas' then return jsonb_build_object('ok', false, 'reason', 'status'); end if;
  if y.asaas_id is distinct from p_asaas_id then return jsonb_build_object('ok', false, 'reason', 'asaas_id'); end if;
  select id into adm from profiles where role = 'admin' order by created_at limit 1;
  if adm is null then return jsonb_build_object('ok', false, 'reason', 'admin'); end if;
  perform set_config('request.jwt.claims', jsonb_build_object('sub', adm, 'role', 'authenticated', 'aal', 'aal2')::text, true);
  perform set_config('request.jwt.claim.sub', adm::text, true);
  r := verify_payment(p_payment, p_cents, coalesce(nullif(p_ref, ''), p_asaas_id));
  if (r->>'ok')::boolean then
    perform log_event('system', 'payment_asaas_received', null, p_payment, null, jsonb_build_object('asaas', p_asaas_id, 'cents', p_cents, 'ref', p_ref));
  end if;
  return r;
end $$;
revoke execute on function public.asaas_payment_received(uuid, text, bigint, text) from public, anon, authenticated;

insert into ledger (actor_kind, event, data) select 'system', 'v199_installed', jsonb_build_object('script', '124')
where not exists (select 1 from ledger where event = 'v199_installed');

-- Résultat : deux « oui » ; la troisième ligne dit si un admin a déjà activé son code.
select 'Admin : code exigé quand il est activé' as controle, case when pg_get_functiondef('public.is_admin()'::regprocedure) like '%mfa_factors%' then 'oui' else 'NON' end as resultat
union all select 'Avis de paiement Asaas compatibles', case when pg_get_functiondef('public.asaas_payment_received(uuid,text,bigint,text)'::regprocedure) like '%aal2%' then 'oui' else 'NON' end
union all select 'Double authentification déjà activée', case when exists (select 1 from auth.mfa_factors f join profiles p on p.id = f.user_id where p.role = 'admin' and f.status = 'verified') then 'oui' else 'pas encore (à activer dans l''Admin)' end;
