-- Kombrio v150 (29/11/2026, demande de JC) : ACCÈS « CONTADOR DA LTDA » — le comptable de la société Kombrio.
-- Il voit toutes les données utiles à la comptabilité, SAUF ce qui pourrait servir à faire un virement :
--   • jamais de clé Pix (guides, établissements, Kombrio), ni de titulaire Pix, ni de jeton (QR, liens secrets, Inter) ;
--   • jamais la « position » d'argent (solde attendu en banque, dû aux guides, etc.) ni le solde Inter ;
--   • aucune fonction qui paie, valide, confirme ou envoie quoi que ce soit.
-- Comment c'est garanti (dans la base, pas seulement à l'écran) :
--   1. Rôle « contador » dans profiles. is_admin() reste faux pour lui : toutes les règles d'accès (RLS) et toutes les
--      fonctions d'administration (paiements, virements, Pix 1 R$, comprovantes…) le refusent déjà, et la fonction Inter
--      (Edge) n'accepte que role = 'admin'.
--   2. Il ne lit AUCUNE table directement : seulement par contador_dados() et contador_arquivo(), qui choisissent les
--      colonnes une par une (liste blanche) et notent chaque lecture et chaque export au journal (ledger, « contador »).
--   3. C'est l'admin qui donne l'accès et qui le retire : invitation par e-mail (lien à usage unique, 7 jours, lié à
--      l'e-mail), date de fin facultative. « Retirer l'accès » coupe tout de suite le module (vérifié par la base à chaque
--      appel), sans supprimer le compte ni toucher à ses autres espaces. Changement de comptable = retirer l'ancien, inviter le
--      nouveau ; le journal des connexions et des exports de l'ancien reste (journal non modifiable).
-- À lancer une fois dans Supabase › SQL Editor, après 085. Peut être relancé sans danger. Aucune donnée n'est modifiée.

-- 1. Rôle et table des comptables de la LTDA ---------------------------------------------------------------------------
alter table profiles drop constraint if exists profiles_role_check;
alter table profiles add constraint profiles_role_check check (role in ('guide', 'admin', 'partner', 'contador'));

create table if not exists ltda_contadores (
  id uuid primary key default gen_random_uuid(),
  name text not null check (length(trim(name)) between 2 and 120),
  email text not null check (email ~* '^[^@\s]+@[^@\s]+\.[^@\s]+$' and length(email) <= 160),
  firm text not null default '' check (length(firm) <= 120),
  crc text not null default '' check (length(crc) <= 30),
  lang text not null default 'pt' check (lang in ('pt', 'fr')),
  status text not null default 'invited' check (status in ('invited', 'active', 'revoked')),
  invite_hash text,                 -- empreinte SHA-256 du lien d'invitation (le lien lui-même n'est jamais gardé)
  invite_expires timestamptz,
  user_id uuid unique references auth.users on delete set null,
  invited_by uuid,
  created_at timestamptz not null default now(),
  activated_at timestamptz,
  revoked_at timestamptz,
  last_seen_at timestamptz,
  access_until date                -- fin d'accès facultative (incluse), choisie par l'admin
);
alter table ltda_contadores add column if not exists access_until date;
create unique index if not exists ltda_contadores_email on ltda_contadores (lower(email));
alter table ltda_contadores enable row level security;   -- aucun accès direct : seulement par les fonctions ci-dessous

create or replace function public.is_contador() returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from profiles p join ltda_contadores c on c.user_id = p.id
                 where p.id = auth.uid() and p.role = 'contador' and c.status = 'active'
                   and (c.access_until is null or c.access_until >= (now() at time zone 'America/Sao_Paulo')::date))
$$;
grant execute on function public.is_contador() to authenticated;

-- 2. Inscription par le lien d'invitation (branche ajoutée à handle_new_user, sans toucher au reste) ------------------
do $$
declare src text;
begin
  src := pg_get_functiondef('public.handle_new_user()'::regprocedure);
  if src like '%contador_invite%' then return; end if;
  if src not like '%r := case when m->>''role'' = ''admin''%' then raise exception 'handle_new_user : repère introuvable'; end if;
  src := replace(src, 'r := case when m->>''role'' = ''admin''',
    '-- v150 (script 086) : comptable de la LTDA, seulement avec une invitation valable pour cet e-mail.
  if m->>''role'' = ''contador'' then
    update ltda_contadores set user_id = new.id, status = ''active'', activated_at = now(), invite_hash = null, invite_expires = null
     where status = ''invited'' and user_id is null and invite_expires > now() and lower(email) = lower(new.email)
       and invite_hash = encode(sha256(convert_to(coalesce(m->>''invite'', ''''), ''UTF8'')), ''hex'');  -- contador_invite
    if not found then raise exception ''contador_invite''; end if;
    insert into profiles (id, role) values (new.id, ''contador'');
    insert into ledger (actor, actor_kind, event, data) values (new.id, ''contador'', ''contador_signup'', jsonb_build_object(''email'', lower(new.email)));
    return new;
  end if;
  r := case when m->>''role'' = ''admin''');
  execute src;
end $$;

-- Page d'invitation (sans compte) : à qui est destiné ce lien ?
create or replace function public.contador_invite_info(p_token text) returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object('name', c.name, 'email', c.email, 'firm', c.firm, 'lang', c.lang)
  from ltda_contadores c
  where p_token is not null and p_token like 'CI-%' and c.status = 'invited' and c.user_id is null and c.invite_expires > now()
    and c.invite_hash = encode(sha256(convert_to(p_token, 'UTF8')), 'hex')
$$;
grant execute on function public.contador_invite_info(text) to anon, authenticated;

-- 3. Administration : inviter, lister (avec le journal des accès), couper / rétablir ------------------------------------
drop function if exists public.admin_contador_invite(text, text, text, text, text);
create or replace function public.admin_contador_invite(p_name text, p_email text, p_firm text, p_crc text, p_lang text default 'pt', p_until date default null) returns jsonb
language plpgsql security definer set search_path = public as $$
declare e text := lower(trim(coalesce(p_email, ''))); c ltda_contadores; had boolean; tok text; link text; l text := case when p_lang = 'fr' then 'fr' else 'pt' end;
begin
  if not is_admin() then raise exception 'réservé à l''administrateur'; end if;
  if length(trim(coalesce(p_name, ''))) < 2 then return jsonb_build_object('ok', false, 'reason', 'name'); end if;
  if e !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' then return jsonb_build_object('ok', false, 'reason', 'email'); end if;
  if p_until is not null and p_until < (now() at time zone 'America/Sao_Paulo')::date then return jsonb_build_object('ok', false, 'reason', 'until'); end if;
  select * into c from ltda_contadores where lower(email) = e for update;
  had := found;
  if had and c.user_id is not null then return jsonb_build_object('ok', false, 'reason', 'exists'); end if;
  -- Un e-mail qui a déjà un compte Kombrio (guide, gérant, admin) ne peut pas devenir comptable : il faut un autre e-mail.
  if exists (select 1 from auth.users u where lower(u.email) = e) then return jsonb_build_object('ok', false, 'reason', 'account'); end if;
  tok := 'CI-' || replace(gen_random_uuid()::text, '-', '') || replace(gen_random_uuid()::text, '-', '');
  if had then
    update ltda_contadores set name = left(trim(p_name), 120), firm = left(trim(coalesce(p_firm, '')), 120), crc = left(trim(coalesce(p_crc, '')), 30),
           lang = l, status = 'invited', invite_hash = encode(sha256(convert_to(tok, 'UTF8')), 'hex'), invite_expires = now() + interval '7 days',
           invited_by = auth.uid(), revoked_at = null, access_until = p_until
     where id = c.id returning * into c;
  else
    insert into ltda_contadores (name, email, firm, crc, lang, invite_hash, invite_expires, invited_by, access_until)
    values (left(trim(p_name), 120), e, left(trim(coalesce(p_firm, '')), 120), left(trim(coalesce(p_crc, '')), 30), l,
            encode(sha256(convert_to(tok, 'UTF8')), 'hex'), now() + interval '7 days', auth.uid(), p_until)
    returning * into c;
  end if;
  link := 'https://app.kombrio.com.br/admin/#/contador/' || tok;
  begin
    perform queue_mail('broadcast', e, jsonb_build_object('lang', l, 'level', 'info', 'name', split_part(c.name, ' ', 1), 'app', 'admin', 'link', link,
      'title', case when l = 'fr' then 'Votre accès comptable à Kombrio' else 'Seu acesso de contador à Kombrio' end,
      'body', case when l = 'fr' then
          'Kombrio vous invite à consulter sa comptabilité (lecture seule) : commissions, reversements aux guides, INSS, IRRF et exports.' || E'\n\n' ||
          'Créez votre accès avec ce lien (valable 7 jours, à usage unique, pour cet e-mail) : ' || link || E'\n\n' ||
          'Gardez ce lien pour vous. Ensuite, vous entrerez avec votre e-mail et votre mot de passe sur https://app.kombrio.com.br/admin/'
        else
          'A Kombrio convida você a consultar a contabilidade da empresa (somente leitura): comissões, repasses aos guias, INSS, IRRF e exportações.' || E'\n\n' ||
          'Crie o seu acesso por este link (válido 7 dias, uso único, para este e-mail): ' || link || E'\n\n' ||
          'Guarde este link só para você. Depois, entre com seu e-mail e senha em https://app.kombrio.com.br/admin/' end));
  exception when others then null;
  end;
  perform log_event('admin', 'contador_invited', null, null, null, jsonb_build_object('contador', c.id, 'email', e, 'until', p_until));
  return jsonb_build_object('ok', true, 'id', c.id, 'link', link);
end $$;
grant execute on function public.admin_contador_invite(text, text, text, text, text, date) to authenticated;

create or replace function public.admin_contadores() returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
  if not is_admin() then raise exception 'réservé à l''administrateur'; end if;
  return jsonb_build_object(
    'list', coalesce((select jsonb_agg(jsonb_build_object('id', c.id, 'name', c.name, 'email', c.email, 'firm', c.firm, 'crc', c.crc, 'lang', c.lang,
              'status', case when c.status = 'invited' and c.invite_expires <= now() then 'expired'
                             when c.status = 'active' and c.access_until < (now() at time zone 'America/Sao_Paulo')::date then 'ended' else c.status end,
              'access_until', c.access_until,
              'invite_expires', c.invite_expires, 'created_at', c.created_at, 'activated_at', c.activated_at, 'revoked_at', c.revoked_at,
              'last_seen_at', c.last_seen_at) order by c.created_at desc) from ltda_contadores c), '[]'::jsonb),
    'log', coalesce((select jsonb_agg(jsonb_build_object('at', l.at, 'event', l.event, 'who', c.name, 'data', l.data) order by l.at desc)
              from (select * from ledger where actor_kind = 'contador'
                       or event in ('contador_invited', 'contador_active', 'contador_revoked', 'contador_until') order by at desc limit 300) l
              left join ltda_contadores c on c.user_id = l.actor or c.id::text = l.data->>'contador'), '[]'::jsonb));
end $$;
grant execute on function public.admin_contadores() to authenticated;

create or replace function public.admin_contador_set(p_id uuid, p_status text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare c ltda_contadores;
begin
  if not is_admin() then raise exception 'réservé à l''administrateur'; end if;
  if p_status not in ('active', 'revoked') then return jsonb_build_object('ok', false, 'reason', 'status'); end if;
  select * into c from ltda_contadores where id = p_id for update;
  if not found then return jsonb_build_object('ok', false, 'reason', 'contador'); end if;
  if p_status = 'active' and c.user_id is null then return jsonb_build_object('ok', false, 'reason', 'no_account'); end if;
  update ltda_contadores set status = p_status, revoked_at = case when p_status = 'revoked' then now() end,
         invite_hash = case when p_status = 'revoked' then null else invite_hash end,
         access_until = case when p_status = 'active' and access_until < (now() at time zone 'America/Sao_Paulo')::date then null else access_until end
   where id = c.id;
  -- Retrait immédiat du seul droit « contador da LTDA » : is_contador() devient faux, donc toutes les fonctions du module
  -- refusent dès l'appel suivant. Le compte n'est ni supprimé ni déconnecté : il voit « accès coupé » et peut être rétabli.
  -- L'espace « Meu contador » (v144, lien secret A-…) est un autre système : il n'est pas touché.
  perform log_event('admin', 'contador_' || p_status, null, null, null, jsonb_build_object('contador', c.id));
  return jsonb_build_object('ok', true);
end $$;
grant execute on function public.admin_contador_set(uuid, text) to authenticated;

-- Date de fin d'accès (null = sans fin). À la date passée, la base refuse tout (is_contador).
create or replace function public.admin_contador_until(p_id uuid, p_until date) returns jsonb
language plpgsql security definer set search_path = public as $$
begin
  if not is_admin() then raise exception 'réservé à l''administrateur'; end if;
  if p_until is not null and p_until < (now() at time zone 'America/Sao_Paulo')::date then return jsonb_build_object('ok', false, 'reason', 'until'); end if;
  update ltda_contadores set access_until = p_until where id = p_id;
  if not found then return jsonb_build_object('ok', false, 'reason', 'contador'); end if;
  perform log_event('admin', 'contador_until', null, null, null, jsonb_build_object('contador', p_id, 'until', p_until));
  return jsonb_build_object('ok', true);
end $$;
grant execute on function public.admin_contador_until(uuid, date) to authenticated;

-- 4. Espace du comptable ------------------------------------------------------------------------------------------------
drop function if exists public.contador_me();
create or replace function public.contador_me() returns jsonb
language plpgsql security definer set search_path = public as $$
declare r jsonb;
begin
  if not is_contador() then return null; end if;
  -- Connexion : notée au journal (une fois par demi-heure au plus).
  if not exists (select 1 from ledger where actor = auth.uid() and event = 'contador_login' and at > now() - interval '30 minutes') then
    perform log_event('contador', 'contador_login', null, null, null, '{}'::jsonb);
  end if;
  update ltda_contadores set last_seen_at = now() where user_id = auth.uid();
  select jsonb_build_object('name', c.name, 'email', c.email, 'firm', c.firm, 'crc', c.crc, 'lang', c.lang,
           'company', (select jsonb_build_object('name', s.company_name, 'cnpj', s.cnpj, 'opened_on', s.cnpj_opened_on, 'regime', s.tax_regime)
                       from admin_settings s where s.id = 1), 'access_until', c.access_until)
  into r from ltda_contadores c where c.user_id = auth.uid();
  return r;
end $$;
grant execute on function public.contador_me() to authenticated;

-- Garde commune : comptable actif (ou admin, pour vérifier ce qu'il voit) ; trace au journal.
create or replace function public.contador_guard(p_event text, p_data jsonb) returns void
language plpgsql security definer set search_path = public as $$
begin
  if is_contador() then
    update ltda_contadores set last_seen_at = now() where user_id = auth.uid();
    perform log_event('contador', p_event, null, null, null, p_data);
  elsif is_admin() then
    perform log_event('admin', p_event, null, null, null, p_data);
  else
    raise exception 'réservé au comptable de Kombrio';
  end if;
end $$;
revoke execute on function public.contador_guard(text, jsonb) from public, anon, authenticated;

-- Date locale (Kombrio : Rio de Janeiro).
create or replace function public.ct_day(p_ts timestamptz) returns date language sql immutable as $$
  select (p_ts at time zone 'America/Sao_Paulo')::date
$$;

-- Toutes les lectures du comptable. Chaque type renvoie une liste de lignes (colonnes choisies une par une).
-- p_from / p_to : dates locales incluses. p_export = true : c'est un téléchargement (noté « contador_export »).
create or replace function public.contador_dados(p_kind text, p_from date default null, p_to date default null, p_export boolean default false) returns jsonb
language plpgsql security definer set search_path = public as $$
declare d1 date := coalesce(p_from, date_trunc('year', ct_day(now()))::date);
        d2 date := coalesce(p_to, ct_day(now()));
        r jsonb;
begin
  if p_kind not in ('resumo', 'repasses', 'repasses_linhas', 'inss', 'irrf', 'informe', 'recebimentos', 'comissoes',
                    'guias', 'estabelecimentos', 'nfse', 'despesas', 'ajustes', 'regras', 'obrigacoes') then
    raise exception 'tipo desconhecido';
  end if;
  if d2 < d1 or d2 - d1 > 1830 then raise exception 'período inválido'; end if;
  perform contador_guard(case when p_export then 'contador_export' else 'contador_view' end,
                         jsonb_build_object('kind', p_kind, 'from', d1, 'to', d2));

  if p_kind = 'resumo' then
    -- Mois par mois : flux de l'activité (jamais de solde).
    with m as (select generate_series(date_trunc('month', d1), date_trunc('month', d2), interval '1 month')::date as mes),
    vi as (select date_trunc('month', ct_day(received_at))::date mes, count(*) n, sum(received_cents) rec, sum(guide_cents) gui, sum(kombrio_cents) kom
           from visits where status in ('received', 'payout_pending', 'paid') and received_at is not null
             and ct_day(received_at) between d1 and d2 group by 1),
    aj as (select date_trunc('month', ct_day(coalesce(settled_at, created_at)))::date mes, sum(kombrio_delta) kom, sum(guide_delta) gui
           from adjustments where (partner_status = 'settled' or delta_cents < 0) and ct_day(coalesce(settled_at, created_at)) between d1 and d2 group by 1),
    pa as (select date_trunc('month', ct_day(verified_at))::date mes, sum(received_cents) rec, count(*) n
           from payments where status = 'verified' and verified_at is not null and ct_day(verified_at) between d1 and d2 group by 1),
    po as (select date_trunc('month', ct_day(paid_at))::date mes, count(*) n, count(distinct guide_id) b, sum(coalesce(gross_cents, amount_cents)) gro,
                  sum(inss_cents) inss, sum(irrf_pf_cents) ipf, sum(irrf_pj_cents) ipj, sum(amount_cents) net
           from payouts where status = 'paid' and paid_at is not null and ct_day(paid_at) between d1 and d2 group by 1),
    ex as (select date_trunc('month', ct_day(created_at))::date mes, sum(amount_cents) tot from kombrio_expenses
           where ct_day(created_at) between d1 and d2 group by 1),
    de as (select date_trunc('month', month)::date mes, sum(inss_cents) inss, sum(case when status = 'paid' then inss_cents else 0 end) pago,
                  sum(case when status = 'paid' then coalesce(darf_total_cents, 0) else 0 end) darf
           from inss_declarations where month between date_trunc('month', d1) and d2 group by 1)
    select coalesce(jsonb_agg(jsonb_build_object(
        'mes', to_char(m.mes, 'YYYY-MM'),
        'comissoes_n', coalesce(vi.n, 0), 'comissoes_recebidas_cents', coalesce(vi.rec, 0),
        'parte_guias_cents', coalesce(vi.gui, 0) + coalesce(aj.gui, 0), 'receita_kombrio_cents', coalesce(vi.kom, 0) + coalesce(aj.kom, 0),
        'ajustes_kombrio_cents', coalesce(aj.kom, 0),
        'pix_recebidos_n', coalesce(pa.n, 0), 'pix_recebidos_cents', coalesce(pa.rec, 0),
        'repasses_n', coalesce(po.n, 0), 'beneficiarios_n', coalesce(po.b, 0), 'repasses_bruto_cents', coalesce(po.gro, 0),
        'inss_retido_cents', coalesce(po.inss, 0), 'irrf_pf_cents', coalesce(po.ipf, 0), 'irrf_pj_cents', coalesce(po.ipj, 0),
        'repasses_liquido_cents', coalesce(po.net, 0),
        'inss_declarado_cents', coalesce(de.inss, 0), 'inss_pago_cents', coalesce(de.pago, 0), 'darf_pago_cents', coalesce(de.darf, 0),
        'despesas_cents', coalesce(ex.tot, 0)) order by m.mes), '[]'::jsonb)
    into r from m left join vi using (mes) left join aj using (mes) left join pa using (mes) left join po using (mes)
                 left join ex using (mes) left join de using (mes);

  elsif p_kind = 'repasses' then
    select coalesce(jsonb_agg(jsonb_build_object(
        'num', p.num, 'criado', ct_day(p.at), 'pago', ct_day(p.paid_at), 'guia', g.name, 'codigo', g.code, 'tipo_ator', g.actor_kind,
        'situacao_fiscal', g.fiscal_status, 'cpf', g.cpf, 'cnpj', g.cnpj,
        'bruto_cents', coalesce(p.gross_cents, p.amount_cents), 'inss_cents', p.inss_cents, 'irrf_pf_cents', p.irrf_pf_cents,
        'irrf_pj_cents', p.irrf_pj_cents, 'liquido_cents', p.amount_cents, 'expresso', p.express, 'referencia', p.reference,
        'recebimento_guia', p.received_status) order by p.paid_at, p.num), '[]'::jsonb)
    into r from payouts p join guides g on g.id = p.guide_id
    where p.status = 'paid' and p.paid_at is not null and ct_day(p.paid_at) between d1 and d2;

  elsif p_kind = 'repasses_linhas' then
    -- Une ligne par repasse et par établissement (tomador) : base de l'INSS déclaré sous le CNPJ de l'établissement.
    select coalesce(jsonb_agg(jsonb_build_object(
        'repasse', p.num, 'repasse_id', p.id, 'pago', ct_day(p.paid_at), 'guia', g.name, 'codigo', g.code, 'cpf', g.cpf, 'cnpj', g.cnpj,
        'estabelecimento', pa.name, 'estabelecimento_id', pa.id, 'estabelecimento_cnpj', pa.tax_id, 'tipo', l.tax_kind,
        'bruto_cents', l.gross_cents, 'inss_aliquota', l.inss_rate, 'inss_cents', l.inss_cents, 'liquido_cents', l.net_cents,
        'nf_numero', l.nf_number, 'nf_arquivo', l.nf_file is not null) order by p.paid_at, p.num, pa.name), '[]'::jsonb)
    into r from payout_lines l join payouts p on p.id = l.payout_id join guides g on g.id = p.guide_id join partners pa on pa.id = l.partner_id
    where p.status = 'paid' and p.paid_at is not null and ct_day(p.paid_at) between d1 and d2;

  elsif p_kind = 'inss' then
    select coalesce(jsonb_agg(jsonb_build_object(
        'id', d.id, 'num', d.num, 'competencia', to_char(d.month, 'YYYY-MM'), 'estabelecimento', pa.name, 'declarante', d.declarant_name,
        'declarante_cnpj', d.declarant_tax_id, 'quem_declara', d.filing, 'guias_n', d.guides, 'base_cents', d.gross_cents, 'inss_cents', d.inss_cents,
        'situacao', d.status, 'esocial_recibo', d.esocial_receipt, 'esocial_em', ct_day(d.esocial_at), 'dctfweb_recibo', d.dctfweb_receipt,
        'dctfweb_em', ct_day(d.dctfweb_at), 'vencimento_dctfweb', d.dctf_due, 'vencimento_darf', d.darf_due, 'darf_numero', d.darf_number,
        'darf_total_cents', d.darf_total_cents, 'darf_acrescimos_cents', d.darf_extra_cents, 'pago_em', d.paid_on, 'pago_como', d.paid_how,
        'pago_ref', d.paid_ref, 'darf_arquivo', d.darf_pdf is not null, 'comprovante_arquivo', d.paid_proof is not null, 'sha256', d.sha256)
        order by d.month, pa.name), '[]'::jsonb)
    into r from inss_declarations d join partners pa on pa.id = d.partner_id
    where d.month between date_trunc('month', d1) and d2;

  elsif p_kind = 'irrf' then
    -- Par bénéficiaire et par mois de paiement : base de l'EFD-Reinf (R-4010 pessoa física, R-4020 pessoa jurídica).
    select coalesce(jsonb_agg(x order by x->>'mes', x->>'beneficiario'), '[]'::jsonb) into r from (
      select jsonb_build_object('mes', to_char(date_trunc('month', ct_day(p.paid_at)), 'YYYY-MM'), 'beneficiario', g.name, 'codigo', g.code,
               'natureza', case when l.tax_kind = 'cnpj' then 'PJ' else 'PF' end, 'cpf', g.cpf, 'cnpj', g.cnpj, 'situacao_fiscal', g.fiscal_status,
               'repasses_n', count(distinct p.id), 'rendimento_bruto_cents', sum(l.gross_cents), 'inss_cents', sum(l.inss_cents),
               'irrf_cents', case when l.tax_kind = 'cnpj' then max(t.pj) else max(t.pf) end) x
      from payout_lines l join payouts p on p.id = l.payout_id join guides g on g.id = p.guide_id
      join lateral (select sum(p2.irrf_pf_cents) pf, sum(p2.irrf_pj_cents) pj from payouts p2
                    where p2.guide_id = p.guide_id and p2.status = 'paid' and p2.paid_at is not null
                      and date_trunc('month', ct_day(p2.paid_at)) = date_trunc('month', ct_day(p.paid_at))) t on true
      where p.status = 'paid' and p.paid_at is not null and ct_day(p.paid_at) between d1 and d2
      group by date_trunc('month', ct_day(p.paid_at)), g.id, g.name, g.code, g.cpf, g.cnpj, g.fiscal_status, l.tax_kind) z;

  elsif p_kind = 'informe' then
    -- Relevé annuel par bénéficiaire (informe de rendimentos) : année de p_from, mois par mois.
    d1 := date_trunc('year', d1)::date; d2 := (d1 + interval '1 year' - interval '1 day')::date;
    select coalesce(jsonb_agg(x order by x->>'beneficiario'), '[]'::jsonb) into r from (
      select jsonb_build_object('ano', extract(year from d1)::int, 'beneficiario', g.name, 'codigo', g.code, 'cpf', g.cpf, 'cnpj', g.cnpj,
               'situacao_fiscal', g.fiscal_status,
               'bruto_pf_cents', coalesce(sum(l.gross_cents) filter (where l.tax_kind = 'cpf'), 0),
               'bruto_pj_cents', coalesce(sum(l.gross_cents) filter (where l.tax_kind = 'cnpj'), 0),
               'inss_cents', coalesce(sum(l.inss_cents), 0),
               'irrf_cents', (select coalesce(sum(p2.irrf_pf_cents + p2.irrf_pj_cents), 0) from payouts p2 where p2.guide_id = g.id and p2.status = 'paid'
                              and p2.paid_at is not null and ct_day(p2.paid_at) between d1 and d2),
               'meses', (select jsonb_object_agg(to_char(mm, 'MM'), coalesce((select sum(l2.gross_cents) from payout_lines l2 join payouts p3 on p3.id = l2.payout_id
                              where p3.guide_id = g.id and p3.status = 'paid' and p3.paid_at is not null
                                and date_trunc('month', ct_day(p3.paid_at)) = mm), 0))
                         from generate_series(d1, d2, interval '1 month') mm)) x
      from payout_lines l join payouts p on p.id = l.payout_id join guides g on g.id = p.guide_id
      where p.status = 'paid' and p.paid_at is not null and ct_day(p.paid_at) between d1 and d2
      group by g.id, g.name, g.code, g.cpf, g.cnpj, g.fiscal_status) z;

  elsif p_kind = 'recebimentos' then
    select coalesce(jsonb_agg(jsonb_build_object(
        'num', y.num, 'enviado', ct_day(y.submitted_at), 'confirmado', ct_day(y.verified_at), 'estabelecimento', pa.name, 'cnpj', pa.tax_id,
        'valor_cents', y.amount_cents, 'recebido_cents', y.received_cents, 'meio', y.method, 'situacao', y.status, 'referencia', y.pix_ref)
        order by y.submitted_at), '[]'::jsonb)
    into r from payments y join partners pa on pa.id = y.partner_id
    where ct_day(coalesce(y.verified_at, y.submitted_at)) between d1 and d2;

  elsif p_kind = 'comissoes' then
    select coalesce(jsonb_agg(jsonb_build_object(
        'num', v.num, 'codigo', v.code, 'dia', v.visit_day, 'recebido_em', ct_day(v.received_at), 'estabelecimento', pa.name, 'estabelecimento_cnpj', pa.tax_id,
        'guia', g.name, 'guia_codigo', g.code, 'tipo', v.guide_tax_kind, 'papel', coalesce(v.actor_role, 'guide'), 'pessoas', coalesce(v.people_served, v.people),
        'conta_cents', v.invoice_cents, 'comissao_cents', v.received_cents, 'taxa', v.commission_rate, 'parte_guia_cents', v.guide_cents,
        'parte_kombrio_cents', v.kombrio_cents, 'situacao', v.status, 'repasse', po.num) order by v.received_at, v.num), '[]'::jsonb)
    into r from visits v join partners pa on pa.id = v.partner_id join guides g on g.id = v.guide_id left join payouts po on po.id = v.payout_id
    where v.status in ('received', 'payout_pending', 'paid') and v.received_at is not null and ct_day(v.received_at) between d1 and d2;

  elsif p_kind = 'guias' then
    -- Cadastro (sem chave Pix, sem titular Pix, sem documentos nem fotos).
    select coalesce(jsonb_agg(jsonb_build_object(
        'codigo', g.code, 'nome', g.name, 'tipo_ator', g.actor_kind, 'tipo', g.tax_kind, 'situacao_fiscal', g.fiscal_status, 'cpf', g.cpf, 'cnpj', g.cnpj,
        'cadastur', coalesce(g.cadastur_number, g.license), 'cadastur_validade', g.cadastur_valid_until, 'email', g.email, 'telefone', g.phone,
        'cidade', g.city_id, 'situacao', g.status, 'verificado_em', ct_day(g.verified_at), 'cadastro', ct_day(g.created_at), 'teste', g.is_test)
        order by g.name), '[]'::jsonb)
    into r from guides g;

  elsif p_kind = 'estabelecimentos' then
    select coalesce(jsonb_agg(jsonb_build_object(
        'nome', p.name, 'tipo', p.type, 'cnpj', p.tax_id, 'endereco', p.address, 'bairro', p.area, 'cidade', p.city_id, 'situacao', p.status,
        'responsavel', p.manager_name, 'email', p.manager_email, 'telefone', p.manager_phone, 'modelo_comissao', p.commission_model,
        'taxa', p.commission_rate, 'inss_quem_declara', p.inss_filing, 'procuracao_ecac', ct_day(p.inss_procuracao_at),
        'cadastro', ct_day(p.created_at), 'validado', ct_day(p.validated_at)) order by p.name), '[]'::jsonb)
    into r from partners p;

  elsif p_kind = 'nfse' then
    select coalesce(jsonb_agg(jsonb_build_object(
        'competencia', to_char(n.month, 'YYYY-MM'), 'mes', n.month, 'estabelecimento', pa.name, 'estabelecimento_id', pa.id, 'cnpj', pa.tax_id,
        'numero', n.number, 'valor_cents', n.amount_cents, 'arquivo', n.file is not null, 'registrado', ct_day(n.created_at))
        order by n.month, pa.name), '[]'::jsonb)
    into r from partner_nfse n join partners pa on pa.id = n.partner_id
    where n.month between date_trunc('month', d1) and d2;

  elsif p_kind = 'despesas' then
    select coalesce(jsonb_agg(jsonb_build_object('num', e.num, 'data', ct_day(e.created_at), 'categoria', e.category, 'valor_cents', e.amount_cents,
        'referencia', e.reference, 'nota', e.note) order by e.created_at), '[]'::jsonb)
    into r from kombrio_expenses e where ct_day(e.created_at) between d1 and d2;

  elsif p_kind = 'ajustes' then
    select coalesce(jsonb_agg(jsonb_build_object('num', a.num, 'criado', ct_day(a.created_at), 'liquidado', ct_day(a.settled_at), 'estabelecimento', pa.name,
        'guia', g.name, 'diferenca_cents', a.delta_cents, 'parte_guia_cents', a.guide_delta, 'parte_kombrio_cents', a.kombrio_delta,
        'motivo', a.reason, 'situacao', a.partner_status, 'repasse', po.num) order by a.created_at), '[]'::jsonb)
    into r from adjustments a left join partners pa on pa.id = a.partner_id left join guides g on g.id = a.guide_id left join payouts po on po.id = a.payout_id
    where ct_day(a.created_at) between d1 and d2 or (a.settled_at is not null and ct_day(a.settled_at) between d1 and d2);

  elsif p_kind = 'regras' then
    select coalesce(jsonb_agg(jsonb_build_object('cidade', t.city_id, 'tipo', t.kind, 'aliquota', t.rate, 'teto_cents', t.ceiling_cents,
        'faixas', t.brackets, 'parametros', t.params, 'inicio', t.valid_from, 'fim', t.valid_to, 'fonte', t.source, 'nota', t.note)
        order by t.kind, t.valid_from), '[]'::jsonb)
    into r from tax_rules t;

  else   -- obrigacoes
    select coalesce(jsonb_agg(jsonb_build_object('codigo', o.code, 'categoria', o.category, 'titulo', coalesce(o.title_pt, o.title_fr),
        'titulo_fr', o.title_fr, 'detalhe', coalesce(o.detail_pt, o.detail_fr), 'frequencia', o.freq, 'dia', o.day, 'regime', o.regime,
        'feitas', (select coalesce(jsonb_agg(jsonb_build_object('vencimento', dn.due_on, 'feito_em', ct_day(dn.done_at), 'ref', dn.ref, 'nota', dn.note)
                    order by dn.due_on), '[]'::jsonb) from admin_obligation_done dn where dn.obligation_id = o.id and dn.due_on between d1 and d2))
        order by o.sort, o.code), '[]'::jsonb)
    into r from admin_obligations o where o.active;
  end if;
  return r;
end $$;
revoke execute on function public.contador_dados(text, date, date, boolean) from public, anon;
grant execute on function public.contador_dados(text, date, date, boolean) to authenticated;

-- Fichiers : DARF et preuve de paiement INSS, NF du guide (CNPJ), NFS-e de Kombrio. Rien d'autre.
create or replace function public.contador_arquivo(p_kind text, p_id uuid, p_partner uuid default null, p_month date default null) returns jsonb
language plpgsql security definer set search_path = public as $$
declare f jsonb;
begin
  if p_kind not in ('darf', 'proof', 'nf_guia', 'nfse') then raise exception 'tipo desconhecido'; end if;
  perform contador_guard('contador_file', jsonb_build_object('kind', p_kind, 'id', p_id, 'partner', p_partner, 'month', p_month));
  if p_kind in ('darf', 'proof') then
    select to_jsonb(case p_kind when 'darf' then d.darf_pdf else d.paid_proof end) into f from inss_declarations d where d.id = p_id;
  elsif p_kind = 'nf_guia' then
    select l.nf_file into f from payout_lines l join payouts po on po.id = l.payout_id
    where l.payout_id = p_id and l.partner_id = p_partner and l.tax_kind = 'cnpj' and po.status = 'paid';
  else
    select n.file into f from partner_nfse n where n.partner_id = p_partner and n.month = date_trunc('month', p_month)::date;
  end if;
  return f;
end $$;
revoke execute on function public.contador_arquivo(text, uuid, uuid, date) from public, anon;
grant execute on function public.contador_arquivo(text, uuid, uuid, date) to authenticated;

insert into ledger (actor_kind, event, data) values ('system', 'contador_ltda_installed', jsonb_build_object('version', 'v150'));
