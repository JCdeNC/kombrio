-- Kombrio v152 (29/11/2026, décision de JC « éviter les arnaques ») : LE GUIDE CONFIRME SA CLÉ PIX AVANT CHAQUE VIREMENT.
--   1. Un virement préparé (normal ou J+1) attend la confirmation du guide (payouts.key_check = 'waiting') ; le guide reçoit
--      un e-mail, l'admin a un bouton WhatsApp avec un lien vers l'app (pas de réponse par texto : non lisible, falsifiable).
--   2. Dans son app, connecté, le guide voit la clé partiellement masquée et le titulaire : « É a sua chave? »
--        Sim  → key_check = 'confirmed' pour CETTE version de clé : le virement peut partir (Inter ou « Payé » à la main).
--        Não  → key_check = 'refused', clé mise « à revoir » (paiements suspendus, visible dans Validations Pix) ; le guide
--               enregistre sa nouvelle clé → test de 1 R$ → la question lui est reposée avec la nouvelle clé.
--      Une clé changée après la confirmation annule celle-ci (la version ne correspond plus).
--   3. La base refuse de passer « Payé » un virement dont la clé n'est pas confirmée (déclencheur) ; la fonction Inter
--      refuse aussi l'envoi (mise à jour de la fonction « inter » à déployer).
--   4. Après le paiement : plus de confirmation de réception exigée ni de blocage du virement suivant (le comprovante est
--      envoyé au guide par WhatsApp depuis l'admin) ; le guide peut toujours signaler un problème dans le détail du virement.
--   5. Relance par e-mail au guide toutes les 24 h tant qu'il n'a pas répondu.
-- Les virements déjà en cours à l'installation ne sont pas concernés (key_check vide). Peut être relancé sans danger.

-- 1. Colonnes --------------------------------------------------------------------------------------------------------
alter table payouts add column if not exists key_check text;
alter table payouts drop constraint if exists payouts_key_check_check;
alter table payouts add constraint payouts_key_check_check check (key_check is null or key_check in ('waiting', 'confirmed', 'refused'));
alter table payouts add column if not exists key_check_at timestamptz;
alter table payouts add column if not exists key_check_version int;
alter table payouts add column if not exists key_masked text;
alter table payouts add column if not exists key_reminded_at timestamptz;

-- 2. Clé masquée selon son type (assez pour la reconnaître, pas assez pour la recopier) ----------------------------------
create or replace function public.mask_pix_typed(p_key text, p_type text) returns text language plpgsql immutable as $$
declare k text := coalesce(p_key, ''); d text := regexp_replace(coalesce(p_key, ''), '\D', '', 'g');
begin
  if k = '' then return '—'; end if;
  if p_type = 'cpf' and length(d) = 11 then return '•••.' || substr(d, 4, 3) || '.' || substr(d, 7, 3) || '-••'; end if;
  if p_type = 'cnpj' and length(d) = 14 then return '••.' || substr(d, 3, 3) || '.' || substr(d, 6, 3) || '/' || substr(d, 9, 4) || '-••'; end if;
  if p_type = 'phone' and length(d) >= 10 then
    if length(d) >= 12 and left(d, 2) = '55' then d := substr(d, 3); end if;
    return '(' || left(d, 2) || ') •••••-' || right(d, 4);
  end if;
  if p_type = 'email' and position('@' in k) > 1 then return left(k, 1) || '•••@' || split_part(k, '@', 2); end if;
  if p_type = 'random' and length(k) >= 12 then return left(k, 4) || '…' || right(k, 4); end if;
  return mask_pix(k);
end $$;

-- 3. Nouveau virement : en attente du guide + e-mail -------------------------------------------------------------------
create or replace function public.payout_key_check_init() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.status = 'in_progress' and new.key_check is null then
    new.key_check := 'waiting';
    select pix_key_version into new.key_check_version from guides where id = new.guide_id;
  end if;
  return new;
end $$;
drop trigger if exists payouts_key_check_init on payouts;
create trigger payouts_key_check_init before insert on payouts for each row execute function payout_key_check_init();

-- E-mail au guide (même modèle que les avisos). Le montant net n'est connu qu'après le calcul INSS/IRRF : on ne le met pas.
create or replace function public.payout_key_mail(p_payout uuid, p_reminder boolean) returns void
language plpgsql security definer set search_path = public as $$
declare g guides; l text; link text := 'https://app.kombrio.com.br/guide/#/ganhos';
begin
  select g2.* into g from payouts p join guides g2 on g2.id = p.guide_id where p.id = p_payout;
  if not found then return; end if;
  l := coalesce(nullif(g.lang, ''), 'pt');
  begin
    perform queue_mail('broadcast', g.email, jsonb_build_object('lang', l, 'level', 'important', 'name', split_part(coalesce(g.badge_name, g.name), ' ', 1),
      'app', 'guide', 'link', link,
      'title', case l when 'fr' then 'Confirmez votre clé Pix pour recevoir votre virement'
                      when 'en' then 'Confirm your Pix key to receive your payment'
                      when 'es' then 'Confirme su clave Pix para recibir su pago'
                      when 'de' then 'Bestätigen Sie Ihren Pix-Schlüssel für Ihre Zahlung'
                      else 'Confirme sua chave Pix para receber seu repasse' end
               || case when p_reminder then case l when 'fr' then ' (rappel)' when 'en' then ' (reminder)' when 'es' then ' (recordatorio)' when 'de' then ' (Erinnerung)' else ' (lembrete)' end else '' end,
      'body', case l
        when 'fr' then 'Kombrio a préparé un virement de vos commissions. Avant l''envoi, ouvrez l''app et confirmez que la clé Pix affichée est bien la vôtre : ' || link || E'\n\nSi ce n''est pas votre clé, répondez « Não » dans l''app et enregistrez la bonne : nous la validerons avant tout paiement.'
        when 'en' then 'Kombrio has prepared a payment of your commissions. Before it is sent, open the app and confirm that the Pix key shown is yours: ' || link || E'\n\nIf it is not your key, answer “Não” in the app and register the right one: we will validate it before any payment.'
        when 'es' then 'Kombrio preparó un pago de sus comisiones. Antes del envío, abra la app y confirme que la clave Pix mostrada es la suya: ' || link || E'\n\nSi no es su clave, responda «Não» en la app y registre la correcta: la validaremos antes de cualquier pago.'
        when 'de' then 'Kombrio hat eine Auszahlung Ihrer Provisionen vorbereitet. Öffnen Sie vor dem Versand die App und bestätigen Sie, dass der angezeigte Pix-Schlüssel Ihnen gehört: ' || link || E'\n\nWenn es nicht Ihr Schlüssel ist, antworten Sie in der App mit „Não“ und hinterlegen Sie den richtigen: Wir prüfen ihn vor jeder Zahlung.'
        else 'A Kombrio preparou um repasse das suas comissões. Antes do envio, abra o app e confirme que a chave Pix mostrada é a sua: ' || link || E'\n\nSe não for a sua chave, responda “Não” no app e cadastre a correta: nós vamos validá-la antes de qualquer pagamento.' end));
  exception when others then null;   -- l'e-mail ne bloque jamais le virement
  end;
end $$;
revoke execute on function public.payout_key_mail(uuid, boolean) from public, anon, authenticated;

create or replace function public.payout_key_check_notify() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.key_check = 'waiting' then perform payout_key_mail(new.id, false); end if;
  return null;
end $$;
drop trigger if exists payouts_key_check_notify on payouts;
create trigger payouts_key_check_notify after insert on payouts for each row execute function payout_key_check_notify();

-- 4. La clé est-elle confirmée pour ce virement ? (vide = virement d'avant la v152, pas concerné) ------------------------
create or replace function public.payout_key_ok(p_payout uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select case when p.key_check is null then true
              else p.key_check = 'confirmed' and p.key_check_version is not distinct from g.pix_key_version and g.pix_status = 'verified' end
  from payouts p join guides g on g.id = p.guide_id where p.id = p_payout
$$;
grant execute on function public.payout_key_ok(uuid) to authenticated;

-- « Payé » refusé tant que la clé n'est pas confirmée (confirm_payout, fonction Inter, toute autre voie).
create or replace function public.payout_key_guard() returns trigger
language plpgsql security definer set search_path = public as $$
declare g guides;
begin
  if old.status = 'in_progress' and new.status = 'paid' and new.key_check is not null then
    select * into g from guides where id = new.guide_id;
    if new.key_check <> 'confirmed' or new.key_check_version is distinct from g.pix_key_version or g.pix_status <> 'verified' then
      raise exception 'clé Pix non confirmée par le guide pour ce virement';
    end if;
  end if;
  return new;
end $$;
drop trigger if exists payouts_key_guard on payouts;
create trigger payouts_key_guard before update of status on payouts for each row execute function payout_key_guard();

-- 5. Réponse du guide ----------------------------------------------------------------------------------------------
create or replace function public.guide_key_check(p_payout uuid, p_ok boolean) returns jsonb
language plpgsql security definer set search_path = public as $$
declare g guides; po payouts;
begin
  select * into g from guides where id = auth.uid() for update;
  if not found then return jsonb_build_object('ok', false, 'reason', 'guide'); end if;
  select * into po from payouts where id = p_payout and guide_id = g.id and status = 'in_progress' and key_check is not null for update;
  if not found then return jsonb_build_object('ok', false, 'reason', 'payout'); end if;
  if coalesce(p_ok, false) then
    if coalesce(g.pix_key, '') = '' or g.pix_status <> 'verified' then return jsonb_build_object('ok', false, 'reason', 'pix'); end if;
    update payouts set key_check = 'confirmed', key_check_at = now(), key_check_version = g.pix_key_version,
           key_masked = mask_pix_typed(g.pix_key, g.pix_key_type) where id = po.id;
    perform log_event('guide', 'payout_key_confirmed', null, null, po.id,
      jsonb_build_object('num', po.num, 'key', mask_pix_typed(g.pix_key, g.pix_key_type), 'version', g.pix_key_version));
    return jsonb_build_object('ok', true, 'status', 'confirmed');
  end if;
  -- « Não, outra chave » : la clé actuelle est suspendue (Validations Pix), le virement attend la nouvelle clé validée.
  update payouts set key_check = 'refused', key_check_at = now() where id = po.id;
  update guides set pix_status = 'review' where id = g.id and pix_status = 'verified';
  perform log_event('guide', 'payout_key_refused', null, null, po.id,
    jsonb_build_object('num', po.num, 'key', mask_pix_typed(g.pix_key, g.pix_key_type), 'version', g.pix_key_version));
  return jsonb_build_object('ok', true, 'status', 'refused');
end $$;
revoke execute on function public.guide_key_check(uuid, boolean) from public, anon;
grant execute on function public.guide_key_check(uuid, boolean) to authenticated;

-- 6. Plus de blocage « réception à confirmer » (le comprovante part par WhatsApp ; le guide peut signaler un problème) --
create or replace function public.payout_block_reason(p_guide uuid) returns text
language sql stable security definer set search_path = public as $$
  select case
    when g.id is null then 'guide'
    when coalesce(g.cpf, '') = '' then 'cpf'
    when g.pix_status <> 'verified' then 'pix'
    else null end
  from (select 1) one left join guides g on g.id = p_guide
$$;

-- 6 bis. Le guide voit le comprovante de SES virements payés (le lien WhatsApp mène au détail du virement dans l'app).
create or replace function public.guide_payout_receipt(p_payout uuid) returns jsonb
language sql stable security definer set search_path = public as $$
  select r.receipt from payment_receipts r join payouts p on p.id = r.ref_id
  where r.kind = 'payout' and r.ref_id = p_payout and p.guide_id = auth.uid() and p.status = 'paid'
$$;
revoke execute on function public.guide_payout_receipt(uuid) from public, anon;
grant execute on function public.guide_payout_receipt(uuid) to authenticated;

-- 6 ter. Relevé du virement (payout_statement, v55) : la clé confirmée avant le paiement y figure.
do $$ declare src text; begin
  select pg_get_functiondef('public.payout_statement(uuid)'::regprocedure) into src;
  if src like '%key_masked%' then return; end if;
  if src not like '%''received_note'', po.received_note)%' then
    raise notice 'payout_statement : texte attendu introuvable, clé confirmée non ajoutée au relevé'; return;
  end if;
  execute replace(src, '''received_note'', po.received_note)',
    '''received_note'', po.received_note, ''key_check'', po.key_check, ''key_check_at'', po.key_check_at, ''key_masked'', po.key_masked)');
end $$;

-- 7. Relance toutes les 24 h tant que le guide n'a pas répondu ---------------------------------------------------------
create or replace function public.payout_key_remind() returns int
language plpgsql security definer set search_path = public as $$
declare p record; n int := 0;
begin
  for p in select id from payouts
           where status = 'in_progress' and key_check = 'waiting' and at < now() - interval '24 hours'
             and (key_reminded_at is null or key_reminded_at < now() - interval '24 hours') loop
    perform payout_key_mail(p.id, true);
    update payouts set key_reminded_at = now() where id = p.id;
    n := n + 1;
  end loop;
  return n;
end $$;
revoke execute on function public.payout_key_remind() from public, anon, authenticated;

do $$ begin
  create extension if not exists pg_cron;
  perform cron.unschedule(jobid) from cron.job where jobname = 'kombrio_cle_pix_relance';
  perform cron.schedule('kombrio_cle_pix_relance', '20 * * * *', 'select public.payout_key_remind()');
exception when others then raise notice 'pg_cron indisponible : relance non programmée';
end $$;

insert into ledger (actor_kind, event, data) values ('system', 'payout_key_check_installed', jsonb_build_object('version', 'v152'));
select 'Confirmation de la clé Pix avant virement installée' as resultat;
