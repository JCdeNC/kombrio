-- 116 · v187 : veille administrative. Chaque jour ouvré la base lit des pages publiques officielles (pg_net), garde ce qui est nouveau, trie et prévient.
-- Aucune donnée de Kombrio n'est envoyée. Aucune règle ne change sans la décision de l'admin. Relançable sans effet de bord.
do $$ begin create extension if not exists pg_net; exception when others then raise notice 'pg_net : %', sqlerrm; end $$;
alter table local_holidays add column if not exists national boolean not null default false;
update local_holidays set national = true where md = '12-31';

create table if not exists watch_sources (
  code text primary key check (code ~ '^[a-z0-9_]{2,30}$'), name text not null, url text not null check (url ~ '^https?://'), mode text not null check (mode in ('links', 'rss', 'page')),
  link_like text, kinds text[] not null default '{}', active boolean not null default true, sort int not null default 100,
  last_try timestamptz, last_ok timestamptz, last_status text, last_count int, page_hash text, base_done boolean not null default false);
alter table watch_sources add column if not exists plain boolean not null default false;   -- sites qui refusent un en-tête ajouté
create table if not exists watch_requests (id bigint primary key, source text references watch_sources, agenda_kind text, agenda_month date, url text not null, at timestamptz not null default now(), done_at timestamptz, result text);
create table if not exists watch_items (
  id bigint generated always as identity primary key, source text not null references watch_sources, hash text not null, url text not null, title text not null, kinds text[] not null default '{}',
  status text not null default 'new' check (status in ('base', 'auto', 'new', 'reading', 'hold', 'done', 'ignored')), note text, rule_code text, seen_at timestamptz not null default now(), mailed_at timestamptz, decided_at timestamptz,
  unique (source, hash));
create table if not exists watch_events (id bigint generated always as identity primary key, item_id bigint references watch_items, at timestamptz not null default now(), event text not null, data jsonb not null default '{}'::jsonb);
create table if not exists watch_agenda (kind text not null, month date not null, expected date not null, url text not null, status text not null default 'pending' check (status in ('pending', 'ok', 'diff')), checked_at timestamptz, mailed boolean not null default false, primary key (kind, month));
create table if not exists due_rule_drafts (
  id bigint generated always as identity primary key, kind text not null, valid_from date not null check (extract(day from valid_from) = 1), offset_months int not null check (offset_months between 0 and 24), day int check (day between 1 and 31),
  business text not null check (business in ('prev', 'next', 'last')), source text not null check (length(trim(source)) >= 5), url text, item_id bigint references watch_items,
  status text not null default 'draft' check (status in ('draft', 'approved', 'refused')), note text, created_at timestamptz not null default now(), decided_at timestamptz);
do $$ declare x text; begin
  foreach x in array array['watch_sources', 'watch_requests', 'watch_items', 'watch_events', 'watch_agenda', 'due_rule_drafts'] loop
    execute format('alter table %I enable row level security', x); execute format('drop policy if exists "admin lit" on %I', x);
    execute format('create policy "admin lit" on %I for select using (is_admin())', x); execute format('revoke insert, update, delete, truncate on %I from anon, authenticated', x);
  end loop;
end $$;
insert into watch_sources (code, name, url, mode, link_like, kinds, sort) values
  ('rfb_noticias', 'Receita Federal · notícias', 'https://www.gov.br/receitafederal/pt-br/assuntos/noticias', 'links', '%/receitafederal/pt-br/assuntos/noticias/20__/%', '{}', 10),
  ('simples', 'Portal do Simples Nacional', 'https://www8.receita.fazenda.gov.br/simplesnacional/', 'links', '%NoticiaCompleta.aspx%', '{pgdas}', 20),
  ('dctfweb_prazo', 'DCTFWeb · serviço e prazo', 'https://www.gov.br/pt-br/servicos/declarar-debitos-e-creditos-tributarios-federais', 'page', null, '{dctfweb}', 30),
  ('dctfweb_doc', 'DCTFWeb e MIT · documentação', 'https://www.gov.br/receitafederal/pt-br/assuntos/orientacao-tributaria/declaracoes-e-demonstrativos/DCTFWeb', 'page', null, '{dctfweb}', 31),
  ('esocial_noticias', 'eSocial · notícias', 'https://www.gov.br/esocial/pt-br/noticias', 'links', '%/esocial/pt-br/noticias/%', '{}', 40),
  ('esocial_doc', 'eSocial · documentação técnica', 'https://www.gov.br/esocial/pt-br/documentacao-tecnica', 'links', '%/esocial/pt-br/documentacao-tecnica/%', '{esocial}', 41),
  ('sped', 'SPED · EFD-Reinf', 'http://sped.rfb.gov.br/', 'links', '%/item/show/%', '{}', 50),
  ('nfse_noticias', 'NFS-e Nacional · notícias', 'https://www.gov.br/nfse/pt-br/noticias', 'links', '%/nfse/pt-br/noticias/%', '{nfse}', 60),
  ('nfse_doc', 'NFS-e Nacional · documentação', 'https://www.gov.br/nfse/pt-br/biblioteca/documentacao-tecnica/documentacao-atual', 'links', '%/documentacao-tecnica/%', '{nfse}', 61),
  ('rio_fazenda', 'Rio · Secretaria de Fazenda', 'https://fazenda.prefeitura.rio/feed/', 'rss', null, '{}', 70),
  ('rio_nfse', 'Rio · Nota Carioca, avisos', 'https://notacarioca.rio.gov.br/capa.aspx', 'links', '%lermensagem%', '{nfse}', 71)
on conflict (code) do nothing;

update watch_sources set plain = true where code in ('simples', 'sped', 'rio_nfse');

-- 1. Dates : la date nationale (celle de l'agenda officielle) et la date Kombrio (avancée par un férié local) ----------------------------
create or replace function public.tax_due_rule(r due_rules, p_period date, p_local boolean) returns date
language plpgsql stable security definer set search_path = public as $$
declare mm date; d date;
begin
  if r.kind is null then return null; end if;
  mm := (date_trunc('month', p_period) + make_interval(months => r.offset_months))::date;
  d := agenda_due(extract(year from mm)::int, extract(month from mm)::int, r.day, r.business);
  while not br_business_day(d) or exists (select 1 from local_holidays h where h.md = to_char(d, 'MM-DD') and (p_local or h.national)) loop d := d - 1; end loop;
  return d;
end $$;
create or replace function public.tax_due(p_kind text, p_period date) returns date
language sql stable security definer set search_path = public as $$
  select tax_due_rule(r, p_period, true) from due_rules r where r.kind = p_kind and r.valid_from <= date_trunc('month', p_period) order by r.valid_from desc limit 1 $$;
revoke execute on function public.tax_due_rule(due_rules, date, boolean), public.tax_due(text, date) from public, anon, authenticated;

-- 2. Tri -----------------------------------------------------------------------------------------------------------------------------------
create or replace function public.watch_text(h text) returns text language plpgsql immutable as $$
declare s text := coalesce(h, ''); m text;
begin
  foreach m in array array['script', 'style'] loop   -- sans expression régulière : elle avalait toute la page
    select string_agg(case when n = 1 then x else substr(x, case when position('</' || m in x) > 0 then position('</' || m in x) else length(x) + 1 end) end, ' ' order by n) into s from unnest(string_to_array(s, '<' || m)) with ordinality u(x, n);
  end loop;
  s := coalesce(s, '');
  s := regexp_replace(replace(replace(s, '<![CDATA[', ''), ']]>', ''), '<[^>]*>', ' ', 'g');
  for m in select distinct x[1] from regexp_matches(s, '&#(\d{2,5});', 'g') x loop s := replace(s, '&#' || m || ';', chr(m::int)); end loop;
  s := replace(replace(replace(replace(s, '&nbsp;', ' '), '&quot;', '"'), '&lt;', '<'), '&gt;', '>');
  return trim(regexp_replace(replace(s, '&amp;', '&'), '[\s ]+', ' ', 'g'));
end $$;
-- Déclarations touchées d'après le titre ; null = hors sujet pour Kombrio (archivé, pas d'alerte).
create or replace function public.watch_kinds(p_title text, p_default text[]) returns text[]
language plpgsql immutable as $$
declare s text := lower(p_title); k text[] := '{}';
begin
  -- Report local dans une autre ville ou un autre État, MEI seul, domestique, sécurité du travail, douane, concours.
  if s ~ '\mmei\M|\mitr\M|\m(simei|dom[eé]stic[oa]|consignad|fgts|sst|insalubr|aduan|apreen|opera[cç][aã]o|leil[aã]o|concurso|ditr|dirpf|irpf|restitui|iptu|itbi|funer[aá]ri)' and s !~ '(simples nacional|\mme\M|\mepp\M|pgdas|dctfweb|reinf|pr[oó]-labore|nfs-e|ibs|cbs|sal[aá]rio m[ií]nimo)' then return null; end if;
  if s ~ 'prorroga' and s ~ '/(ac|al|am|ap|ba|ce|df|es|go|ma|mg|ms|mt|pa|pb|pe|pi|pr|rn|ro|rr|rs|sc|se|sp|to)\M' then return null; end if;
  if s ~ 'simples nacional|pgdas|cgsn|fator r|microempresa|\mepp\M' or p_title ~ '\mDAS\M' then k := k || 'pgdas'::text; end if;
  if s ~ 'defis' then k := k || 'defis'::text; end if;
  if s ~ 'esocial|s-1299|s-1200|pr[oó]-labore|folha de pagamento' then k := k || 'esocial'::text; end if;
  if s ~ 'dctfweb|\mmit\M|m[oó]dulo de inclus' then k := k || 'dctfweb'::text; end if;
  if s ~ '\mdarf\M|contribui[cç][aã]o previd|contribui[cç][oõ]es previd|irrf|sicalc|retido na fonte|renda na fonte|sal[aá]rio m[ií]nimo|teto do inss' then k := k || 'darf'::text; end if;
  if s ~ 'reinf' then k := k || 'reinf'::text; end if;
  if s ~ 'nfs-?e|nota fiscal de servi|nota carioca|\mibs\M|\mcbs\M|reforma tribut|\miss\M|issqn|c[oó]digos? de tributa' then k := k || 'nfse'::text; end if;
  if s ~ 'dividend|lucros|altas? rendas?|tributa[cç][aã]o m[ií]nima|\mecd\M|\mecf\M|certid|cnpj|agenda tribut|alvar[aá]|prorroga|obriga[cç][aã]o acess|obriga[cç][oõ]es acess' then k := k || 'outros'::text; end if;
  k := k || coalesce(p_default, '{}');
  if array_length(k, 1) is null then return null; end if;
  return (select array_agg(distinct x order by x) from unnest(k) x);
end $$;

-- 3. Collecte -----------------------------------------------------------------------------------------------------------------------------
create or replace function public.watch_fetch(p_only_failed boolean default false) returns int
language plpgsql security definer set search_path = public as $$
declare s watch_sources; n int := 0; td date := ct_day(now()); m date := date_trunc('month', ct_day(now()))::date; k text; d date; u text; a watch_agenda;
  mes text := (array['Janeiro', 'Fevereiro', 'Marco', 'Abril', 'Maio', 'Junho', 'Julho', 'Agosto', 'Setembro', 'Outubro', 'Novembro', 'Dezembro'])[extract(month from ct_day(now()))::int];
begin
  for s in select * from watch_sources where active and (not p_only_failed or last_ok is null or ct_day(last_ok) < td) order by sort loop
    insert into watch_requests (id, source, url) values (net.http_get(url := s.url, headers := case when s.plain then '{}'::jsonb else '{"User-Agent":"Mozilla/5.0 (compatible; veille-publica/1.0)"}'::jsonb end, timeout_milliseconds := 40000), s.code, s.url);
    update watch_sources set last_try = now() where code = s.code; n := n + 1;
  end loop;
  -- Agenda officielle du mois : la page du jour attendu doit citer la déclaration (période = mois précédent).
  foreach k in array array['pgdas', 'dctfweb', 'darf', 'reinf'] loop
    select tax_due_rule(r, (m - interval '1 month')::date, false) into d from due_rules r where r.kind = k and r.valid_from <= m - interval '1 month' order by r.valid_from desc limit 1;
    continue when d is null;
    u := 'https://www.gov.br/receitafederal/pt-br/assuntos/agenda-tributaria/' || extract(year from d) || '/' || mes || '/dia-' || to_char(d, 'DD-MM-YYYY');
    insert into watch_agenda (kind, month, expected, url) values (k, m, d, u) on conflict (kind, month) do update set expected = excluded.expected, url = excluded.url, status = case when watch_agenda.expected = excluded.expected then watch_agenda.status else 'pending' end;
    select * into a from watch_agenda where kind = k and month = m;
    if a.status <> 'ok' then
      insert into watch_requests (id, agenda_kind, agenda_month, url) values (net.http_get(url := u, headers := '{"User-Agent":"Mozilla/5.0 (compatible; veille-publica/1.0)"}'::jsonb, timeout_milliseconds := 40000), k, m, u); n := n + 1;
    end if;
  end loop;
  delete from watch_requests where at < now() - interval '60 days';
  return n;
end $$;

create or replace function public.watch_add(p_source text, p_url text, p_title text, p_hash text, p_kinds text[], p_base boolean) returns int
language plpgsql security definer set search_path = public as $$
declare i bigint;
begin
  insert into watch_items (source, hash, url, title, kinds, status) values (p_source, p_hash, left(p_url, 600), left(p_title, 300), coalesce(p_kinds, '{}'), case when p_base then 'base' when p_kinds is null then 'auto' else 'new' end)
    on conflict (source, hash) do nothing returning id into i;
  if i is null then return 0; end if;
  if not p_base then insert into watch_events (item_id, event) values (i, 'seen'); end if;
  return 1;
end $$;

create or replace function public.watch_collect() returns jsonb
language plpgsql security definer set search_path = public as $$
declare q record; s watch_sources; p text; href text; ttl text; n int; fresh int := 0; h text; body text; i int; j int; host text; found_ boolean; rx text; e text;
begin
  for q in select w.*, r.status_code, r.content, r.error_msg, coalesce(r.timed_out, false) as timed_out, r.id as rid from watch_requests w left join net._http_response r on r.id = w.id where w.done_at is null order by w.at loop
    if q.rid is null then
      if q.at > now() - interval '15 minutes' then continue; end if;
      update watch_requests set done_at = now(), result = 'sem resposta' where id = q.id;
      if q.source is not null then update watch_sources set last_status = 'sem resposta' where code = q.source and (last_ok is null or last_ok <= q.at); end if;
      continue;
    end if;
    if q.status_code is distinct from 200 or length(coalesce(q.content, '')) < 1000 or q.content ilike '%Request Rejected%' then
      e := case when q.timed_out then 'tempo esgotado' when q.status_code is not null and q.status_code <> 200 then 'HTTP ' || q.status_code when q.status_code = 200 then 'página recusada ou vazia' else left(coalesce(q.error_msg, 'erro'), 120) end;
      update watch_requests set done_at = now(), result = e where id = q.id;
      if q.source is not null then update watch_sources set last_status = e where code = q.source and (last_ok is null or last_ok <= q.at); end if;
      if q.agenda_kind is not null then update watch_agenda set checked_at = now(), status = case when q.status_code = 404 and now() > expected - 4 then 'diff' else status end where kind = q.agenda_kind and month = q.agenda_month; end if;
      continue;
    end if;
    begin
    if q.agenda_kind is not null then
      i := position('id="content-core"' in q.content); body := watch_text(case when i > 0 then substr(q.content, i) else q.content end);
      rx := case q.agenda_kind when 'pgdas' then 'PGDAS-D . Programa Gerador' when 'dctfweb' then 'DCTFWeb . Declara' when 'reinf' then 'EFD-Reinf . Escritura' else '1099 Contribui' end;
      found_ := body ~ rx;
      update watch_agenda set status = case when found_ then 'ok' else 'diff' end, checked_at = now() where kind = q.agenda_kind and month = q.agenda_month;
      update watch_requests set done_at = now(), result = case when found_ then 'ok' else 'data não encontrada' end where id = q.id;
      continue;
    end if;
    select * into s from watch_sources where code = q.source; n := 0; host := substring(s.url from '^https?://[^/]+');
    if s.mode = 'page' then
      i := position('id="content-core"' in q.content); if i = 0 then i := position('<main' in q.content); end if; if i = 0 then i := position('id="content"' in q.content); end if;
      body := case when i > 0 then substr(q.content, i) else q.content end; j := position('<footer' in body); if j > 0 then body := left(body, j - 1); end if;
      body := watch_text(body); n := length(body);
      if n < 300 then raise exception 'conteúdo não encontrado'; end if;
      h := md5(body);
      if s.page_hash is distinct from h then
        fresh := fresh + case when s.page_hash is null then 0 else watch_add(s.code, s.url, 'Página alterada: ' || s.name, h || to_char(now(), 'YYYYMMDD'), s.kinds, false) end;
        update watch_sources set page_hash = h where code = s.code;
      end if;
    else
      foreach p in array string_to_array(q.content, case when s.mode = 'rss' then '<item>' else '<a ' end) loop
        if s.mode = 'rss' then href := trim(split_part(split_part(p, '<link>', 2), '</link>', 1)); ttl := watch_text(split_part(split_part(p, '<title>', 2), '</title>', 1)); if position('<link>' in p) = 0 or p like '%<channel%' then continue; end if;
        else
          href := substring(left(p, 1500) from 'href="([^"]+)"');
          if href is null or (href !~ '^https?://' and href !~ '^/' and href ~ '^[a-z]+:') then continue; end if;
          if href !~ '^https?://' then href := case when href like '/%' then host || href else regexp_replace(s.url, '[^/]*$', '') || href end; end if;
          if href not like s.link_like then continue; end if;
          ttl := watch_text(split_part(substr(p, position('>' in p) + 1), '</a>', 1));
        end if;
        if href is null or length(ttl) < 12 or ttl ~* '^(continue lendo|leia mais|saiba mais|todas as not)' or ttl like '(function%' then continue; end if;
        href := replace(split_part(href, '#', 1), '&amp;', '&'); n := n + 1;
        fresh := fresh + watch_add(s.code, href, ttl, md5(href || '|' || lower(ttl)), watch_kinds(ttl, s.kinds), not s.base_done);
      end loop;
      if n = 0 then raise exception 'nenhum link reconhecido: a página mudou de formato'; end if;
      update watch_sources set base_done = true where code = s.code;
    end if;
    update watch_sources set last_ok = now(), last_status = 'ok', last_count = n where code = s.code;
    update watch_requests set done_at = now(), result = 'ok' where id = q.id;
    exception when others then
      update watch_requests set done_at = now(), result = left(sqlerrm, 160) where id = q.id;
      update watch_sources set last_status = left(sqlerrm, 160) where code = q.source;
    end;
  end loop;
  return jsonb_build_object('fresh', fresh);
end $$;

-- Jours ouvrés entiers sans réponse.
create or replace function public.watch_silent(p_last timestamptz) returns int language sql stable security definer set search_path = public as $$
  select case when p_last is null then 99 else (select count(*)::int from generate_series(ct_day(p_last) + 1, ct_day(now()) - 1, interval '1 day') g where br_business_day(g::date)) end $$;
-- E-mail : seulement s'il y a du nouveau, une source muette depuis 2 jours ouvrés ou un écart d'agenda.
create or replace function public.watch_report() returns int
language plpgsql security definer set search_path = public as $$
declare items jsonb := '[]'::jsonb; w record; n int := 0; dest text; k text := 'veille|' || ct_day(now()); mk bigint[] := '{}';
begin
  if exists (select 1 from mail_outbox where payload->>'fiscal_key' = k) then return 0; end if;
  for w in select i.*, s.name from watch_items i join watch_sources s on s.code = i.source where i.status = 'new' and i.mailed_at is null order by i.id limit 25 loop
    items := items || jsonb_build_object('level', 'attention', 'text', w.name || ' · ' || w.title || ' · ' || upper(array_to_string(w.kinds, ', ')) || ' · ' || w.url); mk := mk || w.id; n := n + 1; end loop;
  for w in select * from watch_sources where active and last_try is not null and (watch_silent(last_ok) in (2, 7, 12) or (last_ok is null and extract(isodow from ct_day(now())) = 1)) loop
    items := items || jsonb_build_object('level', 'grave', 'text', 'Source muette : ' || w.name || ' (' || coalesce(w.last_status, '—') || ')'); n := n + 1; end loop;
  for w in select * from watch_agenda where status = 'diff' and not mailed and month = date_trunc('month', ct_day(now())) loop
    update watch_agenda set mailed = true where kind = w.kind and month = w.month; items := items || jsonb_build_object('level', 'grave', 'text', 'Agenda officielle : ' || upper(w.kind) || ' non trouvé au ' || to_char(w.expected, 'DD/MM/YYYY') || ' · ' || w.url); n := n + 1; end loop;
  if n = 0 then return 0; end if;
  update watch_items set mailed_at = now() where id = any (mk);
  foreach dest in array array['jean.c@kombrio.com.br', 'kombrio.admin@gmail.com'] loop
    perform queue_mail('admin_report', dest, jsonb_build_object('fiscal_key', k, 'date', to_char(ct_day(now()), 'DD/MM/YYYY'), 'subject', 'Kombrio · veille : ' || n || ' point(s)', 'title', 'Veille administrative : ' || n || ' point(s)',
      'footer', 'Admin › Société › Veille. Aucune règle ne change sans ta décision.', 'grave', (select count(*) from jsonb_array_elements(items) e where e->>'level' = 'grave'), 'attention', (select count(*) from jsonb_array_elements(items) e where e->>'level' = 'attention'), 'items', items));
  end loop;
  return n;
end $$;
revoke execute on function public.watch_fetch(boolean), public.watch_add(text, text, text, text, text[], boolean), public.watch_collect(), public.watch_silent(timestamptz), public.watch_report(), public.watch_text(text), public.watch_kinds(text, text[]) from public, anon, authenticated;

-- 4. Admin --------------------------------------------------------------------------------------------------------------------------------
create or replace function public.admin_watch() returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
  if not is_admin() then raise exception 'réservé à l''administrateur'; end if;
  return jsonb_build_object('today', ct_day(now()), 'month', date_trunc('month', ct_day(now()))::date,
    'sources', (select coalesce(jsonb_agg(to_jsonb(s) - 'page_hash' || jsonb_build_object('silent', watch_silent(s.last_ok)) order by s.sort), '[]'::jsonb) from watch_sources s where s.active),
    'items', (select coalesce(jsonb_agg(to_jsonb(i) || jsonb_build_object('name', s.name) order by i.id desc), '[]'::jsonb) from watch_items i join watch_sources s on s.code = i.source where i.status in ('new', 'reading', 'hold')),
    'old', (select coalesce(jsonb_agg(x order by x->>'id' desc), '[]'::jsonb) from (select to_jsonb(i) || jsonb_build_object('name', s.name) x from watch_items i join watch_sources s on s.code = i.source where i.status in ('auto', 'done', 'ignored') order by i.id desc limit 60) q),
    'base', (select count(*) from watch_items where status = 'base'),
    'agenda', (select coalesce(jsonb_agg(to_jsonb(a) order by a.expected), '[]'::jsonb) from watch_agenda a where a.month = date_trunc('month', ct_day(now()))),
    'rules', (select coalesce(jsonb_agg(to_jsonb(r) order by r.kind, r.valid_from desc), '[]'::jsonb) from due_rules r),
    'fiscal', (select coalesce(jsonb_agg(jsonb_build_object('code', code, 'fr', title_fr, 'pt', title_pt) order by code), '[]'::jsonb) from fiscal_rules),
    'drafts', (select coalesce(jsonb_agg(to_jsonb(d) || jsonb_build_object('preview', (select jsonb_agg(jsonb_build_object('period', g::date, 'before', tax_due(d.kind, g::date),
        'after', tax_due_rule(row(d.kind, d.valid_from, d.offset_months, d.day, d.business, d.source, d.url, null)::due_rules, g::date, true)) order by g)
        from generate_series(d.valid_from, d.valid_from + case when d.kind = 'defis' then interval '2 years' else interval '5 months' end, case when d.kind = 'defis' then interval '1 year' else interval '1 month' end) g),
        'touched', (select coalesce(jsonb_agg(f.kind || ' ' || to_char(f.period, 'YYYY-MM') order by f.period), '[]'::jsonb) from tax_filings f where f.kind = d.kind and f.period >= d.valid_from and f.status not in ('prepared', 'not_required', 'replaced'))) order by d.id desc), '[]'::jsonb) from due_rule_drafts d where d.status = 'draft'));
end $$;

create or replace function public.admin_watch_run(p_step text) returns jsonb
language plpgsql security definer set search_path = public as $$
begin
  if not is_admin() then raise exception 'réservé à l''administrateur'; end if;
  if p_step = 'collect' then return watch_collect() || jsonb_build_object('ok', true, 'waiting', (select count(*) from watch_requests where done_at is null)); end if;
  if p_step <> 'fetch' then return jsonb_build_object('ok', false, 'reason', 'values'); end if;
  if exists (select 1 from watch_requests where at > now() - interval '5 minutes') then return jsonb_build_object('ok', false, 'reason', 'soon'); end if;
  return jsonb_build_object('ok', true, 'n', watch_fetch(false));
end $$;

create or replace function public.admin_watch_item(p_id bigint, p_action text, p_kinds text[], p_rule text, p_note text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare i watch_items; nt text := nullif(left(trim(coalesce(p_note, '')), 400), ''); ks text[]; st text;
begin
  if not is_admin() then raise exception 'réservé à l''administrateur'; end if;
  select * into i from watch_items where id = p_id for update;
  if i.id is null then return jsonb_build_object('ok', false, 'reason', 'values'); end if;
  ks := coalesce((select array_agg(distinct x) from unnest(p_kinds) x where x in ('pgdas', 'defis', 'esocial', 'dctfweb', 'darf', 'reinf', 'nfse', 'outros')), i.kinds);
  st := case p_action when 'read' then 'reading' when 'hold' then 'hold' when 'release' then 'reading' when 'done' then 'done' when 'ignore' then 'ignored' when 'reopen' then 'new' end;
  if st is null or i.status = 'base' then return jsonb_build_object('ok', false, 'reason', 'values'); end if;
  if p_action in ('hold', 'release', 'done', 'ignore') and length(coalesce(nt, '')) < 3 then return jsonb_build_object('ok', false, 'reason', 'note'); end if;
  if i.status = 'hold' and p_action not in ('release', 'hold') then return jsonb_build_object('ok', false, 'reason', 'held'); end if;
  if p_action = 'hold' and not ks && array['pgdas', 'defis', 'esocial', 'dctfweb', 'darf'] then return jsonb_build_object('ok', false, 'reason', 'kinds'); end if;
  if nullif(p_rule, '') is not null then
    if not exists (select 1 from fiscal_rules where code = p_rule) then return jsonb_build_object('ok', false, 'reason', 'values'); end if;
    update fiscal_rules set state = 'to_read', note = left('Veille : ' || i.title || ' · ' || i.url, 400) where code = p_rule;
  end if;
  update watch_items set status = st, kinds = ks, rule_code = coalesce(nullif(p_rule, ''), rule_code), note = coalesce(nt, note), decided_at = now() where id = i.id;
  insert into watch_events (item_id, event, data) values (i.id, p_action, jsonb_strip_nulls(jsonb_build_object('note', nt, 'kinds', to_jsonb(ks), 'rule', nullif(p_rule, ''))));
  perform log_event('admin', 'watch_' || p_action, null, null, null, jsonb_build_object('item', i.id, 'title', i.title, 'note', nt, 'kinds', to_jsonb(ks)));
  return jsonb_build_object('ok', true);
end $$;

create or replace function public.admin_due_rule(p_id bigint, p_action text, p jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare d due_rule_drafts; f record; nt text := nullif(left(trim(coalesce(p->>'note', '')), 300), '');
begin
  if not is_admin() then raise exception 'réservé à l''administrateur'; end if;
  if p_action = 'draft' then
    begin
      if p->>'kind' not in ('pgdas', 'defis', 'esocial', 'dctfweb', 'darf', 'reinf') or (p->>'business' <> 'last' and nullif(p->>'day', '') is null) then return jsonb_build_object('ok', false, 'reason', 'values'); end if;
      insert into due_rule_drafts (kind, valid_from, offset_months, day, business, source, url, item_id)
      values (p->>'kind', date_trunc('month', (p->>'from')::date)::date, (p->>'offset')::int, case when p->>'business' = 'last' then null else (p->>'day')::int end, p->>'business', trim(p->>'source'), nullif(trim(coalesce(p->>'url', '')), ''), nullif(p->>'item', '')::bigint);
    exception when others then return jsonb_build_object('ok', false, 'reason', 'values'); end;
    return jsonb_build_object('ok', true);
  end if;
  select * into d from due_rule_drafts where id = p_id and status = 'draft' for update;
  if d.id is null or p_action not in ('approve', 'refuse') then return jsonb_build_object('ok', false, 'reason', 'values'); end if;
  if length(coalesce(nt, '')) < 3 then return jsonb_build_object('ok', false, 'reason', 'note'); end if;
  if p_action = 'approve' then
    -- Une règle approuvée n'est jamais réécrite : nouvelle date d'effet = nouvelle ligne.
    if exists (select 1 from due_rules where kind = d.kind and valid_from = d.valid_from) then return jsonb_build_object('ok', false, 'reason', 'exists'); end if;
    insert into due_rules (kind, valid_from, offset_months, day, business, source, url, checked_on) values (d.kind, d.valid_from, d.offset_months, d.day, d.business, d.source, d.url, ct_day(now()));
    for f in select * from tax_filings where kind = d.kind and period >= d.valid_from and status not in ('prepared', 'not_required', 'replaced') loop
      insert into company_points (code, title, detail, level) values ('regra_' || d.id || '_' || to_char(f.period, 'YYYYMM'), 'Règle changée : vérifier ' || upper(f.kind) || ' ' || to_char(f.period, 'MM/YYYY'), left(d.source, 300), 'attention') on conflict (code) do nothing;
    end loop;
  end if;
  update due_rule_drafts set status = case when p_action = 'approve' then 'approved' else 'refused' end, note = nt, decided_at = now() where id = d.id;
  perform log_event('admin', 'due_rule_' || p_action, null, null, null, to_jsonb(d) || jsonb_build_object('note', nt));
  return jsonb_build_object('ok', true);
end $$;
do $$ declare x text; begin
  foreach x in array array['admin_watch()', 'admin_watch_run(text)', 'admin_watch_item(bigint, text, text[], text, text)', 'admin_due_rule(bigint, text, jsonb)'] loop
    execute 'revoke execute on function public.' || x || ' from public, anon'; execute 'grant execute on function public.' || x || ' to authenticated';
  end loop;
end $$;

-- 5. Liens avec l'existant ----------------------------------------------------------------------------------------------------------------
create or replace function pg_temp.patch(f text, a text, b text) returns void language plpgsql as $$
declare s text := pg_get_functiondef(f::regprocedure);
begin
  if position(b in s) > 0 then return; end if;
  if position(a in s) = 0 then raise exception 'patch % : texte attendu absent', f; end if;
  execute replace(s, a, b);
end $$;
-- Règle en doute : la déclaration touchée ne se prépare ni ne se note transmise tant que le doute n'est pas levé.
select pg_temp.patch('public.admin_filing_action(text,date,text,jsonb)', '  if p_action = ''prepare'' then', '  if p_action in (''prepare'', ''transmit'') and exists (select 1 from watch_items where status = ''hold'' and p_kind = any (kinds)) then return jsonb_build_object(''ok'', false, ''reason'', ''hold''); end if;
  if p_action = ''prepare'' then');
select pg_temp.patch('public.fiscal_alerts()', '  -- Facturation et déclarations.', '  select count(*) into n from watch_items where status in (''new'', ''reading''); if n > 0 then out := out || jsonb_build_object(''k'', ''veille'', ''l'', ''info'', ''v'', jsonb_build_object(''n'', n), ''h'', ''veille''); end if;
  select count(*) into n from watch_items where status = ''hold''; if n > 0 then out := out || jsonb_build_object(''k'', ''veille_doute'', ''l'', ''grave'', ''v'', jsonb_build_object(''n'', n), ''h'', ''veille''); end if;
  select count(*) into n from watch_sources where active and watch_silent(last_ok) >= 2; if n > 0 then out := out || jsonb_build_object(''k'', ''veille_muette'', ''l'', ''attention'', ''v'', jsonb_build_object(''n'', n), ''h'', ''veille''); end if;
  select count(*) into n from watch_agenda where status = ''diff'' and month = m; if n > 0 then out := out || jsonb_build_object(''k'', ''veille_agenda'', ''l'', ''grave'', ''v'', jsonb_build_object(''n'', n), ''h'', ''veille''); end if;
  -- Facturation et déclarations.');
do $$ declare j record; begin
  for j in select * from (values ('kombrio_veille_1', '5 9 * * 1-5', 'select public.watch_fetch(false)'), ('kombrio_veille_2', '20 9 * * 1-5', 'select public.watch_collect()'),
      ('kombrio_veille_3', '22 9 * * 1-5', 'select public.watch_fetch(true)'), ('kombrio_veille_4', '40 9 * * 1-5', 'select public.watch_collect(); select public.watch_report()')) v(n, c, q) loop   -- 6 h 05 à 6 h 40 à Rio
    perform cron.unschedule(jobid) from cron.job where jobname = j.n; perform cron.schedule(j.n, j.c, j.q);
  end loop;
exception when others then raise notice 'cron : %', sqlerrm; end $$;
insert into ledger (actor_kind, event, data) select 'system', 'v187_installed', jsonb_build_object('script', '116') where not exists (select 1 from ledger where event = 'v187_installed');
-- Première lecture : on prend les pages telles qu'elles sont, sans alerte.
select watch_fetch(false) where not exists (select 1 from watch_requests);
create temp table if not exists _r116 as select 0 n; do $$ begin update _r116 set n = (select count(*) from cron.job where jobname like 'kombrio_veille_%'); exception when others then null; end $$;
-- Résultat : trois « oui ».
select 'Sources et tri' as controle, case when (select count(*) from watch_sources) >= 11 and watch_kinds('PGDAS-D é atualizado', '{}') = '{pgdas}' then 'oui' else 'NON' end as resultat
union all select 'Dates inchangées', case when tax_due('dctfweb', '2026-12-01') = '2027-01-29' and tax_due('darf', '2026-12-01') = '2027-01-19' then 'oui' else 'NON' end
union all select 'Tâches du matin', case when (select n from _r116) = 4 then 'oui' else 'NON' end;
