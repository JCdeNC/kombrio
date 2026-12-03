-- 112 · v182 : facturation de Kombrio. Une facture par établissement et par mois : 5 % guide présent, 20 % (QR seul, agences, TC),
-- abonnement, corrections. Seulement ce qui est PAYÉ (Pix confirmé) dans le mois. Rien n'est émis d'ici : la note est faite dans
-- l'Emissor Nacional, puis son XML est déposé et contrôlé. Les notes des guides (CNPJ) déposées en XML sont contrôlées aussi.
-- La signature électronique du XML n'est pas vérifiée ici (consulter la chave sur le portail). Relançable sans effet de bord.

-- 1. Lecture d'un XML de NFS-e nationale (sans extension) ---------------------------------------------------------------------------
create or replace function public.nfx_block(x text, t text) returns text language sql immutable as $$
  select (regexp_match(x, '<(?:[A-Za-z0-9]+?:)??' || t || '(?:\s[^>]*?)??>(.*?)</(?:[A-Za-z0-9]+?:)??' || t || '\s*?>'))[1] $$;
create or replace function public.nfx_read(p_xml text) returns jsonb
language plpgsql immutable set search_path = public as $$
declare x text := p_xml; inf text; dps text; v text; chave text; val text; cents bigint; em text; pr text; tm text;
begin
  if x is null or length(x) > 400000 or x ~* '<!DOCTYPE|<!ENTITY|<!\[CDATA' then return jsonb_build_object('ok', false, 'reason', 'xml'); end if;
  x := regexp_replace(x, '<!--.*?-->', '', 'g');
  if x !~ '<(?:[A-Za-z0-9]+:)?NFSe[\s>]' then return jsonb_build_object('ok', false, 'reason', 'not_nfse'); end if;
  chave := (regexp_match(x, '<(?:[A-Za-z0-9]+:)?infNFSe[^>]*\sId\s*=\s*["'']NFS([0-9]{50})["'']'))[1];
  inf := nfx_block(x, 'infNFSe'); dps := nfx_block(inf, 'infDPS');
  if chave is null or inf is null or dps is null then return jsonb_build_object('ok', false, 'reason', 'not_nfse'); end if;
  em := nfx_block(inf, 'emit'); pr := nfx_block(dps, 'prest'); tm := nfx_block(dps, 'toma');
  val := coalesce(nfx_block(nfx_block(dps, 'vServPrest'), 'vServ'), nfx_block(dps, 'vServ'));
  if val !~ '^\s*[0-9]+(\.[0-9]{1,2})?\s*$' then return jsonb_build_object('ok', false, 'reason', 'value'); end if;
  cents := round(trim(val)::numeric * 100);
  return jsonb_build_object('ok', true, 'chave', chave, 'number', trim(nfx_block(inf, 'nNFSe')), 'status', trim(nfx_block(inf, 'cStat')), 'issued', left(trim(nfx_block(inf, 'dhProc')), 10),
    'compet', left(trim(nfx_block(dps, 'dCompet')), 10), 'series', trim(nfx_block(dps, 'serie')), 'dps', trim(nfx_block(dps, 'nDPS')), 'env', trim(nfx_block(dps, 'tpAmb')),
    'prest', regexp_replace(coalesce(nfx_block(coalesce(em, pr), 'CNPJ'), nfx_block(coalesce(em, pr), 'CPF'), nfx_block(pr, 'CNPJ'), ''), '\D', '', 'g'),
    'toma', regexp_replace(coalesce(nfx_block(tm, 'CNPJ'), nfx_block(tm, 'CPF'), ''), '\D', '', 'g'),
    'cents', cents, 'ctrib', trim(nfx_block(dps, 'cTribNac')), 'replaces', trim(nfx_block(dps, 'chSubstda')));
end $$;
revoke execute on function public.nfx_block(text, text), public.nfx_read(text) from public, anon, authenticated;

-- 2. Prestations et factures --------------------------------------------------------------------------------------------------------
create table if not exists fiscal_services (
  code      text primary key check (code in ('fee', 'share', 'plan')),
  name_pt   text not null, desc_pt text not null,
  ctribnac  text check (ctribnac is null or ctribnac ~ '^[0-9]{6}$'),
  nbs       text, tributos text, note text,
  valid_from date, validated_at timestamptz
);
insert into fiscal_services (code, name_pt, desc_pt) values
 ('fee', 'Taxa de gestão', 'Taxa de gestão administrativa de comissões comerciais'),
 ('share', 'Remuneração de intermediação', 'Remuneração da Kombrio pela intermediação de comissões de indicação'),
 ('plan', 'Mensalidade', 'Mensalidade de serviços de gestão administrativa e financeira de comissões comerciais')
on conflict (code) do nothing;

create table if not exists kombrio_invoices (
  id          uuid primary key default gen_random_uuid(),
  num         bigint generated always as identity unique,
  partner_id  uuid not null references partners,
  month       date not null check (extract(day from month) = 1),
  status      text not null default 'draft' check (status in ('draft', 'ready', 'sending', 'uncertain', 'rejected', 'authorized', 'cancel_pending', 'cancelled', 'substituted')),
  total_cents bigint not null default 0,
  client      jsonb,
  nfse_number text, chave text unique check (chave is null or chave ~ '^[0-9]{50}$'), issued_on date, compet date, dps_series text, dps_number text, ctribnac text,
  xml         text, xml_sha256 text, pdf jsonb check (pdf is null or length(pdf->>'data') < 3000000),
  replaces_id uuid references kombrio_invoices,
  note        text,
  created_at  timestamptz not null default now(), updated_at timestamptz not null default now()
);
create unique index if not exists kombrio_invoices_live on kombrio_invoices (partner_id, month) where status not in ('cancelled', 'substituted');
create table if not exists kombrio_invoice_items (
  id         bigint generated always as identity primary key,
  invoice_id uuid not null references kombrio_invoices,
  kind       text not null check (kind in ('fee', 'share', 'plan', 'adjust')),
  source     text not null check (source in ('visit', 'plan', 'adj')),
  source_id  uuid not null,
  paid_on    date not null,
  cents      bigint not null,
  live       boolean not null default true
);
create unique index if not exists kombrio_items_once on kombrio_invoice_items (source, source_id) where live;   -- jamais facturé deux fois
create index if not exists kombrio_items_invoice on kombrio_invoice_items (invoice_id);
create table if not exists kombrio_invoice_events (
  id bigint generated always as identity primary key, invoice_id uuid not null references kombrio_invoices, at timestamptz not null default now(),
  event text not null, data jsonb not null default '{}'::jsonb
);
do $$ declare x text; begin
  foreach x in array array['fiscal_services', 'kombrio_invoices', 'kombrio_invoice_items', 'kombrio_invoice_events'] loop
    execute format('alter table %I enable row level security', x);
    execute format('drop policy if exists "admin lit" on %I', x);
    execute format('create policy "admin lit" on %I for select using (is_admin())', x);
    execute format('revoke insert, update, delete, truncate on %I from anon, authenticated', x);
  end loop;
end $$;
alter table admin_settings add column if not exists billing_from date not null default '2026-12-01';

-- 3. Ce qui est à facturer : payé, pas encore facturé, hors comptes de test ---------------------------------------------------------
create or replace function public.billing_sources(p_until date) returns table (partner_id uuid, kind text, source text, source_id uuid, paid_on date, cents bigint)
language sql stable security definer set search_path = public as $$
  select q.* from (
    select v.partner_id, case when coalesce(v.mode, 1) = 2 then 'fee' else 'share' end, 'visit', v.id, ct_day(y.verified_at), v.kombrio_cents
      from visits v join payments y on y.id = v.payment_id join partners p on p.id = v.partner_id join guides g on g.id = v.guide_id
     where y.status = 'verified' and v.status in ('received', 'payout_pending', 'paid') and coalesce(v.kombrio_cents, 0) > 0 and not p.is_test and not g.is_test
    union all
    select i.payer_id, 'plan', 'plan', i.id, ct_day(i.paid_at), coalesce(i.received_cents, i.amount_cents) from plan_invoices i join partners p on p.id = i.payer_id
     where i.status = 'paid' and i.paid_at is not null and not p.is_test
    union all
    select a.partner_id, 'adjust', 'adj', a.id, ct_day(a.settled_at), a.kombrio_delta from adjustments a join partners p on p.id = a.partner_id
     where a.partner_status = 'settled' and a.settled_at is not null and coalesce(a.kombrio_delta, 0) <> 0 and not p.is_test
  ) q(partner_id, kind, source, source_id, paid_on, cents)
  where q.paid_on between (select billing_from from admin_settings where id = 1) and p_until
    and not exists (select 1 from kombrio_invoice_items i where i.live and i.source = q.source and i.source_id = q.source_id)
$$;
revoke execute on function public.billing_sources(date) from public, anon, authenticated;

-- Préparer (ou mettre à jour) les brouillons d'un mois. Un total négatif ou nul attend le mois suivant.
create or replace function public.billing_prepare(p_month date) returns int
language plpgsql security definer set search_path = public as $$
declare m date := date_trunc('month', p_month)::date; e date := (date_trunc('month', p_month) + interval '1 month - 1 day')::date; r record; i kombrio_invoices; n int := 0;
begin
  perform pg_advisory_xact_lock(hashtext('kombrio-billing'));
  delete from kombrio_invoice_items it using kombrio_invoices k where it.invoice_id = k.id and k.month = m and k.status = 'draft';   -- un brouillon se refait en entier
  for r in select s.partner_id, sum(s.cents) as total from billing_sources(e) s group by 1 having sum(s.cents) > 0 loop
    select * into i from kombrio_invoices k where k.partner_id = r.partner_id and k.month = m and k.status not in ('cancelled', 'substituted');
    if found and i.status <> 'draft' then continue; end if;   -- déjà figée : le reste ira au mois suivant
    if not found then insert into kombrio_invoices (partner_id, month) values (r.partner_id, m) returning * into i; end if;
    insert into kombrio_invoice_items (invoice_id, kind, source, source_id, paid_on, cents) select i.id, s.kind, s.source, s.source_id, s.paid_on, s.cents from billing_sources(e) s where s.partner_id = r.partner_id;
    update kombrio_invoices set total_cents = r.total, updated_at = now() where id = i.id; n := n + 1;
  end loop;
  delete from kombrio_invoice_events ev using kombrio_invoices k where ev.invoice_id = k.id and k.month = m and k.status = 'draft' and not exists (select 1 from kombrio_invoice_items it where it.invoice_id = k.id);
  delete from kombrio_invoices k where k.month = m and k.status = 'draft' and not exists (select 1 from kombrio_invoice_items it where it.invoice_id = k.id);
  return n;
end $$;
revoke execute on function public.billing_prepare(date) from public, anon, authenticated;

create or replace function public.invoice_json(k kombrio_invoices) returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object('id', k.id, 'num', k.num, 'partner_id', k.partner_id, 'name', p.name, 'month', k.month, 'status', k.status, 'total', k.total_cents, 'client', coalesce(k.client, jsonb_build_object('name', p.name, 'tax_id', p.tax_id, 'address', p.address, 'email', p.manager_email)),
    'nfse', k.nfse_number, 'chave', k.chave, 'issued', k.issued_on, 'compet', k.compet, 'ctrib', k.ctribnac, 'sha', k.xml_sha256, 'pdf', k.pdf is not null, 'note', k.note, 'replaces', k.replaces_id,
    'lines', (select coalesce(jsonb_agg(jsonb_build_object('kind', q.kind, 'n', q.n, 'cents', q.c) order by q.kind), '[]'::jsonb) from (select kind, count(*) n, sum(cents) c from kombrio_invoice_items where invoice_id = k.id group by 1) q),
    'events', (select coalesce(jsonb_agg(jsonb_build_object('at', e.at, 'event', e.event, 'data', e.data) order by e.id desc), '[]'::jsonb) from kombrio_invoice_events e where e.invoice_id = k.id))
  from partners p where p.id = k.partner_id
$$;
revoke execute on function public.invoice_json(kombrio_invoices) from public, anon, authenticated;

create or replace function public.admin_billing(p_month date, p_prepare boolean default false) returns jsonb
language plpgsql security definer set search_path = public as $$
declare m date := date_trunc('month', p_month)::date; n int := 0;
begin
  if not is_admin() then raise exception 'réservé à l''administrateur'; end if;
  if p_prepare and m <= date_trunc('month', ct_day(now())) then n := billing_prepare(m); end if;
  return jsonb_build_object('month', m, 'prepared', n, 'from', (select billing_from from admin_settings where id = 1), 'cnpj', (select cnpj from admin_settings where id = 1),
    'invoices', (select coalesce(jsonb_agg(invoice_json(k) order by p.name, k.num), '[]'::jsonb) from kombrio_invoices k join partners p on p.id = k.partner_id where k.month = m),
    'waiting', (select coalesce(sum(s.cents), 0) from billing_sources((m + interval '1 month - 1 day')::date) s),
    'services', (select jsonb_agg(to_jsonb(s) order by s.code) from fiscal_services s));
end $$;

create or replace function public.admin_fiscal_service(p_code text, p_desc text, p_ctrib text, p_nbs text, p_tributos text, p_note text, p_valid boolean) returns jsonb
language plpgsql security definer set search_path = public as $$
begin
  if not is_admin() then raise exception 'réservé à l''administrateur'; end if;
  if coalesce(trim(p_desc), '') = '' or (nullif(p_ctrib, '') is not null and p_ctrib !~ '^[0-9]{6}$') or (p_valid and (nullif(p_ctrib, '') is null or length(trim(coalesce(p_note, ''))) < 5)) then return jsonb_build_object('ok', false, 'reason', 'values'); end if;
  update fiscal_services set desc_pt = trim(p_desc), ctribnac = nullif(p_ctrib, ''), nbs = nullif(trim(coalesce(p_nbs, '')), ''), tributos = nullif(trim(coalesce(p_tributos, '')), ''), note = nullif(trim(coalesce(p_note, '')), ''),
    validated_at = case when p_valid then now() end, valid_from = case when p_valid then ct_day(now()) end where code = p_code;
  if not found then return jsonb_build_object('ok', false); end if;
  perform log_event('admin', 'fiscal_service_saved', null, null, null, jsonb_build_object('code', p_code, 'ctrib', p_ctrib, 'valid', p_valid, 'note', p_note));
  return jsonb_build_object('ok', true);
end $$;

-- Actions : freeze (prêt à émettre), unfreeze, uncertain, rejected, cancel_ask, cancel_done.
create or replace function public.admin_invoice_action(p_id uuid, p_action text, p_note text default null) returns jsonb
language plpgsql security definer set search_path = public as $$
declare k kombrio_invoices; nt text := nullif(left(trim(coalesce(p_note, '')), 300), ''); p partners; miss text;
begin
  if not is_admin() then raise exception 'réservé à l''administrateur'; end if;
  select * into k from kombrio_invoices where id = p_id for update;
  if not found then return jsonb_build_object('ok', false, 'reason', 'invoice'); end if;
  select * into p from partners where id = k.partner_id;
  if p_action = 'freeze' then
    if k.status not in ('draft', 'rejected') then return jsonb_build_object('ok', false, 'reason', 'status'); end if;
    if k.month >= date_trunc('month', ct_day(now())) then return jsonb_build_object('ok', false, 'reason', 'month_open'); end if;
    if p.tax_id is null then return jsonb_build_object('ok', false, 'reason', 'tax_id'); end if;
    select string_agg(distinct s.code, ',') into miss from kombrio_invoice_items it join fiscal_services s on s.code = case when it.kind = 'adjust' then 'share' else it.kind end where it.invoice_id = k.id and s.validated_at is null;
    if miss is not null then return jsonb_build_object('ok', false, 'reason', 'services', 'missing', miss); end if;
    update kombrio_invoices set status = 'ready', client = jsonb_build_object('name', p.name, 'tax_id', p.tax_id, 'address', p.address, 'email', p.manager_email) where id = k.id;
  elsif p_action = 'unfreeze' then
    if k.status not in ('ready', 'rejected') or nt is null then return jsonb_build_object('ok', false, 'reason', case when nt is null then 'note' else 'status' end); end if;
    update kombrio_invoices set status = 'draft', client = null where id = k.id;
  elsif p_action in ('uncertain', 'rejected') then
    if k.status not in ('ready', 'sending', 'uncertain') or nt is null then return jsonb_build_object('ok', false, 'reason', case when nt is null then 'note' else 'status' end); end if;
    update kombrio_invoices set status = p_action, note = nt where id = k.id;
  elsif p_action = 'cancel_ask' then
    if k.status <> 'authorized' or nt is null then return jsonb_build_object('ok', false, 'reason', case when nt is null then 'note' else 'status' end); end if;
    update kombrio_invoices set status = 'cancel_pending', note = nt where id = k.id;
  elsif p_action = 'cancel_undo' then
    if k.status <> 'cancel_pending' or nt is null then return jsonb_build_object('ok', false, 'reason', case when nt is null then 'note' else 'status' end); end if;
    update kombrio_invoices set status = 'authorized', note = nt where id = k.id;
  elsif p_action = 'cancel_done' then
    if k.status <> 'cancel_pending' or nt is null then return jsonb_build_object('ok', false, 'reason', case when nt is null then 'note' else 'status' end); end if;
    update kombrio_invoices set status = 'cancelled', note = nt where id = k.id;
    update kombrio_invoice_items set live = false where invoice_id = k.id;   -- redevient à facturer
    update plan_invoices pi set nfse_number = null from kombrio_invoice_items it where it.invoice_id = k.id and it.source = 'plan' and pi.id = it.source_id and pi.nfse_number = k.nfse_number;
    delete from partner_nfse where partner_id = k.partner_id and month = k.month and number = k.nfse_number;
  else return jsonb_build_object('ok', false, 'reason', 'action'); end if;
  update kombrio_invoices set updated_at = now() where id = k.id;
  insert into kombrio_invoice_events (invoice_id, event, data) values (k.id, p_action, jsonb_build_object('from', k.status, 'note', nt));
  perform log_event('admin', 'invoice_' || p_action, null, null, null, jsonb_build_object('invoice', k.num, 'from', k.status, 'note', nt));
  return jsonb_build_object('ok', true);
end $$;

-- Déposer le XML autorisé. Contrôles : note nationale de production, nos CNPJ, client, montant exact, clé jamais vue, mois.
create or replace function public.admin_invoice_xml(p_id uuid, p_xml text, p_pdf jsonb default null, p_force_note text default null) returns jsonb
language plpgsql security definer set search_path = public as $$
declare k kombrio_invoices; n kombrio_invoices; x jsonb; p partners; probs text[] := '{}'; soft text[] := '{}'; s admin_settings; cdate date; isub boolean := false;
begin
  if not is_admin() then raise exception 'réservé à l''administrateur'; end if;
  select * into k from kombrio_invoices where id = p_id for update;
  if not found then return jsonb_build_object('ok', false, 'reason', 'invoice'); end if;
  x := nfx_read(p_xml);
  if not (x->>'ok')::boolean then return jsonb_build_object('ok', false, 'reason', x->>'reason'); end if;
  isub := nullif(x->>'replaces', '') is not null and x->>'replaces' = k.chave and k.status in ('authorized', 'cancel_pending');
  if not isub and k.status not in ('draft', 'ready', 'sending', 'uncertain', 'rejected') then return jsonb_build_object('ok', false, 'reason', 'status'); end if;
  if not isub and nullif(x->>'replaces', '') is not null then probs := probs || 'replaces'::text; end if;
  select * into p from partners where id = k.partner_id; select * into s from admin_settings where id = 1;
  if exists (select 1 from kombrio_invoices where chave = x->>'chave') then return jsonb_build_object('ok', false, 'reason', 'duplicate'); end if;
  if x->>'env' <> '1' then probs := probs || 'env'::text; end if;
  if x->>'prest' is distinct from s.cnpj then probs := probs || 'prest'::text; end if;
  if regexp_replace(coalesce(p.tax_id, ''), '\D', '', 'g') = '' or x->>'toma' is distinct from regexp_replace(coalesce(p.tax_id, ''), '\D', '', 'g') then probs := probs || 'toma'::text; end if;
  if (x->>'cents')::bigint <> k.total_cents then probs := probs || 'value'::text; end if;
  if coalesce(x->>'number', '') = '' or coalesce(x->>'issued', '') !~ '^\d{4}-\d{2}-\d{2}$' or coalesce(x->>'compet', '') !~ '^\d{4}-\d{2}-\d{2}$' then probs := probs || 'fields'::text;
  else cdate := (x->>'compet')::date; if date_trunc('month', cdate) <> k.month then soft := soft || 'month'::text; end if; end if;
  if not exists (select 1 from fiscal_services f where f.validated_at is not null and f.ctribnac = x->>'ctrib') then soft := soft || 'ctrib'::text; end if;
  if array_length(probs, 1) > 0 then return jsonb_build_object('ok', false, 'reason', 'check', 'problems', to_jsonb(probs || soft), 'read', x, 'expected', k.total_cents); end if;
  if array_length(soft, 1) > 0 and length(trim(coalesce(p_force_note, ''))) < 5 then return jsonb_build_object('ok', false, 'reason', 'soft', 'problems', to_jsonb(soft), 'read', x, 'expected', k.total_cents); end if;
  if isub then
    update kombrio_invoices set status = 'substituted', updated_at = now() where id = k.id;
    insert into kombrio_invoices (partner_id, month, status, total_cents, client, replaces_id) values (k.partner_id, k.month, 'ready', k.total_cents, k.client, k.id) returning * into n;
    insert into kombrio_invoice_items (invoice_id, kind, source, source_id, paid_on, cents, live) select n.id, kind, source, source_id, paid_on, cents, false from kombrio_invoice_items where invoice_id = k.id;
    update kombrio_invoice_items set live = false where invoice_id = k.id; update kombrio_invoice_items set live = true where invoice_id = n.id;
    insert into kombrio_invoice_events (invoice_id, event, data) values (k.id, 'substituted', jsonb_build_object('by', n.num));
    delete from partner_nfse where partner_id = k.partner_id and month = k.month and number = k.nfse_number;
  else n := k; end if;
  update kombrio_invoices set status = 'authorized', nfse_number = x->>'number', chave = x->>'chave', issued_on = (x->>'issued')::date, compet = cdate, dps_series = x->>'series', dps_number = x->>'dps', ctribnac = x->>'ctrib',
    xml = p_xml, xml_sha256 = encode(sha256(convert_to(p_xml, 'UTF8')), 'hex'), pdf = p_pdf, updated_at = now(), note = nullif(trim(coalesce(p_force_note, '')), ''),
    client = coalesce(client, jsonb_build_object('name', p.name, 'tax_id', p.tax_id, 'address', p.address, 'email', p.manager_email)) where id = n.id;
  insert into kombrio_invoice_events (invoice_id, event, data) values (n.id, 'authorized', jsonb_build_object('number', x->>'number', 'soft', to_jsonb(soft), 'note', p_force_note));
  insert into partner_nfse (partner_id, month, number, amount_cents, file) values (k.partner_id, k.month, x->>'number', k.total_cents, p_pdf)
  on conflict (partner_id, month) do update set number = excluded.number, amount_cents = excluded.amount_cents, file = coalesce(excluded.file, partner_nfse.file), created_at = now();
  update plan_invoices pi set nfse_number = x->>'number' from kombrio_invoice_items it where it.invoice_id = n.id and it.source = 'plan' and pi.id = it.source_id;
  perform log_event('admin', 'invoice_authorized', null, null, null, jsonb_build_object('invoice', n.num, 'number', x->>'number', 'chave', x->>'chave', 'cents', k.total_cents));
  if p.manager_email is not null then
    perform queue_mail('broadcast', p.manager_email, jsonb_build_object('invoice_key', n.id, 'level', 'info', 'lang', case when p.lang = 'fr' then 'fr' else 'pt' end, 'name', coalesce(p.manager_name, p.name), 'app', 'partner',
      'title', case when p.lang = 'fr' then 'Facture Kombrio de ' else 'Nota fiscal da Kombrio de ' end || to_char(k.month, 'MM/YYYY'),
      'body', case when p.lang = 'fr' then 'La NFS-e nº ' || (x->>'number') || ' est disponible dans vos rapports, en XML' else 'A NFS-e nº ' || (x->>'number') || ' está disponível nos seus relatórios, em XML' end || case when p_pdf is not null then case when p.lang = 'fr' then ' et PDF.' else ' e PDF.' end else '.' end));
  end if;
  return jsonb_build_object('ok', true, 'number', x->>'number', 'id', n.id);
end $$;

-- L'établissement (gérant) ou son comptable : ses notes, et le XML.
create or replace function public.partner_invoice_xml(p_token text, p_month date) returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object('name', 'NFSe-' || k.nfse_number || '.xml', 'xml', k.xml) from kombrio_invoices k join partners p on p.id = k.partner_id
  where p_token is not null and (p.manager_token = p_token or p.report_token = p_token) and k.month = date_trunc('month', p_month)::date and k.status in ('authorized', 'cancel_pending') $$;
grant execute on function public.partner_invoice_xml(text, date) to anon, authenticated;
create or replace function public.admin_invoice_file(p_id uuid) returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
  if not is_admin() then raise exception 'réservé à l''administrateur'; end if;
  return (select jsonb_build_object('name', 'NFSe-' || coalesce(nfse_number, num::text) || '.xml', 'xml', xml, 'pdf', pdf) from kombrio_invoices where id = p_id);
end $$;

-- 4. Notes des guides (CNPJ) : contrôle du XML --------------------------------------------------------------------------------------
alter table payout_lines add column if not exists nf_check text check (nf_check in ('xml_ok', 'manual'));
alter table payout_lines add column if not exists nf_chave text;
create unique index if not exists payout_lines_chave on payout_lines (nf_chave) where nf_chave is not null;
create or replace function public.payout_lines_readonly() returns trigger language plpgsql as $$
declare w text[] := array['nf_number', 'nf_file', 'nf_at', 'nf_check', 'nf_chave'];
begin
  if tg_op = 'UPDATE' and (to_jsonb(new) - w) = (to_jsonb(old) - w) then return new; end if;
  raise exception 'ligne de virement non modifiable';
end $$;
create or replace function public.guide_attach_nf(p_payout uuid, p_partner uuid, p_number text, p_file jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare po payouts; n text := nullif(left(trim(coalesce(p_number, '')), 40), ''); ln payout_lines; x jsonb; raw text; g guides; tx text; probs text[] := '{}';
begin
  select * into po from payouts where id = p_payout and guide_id = auth.uid();
  if not found then return jsonb_build_object('ok', false, 'reason', 'payout'); end if;
  if po.status = 'paid' then return jsonb_build_object('ok', false, 'reason', 'payout'); end if;
  if p_file is null or coalesce(p_file->>'data', '') = '' then return jsonb_build_object('ok', false, 'reason', 'file'); end if;
  select * into ln from payout_lines where payout_id = po.id and partner_id = p_partner and tax_kind = 'cnpj';
  if not found then return jsonb_build_object('ok', false, 'reason', 'line'); end if;
  if coalesce(p_file->>'name', '') ~* '\.xml$' or coalesce(p_file->>'type', '') ~* 'xml' then
    begin raw := convert_from(decode(regexp_replace(p_file->>'data', '^data:[^,]*,', ''), 'base64'), 'UTF8'); exception when others then return jsonb_build_object('ok', false, 'reason', 'xml'); end;
    x := nfx_read(ltrim(raw, chr(65279)));
    if not (x->>'ok')::boolean then return jsonb_build_object('ok', false, 'reason', 'xml'); end if;
    select * into g from guides where id = po.guide_id; select regexp_replace(coalesce(tax_id, ''), '\D', '', 'g') into tx from partners where id = p_partner;
    if x->>'env' is distinct from '1' then probs := probs || 'env'::text; end if;
    if x->>'prest' is distinct from regexp_replace(coalesce(g.cnpj, ''), '\D', '', 'g') then probs := probs || 'prest'::text; end if;
    if coalesce(tx, '') = '' or x->>'toma' is distinct from tx then probs := probs || 'toma'::text; end if;
    if (x->>'cents')::bigint <> ln.gross_cents then probs := probs || 'value'::text; end if;
    if exists (select 1 from payout_lines where nf_chave = x->>'chave' and id <> ln.id) then probs := probs || 'used'::text; end if;
    if array_length(probs, 1) > 0 then return jsonb_build_object('ok', false, 'reason', 'check', 'problems', to_jsonb(probs)); end if;
    n := coalesce(nullif(x->>'number', ''), n);
  end if;
  if n is null then return jsonb_build_object('ok', false, 'reason', 'number'); end if;
  update payout_lines set nf_number = n, nf_file = p_file, nf_at = now(), nf_check = case when x is not null then 'xml_ok' end, nf_chave = case when x is not null then x->>'chave' end where id = ln.id;
  perform log_event('guide', 'payout_nf_attached', null, null, po.id, jsonb_build_object('partner', p_partner, 'number', n, 'check', case when x is not null then 'xml_ok' end));
  return jsonb_build_object('ok', true, 'missing', payout_nf_missing(po.id), 'checked', x is not null);
end $$;
create or replace function public.admin_nf_manual(p_payout uuid, p_partner uuid) returns jsonb
language plpgsql security definer set search_path = public as $$
begin
  if not is_admin() then raise exception 'réservé à l''administrateur'; end if;
  update payout_lines set nf_check = 'manual' where payout_id = p_payout and partner_id = p_partner and tax_kind = 'cnpj' and nf_file is not null and nf_check is null;
  if not found then return jsonb_build_object('ok', false); end if;
  perform log_event('admin', 'payout_nf_checked', null, null, p_payout, jsonb_build_object('partner', p_partner));
  return jsonb_build_object('ok', true);
end $$;
-- Une note non contrôlée (PDF, photo) compte comme manquante jusqu'à la vérification de l'admin.
create or replace function public.payout_nf_missing(p_payout uuid) returns int
language sql stable security definer set search_path = public as $$
  select count(*)::int from payout_lines where payout_id = p_payout and tax_kind = 'cnpj' and gross_cents > 0 and (nf_file is null or nf_check is null) $$;
update payout_lines set nf_check = 'manual' where nf_file is not null and nf_check is null and not exists (select 1 from ledger where event = 'v182_installed');
do $$ declare src text := pg_get_functiondef('public.payout_statement(uuid)'::regprocedure); begin
  if src not like '%nf_check%' then
    if position('''nf_number'', l.nf_number,' in src) = 0 then raise exception 'payout_statement : repère introuvable'; end if;
    execute replace(src, '''nf_number'', l.nf_number,', '''nf_number'', l.nf_number, ''nf_check'', l.nf_check,');
  end if;
end $$;

do $$ declare f text; begin
  foreach f in array array['admin_billing(date, boolean)', 'admin_fiscal_service(text, text, text, text, text, text, boolean)', 'admin_invoice_action(uuid, text, text)', 'admin_invoice_xml(uuid, text, jsonb, text)', 'admin_invoice_file(uuid)', 'admin_nf_manual(uuid, uuid)'] loop
    execute 'revoke execute on function public.' || f || ' from public, anon'; execute 'grant execute on function public.' || f || ' to authenticated';
  end loop;
end $$;
update admin_obligations set link = 'factures' where code = 'nfse_kombrio' and link = 'payouts';
insert into ledger (actor_kind, event, data) select 'system', 'v182_installed', jsonb_build_object('script', '112') where not exists (select 1 from ledger where event = 'v182_installed');

-- Résultat : quatre « oui ».
select 'Factures' as controle, case when to_regclass('public.kombrio_invoices') is not null and to_regprocedure('public.admin_invoice_xml(uuid,text,jsonb,text)') is not null then 'oui' else 'NON' end as resultat
union all select 'Lecture du XML', case when (nfx_read('<NFSe xmlns="u"><infNFSe Id="NFS' || repeat('1', 50) || '"><nNFSe>7</nNFSe><cStat>100</cStat><dhProc>2027-01-05T10:00:00-03:00</dhProc><emit><CNPJ>70426203000120</CNPJ></emit><DPS><infDPS Id="x"><tpAmb>1</tpAmb><dCompet>2027-01-05</dCompet><prest><CNPJ>70426203000120</CNPJ></prest><toma><CNPJ>11222333000181</CNPJ></toma><serv><cServ><cTribNac>100202</cTribNac></cServ></serv><valores><vServPrest><vServ>349.00</vServ></vServPrest></valores></infDPS></DPS></infNFSe></NFSe>')->>'cents')::int = 34900 then 'oui' else 'NON' end
union all select 'Notes des guides contrôlées', case when pg_get_functiondef('public.guide_attach_nf(uuid,uuid,text,jsonb)'::regprocedure) like '%nfx_read%' and pg_get_functiondef('public.payout_nf_missing(uuid)'::regprocedure) like '%nf_check%' then 'oui' else 'NON' end
union all select 'Codes fiscaux bloquants', case when not exists (select 1 from fiscal_services where validated_at is not null and ctribnac is null) then 'oui' else 'NON' end;
