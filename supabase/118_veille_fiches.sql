-- Script 118 (v194) · Veille : une fiche « irréprochable » par nouvelle.
-- Copie du texte officiel le jour où on le lit (date + empreinte SHA-256), résumé, « Kombrio est-il concerné ? » et pourquoi,
-- pièce qui le prouve, ce qui change, validation du fondateur. Le journal des fiches ne peut plus être modifié ni effacé.
-- Rien ne change dans les formalités sans validation ; les échéances passent toujours par les brouillons de règles (script 116).

-- 1. Colonnes ------------------------------------------------------------------------------------------------------------------------------
alter table watch_items add column if not exists snap_text text, add column if not exists snap_hash text, add column if not exists snap_at timestamptz, add column if not exists snap_note text,
  add column if not exists summary text, add column if not exists impact text, add column if not exists why text, add column if not exists proof text, add column if not exists change text,
  add column if not exists analysed_at timestamptz, add column if not exists analysed_by text, add column if not exists validated_at timestamptz;
do $$ begin alter table watch_items add constraint watch_items_impact check (impact in ('yes', 'no', 'check')); exception when duplicate_object then null; end $$;
alter table watch_requests add column if not exists item_id bigint references watch_items;

-- 2. Journal intouchable ---------------------------------------------------------------------------------------------------------------------
create or replace function public.watch_events_readonly() returns trigger language plpgsql as $$
begin raise exception 'journal de la veille : ni modification ni effacement'; end $$;
drop trigger if exists watch_events_no_change on watch_events;
create trigger watch_events_no_change before update or delete on watch_events for each row execute function public.watch_events_readonly();

-- 3. Copie du texte officiel -------------------------------------------------------------------------------------------------------------
-- Une demande par nouvelle et par jour, tant que la copie manque. La copie n'est prise qu'une fois : c'est le texte du jour où on l'a lu.
create or replace function public.watch_snap_fetch() returns int
language plpgsql security definer set search_path = public as $$
declare w record; n int := 0;
begin
  for w in select i.id, i.url, s.plain from watch_items i join watch_sources s on s.code = i.source
      where i.status in ('new', 'reading', 'hold') and i.snap_at is null and i.url ~ '^https?://'
        and not exists (select 1 from watch_requests r where r.item_id = i.id and (r.done_at is null or r.at > now() - interval '20 hours'))
      order by i.id limit 15 loop
    insert into watch_requests (id, item_id, url) values (net.http_get(url := w.url, headers := case when w.plain then '{}'::jsonb else '{"User-Agent":"Mozilla/5.0 (compatible; veille-publica/1.0)"}'::jsonb end, timeout_milliseconds := 40000), w.id, w.url);
    n := n + 1;
  end loop;
  return n;
end $$;

create or replace function public.watch_snap_store(p_req bigint, p_item bigint, p_url text, p_html text) returns boolean
language plpgsql security definer set search_path = public as $$
declare i int; j int; body text; h text;
begin
  i := position('id="content"' in p_html); if i = 0 then i := position('<main' in p_html); end if; if i = 0 then i := position('id="content-core"' in p_html); end if;
  body := case when i > 0 then substr(p_html, i) else p_html end; if i > 0 then body := substr(body, position('>' in body) + 1); end if; j := position('<footer' in body); if j > 0 then body := left(body, j - 1); end if;
  body := left(watch_text(body), 60000);
  if length(body) < 200 then
    update watch_items set snap_note = 'conteúdo vazio' where id = p_item; update watch_requests set done_at = now(), result = 'conteúdo vazio' where id = p_req; return false;
  end if;
  h := encode(sha256(convert_to(body, 'UTF8')), 'hex');
  update watch_items set snap_text = body, snap_hash = h, snap_at = now(), snap_note = null where id = p_item and snap_at is null;
  if found then insert into watch_events (item_id, event, data) values (p_item, 'snapshot', jsonb_build_object('by', 'veille', 'hash', h, 'length', length(body), 'url', p_url)); end if;
  update watch_requests set done_at = now(), result = 'ok' where id = p_req;
  return true;
end $$;

create or replace function pg_temp.patch(f text, a text, b text) returns void language plpgsql as $$
declare s text := pg_get_functiondef(f::regprocedure);
begin
  if position(b in s) > 0 then return; end if;
  if position(a in s) = 0 then raise exception 'patch % : texte attendu absent', f; end if;
  execute replace(s, a, b);
end $$;
-- La collecte range les copies ; une copie refusée laisse une note sur la fiche.
select pg_temp.patch('public.watch_collect()', '    if q.agenda_kind is not null then
      i := position(''id="content-core"''', '    if q.item_id is not null then perform watch_snap_store(q.id, q.item_id, q.url, q.content); continue; end if;   -- v194 : copie du texte
    if q.agenda_kind is not null then
      i := position(''id="content-core"''');
select pg_temp.patch('public.watch_collect()', '      if q.agenda_kind is not null then update watch_agenda set checked_at', '      if q.item_id is not null then update watch_items set snap_note = e where id = q.item_id and snap_at is null; end if;
      if q.agenda_kind is not null then update watch_agenda set checked_at');
select pg_temp.patch('public.watch_collect()', 'update watch_requests set done_at = now(), result = ''sem resposta'' where id = q.id;', 'update watch_requests set done_at = now(), result = ''sem resposta'' where id = q.id;
      if q.item_id is not null then update watch_items set snap_note = ''sem resposta'' where id = q.item_id and snap_at is null; end if;');
select pg_temp.patch('public.admin_watch_run(text)', '''n'', watch_fetch(false));', '''n'', watch_fetch(false) + watch_snap_fetch());');
-- Les fiches et leur historique (sans le texte copié, lu à la demande).
select pg_temp.patch('public.admin_watch()', 'to_jsonb(i) || jsonb_build_object(''name'', s.name)', '(to_jsonb(i) - ''snap_text'') || jsonb_build_object(''name'', s.name, ''snap_len'', length(i.snap_text), ''events'', (select coalesce(jsonb_agg(jsonb_build_object(''at'', e.at, ''event'', e.event, ''by'', e.data->>''by'') order by e.id), ''[]''::jsonb) from watch_events e where e.item_id = i.id))');

-- 4. Analyse : proposée par Claude (éditeur SQL seulement) ou écrite par le fondateur ; chaque version reste au journal ----------------------
create or replace function public.watch_analyse_(p_id bigint, p jsonb, p_by text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare i watch_items; s text := nullif(left(trim(coalesce(p->>'summary', '')), 2000), ''); im text := p->>'impact'; wy text := nullif(left(trim(coalesce(p->>'why', '')), 1000), '');
  pr text := nullif(left(trim(coalesce(p->>'proof', '')), 300), ''); ch text := nullif(left(trim(coalesce(p->>'change', '')), 1000), '');
begin
  select * into i from watch_items where id = p_id for update;
  if i.id is null or i.status = 'base' then return jsonb_build_object('ok', false, 'reason', 'values'); end if;
  if i.status in ('done', 'ignored', 'auto') then return jsonb_build_object('ok', false, 'reason', 'closed'); end if;
  if length(coalesce(s, '')) < 20 or im is null or im not in ('yes', 'no', 'check') or length(coalesce(wy, '')) < 5 then return jsonb_build_object('ok', false, 'reason', 'analysis'); end if;
  update watch_items set summary = s, impact = im, why = wy, proof = pr, change = ch, analysed_at = now(), analysed_by = p_by, validated_at = null,
    status = case when status = 'new' then 'reading' else status end where id = i.id;
  insert into watch_events (item_id, event, data) values (i.id, 'analysis', jsonb_strip_nulls(jsonb_build_object('by', p_by, 'summary', s, 'impact', im, 'why', wy, 'proof', pr, 'change', ch, 'snap_hash', i.snap_hash)));
  return jsonb_build_object('ok', true);
end $$;
create or replace function public.watch_propose(p_id bigint, p_summary text, p_impact text, p_why text, p_proof text default null, p_change text default null) returns jsonb
language sql security definer set search_path = public as $$
  select watch_analyse_(p_id, jsonb_build_object('summary', p_summary, 'impact', p_impact, 'why', p_why, 'proof', p_proof, 'change', p_change), 'Claude') $$;
create or replace function public.admin_watch_analyse(p_id bigint, p jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
begin
  if not is_admin() then raise exception 'réservé à l''administrateur'; end if;
  return watch_analyse_(p_id, p, 'admin');
end $$;

-- 5. Décisions : « Je valide » exige une analyse conclue et la copie du texte (ou une note qui dit pourquoi elle manque) --------------------
create or replace function public.admin_watch_item(p_id bigint, p_action text, p_kinds text[], p_rule text, p_note text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare i watch_items; nt text := nullif(left(trim(coalesce(p_note, '')), 400), ''); ks text[]; st text; ev jsonb;
begin
  if not is_admin() then raise exception 'réservé à l''administrateur'; end if;
  select * into i from watch_items where id = p_id for update;
  if i.id is null then return jsonb_build_object('ok', false, 'reason', 'values'); end if;
  ks := coalesce((select array_agg(distinct x) from unnest(p_kinds) x where x in ('pgdas', 'defis', 'esocial', 'dctfweb', 'darf', 'reinf', 'nfse', 'outros')), i.kinds);
  st := case p_action when 'read' then 'reading' when 'hold' then 'hold' when 'release' then 'reading' when 'done' then 'done' when 'validate' then 'done' when 'ignore' then 'ignored' when 'reopen' then 'new' end;
  if st is null or i.status = 'base' then return jsonb_build_object('ok', false, 'reason', 'values'); end if;
  if p_action in ('hold', 'release', 'done', 'ignore') and length(coalesce(nt, '')) < 3 then return jsonb_build_object('ok', false, 'reason', 'note'); end if;
  if i.status = 'hold' and p_action not in ('release', 'hold') then return jsonb_build_object('ok', false, 'reason', 'held'); end if;
  if p_action = 'hold' and not ks && array['pgdas', 'defis', 'esocial', 'dctfweb', 'darf'] then return jsonb_build_object('ok', false, 'reason', 'kinds'); end if;
  if p_action = 'validate' then
    if i.status not in ('new', 'reading') then return jsonb_build_object('ok', false, 'reason', 'values'); end if;
    if i.summary is null then return jsonb_build_object('ok', false, 'reason', 'analysis'); end if;
    if i.impact = 'check' then return jsonb_build_object('ok', false, 'reason', 'check'); end if;
    if i.impact = 'yes' and i.change is null then return jsonb_build_object('ok', false, 'reason', 'change'); end if;
    if i.snap_at is null and length(coalesce(nt, '')) < 3 then return jsonb_build_object('ok', false, 'reason', 'snap'); end if;
  end if;
  if nullif(p_rule, '') is not null then
    if not exists (select 1 from fiscal_rules where code = p_rule) then return jsonb_build_object('ok', false, 'reason', 'values'); end if;
    update fiscal_rules set state = 'to_read', note = left('Veille : ' || i.title || ' · ' || i.url, 400) where code = p_rule;
  end if;
  update watch_items set status = st, kinds = ks, rule_code = coalesce(nullif(p_rule, ''), rule_code), note = coalesce(nt, note), decided_at = now(),
    validated_at = case when p_action = 'validate' then now() when p_action = 'reopen' then null else validated_at end where id = i.id;
  -- La validation garde au journal la fiche entière telle qu'elle était validée.
  ev := jsonb_strip_nulls(jsonb_build_object('by', 'admin', 'note', nt, 'kinds', to_jsonb(ks), 'rule', nullif(p_rule, '')) || case when p_action = 'validate' then jsonb_build_object('summary', i.summary, 'impact', i.impact, 'why', i.why, 'proof', i.proof, 'change', i.change, 'snap_hash', i.snap_hash, 'snap_at', i.snap_at, 'analysed_by', i.analysed_by, 'url', i.url, 'title', i.title) else '{}'::jsonb end);
  insert into watch_events (item_id, event, data) values (i.id, p_action, jsonb_strip_nulls(ev));
  perform log_event('admin', 'watch_' || p_action, null, null, null, jsonb_build_object('item', i.id, 'title', i.title, 'note', nt, 'kinds', to_jsonb(ks)));
  return jsonb_build_object('ok', true);
end $$;

-- 6. Lecture de la copie et dossier de contrôle -----------------------------------------------------------------------------------------
create or replace function public.admin_watch_snap(p_id bigint) returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
  if not is_admin() then raise exception 'réservé à l''administrateur'; end if;
  return (select jsonb_build_object('text', snap_text, 'hash', snap_hash, 'at', snap_at, 'url', url) from watch_items where id = p_id);
end $$;
create or replace function public.admin_watch_dossier(p_from date, p_to date) returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
  if not is_admin() then raise exception 'réservé à l''administrateur'; end if;
  return jsonb_build_object('from', p_from, 'to', p_to, 'made', now(), 'items', (select coalesce(jsonb_agg((to_jsonb(i) - 'snap_text') || jsonb_build_object('name', s.name, 'snap_len', length(i.snap_text),
      'events', (select coalesce(jsonb_agg(jsonb_build_object('at', e.at, 'event', e.event, 'data', e.data) order by e.id), '[]'::jsonb) from watch_events e where e.item_id = i.id)) order by i.seen_at, i.id), '[]'::jsonb)
    from watch_items i join watch_sources s on s.code = i.source
    where i.status in ('new', 'reading', 'hold', 'done', 'ignored') and ct_day(i.seen_at) between coalesce(p_from, '2000-01-01') and coalesce(p_to, '2999-12-31')));
end $$;

-- 7. Droits et tâche du matin -------------------------------------------------------------------------------------------------------------
revoke execute on function public.watch_snap_fetch(), public.watch_snap_store(bigint, bigint, text, text), public.watch_analyse_(bigint, jsonb, text), public.watch_propose(bigint, text, text, text, text, text), public.watch_events_readonly() from public, anon, authenticated;
do $$ declare x text; begin
  foreach x in array array['admin_watch_analyse(bigint, jsonb)', 'admin_watch_snap(bigint)', 'admin_watch_dossier(date, date)', 'admin_watch_item(bigint, text, text[], text, text)'] loop
    execute 'revoke execute on function public.' || x || ' from public, anon'; execute 'grant execute on function public.' || x || ' to authenticated';
  end loop;
end $$;
do $$ begin
  perform cron.unschedule(jobid) from cron.job where jobname = 'kombrio_veille_3';
  perform cron.schedule('kombrio_veille_3', '22 9 * * 1-5', 'select public.watch_fetch(true); select public.watch_snap_fetch()');   -- 6 h 22 à Rio : sources ratées + copies
exception when others then raise notice 'cron : %', sqlerrm; end $$;
insert into ledger (actor_kind, event, data) select 'system', 'v194_installed', jsonb_build_object('script', '118') where not exists (select 1 from ledger where event = 'v194_installed');
-- Copies des nouvelles déjà présentes : demandées tout de suite, rangées au prochain passage (ou au bouton « Relancer »).
select watch_snap_fetch() as copies_demandees;
