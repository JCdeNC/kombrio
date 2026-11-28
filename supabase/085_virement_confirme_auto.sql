-- Kombrio v149 (28/11/2026, audit « moins de validations », décision de JC) : CONFIRMATION AUTOMATIQUE DES VIREMENTS.
-- Le guide confirme toujours « Recebi » ou « Não recebi » dans l'app. S'il ne répond pas dans les 7 jours qui suivent
-- le virement, le virement est considéré comme reçu (received_status = 'confirmed'), et c'est noté dans le journal.
-- Un guide qui a répondu « Não recebi » n'est jamais touché. Tous les jours à 9 h (heure de Rio). Peut être relancé sans danger.

create or replace function public.auto_confirm_payouts() returns integer
language plpgsql security definer set search_path = public as $$
declare po payouts; n integer := 0;
begin
  for po in
    update payouts set received_status = 'confirmed', received_at = now()
    where status = 'paid' and received_status = 'waiting' and coalesce(paid_at, at) < now() - interval '7 days'
    returning *
  loop
    perform log_event('system', 'payout_receipt_auto_confirmed', null, null, po.id, jsonb_build_object('days', 7));
    n := n + 1;
  end loop;
  return n;
end $$;

revoke execute on function public.auto_confirm_payouts() from public, anon, authenticated;

do $$ begin
  create extension if not exists pg_cron;
  perform cron.unschedule(jobid) from cron.job where jobname = 'kombrio_virements_auto';
  perform cron.schedule('kombrio_virements_auto', '0 12 * * *', 'select public.auto_confirm_payouts()');   -- 9 h à Rio
exception when others then raise notice 'pg_cron indisponible : confirmation automatique non programmée';
end $$;

-- Rattrapage immédiat des virements déjà en attente depuis plus de 7 jours.
select public.auto_confirm_payouts() as virements_confirmes_automatiquement;
