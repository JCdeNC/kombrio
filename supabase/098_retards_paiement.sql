-- Kombrio · script 098 (02/12/2026, v165, décisions de JC) : RETARDS DE PAIEMENT.
-- Rejouable sans danger. À lancer après le 097.
--   Échéance : 7 jours après la déclaration. Jours de retard comptés APRÈS l'échéance :
--     7 → e-mail au patron (il est prévenu de l'affichage) et aux guides concernés ;
--     15 → « Pagamento em atraso » vu par TOUS les guides (jamais les touristes, ni montant ni nom) ;
--     30 → suspension automatique, levée dès que le paiement est validé.
--   Kombrio n'avance jamais d'argent et n'est pas responsable des commissions non versées.
--   Un établissement suspendu peut toujours PAYER (avant : refusé).
--   Les sanctions (e-mails, affichage, suspension) sont FERMÉES au départ : l'admin les ouvre (Admin › Partenaires).
--   Les déclarations faites avant l'ouverture comptent à partir du jour d'ouverture.

alter table admin_settings add column if not exists late_open boolean not null default false;
alter table admin_settings add column if not exists late_from date;
alter table admin_settings add column if not exists late_pay_days int not null default 7;
alter table admin_settings add column if not exists late_warn_days int not null default 7;
alter table admin_settings add column if not exists late_show_days int not null default 15;
alter table admin_settings add column if not exists late_suspend_days int not null default 30;
alter table admin_settings drop constraint if exists admin_settings_late_chk;
alter table admin_settings add constraint admin_settings_late_chk check (late_pay_days between 1 and 90 and late_warn_days between 1 and 90
  and late_show_days > late_warn_days and late_suspend_days > late_show_days and late_suspend_days <= 180);
alter table partners add column if not exists paused_late_at timestamptz;

-- Échéance la plus ancienne encore impayée (déclarée, pas encore payée ni contestée).
create or replace function public.partner_oldest_due(p_partner uuid) returns date
language sql stable security definer set search_path = public as $$
  select min(greatest((v.declared_at at time zone c.timezone)::date, case when s.late_open then coalesce(s.late_from, '2000-01-01'::date) else '2000-01-01'::date end) + s.late_pay_days)
  from visits v join partners p on p.id = v.partner_id join cities c on c.id = p.city_id join admin_settings s on s.id = 1
  where v.partner_id = p_partner and v.status = 'declared' and v.declared_cents > 0 and v.declared_at is not null
$$;
create or replace function public.partner_late_days(p_partner uuid) returns int
language sql stable security definer set search_path = public as $$
  select coalesce((now() at time zone c.timezone)::date - partner_oldest_due(p.id), 0) from partners p join cities c on c.id = p.city_id where p.id = p_partner
$$;
revoke execute on function public.partner_oldest_due(uuid), public.partner_late_days(uuid) from public, anon, authenticated;

-- Ce que le patron voit (avec les conditions de frais).
do $$ declare src text; a text := '''trial'', partner_trial(p.id), '; begin
  src := pg_get_functiondef('public.partner_mode2_terms(uuid)'::regprocedure);
  if src not like '%partner_late_days%' then
    if src not like '%' || a || '%' then raise exception 'partner_mode2_terms : texte attendu introuvable, script arrêté'; end if;
    execute replace(src, a, a || '''late'', jsonb_build_object(''open'', s.late_open, ''due'', partner_oldest_due(p.id), ''days'', partner_late_days(p.id),
      ''show_on'', partner_oldest_due(p.id) + s.late_show_days, ''suspend_on'', partner_oldest_due(p.id) + s.late_suspend_days,
      ''warn'', s.late_warn_days, ''show'', s.late_show_days, ''pay_days'', s.late_pay_days), ');
  end if;
end $$;

-- Les guides validés : établissements en retard de leur ville (nom seulement).
create or replace function public.guide_late_partners() returns jsonb
language sql stable security definer set search_path = public as $$
  select coalesce(jsonb_agg(jsonb_build_object('id', p.id, 'name', p.name, 'area', p.area) order by p.name), '[]'::jsonb)
  from guides g join partners p on p.city_id = g.city_id and p.status in ('active', 'paused') join admin_settings s on s.id = 1
  where g.id = auth.uid() and g.status = 'validated' and s.late_open and partner_late_days(p.id) >= s.late_show_days
$$;
revoke execute on function public.guide_late_partners() from public, anon;
grant execute on function public.guide_late_partners() to authenticated;

-- Un établissement suspendu peut payer ce qu'il doit (aussi le Pix unique d'un groupe).
do $$ declare f text; src text; begin
  foreach f in array array['submit_payment', 'group_submit_payment', 'submit_group_payment'] loop
    for src in select pg_get_functiondef(p.oid) from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and p.proname = f loop
      if src like '%manager_token = p_manager_token and status = ''active''%' then
        execute replace(src, 'manager_token = p_manager_token and status = ''active''', 'manager_token = p_manager_token and status in (''active'', ''paused'')');
      end if;
    end loop;
  end loop;
end $$;

-- E-mails, suspension, levée : chaque jour.
create or replace function public.late_mail_recent(p_key text, p_days int) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from mail_outbox where kind = 'broadcast' and payload->>'late_key' = p_key and created_at > now() - make_interval(days => p_days))
$$;
revoke execute on function public.late_mail_recent(text, int) from public, anon, authenticated;

create or replace function public.late_run() returns jsonb
language plpgsql security definer set search_path = public as $$
declare s admin_settings; p record; g record; d int; due date; fr boolean; ti text; bo text; st text; n_mail int := 0; n_susp int := 0; n_back int := 0; l text;
begin
  select * into s from admin_settings where id = 1;
  -- Dette réglée : la marque de suspension pour retard s'efface (et la suspension se lève si rien n'est en vérification).
  for p in select * from partners where paused_late_at is not null loop
    if partner_late_days(p.id) < s.late_suspend_days and not exists (select 1 from visits where partner_id = p.id and status = 'verifying') then
      update partners set paused_late_at = null, status = case when status = 'paused' then 'active' else status end where id = p.id;
      n_back := n_back + 1;
      perform log_event('system', 'partner_late_lifted', null, null, null, jsonb_build_object('partner', p.id));
    end if;
  end loop;
  if not s.late_open then return jsonb_build_object('open', false, 'lifted', n_back); end if;
  for p in select pa.* from partners pa where pa.status = 'active' loop
    due := partner_oldest_due(p.id);
    continue when due is null;
    d := partner_late_days(p.id);
    fr := p.lang = 'fr'; st := null;
    if d >= s.late_suspend_days and p.paused_late_at is null then
      update partners set status = 'paused', paused_late_at = now() where id = p.id;
      n_susp := n_susp + 1; st := 'suspend';
      perform log_event('system', 'partner_suspended_late', null, null, null, jsonb_build_object('partner', p.id, 'days', d));
      ti := case when fr then 'Établissement suspendu : paiement en retard' else 'Estabelecimento suspenso: pagamento em atraso' end;
      bo := case when fr then p.name || ' est suspendu : des commissions attendent depuis le ' || to_char(due, 'DD/MM/YYYY') || '. Payez dans votre espace (onglet Payer) : l''accès revient dès que le paiement est confirmé.'
                 else p.name || ' está suspenso: há comissões em aberto desde ' || to_char(due, 'DD/MM/YYYY') || '. Pague no seu espaço (aba Pagar): o acesso volta assim que o pagamento for confirmado.' end;
    elsif d >= s.late_show_days then
      st := 'show';
      ti := case when fr then 'Paiement en retard : les guides sont informés' else 'Pagamento em atraso: os guias foram informados' end;
      bo := case when fr then 'Les commissions de ' || p.name || ' devaient être payées avant le ' || to_char(due, 'DD/MM/YYYY') || '. Les guides voient maintenant « Paiement en retard » (sans montant). Cela disparaît dès que vous payez. Suspension le ' || to_char(due + s.late_suspend_days, 'DD/MM/YYYY') || '.'
                 else 'As comissões de ' || p.name || ' venceram em ' || to_char(due, 'DD/MM/YYYY') || '. Agora os guias veem « Pagamento em atraso » (sem valor). Isso some assim que você pagar. Suspensão em ' || to_char(due + s.late_suspend_days, 'DD/MM/YYYY') || '.' end;
    elsif d >= s.late_warn_days then
      st := 'warn';
      ti := case when fr then 'Paiement en retard' else 'Pagamento em atraso' end;
      bo := case when fr then 'Les commissions de ' || p.name || ' devaient être payées avant le ' || to_char(due, 'DD/MM/YYYY') || '. Sans paiement, tous les guides verront « Paiement en retard » le ' || to_char(due + s.late_show_days, 'DD/MM/YYYY') || '.'
                 else 'As comissões de ' || p.name || ' venceram em ' || to_char(due, 'DD/MM/YYYY') || '. Sem o pagamento, todos os guias verão « Pagamento em atraso » em ' || to_char(due + s.late_show_days, 'DD/MM/YYYY') || '.' end;
    elsif d >= -1 then
      st := 'due';
      ti := case when fr then 'Commissions à payer' else 'Comissões a pagar' end;
      bo := case when fr then 'Des commissions de ' || p.name || ' sont à payer avant le ' || to_char(due, 'DD/MM/YYYY') || ' : un seul Pix dans l''onglet Payer.'
                 else 'Há comissões de ' || p.name || ' a pagar até ' || to_char(due, 'DD/MM/YYYY') || ': um só Pix na aba Pagar.' end;
    end if;
    if st is not null and not late_mail_recent('p|' || p.id || '|' || st, case st when 'show' then 10 else 6 end) then
      perform queue_mail('broadcast', p.manager_email, jsonb_build_object('late_key', 'p|' || p.id || '|' || st, 'lang', case when fr then 'fr' else 'pt' end,
        'level', 'important', 'name', coalesce(p.manager_name, p.name), 'app', 'partner', 'title', ti, 'body', bo));
      n_mail := n_mail + 1;
    end if;
    -- Les guides concernés (une fois par établissement et par 20 jours).
    if d >= s.late_warn_days then
      for g in select distinct gu.id, gu.email, gu.lang, coalesce(gu.badge_name, gu.name) as name from visits v join guides gu on gu.id = v.guide_id
               where v.partner_id = p.id and v.status = 'declared' and v.declared_cents > 0 and gu.email is not null
                 and (now() at time zone 'America/Sao_Paulo')::date - (greatest((v.declared_at at time zone 'America/Sao_Paulo')::date, coalesce(s.late_from, '2000-01-01'::date)) + s.late_pay_days) >= s.late_warn_days loop
        continue when late_mail_recent('g|' || g.id || '|' || p.id, 20);
        l := coalesce(g.lang, 'pt');
        perform queue_mail('broadcast', g.email, jsonb_build_object('late_key', 'g|' || g.id || '|' || p.id, 'lang', l, 'level', 'important', 'name', g.name, 'app', 'guide',
          'title', case l when 'fr' then p.name || ' n''a pas encore payé votre commission' when 'en' then p.name || ' has not paid your commission yet'
                     when 'es' then p.name || ' aún no ha pagado su comisión' when 'de' then p.name || ' hat Ihre Provision noch nicht bezahlt' else p.name || ' ainda não pagou a sua comissão' end,
          'body', case l when 'fr' then 'L''échéance est dépassée et l''établissement a été prévenu. La commission est due par l''établissement : Kombrio vous la verse dès qu''elle la reçoit et ne répond pas des commissions non payées. À vous de décider si vous y envoyez de nouveaux clients.'
                     when 'en' then 'The due date has passed and the venue has been notified. The commission is owed by the venue: Kombrio passes it on as soon as it is received and is not liable for unpaid commissions. It is up to you whether to send new clients there.'
                     when 'es' then 'El plazo ha vencido y el establecimiento ha sido avisado. La comisión la debe el establecimiento: Kombrio se la paga en cuanto la recibe y no responde por comisiones no pagadas. Usted decide si envía nuevos clientes.'
                     when 'de' then 'Die Frist ist abgelaufen und das Lokal wurde informiert. Die Provision schuldet das Lokal: Kombrio zahlt sie aus, sobald sie eingeht, und haftet nicht für unbezahlte Provisionen. Sie entscheiden, ob Sie weitere Kunden dorthin schicken.'
                     else 'O prazo venceu e o estabelecimento foi avisado. A comissão é devida pelo estabelecimento: a Kombrio repassa quando recebe e não responde por comissões não pagas. Você decide se envia novos clientes.' end));
        n_mail := n_mail + 1;
      end loop;
    end if;
  end loop;
  return jsonb_build_object('open', true, 'mails', n_mail, 'suspended', n_susp, 'lifted', n_back);
end $$;
revoke execute on function public.late_run() from public, anon, authenticated;

-- Paiement validé : la suspension pour retard se lève tout de suite.
create or replace function public.late_lift_on_payment() returns trigger
language plpgsql security definer set search_path = public as $$
declare x record;
begin
  if new.status is distinct from old.status and new.status = 'verified' then
    for x in select p.id from partners p where p.paused_late_at is not null
               and (p.id = new.partner_id or p.id in (select partner_id from visits where payment_id = new.id)) loop
      if partner_late_days(x.id) < (select late_suspend_days from admin_settings where id = 1) then
        update partners set paused_late_at = null, status = case when status = 'paused' then 'active' else status end where id = x.id;
        perform log_event('system', 'partner_late_lifted', null, new.id, null, jsonb_build_object('partner', x.id));
      end if;
    end loop;
  end if;
  return null;
end $$;
revoke execute on function public.late_lift_on_payment() from public, anon, authenticated;
drop trigger if exists payments_late_lift on payments;
create trigger payments_late_lift after update of status on payments for each row execute function public.late_lift_on_payment();

-- Admin : ouvrir et régler.
create or replace function public.admin_set_late(p_open boolean, p_pay int, p_warn int, p_show int, p_suspend int) returns boolean
language plpgsql security definer set search_path = public as $$
declare old admin_settings;
begin
  if not is_admin() then raise exception 'réservé à l''administrateur'; end if;
  if p_open is null or p_pay is null or p_pay not between 1 and 90 or p_warn is null or p_warn not between 1 and 90 or p_show is null or p_show <= p_warn
     or p_suspend is null or p_suspend <= p_show or p_suspend > 180 then return false; end if;
  select * into old from admin_settings where id = 1;
  update admin_settings set late_open = p_open, late_pay_days = p_pay, late_warn_days = p_warn, late_show_days = p_show, late_suspend_days = p_suspend, updated_at = now(),
         late_from = case when p_open and not old.late_open then (now() at time zone 'America/Sao_Paulo')::date else old.late_from end where id = 1;
  perform log_event('admin', 'late_settings_set', null, null, null, jsonb_build_object('open', p_open, 'pay', p_pay, 'warn', p_warn, 'show', p_show, 'suspend', p_suspend));
  return true;
end $$;
revoke execute on function public.admin_set_late(boolean, int, int, int, int) from public, anon;
grant execute on function public.admin_set_late(boolean, int, int, int, int) to authenticated;

-- Le bouton « Suspendre les partenaires en retard » suit la même règle.
create or replace function public.suspend_late_partners() returns int
language plpgsql security definer set search_path = public as $$
declare n int := 0; x record;
begin
  if not is_admin() then raise exception 'réservé à l''administrateur'; end if;
  for x in select p.id from partners p where p.status = 'active' and partner_late_days(p.id) >= (select late_suspend_days from admin_settings where id = 1) loop
    update partners set status = 'paused', paused_late_at = now() where id = x.id;
    n := n + 1;
    perform log_event('admin', 'partner_suspended_late', null, null, null, jsonb_build_object('partner', x.id));
  end loop;
  return n;
end $$;

do $$ begin
  perform cron.unschedule(jobid) from cron.job where jobname = 'kombrio_retards';
  perform cron.schedule('kombrio_retards', '30 12 * * *', 'select public.late_run()');   -- 9 h 30 à Rio
exception when others then raise notice 'pg_cron indisponible : retards non programmés';
end $$;

insert into ledger (actor_kind, event, data) select 'system', 'v165_installed', jsonb_build_object('script', '098')
where not exists (select 1 from ledger where event = 'v165_installed');

-- Résultat : cinq « oui » ; les sanctions doivent être « fermées » au premier lancement.
select 'Calcul du retard' as controle, case when to_regprocedure('public.partner_late_days(uuid)') is not null and pg_get_functiondef('public.partner_mode2_terms(uuid)'::regprocedure) like '%partner_late_days%' then 'oui' else 'NON' end as resultat
union all select 'Visible par tous les guides', case when to_regprocedure('public.guide_late_partners()') is not null then 'oui' else 'NON' end
union all select 'Un établissement suspendu peut payer', case when pg_get_functiondef('public.submit_payment(text,uuid[],text,text,jsonb)'::regprocedure) like '%status in (''active'', ''paused'')%' then 'oui' else 'NON' end
union all select 'Suspension levée au paiement', case when exists (select 1 from pg_trigger where tgname = 'payments_late_lift') then 'oui' else 'NON' end
union all select 'Contrôle chaque jour', case when to_regclass('cron.job') is not null and query_to_xml('select jobname from cron.job where jobname = ''kombrio_retards''', false, true, '')::text like '%kombrio_retards%' then 'oui' else 'NON' end
union all select 'Sanctions', case when (select late_open from admin_settings where id = 1) then 'ouvertes' else 'fermées' end;
