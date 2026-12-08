-- Kombrio · script 125 (07/12/2026, v201) : TOUT SE MET À JOUR SEUL AVEC ASAAS.
-- Rejouable sans danger. À lancer AVANT de redéployer la fonction asaas v201 (la fonction marche aussi sans : le bouton
-- « Verificar o status » reste possible).
--   1. Quand Asaas annonce qu'un virement est arrivé (webhook TRANSFER_DONE), la fonction asaas marque le repasse « pago »
--      tout seul, avec la référence E2E, par la fonction habituelle de l'admin (confirm_payout, au nom du premier admin aal2).
--   2. L'établissement retrouve un QR Pix Asaas créé mais pas encore payé : il peut le réafficher ou l'abandonner.

create or replace function public.asaas_payout_confirm(p_payout uuid, p_ref text) returns boolean
language plpgsql security definer set search_path = public as $$
declare adm uuid; ok boolean;
begin
  if coalesce(trim(p_ref), '') = '' then return false; end if;
  if not exists (select 1 from payouts where id = p_payout and status = 'in_progress' and inter_codigo is not null) then return false; end if;
  select id into adm from profiles where role = 'admin' order by created_at limit 1;
  if adm is null then return false; end if;
  perform set_config('request.jwt.claims', jsonb_build_object('sub', adm, 'role', 'authenticated', 'aal', 'aal2')::text, true);
  perform set_config('request.jwt.claim.sub', adm::text, true);
  ok := confirm_payout(p_payout, p_ref);
  if ok then perform log_event('system', 'payout_asaas_done', null, null, p_payout, jsonb_build_object('ref', p_ref)); end if;
  return ok;
end $$;
revoke execute on function public.asaas_payout_confirm(uuid, text) from public, anon, authenticated;

-- QR Pix Asaas en attente de paiement (écran Pagar et accueil de l'établissement).
create or replace function public.partner_asaas_pending(p_manager_token text) returns jsonb
language sql stable security definer set search_path = public as $$
  select coalesce(jsonb_agg(jsonb_build_object('id', y.id, 'num', y.num, 'cents', y.amount_cents, 'qr', y.asaas_qr, 'at', y.submitted_at)
                            order by y.submitted_at desc), '[]'::jsonb)
  from payments y join partners p on p.id = y.partner_id
  where p.manager_token = p_manager_token and y.status = 'submitted' and y.method = 'asaas' and y.asaas_qr is not null
$$;
revoke execute on function public.partner_asaas_pending(text) from public;
grant execute on function public.partner_asaas_pending(text) to anon, authenticated;

insert into ledger (actor_kind, event, data) select 'system', 'v201_installed', jsonb_build_object('script', '125')
where not exists (select 1 from ledger where event = 'v201_installed');

-- Résultat : deux « oui ».
select 'Repasses confirmés tout seuls' as controle, case when to_regprocedure('public.asaas_payout_confirm(uuid,text)') is not null then 'oui' else 'NON' end as resultat
union all select 'QR en attente retrouvé', case when to_regprocedure('public.partner_asaas_pending(text)') is not null then 'oui' else 'NON' end;
