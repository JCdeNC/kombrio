-- Kombrio · script 090 (01/12/2026, v156, suite de l'audit complet v155, points 9, 11 et 12, accord de JC).
-- Rejouable sans danger : on peut le lancer deux fois, le résultat est le même.
--
--   Point 9.  ANNULER UN VIREMENT EN COURS qui n'est jamais parti chez Inter (guide injoignable, clé jamais confirmée, erreur
--             de l'admin). Réservé à l'admin, motif obligatoire. Les passages redeviennent « reçus » et les ajustements sont
--             détachés : ils partiront dans le prochain virement. Le virement préparé est retiré (il n'a jamais été payé, il
--             n'est ni dans la comptabilité ni dans les déclarations INSS, qui ne prennent que les virements payés) ; tout son
--             contenu est gardé dans le journal (ledger, non modifiable).
--             Refusé si le Pix a été confié à Inter (code Inter présent), si un envoi Inter n'a pas fini clairement (sauf si
--             l'admin confirme avoir vérifié dans le relevé Inter que rien n'est parti), ou si le guide a déjà joint des NFS-e.
--   Point 12. TITULAIRE DIFFÉRENT : quand la banque renvoie un CPF/CNPJ de titulaire qui ne correspond pas à celui du guide
--             (payouts.inter_holder_ok = false), une alerte urgente interne est créée (le guide ne la voit pas) ; l'e-mail aux
--             administrateurs part par le déclencheur habituel des alertes (fonction alerta-admin).
--   Point 11. E-MAILS : un e-mail resté « envoyé » sans numéro Brevo depuis plus de 15 minutes (fonction coupée en plein envoi)
--             est relancé par mail_retry, 3 essais au plus.

-- 1. Lignes de virement : toujours non modifiables, sauf leur suppression par cancel_payout ------------------------------
create or replace function public.payout_lines_readonly() returns trigger
language plpgsql as $$
begin
  if tg_op = 'UPDATE'
     and (to_jsonb(new) - array['nf_number', 'nf_file', 'nf_at']) = (to_jsonb(old) - array['nf_number', 'nf_file', 'nf_at']) then
    return new;
  end if;
  if tg_op = 'DELETE' and coalesce(current_setting('kombrio.payout_cancel', true), '') = 'on' then
    return old;   -- v156 : seulement pendant cancel_payout (réglage local à la transaction)
  end if;
  raise exception 'ligne de virement non modifiable';
end $$;

-- 2. Annulation d'un virement en cours ------------------------------------------------------------------------------------
create or replace function public.cancel_payout(p_payout uuid, p_reason text, p_inter_checked boolean default false) returns jsonb
language plpgsql security definer set search_path = public as $$
declare po payouts; why text := left(trim(coalesce(p_reason, '')), 300); nv int; na int; left_v int; lines jsonb;
begin
  if not is_admin() then raise exception 'réservé à l''administrateur'; end if;
  if length(why) < 3 then return jsonb_build_object('ok', false, 'reason', 'reason'); end if;
  select * into po from payouts where id = p_payout;
  if not found then return jsonb_build_object('ok', false, 'reason', 'status'); end if;
  -- Même verrou que la préparation des virements de ce guide.
  perform pg_advisory_xact_lock(hashtext('kombrio-payout-' || po.guide_id::text));
  select * into po from payouts where id = p_payout for update;
  if po.status <> 'in_progress' then return jsonb_build_object('ok', false, 'reason', 'status'); end if;
  if po.inter_codigo is not null then return jsonb_build_object('ok', false, 'reason', 'inter_sent'); end if;
  if po.inter_sent_at is not null and coalesce(po.inter_status, '') not like 'FALHOU%' and not coalesce(p_inter_checked, false) then
    return jsonb_build_object('ok', false, 'reason', 'inter_unclear', 'inter_status', po.inter_status);
  end if;
  if exists (select 1 from payout_lines where payout_id = po.id and (nf_file is not null or nf_number is not null)) then
    return jsonb_build_object('ok', false, 'reason', 'nf');
  end if;
  if exists (select 1 from inss_declaration_lines d join payout_lines l on l.id = d.payout_line_id where l.payout_id = po.id) then
    return jsonb_build_object('ok', false, 'reason', 'status');
  end if;

  select coalesce(jsonb_agg(jsonb_build_object('partner', partner_id, 'tax_kind', tax_kind, 'gross', gross_cents, 'inss', inss_cents,
                                               'net', net_cents) order by partner_id), '[]'::jsonb)
  into lines from payout_lines where payout_id = po.id;
  update visits set status = 'received', payout_id = null where payout_id = po.id and status = 'payout_pending';
  get diagnostics nv = row_count;
  select count(*) into left_v from visits where payout_id = po.id;
  if left_v > 0 then raise exception 'virement % : % passage(s) dans un état inattendu, annulation arrêtée', po.num, left_v; end if;
  update adjustments set payout_id = null where payout_id = po.id;
  get diagnostics na = row_count;

  perform log_event('admin', 'payout_cancelled', null, null, po.id, jsonb_build_object(
    'num', po.num, 'guide', po.guide_id, 'reason', why, 'cents', po.amount_cents, 'gross', po.gross_cents, 'inss', po.inss_cents,
    'irrf_pf', po.irrf_pf_cents, 'irrf_pj', po.irrf_pj_cents, 'express', po.express, 'created', po.at, 'key_check', po.key_check,
    'inter_status', po.inter_status, 'inter_sent_at', po.inter_sent_at, 'inter_checked', coalesce(p_inter_checked, false),
    'visits', nv, 'adjustments', na, 'lines', lines));
  perform set_config('kombrio.payout_cancel', 'on', true);
  delete from payouts where id = po.id;   -- les lignes partent avec (cascade)
  perform set_config('kombrio.payout_cancel', '', true);
  return jsonb_build_object('ok', true, 'num', po.num, 'visits', nv, 'adjustments', na);
end $$;
revoke execute on function public.cancel_payout(uuid, text, boolean) from public, anon;
grant execute on function public.cancel_payout(uuid, text, boolean) to authenticated;

-- 3. Titulaire Pix différent → alerte urgente interne (+ e-mail admin par le déclencheur des alertes) ---------------------
create or replace function public.payout_holder_alert() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.inter_holder_ok is false and old.inter_holder_ok is distinct from false then
    begin
      insert into alerts (author_kind, guide_id, topic, message, urgent, internal)
      values ('guide', new.guide_id, 'pix', left(format(
        'Virement n° %s : Inter indique un titulaire différent du guide (%s, %s). Vérifier tout de suite avec la banque et le guide (onglet Virements).',
        new.num, coalesce(nullif(new.inter_recebedor_nome, ''), '?'), coalesce(nullif(new.inter_recebedor_doc, ''), '?')), 1000), true, true);
      perform log_event('system', 'payout_holder_mismatch', null, null, new.id,
        jsonb_build_object('num', new.num, 'recebedor', new.inter_recebedor_nome, 'doc', new.inter_recebedor_doc));
    exception when others then
      raise warning 'alerte titulaire impossible : %', sqlerrm;   -- ne jamais bloquer la mise à jour du virement
    end;
  end if;
  return new;
end $$;
revoke execute on function public.payout_holder_alert() from public, anon, authenticated;
drop trigger if exists payouts_holder_alert on payouts;
create trigger payouts_holder_alert after update of inter_holder_ok on payouts for each row execute function public.payout_holder_alert();

-- 4. Relance des e-mails : aussi ceux restés « envoyés » sans numéro Brevo ---------------------------------------------------
create or replace function public.mail_retry() returns integer
language plpgsql security definer set search_path = public as $$
declare m record; n int := 0;
begin
  for m in
    select id, status from mail_outbox
    where (status = 'queued' and created_at < now() - interval '15 minutes' and created_at > now() - interval '3 days')
       or (status = 'failed' and attempts < 3 and created_at > now() - interval '3 days')
       or (status = 'sent' and provider_id is null and attempts < 3 and sent_at < now() - interval '15 minutes'
           and created_at > now() - interval '3 days')   -- v156 : fonction coupée en plein envoi
    order by created_at limit 50
  loop
    update mail_outbox set status = 'queued' where id = m.id and status = 'failed';
    update mail_outbox set status = 'queued', sent_at = null, attempts = attempts + 1,
           last_error = left('relance : resté « envoyé » sans numéro Brevo · ' || coalesce(last_error, ''), 300)
    where id = m.id and status = 'sent' and provider_id is null;
    begin
      perform net.http_post(
        url := 'https://pdgmmucyzixfxzmrtwhh.supabase.co/functions/v1/aviso-email',
        body := jsonb_build_object('id', m.id),
        headers := jsonb_build_object('Content-Type', 'application/json', 'apikey', 'sb_publishable_xAkmmV2JSogQ7F45fp9OAQ_gqGhd6cb'));
      n := n + 1;
    exception when others then null;
    end;
  end loop;
  return n;
end $$;
revoke execute on function public.mail_retry() from public, anon, authenticated;

-- Trace dans le journal --------------------------------------------------------------------------------------------------
insert into ledger (actor_kind, event, data)
values ('system', 'v156_installed', jsonb_build_object('script', '090', 'fixes',
        jsonb_build_array('cancel_payout', 'alerte titulaire Pix différent', 'mail_retry : envoyés sans numéro Brevo')));

-- Résultat : les trois lignes doivent dire « oui ».
select 'Annulation d''un virement (cancel_payout)' as controle,
       case when to_regprocedure('public.cancel_payout(uuid, text, boolean)') is not null
             and not has_function_privilege('anon', 'public.cancel_payout(uuid, text, boolean)', 'execute')
            then 'oui' else 'NON' end as resultat
union all
select 'Alerte titulaire Pix différent',
       case when exists (select 1 from pg_trigger where tgname = 'payouts_holder_alert' and not tgisinternal) then 'oui' else 'NON' end
union all
select 'Relance des e-mails restés « envoyés »',
       case when pg_get_functiondef('public.mail_retry()'::regprocedure) like '%provider_id is null%' then 'oui' else 'NON' end;
