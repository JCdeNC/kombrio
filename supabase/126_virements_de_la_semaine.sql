-- Kombrio v203 (08/12/2026, décisions de JC) : VIREMENTS DE LA SEMAINE.
--   1. Le guide confirme sa clé Pix UNE SEULE FOIS, à l'inscription (test de 1 R$ reçu = clé confirmée). C'est à lui de la tenir
--      à jour. Un virement préparé pour une clé vérifiée part donc directement : key_check = 'confirmed' dès sa création.
--      Clé changée = nouvelle version = nouveau test de 1 R$ (inchangé) ; tant qu'il n'est pas confirmé, le guide est bloqué
--      (payout_block_reason = 'pix'). La garde « Payé refusé si clé non confirmée » (script 087) reste en place.
--   2. Les virements déjà préparés qui attendaient la question « É a sua chave? » passent confirmés si la clé est vérifiée.
--   3. Rappel à tous les guides le 1er de chaque mois (e-mail, 10 h à Rio) : « voici votre clé Pix, mettez-la à jour si elle a changé ».
--   Règle du lundi (affichée par l'Admin, rien en base) : seulement au-dessus de R$ 100, tout est soldé la dernière semaine du mois.
-- Peut être relancé sans danger.

-- 1. Nouveau virement : clé déjà vérifiée = confirmée ; sinon question au guide comme avant ----------------------------------
create or replace function public.payout_key_check_init() returns trigger
language plpgsql security definer set search_path = public as $$
declare g guides;
begin
  if new.status = 'in_progress' and new.key_check is null then
    select * into g from guides where id = new.guide_id;
    new.key_check_version := g.pix_key_version;
    if g.pix_status = 'verified' then
      new.key_check := 'confirmed';
      new.key_check_at := now();
      new.key_masked := mask_pix_typed(g.pix_key, g.pix_key_type);
    else
      new.key_check := 'waiting';
    end if;
  end if;
  return new;
end $$;

-- 2. Virements en attente de la question : confirmés si la clé est vérifiée (même version) -----------------------------------
with upd as (
  update payouts p set key_check = 'confirmed', key_check_at = now(), key_masked = mask_pix_typed(g.pix_key, g.pix_key_type)
  from guides g
  where g.id = p.guide_id and p.status = 'in_progress' and p.key_check = 'waiting'
    and g.pix_status = 'verified' and p.key_check_version is not distinct from g.pix_key_version
  returning p.id, p.num)
select log_event('admin', 'payout_key_auto', null, null, upd.id, jsonb_build_object('num', upd.num, 'rule', 'v203')) from upd;

-- 3. Rappel mensuel de la clé Pix -------------------------------------------------------------------------------------------
create or replace function public.pix_key_monthly_reminder() returns int
language plpgsql security definer set search_path = public as $$
declare g guides; l text; k text; n int := 0; link text := 'https://app.kombrio.com.br/guide/#/conta';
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
    exception when others then null;   -- un e-mail raté ne bloque pas les autres
    end;
  end loop;
  perform log_event('system', 'pix_key_reminder', null, null, null, jsonb_build_object('sent', n));
  return n;
end $$;
revoke execute on function public.pix_key_monthly_reminder() from public, anon, authenticated;

do $$ begin
  perform cron.unschedule(jobid) from cron.job where jobname = 'kombrio_rappel_cle_pix';
  perform cron.schedule('kombrio_rappel_cle_pix', '0 13 1 * *', 'select public.pix_key_monthly_reminder()');   -- le 1er, 10 h à Rio
end $$;

select log_event('admin', 'v203_installed', null, null, null, jsonb_build_object('script', 126));
