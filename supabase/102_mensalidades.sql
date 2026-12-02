-- Kombrio · script 102 (02/12/2026, v169, décisions de JC) : ABONNEMENT PAR PIX SÉPARÉ (étape 5).
-- Rejouable sans danger. À lancer après le 101. Sans effet tant que les offres sont fermées (plans_open).
--   - Une mensualité par mois et par abonnement payant : créée le 1er (ou le jour où l'abonnement commence, au prorata), à payer
--     avant le 10 (ou sous 7 jours). Monter d'offre en cours de mois : seule la différence est due.
--   - Pix, reçu, vérification et historique à part : le circuit des commissions n'est pas touché.
--   - Impayé : rappel 3 jours après l'échéance ; à 7 jours, les outils payants se mettent en pause. Jamais les commissions, jamais montré aux guides.
--   - Comptabilité : recette « assinaturas » (3.1.1.03) distincte, créance 1.1.2.03, rapprochement bancaire.

create sequence if not exists plan_invoice_num;
create table if not exists plan_invoices (
  id uuid primary key default gen_random_uuid(), num bigint not null unique default nextval('plan_invoice_num'),
  subscription_id uuid not null references plan_subscriptions, payer_id uuid not null references partners, group_id uuid references partner_groups on delete set null,
  month date not null check (extract(day from month) = 1), plan text not null references plans, amount_cents bigint not null check (amount_cents > 0),
  detail jsonb not null default '{}', issued_on date not null, due_on date not null,
  status text not null default 'open' check (status in ('open', 'submitted', 'paid', 'cancelled')),
  pix_ref text, receipt jsonb, receipt_hash text, submitted_at timestamptz, paid_at timestamptz, received_cents bigint, note text,
  nfse_number text, created_at timestamptz not null default now()
);
create unique index if not exists plan_invoices_once on plan_invoices (subscription_id, month) where status <> 'cancelled';
create unique index if not exists plan_invoices_receipt on plan_invoices (receipt_hash) where receipt_hash is not null;
create unique index if not exists plan_invoices_ref on plan_invoices (pix_ref) where pix_ref is not null;
create index if not exists plan_invoices_payer on plan_invoices (payer_id, status);
alter table plan_invoices enable row level security;
drop policy if exists "admin lit les mensualités" on plan_invoices;
create policy "admin lit les mensualités" on plan_invoices for select using (is_admin());

-- Total mensuel d'un abonnement (lojas propres du groupe comptées le jour même).
create or replace function public.plan_month_total(s plan_subscriptions) returns bigint
language sql stable security definer set search_path = public as $$
  select s.price_cents + case when s.group_id is null then 0 else
    greatest(0, (select count(*) from partners where group_id = s.group_id and ownership = 'own' and status = 'active')::int - s.included_shops) * coalesce(s.extra_shop_cents, 0) end
$$;
revoke execute on function public.plan_month_total(plan_subscriptions) from public, anon, authenticated;

-- Crée les mensualités dues ce mois-ci (chaque jour, et tout de suite après un choix).
create or replace function public.plan_invoice_run(p_sub uuid default null) returns int
language plpgsql security definer set search_path = public as $$
declare s plan_subscriptions; today date := (now() at time zone 'America/Sao_Paulo')::date; m date; nd int; st date; tot bigint; amt bigint; cred bigint; payer partners; n int := 0; inv plan_invoices; fr boolean;
begin
  if not (select plans_open from admin_settings where id = 1) then return 0; end if;
  m := date_trunc('month', today)::date; nd := extract(day from (m + interval '1 month - 1 day'))::int;
  for s in select x.* from plan_subscriptions x where x.ended_at is null and (p_sub is null or x.id = p_sub)
             and not exists (select 1 from plan_invoices i where i.subscription_id = x.id and i.month = m and i.status <> 'cancelled') loop
    select * into payer from partners where id = coalesce(s.partner_id, (select owner_partner_id from partner_groups where id = s.group_id));
    continue when payer.id is null or payer.status not in ('active', 'paused');
    -- Une loja propre dont le groupe a une offre ne paie pas la sienne.
    continue when s.partner_id is not null and payer.ownership = 'own' and exists (select 1 from plan_subscriptions g where g.group_id = payer.group_id and g.ended_at is null);
    st := coalesce(s.billing_from, greatest((s.started_at at time zone 'America/Sao_Paulo')::date, coalesce(payer.trial_until + 1, '2000-01-01'::date)));
    continue when st > today;
    tot := plan_month_total(s);
    continue when tot <= 0;
    amt := case when st <= m then tot else round(tot::numeric * (nd - extract(day from st)::int + 1) / nd)::bigint end;
    -- Différence si une autre offre a déjà été facturée ce mois-ci (montée en gamme, ou lojas qui passent au Business).
    select coalesce(sum(round((i.detail->>'month_total')::numeric * (nd - extract(day from st)::int + 1) / nd)), 0)::bigint into cred
    from plan_invoices i join plan_subscriptions o on o.id = i.subscription_id
    where i.month = m and i.status <> 'cancelled' and o.id <> s.id and o.ended_at is not null
      and (o.partner_id = s.partner_id or o.group_id = s.group_id or (s.group_id is not null and o.partner_id in (select id from partners where group_id = s.group_id and ownership = 'own')));
    amt := amt - cred;
    continue when amt <= 0;
    insert into plan_invoices (subscription_id, payer_id, group_id, month, plan, amount_cents, detail, issued_on, due_on)
    values (s.id, payer.id, s.group_id, m, s.plan, amt, jsonb_build_object('month_total', tot, 'from', greatest(st, m), 'days', case when st <= m then nd else nd - extract(day from st)::int + 1 end, 'of', nd, 'credit', cred),
            today, greatest(m + 9, today + case when st > m or today > m + 2 then 7 else 0 end)) returning * into inv;
    n := n + 1;
    perform log_event('system', 'plan_invoice_issued', null, null, null, jsonb_build_object('invoice', inv.num, 'payer', payer.id, 'plan', s.plan, 'cents', amt));
    fr := payer.lang = 'fr';
    perform queue_mail('broadcast', payer.manager_email, jsonb_build_object('plan_key', inv.id || '|new', 'lang', case when fr then 'fr' else 'pt' end, 'level', 'important', 'name', coalesce(payer.manager_name, payer.name), 'app', 'partner',
      'title', case when fr then 'Votre abonnement Kombrio de ' else 'Sua assinatura Kombrio de ' end || to_char(m, 'MM/YYYY'),
      'body', case when fr then 'Abonnement ' || initcap(s.plan) || ' : R$ ' || replace(to_char(amt / 100.0, 'FM999990.00'), '.', ',') || ', à payer par Pix avant le ' || to_char(inv.due_on, 'DD/MM/YYYY') || ', onglet Payer, bloc Abonnement. Il est séparé de vos commissions.'
              else 'Assinatura ' || initcap(s.plan) || ': R$ ' || replace(to_char(amt / 100.0, 'FM999990.00'), '.', ',') || ', a pagar por Pix até ' || to_char(inv.due_on, 'DD/MM/YYYY') || ', aba Pagar, bloco Plano. Ela é separada das suas comissões.' end));
  end loop;
  return n;
end $$;
revoke execute on function public.plan_invoice_run(uuid) from public, anon, authenticated;

-- Impayé depuis 7 jours après l'échéance : outils payants en pause (l'établissement, ou toutes les lojas propres du groupe).
create or replace function public.plan_overdue(p_partner uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from plan_invoices i join partners p on p.id = p_partner
    where i.status = 'open' and i.due_on + 7 < (now() at time zone 'America/Sao_Paulo')::date and (i.payer_id = p.id and i.group_id is null or (i.group_id = p.group_id and p.ownership = 'own')))
$$;
revoke execute on function public.plan_overdue(uuid) from public, anon, authenticated;

create or replace function public.plan_invoice_reminders() returns int
language plpgsql security definer set search_path = public as $$
declare i record; today date := (now() at time zone 'America/Sao_Paulo')::date; st text; fr boolean; n int := 0;
begin
  if not (select plans_open from admin_settings where id = 1) then return 0; end if;
  for i in select v.*, p.lang, p.manager_email, p.manager_name, p.name as pname from plan_invoices v join partners p on p.id = v.payer_id where v.status = 'open' and v.due_on + 3 <= today loop
    st := case when i.due_on + 7 < today then 'pause' else 'r3' end;
    continue when exists (select 1 from mail_outbox where payload->>'plan_key' = i.id || '|' || st);
    fr := i.lang = 'fr';
    perform queue_mail('broadcast', i.manager_email, jsonb_build_object('plan_key', i.id || '|' || st, 'lang', case when fr then 'fr' else 'pt' end, 'level', 'important', 'name', coalesce(i.manager_name, i.pname), 'app', 'partner',
      'title', case st when 'r3' then case when fr then 'Abonnement Kombrio à régler' else 'Assinatura Kombrio em aberto' end else case when fr then 'Vos outils payants sont en pause' else 'As suas ferramentas pagas estão em pausa' end end,
      'body', case when fr then 'L''abonnement nº ' || i.num || ' (R$ ' || replace(to_char(i.amount_cents / 100.0, 'FM999990.00'), '.', ',') || ') était à payer avant le ' || to_char(i.due_on, 'DD/MM/YYYY') || '. ' ||
          case st when 'r3' then 'Sans paiement, les outils de votre offre se mettent en pause le ' || to_char(i.due_on + 8, 'DD/MM/YYYY') || '. Vos commissions ne sont pas touchées.' else 'Ils reviennent dès le paiement, avec tous vos réglages. Vos commissions ne sont pas touchées.' end
        else 'A assinatura nº ' || i.num || ' (R$ ' || replace(to_char(i.amount_cents / 100.0, 'FM999990.00'), '.', ',') || ') venceu em ' || to_char(i.due_on, 'DD/MM/YYYY') || '. ' ||
          case st when 'r3' then 'Sem o pagamento, as ferramentas do seu plano entram em pausa em ' || to_char(i.due_on + 8, 'DD/MM/YYYY') || '. As suas comissões não são afetadas.' else 'Elas voltam assim que você pagar, com todos os seus ajustes. As suas comissões não são afetadas.' end end));
    n := n + 1;
  end loop;
  return n;
end $$;
revoke execute on function public.plan_invoice_reminders() from public, anon, authenticated;

-- Partenaire : ses mensualités (les siennes ; celles du groupe pour le responsável) et l'envoi du Pix.
create or replace function public.partner_invoices(p_manager_token text) returns jsonb
language sql stable security definer set search_path = public as $$
  select coalesce(jsonb_agg(jsonb_build_object('id', i.id, 'num', i.num, 'month', i.month, 'plan', i.plan, 'cents', i.amount_cents, 'detail', i.detail, 'due', i.due_on, 'status', i.status,
      'paid_at', i.paid_at, 'note', i.note, 'nfse', i.nfse_number, 'group', i.group_id is not null) order by i.month desc, i.num desc), '[]'::jsonb)
  from partners p join plan_invoices i on i.payer_id = p.id and i.status <> 'cancelled'
  where p_manager_token is not null and p.manager_token = p_manager_token
$$;
grant execute on function public.partner_invoices(text) to anon, authenticated;

create or replace function public.partner_invoice_submit(p_manager_token text, p_invoice uuid, p_pix_ref text, p_receipt jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare p partners; i plan_invoices; ref text := nullif(trim(coalesce(p_pix_ref, '')), ''); h text;
begin
  select * into p from partners where p_manager_token is not null and manager_token = p_manager_token and status in ('active', 'paused');
  if not found then return jsonb_build_object('ok', false, 'reason', 'partner'); end if;
  if p_receipt is null or coalesce(p_receipt->>'data', '') = '' or length(p_receipt->>'data') > 4000000 then return jsonb_build_object('ok', false, 'reason', 'receipt'); end if;
  select * into i from plan_invoices where id = p_invoice and payer_id = p.id and status = 'open' for update;
  if not found then return jsonb_build_object('ok', false, 'reason', 'visits'); end if;
  h := md5(p_receipt->>'data');
  -- Un même reçu ou Pix ne sert jamais deux fois, ni pour une commission.
  if exists (select 1 from payments where receipt_hash = h or (ref is not null and pix_ref = ref)) or exists (select 1 from plan_invoices where id <> i.id and (receipt_hash = h or (ref is not null and pix_ref = ref))) then
    return jsonb_build_object('ok', false, 'reason', 'duplicate'); end if;
  update plan_invoices set status = 'submitted', pix_ref = ref, receipt = p_receipt, receipt_hash = h, submitted_at = now(), note = null where id = i.id;
  perform log_event('manager', 'plan_invoice_submitted', null, null, null, jsonb_build_object('invoice', i.num, 'cents', i.amount_cents));
  return jsonb_build_object('ok', true, 'num', i.num);
exception when unique_violation then return jsonb_build_object('ok', false, 'reason', 'duplicate');
end $$;
grant execute on function public.partner_invoice_submit(text, uuid, text, jsonb) to anon, authenticated;

-- Admin : confirmer (montant exact), refuser (motif), annuler (motif), numéro de NFS-e.
create or replace function public.admin_invoice_decide(p_invoice uuid, p_action text, p_cents bigint default null, p_text text default null) returns jsonb
language plpgsql security definer set search_path = public as $$
declare i plan_invoices; tx text := nullif(left(trim(coalesce(p_text, '')), 200), ''); p partners;
begin
  if not is_admin() then raise exception 'réservé à l''administrateur'; end if;
  select * into i from plan_invoices where id = p_invoice for update;
  if not found then return jsonb_build_object('ok', false, 'reason', 'invoice'); end if;
  if p_action = 'paid' then
    if i.status not in ('open', 'submitted') then return jsonb_build_object('ok', false, 'reason', 'status'); end if;
    if p_cents is distinct from i.amount_cents then return jsonb_build_object('ok', false, 'reason', 'mismatch', 'expected', i.amount_cents); end if;
    if tx is not null and (exists (select 1 from payments where pix_ref = tx) or exists (select 1 from plan_invoices where id <> i.id and pix_ref = tx)) then return jsonb_build_object('ok', false, 'reason', 'duplicate'); end if;
    update plan_invoices set status = 'paid', paid_at = now(), received_cents = p_cents, pix_ref = coalesce(tx, pix_ref) where id = i.id;
  elsif p_action = 'reject' then
    if i.status <> 'submitted' then return jsonb_build_object('ok', false, 'reason', 'status'); end if;
    if tx is null then return jsonb_build_object('ok', false, 'reason', 'motif'); end if;
    update plan_invoices set status = 'open', pix_ref = null, receipt = null, receipt_hash = null, submitted_at = null, note = tx where id = i.id;
  elsif p_action = 'cancel' then
    if i.status = 'paid' then return jsonb_build_object('ok', false, 'reason', 'status'); end if;
    if tx is null then return jsonb_build_object('ok', false, 'reason', 'motif'); end if;
    update plan_invoices set status = 'cancelled', note = tx where id = i.id;
  elsif p_action = 'nfse' then
    if tx is null then return jsonb_build_object('ok', false, 'reason', 'number'); end if;
    update plan_invoices set nfse_number = tx where id = i.id;
  else return jsonb_build_object('ok', false, 'reason', 'action'); end if;
  perform log_event('admin', 'plan_invoice_' || p_action, null, null, null, jsonb_build_object('invoice', i.num, 'cents', i.amount_cents, 'text', tx));
  if p_action in ('paid', 'reject') then
    select * into p from partners where id = i.payer_id;
    perform queue_mail('broadcast', p.manager_email, jsonb_build_object('plan_key', i.id || '|' || p_action || '|' || coalesce(i.submitted_at::text, ''), 'lang', case when p.lang = 'fr' then 'fr' else 'pt' end, 'level', 'important', 'name', coalesce(p.manager_name, p.name), 'app', 'partner',
      'title', case when p.lang = 'fr' then 'Abonnement nº ' || i.num || case p_action when 'paid' then ' : paiement confirmé' else ' : paiement non confirmé' end else 'Assinatura nº ' || i.num || case p_action when 'paid' then ': pagamento confirmado' else ': pagamento não confirmado' end end,
      'body', case when p_action = 'paid' then case when p.lang = 'fr' then 'Merci, votre Pix est bien arrivé.' else 'Obrigado, o seu Pix chegou.' end
              else case when p.lang = 'fr' then 'Motif : ' || tx || '. Renvoyez le bon reçu dans l''onglet Payer.' else 'Motivo: ' || tx || '. Envie o comprovante certo na aba Pagar.' end end));
  end if;
  return jsonb_build_object('ok', true);
exception when unique_violation then return jsonb_build_object('ok', false, 'reason', 'duplicate');
end $$;
revoke execute on function public.admin_invoice_decide(uuid, text, bigint, text) from public, anon;
grant execute on function public.admin_invoice_decide(uuid, text, bigint, text) to authenticated;

-- Comptabilité ---------------------------------------------------------------------------------------------------------------
insert into acc_accounts (code, name_pt, name_fr, kind, nature, analytic, sort, system) values
  ('1.1.2.03', 'Assinaturas a receber', 'Abonnements à recevoir', 'ativo', 'D', true, 15, true),
  ('3.1.1.03', 'Receita de assinaturas', 'Recettes d''abonnements', 'receita', 'C', true, 54, true)
on conflict (code) do nothing;
alter table acc_entries drop constraint if exists acc_entries_source_check;
alter table acc_entries add constraint acc_entries_source_check check (source in ('payment', 'visit', 'visit_rev', 'expense_simple', 'payout', 'adj', 'adj_settle', 'expense', 'reward', 'reward_paid',
  'inss_paid', 'das', 'prolabore', 'bank', 'manual', 'capital', 'year_close', 'plan_rev', 'plan_pay'));
alter table bank_lines drop constraint if exists bank_lines_match_kind_check;
alter table bank_lines add constraint bank_lines_match_kind_check check (match_kind in ('payment', 'payout', 'expense', 'inss', 'reward', 'adj', 'expense_simple', 'plan'));

create or replace function public.patch_once(p_fn regprocedure, p_mark text, p_from text, p_to text) returns void
language plpgsql as $$
declare src text := pg_get_functiondef(p_fn);
begin
  if position(p_mark in src) > 0 then return; end if;
  if position(p_from in src) = 0 then raise exception '% : texte attendu introuvable, script arrêté', p_fn; end if;
  execute replace(src, p_from, p_to);
end $$;
select patch_once('public.acc_sync_run()', 'plan_rev', '  -- 8. Mois terminés et encore ouverts', '  -- 7 bis. Abonnements (v169) : créance et recette à l''émission, banque au Pix confirmé.
  for r in select i.id, i.num, i.amount_cents c, i.issued_on d, i.status st2, ct_day(i.paid_at) dp, i.pix_ref, pa.name pname
           from plan_invoices i join partners pa on pa.id = i.payer_id where i.status <> ''cancelled'' and (i.issued_on >= st or (i.status = ''paid'' and ct_day(i.paid_at) >= st)) loop
    if r.d >= st then
      k := acc_post(''plan_rev'', r.id::text, r.d, ''Assinatura nº '' || r.num || '' · '' || r.pname, ''ASS-'' || r.num, jsonb_build_array(acc_l(''1.1.2.03'', r.c), acc_l(''3.1.1.03'', -r.c)));
      seen := seen || (''plan_rev|'' || r.id); cnt[greatest(k, 1)] := cnt[greatest(k, 1)] + (k > 0)::int;
    end if;
    if r.st2 = ''paid'' and r.dp >= st then
      k := acc_post(''plan_pay'', r.id::text, greatest(r.dp, r.d), ''Assinatura nº '' || r.num || '' recebida · '' || r.pname, ''ASS-'' || r.num,
        jsonb_build_array(acc_l(''1.1.1.01'', r.c), acc_l(case when r.d >= st then ''1.1.2.03'' else ''3.1.1.03'' end, -r.c)));
      seen := seen || (''plan_pay|'' || r.id); cnt[greatest(k, 1)] := cnt[greatest(k, 1)] + (k > 0)::int;
    end if;
  end loop;

  -- 8. Mois terminés et encore ouverts');
select patch_once('public.acc_sync_run()', '''prolabore'', ''plan_rev''', '''das'', ''prolabore'')', '''das'', ''prolabore'', ''plan_rev'', ''plan_pay'')');
select patch_once('public.bank_auto()', '''plan''', '      if mk is null then
        select ''expense'', x.id::text into mk, mi from kombrio_expenses x
         where x.category = ''pix_validation_return''', '      if mk is null then   -- v169 : abonnement
        select ''plan'', i.id::text into mk, mi from plan_invoices i
         where i.status = ''paid'' and i.received_cents = l.amount_cents and ((l.e2e is not null and i.pix_ref = l.e2e) or abs(ct_day(i.paid_at) - l.day) <= 7)
           and not exists (select 1 from bank_lines b where b.match_kind = ''plan'' and b.match_id = i.id::text)
         order by (l.e2e is not null and i.pix_ref = l.e2e) desc limit 1;
      end if;
      if mk is null then
        select ''expense'', x.id::text into mk, mi from kombrio_expenses x
         where x.category = ''pix_validation_return''');
-- Outils en pause si impayé ; un reçu d'abonnement ne sert pas pour une commission ; mensualité créée dès le choix.
select patch_once('public.feature_open(uuid,text)', 'plan_overdue', 'else exists (select 1 from plans x where x.code = coalesce(partner_plan(p.id)->>''plan'', ''essencial'')', 'else exists (select 1 from plans x where x.code = case when plan_overdue(p.id) then ''essencial'' else coalesce(partner_plan(p.id)->>''plan'', ''essencial'') end');
select patch_once('public.submit_payment(text,uuid[],text,text,jsonb)', 'plan_invoices', '  select count(*), sum(declared_cents + fee_cents) into cnt, total from visits', '  if exists (select 1 from plan_invoices where receipt_hash = md5(p_receipt->>''data'')) then return jsonb_build_object(''ok'', false, ''reason'', ''duplicate''); end if;
  select count(*), sum(declared_cents + fee_cents) into cnt, total from visits');
select patch_once('public.partner_choose_plan(text,text)', 'plan_invoice_run', '  return jsonb_build_object(''ok'', true, ''when'', ''now'', ''billing_from'', bill);', '  perform plan_invoice_run(null);
  return jsonb_build_object(''ok'', true, ''when'', ''now'', ''billing_from'', bill);');
select patch_once('public.plan_apply_due()', 'plan_invoice_run', '  return n;', '  perform plan_invoice_run(null); perform plan_invoice_reminders();   -- v169
  return n;');
select patch_once('public.partner_plans(text)', 'overdue', '''trial'', partner_trial(p.id),', '''trial'', partner_trial(p.id), ''overdue'', plan_overdue(p.id),');
drop function public.patch_once(regprocedure, text, text, text);

insert into ledger (actor_kind, event, data) select 'system', 'v169_installed', jsonb_build_object('script', '102')
where not exists (select 1 from ledger where event = 'v169_installed');

-- Résultat : quatre « oui », puis « fermé ».
select 'Mensualités et Pix séparé' as controle, case when to_regclass('public.plan_invoices') is not null and to_regprocedure('public.partner_invoice_submit(text,uuid,text,jsonb)') is not null then 'oui' else 'NON' end as resultat
union all select 'Vérification par l''admin', case when to_regprocedure('public.admin_invoice_decide(uuid,text,bigint,text)') is not null then 'oui' else 'NON' end
union all select 'Comptabilité (assinaturas)', case when pg_get_functiondef('public.acc_sync_run()'::regprocedure) like '%''plan_rev'', ''plan_pay'')%' and pg_get_functiondef('public.bank_auto()'::regprocedure) like '%plan_invoices%'
  and exists (select 1 from acc_accounts where code = '3.1.1.03') then 'oui' else 'NON' end
union all select 'Outils en pause si impayé', case when pg_get_functiondef('public.feature_open(uuid,text)'::regprocedure) like '%plan_overdue%' then 'oui' else 'NON' end
union all select 'Choix par les partenaires', case when (select plans_open from admin_settings where id = 1) then 'ouvert' else 'fermé' end;
