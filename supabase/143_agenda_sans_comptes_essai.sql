-- 143 · Agenda de l'Admin : l'INSS des guides ignore les comptes d'essai (suite du script 142).
-- Avant : le tableau de bord rappelait « INSS guides 2026-11 : eSocial (1 partenaire(s)) » à cause de Frankresto (compte d'essai).
-- Une seule fonction corrigée, agenda_items : le tableau de bord, le rappel e-mail (agenda_reminder) et les rappels
-- fiscaux (fiscal_reminder) s'en servent tous. Retouche ciblée : refus si le texte attendu n'est pas là ; relançable.

create or replace function pg_temp.patch(f text, a text, b text) returns void language plpgsql as $$
declare s text := pg_get_functiondef(f::regprocedure);
begin
  if position(b in s) > 0 then return; end if;
  if position(a in s) = 0 then raise exception 'patch % : texte attendu absent', f; end if;
  execute replace(s, a, b);
end $$;

-- 1. Partenaires à déclarer : sans les comptes d'essai.
select pg_temp.patch('public.agenda_items(date,date)',
  'where l.tax_kind = ''cpf'' and p.status = ''paid'' and date_trunc(''month'', p.paid_at at time zone c.timezone)::date = comp',
  'where l.tax_kind = ''cpf'' and p.status = ''paid'' and not coalesce(pa.is_test, false) /* 143 */ and date_trunc(''month'', p.paid_at at time zone c.timezone)::date = comp');

-- 2. Déclarations déjà faites : sans celles des comptes d'essai.
select pg_temp.patch('public.agenda_items(date,date)',
  'from inss_declarations where month = comp',
  'from inss_declarations d0 where month = comp and not exists (select 1 from partners x0 where x0.id = d0.partner_id and x0.is_test) /* 143 */');

insert into ledger (actor_kind, event, data) select 'system', 'script_143_installed', jsonb_build_object('script', '143')
  where not exists (select 1 from ledger where event = 'script_143_installed');

-- Résultat : deux « oui ».
with t as (select (now() at time zone 'America/Sao_Paulo')::date as d),
     it as (select e from t, jsonb_array_elements(agenda_items(t.d, t.d)) e where e->>'kind' in ('inss_dctf', 'inss_darf'))
select 'Retouche installée' as controle,
       case when pg_get_functiondef('public.agenda_items(date,date)'::regprocedure) like '%is_test, false) /* 143 */%'
             and pg_get_functiondef('public.agenda_items(date,date)'::regprocedure) like '%x0.is_test) /* 143 */%' then 'oui' else 'NON' end as resultat
union all
select 'Plus de rappel INSS à faire pour un compte d''essai',
       case when not exists (select 1 from it where e->>'status' in ('late', 'soon', 'todo')) then 'oui' else 'NON' end;
