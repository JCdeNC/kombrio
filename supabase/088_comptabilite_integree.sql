-- Kombrio v153 (29/11/2026, demande de JC : « tous les lots », puis « Direction fiscale 2027 ») : COMPTABILITÉ INTÉGRÉE
-- DE KOMBRIO LTDA (Simples Nacional).
-- Direction fiscale 2027 (décisions de JC du 29/11) : le chiffre d'affaires de Kombrio = sa seule rémunération (part
-- Kombrio) ; la part des guides = fonds de tiers (dette envers les guides dès l'encaissement). Recette reconnue en
-- COMPETÊNCIA (obligatoire au Simples dès le 01/01/2027) : à la date du passage, pour la part Kombrio estimée, corrigée
-- toute seule quand le Pix est confirmé (promotion parrainage, plancher). Saisie simple des frais (payé par la banque,
-- par l'associé — à lui rembourser — ou en espèces). Paramètres et chiffres de l'espace de pilotage (rémunération
-- progressive : pró-labore 0 → salaire minimum → optimisation fator R → dividendes).
--
-- Principe : l'app enregistre déjà chaque centavo (Pix reçus, virements, INSS, IRRF, corrections, dépenses, primes).
-- Ce script en tire une vraie comptabilité en partidas dobradas, presque sans saisie :
--   Lot 1  plan de comptes + journal (débit = crédit imposé par la base, écriture jamais modifiée ni effacée :
--          correction = contre-écriture) + écritures automatiques depuis les événements de l'app (acc_sync, chaque nuit
--          et au bouton « Mettre à jour »). Départ : la date choisie dans les réglages (par défaut l'ouverture du CNPJ).
--   Lot 2  relevé bancaire (Inter par l'API, ou fichier OFX / CSV) : rapprochement automatique avec les Pix, virements,
--          dépenses, DARF… ; le reste va dans « À classer » (un clic, règle mémorisée pour les mois suivants).
--   Lot 3  clôture mensuelle verrouillée, rapports : livro diário, razão, balancete, DRE, balanço, fichier de lançamentos
--          (codes de-para de l'escritório) ; lecture par le comptable de la LTDA (acc_report, même garde que contador_dados).
--   Lot 4  DAS calculé tout seul (RBT12, anexo III / V / fator R), pró-labore + INSS 11 % + IRRF, suivi des dettes fiscales.
--   Lot 5  clôture annuelle (résultat → lucros acumulados), chiffres de la DEFIS, lucros distribuídos.
-- Corrige aussi books_check() : les contrôles C3 et C4 oubliaient l'IRRF retenu (v98).
-- Aucune donnée existante n'est modifiée. À lancer une fois dans Supabase › SQL Editor. Peut être relancé sans danger.

------------------------------------------------------------------------------------------------
-- 1. Tables
------------------------------------------------------------------------------------------------
create table if not exists acc_accounts (
  code     text primary key check (code ~ '^[1-4](\.[0-9]{1,2})*$'),
  name_pt  text not null check (length(trim(name_pt)) between 1 and 120),
  name_fr  text not null check (length(trim(name_fr)) between 1 and 120),
  kind     text not null check (kind in ('ativo', 'passivo', 'pl', 'receita', 'despesa')),
  nature   text not null check (nature in ('D', 'C')),        -- côté normal du solde
  analytic boolean not null default true,                      -- reçoit des écritures (sinon : groupe)
  ext_code text check (ext_code is null or length(ext_code) <= 40),   -- code du plan de l'escritório (de-para)
  sort     int not null default 100,
  active   boolean not null default true,
  system   boolean not null default false,                     -- utilisé par les écritures automatiques
  created_at timestamptz not null default now()
);

create table if not exists acc_settings (
  id          int primary key default 1 check (id = 1),
  start_date  date,                                            -- null = date d'ouverture du CNPJ (admin_settings)
  anexo       text not null default 'fator_r' check (anexo in ('III', 'V', 'fator_r')),
  last_sync   timestamptz,
  last_sync_result jsonb,
  salario_minimo_cents bigint,                                 -- salaire minimum national en vigueur (saisi par l'admin)
  reserve_cents bigint not null default 0,                     -- réserve de fonctionnement gardée avant tout dividende
  updated_at  timestamptz not null default now()
);
insert into acc_settings (id) values (1) on conflict (id) do nothing;

-- Pró-labore mensuel brut (par période de validité).
create table if not exists acc_prolabore (
  valid_from date primary key check (extract(day from valid_from) = 1),
  cents      bigint not null check (cents >= 0),
  note       text,
  created_at timestamptz not null default now()
);

-- Tables du Simples Nacional (LC 123/2006, annexes III et V, en vigueur depuis 2018). Modifiables si la loi change.
create table if not exists acc_simples_tables (
  anexo        text not null check (anexo in ('III', 'V')),
  faixa        int  not null check (faixa between 1 and 6),
  up_to_cents  bigint not null check (up_to_cents > 0),
  rate         numeric not null check (rate > 0 and rate < 1),
  deduction_cents bigint not null default 0 check (deduction_cents >= 0),
  valid_from   date not null default '2018-01-01',
  primary key (anexo, faixa, valid_from)
);
insert into acc_simples_tables (anexo, faixa, up_to_cents, rate, deduction_cents) values
  ('III', 1,  18000000, 0.060,        0), ('III', 2,  36000000, 0.112,   936000), ('III', 3,  72000000, 0.135,  1764000),
  ('III', 4, 180000000, 0.160,  3564000), ('III', 5, 360000000, 0.210, 12564000), ('III', 6, 480000000, 0.330, 64800000),
  ('V',   1,  18000000, 0.155,        0), ('V',   2,  36000000, 0.180,   450000), ('V',   3,  72000000, 0.195,   990000),
  ('V',   4, 180000000, 0.205,  1710000), ('V',   5, 360000000, 0.230,  6210000), ('V',   6, 480000000, 0.305, 54000000)
on conflict do nothing;

create table if not exists acc_entries (
  id         bigint generated always as identity primary key,
  day        date not null,
  source     text not null check (source in ('payment', 'visit', 'visit_rev', 'expense_simple', 'payout', 'adj', 'adj_settle', 'expense', 'reward', 'reward_paid',
                                             'inss_paid', 'das', 'prolabore', 'bank', 'manual', 'capital', 'year_close')),
  source_id  text not null,
  memo       text not null,
  doc        text,
  sig        text,                                             -- signature des lignes (pour savoir si l'événement a changé)
  reverses   bigint references acc_entries,                    -- contre-écriture de…
  reversed_by bigint references acc_entries,                   -- annulée par…
  created_at timestamptz not null default now(),
  created_by uuid
);
create index if not exists acc_entries_src on acc_entries (source, source_id);
create index if not exists acc_entries_day on acc_entries (day);

create table if not exists acc_lines (
  id           bigint generated always as identity primary key,
  entry_id     bigint not null references acc_entries,
  account      text not null references acc_accounts,
  amount_cents bigint not null check (amount_cents <> 0)       -- + débit, − crédit
);
create index if not exists acc_lines_entry on acc_lines (entry_id);
create index if not exists acc_lines_account on acc_lines (account);

-- Pièce jointe d'une écriture manuelle ou d'une ligne de banque classée (reçu, facture).
create table if not exists acc_files (
  entry_id   bigint primary key references acc_entries,
  file       jsonb not null check (length(file->>'data') < 3000000),
  created_at timestamptz not null default now()
);

create table if not exists acc_periods (
  month      date primary key check (extract(day from month) = 1),
  closed_at  timestamptz,
  closed_by  uuid,
  totals     jsonb,
  sha256     text,
  reopen_note text
);

-- Frais saisis simplement par l'admin (« comme son propre comptable ») : l'écriture suit (source « expense_simple »).
create table if not exists acc_expenses (
  id         uuid primary key default gen_random_uuid(),
  num        bigint generated always as identity unique,
  day        date not null,
  supplier   text not null check (length(trim(supplier)) between 1 and 120),
  cents      bigint not null check (cents > 0),
  account    text not null references acc_accounts,
  paid_by    text not null check (paid_by in ('bank', 'partner', 'cash')),   -- banque Inter · associé (à rembourser) · espèces
  note       text check (note is null or length(note) <= 300),
  file       jsonb check (file is null or length(file->>'data') < 3000000),
  status     text not null default 'active' check (status in ('active', 'cancelled')),
  created_at timestamptz not null default now(),
  created_by uuid
);

-- Relevé bancaire.
create table if not exists bank_rules (
  id         bigint generated always as identity primary key,
  pattern    text not null check (length(trim(pattern)) between 2 and 80),
  direction  text not null default '*' check (direction in ('C', 'D', '*')),
  account    text not null references acc_accounts,
  uses       int not null default 0,
  created_at timestamptz not null default now(),
  unique (pattern, direction)
);

create table if not exists bank_lines (
  id          uuid primary key default gen_random_uuid(),
  num         bigint generated always as identity unique,
  bank        text not null default 'inter',
  ext_id      text not null check (length(ext_id) between 1 and 120),
  day         date not null,
  amount_cents bigint not null check (amount_cents <> 0),      -- + entrée, − sortie
  kind        text,
  title       text,
  description text,
  e2e         text,
  counterpart text,
  counterpart_doc text,
  origin      text not null default 'api' check (origin in ('api', 'ofx', 'csv')),
  status      text not null default 'pending' check (status in ('pending', 'matched', 'classified', 'ignored')),
  match_kind  text check (match_kind in ('payment', 'payout', 'expense', 'inss', 'reward', 'adj', 'expense_simple')),
  match_id    text,
  account     text references acc_accounts,
  rule_id     bigint references bank_rules on delete set null,
  note        text,
  done_at     timestamptz,
  created_at  timestamptz not null default now(),
  unique (bank, ext_id)
);
create index if not exists bank_lines_day on bank_lines (day);
create index if not exists bank_lines_match on bank_lines (match_kind, match_id);

create table if not exists bank_state (
  id int primary key default 1 check (id = 1),
  balance_cents bigint,
  balance_at timestamptz,
  last_import timestamptz,
  last_origin text
);
insert into bank_state (id) values (1) on conflict (id) do nothing;

-- Lecture : administrateur seulement (le comptable passe par acc_report). Écriture : uniquement par les fonctions.
do $$ declare t text; begin
  foreach t in array array['acc_accounts', 'acc_settings', 'acc_expenses', 'acc_prolabore', 'acc_simples_tables', 'acc_entries', 'acc_lines',
                           'acc_files', 'acc_periods', 'bank_rules', 'bank_lines', 'bank_state'] loop
    execute format('alter table %I enable row level security', t);
    execute format('drop policy if exists "admin lit" on %I', t);
    execute format('create policy "admin lit" on %I for select using (is_admin())', t);
  end loop;
end $$;

------------------------------------------------------------------------------------------------
-- 2. Plan de comptes (LTDA du Simples, simple)
------------------------------------------------------------------------------------------------
insert into acc_accounts (code, name_pt, name_fr, kind, nature, analytic, sort, system) values
  ('1',        'ATIVO', 'ACTIF', 'ativo', 'D', false, 10, true),
  ('1.1',      'Ativo circulante', 'Actif circulant', 'ativo', 'D', false, 11, true),
  ('1.1.1',    'Disponível', 'Disponibilités', 'ativo', 'D', false, 12, true),
  ('1.1.1.01', 'Banco Inter c/c', 'Banque Inter (compte courant)', 'ativo', 'D', true, 13, true),
  ('1.1.1.02', 'Caixa (espécie)', 'Caisse (espèces)', 'ativo', 'D', true, 13, true),
  ('1.1.2',    'Créditos', 'Créances', 'ativo', 'D', false, 14, true),
  ('1.1.2.01', 'Valores a receber de estabelecimentos', 'Sommes à recevoir des établissements', 'ativo', 'D', true, 15, true),
  ('1.1.2.02', 'Comissões a receber (parte Kombrio)', 'Commissions à recevoir (part Kombrio)', 'ativo', 'D', true, 15, true),
  ('1.1.9',    'Outros créditos', 'Autres créances', 'ativo', 'D', false, 16, true),
  ('1.1.9.01', 'Diferenças a apurar', 'Écarts à analyser', 'ativo', 'D', true, 17, true),
  ('2',        'PASSIVO', 'PASSIF', 'passivo', 'C', false, 20, true),
  ('2.1',      'Passivo circulante', 'Passif circulant', 'passivo', 'C', false, 21, true),
  ('2.1.1',    'Obrigações com terceiros', 'Dettes envers des tiers', 'passivo', 'C', false, 22, true),
  ('2.1.1.01', 'Repasses a pagar aos guias', 'Reversements dus aux guides', 'passivo', 'C', true, 23, true),
  ('2.1.1.02', 'Valores a devolver a estabelecimentos', 'Sommes à rendre aux établissements', 'passivo', 'C', true, 24, true),
  ('2.1.1.03', 'Prêmios de indicação a pagar', 'Primes de parrainage à payer', 'passivo', 'C', true, 25, true),
  ('2.1.2',    'Obrigações fiscais', 'Dettes fiscales', 'passivo', 'C', false, 26, true),
  ('2.1.2.01', 'INSS retido de guias a recolher', 'INSS retenu sur les guides à verser', 'passivo', 'C', true, 27, true),
  ('2.1.2.02', 'IRRF retido PF a recolher', 'IRRF retenu PF à verser', 'passivo', 'C', true, 28, true),
  ('2.1.2.03', 'IRRF retido PJ a recolher', 'IRRF retenu PJ à verser', 'passivo', 'C', true, 29, true),
  ('2.1.2.04', 'Simples Nacional (DAS) a recolher', 'Simples Nacional (DAS) à payer', 'passivo', 'C', true, 30, true),
  ('2.1.3',    'Obrigações com sócios', 'Dettes envers les associés', 'passivo', 'C', false, 31, true),
  ('2.1.3.01', 'Pró-labore a pagar', 'Pró-labore à payer', 'passivo', 'C', true, 32, true),
  ('2.1.3.02', 'INSS sobre pró-labore a recolher', 'INSS sur pró-labore à verser', 'passivo', 'C', true, 33, true),
  ('2.1.3.03', 'Sócio a reembolsar (despesas pagas pelo sócio)', 'Associé à rembourser (frais payés par l''associé)', 'passivo', 'C', true, 34, true),
  ('2.3',      'Patrimônio líquido', 'Capitaux propres', 'pl', 'C', false, 40, true),
  ('2.3.1',    'Capital social', 'Capital social', 'pl', 'C', false, 41, true),
  ('2.3.1.01', 'Capital subscrito', 'Capital souscrit', 'pl', 'C', true, 42, true),
  ('2.3.1.02', '(−) Capital a integralizar', '(−) Capital non versé', 'pl', 'D', true, 43, true),
  ('2.3.2',    'Lucros ou prejuízos', 'Résultats', 'pl', 'C', false, 44, true),
  ('2.3.2.01', 'Lucros ou prejuízos acumulados', 'Résultats accumulés', 'pl', 'C', true, 45, true),
  ('2.3.2.02', '(−) Lucros distribuídos', '(−) Bénéfices distribués', 'pl', 'D', true, 46, true),
  ('3',        'RECEITAS', 'RECETTES', 'receita', 'C', false, 50, true),
  ('3.1',      'Receita bruta', 'Chiffre d''affaires brut', 'receita', 'C', false, 51, true),
  ('3.1.1',    'Receita de serviços', 'Recettes de services', 'receita', 'C', false, 52, true),
  ('3.1.1.01', 'Receita de intermediação (parte Kombrio)', 'Recette d''intermédiation (part Kombrio)', 'receita', 'C', true, 53, true),
  ('3.1.1.02', 'Ajustes de receita', 'Ajustements de recette', 'receita', 'C', true, 54, true),
  ('3.2',      '(−) Deduções da receita', '(−) Déductions', 'receita', 'D', false, 55, true),
  ('3.2.1',    'Impostos sobre a receita', 'Impôts sur le chiffre d''affaires', 'receita', 'D', false, 56, true),
  ('3.2.1.01', '(−) Simples Nacional', '(−) Simples Nacional', 'receita', 'D', true, 57, true),
  ('3.3',      'Receitas financeiras', 'Produits financiers', 'receita', 'C', false, 58, true),
  ('3.3.1',    'Rendimentos', 'Revenus financiers', 'receita', 'C', false, 59, true),
  ('3.3.1.01', 'Rendimentos e juros recebidos', 'Intérêts et rendements reçus', 'receita', 'C', true, 60, true),
  ('4',        'DESPESAS', 'DÉPENSES', 'despesa', 'D', false, 70, true),
  ('4.1',      'Despesas operacionais', 'Charges d''exploitation', 'despesa', 'D', false, 71, true),
  ('4.1.1',    'Despesas administrativas', 'Charges administratives', 'despesa', 'D', false, 72, true),
  ('4.1.1.01', 'Tarifas bancárias', 'Frais bancaires', 'despesa', 'D', true, 73, true),
  ('4.1.1.02', 'Validação de chaves Pix', 'Validation des clés Pix', 'despesa', 'D', true, 74, true),
  ('4.1.1.03', 'Prêmios de indicação', 'Primes de parrainage', 'despesa', 'D', true, 75, true),
  ('4.1.1.04', 'Multas e juros', 'Amendes et intérêts de retard', 'despesa', 'D', true, 76, true),
  ('4.1.1.05', 'Pró-labore', 'Pró-labore', 'despesa', 'D', true, 77, true),
  ('4.1.1.06', 'Softwares e hospedagem', 'Logiciels et hébergement', 'despesa', 'D', true, 78, true),
  ('4.1.1.07', 'Honorários contábeis', 'Honoraires comptables', 'despesa', 'D', true, 79, true),
  ('4.1.1.08', 'Marketing e publicidade', 'Marketing et publicité', 'despesa', 'D', true, 80, true),
  ('4.1.1.09', 'Telefone e internet', 'Téléphone et internet', 'despesa', 'D', true, 81, true),
  ('4.1.1.10', 'Taxas, licenças e registros', 'Taxes, licences et registres', 'despesa', 'D', true, 82, true),
  ('4.1.1.99', 'Outras despesas', 'Autres dépenses', 'despesa', 'D', true, 99, true)
on conflict (code) do nothing;

insert into bank_rules (pattern, direction, account) values
  ('TARIFA', 'D', '4.1.1.01'), ('RENDIMENTO', 'C', '3.3.1.01'), ('SIMPLES NACIONAL', 'D', '2.1.2.04')
on conflict do nothing;

------------------------------------------------------------------------------------------------
-- 3. Garde-fous du journal : équilibre, rien ne se modifie, mois clos verrouillés
------------------------------------------------------------------------------------------------
create or replace function public.acc_is_closed(p_day date) returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from acc_periods where month = date_trunc('month', p_day)::date and closed_at is not null)
$$;

create or replace function public.acc_lock() returns trigger language plpgsql as $$
begin
  if tg_op = 'UPDATE' and tg_table_name = 'acc_entries' and old.reversed_by is null and new.reversed_by is not null
     and (to_jsonb(new) - 'reversed_by') = (to_jsonb(old) - 'reversed_by') then
    return new;
  end if;
  raise exception 'journal comptable : une écriture ne se modifie pas et ne s''efface pas (passer une contre-écriture)';
end $$;
drop trigger if exists acc_entries_lock on acc_entries;
create trigger acc_entries_lock before update or delete on acc_entries for each row execute function acc_lock();
drop trigger if exists acc_lines_lock on acc_lines;
create trigger acc_lines_lock before update or delete on acc_lines for each row execute function acc_lock();

create or replace function public.acc_period_guard() returns trigger language plpgsql as $$
begin
  if acc_is_closed(new.day) and coalesce(current_setting('acc.override', true), '') <> 'on' then
    raise exception 'mois comptable clos : %', to_char(new.day, 'MM/YYYY');
  end if;
  return new;
end $$;
drop trigger if exists acc_entries_period on acc_entries;
create trigger acc_entries_period before insert on acc_entries for each row execute function acc_period_guard();

create or replace function public.acc_balanced() returns trigger language plpgsql as $$
declare s bigint; n int;
begin
  select coalesce(sum(amount_cents), 0), count(*) into s, n from acc_lines where entry_id = new.entry_id;
  if s <> 0 or n < 2 then raise exception 'écriture % déséquilibrée : débit ≠ crédit', new.entry_id; end if;
  return null;
end $$;
drop trigger if exists acc_lines_balanced on acc_lines;
create constraint trigger acc_lines_balanced after insert on acc_lines deferrable initially deferred
  for each row execute function acc_balanced();

-- Une ligne n'accepte qu'un compte analytique actif.
create or replace function public.acc_line_account() returns trigger language plpgsql as $$
begin
  if not exists (select 1 from acc_accounts where code = new.account and analytic) then
    raise exception 'compte % : pas un compte de détail', new.account;
  end if;
  return new;
end $$;
drop trigger if exists acc_lines_account on acc_lines;
create trigger acc_lines_account before insert on acc_lines for each row execute function acc_line_account();

------------------------------------------------------------------------------------------------
-- 4. Moteur : passer (ou remplacer) l'écriture d'un événement
------------------------------------------------------------------------------------------------
create or replace function public.acc_start() returns date language sql stable security definer set search_path = public as $$
  select coalesce((select start_date from acc_settings where id = 1), (select cnpj_opened_on from admin_settings where id = 1))
$$;

drop function if exists public.acc_l(text, bigint);
create or replace function public.acc_l(p_account text, p_cents numeric) returns jsonb language sql immutable as $$
  select jsonb_build_object('a', p_account, 'c', coalesce(round(p_cents), 0)::bigint)
$$;

-- Lignes attendues pour un événement. Même signature qu'avant → rien. Différente → contre-écriture de l'ancienne + nouvelle.
-- Plus rien d'attendu (ex. Pix annulé) → contre-écriture seule. Un mois clos n'est jamais touché : la correction va au jour.
-- Retour : 0 rien, 1 créée, 2 remplacée, 3 annulée.
create or replace function public.acc_post(p_source text, p_id text, p_day date, p_memo text, p_doc text, p_lines jsonb) returns int
language plpgsql security definer set search_path = public as $$
declare ln jsonb; sg text; old acc_entries; e bigint; d date; today date := ct_day(now()); res int := 0;
  ovr boolean := coalesce(current_setting('acc.override', true), '') = 'on';
begin
  select coalesce(jsonb_agg(jsonb_build_object('a', a, 'c', c) order by a), '[]'::jsonb) into ln
  from (select x->>'a' a, sum((x->>'c')::bigint) c from jsonb_array_elements(coalesce(p_lines, '[]'::jsonb)) x group by 1) s where c <> 0;
  if (select coalesce(sum((x->>'c')::bigint), 0) from jsonb_array_elements(ln) x) <> 0 then
    raise exception 'écriture déséquilibrée (% %)', p_source, p_id;
  end if;
  sg := case when jsonb_array_length(ln) = 0 then null
             else p_day::text || '|' || (select string_agg((x->>'a') || '=' || (x->>'c'), ',' order by x->>'a') from jsonb_array_elements(ln) x) end;
  select * into old from acc_entries where source = p_source and source_id = p_id and reverses is null and reversed_by is null
   order by id desc limit 1 for update;
  if found and old.sig is not distinct from sg then return 0; end if;
  if not found and sg is null then return 0; end if;
  if found then
    d := case when acc_is_closed(old.day) and not ovr then today else old.day end;
    insert into acc_entries (day, source, source_id, memo, doc, reverses, created_by)
    values (d, p_source, p_id, left('Estorno · ' || old.memo, 300), old.doc, old.id, auth.uid()) returning id into e;
    insert into acc_lines (entry_id, account, amount_cents) select e, account, -amount_cents from acc_lines where entry_id = old.id;
    update acc_entries set reversed_by = e where id = old.id;
    res := 3;
  end if;
  if sg is not null then
    d := case when acc_is_closed(p_day) and not ovr then today else p_day end;
    insert into acc_entries (day, source, source_id, memo, doc, sig, created_by)
    values (d, p_source, p_id, left(coalesce(nullif(trim(p_memo), ''), p_source), 300), p_doc, sg, auth.uid()) returning id into e;
    insert into acc_lines (entry_id, account, amount_cents) select e, x->>'a', (x->>'c')::bigint from jsonb_array_elements(ln) x;
    res := case when res = 3 then 2 else 1 end;
  end if;
  return res;
end $$;
revoke execute on function public.acc_post(text, text, date, text, text, jsonb) from public, anon, authenticated;

-- Solde d'un compte (ou d'un préfixe) entre deux dates, en centavos signés (+ débit). Sans la clôture annuelle si demandé.
create or replace function public.acc_sum(p_prefix text, p_from date, p_to date, p_skip_close boolean default true) returns bigint
language sql stable security definer set search_path = public as $$
  select coalesce(sum(l.amount_cents), 0)::bigint from acc_lines l join acc_entries e on e.id = l.entry_id
  where (l.account = p_prefix or l.account like p_prefix || '.%')
    and (p_from is null or e.day >= p_from) and (p_to is null or e.day <= p_to)
    and not (p_skip_close and e.source = 'year_close')
$$;

------------------------------------------------------------------------------------------------
-- 5. DAS du mois (Simples Nacional) et pró-labore
------------------------------------------------------------------------------------------------
create or replace function public.acc_das(p_month date) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare m date := date_trunc('month', p_month)::date; st date := acc_start(); s0 date;
  rec bigint; prev bigint; folha bigint; n int; rbt12 bigint; f12 bigint; fr numeric; ax text; b acc_simples_tables; eff numeric; das bigint;
begin
  if st is null then return null; end if;
  s0 := date_trunc('month', st)::date;
  rec := -acc_sum('3.1', m, (m + interval '1 month - 1 day')::date);
  n := greatest(0, least(12, (extract(year from age(m, s0)) * 12 + extract(month from age(m, s0)))::int));
  prev := -acc_sum('3.1', (m - make_interval(months => greatest(n, 0)))::date, (m - interval '1 day')::date);
  folha := acc_sum('4.1.1.05', (m - make_interval(months => greatest(n, 0)))::date, (m - interval '1 day')::date);
  -- Début d'activité : moyenne des mois écoulés × 12 (1er mois : recette du mois × 12).
  if n = 0 then rbt12 := rec * 12; f12 := acc_sum('4.1.1.05', m, (m + interval '1 month - 1 day')::date) * 12;
  elsif n < 12 then rbt12 := round(prev::numeric / n * 12); f12 := round(folha::numeric / n * 12);
  else rbt12 := prev; f12 := folha; end if;
  fr := case when rbt12 > 0 then round(f12::numeric / rbt12, 4) else null end;
  ax := (select anexo from acc_settings where id = 1);
  if ax = 'fator_r' then ax := case when coalesce(fr, 0) >= 0.28 then 'III' else 'V' end; end if;
  select * into b from acc_simples_tables t where t.anexo = ax and t.valid_from <= m and t.up_to_cents >= greatest(rbt12, 1)
   order by t.valid_from desc, t.faixa limit 1;
  if not found then
    select * into b from acc_simples_tables t where t.anexo = ax and t.valid_from <= m order by t.valid_from desc, t.faixa desc limit 1;
  end if;
  eff := case when rbt12 > 0 then greatest(0, (rbt12 * b.rate - b.deduction_cents) / rbt12) else b.rate end;
  das := case when rec > 0 then round(rec * eff) else 0 end;
  return jsonb_build_object('mes', to_char(m, 'YYYY-MM'), 'receita_cents', rec, 'meses_atividade', n, 'rbt12_cents', rbt12,
    'folha12_cents', f12, 'fator_r', fr, 'anexo', ax, 'faixa', b.faixa, 'aliquota_nominal', b.rate, 'deducao_cents', b.deduction_cents,
    'aliquota_efetiva', round(eff, 6), 'das_cents', das,
    'vencimento', (m + interval '1 month 19 days')::date,
    'regime', (select tax_regime from admin_settings where id = 1));
end $$;
revoke execute on function public.acc_das(date) from public, anon, authenticated;

create or replace function public.acc_prolabore_calc(p_month date) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare m date := date_trunc('month', p_month)::date; g bigint; ceil bigint; inss bigint; ir bigint := 0; r tax_rules;
begin
  select cents into g from acc_prolabore where valid_from <= m order by valid_from desc limit 1;
  if coalesce(g, 0) = 0 then return jsonb_build_object('bruto_cents', 0); end if;
  select ceiling_cents into ceil from tax_rules where kind = 'inss_ci' and valid_from <= m and (valid_to is null or valid_to >= m)
   order by valid_from desc limit 1;
  inss := round(least(g, coalesce(ceil, g)) * 0.11);
  select * into r from tax_rules where kind = 'irrf_pf' and valid_from <= m and (valid_to is null or valid_to >= m) order by valid_from desc limit 1;
  if found then ir := irrf_pf_tax(r, g, inss); end if;
  return jsonb_build_object('bruto_cents', g, 'inss_cents', inss, 'irrf_cents', ir, 'liquido_cents', g - inss - ir);
end $$;
revoke execute on function public.acc_prolabore_calc(date) from public, anon, authenticated;

------------------------------------------------------------------------------------------------
-- 6. Synchronisation : chaque événement de l'app → son écriture
------------------------------------------------------------------------------------------------
create or replace function public.acc_sync_run() returns jsonb
language plpgsql security definer set search_path = public as $$
declare st date := acc_start(); today date := ct_day(now()); r record; seen text[] := '{}'; k int; cnt int[] := array[0, 0, 0, 0];
  m date; das jsonb; pl jsonb; res jsonb;
begin
  if st is null then return jsonb_build_object('ok', false, 'reason', 'start'); end if;
  perform pg_advisory_xact_lock(87087);

  -- 0. COMPETÊNCIA : la part Kombrio est une recette à la date du passage (créance sur l'établissement). Avant le Pix,
  --    elle est estimée comme verify_payment la calculera (mode 2 : frais ; sinon partage selon le taux Kombrio) ; au Pix,
  --    le montant réel remplace l'estimation (promotion parrainage, plancher) — un mois clos est corrigé au jour.
  for r in select v.id, v.num, coalesce(v.visit_day, ct_day(v.at)) d, pa.name pname,
                  case when v.status in ('received', 'payout_pending', 'paid') and v.kombrio_cents is not null then v.kombrio_cents
                       when v.mode = 2 then coalesce(v.fee_cents, 0)
                       else (select sc.kombrio from split_cents(v.declared_cents,
                               coalesce(v.platform_share, case when g.weekly_payout then 0.25 else c.platform_share end)) sc) end kk
           from visits v join partners pa on pa.id = v.partner_id join cities c on c.id = pa.city_id join guides g on g.id = v.guide_id
           where v.status in ('declared', 'verifying', 'received', 'payout_pending', 'paid')
             and coalesce(v.declared_cents, 0) + coalesce(v.fee_cents, 0) > 0 and coalesce(v.visit_day, ct_day(v.at)) >= st loop
    k := acc_post('visit_rev', r.id::text, r.d, 'Comissão (parte Kombrio) nº ' || r.num || ' · ' || r.pname, 'COM-' || r.num,
      jsonb_build_array(acc_l('1.1.2.02', r.kk), acc_l('3.1.1.01', -r.kk)));
    seen := seen || ('visit_rev|' || r.id); cnt[greatest(k, 1)] := cnt[greatest(k, 1)] + (k > 0)::int;
  end loop;

  -- 1. Pix reçus et confirmés : banque / part des guides (fonds de tiers, dette) / part Kombrio (solde la créance ;
  --    pour un passage d'avant la date de départ, recette directe).
  for r in select y.id, y.num, coalesce(y.received_cents, y.amount_cents) rec, ct_day(y.verified_at) d, pa.name pname,
                  coalesce(sum(v.guide_cents), 0) g,
                  coalesce(sum(v.kombrio_cents) filter (where coalesce(v.visit_day, ct_day(v.at)) >= st), 0) ka,
                  coalesce(sum(v.kombrio_cents) filter (where coalesce(v.visit_day, ct_day(v.at)) < st), 0) kb
           from payments y join partners pa on pa.id = y.partner_id left join visits v on v.payment_id = y.id
           where y.status = 'verified' and y.verified_at is not null and ct_day(y.verified_at) >= st
           group by y.id, pa.name loop
    k := acc_post('payment', r.id::text, r.d, 'Pix recebido nº ' || r.num || ' · ' || r.pname, 'PIX-' || r.num,
      jsonb_build_array(acc_l('1.1.1.01', r.rec), acc_l('2.1.1.01', -r.g), acc_l('1.1.2.02', -r.ka), acc_l('3.1.1.01', -r.kb),
                        acc_l('1.1.9.01', -(r.rec - r.g - r.ka - r.kb))));
    seen := seen || ('payment|' || r.id); cnt[greatest(k, 1)] := cnt[greatest(k, 1)] + (k > 0)::int;
  end loop;

  -- 2. Anciennes commissions encaissées sans Pix enregistré (avant le circuit « Pagar »).
  for r in select v.id, v.num, v.received_cents rec, coalesce(v.guide_cents, 0) g, coalesce(v.kombrio_cents, 0) kk, ct_day(v.received_at) d, pa.name pname,
                  coalesce(v.visit_day, ct_day(v.at)) >= st accrued
           from visits v join partners pa on pa.id = v.partner_id
           where v.payment_id is null and v.status in ('received', 'payout_pending', 'paid') and v.received_at is not null
             and coalesce(v.received_cents, 0) > 0 and ct_day(v.received_at) >= st loop
    k := acc_post('visit', r.id::text, r.d, 'Comissão recebida nº ' || r.num || ' · ' || r.pname, 'COM-' || r.num,
      jsonb_build_array(acc_l('1.1.1.01', r.rec), acc_l('2.1.1.01', -r.g), acc_l(case when r.accrued then '1.1.2.02' else '3.1.1.01' end, -r.kk),
                        acc_l('1.1.9.01', -(r.rec - r.g - r.kk))));
    seen := seen || ('visit|' || r.id); cnt[greatest(k, 1)] := cnt[greatest(k, 1)] + (k > 0)::int;
  end loop;

  -- 2 bis. Frais saisis par l'admin : charge / banque, associé à rembourser ou caisse.
  for r in select x.id, x.num, x.day, x.supplier, x.cents, x.account, x.paid_by, x.note from acc_expenses x
           where x.status = 'active' and x.day >= st loop
    k := acc_post('expense_simple', r.id::text, r.day, left(r.supplier || coalesce(' · ' || r.note, ''), 300), 'DESP-' || r.num,
      jsonb_build_array(acc_l(r.account, r.cents),
                        acc_l(case r.paid_by when 'bank' then '1.1.1.01' when 'partner' then '2.1.3.03' else '1.1.1.02' end, -r.cents)));
    seen := seen || ('expense_simple|' || r.id); cnt[greatest(k, 1)] := cnt[greatest(k, 1)] + (k > 0)::int;
  end loop;

  -- 3. Virements payés aux guides : la dette tombe ; banque (net), INSS et IRRF retenus (dettes fiscales).
  for r in select p.id, p.num, p.amount_cents net, p.inss_cents inss, p.irrf_pf_cents ipf, p.irrf_pj_cents ipj,
                  coalesce(p.gross_cents, p.amount_cents + p.inss_cents + p.irrf_pf_cents + p.irrf_pj_cents) gross,
                  ct_day(p.paid_at) d, g.name gname, p.reference
           from payouts p join guides g on g.id = p.guide_id
           where p.status = 'paid' and p.paid_at is not null and ct_day(p.paid_at) >= st loop
    k := acc_post('payout', r.id::text, r.d, 'Repasse nº ' || r.num || ' · ' || r.gname, 'REP-' || r.num,
      jsonb_build_array(acc_l('2.1.1.01', r.gross), acc_l('1.1.1.01', -r.net), acc_l('2.1.2.01', -r.inss), acc_l('2.1.2.02', -r.ipf),
                        acc_l('2.1.2.03', -r.ipj), acc_l('1.1.9.01', -(r.gross - r.net - r.inss - r.ipf - r.ipj))));
    seen := seen || ('payout|' || r.id); cnt[greatest(k, 1)] := cnt[greatest(k, 1)] + (k > 0)::int;
  end loop;

  -- 4. Corrections : à la création (créance ou dette envers l'établissement), puis au règlement (banque).
  for r in select a.id, a.num, a.delta_cents dl, a.guide_delta gd, a.kombrio_delta kd, ct_day(a.created_at) d, ct_day(a.settled_at) ds,
                  a.partner_status ps, pa.name pname
           from adjustments a join partners pa on pa.id = a.partner_id
           where ct_day(a.created_at) >= st loop
    k := acc_post('adj', r.id::text, r.d, 'Ajuste nº ' || r.num || ' · ' || r.pname, 'AJ-' || r.num,
      jsonb_build_array(acc_l(case when r.dl > 0 then '1.1.2.01' else '2.1.1.02' end, r.dl), acc_l('2.1.1.01', -r.gd), acc_l('3.1.1.02', -r.kd)));
    seen := seen || ('adj|' || r.id); cnt[greatest(k, 1)] := cnt[greatest(k, 1)] + (k > 0)::int;
    if r.ps = 'settled' and r.ds is not null then
      k := acc_post('adj_settle', r.id::text, greatest(r.ds, r.d), 'Ajuste nº ' || r.num || ' liquidado · ' || r.pname, 'AJ-' || r.num,
        jsonb_build_array(acc_l('1.1.1.01', r.dl), acc_l(case when r.dl > 0 then '1.1.2.01' else '2.1.1.02' end, -r.dl)));
      seen := seen || ('adj_settle|' || r.id); cnt[greatest(k, 1)] := cnt[greatest(k, 1)] + (k > 0)::int;
    end if;
  end loop;

  -- 5. Dépenses enregistrées par l'app (validation Pix, tarifs, multas INSS).
  for r in select x.id, x.num, x.amount_cents c, x.category, ct_day(x.created_at) d, x.reference from kombrio_expenses x
           where ct_day(x.created_at) >= st loop
    k := acc_post('expense', r.id::text, r.d, 'Despesa nº ' || r.num || ' · ' || r.category, coalesce(r.reference, 'DES-' || r.num),
      jsonb_build_array(acc_l(case r.category when 'bank_fee' then '4.1.1.01' when 'inss_late_fee' then '4.1.1.04' else '4.1.1.02' end, r.c),
                        acc_l('1.1.1.01', -r.c)));
    seen := seen || ('expense|' || r.id); cnt[greatest(k, 1)] := cnt[greatest(k, 1)] + (k > 0)::int;
  end loop;

  -- 6. Primes de parrainage : dues à la validation, payées au virement.
  for r in select w.id, w.reward_cents c, w.status, ct_day(coalesce(w.validated_at, w.paid_at)) dv, ct_day(w.paid_at) dp, w.pix_ref, g.name gname
           from referral_rewards w join guides g on g.id = w.parrain_id
           where w.status in ('validated', 'paid') and w.reward_cents > 0 and coalesce(w.validated_at, w.paid_at) is not null
             and ct_day(coalesce(w.validated_at, w.paid_at)) >= st loop
    k := acc_post('reward', r.id::text, r.dv, 'Prêmio de indicação · ' || r.gname, null,
      jsonb_build_array(acc_l('4.1.1.03', r.c), acc_l('2.1.1.03', -r.c)));
    seen := seen || ('reward|' || r.id); cnt[greatest(k, 1)] := cnt[greatest(k, 1)] + (k > 0)::int;
    if r.status = 'paid' and r.dp is not null then
      k := acc_post('reward_paid', r.id::text, greatest(r.dp, r.dv), 'Prêmio de indicação pago · ' || r.gname, r.pix_ref,
        jsonb_build_array(acc_l('2.1.1.03', r.c), acc_l('1.1.1.01', -r.c)));
      seen := seen || ('reward_paid|' || r.id); cnt[greatest(k, 1)] := cnt[greatest(k, 1)] + (k > 0)::int;
    end if;
  end loop;

  -- 7. INSS retenu versé (DARF ou à l'établissement). Les majorations sont déjà une dépense (multa/juros).
  for r in select d.id, d.doc_code, d.inss_cents c, coalesce(d.paid_on, ct_day(d.paid_at)) dp, pa.name pname
           from inss_declarations d join partners pa on pa.id = d.partner_id
           where d.status = 'paid' and coalesce(d.paid_on, ct_day(d.paid_at)) >= st and d.inss_cents > 0 loop
    k := acc_post('inss_paid', r.id::text, r.dp, 'INSS recolhido ' || r.doc_code || ' · ' || r.pname, r.doc_code,
      jsonb_build_array(acc_l('2.1.2.01', r.c), acc_l('1.1.1.01', -r.c)));
    seen := seen || ('inss_paid|' || r.id); cnt[greatest(k, 1)] := cnt[greatest(k, 1)] + (k > 0)::int;
  end loop;

  -- 8. Mois terminés et encore ouverts : pró-labore puis DAS (le DAS utilise le pró-labore pour le fator R).
  for m in select generate_series(date_trunc('month', st), date_trunc('month', today) - interval '1 month', interval '1 month')::date loop
    if acc_is_closed(m) then
      seen := seen || ('prolabore|' || to_char(m, 'YYYY-MM')) || ('das|' || to_char(m, 'YYYY-MM'));
      continue;
    end if;
    pl := acc_prolabore_calc(m);
    k := acc_post('prolabore', to_char(m, 'YYYY-MM'), (m + interval '1 month - 1 day')::date, 'Pró-labore ' || to_char(m, 'MM/YYYY'), null,
      jsonb_build_array(acc_l('4.1.1.05', (pl->>'bruto_cents')::bigint), acc_l('2.1.3.02', -coalesce((pl->>'inss_cents')::bigint, 0)),
                        acc_l('2.1.2.02', -coalesce((pl->>'irrf_cents')::bigint, 0)), acc_l('2.1.3.01', -coalesce((pl->>'liquido_cents')::bigint, 0))));
    seen := seen || ('prolabore|' || to_char(m, 'YYYY-MM')); cnt[greatest(k, 1)] := cnt[greatest(k, 1)] + (k > 0)::int;
    das := acc_das(m);
    k := acc_post('das', to_char(m, 'YYYY-MM'), (m + interval '1 month - 1 day')::date, 'Simples Nacional (DAS) ' || to_char(m, 'MM/YYYY'), null,
      case when das->>'regime' = 'simples' then jsonb_build_array(acc_l('3.2.1.01', (das->>'das_cents')::bigint), acc_l('2.1.2.04', -(das->>'das_cents')::bigint))
           else '[]'::jsonb end);
    seen := seen || ('das|' || to_char(m, 'YYYY-MM')); cnt[greatest(k, 1)] := cnt[greatest(k, 1)] + (k > 0)::int;
  end loop;

  -- 9. Événements disparus (ex. date de départ déplacée, Pix repassé « refusé ») : contre-écriture.
  for r in select e.source, e.source_id from acc_entries e
           where e.reverses is null and e.reversed_by is null
             and e.source in ('payment', 'visit', 'visit_rev', 'expense_simple', 'payout', 'adj', 'adj_settle', 'expense', 'reward', 'reward_paid', 'inss_paid', 'das', 'prolabore')
             and not ((e.source || '|' || e.source_id) = any(seen)) loop
    k := acc_post(r.source, r.source_id, null, '', null, '[]'::jsonb);
    cnt[3] := cnt[3] + 1;
  end loop;

  perform bank_auto();
  res := jsonb_build_object('ok', true, 'created', cnt[1], 'replaced', cnt[2], 'cancelled', cnt[3], 'at', now());
  update acc_settings set last_sync = now(), last_sync_result = res where id = 1;
  return res;
end $$;
revoke execute on function public.acc_sync_run() from public, anon, authenticated;

create or replace function public.acc_sync() returns jsonb
language plpgsql security definer set search_path = public as $$
begin
  if not is_admin() then raise exception 'réservé à l''administrateur'; end if;
  return acc_sync_run();
end $$;
grant execute on function public.acc_sync() to authenticated;

------------------------------------------------------------------------------------------------
-- 7. Relevé bancaire : import, rapprochement, À classer, règles
------------------------------------------------------------------------------------------------
create or replace function public.bank_post(p_line uuid) returns int
language plpgsql security definer set search_path = public as $$
declare l bank_lines;
begin
  select * into l from bank_lines where id = p_line;
  if l.status = 'classified' and l.account is not null then
    return acc_post('bank', l.id::text, l.day, left(coalesce(nullif(trim(coalesce(l.counterpart, '') || ' ' || coalesce(l.title, '')), ''), 'Banco')
                    || coalesce(' · ' || l.note, ''), 300), 'BCO-' || l.num,
                    jsonb_build_array(acc_l('1.1.1.01', l.amount_cents), acc_l(l.account, -l.amount_cents)));
  end if;
  return acc_post('bank', l.id::text, null, '', null, '[]'::jsonb);
end $$;
revoke execute on function public.bank_post(uuid) from public, anon, authenticated;

-- Rapprochement automatique d'une ligne du relevé avec un événement déjà en comptabilité (pas de double écriture),
-- sinon une règle mémorisée la classe. Le reste reste « À classer ».
create or replace function public.bank_auto() returns int
language plpgsql security definer set search_path = public as $$
declare l bank_lines; mk text; mi text; ru bank_rules; n int := 0; txt text;
begin
  for l in select * from bank_lines where status = 'pending' order by day, num for update loop
    mk := null; mi := null;
    if l.amount_cents > 0 then
      select 'payment', y.id::text into mk, mi from payments y
       where y.status = 'verified' and coalesce(y.received_cents, y.amount_cents) = l.amount_cents and abs(ct_day(y.verified_at) - l.day) <= 7
         and not exists (select 1 from bank_lines b where b.match_kind = 'payment' and b.match_id = y.id::text)
       order by (y.pix_ref is not null and y.pix_ref = l.e2e) desc, abs(ct_day(y.verified_at) - l.day) limit 1;
      if mk is null then
        select 'adj', a.id::text into mk, mi from adjustments a
         where a.partner_status = 'settled' and a.delta_cents = l.amount_cents and abs(ct_day(a.settled_at) - l.day) <= 7
           and not exists (select 1 from bank_lines b where b.match_kind = 'adj' and b.match_id = a.id::text) limit 1;
      end if;
      if mk is null then
        select 'expense', x.id::text into mk, mi from kombrio_expenses x
         where x.category = 'pix_validation_return' and -x.amount_cents = l.amount_cents and abs(ct_day(x.created_at) - l.day) <= 7
           and not exists (select 1 from bank_lines b where b.match_kind = 'expense' and b.match_id = x.id::text) limit 1;
      end if;
    else
      select 'payout', p.id::text into mk, mi from payouts p
       where p.status = 'paid' and ((l.e2e is not null and p.inter_e2e = l.e2e)
             or (p.amount_cents = -l.amount_cents and abs(ct_day(p.paid_at) - l.day) <= 7))
         and not exists (select 1 from bank_lines b where b.match_kind = 'payout' and b.match_id = p.id::text)
       order by (l.e2e is not null and p.inter_e2e = l.e2e) desc, abs(ct_day(p.paid_at) - l.day) limit 1;
      if mk is null then
        select 'expense', x.id::text into mk, mi from kombrio_expenses x
         where x.category in ('pix_validation', 'bank_fee') and x.amount_cents = -l.amount_cents
           and ((l.e2e is not null and x.reference = l.e2e) or abs(ct_day(x.created_at) - l.day) <= 3)
           and not exists (select 1 from bank_lines b where b.match_kind = 'expense' and b.match_id = x.id::text)
         order by (l.e2e is not null and x.reference = l.e2e) desc limit 1;
      end if;
      if mk is null then
        select 'inss', d.id::text into mk, mi from inss_declarations d
         where d.status = 'paid' and d.inss_cents + d.darf_extra_cents = -l.amount_cents
           and abs(coalesce(d.paid_on, ct_day(d.paid_at)) - l.day) <= 10
           and not exists (select 1 from bank_lines b where b.match_kind = 'inss' and b.match_id = d.id::text) limit 1;
      end if;
      if mk is null then
        select 'reward', w.id::text into mk, mi from referral_rewards w
         where w.status = 'paid' and w.reward_cents = -l.amount_cents
           and ((l.e2e is not null and w.pix_ref = l.e2e) or abs(ct_day(w.paid_at) - l.day) <= 7)
           and not exists (select 1 from bank_lines b where b.match_kind = 'reward' and b.match_id = w.id::text) limit 1;
      end if;
      if mk is null then
        select 'adj', a.id::text into mk, mi from adjustments a
         where a.partner_status = 'settled' and a.delta_cents = l.amount_cents and abs(ct_day(a.settled_at) - l.day) <= 7
           and not exists (select 1 from bank_lines b where b.match_kind = 'adj' and b.match_id = a.id::text) limit 1;
      end if;
      if mk is null then   -- frais saisi par l'admin, payé par la banque
        select 'expense_simple', x.id::text into mk, mi from acc_expenses x
         where x.status = 'active' and x.paid_by = 'bank' and x.cents = -l.amount_cents and abs(x.day - l.day) <= 5
           and not exists (select 1 from bank_lines b where b.match_kind = 'expense_simple' and b.match_id = x.id::text)
         order by abs(x.day - l.day) limit 1;
      end if;
    end if;
    if mk is not null then
      update bank_lines set status = 'matched', match_kind = mk, match_id = mi, done_at = now() where id = l.id;
      n := n + 1; continue;
    end if;
    txt := upper(coalesce(l.title, '') || ' ' || coalesce(l.description, '') || ' ' || coalesce(l.counterpart, ''));
    select * into ru from bank_rules r
     where (r.direction = '*' or (r.direction = 'C') = (l.amount_cents > 0)) and txt like '%' || upper(r.pattern) || '%'
       and exists (select 1 from acc_accounts a where a.code = r.account and a.analytic and a.active)
     order by length(r.pattern) desc limit 1;
    if found then
      update bank_lines set status = 'classified', account = ru.account, rule_id = ru.id, done_at = now() where id = l.id;
      update bank_rules set uses = uses + 1 where id = ru.id;
      perform bank_post(l.id);
      n := n + 1;
    end if;
  end loop;
  return n;
end $$;
revoke execute on function public.bank_auto() from public, anon, authenticated;

-- Import (API Inter, OFX ou CSV) : une ligne déjà connue est ignorée ; avant la date de départ → « ignorée ».
-- p_lines : [{ext_id, day, amount_cents, kind, title, description, e2e, counterpart, counterpart_doc}]
create or replace function public.bank_import(p_lines jsonb, p_origin text default 'api', p_balance_cents bigint default null,
                                              p_balance_at timestamptz default null) returns jsonb
language plpgsql security definer set search_path = public as $$
declare x jsonb; n_new int := 0; n_old int := 0; st date := acc_start(); auto int; rc int;
begin
  if not is_admin() then raise exception 'réservé à l''administrateur'; end if;
  if p_origin not in ('api', 'ofx', 'csv') then raise exception 'origine inconnue'; end if;
  if jsonb_typeof(coalesce(p_lines, '[]'::jsonb)) <> 'array' or jsonb_array_length(coalesce(p_lines, '[]'::jsonb)) > 5000 then
    raise exception 'relevé invalide';
  end if;
  for x in select * from jsonb_array_elements(coalesce(p_lines, '[]'::jsonb)) loop
    if coalesce((x->>'amount_cents')::bigint, 0) = 0 or x->>'day' is null or coalesce(x->>'ext_id', '') = '' then continue; end if;
    insert into bank_lines (ext_id, day, amount_cents, kind, title, description, e2e, counterpart, counterpart_doc, origin, status)
    values (left(x->>'ext_id', 120), (x->>'day')::date, (x->>'amount_cents')::bigint, left(x->>'kind', 60), left(x->>'title', 200),
            left(x->>'description', 300), nullif(left(x->>'e2e', 60), ''), left(x->>'counterpart', 160),
            nullif(regexp_replace(coalesce(x->>'counterpart_doc', ''), '\D', '', 'g'), ''), p_origin,
            case when st is not null and (x->>'day')::date < st then 'ignored' else 'pending' end)
    on conflict (bank, ext_id) do nothing;
    get diagnostics rc = row_count;
    if rc > 0 then n_new := n_new + 1; else n_old := n_old + 1; end if;
  end loop;
  update bank_state set last_import = now(), last_origin = p_origin,
         balance_cents = coalesce(p_balance_cents, balance_cents),
         balance_at = case when p_balance_cents is not null then coalesce(p_balance_at, now()) else balance_at end
   where id = 1;
  auto := bank_auto();
  perform log_event('admin', 'bank_import', null, null, null, jsonb_build_object('origin', p_origin, 'new', n_new, 'known', n_old, 'auto', auto));
  return jsonb_build_object('ok', true, 'new', n_new, 'known', n_old, 'auto', auto,
                            'pending', (select count(*) from bank_lines where status = 'pending'));
end $$;
grant execute on function public.bank_import(jsonb, text, bigint, timestamptz) to authenticated;

-- Classer une ligne (compte + note + reçu ; règle mémorisée si demandé) ; la déclasser ; l'ignorer.
create or replace function public.bank_classify(p_line uuid, p_account text, p_note text default null, p_rule text default null,
                                                p_file jsonb default null) returns jsonb
language plpgsql security definer set search_path = public as $$
declare l bank_lines; e bigint; ru bigint;
begin
  if not is_admin() then raise exception 'réservé à l''administrateur'; end if;
  select * into l from bank_lines where id = p_line for update;
  if not found or l.status not in ('pending', 'ignored') then return jsonb_build_object('ok', false, 'reason', 'state'); end if;
  if not exists (select 1 from acc_accounts where code = p_account and analytic and active) or p_account = '1.1.1.01' then
    return jsonb_build_object('ok', false, 'reason', 'account');
  end if;
  if acc_is_closed(l.day) then return jsonb_build_object('ok', false, 'reason', 'closed'); end if;
  if coalesce(trim(p_rule), '') <> '' then
    insert into bank_rules (pattern, direction, account) values (upper(trim(p_rule)), case when l.amount_cents > 0 then 'C' else 'D' end, p_account)
    on conflict (pattern, direction) do update set account = excluded.account returning id into ru;
  end if;
  update bank_lines set status = 'classified', account = p_account, note = nullif(left(trim(coalesce(p_note, '')), 300), ''),
         rule_id = ru, done_at = now() where id = l.id;
  perform bank_post(l.id);
  select id into e from acc_entries where source = 'bank' and source_id = l.id::text and reverses is null and reversed_by is null;
  if p_file is not null and e is not null then
    insert into acc_files (entry_id, file) values (e, p_file) on conflict (entry_id) do update set file = excluded.file;
  end if;
  -- Les autres lignes « À classer » qui suivent la nouvelle règle sont classées tout de suite.
  if ru is not null then perform bank_auto(); end if;
  return jsonb_build_object('ok', true, 'entry', e);
end $$;
grant execute on function public.bank_classify(uuid, text, text, text, jsonb) to authenticated;

create or replace function public.bank_set(p_line uuid, p_status text, p_note text default null) returns jsonb
language plpgsql security definer set search_path = public as $$
declare l bank_lines;
begin
  if not is_admin() then raise exception 'réservé à l''administrateur'; end if;
  if p_status not in ('pending', 'ignored') then return jsonb_build_object('ok', false, 'reason', 'status'); end if;
  select * into l from bank_lines where id = p_line for update;
  if not found then return jsonb_build_object('ok', false, 'reason', 'line'); end if;
  if l.status = 'classified' and acc_is_closed(l.day) then return jsonb_build_object('ok', false, 'reason', 'closed'); end if;
  if p_status = 'ignored' and coalesce(trim(p_note), '') = '' then return jsonb_build_object('ok', false, 'reason', 'note'); end if;
  update bank_lines set status = p_status, account = null, match_kind = null, match_id = null, rule_id = null,
         note = case when p_status = 'ignored' then left(trim(p_note), 300) else note end,
         done_at = case when p_status = 'ignored' then now() end where id = l.id;
  perform bank_post(l.id);   -- une ligne déclassée perd son écriture (contre-écriture)
  return jsonb_build_object('ok', true);
end $$;
grant execute on function public.bank_set(uuid, text, text) to authenticated;

create or replace function public.bank_rule_delete(p_id bigint) returns boolean
language plpgsql security definer set search_path = public as $$
begin
  if not is_admin() then raise exception 'réservé à l''administrateur'; end if;
  delete from bank_rules where id = p_id;
  return found;
end $$;
grant execute on function public.bank_rule_delete(bigint) to authenticated;

------------------------------------------------------------------------------------------------
-- 8. Saisies de l'admin : réglages, comptes, pró-labore, capital, écriture manuelle, contre-écriture
------------------------------------------------------------------------------------------------
create or replace function public.acc_settings_save(p_start date, p_anexo text) returns jsonb
language plpgsql security definer set search_path = public as $$
begin
  if not is_admin() then raise exception 'réservé à l''administrateur'; end if;
  if p_anexo not in ('III', 'V', 'fator_r') then return jsonb_build_object('ok', false, 'reason', 'anexo'); end if;
  if p_start is not null and exists (select 1 from acc_periods where closed_at is not null) and p_start is distinct from acc_start() then
    return jsonb_build_object('ok', false, 'reason', 'closed');
  end if;
  update acc_settings set start_date = p_start, anexo = p_anexo, updated_at = now() where id = 1;
  perform log_event('admin', 'acc_settings', null, null, null, jsonb_build_object('start', p_start, 'anexo', p_anexo));
  return jsonb_build_object('ok', true, 'sync', acc_sync_run());
end $$;
grant execute on function public.acc_settings_save(date, text) to authenticated;

create or replace function public.acc_prolabore_set(p_from date, p_cents bigint, p_note text default null) returns jsonb
language plpgsql security definer set search_path = public as $$
declare m date := date_trunc('month', p_from)::date;
begin
  if not is_admin() then raise exception 'réservé à l''administrateur'; end if;
  if p_cents is null or p_cents < 0 then return jsonb_build_object('ok', false, 'reason', 'amount'); end if;
  if acc_is_closed(m) then return jsonb_build_object('ok', false, 'reason', 'closed'); end if;
  insert into acc_prolabore (valid_from, cents, note) values (m, p_cents, nullif(trim(coalesce(p_note, '')), ''))
  on conflict (valid_from) do update set cents = excluded.cents, note = excluded.note;
  perform log_event('admin', 'acc_prolabore', null, null, null, jsonb_build_object('from', m, 'cents', p_cents));
  return jsonb_build_object('ok', true, 'sync', acc_sync_run());
end $$;
grant execute on function public.acc_prolabore_set(date, bigint, text) to authenticated;

create or replace function public.acc_account_save(p_code text, p_name_pt text, p_name_fr text, p_ext text, p_active boolean default true) returns jsonb
language plpgsql security definer set search_path = public as $$
declare a acc_accounts; parent acc_accounts; c text := trim(coalesce(p_code, ''));
begin
  if not is_admin() then raise exception 'réservé à l''administrateur'; end if;
  select * into a from acc_accounts where code = c;
  if found then
    if a.system and not coalesce(p_active, true) then return jsonb_build_object('ok', false, 'reason', 'system'); end if;
    update acc_accounts set name_pt = coalesce(nullif(trim(p_name_pt), ''), name_pt), name_fr = coalesce(nullif(trim(p_name_fr), ''), name_fr),
           ext_code = nullif(trim(coalesce(p_ext, '')), ''), active = coalesce(p_active, true) where code = c;
  else
    select * into parent from acc_accounts where code = regexp_replace(c, '\.[0-9]+$', '');
    if not found or parent.analytic or c !~ '^[1-4](\.[0-9]{1,2}){3}$' then return jsonb_build_object('ok', false, 'reason', 'code'); end if;
    if coalesce(trim(p_name_pt), '') = '' then return jsonb_build_object('ok', false, 'reason', 'name'); end if;
    insert into acc_accounts (code, name_pt, name_fr, kind, nature, analytic, ext_code, sort)
    values (c, trim(p_name_pt), coalesce(nullif(trim(p_name_fr), ''), trim(p_name_pt)), parent.kind, parent.nature, true,
            nullif(trim(coalesce(p_ext, '')), ''), parent.sort);
  end if;
  return jsonb_build_object('ok', true);
end $$;
grant execute on function public.acc_account_save(text, text, text, text, boolean) to authenticated;

-- Écriture manuelle : lignes [{a, c}] (+ débit, − crédit), équilibrées, motif obligatoire, pièce jointe facultative.
create or replace function public.acc_manual(p_day date, p_memo text, p_doc text, p_lines jsonb, p_file jsonb default null,
                                             p_source text default 'manual') returns jsonb
language plpgsql security definer set search_path = public as $$
declare e bigint; x jsonb; v_id text := gen_random_uuid()::text;
begin
  if not is_admin() then raise exception 'réservé à l''administrateur'; end if;
  if p_source not in ('manual', 'capital') then raise exception 'origine'; end if;
  if coalesce(trim(p_memo), '') = '' then return jsonb_build_object('ok', false, 'reason', 'memo'); end if;
  if p_day is null or p_day > ct_day(now()) then return jsonb_build_object('ok', false, 'reason', 'day'); end if;
  if acc_is_closed(p_day) then return jsonb_build_object('ok', false, 'reason', 'closed'); end if;
  if jsonb_typeof(p_lines) <> 'array' or jsonb_array_length(p_lines) < 2 then return jsonb_build_object('ok', false, 'reason', 'lines'); end if;
  for x in select * from jsonb_array_elements(p_lines) loop
    if not exists (select 1 from acc_accounts where code = x->>'a' and analytic and active) then return jsonb_build_object('ok', false, 'reason', 'account'); end if;
  end loop;
  if (select sum((j->>'c')::bigint) from jsonb_array_elements(p_lines) j) <> 0 then return jsonb_build_object('ok', false, 'reason', 'balance'); end if;
  perform acc_post(p_source, v_id, p_day, trim(p_memo), nullif(trim(coalesce(p_doc, '')), ''), p_lines);
  select max(e2.id) into e from acc_entries e2 where e2.source = p_source and e2.source_id = v_id;
  if p_file is not null then insert into acc_files (entry_id, file) values (e, p_file); end if;
  perform log_event('admin', 'acc_manual', null, null, null, jsonb_build_object('entry', e, 'memo', trim(p_memo)));
  return jsonb_build_object('ok', true, 'entry', e);
end $$;
grant execute on function public.acc_manual(date, text, text, jsonb, jsonb, text) to authenticated;

-- Annuler une écriture manuelle (contre-écriture datée du jour si son mois est clos). Les écritures automatiques suivent l'app.
create or replace function public.acc_reverse(p_entry bigint, p_reason text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare e acc_entries;
begin
  if not is_admin() then raise exception 'réservé à l''administrateur'; end if;
  if coalesce(trim(p_reason), '') = '' then return jsonb_build_object('ok', false, 'reason', 'memo'); end if;
  select * into e from acc_entries where id = p_entry and reverses is null and reversed_by is null;
  if not found or e.source not in ('manual', 'capital') then return jsonb_build_object('ok', false, 'reason', 'state'); end if;
  perform acc_post(e.source, e.source_id, null, '', null, '[]'::jsonb);
  perform log_event('admin', 'acc_reverse', null, null, null, jsonb_build_object('entry', e.id, 'reason', trim(p_reason)));
  return jsonb_build_object('ok', true);
end $$;
grant execute on function public.acc_reverse(bigint, text) to authenticated;

create or replace function public.acc_file(p_entry bigint) returns jsonb
language plpgsql security definer set search_path = public as $$
declare f jsonb;
begin
  if is_contador() then perform contador_guard('contador_file', jsonb_build_object('kind', 'acc', 'entry', p_entry));
  elsif not is_admin() then raise exception 'réservé'; end if;
  select file into f from acc_files where entry_id = p_entry;
  return f;
end $$;
grant execute on function public.acc_file(bigint) to authenticated;

-- Frais saisis simplement : ajouter, annuler (contre-écriture), liste.
create or replace function public.acc_expense_add(p_day date, p_supplier text, p_cents bigint, p_account text, p_paid_by text,
                                                  p_note text default null, p_file jsonb default null) returns jsonb
language plpgsql security definer set search_path = public as $$
declare x acc_expenses;
begin
  if not is_admin() then raise exception 'réservé à l''administrateur'; end if;
  if p_day is null or p_day > ct_day(now()) then return jsonb_build_object('ok', false, 'reason', 'day'); end if;
  if coalesce(trim(p_supplier), '') = '' then return jsonb_build_object('ok', false, 'reason', 'supplier'); end if;
  if coalesce(p_cents, 0) <= 0 then return jsonb_build_object('ok', false, 'reason', 'amount'); end if;
  if p_paid_by not in ('bank', 'partner', 'cash') then return jsonb_build_object('ok', false, 'reason', 'paid_by'); end if;
  if not exists (select 1 from acc_accounts where code = p_account and analytic and active and kind = 'despesa') then
    return jsonb_build_object('ok', false, 'reason', 'account');
  end if;
  if acc_is_closed(p_day) then return jsonb_build_object('ok', false, 'reason', 'closed'); end if;
  insert into acc_expenses (day, supplier, cents, account, paid_by, note, file, created_by)
  values (p_day, left(trim(p_supplier), 120), p_cents, p_account, p_paid_by, nullif(left(trim(coalesce(p_note, '')), 300), ''), p_file, auth.uid())
  returning * into x;
  perform log_event('admin', 'acc_expense_add', null, null, null, jsonb_build_object('num', x.num, 'cents', p_cents, 'account', p_account, 'paid_by', p_paid_by));
  if acc_start() is not null then perform acc_sync_run(); end if;
  return jsonb_build_object('ok', true, 'num', x.num);
end $$;
grant execute on function public.acc_expense_add(date, text, bigint, text, text, text, jsonb) to authenticated;

create or replace function public.acc_expense_cancel(p_id uuid, p_reason text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare x acc_expenses;
begin
  if not is_admin() then raise exception 'réservé à l''administrateur'; end if;
  if coalesce(trim(p_reason), '') = '' then return jsonb_build_object('ok', false, 'reason', 'memo'); end if;
  update acc_expenses set status = 'cancelled', note = left(coalesce(note || ' · ', '') || 'Anulado: ' || trim(p_reason), 300)
   where id = p_id and status = 'active' returning * into x;
  if not found then return jsonb_build_object('ok', false, 'reason', 'state'); end if;
  update bank_lines set status = 'pending', match_kind = null, match_id = null, done_at = null
   where match_kind = 'expense_simple' and match_id = p_id::text;
  perform log_event('admin', 'acc_expense_cancel', null, null, null, jsonb_build_object('num', x.num, 'reason', trim(p_reason)));
  if acc_start() is not null then perform acc_sync_run(); end if;
  return jsonb_build_object('ok', true);
end $$;
grant execute on function public.acc_expense_cancel(uuid, text) to authenticated;

create or replace function public.acc_expenses_list(p_from date, p_to date) returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
  if not is_admin() then raise exception 'réservé à l''administrateur'; end if;
  return (select coalesce(jsonb_agg(jsonb_build_object('id', x.id, 'num', x.num, 'day', x.day, 'supplier', x.supplier, 'cents', x.cents,
            'account', x.account, 'paid_by', x.paid_by, 'note', x.note, 'status', x.status, 'has_file', x.file is not null,
            'entry', (select e.id from acc_entries e where e.source = 'expense_simple' and e.source_id = x.id::text and e.reverses is null and e.reversed_by is null),
            'bank_matched', exists (select 1 from bank_lines b where b.match_kind = 'expense_simple' and b.match_id = x.id::text))
            order by x.day desc, x.num desc), '[]'::jsonb)
          from acc_expenses x where x.day between p_from and p_to);
end $$;
grant execute on function public.acc_expenses_list(date, date) to authenticated;

create or replace function public.acc_expense_file(p_id uuid) returns jsonb
language sql stable security definer set search_path = public as $$
  select case when is_admin() then (select file from acc_expenses where id = p_id) end
$$;
grant execute on function public.acc_expense_file(uuid) to authenticated;

-- Espace de pilotage : chiffres réels (24 derniers mois), soldes et paramètres ; les simulations se font à l'écran.
create or replace function public.acc_pilot_save(p_salario_minimo_cents bigint, p_reserve_cents bigint) returns jsonb
language plpgsql security definer set search_path = public as $$
begin
  if not is_admin() then raise exception 'réservé à l''administrateur'; end if;
  if coalesce(p_salario_minimo_cents, 1) <= 0 or coalesce(p_reserve_cents, 0) < 0 then return jsonb_build_object('ok', false, 'reason', 'amount'); end if;
  update acc_settings set salario_minimo_cents = p_salario_minimo_cents, reserve_cents = coalesce(p_reserve_cents, 0), updated_at = now() where id = 1;
  return jsonb_build_object('ok', true);
end $$;
grant execute on function public.acc_pilot_save(bigint, bigint) to authenticated;

create or replace function public.acc_pilot() returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare today date := ct_day(now()); m0 date := date_trunc('month', ct_day(now()))::date; s acc_settings; r tax_rules; ceil bigint;
begin
  if not is_admin() then raise exception 'réservé à l''administrateur'; end if;
  select * into s from acc_settings where id = 1;
  select * into r from tax_rules where kind = 'irrf_pf' and valid_from <= today and (valid_to is null or valid_to >= today) order by valid_from desc limit 1;
  select ceiling_cents into ceil from tax_rules where kind = 'inss_ci' and valid_from <= today and (valid_to is null or valid_to >= today) order by valid_from desc limit 1;
  return jsonb_build_object(
    'start', acc_start(), 'anexo', s.anexo, 'regime', (select tax_regime from admin_settings where id = 1),
    'salario_minimo_cents', s.salario_minimo_cents, 'reserve_cents', s.reserve_cents, 'inss_teto_cents', ceil,
    'irrf_pf', case when r.id is null then null else jsonb_build_object('brackets', r.brackets, 'params', r.params, 'valid_from', r.valid_from) end,
    'simples', (select coalesce(jsonb_agg(jsonb_build_object('anexo', t.anexo, 'faixa', t.faixa, 'up_to_cents', t.up_to_cents, 'rate', t.rate,
                  'deduction_cents', t.deduction_cents, 'valid_from', t.valid_from) order by t.anexo, t.valid_from, t.faixa), '[]'::jsonb) from acc_simples_tables t),
    'months', (select coalesce(jsonb_agg(jsonb_build_object('mes', to_char(g.m, 'YYYY-MM'),
                  'receita_cents', -acc_sum('3.1', g.m::date, (g.m + interval '1 month - 1 day')::date),
                  'prolabore_cents', acc_sum('4.1.1.05', g.m::date, (g.m + interval '1 month - 1 day')::date),
                  'despesas_cents', acc_sum('4', g.m::date, (g.m + interval '1 month - 1 day')::date),
                  'das_cents', acc_sum('3.2', g.m::date, (g.m + interval '1 month - 1 day')::date)) order by g.m), '[]'::jsonb)
               from generate_series(m0 - interval '23 months', m0, interval '1 month') g(m)),
    'das_mes', acc_das(m0),
    'banco_cents', acc_sum('1.1.1', null, today, false),
    'fundos_terceiros_cents', -acc_sum('2.1.1', null, today, false),
    'dividas_fiscais_cents', -(acc_sum('2.1.2', null, today, false) + acc_sum('2.1.3.01', null, today, false) + acc_sum('2.1.3.02', null, today, false)),
    'socio_a_reembolsar_cents', -acc_sum('2.1.3.03', null, today, false),
    'a_receber_cents', acc_sum('1.1.2', null, today, false),
    -- Bénéfice disponible : résultats accumulés + résultat non clôturé − dividendes déjà distribués.
    'lucro_disponivel_cents', -(acc_sum('2.3.2', null, today, false) + acc_sum('3', null, today, false) + acc_sum('4', null, today, false))
  );
end $$;
grant execute on function public.acc_pilot() to authenticated;

------------------------------------------------------------------------------------------------
-- 9. Clôtures (mois, année)
------------------------------------------------------------------------------------------------
create or replace function public.acc_close_month(p_month date, p_force boolean default false) returns jsonb
language plpgsql security definer set search_path = public as $$
declare m date := date_trunc('month', p_month)::date; me date := (date_trunc('month', p_month) + interval '1 month - 1 day')::date;
  st date := acc_start(); n int; tot jsonb; sh text;
begin
  if not is_admin() then raise exception 'réservé à l''administrateur'; end if;
  if st is null then return jsonb_build_object('ok', false, 'reason', 'start'); end if;
  if me >= ct_day(now()) then return jsonb_build_object('ok', false, 'reason', 'not_ended'); end if;
  if acc_is_closed(m) then return jsonb_build_object('ok', false, 'reason', 'already'); end if;
  if me < st then return jsonb_build_object('ok', false, 'reason', 'before_start'); end if;
  if exists (select 1 from generate_series(date_trunc('month', st), m - interval '1 month', interval '1 month') g(x) where not acc_is_closed(g.x::date)) then
    return jsonb_build_object('ok', false, 'reason', 'previous');
  end if;
  perform acc_sync_run();
  select count(*) into n from bank_lines where status = 'pending' and day between m and me;
  if n > 0 and not coalesce(p_force, false) then return jsonb_build_object('ok', false, 'reason', 'pending', 'count', n); end if;
  select coalesce(jsonb_object_agg(account, s), '{}'::jsonb) into tot
  from (select l.account, sum(l.amount_cents) s from acc_lines l join acc_entries e on e.id = l.entry_id where e.day between m and me group by 1) z;
  select encode(sha256(convert_to(coalesce(string_agg(e.id::text || ':' || e.day::text || ':' || l.account || ':' || l.amount_cents::text, '|' order by e.id, l.id), ''), 'UTF8')), 'hex')
    into sh from acc_entries e join acc_lines l on l.entry_id = e.id where e.day between m and me;
  insert into acc_periods (month, closed_at, closed_by, totals, sha256) values (m, now(), auth.uid(), tot, sh)
  on conflict (month) do update set closed_at = now(), closed_by = auth.uid(), totals = excluded.totals, sha256 = excluded.sha256;
  perform log_event('admin', 'acc_close_month', null, null, null, jsonb_build_object('month', m, 'sha256', sh, 'pending_bank', n));
  return jsonb_build_object('ok', true, 'sha256', sh, 'pending_bank', n);
end $$;
grant execute on function public.acc_close_month(date, boolean) to authenticated;

-- Rouvrir le dernier mois clos (motif obligatoire, noté au journal). Impossible si l'année est clôturée.
create or replace function public.acc_reopen_month(p_month date, p_reason text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare m date := date_trunc('month', p_month)::date;
begin
  if not is_admin() then raise exception 'réservé à l''administrateur'; end if;
  if coalesce(trim(p_reason), '') = '' then return jsonb_build_object('ok', false, 'reason', 'memo'); end if;
  if not acc_is_closed(m) or exists (select 1 from acc_periods where month > m and closed_at is not null) then
    return jsonb_build_object('ok', false, 'reason', 'last');
  end if;
  if exists (select 1 from acc_entries where source = 'year_close' and source_id = to_char(m, 'YYYY') and reversed_by is null and reverses is null) then
    return jsonb_build_object('ok', false, 'reason', 'year');
  end if;
  update acc_periods set closed_at = null, reopen_note = left(trim(p_reason), 300) where month = m;
  perform log_event('admin', 'acc_reopen_month', null, null, null, jsonb_build_object('month', m, 'reason', trim(p_reason)));
  return jsonb_build_object('ok', true);
end $$;
grant execute on function public.acc_reopen_month(date, text) to authenticated;

-- Clôture annuelle : recettes et dépenses de l'année → « lucros ou prejuízos acumulados » (au 31/12).
create or replace function public.acc_close_year(p_year int) returns jsonb
language plpgsql security definer set search_path = public as $$
declare d1 date := make_date(p_year, 1, 1); d2 date := make_date(p_year, 12, 31); st date := acc_start(); ln jsonb; res bigint;
begin
  if not is_admin() then raise exception 'réservé à l''administrateur'; end if;
  if st is null or d2 < st then return jsonb_build_object('ok', false, 'reason', 'start'); end if;
  if exists (select 1 from generate_series(date_trunc('month', greatest(d1, st)), date_trunc('month', d2), interval '1 month') g(x) where not acc_is_closed(g.x::date)) then
    return jsonb_build_object('ok', false, 'reason', 'months');
  end if;
  select coalesce(jsonb_agg(acc_l(account, -s)), '[]'::jsonb), coalesce(sum(s), 0) into ln, res
  from (select l.account, sum(l.amount_cents) s from acc_lines l join acc_entries e on e.id = l.entry_id
        where e.day between d1 and d2 and e.source <> 'year_close' and (l.account like '3%' or l.account like '4%') group by 1 having sum(l.amount_cents) <> 0) z;
  ln := ln || jsonb_build_array(acc_l('2.3.2.01', res));
  perform set_config('acc.override', 'on', true);
  perform acc_post('year_close', p_year::text, d2, 'Encerramento do exercício ' || p_year, null, ln);
  perform set_config('acc.override', '', true);
  perform log_event('admin', 'acc_close_year', null, null, null, jsonb_build_object('year', p_year, 'result_cents', -res));
  return jsonb_build_object('ok', true, 'resultado_cents', -res);
end $$;
grant execute on function public.acc_close_year(int) to authenticated;

------------------------------------------------------------------------------------------------
-- 10. Rapports (admin et comptable de la LTDA, lecture seule, notés au journal pour le comptable)
------------------------------------------------------------------------------------------------
create or replace function public.acc_report(p_kind text, p_from date default null, p_to date default null, p_account text default null,
                                             p_export boolean default false) returns jsonb
language plpgsql security definer set search_path = public as $$
declare d1 date := coalesce(p_from, date_trunc('year', ct_day(now()))::date); d2 date := coalesce(p_to, ct_day(now()));
  r jsonb := '[]'::jsonb; y int := extract(year from d2)::int; e record; dl jsonb; cl jsonb; i int; j int; v bigint; m date; das jsonb;
begin
  if p_kind not in ('plano', 'diario', 'razao', 'balancete', 'dre', 'balanco', 'lancamentos', 'das', 'dividas', 'defis') then
    raise exception 'tipo desconhecido';
  end if;
  if d2 < d1 or d2 - d1 > 1830 then raise exception 'período inválido'; end if;
  if is_contador() then
    perform contador_guard(case when p_export then 'contador_export' else 'contador_view' end,
                           jsonb_build_object('kind', 'acc_' || p_kind, 'from', d1, 'to', d2));
  elsif not is_admin() then
    raise exception 'réservé à l''administrateur ou au comptable';
  end if;

  if p_kind = 'plano' then
    select coalesce(jsonb_agg(jsonb_build_object('codigo', a.code, 'conta', a.name_pt, 'conta_fr', a.name_fr, 'grupo', a.kind,
             'natureza', a.nature, 'analitica', a.analytic, 'codigo_escritorio', a.ext_code, 'ativa', a.active) order by a.code), '[]'::jsonb)
      into r from acc_accounts a;

  elsif p_kind = 'diario' then
    select coalesce(jsonb_agg(jsonb_build_object('lancamento', x.id, 'data', x.day, 'historico', x.memo, 'documento', x.doc, 'origem', x.source,
             'conta', l.account, 'conta_nome', a.name_pt, 'conta_nome_fr', a.name_fr, 'codigo_escritorio', a.ext_code,
             'debito_cents', greatest(l.amount_cents, 0), 'credito_cents', greatest(-l.amount_cents, 0), 'estorno_de', x.reverses,
             'annule', x.reversed_by is not null, 'anexo', exists (select 1 from acc_files f where f.entry_id = x.id)) order by x.day, x.id, l.amount_cents desc, l.id), '[]'::jsonb)
      into r from acc_entries x join acc_lines l on l.entry_id = x.id join acc_accounts a on a.code = l.account
     where x.day between d1 and d2 and (p_account is null or l.account = p_account or l.account like p_account || '.%');

  elsif p_kind = 'razao' then
    with base as (
      select l.account, x.day, x.id, x.memo, x.doc, l.amount_cents c, l.id lid from acc_lines l join acc_entries x on x.id = l.entry_id
      where x.day between d1 and d2 and (p_account is null or l.account = p_account or l.account like p_account || '.%')),
    open_ as (select a.code, coalesce((select sum(l.amount_cents) from acc_lines l join acc_entries x on x.id = l.entry_id
                                        where l.account = a.code and x.day < d1), 0) s0
              from acc_accounts a where a.analytic and (p_account is null or a.code = p_account or a.code like p_account || '.%')),
    rows_ as (
      select b.account, b.day, b.id, b.memo, b.doc, b.c, b.lid, o.s0 + sum(b.c) over (partition by b.account order by b.day, b.id, b.lid) bal
      from base b join open_ o on o.code = b.account)
    select coalesce(jsonb_agg(jsonb_build_object('conta', z.account, 'conta_nome', a.name_pt, 'conta_nome_fr', a.name_fr, 'data', z.day,
             'lancamento', z.id, 'historico', z.memo, 'documento', z.doc,
             'debito_cents', greatest(z.c, 0), 'credito_cents', greatest(-z.c, 0),
             'saldo_cents', case when a.nature = 'D' then z.bal else -z.bal end) order by z.account, z.day, z.id, z.lid), '[]'::jsonb)
      into r from (
        select o.code account, d1 - 1 as day, null::bigint id, 'Saldo anterior' memo, null::text doc, 0::bigint c, 0::bigint lid, o.s0 bal
        from open_ o where o.s0 <> 0 or exists (select 1 from base b where b.account = o.code)
        union all select account, day, id, memo, doc, c, lid, bal from rows_) z join acc_accounts a on a.code = z.account;

  elsif p_kind = 'balancete' then
    with mv as (
      select l.account, sum(case when x.day < d1 then l.amount_cents else 0 end) s0,
             sum(case when x.day between d1 and d2 and l.amount_cents > 0 then l.amount_cents else 0 end) deb,
             sum(case when x.day between d1 and d2 and l.amount_cents < 0 then -l.amount_cents else 0 end) cre
      from acc_lines l join acc_entries x on x.id = l.entry_id where x.day <= d2 group by 1)
    select coalesce(jsonb_agg(jsonb_build_object('codigo', a.code, 'conta', a.name_pt, 'conta_fr', a.name_fr, 'analitica', a.analytic,
             'codigo_escritorio', a.ext_code, 'nivel', array_length(string_to_array(a.code, '.'), 1),
             'saldo_anterior_cents', (case when a.nature = 'D' then 1 else -1 end) * t.s0, 'debitos_cents', t.deb, 'creditos_cents', t.cre,
             'saldo_atual_cents', (case when a.nature = 'D' then 1 else -1 end) * (t.s0 + t.deb - t.cre)) order by a.code), '[]'::jsonb)
      into r
      from acc_accounts a
      cross join lateral (select coalesce(sum(mv.s0), 0) s0, coalesce(sum(mv.deb), 0) deb, coalesce(sum(mv.cre), 0) cre
                          from mv where mv.account = a.code or mv.account like a.code || '.%') t
     where t.s0 <> 0 or t.deb <> 0 or t.cre <> 0;

  elsif p_kind = 'dre' then
    -- DRE de l'année de p_to, mois par mois (colonnes « meses » 01…12), sans l'écriture de clôture annuelle.
    with lines(ordem, linha, linha_fr, prefixo, sinal, nivel) as (values
      (1, 'Receita bruta', 'Chiffre d''affaires brut', '3.1', -1, 1),
      (2, '(−) Simples Nacional', '(−) Simples Nacional', '3.2', -1, 1),
      (3, '= Receita líquida', '= Chiffre d''affaires net', '3.1|3.2', -1, 0),
      (4, 'Receitas financeiras', 'Produits financiers', '3.3', -1, 1),
      (5, '(−) Despesas operacionais', '(−) Charges d''exploitation', '4', -1, 1),
      (6, '= Resultado do período', '= Résultat de la période', '3|4', -1, 0)),
    mv as (select l.account, extract(month from x.day)::int mo, sum(l.amount_cents) s from acc_lines l join acc_entries x on x.id = l.entry_id
           where extract(year from x.day) = y and x.source <> 'year_close' group by 1, 2),
    det as (  -- détail par compte de dépense
      select 100 + row_number() over (order by a.code) ordem, '   ' || a.name_pt linha, '   ' || a.name_fr linha_fr, a.code prefixo, -1 sinal, 2 nivel
      from acc_accounts a where a.analytic and a.code like '4%' and exists (select 1 from mv where mv.account = a.code))
    select coalesce(jsonb_agg(jsonb_build_object('linha', q.linha, 'linha_fr', q.linha_fr, 'nivel', q.nivel, 'ano', y,
             'total_cents', q.tot, 'meses', q.meses) order by q.ord2), '[]'::jsonb)
      into r from (
        select case when ln.ordem >= 100 then 5 + ln.ordem / 1000.0 else ln.ordem end ord2, ln.linha, ln.linha_fr, ln.nivel,
               ln.sinal * coalesce((select sum(mv.s) from mv where exists (select 1 from unnest(string_to_array(ln.prefixo, '|')) p
                                     where mv.account = p or mv.account like p || '.%')), 0) tot,
               (select jsonb_object_agg(lpad(g::text, 2, '0'), ln.sinal * coalesce((select sum(mv.s) from mv where mv.mo = g and exists (
                         select 1 from unnest(string_to_array(ln.prefixo, '|')) p where mv.account = p or mv.account like p || '.%')), 0))
                  from generate_series(1, 12) g) meses
        from (select * from lines union all select * from det) ln) q;

  elsif p_kind = 'balanco' then
    with mv as (select l.account, sum(l.amount_cents) s from acc_lines l join acc_entries x on x.id = l.entry_id where x.day <= d2 group by 1),
    res as (select coalesce(sum(mv.s), 0) s from mv where mv.account like '3%' or mv.account like '4%')
    select coalesce(jsonb_agg(z.o order by z.k), '[]'::jsonb) into r from (
      select a.code k, jsonb_build_object('codigo', a.code, 'conta', a.name_pt, 'conta_fr', a.name_fr, 'nivel', array_length(string_to_array(a.code, '.'), 1),
             'saldo_cents', (case when a.nature = 'D' then 1 else -1 end) * t.s
               + case when a.code in ('2', '2.3') then -(select s from res) else 0 end) o
      from acc_accounts a cross join lateral (select coalesce(sum(mv.s), 0) s from mv where mv.account = a.code or mv.account like a.code || '.%') t
      where a.kind in ('ativo', 'passivo', 'pl') and (t.s <> 0 or a.code in ('1', '2', '2.3'))
      union all
      select '2.3.9', jsonb_build_object('codigo', '2.3.9', 'conta', 'Resultado do exercício (não encerrado)', 'conta_fr', 'Résultat de l''exercice (non clôturé)',
             'nivel', 3, 'saldo_cents', -(select s from res)) where (select s from res) <> 0) z;

  elsif p_kind = 'lancamentos' then
    -- Fichier pour les logiciels comptables : chaque écriture en paires débit / crédit (code de l'escritório si saisi).
    for e in select x.id, x.day, x.memo, x.doc from acc_entries x where x.day between d1 and d2 order by x.day, x.id loop
      select jsonb_agg(jsonb_build_array(coalesce(a.ext_code, a.code), l.amount_cents) order by l.amount_cents desc) into dl
        from acc_lines l join acc_accounts a on a.code = l.account where l.entry_id = e.id and l.amount_cents > 0;
      select jsonb_agg(jsonb_build_array(coalesce(a.ext_code, a.code), -l.amount_cents) order by l.amount_cents) into cl
        from acc_lines l join acc_accounts a on a.code = l.account where l.entry_id = e.id and l.amount_cents < 0;
      i := 0; j := 0;
      while i < jsonb_array_length(dl) and j < jsonb_array_length(cl) loop
        v := least((dl->i->>1)::bigint, (cl->j->>1)::bigint);
        r := r || jsonb_build_array(jsonb_build_object('data', e.day, 'conta_debito', dl->i->>0, 'conta_credito', cl->j->>0, 'valor_cents', v,
                                                       'historico', e.memo, 'documento', coalesce(e.doc, ''), 'lote', e.id));
        dl := jsonb_set(dl, array[i::text, '1'], to_jsonb((dl->i->>1)::bigint - v));
        cl := jsonb_set(cl, array[j::text, '1'], to_jsonb((cl->j->>1)::bigint - v));
        if (dl->i->>1)::bigint = 0 then i := i + 1; end if;
        if (cl->j->>1)::bigint = 0 then j := j + 1; end if;
      end loop;
    end loop;

  elsif p_kind = 'das' then
    for m in select generate_series(date_trunc('month', greatest(d1, coalesce(acc_start(), d1))), date_trunc('month', d2), interval '1 month')::date loop
      das := acc_das(m);
      if das is null then continue; end if;
      r := r || jsonb_build_array(das || jsonb_build_object('lancado_cents',
             coalesce((select sum(l.amount_cents) from acc_lines l join acc_entries x on x.id = l.entry_id
                       where x.source = 'das' and x.source_id = to_char(m, 'YYYY-MM') and l.account = '3.2.1.01'), 0)));
    end loop;

  elsif p_kind = 'dividas' then
    -- Dettes à payer : solde, et part en retard (échéance le 20 du mois suivant pour les impôts et l'INSS).
    with acc as (select a.code, a.name_pt, a.name_fr from acc_accounts a where a.code in ('2.1.1.01', '2.1.1.02', '2.1.1.03', '2.1.2.01', '2.1.2.02', '2.1.2.03', '2.1.2.04', '2.1.3.01', '2.1.3.02', '2.1.3.03')),
    t as (select acc.*, -acc_sum(acc.code, null, d2) bal,
                 -- crédits récents encore dans le délai : le mois en cours, et le mois précédent jusqu'au 20
                 coalesce((select -sum(l.amount_cents) from acc_lines l join acc_entries x on x.id = l.entry_id
                           where l.account = acc.code and l.amount_cents < 0
                             and x.day >= case when extract(day from d2) <= 20 then date_trunc('month', d2) - interval '1 month' else date_trunc('month', d2) end), 0) recent
          from acc)
    select coalesce(jsonb_agg(jsonb_build_object('conta', t.code, 'conta_nome', t.name_pt, 'conta_nome_fr', t.name_fr, 'saldo_cents', t.bal,
             'vencido_cents', case when t.code like '2.1.2.%' or t.code = '2.1.3.02' then greatest(0, t.bal - t.recent) else 0 end,
             'vencimento', case when t.code like '2.1.2.%' or t.code = '2.1.3.02'
                                then (date_trunc('month', d2) + case when extract(day from d2) <= 20 then interval '19 days' else interval '1 month 19 days' end)::date end)
             order by t.code), '[]'::jsonb)
      into r from t where t.bal <> 0;

  else   -- defis : chiffres de l'année (Declaração de Informações Socioeconômicas e Fiscais)
    d1 := make_date(y, 1, 1); d2 := make_date(y, 12, 31);
    r := jsonb_build_array(
      jsonb_build_object('item', 'Receita bruta do ano', 'item_fr', 'Chiffre d''affaires brut de l''année', 'valor_cents', -acc_sum('3.1', d1, d2)),
      jsonb_build_object('item', 'Simples Nacional apurado (DAS)', 'item_fr', 'Simples Nacional calculé (DAS)', 'valor_cents', acc_sum('3.2', d1, d2)),
      jsonb_build_object('item', 'Receitas financeiras', 'item_fr', 'Produits financiers', 'valor_cents', -acc_sum('3.3', d1, d2)),
      jsonb_build_object('item', 'Despesas', 'item_fr', 'Dépenses', 'valor_cents', acc_sum('4', d1, d2)),
      jsonb_build_object('item', 'Pró-labore (bruto)', 'item_fr', 'Pró-labore (brut)', 'valor_cents', acc_sum('4.1.1.05', d1, d2)),
      jsonb_build_object('item', 'Lucro contábil', 'item_fr', 'Bénéfice comptable', 'valor_cents', -(acc_sum('3', d1, d2) + acc_sum('4', d1, d2))),
      jsonb_build_object('item', 'Lucros distribuídos aos sócios', 'item_fr', 'Bénéfices distribués aux associés',
                         'valor_cents', coalesce((select sum(l.amount_cents) from acc_lines l join acc_entries x on x.id = l.entry_id
                                                  where l.account = '2.3.2.02' and x.day between d1 and d2 and l.amount_cents > 0), 0)),
      jsonb_build_object('item', 'Saldo em banco no início do ano', 'item_fr', 'Solde bancaire au début de l''année', 'valor_cents', acc_sum('1.1.1', null, d1 - 1, false)),
      jsonb_build_object('item', 'Saldo em banco no fim do ano', 'item_fr', 'Solde bancaire à la fin de l''année', 'valor_cents', acc_sum('1.1.1', null, d2, false)),
      jsonb_build_object('item', 'Repasses pagos a guias (terceiros)', 'item_fr', 'Reversements payés aux guides (tiers)',
                         'valor_cents', coalesce((select sum(l.amount_cents) from acc_lines l join acc_entries x on x.id = l.entry_id
                                                  where l.account = '2.1.1.01' and x.source = 'payout' and x.day between d1 and d2), 0)),
      jsonb_build_object('item', 'INSS e IRRF retidos no ano', 'item_fr', 'INSS et IRRF retenus dans l''année',
                         'valor_cents', -coalesce((select sum(l.amount_cents) from acc_lines l join acc_entries x on x.id = l.entry_id
                                                   where l.account in ('2.1.2.01', '2.1.2.02', '2.1.2.03') and l.amount_cents < 0 and x.day between d1 and d2), 0)));
  end if;
  return r;
end $$;
revoke execute on function public.acc_report(text, date, date, text, boolean) from public, anon;
grant execute on function public.acc_report(text, date, date, text, boolean) to authenticated;

-- Vue d'ensemble pour l'admin (tableau de la page Comptabilité).
create or replace function public.acc_overview() returns jsonb
language plpgsql security definer set search_path = public as $$
declare st date := acc_start(); today date := ct_day(now()); m0 date := date_trunc('month', ct_day(now()))::date; s acc_settings; b bank_state;
  books_bank bigint; unmatched jsonb; first_bank date;
begin
  if not is_admin() then raise exception 'réservé à l''administrateur'; end if;
  select * into s from acc_settings where id = 1;
  select * into b from bank_state where id = 1;
  books_bank := acc_sum('1.1.1.01', null, coalesce(ct_day(b.balance_at), today), false);
  select min(day) into first_bank from bank_lines;
  -- Mouvements de banque des livres (événements de l'app) sans ligne du relevé correspondante (après le début du relevé).
  select coalesce(jsonb_agg(jsonb_build_object('lancamento', x.id, 'data', x.day, 'historico', x.memo, 'valor_cents', l.amount_cents) order by x.day), '[]'::jsonb)
    into unmatched
    from acc_entries x join acc_lines l on l.entry_id = x.id and l.account = '1.1.1.01'
   where first_bank is not null and x.day >= first_bank and x.day <= today - 3 and x.reverses is null and x.reversed_by is null
     and x.source in ('payment', 'visit', 'payout', 'adj_settle', 'expense', 'reward_paid', 'inss_paid', 'expense_simple')
     and not exists (select 1 from bank_lines bl where bl.match_id = x.source_id and bl.match_kind = case x.source when 'payment' then 'payment'
                     when 'payout' then 'payout' when 'adj_settle' then 'adj' when 'expense' then 'expense' when 'reward_paid' then 'reward'
                     when 'inss_paid' then 'inss' when 'expense_simple' then 'expense_simple' else '-' end)
     and not (x.source = 'expense' and exists (select 1 from kombrio_expenses ke join inss_declarations d on d.darf_number = ke.reference
                                                join bank_lines bl on bl.match_kind = 'inss' and bl.match_id = d.id::text
                                               where ke.id::text = x.source_id and ke.category = 'inss_late_fee'));
  return jsonb_build_object(
    'start', st, 'cnpj_opened_on', (select cnpj_opened_on from admin_settings where id = 1),
    'regime', (select tax_regime from admin_settings where id = 1), 'anexo', s.anexo,
    'last_sync', s.last_sync, 'last_sync_result', s.last_sync_result,
    'prolabore', (select coalesce(jsonb_agg(jsonb_build_object('from', valid_from, 'cents', cents, 'note', note) order by valid_from desc), '[]'::jsonb) from acc_prolabore),
    'entries', (select count(*) from acc_entries),
    'month', jsonb_build_object('receita_cents', -acc_sum('3.1', m0, today), 'despesas_cents', acc_sum('4', m0, today),
                                'resultado_cents', -(acc_sum('3', m0, today) + acc_sum('4', m0, today)), 'das', acc_das(m0)),
    'year', jsonb_build_object('receita_cents', -acc_sum('3.1', date_trunc('year', today)::date, today),
                               'resultado_cents', -(acc_sum('3', date_trunc('year', today)::date, today) + acc_sum('4', date_trunc('year', today)::date, today))),
    'suspense_cents', acc_sum('1.1.9.01', null, null, false),
    'bank', jsonb_build_object('balance_cents', b.balance_cents, 'balance_at', b.balance_at, 'last_import', b.last_import, 'last_origin', b.last_origin,
                               'books_cents', books_bank, 'pending', (select count(*) from bank_lines where status = 'pending'),
                               'lines', (select count(*) from bank_lines), 'unmatched', unmatched),
    'periods', (select coalesce(jsonb_agg(jsonb_build_object('month', month, 'closed_at', closed_at, 'sha256', sha256, 'reopen_note', reopen_note) order by month desc), '[]'::jsonb) from acc_periods),
    'next_close', (select min(g.x)::date from generate_series(date_trunc('month', coalesce(st, today)), date_trunc('month', today) - interval '1 month', interval '1 month') g(x)
                   where st is not null and not acc_is_closed(g.x::date)),
    'years_closed', (select coalesce(jsonb_agg(source_id::int order by source_id), '[]'::jsonb) from acc_entries where source = 'year_close' and reverses is null and reversed_by is null),
    'dividas', acc_report('dividas'));
end $$;
grant execute on function public.acc_overview() to authenticated;

-- Lignes du relevé (admin).
create or replace function public.bank_lines_list(p_status text default 'pending', p_from date default null, p_to date default null) returns jsonb
language plpgsql security definer set search_path = public as $$
begin
  if not is_admin() then raise exception 'réservé à l''administrateur'; end if;
  return (select coalesce(jsonb_agg(jsonb_build_object('id', l.id, 'num', l.num, 'day', l.day, 'amount_cents', l.amount_cents, 'kind', l.kind,
            'title', l.title, 'description', l.description, 'counterpart', l.counterpart, 'counterpart_doc', l.counterpart_doc, 'e2e', l.e2e,
            'origin', l.origin, 'status', l.status, 'match_kind', l.match_kind, 'match_id', l.match_id, 'account', l.account, 'note', l.note,
            'rule', r.pattern, 'closed', acc_is_closed(l.day),
            'entry', (select x.id from acc_entries x where x.source = 'bank' and x.source_id = l.id::text and x.reverses is null and x.reversed_by is null))
            order by l.day desc, l.num desc), '[]'::jsonb)
          from (select * from bank_lines b
                 where (p_status = 'all' or b.status = p_status)
                   and (p_from is null or b.day >= p_from) and (p_to is null or b.day <= p_to)
                 order by b.day desc, b.num desc limit 1000) l
          left join bank_rules r on r.id = l.rule_id);
end $$;
grant execute on function public.bank_lines_list(text, date, date) to authenticated;

------------------------------------------------------------------------------------------------
-- 11. Correction de books_check() : l'IRRF retenu (v98) fait partie du brut du virement (C3, C4)
------------------------------------------------------------------------------------------------
do $$ declare src text; begin
  select pg_get_functiondef('public.books_check()'::regprocedure) into src;
  if src like '%irrf_pf_cents%' then return; end if;   -- déjà fait
  if src not like '%(p.amount_cents + p.inss_cents <> p.gross_cents or p.gross_cents <> s.tot)%'
     or src not like '%s.nn <> p.amount_cents%' then
    raise notice 'books_check : texte attendu introuvable, correction IRRF non appliquée';
    return;
  end if;
  src := replace(src, '(p.amount_cents + p.inss_cents <> p.gross_cents or p.gross_cents <> s.tot)',
                      '(p.amount_cents + p.inss_cents + p.irrf_pf_cents + p.irrf_pj_cents <> p.gross_cents or p.gross_cents <> s.tot)');
  src := replace(src, 's.nn <> p.amount_cents', 's.nn <> p.amount_cents + p.irrf_pf_cents + p.irrf_pj_cents');
  execute src;
end $$;

------------------------------------------------------------------------------------------------
-- 12. Tâche de nuit : mise à jour de la comptabilité (6 h 30 à Rio)
------------------------------------------------------------------------------------------------
do $$ begin
  create extension if not exists pg_cron;
  perform cron.unschedule(jobid) from cron.job where jobname = 'kombrio_compta';
  perform cron.schedule('kombrio_compta', '30 9 * * *', 'select public.acc_sync_run()');
exception when others then raise notice 'pg_cron indisponible : mise à jour de nuit non programmée';
end $$;

insert into ledger (actor_kind, event, data) values ('system', 'compta_installed', jsonb_build_object('version', 'v153'));
select 'Comptabilité intégrée installée' as resultat, acc_start() as depart;
