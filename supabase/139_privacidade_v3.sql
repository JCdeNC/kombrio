-- 139 · Política de privacidade v3 (09/12/2026, décision D8 validée par JC le 09/12, phrase validée mot pour mot le 09/12).
-- Seul changement par rapport à la v2 : une phrase au point « Turista » sur la mesure de consultation (v216, script 138).
-- La v3 est copiée de la v2 enregistrée dans la base (rien d'autre ne bouge) et s'affiche dès son insertion
-- (terms_text renvoie la version la plus récente). Les textes ne sont jamais modifiés : nouvelle version seulement.
-- Rejouable sans danger.

do $$
declare v2 text; avant text := 'Para registrar as visitas nos parceiros. Legítimo interesse.';
  apres text := 'Para registrar as visitas nos parceiros. Para melhorar as recomendações dos guias, a Kombrio também conta quando a página do QR é aberta e quando o botão “Como chegar” é tocado, sem guardar endereço IP nem dados do aparelho. Legítimo interesse.';
begin
  if exists (select 1 from terms_texts where kind = 'privacy' and version = 'v3 · 09/12/2026') then return; end if;   -- déjà fait
  select body into v2 from terms_texts where kind = 'privacy' and version = 'v2 · 08/12/2026';
  if v2 is null then raise exception 'politique v2 introuvable : script arrêté (rien n''est changé)'; end if;
  if (length(v2) - length(replace(v2, avant, ''))) / length(avant) <> 1 then
    raise exception 'phrase « Turista » de la v2 introuvable ou en double : script arrêté (rien n''est changé)';
  end if;
  insert into terms_texts (kind, version, body, sha256) values ('privacy', 'v3 · 09/12/2026', replace(v2, avant, apres), '');
  insert into ledger (actor_kind, event, data) values ('system', 'privacidade_v3_installed', jsonb_build_object('script', '139'));
end $$;

-- Résultat : v3 · 09/12/2026 | true | true
select (terms_text('privacy')->>'version') as en_vigueur,
       (terms_text('privacy')->>'body') like '%“Como chegar”%' as phrase_presente,
       length(terms_text('privacy')->>'body') > length(terms_text('privacy', 'v2 · 08/12/2026')->>'body') as plus_long_que_v2;
