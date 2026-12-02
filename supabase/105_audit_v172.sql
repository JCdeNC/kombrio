-- Kombrio · script 105 (02/12/2026, v172, audit v171) : CORRECTIONS AVANT LE PREMIER ÉTABLISSEMENT.
-- Rejouable sans danger. À lancer après le 104, AVANT de publier la v172.
--   1. Une visite contestée suit l'argent réel (Pix vérifié ou refusé, virement payé ou annulé) : elle ne reste plus bloquée. Contrôle C8.
--   2. Baisser une commission : motif obligatoire ; alerte interne à l'Admin au-delà de 30 % (et d'au moins R$ 5).
--   3. La même vente directe (même guide, même montant, moins de 15 minutes) demande une confirmation.
--   4. Un Pix ou un reçu ne sert qu'une fois : commissions, groupe et abonnement.
--   5. Retard : le temps de vérification par Kombrio n'est pas compté, et un 1er refus donne 3 jours pour renvoyer (jamais de suspension pendant ces 3 jours).
--   6. Trésorerie de l'Admin : abonnements et visites contestées comptés.
--   7. Petits points : entreprise fermée = abonnement terminé ; 1re commission annulée = gratuité remise à zéro ; la caisse ne reçoit plus l'offre.

alter table visits add column if not exists late_shift int not null default 0;
alter table visits add column if not exists late_refused_at timestamptz;

create or replace function public.patch_once(p_fn regprocedure, p_mark text, p_from text, p_to text) returns void
language plpgsql as $$
declare src text := pg_get_functiondef(p_fn);
begin
  if position(p_mark in src) > 0 then return; end if;
  if position(p_from in src) = 0 then raise exception '% : texte attendu introuvable, script arrêté', p_fn; end if;
  execute replace(src, p_from, p_to);
end $$;

-- ---------- 1. Contestations ----------
select patch_once('public.verify_payment(uuid,bigint,text)', 'v172',
  'where vi.payment_id = pay.id and vi.status = ''verifying'' loop',
  'where vi.payment_id = pay.id and (vi.status = ''verifying'' or (vi.status = ''disputed'' and vi.prev_status = ''verifying'')) loop   -- v172');
select patch_once('public.verify_payment(uuid,bigint,text)', 'prev_status = case',
  'update visits set status = ''received'', received_cents',
  'update visits set prev_status = case when status = ''disputed'' then ''received'' else prev_status end, status = case when status = ''disputed'' then status else ''received'' end, received_cents');
select patch_once('public.reject_payment(uuid,text)', 'v172',
  '  perform log_event(''admin'', ''payment_rejected''',
  '  -- v172 : la visite contestée est libérée du Pix refusé.
  update visits set prev_status = ''declared'', payment_id = null where payment_id = p_payment and status = ''disputed'' and prev_status = ''verifying'';
  perform log_event(''admin'', ''payment_rejected''');
select patch_once('public.confirm_payout(uuid,text)', 'v172',
  '  perform log_event(''admin'', ''payout_paid''',
  '  update visits set prev_status = ''paid'' where payout_id = p_payout and status = ''disputed'' and prev_status = ''payout_pending'';   -- v172
  perform log_event(''admin'', ''payout_paid''');
select patch_once('public.cancel_payout(uuid,text,boolean)', 'v172',
  '  select count(*) into left_v from visits where payout_id = po.id;',
  '  update visits set prev_status = ''received'', payout_id = null where payout_id = po.id and status = ''disputed'' and prev_status = ''payout_pending'';   -- v172
  select count(*) into left_v from visits where payout_id = po.id;');

-- À la résolution, l'état vient de l'argent réel (répare aussi une contestation ouverte avant ce script).
create or replace function public.resolve_dispute(p_visit uuid, p_note text) returns boolean
language plpgsql security definer set search_path = public as $$
declare v visits; st text; pst text; ost text;
begin
  if not is_admin() then raise exception 'réservé à l''administrateur'; end if;
  if coalesce(trim(p_note), '') = '' then return false; end if;
  select * into v from visits where id = p_visit and status = 'disputed' for update;
  if not found then return false; end if;
  st := coalesce(v.prev_status, 'visited');
  select status into pst from payments where id = v.payment_id;
  select status into ost from payouts where id = v.payout_id;
  if v.payout_id is not null then
    st := case when ost = 'paid' then 'paid' else 'payout_pending' end;
  elsif v.payment_id is not null and pst = 'submitted' then st := 'verifying';
  elsif v.payment_id is not null and pst = 'verified' then
    if v.received_at is null then return false; end if;   -- argent reçu sans partage calculé : ne jamais deviner
    st := 'received';
  elsif st = 'verifying' then
    st := 'declared';
    update visits set payment_id = null where id = v.id;
  end if;
  update visits set status = st, prev_status = null, status_note = p_note where id = v.id;
  perform log_event('admin', 'dispute_resolved', p_visit, null, null, jsonb_build_object('to', st, 'note', p_note));
  return true;
end $$;
revoke execute on function public.resolve_dispute(uuid, text) from public, anon;
grant execute on function public.resolve_dispute(uuid, text) to authenticated;

-- Comptabilité : une visite contestée dont l'argent est reçu garde sa recette.
select patch_once('public.acc_sync_run()', 'v172',
  'case when v.status in (''received'', ''payout_pending'', ''paid'') and v.kombrio_cents is not null then v.kombrio_cents',
  'case when (v.status in (''received'', ''payout_pending'', ''paid'') or (v.status = ''disputed'' and v.received_at is not null)) and v.kombrio_cents is not null then v.kombrio_cents   -- v172');
select patch_once('public.acc_sync_run()', 'v.received_at is not null)' || chr(10) || '             and coalesce(v.declared_cents, 0)',
  'where v.status in (''declared'', ''verifying'', ''received'', ''payout_pending'', ''paid'')' || chr(10),
  'where (v.status in (''declared'', ''verifying'', ''received'', ''payout_pending'', ''paid'') or v.status = ''disputed'' and v.received_at is not null)' || chr(10));

-- ---------- 6. Contrôle C8 et trésorerie ----------
select patch_once('public.books_check()', '''C8''',
  '  -- Position de l''argent (centavos).',
  '  -- C8 (v172) : passages et Pix de l''établissement cohérents.
  select count(*), coalesce(jsonb_agg(jsonb_build_object(''visit'', v.num, ''statut'', v.status, ''pix'', y.status)), ''[]''::jsonb)
  into n, ex
  from visits v left join payments y on y.id = v.payment_id
  where (v.status = ''verifying'' and coalesce(y.status, '''') <> ''submitted'')
     or (v.status in (''visited'', ''zero'', ''declared'', ''cancelled'') and v.payment_id is not null)
     or (v.status in (''received'', ''payout_pending'', ''paid'') and v.payment_id is not null and coalesce(y.status, '''') <> ''verified'')
     or (v.status = ''disputed'' and y.status = ''verified'' and v.received_at is null);
  checks := checks || jsonb_build_object(''code'', ''C8'', ''ok'', n = 0, ''count'', n, ''examples'', (select coalesce(jsonb_agg(e), ''[]''::jsonb) from (select e from jsonb_array_elements(ex) e limit 5) z));

  -- Position de l''argent (centavos).');
select patch_once('public.books_check()', 'plan_invoices',
  '  select coalesce(sum(amount_cents), 0) + coalesce((select sum(d.inss_cents)',
  '  select cash_in + coalesce(sum(received_cents), 0) into cash_in from plan_invoices where status = ''paid'';   -- v172 : abonnements
  select coalesce(sum(amount_cents), 0) + coalesce((select sum(d.inss_cents)');
select patch_once('public.books_check()', 'y2.status',
  'into owed_guides from visits where status in (''received'', ''payout_pending'');',
  'into owed_guides from visits vv where status in (''received'', ''payout_pending'')
    or (status = ''disputed'' and received_at is not null and not exists (select 1 from payouts y2 where y2.id = vv.payout_id and y2.status = ''paid''));');
select patch_once('public.books_check()', 'kombrio_share + coalesce(sum(received_cents)',
  'into kombrio_share from visits where status in (''received'', ''payout_pending'', ''paid'');',
  'into kombrio_share from visits where status in (''received'', ''payout_pending'', ''paid'') or (status = ''disputed'' and received_at is not null);
  select kombrio_share + coalesce(sum(received_cents), 0) into kombrio_share from plan_invoices where status = ''paid'';');

-- ---------- 2. Baisse de la commission ----------
create or replace function public.reduced_alert(p_visit uuid) returns void
language plpgsql security definer set search_path = public as $$
declare v visits; p partners;
begin
  select * into v from visits where id = p_visit;
  if v.computed_cents is null or v.declared_cents >= v.computed_cents * 0.7 or v.computed_cents - v.declared_cents < 500 then return; end if;
  select * into p from partners where id = v.partner_id;
  insert into alerts (author_kind, partner_id, visit_id, topic, message, internal, urgent)
  values ('partner', v.partner_id, v.id, 'amount', left(format('Commission baissée de %s %% : nº %s, calculée R$ %s, déclarée R$ %s. Motif : %s',
    round(100 - v.declared_cents * 100.0 / v.computed_cents), v.num, replace(to_char(v.computed_cents / 100.0, 'FM999990.00'), '.', ','),
    replace(to_char(v.declared_cents / 100.0, 'FM999990.00'), '.', ','), coalesce(v.commission_note, '-')), 1000), true, false);
exception when others then null;   -- une alerte ne bloque jamais la saisie
end $$;
revoke execute on function public.reduced_alert(uuid) from public, anon, authenticated;

select patch_once('public.declare_visit(text,uuid,bigint,bigint,boolean,text,text,text)', 'v172',
  '  if com < 0 or com > calc then return jsonb_build_object(''ok'', false, ''reason'', ''commission''); end if;',
  '  if com < 0 or com > calc then return jsonb_build_object(''ok'', false, ''reason'', ''commission''); end if;
  if com < calc and length(trim(coalesce(p_note, ''''))) < 3 then return jsonb_build_object(''ok'', false, ''reason'', ''note'', ''calc'', calc); end if;   -- v172');
select patch_once('public.declare_visit(text,uuid,bigint,bigint,boolean,text,text,text)', 'reduced_alert',
  '  if p_photo is not null then
    insert into visit_bill_photos',
  '  if com < calc then perform reduced_alert(v.id); end if;
  if p_photo is not null then
    insert into visit_bill_photos');

-- ---------- 3. Vente directe en double ----------
do $$ declare src text; f regprocedure := to_regprocedure('public.record_bill(text,text,text,bigint,integer,text,text,text,bigint)'); a text; b text; begin
  if f is null then return; end if;
  src := pg_get_functiondef(f);
  a := 'p_commission_cents bigint DEFAULT NULL::bigint)';
  b := '    -- v135 : plusieurs ventes du même guide le même jour au même endroit';
  if position(a in src) = 0 or position(b in src) = 0 then raise exception 'record_bill : texte attendu introuvable, script arrêté'; end if;
  src := replace(src, a, 'p_commission_cents bigint DEFAULT NULL::bigint, p_force boolean DEFAULT false)');
  src := replace(src, b, '    -- v172 : même guide, même montant, il y a moins de 15 minutes : demander avant d''enregistrer deux fois.
    if not coalesce(p_force, false) then
      select * into v from visits x where x.partner_id = p.id and x.guide_id = g.id and x.direct and x.status <> ''cancelled''
        and x.invoice_cents = p_invoice_cents and x.at > now() - interval ''15 minutes'' order by x.at desc limit 1;
      if found then return jsonb_build_object(''ok'', false, ''reason'', ''maybe_duplicate'', ''num'', v.num,
        ''minutes'', greatest(0, floor(extract(epoch from now() - v.at) / 60))::int); end if;
      v := null;
    end if;
' || b);
  execute src;
  drop function public.record_bill(text,text,text,bigint,integer,text,text,text,bigint);
end $$;
grant execute on function public.record_bill(text,text,text,bigint,integer,text,text,text,bigint,boolean) to anon, authenticated;
-- L'ancienne vente sans QR (plus utilisée par l'app) garde son comportement.
create or replace function public.record_direct_sale(p_partner_token text, p_guide text, p_invoice_cents bigint, p_people integer default 1,
  p_commission_cents bigint default null, p_note text default null, p_photo text default null) returns jsonb
language sql security definer set search_path = public as $$
  select record_bill(p_partner_token, p_guide, null, p_invoice_cents, coalesce(p_people, 1), null, p_photo, p_note, p_commission_cents, true)
$$;

-- ---------- 4. Un Pix, un reçu, une seule fois ----------
create or replace function public.pix_taken(p_ref text, p_hash text, p_payment uuid default null, p_invoice uuid default null) returns boolean
language sql stable security definer set search_path = public as $$
  with r as (select upper(nullif(trim(coalesce(p_ref, '')), '')) ref)
  select exists (select 1 from payments y, r where y.status <> 'rejected' and y.id is distinct from p_payment
                   and (y.receipt_hash = p_hash or upper(trim(y.pix_ref)) = r.ref))
      or exists (select 1 from plan_invoices i, r where i.status <> 'cancelled' and i.id is distinct from p_invoice
                   and (i.receipt_hash = p_hash or upper(trim(i.pix_ref)) = r.ref))
$$;
revoke execute on function public.pix_taken(text, text, uuid, uuid) from public, anon, authenticated;

select patch_once('public.submit_payment(text,uuid[],text,text,jsonb)', 'pix_taken',
  'if exists (select 1 from plan_invoices where receipt_hash = md5(p_receipt->>''data'')) then',
  'if pix_taken(p_pix_ref, md5(p_receipt->>''data'')) then');
select patch_once('public.submit_group_payment(text,uuid[],text,text,jsonb)', 'pix_taken',
  '  select count(*), sum(v.declared_cents + v.fee_cents) into cnt, total',
  '  if pix_taken(p_pix_ref, md5(p_receipt->>''data'')) then return jsonb_build_object(''ok'', false, ''reason'', ''duplicate''); end if;   -- v172
  select count(*), sum(v.declared_cents + v.fee_cents) into cnt, total');
select patch_once('public.verify_payment(uuid,bigint,text)', 'pix_taken',
  '  begin
    update payments set status = ''verified''',
  '  if pix_taken(coalesce(nullif(trim(coalesce(p_pix_ref, '''')), ''''), pay.pix_ref), pay.receipt_hash, pay.id) then return jsonb_build_object(''ok'', false, ''reason'', ''duplicate''); end if;
  begin
    update payments set status = ''verified''');
select patch_once('public.partner_invoice_submit(text,uuid,text,jsonb)', 'pix_taken',
  'if exists (select 1 from payments where receipt_hash = h or (ref is not null and pix_ref = ref)) or exists (select 1 from plan_invoices where id <> i.id and (receipt_hash = h or (ref is not null and pix_ref = ref))) then',
  'if pix_taken(ref, h, null, i.id) then');
select patch_once('public.admin_invoice_decide(uuid,text,bigint,text)', 'pix_taken',
  'if tx is not null and (exists (select 1 from payments where pix_ref = tx) or exists (select 1 from plan_invoices where id <> i.id and pix_ref = tx)) then',
  'if pix_taken(coalesce(tx, i.pix_ref), i.receipt_hash, null, i.id) then');

-- ---------- 5. Retards ----------
select patch_once('public.partner_oldest_due(uuid)', 'late_shift', '+ s.late_pay_days)', '+ s.late_pay_days + v.late_shift)');
select patch_once('public.late_run()', 'late_shift', '+ s.late_pay_days) >= s.late_warn_days', '+ s.late_pay_days + v.late_shift) >= s.late_warn_days');
select patch_once('public.late_run()', 'late_refused_at', 'if d >= s.late_suspend_days and p.paused_late_at is null then',
  'if d >= s.late_suspend_days and p.paused_late_at is null and not exists (select 1 from visits where partner_id = p.id and status = ''declared'' and late_refused_at > now() - interval ''3 days'') then');
select patch_once('public.reject_payment(uuid,text)', 'late_shift',
  '  update visits set status = ''declared'', payment_id = null where',
  '  update visits v set late_shift = v.late_shift + greatest(0, (now() at time zone ''America/Sao_Paulo'')::date - (y.submitted_at at time zone ''America/Sao_Paulo'')::date)
           + case when v.late_refused_at is null then 3 else 0 end, late_refused_at = coalesce(v.late_refused_at, now())
  from payments y where y.id = p_payment and v.payment_id = p_payment;
  update visits set status = ''declared'', payment_id = null where');

-- ---------- 7. Petits points ----------
select patch_once('public.company_leave(text)', 'v172',
  '    update partner_groups set owner_partner_id = null where id = g.id;',
  '    update partner_groups set owner_partner_id = null where id = g.id;
    update plan_subscriptions set ended_at = now() where group_id = g.id and ended_at is null;   -- v172 : plus d''abonnement sans entreprise');
select patch_once('public.cancel_visit(uuid,text)', 'v172',
  '  perform log_event(''admin'', ''visit_cancelled''',
  '  -- v172 : la gratuité avait commencé sur cette seule commission : elle recommencera à la prochaine.
  update partners p set trial_start = null, trial_until = null from visits c, ledger l, admin_settings s
  where c.id = p_visit and p.id = c.partner_id and s.id = 1 and l.event = ''trial_started'' and l.visit_id = p_visit
    and p.trial_start is not null and p.trial_until = p.trial_start + s.trial_days - 1
    and not exists (select 1 from visits o where o.partner_id = p.id and o.id <> p_visit and o.mode = 2 and o.status not in (''cancelled'', ''visited'', ''zero'') and o.at >= p.trial_start);
  perform log_event(''admin'', ''visit_cancelled''');
select patch_once('public.partner_space(text)', 'v172',
  '''mode2_terms'', case when a.kind <> ''staff'' then partner_mode2_terms(p.id) end,',
  '''mode2_terms'', case a.kind when ''manager'' then partner_mode2_terms(p.id) when ''staff'' then null else partner_mode2_terms(p.id) - array[''plan'', ''late'', ''trial''] end,   -- v172');
drop function public.patch_once(regprocedure, text, text, text);

insert into ledger (actor_kind, event, data) select 'system', 'v172_installed', jsonb_build_object('script', '105')
where not exists (select 1 from ledger where event = 'v172_installed');

-- Résultat : sept « oui ».
select 'Contestation : suit l''argent réel' as controle, case when pg_get_functiondef('public.verify_payment(uuid,bigint,text)'::regprocedure) like '%v172%' and pg_get_functiondef('public.resolve_dispute(uuid,text)'::regprocedure) like '%payout_pending%' then 'oui' else 'NON' end as resultat
union all select 'Contrôle C8 et trésorerie', case when pg_get_functiondef('public.books_check()'::regprocedure) like '%C8%' and pg_get_functiondef('public.books_check()'::regprocedure) like '%plan_invoices%' then 'oui' else 'NON' end
union all select 'Baisse : motif et alerte', case when pg_get_functiondef('public.declare_visit(text,uuid,bigint,bigint,boolean,text,text,text)'::regprocedure) like '%reduced_alert%' then 'oui' else 'NON' end
union all select 'Vente en double : confirmation', case when to_regprocedure('public.record_bill(text,text,text,bigint,integer,text,text,text,bigint,boolean)') is not null and to_regprocedure('public.record_bill(text,text,text,bigint,integer,text,text,text,bigint)') is null then 'oui' else 'NON' end
union all select 'Un Pix ne sert qu''une fois', case when pg_get_functiondef('public.submit_group_payment(text,uuid[],text,text,jsonb)'::regprocedure) like '%pix_taken%' and pg_get_functiondef('public.admin_invoice_decide(uuid,text,bigint,text)'::regprocedure) like '%pix_taken%' then 'oui' else 'NON' end
union all select 'Retards : vérification non comptée', case when pg_get_functiondef('public.partner_oldest_due(uuid)'::regprocedure) like '%late_shift%' and pg_get_functiondef('public.reject_payment(uuid,text)'::regprocedure) like '%late_shift%' then 'oui' else 'NON' end
union all select 'Petits points', case when pg_get_functiondef('public.company_leave(text)'::regprocedure) like '%v172%' and pg_get_functiondef('public.cancel_visit(uuid,text)'::regprocedure) like '%v172%' and pg_get_functiondef('public.partner_space(text)'::regprocedure) like '%v172%' then 'oui' else 'NON' end;
