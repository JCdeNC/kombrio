-- 145 · Compte guide de DÉMONSTRATION pour les vidéos (plan de communication, 10/12/2026).
-- Le compte guia.demo@kombrio.com.br est créé par JC dans Supabase › Authentication (mot de passe choisi par JC,
-- e-mail confirmé d'office) : l'inscription crée la fiche guide et l'active (code RIO-KG-… attribué).
-- Ici : nom fictif « Ana Souza » (celui de la démo), marqué COMPTE D'ESSAI (exclu des chiffres, de l'INSS, des
-- recommandations et des listes). Pas de CPF, pas de clé Pix, pas de Cadastur : aucun virement possible.
-- Relançable.

do $$
declare g guides;
begin
  select * into g from guides where lower(email) = 'guia.demo@kombrio.com.br';
  if not found then raise exception 'Compte guia.demo@kombrio.com.br introuvable : le créer d''abord dans Authentication'; end if;
  update guides set name = 'Ana Souza', badge_name = 'Ana Souza', is_test = true,
         status = case when status = 'pending' then 'validated' else status end
  where id = g.id;
  if not exists (select 1 from ledger where event = 'script_145_installed') then
    insert into ledger (actor_kind, event, data) values ('system', 'script_145_installed', jsonb_build_object('script', '145', 'guide', g.id));
  end if;
end $$;

-- Résultat : trois « oui » et le code du guide.
select 'Compte de démonstration marqué « test »' as controle,
       case when (select is_test from guides where lower(email) = 'guia.demo@kombrio.com.br') then 'oui' else 'NON' end as resultat
union all
select 'Actif (validé)', case when (select status from guides where lower(email) = 'guia.demo@kombrio.com.br') = 'validated' then 'oui' else 'NON' end
union all
select 'Ni CPF ni clé Pix (aucun virement possible)',
       case when (select cpf is null and pix_key is null from guides where lower(email) = 'guia.demo@kombrio.com.br') then 'oui' else 'NON' end
union all
select 'Code', (select coalesce(code, '—') from guides where lower(email) = 'guia.demo@kombrio.com.br');
