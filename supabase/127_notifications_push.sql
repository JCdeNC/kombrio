-- Kombrio v204 (08/12/2026, demande de JC) : NOTIFICATIONS PUSH POUR LES GUIDES.
--   1. Le guide active les notifications dans son app (Conta) : son téléphone donne une « adresse push » enregistrée ici
--      (push_subs, une par appareil). Sur iPhone : seulement si l'app est sur l'écran d'accueil (iOS 16.4 ou plus).
--   2. Une notification = une ligne dans push_outbox ; la base appelle aussitôt la fonction Edge « push » (même circuit que
--      les e-mails : queue_mail → aviso-email). La fonction chiffre le message (norme Web Push) et l'envoie à chaque appareil ;
--      les adresses mortes (téléphone changé, notifications coupées) sont effacées toutes seules.
--   3. Les clés de signature (VAPID) sont créées par la fonction elle-même au premier usage et gardées dans push_keys,
--      illisible depuis les apps : personne n'a de secret à copier.
--   4. Le rappel mensuel de la clé Pix (script 126, le 1er à 10 h) part aussi en push, dans la langue du guide.
-- Peut être relancé sans danger.

-- 1. Tables --------------------------------------------------------------------------------------------------------------
create table if not exists push_subs (
  id         uuid primary key default gen_random_uuid(),
  guide_id   uuid not null references guides on delete cascade,
  endpoint   text not null unique,
  p256dh     text not null,
  auth       text not null,
  ua         text,
  created_at timestamptz not null default now(),
  last_ok_at timestamptz
);
create index if not exists push_subs_guide on push_subs (guide_id);
alter table push_subs enable row level security;
revoke all on push_subs from anon, authenticated;

create table if not exists push_outbox (
  id         uuid primary key default gen_random_uuid(),
  guide_id   uuid not null references guides on delete cascade,
  title      text not null,
  body       text not null,
  link       text,
  status     text not null default 'queued' check (status in ('queued', 'sent', 'none', 'failed')),
  sent_to    int,
  error      text,
  created_at timestamptz not null default now(),
  sent_at    timestamptz
);
alter table push_outbox enable row level security;
revoke all on push_outbox from anon, authenticated;

create table if not exists push_keys (
  id          int primary key default 1 check (id = 1),
  public_key  text not null,      -- base64url, point P-256 non compressé (donné aux téléphones)
  private_jwk jsonb not null,     -- clé privée : lue seulement par la fonction « push » (clé de service)
  created_at  timestamptz not null default now()
);
alter table push_keys enable row level security;
revoke all on push_keys from anon, authenticated;

-- 2. Le guide connecté enregistre / retire l'adresse push de son appareil ------------------------------------------------
create or replace function public.guide_push_save(p_endpoint text, p_p256dh text, p_auth text, p_ua text default null) returns jsonb
language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null or not exists (select 1 from guides where id = auth.uid()) then raise exception 'réservé aux guides'; end if;
  if coalesce(p_endpoint, '') !~ '^https://' or coalesce(p_p256dh, '') = '' or coalesce(p_auth, '') = '' then
    return jsonb_build_object('ok', false, 'reason', 'sub');
  end if;
  insert into push_subs (guide_id, endpoint, p256dh, auth, ua) values (auth.uid(), p_endpoint, p_p256dh, p_auth, left(p_ua, 200))
  on conflict (endpoint) do update set guide_id = excluded.guide_id, p256dh = excluded.p256dh, auth = excluded.auth, ua = excluded.ua;
  return jsonb_build_object('ok', true, 'devices', (select count(*) from push_subs where guide_id = auth.uid()));
end $$;
grant execute on function public.guide_push_save(text, text, text, text) to authenticated;

create or replace function public.guide_push_remove(p_endpoint text) returns jsonb
language plpgsql security definer set search_path = public as $$
begin
  delete from push_subs where guide_id = auth.uid() and endpoint = p_endpoint;
  return jsonb_build_object('ok', true);
end $$;
grant execute on function public.guide_push_remove(text) to authenticated;

-- 3. Mettre une notification en file et réveiller la fonction « push » -----------------------------------------------------
create or replace function public.queue_push(p_guide uuid, p_title text, p_body text, p_link text default null) returns uuid
language plpgsql security definer set search_path = public as $$
declare m push_outbox;
begin
  if not exists (select 1 from push_subs where guide_id = p_guide) then return null; end if;   -- pas d'appareil : rien à faire
  insert into push_outbox (guide_id, title, body, link) values (p_guide, left(p_title, 120), left(p_body, 400), p_link) returning * into m;
  begin
    perform net.http_post(
      url := 'https://pdgmmucyzixfxzmrtwhh.supabase.co/functions/v1/push',
      body := jsonb_build_object('id', m.id),
      headers := jsonb_build_object('Content-Type', 'application/json', 'apikey', 'sb_publishable_xAkmmV2JSogQ7F45fp9OAQ_gqGhd6cb'));
  exception when others then null;   -- la notification ne bloque jamais l'opération d'origine
  end;
  return m.id;
end $$;
revoke execute on function public.queue_push(uuid, text, text, text) from public, anon, authenticated;

-- Essai (admin) : une notification « test » au guide choisi.
create or replace function public.admin_push_test(p_guide uuid) returns jsonb
language plpgsql security definer set search_path = public as $$
declare g guides; l text; id_ uuid;
begin
  if not is_admin() then raise exception 'réservé à l''administrateur'; end if;
  select * into g from guides where id = p_guide;
  l := coalesce(nullif(g.lang, ''), 'pt');
  id_ := queue_push(p_guide,
    case l when 'fr' then 'Kombrio : notification d''essai' when 'en' then 'Kombrio: test notification' when 'es' then 'Kombrio: notificación de prueba' when 'de' then 'Kombrio: Testbenachrichtigung' else 'Kombrio: notificação de teste' end,
    case l when 'fr' then 'Les notifications fonctionnent sur cet appareil.' when 'en' then 'Notifications work on this device.' when 'es' then 'Las notificaciones funcionan en este dispositivo.' when 'de' then 'Benachrichtigungen funktionieren auf diesem Gerät.' else 'As notificações funcionam neste aparelho.' end,
    'https://app.kombrio.com.br/guide/#/conta');
  perform log_event('admin', 'push_test', null, null, null, jsonb_build_object('guide', p_guide, 'outbox', id_));
  return jsonb_build_object('ok', id_ is not null, 'devices', (select count(*) from push_subs where guide_id = p_guide));
end $$;
grant execute on function public.admin_push_test(uuid) to authenticated;

-- Admin : nombre d'appareils par guide (pour savoir qui a activé).
create or replace function public.admin_push_devices() returns jsonb
language sql stable security definer set search_path = public as $$
  select case when is_admin() then coalesce(jsonb_object_agg(guide_id, n), '{}'::jsonb) else '{}'::jsonb end
  from (select guide_id, count(*) as n from push_subs group by guide_id) x
$$;
grant execute on function public.admin_push_devices() to authenticated;

-- 4. Rappel mensuel de la clé Pix : e-mail (script 126) + push ---------------------------------------------------------
create or replace function public.pix_key_monthly_reminder() returns int
language plpgsql security definer set search_path = public as $$
declare g guides; l text; k text; n int := 0; p int := 0; link text := 'https://app.kombrio.com.br/guide/#/conta';
begin
  for g in select * from guides where status in ('validated', 'pending') and coalesce(email, '') <> '' loop
    l := coalesce(nullif(g.lang, ''), 'pt');
    k := case when coalesce(g.pix_key, '') = '' then null else mask_pix_typed(g.pix_key, g.pix_key_type) end;
    begin
      perform queue_mail('broadcast', g.email, jsonb_build_object('lang', l, 'level', 'info',
        'name', split_part(coalesce(g.badge_name, g.name), ' ', 1), 'app', 'guide', 'link', link,
        'title', case l when 'fr' then 'Votre clé Pix est-elle toujours la bonne ?'
                        when 'en' then 'Is your Pix key still correct?'
                        when 'es' then '¿Su clave Pix sigue siendo la correcta?'
                        when 'de' then 'Stimmt Ihr Pix-Schlüssel noch?'
                        else 'Sua chave Pix continua a mesma?' end,
        'body', case when k is null then case l
            when 'fr' then 'Vous n''avez pas encore enregistré de clé Pix : sans elle, Kombrio ne peut pas vous verser vos commissions. Ajoutez-la dans l''app : ' || link
            when 'en' then 'You have not registered a Pix key yet: without it, Kombrio cannot pay your commissions. Add it in the app: ' || link
            when 'es' then 'Todavía no registró una clave Pix: sin ella, Kombrio no puede pagarle sus comisiones. Agréguela en la app: ' || link
            when 'de' then 'Sie haben noch keinen Pix-Schlüssel hinterlegt: Ohne ihn kann Kombrio Ihre Provisionen nicht auszahlen. Fügen Sie ihn in der App hinzu: ' || link
            else 'Você ainda não cadastrou uma chave Pix: sem ela, a Kombrio não consegue pagar suas comissões. Cadastre no app: ' || link end
          else case l
            when 'fr' then 'Kombrio verse vos commissions chaque lundi sur cette clé Pix : ' || k || E'.\n\nSi elle a changé, mettez-la à jour vous-même dans l''app (Compte › Pix), c''est votre responsabilité : ' || link || E'\n\nSi elle est toujours la bonne, vous n''avez rien à faire.'
            when 'en' then 'Kombrio pays your commissions every Monday to this Pix key: ' || k || E'.\n\nIf it has changed, update it yourself in the app (Account › Pix); keeping it up to date is your responsibility: ' || link || E'\n\nIf it is still correct, there is nothing to do.'
            when 'es' then 'Kombrio paga sus comisiones cada lunes a esta clave Pix: ' || k || E'.\n\nSi cambió, actualícela usted mismo en la app (Cuenta › Pix); mantenerla al día es su responsabilidad: ' || link || E'\n\nSi sigue siendo la correcta, no tiene que hacer nada.'
            when 'de' then 'Kombrio zahlt Ihre Provisionen jeden Montag auf diesen Pix-Schlüssel: ' || k || E'.\n\nWenn er sich geändert hat, aktualisieren Sie ihn selbst in der App (Konto › Pix); dafür sind Sie verantwortlich: ' || link || E'\n\nWenn er noch stimmt, müssen Sie nichts tun.'
            else 'A Kombrio paga suas comissões toda segunda-feira nesta chave Pix: ' || k || E'.\n\nSe ela mudou, atualize você mesmo no app (Conta › Pix); manter a chave em dia é responsabilidade sua: ' || link || E'\n\nSe continua a mesma, não precisa fazer nada.' end end));
      n := n + 1;
    exception when others then null;
    end;
    begin
      if queue_push(g.id,
        case l when 'fr' then 'Votre clé Pix est-elle toujours la bonne ?' when 'en' then 'Is your Pix key still correct?' when 'es' then '¿Su clave Pix sigue siendo la correcta?' when 'de' then 'Stimmt Ihr Pix-Schlüssel noch?' else 'Sua chave Pix continua a mesma?' end,
        case when k is null then case l when 'fr' then 'Ajoutez votre clé Pix pour recevoir vos commissions.' when 'en' then 'Add your Pix key to receive your commissions.' when 'es' then 'Agregue su clave Pix para recibir sus comisiones.' when 'de' then 'Fügen Sie Ihren Pix-Schlüssel hinzu, um Ihre Provisionen zu erhalten.' else 'Cadastre sua chave Pix para receber suas comissões.' end
          else case l when 'fr' then 'Vos virements partent sur ' || k || '. Si elle a changé, mettez-la à jour dans l''app.' when 'en' then 'Your payments go to ' || k || '. If it changed, update it in the app.' when 'es' then 'Sus pagos van a ' || k || '. Si cambió, actualícela en la app.' when 'de' then 'Ihre Auszahlungen gehen an ' || k || '. Wenn er sich geändert hat, aktualisieren Sie ihn in der App.' else 'Seus repasses vão para ' || k || '. Se ela mudou, atualize no app.' end end,
        link) is not null then p := p + 1; end if;
    exception when others then null;
    end;
  end loop;
  perform log_event('system', 'pix_key_reminder', null, null, null, jsonb_build_object('sent', n, 'push', p));
  return n;
end $$;
revoke execute on function public.pix_key_monthly_reminder() from public, anon, authenticated;

select log_event('admin', 'v204_installed', null, null, null, jsonb_build_object('script', 127));
