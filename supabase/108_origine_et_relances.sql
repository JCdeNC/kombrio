-- 108 · v175 : d'où viennent les inscriptions, et messages d'accompagnement. Relançable sans effet de bord.
-- 1. Origine : notée une seule fois, à l'inscription (code ?o=… du lien, lien de parrainage, lien d'un comptable, ou aucun).
--    Purement informatif : aucune prime, aucun effet sur les commissions. Lisible par l'admin seulement.
-- 2. Accompagnement : J+3 et J+10 sans activité, bravo à la 1re commission. FERMÉ tant que l'admin ne l'active pas ;
--    ne concerne que les inscrits à partir du jour de l'activation. Une seule fois par message et par personne.

-- 1. Tables ----------------------------------------------------------------------------------------------------------
create table if not exists origin_links (
  code       text primary key check (code ~ '^L-[A-Z0-9]{2,16}$'),
  label      text not null check (length(trim(label)) between 2 and 60),
  active     boolean not null default true,
  created_at timestamptz not null default now()
);
create table if not exists signup_origins (
  kind       text not null check (kind in ('guide', 'partner')),
  subject_id uuid not null,
  source     text not null check (source in ('guide', 'partner', 'accountant', 'link', 'admin', 'direct')),
  source_id  uuid,
  link_code  text,
  created_at timestamptz not null default now(),
  primary key (kind, subject_id)
);
alter table origin_links enable row level security;
alter table signup_origins enable row level security;
drop policy if exists "admin lit les liens d'origine" on origin_links;
create policy "admin lit les liens d'origine" on origin_links for select using (is_admin());
drop policy if exists "admin lit les origines" on signup_origins;
create policy "admin lit les origines" on signup_origins for select using (is_admin());
revoke insert, update, delete on origin_links, signup_origins from anon, authenticated;

insert into origin_links (code, label) values ('L-SITE', 'Site kombrio.com.br'), ('L-DEMO', 'Démo'), ('L-FAQ', 'FAQ')
on conflict (code) do nothing;

-- 2. Code → source -----------------------------------------------------------------------------------------------------
create or replace function public.origin_resolve(p_code text, out source text, out source_id uuid, out link_code text)
language plpgsql stable security definer set search_path = public as $$
declare c text := upper(trim(coalesce(p_code, '')));
begin
  if length(c) < 4 or length(c) > 24 then return; end if;
  select 'guide', g.id into source, source_id from guides g where g.code = c limit 1;
  if source is not null then return; end if;
  if c ~ '^KP-[0-9A-F]{8}$' then
    select 'partner', p.id into source, source_id from partners p where upper(left(p.id::text, 8)) = substr(c, 4) limit 1;
    if source is not null then return; end if;
  end if;
  select 'link', l.code into source, link_code from origin_links l where l.code = c and l.active;
end $$;
revoke execute on function public.origin_resolve(text) from public, anon, authenticated;

create or replace function public.origin_from_signup() returns trigger
language plpgsql security definer set search_path = public as $$
declare m jsonb; o record; s text; i uuid; l text; k text := case when tg_table_name = 'guides' then 'guide' else 'partner' end; u uuid; j jsonb := to_jsonb(new);
begin
  u := case when k = 'guide' then new.id else (j->>'manager_user')::uuid end;
  if u is not null then select raw_user_meta_data into m from auth.users where id = u; end if;
  if k = 'guide' and j->>'referred_by' is not null then s := 'guide'; i := (j->>'referred_by')::uuid;
  elsif k = 'partner' and j->>'accountant_id' is not null then s := 'accountant'; i := (j->>'accountant_id')::uuid;
  else
    select * into o from origin_resolve(m->>'origin');
    if o.source is null and k = 'guide' then select * into o from origin_resolve(m->>'ref_code'); end if;
    if o.source is not null and o.source_id is distinct from new.id then s := o.source; i := o.source_id; l := o.link_code; end if;
  end if;
  insert into signup_origins (kind, subject_id, source, source_id, link_code)
  values (k, new.id, coalesce(s, case when k = 'partner' and u is null then 'admin' else 'direct' end), i, l) on conflict do nothing;
  return null;
exception when others then return null;   -- ne bloque jamais une inscription
end $$;
revoke execute on function public.origin_from_signup() from public, anon, authenticated;
drop trigger if exists guides_origin on guides;
create trigger guides_origin after insert on guides for each row execute function public.origin_from_signup();
drop trigger if exists partners_origin on partners;
create trigger partners_origin after insert on partners for each row execute function public.origin_from_signup();

-- 3. Accompagnement ------------------------------------------------------------------------------------------------------
alter table admin_settings add column if not exists nudges_on boolean not null default false;
alter table admin_settings add column if not exists nudges_from date;

create or replace function public.nudge_text(p_kind text, p_lang text, out title text, out body text)
language plpgsql immutable set search_path = public as $$
declare l text := case when p_lang in ('pt', 'fr', 'en', 'es', 'de') then p_lang else 'pt' end; t jsonb;
begin
  if p_kind like 'p_%' and l not in ('pt', 'fr') then l := 'pt'; end if;
  t := '{
  "p_3": {"pt": ["Sua primeira visita Kombrio: 3 passos", "O seu estabelecimento está ativo na Kombrio. Para registrar a primeira visita:\n\n1. Mostre à equipe onde fica o botão QR no aplicativo.\n2. Convide os guias que já vêm até você (Início › Convidar guias).\n3. Quando um guia ou um cliente Kombrio chegar, escaneie o QR dele.\n\nPrecisa de ajuda? Escreva para contato@kombrio.com.br."],
          "fr": ["Votre première visite Kombrio : 3 étapes", "Votre établissement est actif sur Kombrio. Pour enregistrer la première visite :\n\n1. Montrez à l’équipe où se trouve le bouton QR dans l’app.\n2. Invitez les guides qui viennent déjà chez vous (Accueil › Inviter des guides).\n3. Quand un guide ou un client Kombrio arrive, scannez son QR.\n\nBesoin d’aide ? Écrivez à contato@kombrio.com.br."]},
  "p_10": {"pt": ["Podemos ajudar você a começar?", "Ainda não há nenhuma visita registrada no seu estabelecimento. O que está faltando: guias, tempo da equipe ou uma dúvida?\n\nResponda para contato@kombrio.com.br: mostramos tudo em poucos minutos. Você não paga nada sem venda."],
           "fr": ["Pouvons-nous vous aider à démarrer ?", "Aucune visite n’est encore enregistrée dans votre établissement. Que manque-t-il : des guides, du temps pour l’équipe, une réponse à une question ?\n\nÉcrivez à contato@kombrio.com.br : nous vous montrons tout en quelques minutes. Vous ne payez rien sans vente."]},
  "p_first": {"pt": ["Parabéns pela primeira comissão!", "A primeira comissão do seu estabelecimento está registrada na Kombrio. O guia vê o valor no aplicativo dele.\n\nPróximo passo: pague por Pix em até 7 dias, com o comprovante, pelo aplicativo."],
              "fr": ["Bravo pour la première commission !", "La première commission de votre établissement est enregistrée sur Kombrio. Le guide voit le montant dans son app.\n\nProchaine étape : payez par Pix dans les 7 jours, avec le reçu, depuis l’app."]},
  "g_3": {"pt": ["Crie o QR do seu primeiro grupo", "A sua conta Kombrio está ativa. Para começar:\n\n1. Crie o QR do seu próximo cliente ou grupo, com as datas da estadia.\n2. Envie o QR a ele, ou mostre o seu crachá quando estiver presente no estabelecimento.\n3. Acompanhe as visitas e a sua parte no aplicativo.\n\nVocê continua livre de recomendar ou não."],
          "fr": ["Créez le QR de votre premier groupe", "Votre compte Kombrio est actif. Pour commencer :\n\n1. Créez le QR de votre prochain client ou groupe, avec les dates du séjour.\n2. Envoyez-lui le QR, ou montrez votre badge quand vous êtes présent dans l’établissement.\n3. Suivez les visites et votre part dans l’app.\n\nVous restez libre de recommander ou non."],
          "en": ["Create the QR for your first group", "Your Kombrio account is active. To get started:\n\n1. Create the QR for your next client or group, with the dates of their stay.\n2. Send them the QR, or show your badge when you are present at the establishment.\n3. Follow the visits and your share in the app.\n\nYou remain free to recommend or not."],
          "es": ["Cree el QR de su primer grupo", "Su cuenta Kombrio está activa. Para empezar:\n\n1. Cree el QR de su próximo cliente o grupo, con las fechas de la estancia.\n2. Envíele el QR, o muestre su credencial cuando esté presente en el establecimiento.\n3. Siga las visitas y su parte en la aplicación.\n\nUsted sigue siendo libre de recomendar o no."],
          "de": ["Erstellen Sie den QR-Code Ihrer ersten Gruppe", "Ihr Kombrio-Konto ist aktiv. So fangen Sie an:\n\n1. Erstellen Sie den QR-Code für Ihren nächsten Kunden oder Ihre nächste Gruppe, mit den Aufenthaltsdaten.\n2. Senden Sie den QR-Code oder zeigen Sie Ihren Ausweis, wenn Sie im Betrieb dabei sind.\n3. Verfolgen Sie Besuche und Ihren Anteil in der App.\n\nSie entscheiden weiterhin frei, ob Sie etwas empfehlen."]},
  "g_10": {"pt": ["Podemos ajudar você a começar?", "Você ainda não criou nenhum grupo na Kombrio. Uma dúvida, ou um lugar que você gostaria de ver na lista?\n\nEscreva para contato@kombrio.com.br. Este é o último lembrete."],
           "fr": ["Pouvons-nous vous aider à démarrer ?", "Vous n’avez pas encore créé de groupe sur Kombrio. Une question, ou un lieu que vous aimeriez voir dans la liste ?\n\nÉcrivez à contato@kombrio.com.br. C’est le dernier rappel."],
           "en": ["Can we help you get started?", "You have not created a group on Kombrio yet. A question, or a place you would like to see on the list?\n\nWrite to contato@kombrio.com.br. This is the last reminder."],
           "es": ["¿Podemos ayudarle a empezar?", "Todavía no ha creado ningún grupo en Kombrio. ¿Una duda, o un lugar que le gustaría ver en la lista?\n\nEscriba a contato@kombrio.com.br. Este es el último recordatorio."],
           "de": ["Können wir Ihnen beim Start helfen?", "Sie haben auf Kombrio noch keine Gruppe erstellt. Eine Frage, oder ein Ort, den Sie gern in der Liste sähen?\n\nSchreiben Sie an contato@kombrio.com.br. Dies ist die letzte Erinnerung."]},
  "g_first": {"pt": ["Parabéns pela primeira comissão!", "A sua primeira comissão está registrada na Kombrio. O estabelecimento paga a Kombrio e a Kombrio repassa a sua parte quando recebe. Acompanhe no aplicativo e confirme a sua chave Pix quando ele pedir."],
              "fr": ["Bravo pour la première commission !", "Votre première commission est enregistrée sur Kombrio. L’établissement paie Kombrio et Kombrio vous reverse votre part quand elle la reçoit. Suivez-la dans l’app et confirmez votre clé Pix quand elle le demande."],
              "en": ["Congratulations on your first commission!", "Your first commission is recorded on Kombrio. The establishment pays Kombrio, and Kombrio passes on your share when it receives it. Follow it in the app and confirm your Pix key when asked."],
              "es": ["¡Felicidades por su primera comisión!", "Su primera comisión está registrada en Kombrio. El establecimiento paga a Kombrio y Kombrio le transfiere su parte cuando la recibe. Sígala en la aplicación y confirme su clave Pix cuando se lo pida."],
              "de": ["Glückwunsch zur ersten Provision!", "Ihre erste Provision ist auf Kombrio registriert. Der Betrieb zahlt an Kombrio, und Kombrio überweist Ihren Anteil, sobald sie ihn erhält. Verfolgen Sie ihn in der App und bestätigen Sie Ihren Pix-Schlüssel, wenn die App danach fragt."]}
  }'::jsonb;
  title := t->p_kind->l->>0; body := t->p_kind->l->>1;
end $$;
revoke execute on function public.nudge_text(text, text) from public, anon, authenticated;

create or replace function public.nudge_run() returns int
language plpgsql security definer set search_path = public as $$
declare s admin_settings; x record; w record; n int := 0; today date := (now() at time zone 'America/Sao_Paulo')::date;
begin
  select * into s from admin_settings where id = 1;
  if not coalesce(s.nudges_on, false) or s.nudges_from is null then return 0; end if;
  for x in
    with p as (
      select pa.id, pa.manager_email as email, pa.lang, coalesce(pa.manager_name, pa.name) as name,
             (coalesce(pa.validated_at, pa.created_at) at time zone 'America/Sao_Paulo')::date as d0,
             exists (select 1 from visits v where v.partner_id = pa.id and v.status <> 'cancelled') as busy,
             (select (min(v.declared_at) at time zone 'America/Sao_Paulo')::date from visits v where v.partner_id = pa.id and v.status not in ('visited', 'zero', 'cancelled')) as first_day
      from partners pa where pa.status = 'active' and pa.manager_user is not null and pa.manager_email is not null
    ), g as (
      select gu.id, gu.email, gu.lang, coalesce(gu.badge_name, gu.name) as name,
             (gu.created_at at time zone 'America/Sao_Paulo')::date as d0,
             exists (select 1 from stays t where t.guide_id = gu.id) or exists (select 1 from visits v where v.guide_id = gu.id and v.status <> 'cancelled') as busy,
             (select (min(v.declared_at) at time zone 'America/Sao_Paulo')::date from visits v where v.guide_id = gu.id and v.status not in ('visited', 'zero', 'cancelled')) as first_day
      from guides gu where gu.status = 'validated' and gu.closed_at is null and not gu.is_test and gu.email is not null
    ), a as (select 'p' as k, p.* from p union all select 'g', g.* from g)
    select a.k, a.id, a.email, a.lang, a.name, case
      when a.first_day between today - 3 and today and a.first_day >= s.nudges_from then 'first'
      when not a.busy and a.d0 >= s.nudges_from and today - a.d0 between 3 and 9 then '3'
      when not a.busy and a.d0 >= s.nudges_from and today - a.d0 between 10 and 20 then '10' end as step
    from a
  loop
    continue when x.step is null;
    continue when exists (select 1 from mail_outbox where payload->>'nudge' = x.k || '_' || x.step and payload->>'nudge_id' = x.id::text);
    select * into w from nudge_text(x.k || '_' || x.step, x.lang);
    perform queue_mail('broadcast', x.email, jsonb_build_object('nudge', x.k || '_' || x.step, 'nudge_id', x.id, 'level', 'info',
      'lang', case when x.k = 'p' and coalesce(x.lang, 'pt') <> 'fr' then 'pt' else coalesce(x.lang, 'pt') end, 'name', x.name,
      'app', case x.k when 'p' then 'partner' else 'guide' end, 'title', w.title, 'body', w.body));
    n := n + 1;
  end loop;
  return n;
end $$;
revoke execute on function public.nudge_run() from public, anon, authenticated;
do $$ begin
  perform cron.unschedule(jobid) from cron.job where jobname = 'kombrio_accompagnement';
  perform cron.schedule('kombrio_accompagnement', '45 13 * * *', 'select public.nudge_run()');   -- 10 h 45 à Rio
exception when others then raise notice 'pg_cron indisponible : accompagnement non programmé';
end $$;

-- 4. Admin -----------------------------------------------------------------------------------------------------------------
create or replace function public.admin_origins() returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare r jsonb;
begin
  if not is_admin() then raise exception 'réservé à l''administrateur'; end if;
  select jsonb_build_object(
    'on', coalesce(s.nudges_on, false), 'from', s.nudges_from,
    'links', (select coalesce(jsonb_agg(jsonb_build_object('code', l.code, 'label', l.label, 'active', l.active) order by l.created_at, l.code), '[]'::jsonb) from origin_links l),
    'sent', (select coalesce(jsonb_object_agg(q.k, q.n), '{}'::jsonb) from (select payload->>'nudge' as k, count(*) as n from mail_outbox where payload ? 'nudge' group by 1) q),
    'list', (select coalesce(jsonb_agg(jsonb_build_object('kind', o.kind, 'name', coalesce(g.name, p.name), 'actor', g.actor_kind, 'source', o.source, 'at', o.created_at,
        'from', case o.source when 'guide' then (select coalesce(y.badge_name, y.name) || coalesce(' · ' || y.code, '') from guides y where y.id = o.source_id)
                              when 'partner' then (select y.name from partners y where y.id = o.source_id)
                              when 'accountant' then (select y.name from accountants y where y.id = o.source_id)
                              when 'link' then (select y.label from origin_links y where y.code = o.link_code) end,
        'active', exists (select 1 from visits v where v.status not in ('visited', 'zero', 'cancelled') and ((o.kind = 'guide' and v.guide_id = o.subject_id) or (o.kind = 'partner' and v.partner_id = o.subject_id)))
      ) order by o.created_at desc), '[]'::jsonb)
      from signup_origins o left join guides g on o.kind = 'guide' and g.id = o.subject_id left join partners p on o.kind = 'partner' and p.id = o.subject_id
      where coalesce(g.id, p.id) is not null and not coalesce(g.is_test, false)))
  into r from admin_settings s where s.id = 1;
  return r;
end $$;
revoke execute on function public.admin_origins() from public, anon;
grant execute on function public.admin_origins() to authenticated;

create or replace function public.admin_origin_link(p_label text, p_code text default null, p_active boolean default true) returns jsonb
language plpgsql security definer set search_path = public as $$
declare c text := p_code;
begin
  if not is_admin() then raise exception 'réservé à l''administrateur'; end if;
  if c is null then
    if length(trim(coalesce(p_label, ''))) not between 2 and 60 then return jsonb_build_object('ok', false); end if;
    loop
      c := 'L-' || upper(substr(md5(gen_random_uuid()::text), 1, 5));
      exit when not exists (select 1 from origin_links where code = c);
    end loop;
    insert into origin_links (code, label) values (c, trim(p_label));
    perform log_event('admin', 'origin_link_created', null, null, null, jsonb_build_object('code', c, 'label', trim(p_label)));
  else
    update origin_links set active = p_active where code = c;
    if not found then return jsonb_build_object('ok', false); end if;
    perform log_event('admin', 'origin_link_changed', null, null, null, jsonb_build_object('code', c, 'active', p_active));
  end if;
  return jsonb_build_object('ok', true, 'code', c);
end $$;
revoke execute on function public.admin_origin_link(text, text, boolean) from public, anon;
grant execute on function public.admin_origin_link(text, text, boolean) to authenticated;

create or replace function public.admin_set_nudges(p_on boolean) returns jsonb
language plpgsql security definer set search_path = public as $$
begin
  if not is_admin() then raise exception 'réservé à l''administrateur'; end if;
  update admin_settings set nudges_on = p_on, nudges_from = case when p_on then (now() at time zone 'America/Sao_Paulo')::date else nudges_from end where id = 1;
  perform log_event('admin', 'nudges_set', null, null, null, jsonb_build_object('on', p_on));
  return jsonb_build_object('ok', true);
end $$;
revoke execute on function public.admin_set_nudges(boolean) from public, anon;
grant execute on function public.admin_set_nudges(boolean) to authenticated;

insert into ledger (actor_kind, event, data) select 'system', 'v175_installed', jsonb_build_object('script', '108')
where not exists (select 1 from ledger where event = 'v175_installed');

-- Résultat : trois « oui » (l'accompagnement reste fermé).
select 'Origine des inscriptions' as controle, case when (select count(*) from pg_trigger where tgname in ('guides_origin', 'partners_origin')) = 2 then 'oui' else 'NON' end as resultat
union all select 'Accompagnement installé', case when to_regprocedure('public.nudge_run()') is not null and (select title from nudge_text('g_10', 'de')) is not null then 'oui' else 'NON' end
union all select 'Tâche de 10 h 45', case when to_regclass('cron.job') is not null and query_to_xml('select jobname from cron.job where jobname = ''kombrio_accompagnement''', false, true, '')::text like '%kombrio_accompagnement%' then 'oui' else 'NON' end;
