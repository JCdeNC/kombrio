-- 147 · Ouverture tout de suite (décision de JC, 11/12/2026 : « oublie la date du 21/12, tout prêt maintenant »).
--   1. Conditions G-3 et P-3 en vigueur dès aujourd'hui : mêmes textes que ceux du 21/12 (script 106), datés du 11/12/2026.
--      L'app (v229) demande l'acceptation de ces versions à la prochaine connexion.
--   2. Offres ouvertes (Essencial / Profissional / Business), 30 jours gratuits ouverts, suivi des retards actif, à partir d'aujourd'hui.
-- Relançable sans effet de bord.

insert into terms_texts (kind, version, body, sha256)
select kind, replace(version, '21/12/2026', '11/12/2026'), body, ''
from terms_texts where (kind, version) in (('guide', 'G-3 · 21/12/2026'), ('partner', 'P-3 · 21/12/2026'))
on conflict (kind, version) do nothing;

do $$
declare d date := (now() at time zone 'America/Sao_Paulo')::date; s admin_settings;
begin
  select * into s from admin_settings where id = 1;
  update admin_settings set
    plans_open = true,
    trial_open = true, trial_from = coalesce(trial_from, d),
    late_open = true, late_from = coalesce(late_from, d),
    updated_at = now()
  where id = 1;
  insert into ledger (actor_kind, event, data)
  values ('system', 'launch_opened', jsonb_build_object('script', '147', 'day', d,
    'before', jsonb_build_object('plans_open', s.plans_open, 'trial_open', s.trial_open, 'late_open', s.late_open)));
end $$;

insert into ledger (actor_kind, event, data) select 'system', 'script_147_installed', jsonb_build_object('script', '147')
  where not exists (select 1 from ledger where event = 'script_147_installed');

-- Résultat : trois « oui ».
select 'Conditions G-3 et P-3 datées du 11/12/2026' as controle,
       case when (select count(*) from terms_texts t join terms_texts o on o.kind = t.kind and o.body = t.body
                  where t.version in ('G-3 · 11/12/2026', 'P-3 · 11/12/2026') and o.version in ('G-3 · 21/12/2026', 'P-3 · 21/12/2026')) = 2
            then 'oui' else 'NON' end as resultat
union all
select 'Offres et 30 jours gratuits ouverts',
       case when exists (select 1 from admin_settings where id = 1 and plans_open and trial_open and trial_from is not null) then 'oui' else 'NON' end
union all
select 'Suivi des retards actif',
       case when exists (select 1 from admin_settings where id = 1 and late_open and late_from is not null) then 'oui' else 'NON' end;
