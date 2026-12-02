-- Kombrio · script 093 (02/12/2026, v159, décision de JC) : RÈGLE UNIQUE.
-- Qui est présent touche 100 % et l'établissement ajoute 5 % ; qui n'est pas présent laisse 20 %.
-- Rejouable sans danger. À lancer après le 092.
--   - valeur générale : 5 % ; le plafond mensuel n'est pas modifié ;
--   - guide présent dans un groupe d'agence ou de Tour Company : 100 % aussi, + 5 % ; l'agence et la TC restent à 80/20 ;
--   - client venu avec son QR code : rien ne change (80/20, le partenaire ne paie pas plus) ;
--   - l'établissement règle SA commission ; le taux de frais Kombrio est le même pour tous : plus de taux propre ;
--   - le plafond propre facultatif et les frais des passages déjà déclarés ne changent pas.

alter table admin_settings alter column mode2_fee_rate set default 0.05;
do $$ declare old_rate numeric; begin
  select mode2_fee_rate into old_rate from admin_settings where id = 1;
  if old_rate is distinct from 0.05 then
    update admin_settings set mode2_fee_rate = 0.05, updated_at = now() where id = 1;
    insert into ledger (actor_kind, event, data)
    values ('system', 'mode2_fee_defaults_set', jsonb_build_object('from_rate', old_rate, 'rate', 0.05, 'script', '093'));
  end if;
end $$;

-- Plus de taux propre : valeurs effacées (gardées dans le journal), et le calcul ne lit plus que la valeur générale
insert into ledger (actor_kind, event, data)
select 'system', 'mode2_fee_own_rates_removed', jsonb_agg(jsonb_build_object('partner', id, 'name', name, 'rate', mode2_fee_rate))
from partners where mode2_fee_rate is not null having count(*) > 0;
update partners set mode2_fee_rate = null where mode2_fee_rate is not null;

do $$ declare f regprocedure; src text; begin
  foreach f in array array['public.partner_mode2_terms(uuid)'::regprocedure,
                           'public.mode2_fee(uuid, uuid, bigint, timestamptz)'::regprocedure] loop
    src := pg_get_functiondef(f);
    if src not like '%coalesce(s.mode2_fee_rate, 0.05)%' and src not like '%coalesce(p.mode2_fee_rate, s.mode2_fee_rate, 0.03)%' then
      raise exception 'texte attendu introuvable dans %, script arrêté', f;
    end if;
    src := replace(src, 'coalesce(p.mode2_fee_rate, s.mode2_fee_rate, 0.03)', 'coalesce(s.mode2_fee_rate, 0.05)');
    src := replace(src, 'coalesce(s.mode2_fee_rate, 0.03)', 'coalesce(s.mode2_fee_rate, 0.05)');
    src := replace(src, 'p.mode2_fee_rate is not null', 'false');
    execute src;
  end loop;
end $$;

-- Groupes d'agence et de Tour Company --------------------------------------------------------------------------------------
-- 1. L'agence et la TC ne passent jamais en « guide présent » (même si leur code est scanné).
do $$ declare src text; anchor text := 'if new.guide_present and new.mode = 1 and'; begin
  src := pg_get_functiondef('public.visit_mode_fee()'::regprocedure);
  if src like '%v159%' then return; end if;
  if src not like '%' || anchor || '%' then raise exception 'visit_mode_fee : texte attendu introuvable, script arrêté'; end if;
  execute replace(src, anchor, 'if new.actor_role in (''tc'', ''agency'') then new.mode := 1; new.fee_cents := 0; new.fee_rate := null; return new; end if;   -- v159
  ' || anchor);
end $$;

-- 2. Ligne fille du guide : présent (badge scanné ici dans l'heure) → mode 2 ; sinon mode 1, part habituelle.
do $$ declare src text; a1 text := 'status = case when calc > 0 then ''declared'' else ''cancelled'' end, status_note = null'; begin
  src := pg_get_functiondef('public.sync_child_visit(visits,uuid,text,numeric)'::regprocedure);
  if src like '%v159%' then return; end if;
  if src not like '%' || a1 || '%' or src not like '%declare c visits; calc bigint;%' then
    raise exception 'sync_child_visit : texte attendu introuvable, script arrêté'; end if;
  src := replace(src, 'declare c visits; calc bigint;', 'declare c visits; calc bigint; pres boolean;');
  src := replace(src, '  c.people_served := par.people_served;', '  -- v159 : guide présent dans le groupe
  pres := p_role = ''guide'' and (c.guide_present or exists (select 1 from guide_presences gp
    where gp.guide_id = p_actor and gp.partner_id = par.partner_id
      and gp.at between par.at - interval ''60 minutes'' and coalesce(par.declared_at, now()) + interval ''60 minutes''));
  c.people_served := par.people_served;');
  src := replace(src, a1, a1 || ',
         guide_present = pres, mode = case when pres then 2 else 1 end');
  if src not like '%pres := p_role%' or src not like '%guide_present = pres%' then raise exception 'sync_child_visit : remplacement incomplet'; end if;
  execute src;
end $$;

-- 3. Badge scanné APRÈS la saisie de l'addition : la ligne du guide suit (tant que rien n'est payé).
create or replace function public.presence_group_sync() returns trigger
language plpgsql security definer set search_path = public as $$
declare v visits; p partners;
begin
  for v in select m.* from visits m join guides o on o.id = m.guide_id and o.actor_kind in ('tc', 'agency')
             join stay_links l on l.stay_id = m.stay_id and l.role = 'guide' and l.actor_id = new.guide_id
           where m.partner_id = new.partner_id and m.parent_visit_id is null and m.payment_id is null
             and m.status = 'declared' and coalesce(m.invoice_cents, 0) > 0
             and new.at between m.at - interval '60 minutes' and coalesce(m.declared_at, m.at) + interval '60 minutes'
             and not exists (select 1 from visits k where k.parent_visit_id = m.id and k.actor_role = 'guide' and k.payment_id is not null)
           for update of m loop
    -- Un autre guide de ce groupe est déjà reconnu présent : il garde la commission.
    continue when exists (select 1 from visits k where k.parent_visit_id = v.id and k.actor_role = 'guide' and k.guide_id <> new.guide_id
                            and k.guide_present and k.status in ('declared', 'zero'));
    select * into p from partners where id = v.partner_id;
    perform sync_child_visit(v, new.guide_id, 'guide', p.commission_rate);
    update visits set status = 'cancelled', status_note = 'guide_changed'
    where parent_visit_id = v.id and actor_role = 'guide' and guide_id <> new.guide_id and payment_id is null and status in ('declared', 'zero');
  end loop;
  return new;
end $$;
revoke execute on function public.presence_group_sync() from public, anon, authenticated;
drop trigger if exists presence_group_sync on guide_presences;
create trigger presence_group_sync after insert on guide_presences for each row execute function public.presence_group_sync();

-- 4. À la caisse : QR du groupe + badge (ou code) d'un guide rattaché à ce groupe = accepté (avant : refusé, « autre guide »).
create or replace function public.group_guide_ok(p_stay uuid, p_guide uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from stay_links l join stays s on s.id = l.stay_id join guides o on o.id = s.guide_id and o.actor_kind in ('tc', 'agency')
                 where l.stay_id = p_stay and l.role = 'guide' and l.actor_id = p_guide)
$$;
revoke execute on function public.group_guide_ok(uuid, uuid) from public, anon, authenticated;

do $$ declare src text; a1 text := 'if gr.guide_id is not null and s.guide_id <> gr.guide_id then';
  a2 text := 'perform pg_advisory_xact_lock(hashtext(s.id::text || p.id::text));'; begin
  src := pg_get_functiondef('public.record_bill(text,text,text,bigint,integer,text,text,text,bigint)'::regprocedure);
  if src not like '%v159%' then
    if src not like '%' || a1 || '%' or src not like '%' || a2 || '%' then raise exception 'record_bill : texte attendu introuvable, script arrêté'; end if;
    src := replace(src, a1, 'if gr.guide_id is not null and s.guide_id <> gr.guide_id and not group_guide_ok(s.id, gr.guide_id) then');
    src := replace(src, a2, a2 || '
    if gr.guide_id is not null and s.guide_id <> gr.guide_id then   -- v159 : guide rattaché au groupe, présent
      insert into guide_presences (guide_id, partner_id, visits) values (gr.guide_id, p.id, 1);
      gr.guide_id := null;
    end if;');
    execute src;
  end if;
  a1 := 'if gr.guide_id <> v.guide_id or'; a2 := 'update visits set guide_present = true, mode = 2 where id = v.id returning * into v;';
  src := pg_get_functiondef('public.set_visit_guide(text,uuid,text)'::regprocedure);
  if src not like '%v159%' then
    if src not like '%' || a1 || '%' or src not like '%' || a2 || '%' then raise exception 'set_visit_guide : texte attendu introuvable, script arrêté'; end if;
    src := replace(src, a1, 'if (gr.guide_id <> v.guide_id and not group_guide_ok(v.stay_id, gr.guide_id)) or');
    src := replace(src, a2, 'if gr.guide_id <> v.guide_id then   -- v159 : guide rattaché au groupe, présent
    insert into guide_presences (guide_id, partner_id, visits) values (gr.guide_id, a.partner_id, 1);
    perform log_event(a.kind, ''visit_guide_set'', v.id, null, null, jsonb_build_object(''mode'', 2, ''group_guide'', gr.guide_id, ''staff'', a.staff_id));
    return jsonb_build_object(''ok'', true, ''mode'', 2);
  end if;
  ' || a2);
    execute src;
  end if;
end $$;

insert into ledger (actor_kind, event, data) select 'system', 'v159_installed', jsonb_build_object('script', '093')
where not exists (select 1 from ledger where event = 'v159_installed');

-- Résultat : les cinq lignes doivent dire « oui ».
select 'Frais à 5 % pour tous' as controle,
       case when exists (select 1 from admin_settings where id = 1 and mode2_fee_rate = 0.05) then 'oui' else 'NON' end as resultat
union all
select 'Plus aucun taux propre',
       case when not exists (select 1 from partners where mode2_fee_rate is not null) then 'oui' else 'NON' end
union all
select 'Calcul sur le taux unique',
       case when pg_get_functiondef('public.mode2_fee(uuid, uuid, bigint, timestamptz)'::regprocedure) not like '%p.mode2_fee_rate%'
             and pg_get_functiondef('public.partner_mode2_terms(uuid)'::regprocedure) not like '%p.mode2_fee_rate%' then 'oui' else 'NON' end
union all
select 'Guide présent dans un groupe : 100 %',
       case when pg_get_functiondef('public.sync_child_visit(visits,uuid,text,numeric)'::regprocedure) like '%guide_present = pres%'
             and exists (select 1 from pg_trigger where tgname = 'presence_group_sync') then 'oui' else 'NON' end
union all
select 'Badge du guide accepté avec le QR du groupe',
       case when pg_get_functiondef('public.record_bill(text,text,text,bigint,integer,text,text,text,bigint)'::regprocedure) like '%group_guide_ok%'
             and pg_get_functiondef('public.set_visit_guide(text,uuid,text)'::regprocedure) like '%group_guide_ok%' then 'oui' else 'NON' end;
