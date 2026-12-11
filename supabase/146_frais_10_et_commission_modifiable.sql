-- 146 · Politique tarifaire avant le lancement (décision de JC, 11/12/2026) :
--   1. Guide présent : Kombrio prend 10 % de la commission (au lieu de 5 %). Commission 100 R$ → l'établissement verse 110 R$.
--      Les frais suivent toujours la commission FINALE (déjà le cas : calcul à partir de declared_cents).
--   2. La commission proposée vient des réglages, mais rien n'est figé :
--      - le GÉRANT peut la monter ou la baisser à chaque passage, motif obligatoire dès qu'elle change ;
--      - la CAISSE ne la change pas, sauf si le gérant l'autorise dans ses réglages, et alors seulement à la BAISSE (motif obligatoire).
--   3. Le guide voit le montant prévu, le montant final et le motif (écran du guide, v228).
-- Retouches ciblées : refus si le texte attendu n'est pas là ; relançable.

create or replace function pg_temp.patch(f text, a text, b text) returns void language plpgsql as $$
declare s text := pg_get_functiondef(f::regprocedure);
begin
  if position(b in s) > 0 then return; end if;
  if position(a in s) = 0 then raise exception 'patch % : texte attendu absent', f; end if;
  execute replace(s, a, b);
end $$;

-- 1. Frais du guide présent : 10 % ---------------------------------------------------------------
alter table admin_settings alter column mode2_fee_rate set default 0.10;
do $$
declare old_rate numeric; r record; src text; n int := 0;
begin
  select mode2_fee_rate into old_rate from admin_settings where id = 1;
  if old_rate is distinct from 0.10 then
    update admin_settings set mode2_fee_rate = 0.10, updated_at = now() where id = 1;
    insert into ledger (actor_kind, event, data)
    values ('system', 'mode2_fee_defaults_set', jsonb_build_object('from_rate', old_rate, 'rate', 0.10, 'script', '146'));
  end if;
  -- Valeur de secours dans les fonctions (si le réglage était vide) : 0,05 → 0,10.
  for r in select p.oid from pg_proc p join pg_namespace s on s.oid = p.pronamespace
           where s.nspname = 'public' and p.prokind = 'f' and pg_get_functiondef(p.oid) like '%coalesce(s.mode2_fee_rate, 0.05)%' loop
    src := pg_get_functiondef(r.oid);
    execute replace(src, 'coalesce(s.mode2_fee_rate, 0.05)', 'coalesce(s.mode2_fee_rate, 0.10)');
    n := n + 1;
  end loop;
  raise notice '146 : % fonction(s) avec la valeur de secours 10 %%', n;
end $$;

-- 1 bis. Campagnes des établissements (prime aux guides) : mêmes frais de 10 %.
do $$
declare old_rate numeric;
begin
  select campaign_fee_rate into old_rate from referral_settings where id = 1;
  if old_rate is distinct from 0.10 then
    update referral_settings set campaign_fee_rate = 0.10 where id = 1;
    insert into ledger (actor_kind, event, data)
    values ('system', 'campaign_fee_set', jsonb_build_object('from_rate', old_rate, 'rate', 0.10, 'script', '146'));
  end if;
end $$;
select pg_temp.patch('public.campaign_create(text,text,date,date,integer,bigint)',
  'from referral_settings where id = 1), 0.05))',
  'from referral_settings where id = 1), 0.10))');

-- 2. Réglage du gérant : la caisse peut baisser la commission (non par défaut) -------------------
alter table partners add column if not exists staff_can_lower boolean not null default false;

create or replace function public.partner_set_staff_lower(p_manager_token text, p_on boolean) returns boolean
language plpgsql security definer set search_path = public as $$
declare pid uuid;
begin
  update partners set staff_can_lower = coalesce(p_on, false)
  where p_manager_token is not null and manager_token = p_manager_token returning id into pid;
  if pid is null then return false; end if;
  perform log_event('manager', 'staff_lower_' || case when p_on then 'on' else 'off' end, null, null, null, jsonb_build_object('partner', pid));
  return true;
end $$;
revoke execute on function public.partner_set_staff_lower(text, boolean) from public;
grant execute on function public.partner_set_staff_lower(text, boolean) to anon, authenticated;

-- 3. Saisie d'un passage : le gérant monte ou baisse ; la caisse baisse seulement si autorisée ----
select pg_temp.patch('public.declare_visit(text,uuid,bigint,bigint,boolean,text,text,text)',
  'com := case when kind = ''staff'' then calc else coalesce(p_commission_cents, calc) end;',
  'com := case when kind = ''staff'' and not (p.staff_can_lower and p_commission_cents is not null and p_commission_cents <= calc) then calc
              else coalesce(p_commission_cents, calc) end;   -- 146 : la caisse baisse seulement si le gérant l''autorise');
select pg_temp.patch('public.declare_visit(text,uuid,bigint,bigint,boolean,text,text,text)',
  'if com < 0 or com > calc then return jsonb_build_object(''ok'', false, ''reason'', ''commission''); end if;',
  'if com < 0 or com > 100000000 or (kind <> ''manager'' and com > calc) then return jsonb_build_object(''ok'', false, ''reason'', ''commission''); end if;   -- 146 : seul le gérant monte');
select pg_temp.patch('public.declare_visit(text,uuid,bigint,bigint,boolean,text,text,text)',
  'if com < calc and length(trim(coalesce(p_note, ''''))) < 3 then',
  'if com <> calc /* 146 : motif dès que le montant change */ and length(trim(coalesce(p_note, ''''))) < 3 then');

insert into ledger (actor_kind, event, data) select 'system', 'script_146_installed', jsonb_build_object('script', '146')
  where not exists (select 1 from ledger where event = 'script_146_installed');

-- Résultat : cinq « oui ».
select 'Frais guide présent à 10 %' as controle,
       case when exists (select 1 from admin_settings where id = 1 and mode2_fee_rate = 0.10) then 'oui' else 'NON' end as resultat
union all
select 'Plus de valeur de secours à 5 %',
       case when not exists (select 1 from pg_proc p join pg_namespace s on s.oid = p.pronamespace
                             where s.nspname = 'public' and p.prokind = 'f' and pg_get_functiondef(p.oid) like '%coalesce(s.mode2_fee_rate, 0.05)%') then 'oui' else 'NON' end
union all
select 'Campagnes à 10 %',
       case when exists (select 1 from referral_settings where id = 1 and campaign_fee_rate = 0.10)
             and pg_get_functiondef('public.campaign_create(text,text,date,date,integer,bigint)'::regprocedure) not like '%), 0.05))%' then 'oui' else 'NON' end
union all
select 'Réglage « la caisse peut baisser » (non par défaut)',
       case when exists (select 1 from information_schema.columns where table_name = 'partners' and column_name = 'staff_can_lower' and column_default = 'false')
             and not exists (select 1 from partners where staff_can_lower) then 'oui' else 'NON' end
union all
select 'Saisie : le gérant monte ou baisse, motif dès que ça change',
       case when pg_get_functiondef('public.declare_visit(text,uuid,bigint,bigint,boolean,text,text,text)'::regprocedure) like '%seul le gérant monte%'
             and pg_get_functiondef('public.declare_visit(text,uuid,bigint,bigint,boolean,text,text,text)'::regprocedure) like '%motif dès que le montant change%'
             and pg_get_functiondef('public.declare_visit(text,uuid,bigint,bigint,boolean,text,text,text)'::regprocedure) like '%la caisse baisse seulement%' then 'oui' else 'NON' end;
