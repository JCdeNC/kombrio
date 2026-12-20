-- Kombrio · petit jeu de données pour les tests « copie jetable » (v252).
-- Ces tests (controle_pix, declarations, facturation, optimisation, origine_relances, simples, societe) ont été écrits
-- pour une copie de la vraie base : ils prennent « le premier établissement », « le premier guide », « le premier séjour ».
-- Sur une base vide, outils/essai-base.py pose ces données juste avant chacun d'eux, dans la même transaction, annulée à la fin.
-- On agit comme l'administrateur de test (créé par essai-base.py).
select set_config('request.jwt.claims', json_build_object('sub', (select id from profiles where role = 'admin' limit 1), 'role', 'authenticated')::text, true);
select set_config('request.jwt.claim.sub', (select id from profiles where role = 'admin' limit 1)::text, true);

insert into auth.users (id, instance_id, aud, role, email, raw_user_meta_data, email_confirmed_at, created_at, updated_at)
values ('00000000-0000-4000-8000-0000000e5501', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated',
        'guia.essai@kombrio.test', '{"role":"guide","name":"Guia Essai","city_id":"rio","cpf":"529.982.247-25","pix_key":"guia.essai@kombrio.test"}',
        now(), now(), now());
update guides set status = 'validated', verified_at = now(), pix_status = 'verified', photo_status = 'validated'
where id = '00000000-0000-4000-8000-0000000e5501';

insert into partners (id, city_id, type, name, token, manager_token, offer, commission_rate, manager_email, manager_name)
values ('00000000-0000-4000-8000-0000000e5502', 'rio', 'restaurant', 'Restaurante Essai', 'P-ESSAI1', 'G-ESSAI1', 'Um suco', 0.10,
        'gerente.essai@kombrio.test', 'Gerente Essai');

insert into stays (guide_id, client, people, start_day, end_day, token)
values ('00000000-0000-4000-8000-0000000e5501', 'Grupo Essai', 2, (now() at time zone 'America/Sao_Paulo')::date,
        (now() at time zone 'America/Sao_Paulo')::date + 2, 'C-ESSAI1');

-- Ces deux comptes jouent les inscrits d'avant le script 108 : pas d'origine enregistrée (la liste des origines reste celle du test).
delete from signup_origins where subject_id in ('00000000-0000-4000-8000-0000000e5501', '00000000-0000-4000-8000-0000000e5502');

-- Réglages saisis dans l'Admin en production (pas par un script) : société ouverte le 03/12/2026, au Simples.
update admin_settings set cnpj_opened_on = date '2026-12-03', tax_regime = 'simples' where id = 1;

-- On repart sans session : chaque test choisit lui-même qui agit (plusieurs vérifient d'abord qu'un non-admin est refusé).
select set_config('request.jwt.claims', '', true), set_config('request.jwt.claim.sub', '', true);
