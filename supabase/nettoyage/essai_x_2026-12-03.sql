-- Supprime UNIQUEMENT l'inscription d'essai du 03/12/2026 (établissement « X », e-mail a@b.invalid), créée par erreur.
-- S'arrête sans rien changer si elle n'est pas unique, plus en attente, ou si elle a une visite ou un paiement.
do $$
declare u uuid; p uuid;
begin
  select id into strict u from auth.users where email = 'a@b.invalid' and created_at >= '2026-12-03' and raw_user_meta_data->>'partner_name' = 'X';
  select id into strict p from partners where manager_user = u and name = 'X' and status = 'pending' and manager_email = 'a@b.invalid';
  if (select count(*) from partners where manager_user = u) <> 1 then raise exception 'plusieurs établissements'; end if;
  if exists (select 1 from visits where partner_id = p) or exists (select 1 from payments where partner_id = p) then raise exception 'établissement utilisé'; end if;
  delete from alerts where partner_id = p;
  delete from signup_origins where kind = 'partner' and subject_id = p;
  delete from partners where id = p;
  delete from auth.users where id = u;
end $$;
insert into ledger (actor_kind, event, data) values ('system', 'test_signup_removed', jsonb_build_object('name', 'X', 'why', 'essai v175 parti par erreur'));
-- Résultat : 0 et 0.
select (select count(*) from auth.users where email = 'a@b.invalid') as comptes, (select count(*) from partners where manager_email = 'a@b.invalid') as etablissements;
