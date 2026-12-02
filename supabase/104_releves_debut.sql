-- Kombrio · script 104 (02/12/2026) : les e-mails des relevés commencent le 2 janvier 2027 (relevé de décembre). Rejouable sans danger.
do $$ declare src text := pg_get_functiondef('public.statement_mails()'::regprocedure); a text := 'ym := to_char(m0, ''YYYY-MM'');'; begin
  if src like '%2026-12-01%' then return; end if;
  if position(a in src) = 0 then raise exception 'statement_mails : texte attendu introuvable'; end if;
  execute replace(src, a, 'if m0 < date ''2026-12-01'' then return 0; end if;   -- premier relevé : décembre 2026
  ' || a);
end $$;
select 'Aucun e-mail avant le 2 janvier' as controle, case when pg_get_functiondef('public.statement_mails()'::regprocedure) like '%2026-12-01%' and public.statement_mails() = 0 then 'oui' else 'NON' end as resultat
union all select 'E-mails de relevé déjà partis', count(*)::text from mail_outbox where payload ? 'st_key';
