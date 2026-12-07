-- Kombrio · script 123 (07/12/2026, v198) : LES ÉTABLISSEMENTS PAIENT PAR QR PIX ASAAS, VALIDÉ TOUT SEUL.
-- Rejouable sans danger. À lancer AVANT de publier la v198.
--   1. Un établissement choisit ses passages à payer et demande un QR Pix : Kombrio crée un paiement « en attente » (méthode
--      « asaas »), sans comprovante. La fonction Edge « asaas » crée la cobrança chez Asaas et renvoie le QR code.
--   2. Quand Asaas annonce le paiement reçu (webhook PAYMENT_RECEIVED), la fonction appelle asaas_payment_received : le paiement
--      est validé exactement comme par l'admin (verify_payment : parts guide / Kombrio, journal), sans clic.
--   3. L'établissement peut abandonner un QR non payé : les passages redeviennent « à payer ».
--   4. Interrupteurs : admin_settings.asaas_charges (tous les établissements) ou partners.asaas_test (un établissement d'essai),
--      tous deux éteints par défaut : tant qu'ils sont éteints, l'écran de paiement ne change pas.
--   Le comprovante reste possible en secours (submit_payment inchangé).

alter table payments add column if not exists asaas_id text;
create unique index if not exists payments_asaas_once on payments (asaas_id) where asaas_id is not null;
alter table payments add column if not exists asaas_qr jsonb;          -- { payload, image, expires } pour réafficher le même QR
alter table partners add column if not exists asaas_customer text;     -- client Asaas de l'établissement (créé une fois)
alter table admin_settings add column if not exists asaas_charges boolean not null default false;
alter table partners add column if not exists asaas_test boolean not null default false;   -- QR Asaas pour cet établissement seulement (essais)

-- L'écran de paiement de l'établissement : QR Asaas proposé ?
create or replace function public.partner_asaas_on(p_manager_token text) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from partners where manager_token = p_manager_token and status = 'active'
                 and (asaas_test or coalesce((select asaas_charges from admin_settings where id = 1), false)))
$$;
revoke execute on function public.partner_asaas_on(text) from public;
grant execute on function public.partner_asaas_on(text) to anon, authenticated;

-- 1. Préparer le paiement (appelé par la fonction Edge, clé de service). Même contrôle que submit_payment, sans comprovante.
--    Un paiement Asaas encore en attente pour exactement les mêmes passages est réutilisé (même QR, jamais deux cobranças).
create or replace function public.asaas_charge_prepare(p_manager_token text, p_visits uuid[]) returns jsonb
language plpgsql security definer set search_path = public as $$
declare p partners; total bigint; cnt int; pay payments; same uuid;
begin
  select * into p from partners where manager_token = p_manager_token and status = 'active';
  if not found then return jsonb_build_object('ok', false, 'reason', 'partner'); end if;
  if not (p.asaas_test or coalesce((select asaas_charges from admin_settings where id = 1), false)) then return jsonb_build_object('ok', false, 'reason', 'off'); end if;
  if p.group_id is not null and p.ownership = 'own' and exists (select 1 from partner_groups where id = p.group_id and pay_mode = 'single') then
    return jsonb_build_object('ok', false, 'reason', 'group');
  end if;
  if p.tax_id is null then return jsonb_build_object('ok', false, 'reason', 'tax_id'); end if;
  -- Même lot de passages déjà en attente chez Asaas : on le redonne.
  select y.id into same from payments y
  where y.partner_id = p.id and y.status = 'submitted' and y.method = 'asaas'
    and (select array_agg(v.id order by v.id) from visits v where v.payment_id = y.id) = (select array_agg(x order by x) from unnest(p_visits) x)
  limit 1;
  if same is not null then
    select * into pay from payments where id = same;
  else
    select count(*), sum(declared_cents + fee_cents) into cnt, total from visits
    where id = any(p_visits) and partner_id = p.id and status = 'declared' and declared_cents > 0;
    if cnt = 0 or cnt <> coalesce(array_length(p_visits, 1), 0) then return jsonb_build_object('ok', false, 'reason', 'visits'); end if;
    insert into payments (partner_id, amount_cents, method) values (p.id, total, 'asaas') returning * into pay;
    update visits set status = 'verifying', payment_id = pay.id where id = any(p_visits);
    perform log_event('manager', 'payment_asaas_started', null, pay.id, null, jsonb_build_object('num', pay.num, 'cents', total, 'visits', to_jsonb(p_visits)));
  end if;
  return jsonb_build_object('ok', true, 'payment_id', pay.id, 'num', pay.num, 'cents', pay.amount_cents, 'asaas_id', pay.asaas_id, 'qr', pay.asaas_qr,
    'partner_id', p.id, 'name', p.name, 'tax_id', p.tax_id, 'email', p.manager_email, 'customer', p.asaas_customer);
end $$;
revoke execute on function public.asaas_charge_prepare(text, uuid[]) from public, anon, authenticated;

-- Après la création chez Asaas : on garde l'identifiant de la cobrança, le QR et le client Asaas de l'établissement.
create or replace function public.asaas_charge_saved(p_payment uuid, p_asaas_id text, p_qr jsonb, p_partner uuid, p_customer text) returns boolean
language plpgsql security definer set search_path = public as $$
begin
  update payments set asaas_id = coalesce(asaas_id, p_asaas_id), asaas_qr = p_qr where id = p_payment and status = 'submitted' and method = 'asaas';
  if p_customer is not null then update partners set asaas_customer = p_customer where id = p_partner and asaas_customer is null; end if;
  return found;
end $$;
revoke execute on function public.asaas_charge_saved(uuid, text, jsonb, uuid, text) from public, anon, authenticated;

-- 2. Paiement reçu chez Asaas (webhook) : validé par la fonction habituelle de l'admin, au nom du premier administrateur.
--    Contrôles : paiement Kombrio « asaas » en attente, même identifiant de cobrança, montant reçu = montant dû.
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
  perform set_config('request.jwt.claims', jsonb_build_object('sub', adm, 'role', 'authenticated')::text, true);
  perform set_config('request.jwt.claim.sub', adm::text, true);
  r := verify_payment(p_payment, p_cents, coalesce(nullif(p_ref, ''), p_asaas_id));
  if (r->>'ok')::boolean then
    perform log_event('system', 'payment_asaas_received', null, p_payment, null, jsonb_build_object('asaas', p_asaas_id, 'cents', p_cents, 'ref', p_ref));
  end if;
  return r;
end $$;
revoke execute on function public.asaas_payment_received(uuid, text, bigint, text) from public, anon, authenticated;

-- 3. Suivi et abandon par l'établissement (écran de paiement).
create or replace function public.partner_payment_state(p_manager_token text, p_payment uuid) returns text
language sql stable security definer set search_path = public as $$
  select y.status from payments y join partners p on p.id = y.partner_id
  where y.id = p_payment and p.manager_token = p_manager_token
$$;
revoke execute on function public.partner_payment_state(text, uuid) from public;
grant execute on function public.partner_payment_state(text, uuid) to anon, authenticated;

create or replace function public.asaas_charge_cancel(p_manager_token text, p_payment uuid) returns jsonb
language plpgsql security definer set search_path = public as $$
declare y payments;
begin
  select y2.* into y from payments y2 join partners p on p.id = y2.partner_id
  where y2.id = p_payment and p.manager_token = p_manager_token for update of y2;
  if not found then return jsonb_build_object('ok', false, 'reason', 'payment'); end if;
  if y.status <> 'submitted' or y.method <> 'asaas' then return jsonb_build_object('ok', false, 'reason', 'status'); end if;
  update payments set status = 'rejected', note = 'QR Asaas abandonado pelo estabelecimento' where id = y.id;
  update visits set status = 'declared', payment_id = null where payment_id = y.id and status = 'verifying';
  perform log_event('manager', 'payment_asaas_cancelled', null, y.id, null, jsonb_build_object('num', y.num, 'asaas', y.asaas_id));
  return jsonb_build_object('ok', true, 'asaas_id', y.asaas_id);
end $$;
revoke execute on function public.asaas_charge_cancel(text, uuid) from public, anon, authenticated;

insert into ledger (actor_kind, event, data) select 'system', 'v198_installed', jsonb_build_object('script', '123')
where not exists (select 1 from ledger where event = 'v198_installed');

-- Résultat : deux « oui », puis l'état de l'interrupteur général (« non » est normal pendant les essais).
select 'Paiements Asaas installés' as controle, case when to_regprocedure('public.asaas_payment_received(uuid,text,bigint,text)') is not null then 'oui' else 'NON' end as resultat
union all select 'Abandon d''un QR possible', case when to_regprocedure('public.asaas_charge_cancel(text,uuid)') is not null then 'oui' else 'NON' end
union all select 'QR Asaas allumé pour les établissements', case when (select asaas_charges from admin_settings where id = 1) then 'oui' else 'non (normal, à allumer après l''essai)' end;
