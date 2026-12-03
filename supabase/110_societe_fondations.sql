-- 110 · v180 : fondations de « Société » — profil daté, coffre documentaire, registre des règles, communications (DTE-SN),
-- points ouverts, rappels J-15 / J-7 / J-3 / jour J, et verrou « fonds de tiers ». Relançable sans effet de bord.
-- VERROU : fermé à l'installation. Fermé = un établissement ou un guide qui n'est pas « test » ne peut ni envoyer un Pix,
-- ni être confirmé, ni recevoir un virement. Les visites et les commissions continuent d'être enregistrées.
-- Aucune donnée propre à la société dans ce fichier (dépôt) : elles sont saisies à part.

-- 1. Tables --------------------------------------------------------------------------------------------------------------
create table if not exists company_facts (
  id         bigint generated always as identity primary key,
  key        text not null check (key ~ '^[a-z0-9_]{2,40}$'),
  value      text not null check (length(trim(value)) between 1 and 400),
  valid_from date not null,
  valid_to   date,
  source     text,
  state      text not null default 'confirmed' check (state in ('confirmed', 'pending')),
  created_at timestamptz not null default now(),
  check (valid_to is null or valid_to >= valid_from)
);
create unique index if not exists company_facts_current on company_facts (key) where valid_to is null;

create table if not exists company_points (
  id         bigint generated always as identity primary key,
  code       text unique,
  title      text not null check (length(trim(title)) between 3 and 160),
  detail     text,
  level      text not null default 'attention' check (level in ('info', 'attention', 'grave')),
  opened_at  timestamptz not null default now(),
  closed_at  timestamptz,
  close_note text,
  check (closed_at is null or length(trim(coalesce(close_note, ''))) >= 3)
);

create table if not exists fiscal_rules (
  code       text primary key check (code ~ '^[a-z0-9_]{3,40}$'),
  title_fr   text not null, title_pt text not null,
  body_fr    text not null, body_pt text not null,
  source     text not null, url text,
  valid_from date, valid_to date,
  state      text not null default 'to_read' check (state in ('to_read', 'partial', 'read', 'validated')),
  checked_on date, note text
);

create table if not exists dte_messages (
  id          bigint generated always as identity primary key,
  subject     text not null check (length(trim(subject)) between 3 and 200),
  received_on date not null,
  read_on     date,
  due_on      date,
  done_on     date,
  note        text,
  created_at  timestamptz not null default now()
);

create table if not exists vault_documents (
  id         uuid primary key default gen_random_uuid(),
  series     uuid not null,
  version    int not null check (version > 0),
  category   text not null check (category in ('constituicao', 'receita', 'jucerja', 'cnpj', 'contrato', 'simples', 'alvara', 'municipal', 'banco', 'certificado',
                                               'nfse', 'esocial', 'dctfweb', 'pgdas', 'defis', 'prolabore', 'contabilidade', 'inpi', 'contratos', 'correspondencia')),
  title      text not null check (length(trim(title)) between 2 and 160),
  issuer     text, ref text, doc_date date, expires_on date,
  original   boolean not null default true,
  path       text not null unique,
  file_name  text not null, mime text, bytes bigint not null check (bytes > 0),
  sha256     text not null check (sha256 ~ '^[0-9a-f]{64}$'),
  archived_at timestamptz,
  created_at timestamptz not null default now(),
  unique (series, version)
);
-- Un document ne se modifie pas et ne s'efface pas (on peut seulement l'archiver) : une correction = une nouvelle version.
create or replace function public.vault_guard() returns trigger language plpgsql set search_path = public as $$
begin
  if tg_op = 'DELETE' then raise exception 'document du coffre non supprimable'; end if;
  if (to_jsonb(new) - 'archived_at') is distinct from (to_jsonb(old) - 'archived_at') then raise exception 'document du coffre non modifiable : ajouter une version'; end if;
  return new;
end $$;
drop trigger if exists vault_guard on vault_documents;
create trigger vault_guard before update or delete on vault_documents for each row execute function public.vault_guard();

do $$ declare x text; begin
  foreach x in array array['company_facts', 'company_points', 'fiscal_rules', 'dte_messages', 'vault_documents'] loop
    execute format('alter table %I enable row level security', x);
    execute format('drop policy if exists "admin lit" on %I', x);
    execute format('create policy "admin lit" on %I for select using (is_admin())', x);
    execute format('revoke insert, update, delete, truncate on %I from anon, authenticated', x);
  end loop;
end $$;

-- Stockage privé des fichiers (admin seulement ; aucun effacement ni remplacement possible).
do $$ begin
  if to_regclass('storage.buckets') is not null then
    insert into storage.buckets (id, name, public, file_size_limit) values ('cofre', 'cofre', false, 20971520) on conflict (id) do update set public = false;
    execute 'drop policy if exists "cofre : admin lit" on storage.objects';
    execute 'create policy "cofre : admin lit" on storage.objects for select to authenticated using (bucket_id = ''cofre'' and public.is_admin())';
    execute 'drop policy if exists "cofre : admin ajoute" on storage.objects';
    execute 'create policy "cofre : admin ajoute" on storage.objects for insert to authenticated with check (bucket_id = ''cofre'' and public.is_admin())';
  end if;
end $$;

-- 2. Verrou « fonds de tiers » ---------------------------------------------------------------------------------------------
alter table admin_settings add column if not exists funds_ok boolean not null default false;
alter table admin_settings add column if not exists funds_note text;
alter table admin_settings add column if not exists funds_at timestamptz;
alter table partners add column if not exists is_test boolean not null default false;

create or replace function public.funds_open() returns boolean
language sql stable security definer set search_path = public as $$ select coalesce((select funds_ok from admin_settings where id = 1), false) $$;
revoke execute on function public.funds_open() from public, anon, authenticated;

create or replace function public.funds_gate() returns trigger
language plpgsql security definer set search_path = public as $$
declare test boolean;
begin
  if funds_open() then return new; end if;
  if tg_table_name = 'payouts' then
    select is_test into test from guides where id = (to_jsonb(new)->>'guide_id')::uuid;
  else
    if tg_op = 'UPDATE' and not (to_jsonb(new)->>'status' = 'verified' and to_jsonb(old)->>'status' <> 'verified') then return new; end if;
    select is_test into test from partners where id = (to_jsonb(new)->>'partner_id')::uuid;
  end if;
  if not coalesce(test, false) then raise exception 'funds_locked'; end if;
  return new;
end $$;
revoke execute on function public.funds_gate() from public, anon, authenticated;
drop trigger if exists payments_funds_gate on payments;
create trigger payments_funds_gate before insert or update on payments for each row execute function public.funds_gate();
drop trigger if exists payouts_funds_gate on payouts;
create trigger payouts_funds_gate before insert on payouts for each row execute function public.funds_gate();

-- L'établissement (par son lien) sait si le paiement est ouvert pour lui.
create or replace function public.partner_funds_open(p_token text) returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce((select funds_open() or p.is_test from partners p where p_token is not null and p.manager_token = p_token), true)
$$;
grant execute on function public.partner_funds_open(text) to anon, authenticated;

create or replace function public.admin_set_funds(p_open boolean, p_note text) returns jsonb
language plpgsql security definer set search_path = public as $$
begin
  if not is_admin() then raise exception 'réservé à l''administrateur'; end if;
  if length(trim(coalesce(p_note, ''))) < 5 then return jsonb_build_object('ok', false, 'reason', 'note'); end if;
  update admin_settings set funds_ok = p_open, funds_note = left(trim(p_note), 300), funds_at = now() where id = 1;
  perform log_event('admin', 'funds_gate_set', null, null, null, jsonb_build_object('open', p_open, 'note', left(trim(p_note), 300)));
  return jsonb_build_object('ok', true);
end $$;
create or replace function public.admin_set_test(p_kind text, p_id uuid, p_on boolean) returns jsonb
language plpgsql security definer set search_path = public as $$
begin
  if not is_admin() then raise exception 'réservé à l''administrateur'; end if;
  if p_kind = 'partner' then update partners set is_test = p_on where id = p_id;
  elsif p_kind = 'guide' then update guides set is_test = p_on where id = p_id;
  else return jsonb_build_object('ok', false); end if;
  if not found then return jsonb_build_object('ok', false); end if;
  perform log_event('admin', 'test_flag_set', null, null, null, jsonb_build_object('kind', p_kind, 'id', p_id, 'on', p_on));
  return jsonb_build_object('ok', true);
end $$;

-- 3. Admin : lire et écrire ---------------------------------------------------------------------------------------------------
create or replace function public.admin_company() returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare s admin_settings;
begin
  if not is_admin() then raise exception 'réservé à l''administrateur'; end if;
  select * into s from admin_settings where id = 1;
  return jsonb_build_object(
    'settings', jsonb_build_object('name', s.company_name, 'cnpj', s.cnpj, 'opened', s.cnpj_opened_on, 'regime', s.tax_regime),
    'funds', jsonb_build_object('open', s.funds_ok, 'note', s.funds_note, 'at', s.funds_at,
                                'tests', (select count(*) from partners where is_test) + (select count(*) from guides where is_test)),
    'facts', (select coalesce(jsonb_agg(to_jsonb(f) order by f.id), '[]'::jsonb) from company_facts f),
    'points', (select coalesce(jsonb_agg(to_jsonb(p) order by p.closed_at is not null, p.id), '[]'::jsonb) from company_points p),
    'rules', (select coalesce(jsonb_agg(to_jsonb(r) order by r.state, r.code), '[]'::jsonb) from fiscal_rules r),
    'dte', (select coalesce(jsonb_agg(to_jsonb(d) order by d.received_on desc, d.id desc), '[]'::jsonb) from dte_messages d),
    'dte_last', (select max(x.done_at) from admin_obligation_done x join admin_obligations o on o.id = x.obligation_id where o.code = 'dte_sn'),
    'docs', (select coalesce(jsonb_agg(to_jsonb(v) order by v.category, v.title, v.version desc), '[]'::jsonb) from vault_documents v));
end $$;

create or replace function public.admin_fact_save(p_key text, p_value text, p_from date, p_source text, p_state text default 'confirmed') returns jsonb
language plpgsql security definer set search_path = public as $$
declare o company_facts;
begin
  if not is_admin() then raise exception 'réservé à l''administrateur'; end if;
  if p_from is null or coalesce(trim(p_value), '') = '' or p_key !~ '^[a-z0-9_]{2,40}$' or p_state not in ('confirmed', 'pending') then return jsonb_build_object('ok', false, 'reason', 'values'); end if;
  select * into o from company_facts where key = p_key and valid_to is null for update;
  if found then
    if p_from < o.valid_from then return jsonb_build_object('ok', false, 'reason', 'date'); end if;
    -- Même date = correction de saisie (l'ancienne valeur reste au journal) ; date suivante = nouvelle période.
    if p_from = o.valid_from then
      update company_facts set value = trim(p_value), source = nullif(trim(coalesce(p_source, '')), ''), state = p_state where id = o.id;
    else
      update company_facts set valid_to = p_from - 1 where id = o.id;
      insert into company_facts (key, value, valid_from, source, state) values (p_key, trim(p_value), p_from, nullif(trim(coalesce(p_source, '')), ''), p_state);
    end if;
  else
    insert into company_facts (key, value, valid_from, source, state) values (p_key, trim(p_value), p_from, nullif(trim(coalesce(p_source, '')), ''), p_state);
  end if;
  perform log_event('admin', 'company_fact_saved', null, null, null, jsonb_build_object('key', p_key, 'value', p_value, 'from', p_from, 'before', to_jsonb(o)));
  return jsonb_build_object('ok', true);
end $$;

create or replace function public.admin_point_save(p_id bigint, p_title text, p_detail text, p_level text, p_close_note text) returns jsonb
language plpgsql security definer set search_path = public as $$
begin
  if not is_admin() then raise exception 'réservé à l''administrateur'; end if;
  if p_id is null then
    if length(trim(coalesce(p_title, ''))) < 3 or coalesce(p_level, '') not in ('info', 'attention', 'grave') then return jsonb_build_object('ok', false, 'reason', 'values'); end if;
    insert into company_points (title, detail, level) values (trim(p_title), nullif(trim(coalesce(p_detail, '')), ''), p_level);
  else
    if length(trim(coalesce(p_close_note, ''))) < 3 then return jsonb_build_object('ok', false, 'reason', 'note'); end if;
    update company_points set closed_at = now(), close_note = trim(p_close_note) where id = p_id and closed_at is null;
    if not found then return jsonb_build_object('ok', false, 'reason', 'point'); end if;
  end if;
  perform log_event('admin', 'company_point_saved', null, null, null, jsonb_build_object('id', p_id, 'title', p_title, 'close', p_close_note));
  return jsonb_build_object('ok', true);
end $$;

create or replace function public.admin_rule_state(p_code text, p_state text, p_note text) returns jsonb
language plpgsql security definer set search_path = public as $$
begin
  if not is_admin() then raise exception 'réservé à l''administrateur'; end if;
  if p_state not in ('to_read', 'partial', 'read', 'validated') then return jsonb_build_object('ok', false, 'reason', 'values'); end if;
  update fiscal_rules set state = p_state, note = nullif(trim(coalesce(p_note, '')), ''), checked_on = (now() at time zone 'America/Sao_Paulo')::date where code = p_code;
  if not found then return jsonb_build_object('ok', false, 'reason', 'rule'); end if;
  perform log_event('admin', 'fiscal_rule_state', null, null, null, jsonb_build_object('code', p_code, 'state', p_state, 'note', p_note));
  return jsonb_build_object('ok', true);
end $$;

create or replace function public.admin_dte_save(p_id bigint, p_subject text, p_received date, p_due date, p_done boolean, p_note text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare td date := (now() at time zone 'America/Sao_Paulo')::date;
begin
  if not is_admin() then raise exception 'réservé à l''administrateur'; end if;
  if p_id is null then
    if length(trim(coalesce(p_subject, ''))) < 3 or p_received is null or p_received > td then return jsonb_build_object('ok', false, 'reason', 'values'); end if;
    insert into dte_messages (subject, received_on, read_on, due_on, note) values (trim(p_subject), p_received, td, p_due, nullif(trim(coalesce(p_note, '')), ''));
  else
    update dte_messages set done_on = case when p_done then td end, note = coalesce(nullif(trim(coalesce(p_note, '')), ''), note) where id = p_id;
    if not found then return jsonb_build_object('ok', false, 'reason', 'message'); end if;
  end if;
  perform log_event('admin', 'dte_saved', null, null, null, jsonb_build_object('id', p_id, 'subject', p_subject, 'done', p_done));
  return jsonb_build_object('ok', true);
end $$;

create or replace function public.admin_vault_add(p jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare s uuid; v int; d vault_documents;
begin
  if not is_admin() then raise exception 'réservé à l''administrateur'; end if;
  if exists (select 1 from vault_documents where sha256 = p->>'sha256' and archived_at is null) then return jsonb_build_object('ok', false, 'reason', 'duplicate'); end if;
  if nullif(p->>'series', '') is not null then
    select series, max(version) + 1 into s, v from vault_documents where series = (p->>'series')::uuid group by series;
    if s is null then return jsonb_build_object('ok', false, 'reason', 'series'); end if;
  else s := gen_random_uuid(); v := 1; end if;
  insert into vault_documents (series, version, category, title, issuer, ref, doc_date, expires_on, original, path, file_name, mime, bytes, sha256)
  values (s, v, p->>'category', trim(p->>'title'), nullif(trim(coalesce(p->>'issuer', '')), ''), nullif(trim(coalesce(p->>'ref', '')), ''),
          nullif(p->>'doc_date', '')::date, nullif(p->>'expires_on', '')::date, coalesce((p->>'original')::boolean, true),
          p->>'path', left(p->>'file_name', 200), left(p->>'mime', 100), (p->>'bytes')::bigint, p->>'sha256') returning * into d;
  perform log_event('admin', 'vault_added', null, null, null, jsonb_build_object('id', d.id, 'title', d.title, 'version', v, 'sha256', d.sha256));
  return jsonb_build_object('ok', true, 'id', d.id, 'version', v);
end $$;
create or replace function public.admin_vault_archive(p_id uuid, p_on boolean) returns jsonb
language plpgsql security definer set search_path = public as $$
begin
  if not is_admin() then raise exception 'réservé à l''administrateur'; end if;
  update vault_documents set archived_at = case when p_on then now() end where id = p_id;
  if not found then return jsonb_build_object('ok', false); end if;
  perform log_event('admin', 'vault_archived', null, null, null, jsonb_build_object('id', p_id, 'on', p_on));
  return jsonb_build_object('ok', true);
end $$;

do $$ declare f text; begin
  foreach f in array array['admin_set_funds(boolean, text)', 'admin_set_test(text, uuid, boolean)', 'admin_company()', 'admin_fact_save(text, text, date, text, text)',
    'admin_point_save(bigint, text, text, text, text)', 'admin_rule_state(text, text, text)', 'admin_dte_save(bigint, text, date, date, boolean, text)',
    'admin_vault_add(jsonb)', 'admin_vault_archive(uuid, boolean)'] loop
    execute 'revoke execute on function public.' || f || ' from public, anon';
    execute 'grant execute on function public.' || f || ' to authenticated';
  end loop;
end $$;

-- 4. Calendrier -----------------------------------------------------------------------------------------------------------------
insert into admin_obligations (code, category, title_fr, title_pt, detail_fr, detail_pt, freq, months, day, weekday, business, once_on, regime, needs_cnpj, active, link, sort) values
  ('dte_sn', 'societe', 'Consulter le DTE-SN (messages de la Receita Federal)', 'Consultar o DTE-SN (mensagens da Receita Federal)',
   'Ouvrir le portail, noter chaque message dans Société › Communications, puis cocher.', 'Abrir o portal, anotar cada mensagem em Empresa › Comunicações e marcar.',
   'weekly', null, null, 1, null, null, 'simples', true, true, 'comunicacoes', 64),
  ('fator_r', 'impots', 'Contrôle du Fator R', 'Controle do Fator R', 'Seuil 28 %, objectif interne 30 %.', 'Limite 28 %, meta interna 30 %.',
   'monthly', null, 5, null, 'next', null, 'simples', true, true, 'compta', 55),
  ('params_fiscais', 'impots', 'Contrôle annuel des paramètres fiscaux', 'Controle anual dos parâmetros fiscais',
   'Salaire minimum, INSS, IRRF, tables du Simples, règles du registre.', 'Salário mínimo, INSS, IRRF, tabelas do Simples, regras do registro.',
   'yearly', '{1}', 10, null, 'next', null, 'all', true, true, 'regles', 56),
  ('prolabore_estudo', 'societe', 'Étudier le pró-labore (date de début)', 'Estudar o pró-labore (data de início)', null, null,
   'once', null, null, null, null, '2026-12-21', 'all', true, true, 'compta', 57)
on conflict (code) do nothing;

-- Une obligation mensuelle qui porte sur le mois précédent ne commence qu'un mois après l'ouverture du CNPJ.
do $$ declare src text := pg_get_functiondef('public.agenda_items(date,date)'::regprocedure); begin
  if src not like '%v180%' then
    if position('d < s.cnpj_opened_on) then ''planned''' in src) = 0 then raise exception 'agenda_items : repère introuvable'; end if;
    execute replace(src, 'd < s.cnpj_opened_on) then ''planned''',
      'd < s.cnpj_opened_on or (o.freq = ''monthly'' and d < date_trunc(''month'', s.cnpj_opened_on) + interval ''1 month'')) then ''planned''   /* v180 */');
  end if;
end $$;

-- Rappels J-15, J-7, J-3 et jour J (une fois par échéance et par palier ; informatif, rien n'est déclaré ni payé).
create or replace function public.fiscal_reminder(p_today date default null) returns int
language plpgsql security definer set search_path = public as $$
declare td date := coalesce(p_today, (now() at time zone 'America/Sao_Paulo')::date); x jsonb; items jsonb := '[]'::jsonb; left_ int; n int := 0; dest text; k text := 'fiscal|' || td; d vault_documents;
begin
  if exists (select 1 from mail_outbox where payload->>'fiscal_key' = k) then return 0; end if;
  for x in select e from (select jsonb_array_elements(agenda_items(td, td) || agenda_items((date_trunc('month', td) + interval '1 month')::date, td)) e) q
           where e->>'kind' = 'obligation' and e->>'category' in ('impots', 'societe') and e->>'status' in ('todo', 'soon')
           order by e->>'due' loop
    left_ := (x->>'due')::date - td;
    continue when left_ not in (15, 7, 3, 0);
    continue when left_ > 0 and exists (select 1 from admin_obligations o where o.code = x->>'code' and o.freq = 'weekly');
    items := items || jsonb_build_object('level', case when left_ <= 3 then 'grave' else 'attention' end,
      'text', case when left_ = 0 then 'Aujourd''hui' else 'J-' || left_ end || ' · ' || to_char((x->>'due')::date, 'DD/MM') || ' · ' || (x->>'title_fr'));
    n := n + 1;
  end loop;
  for d in select * from vault_documents v where v.archived_at is null and v.expires_on - td in (30, 15, 7, 0)
           and not exists (select 1 from vault_documents w where w.series = v.series and w.version > v.version) loop
    items := items || jsonb_build_object('level', 'grave', 'text', 'Document qui expire le ' || to_char(d.expires_on, 'DD/MM/YYYY') || ' · ' || d.title); n := n + 1;
  end loop;
  if n = 0 then return 0; end if;
  foreach dest in array array['jean.c@kombrio.com.br', 'kombrio.admin@gmail.com'] loop
    perform queue_mail('admin_report', dest, jsonb_build_object('fiscal_key', k, 'date', to_char(td, 'DD/MM/YYYY'), 'subject', 'Kombrio · calendrier : ' || n || ' rappel(s)',
      'title', 'Calendrier fiscal : ' || n || ' rappel(s)', 'footer', 'Admin › Société › Calendrier. Rappel seulement : rien n''est déclaré ni payé.',
      'grave', 0, 'attention', n, 'items', items));
  end loop;
  return n;
end $$;
revoke execute on function public.fiscal_reminder(date) from public, anon, authenticated;
do $$ begin
  perform cron.unschedule(jobid) from cron.job where jobname = 'kombrio_rappels_fiscaux';
  perform cron.schedule('kombrio_rappels_fiscaux', '40 10 * * *', 'select public.fiscal_reminder()');   -- 7 h 40 à Rio
exception when others then raise notice 'pg_cron indisponible : rappels non programmés';
end $$;

-- 5. Registre des règles (textes lus le 03/12/2026 ; les résolutions au Diário Oficial font foi) ------------------------------------
insert into fiscal_rules (code, title_fr, title_pt, body_fr, body_pt, source, url, valid_from, state, checked_on) values
 ('sn_janela_2027', 'Période de référence 2027', 'Período de referência 2027', 'RBT12 et masse salariale : les 12 mois qui précèdent le mois antérieur à la période.', 'RBT12 e folha: os 12 meses anteriores ao mês antecedente ao período.', 'Res. CGSN 190/2026, art. 21 II a, art. 26', 'https://www.normaslegais.com.br/legislacao/Resolucao-cgsn-190-2026.htm', '2027-01-01', 'read', '2026-12-03'),
 ('sn_mes_1_2', 'Mois 1 et 2 d''activité', 'Meses 1 e 2 de atividade', 'Première tranche de l''annexe ; Fator R considéré comme 0,28.', 'Primeira faixa do anexo; fator r considerado 0,28.', 'Res. CGSN 190/2026, art. 22 §2º I, art. 26 §6º', 'https://www.normaslegais.com.br/legislacao/Resolucao-cgsn-190-2026.htm', '2027-01-01', 'read', '2026-12-03'),
 ('sn_mes_3_13', 'Mois 3 à 13', 'Meses 3 a 13', 'RBT12 = moyenne des mois antérieurs au mois précédent × 12.', 'RBT12 = média dos meses anteriores ao mês antecedente × 12.', 'Res. CGSN 190/2026, art. 22 §2º II', 'https://www.normaslegais.com.br/legislacao/Resolucao-cgsn-190-2026.htm', '2027-01-01', 'read', '2026-12-03'),
 ('sn_fator_zero', 'Fator R sans recette ou sans salaire', 'Fator r sem receita ou sem folha', 'Après le mois 2 : contenu de l''art. 26 §7º pas encore lu. Décisif pour la date du pró-labore.', 'Depois do mês 2: conteúdo do art. 26 §7º ainda não lido. Decisivo para a data do pró-labore.', 'Res. CGSN 140/2018, art. 26 §7º', null, null, 'to_read', null),
 ('sn_2026', 'Règles de décembre 2026', 'Regras de dezembro de 2026', 'Période 2026 : texte en vigueur avant le 01/01/2027, à lire en entier.', 'Período 2026: texto vigente antes de 01/01/2027, a ler por inteiro.', 'Res. CGSN 140/2018', null, '2026-12-03', 'to_read', null),
 ('sn_receita', 'Moment de la recette', 'Momento da receita', 'À la facturation ; à l''exécution si le document manque ou est en retard. Rédaction des deux résolutions à recouper.', 'No faturamento; na execução se o documento faltar ou atrasar. Redação das duas resoluções a conferir.', 'Res. CGSN 196/2026, art. 2º §8º', 'https://www.contadores.cnt.br/legislacoes/resolucao-cgsn-no-196-de-16-11-2026.html', '2027-01-01', 'partial', '2026-12-03'),
 ('defis_2026', 'DEFIS 2026', 'DEFIS 2026', 'À transmettre jusqu''au 31/03/2027.', 'Transmitir até 31/03/2027.', 'Res. CGSN 196/2026, art. 144-F', 'https://www.contadores.cnt.br/legislacoes/resolucao-cgsn-no-196-de-16-11-2026.html', '2027-01-01', 'read', '2026-12-03'),
 ('folha_prolabore', 'Masse salariale', 'Folha de salários', 'Le pró-labore compte dans la masse salariale du Fator R.', 'O pró-labore entra na folha do fator r.', 'Res. CGSN 190/2026, art. 26 §1º', 'https://www.normaslegais.com.br/legislacao/Resolucao-cgsn-190-2026.htm', '2027-01-01', 'read', '2026-12-03'),
 ('nfse_emissor', 'NFS-e : Emissor Nacional', 'NFS-e: Emissor Nacional', 'Obligatoire pour le Simples depuis le 01/11/2026 ; la Nota Carioca est remplacée à Rio depuis janvier 2026.', 'Obrigatório para o Simples desde 01/11/2026; a Nota Carioca foi substituída no Rio desde janeiro de 2026.', 'Res. CGSN 191/2026 ; Prefeitura do Rio', 'https://carioca.rio/servicos/iss-emissao-de-nota-fiscal-eletronica-nota-carioca/', '2026-11-01', 'read', '2026-12-03'),
 ('nfse_api', 'NFS-e : API', 'NFS-e: API', 'POST /nfse, GET /nfse, GET et HEAD /dps, événements ; certificat ICP-Brasil. Schémas à jour à lire avant le code.', 'POST /nfse, GET /nfse, GET e HEAD /dps, eventos; certificado ICP-Brasil. Esquemas atuais a ler antes do código.', 'Manual dos Contribuintes, Emissor Público API', 'https://www.gov.br/nfse/pt-br/biblioteca/documentacao-tecnica/documentacao-atual', null, 'partial', '2026-12-03'),
 ('cod_servico', 'Codes de service', 'Códigos de serviço', 'Candidats : 10.02.02, 17.12.01, 17.02.02 (frais) ; 1.05.01, 1.03.01 (abonnement). Aucun choisi.', 'Candidatos: 10.02.02, 17.12.01, 17.02.02 (taxas); 1.05.01, 1.03.01 (assinatura). Nenhum escolhido.', 'Lista nacional NFS-e, LC 116/2003', 'https://www.gov.br/nfse/pt-br/mei-e-demais-empresas/codigos-de-tributacao-nacional-nbs', null, 'partial', '2026-12-03'),
 ('iss_local', 'ISS : lieu', 'ISS: local', 'Pour ces codes : municipalité du prestataire.', 'Para esses códigos: município do prestador.', 'LC 116/2003, art. 3º', 'https://www.planalto.gov.br/ccivil_03/leis/lcp/lcp116.htm', null, 'read', '2026-12-03'),
 ('valor_tributos', 'Valor aproximado dos tributos', 'Valor aproximado dos tributos', 'Option et taux pas encore validés : ne rien enregistrer.', 'Opção e alíquota ainda não validadas: não registrar nada.', 'Emissor Nacional', null, null, 'to_read', null),
 ('fundos_terceiros', 'Fonds des guides hors recette', 'Fundos dos guias fora da receita', 'Exclusion soumise à validation ; verrou fermé jusque-là.', 'Exclusão sujeita a validação; trava fechada até lá.', 'COSIT 76/2026 (orientation)', null, null, 'partial', '2026-11-29')
on conflict (code) do nothing;

insert into ledger (actor_kind, event, data) select 'system', 'v180_installed', jsonb_build_object('script', '110')
where not exists (select 1 from ledger where event = 'v180_installed');

-- Résultat : cinq « oui » ; le verrou doit être « fermé » au premier lancement.
select 'Tables de la société' as controle, case when (select count(*) from fiscal_rules) >= 14 and to_regclass('public.vault_documents') is not null then 'oui' else 'NON' end as resultat
union all select 'Verrou sur les Pix et les virements', case when (select count(*) from pg_trigger where tgname in ('payments_funds_gate', 'payouts_funds_gate')) = 2 then 'oui' else 'NON' end
union all select 'Coffre privé', case when to_regclass('storage.buckets') is not null and query_to_xml('select id from storage.buckets where id = ''cofre'' and not public', false, true, '')::text like '%cofre%' then 'oui' else 'NON' end
union all select 'Calendrier', case when (select count(*) from admin_obligations where code in ('dte_sn', 'fator_r', 'params_fiscais', 'prolabore_estudo')) = 4 and pg_get_functiondef('public.agenda_items(date,date)'::regprocedure) like '%v180%' then 'oui' else 'NON' end
union all select 'Rappels de 7 h 40', case when to_regclass('cron.job') is not null and query_to_xml('select jobname from cron.job where jobname = ''kombrio_rappels_fiscaux''', false, true, '')::text like '%kombrio_rappels_fiscaux%' then 'oui' else 'NON' end
union all select 'Verrou', case when funds_open() then 'ouvert' else 'fermé' end;
