-- 109 · v176 : comparer chaque Pix reçu avec le relevé bancaire avant de le confirmer. Relançable sans effet de bord.
-- Le relevé vient de l'import existant (script 088 : API Inter, OFX ou CSV). Rien n'est confirmé tout seul.
-- États : found (identifiant et montant trouvés) · likely (montant trouvé, assez de lignes pour tous) ·
--         ambiguous (montant trouvé, mais plusieurs paiements l'attendent) · amount (identifiant trouvé, autre montant) ·
--         missing (relevé à jour, rien trouvé) · nodata (relevé pas encore à jour).

create or replace function public.pix_bank_state(p_cents bigint, p_ref text, p_at timestamptz) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare ref text := upper(nullif(trim(coalesce(p_ref, '')), '')); d date := ct_day(coalesce(p_at, now())); l bank_lines; s bank_state;
        n_lines int; n_taken int; n_wait int; covered boolean; j jsonb;
begin
  select * into s from bank_state where id = 1;
  if ref is not null then
    select * into l from bank_lines b where b.amount_cents > 0 and (upper(b.e2e) = ref
        or (length(ref) >= 20 and position(ref in upper(coalesce(b.title, '') || ' ' || coalesce(b.description, '') || ' ' || coalesce(b.counterpart, ''))) > 0))
      order by (b.amount_cents = p_cents) desc, b.day desc limit 1;
    if found then
      return jsonb_build_object('state', case when l.amount_cents = p_cents then 'found' else 'amount' end,
        'day', l.day, 'cents', l.amount_cents, 'from', coalesce(nullif(l.counterpart, ''), l.title));
    end if;
  end if;
  -- Sans identifiant sur la ligne : on compte les entrées du même montant, par origine (jamais deux fois la même entrée).
  -- Une ligne qui porte un autre identifiant que le reçu ne compte pas.
  select coalesce(max(q.n), 0) into n_lines from (select b.origin, count(*)::int as n from bank_lines b
    where b.amount_cents = p_cents and b.day between d - 7 and d + 2 and (b.e2e is null or ref is null) group by b.origin) q;
  if n_lines > 0 then
    select (select count(*) from payments y where y.status = 'verified' and coalesce(y.received_cents, y.amount_cents) = p_cents and ct_day(y.submitted_at) between d - 9 and d + 9)
         + (select count(*) from plan_invoices i where i.status = 'paid' and coalesce(i.received_cents, i.amount_cents) = p_cents and ct_day(coalesce(i.submitted_at, i.paid_at)) between d - 9 and d + 9) into n_taken;
    select (select count(*) from payments y where y.status = 'submitted' and y.amount_cents = p_cents and ct_day(y.submitted_at) between d - 9 and d + 9)
         + (select count(*) from plan_invoices i where i.status = 'submitted' and i.amount_cents = p_cents and ct_day(i.submitted_at) between d - 9 and d + 9) into n_wait;
    if n_lines > n_taken then
      select jsonb_build_object('day', b.day, 'cents', b.amount_cents, 'from', coalesce(nullif(b.counterpart, ''), b.title)) into j
        from bank_lines b where b.amount_cents = p_cents and b.day between d - 7 and d + 2 and (b.e2e is null or ref is null)
        order by abs(b.day - d) limit 1;
      return j || jsonb_build_object('state', case when n_lines - n_taken >= n_wait then 'likely' else 'ambiguous' end, 'lines', n_lines - n_taken, 'waiting', n_wait);
    end if;
  end if;
  covered := (s.last_origin = 'api' and s.last_import > coalesce(p_at, now())) or exists (select 1 from bank_lines b where b.day > d);
  return jsonb_build_object('state', case when covered then 'missing' else 'nodata' end);
end $$;
revoke execute on function public.pix_bank_state(bigint, text, timestamptz) from public, anon, authenticated;

-- Tous les Pix en attente, avec leur état, et la date du dernier relevé.
create or replace function public.admin_pix_check() returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
  if not is_admin() then raise exception 'réservé à l''administrateur'; end if;
  return jsonb_build_object(
    'last_import', (select last_import from bank_state where id = 1), 'last_origin', (select last_origin from bank_state where id = 1),
    'payments', (select coalesce(jsonb_object_agg(y.id, pix_bank_state(y.amount_cents, y.pix_ref, y.submitted_at)), '{}'::jsonb) from payments y where y.status = 'submitted'),
    'invoices', (select coalesce(jsonb_object_agg(i.id, pix_bank_state(i.amount_cents, i.pix_ref, i.submitted_at)), '{}'::jsonb) from plan_invoices i where i.status = 'submitted'));
end $$;
revoke execute on function public.admin_pix_check() from public, anon;
grant execute on function public.admin_pix_check() to authenticated;

-- Confirmer avec contrôle : « found » et « likely » passent ; le reste demande une confirmation consciente, notée au journal.
create or replace function public.verify_payment_checked(p_payment uuid, p_received_cents bigint, p_pix_ref text, p_force boolean default false) returns jsonb
language plpgsql security definer set search_path = public as $$
declare y payments; b jsonb; r jsonb;
begin
  if not is_admin() then raise exception 'réservé à l''administrateur'; end if;
  select * into y from payments where id = p_payment and status = 'submitted' for update;
  if not found then return jsonb_build_object('ok', false, 'reason', 'payment'); end if;
  b := pix_bank_state(y.amount_cents, coalesce(nullif(trim(coalesce(p_pix_ref, '')), ''), y.pix_ref), y.submitted_at);
  if b->>'state' not in ('found', 'likely') and not coalesce(p_force, false) then
    return jsonb_build_object('ok', false, 'reason', 'bank', 'bank', b);
  end if;
  r := verify_payment(p_payment, p_received_cents, p_pix_ref);
  if (r->>'ok')::boolean then
    perform log_event('admin', 'pix_bank_check', null, p_payment, null, b || jsonb_build_object('forced', b->>'state' not in ('found', 'likely')));
  end if;
  return r;
end $$;
revoke execute on function public.verify_payment_checked(uuid, bigint, text, boolean) from public, anon;
grant execute on function public.verify_payment_checked(uuid, bigint, text, boolean) to authenticated;

create or replace function public.admin_invoice_paid_checked(p_invoice uuid, p_cents bigint, p_text text default null, p_force boolean default false) returns jsonb
language plpgsql security definer set search_path = public as $$
declare i plan_invoices; b jsonb; r jsonb;
begin
  if not is_admin() then raise exception 'réservé à l''administrateur'; end if;
  select * into i from plan_invoices where id = p_invoice for update;
  if not found then return jsonb_build_object('ok', false, 'reason', 'invoice'); end if;
  b := pix_bank_state(i.amount_cents, coalesce(nullif(trim(coalesce(p_text, '')), ''), i.pix_ref), i.submitted_at);
  if b->>'state' not in ('found', 'likely') and not coalesce(p_force, false) then
    return jsonb_build_object('ok', false, 'reason', 'bank', 'bank', b);
  end if;
  r := admin_invoice_decide(p_invoice, 'paid', p_cents, p_text);
  if (r->>'ok')::boolean then
    perform log_event('admin', 'pix_bank_check', null, null, null, b || jsonb_build_object('invoice', i.num, 'forced', b->>'state' not in ('found', 'likely')));
  end if;
  return r;
end $$;
revoke execute on function public.admin_invoice_paid_checked(uuid, bigint, text, boolean) from public, anon;
grant execute on function public.admin_invoice_paid_checked(uuid, bigint, text, boolean) to authenticated;

insert into ledger (actor_kind, event, data) select 'system', 'v176_installed', jsonb_build_object('script', '109')
where not exists (select 1 from ledger where event = 'v176_installed');

-- Résultat : deux « oui ».
select 'Contrôle des Pix reçus' as controle, case when to_regprocedure('public.admin_pix_check()') is not null and to_regprocedure('public.verify_payment_checked(uuid,bigint,text,boolean)') is not null then 'oui' else 'NON' end as resultat
union all select 'Contrôle des abonnements', case when to_regprocedure('public.admin_invoice_paid_checked(uuid,bigint,text,boolean)') is not null then 'oui' else 'NON' end;
