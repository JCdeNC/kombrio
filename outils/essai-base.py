#!/usr/bin/env python3
"""Kombrio · rejoue toute la base sur un Postgres vide et lance les tests SQL (v252, audit du 19/12, point orange 6).

    python3 outils/essai-base.py                      (base locale « pgserver », installée à part)
    python3 outils/essai-base.py postgresql://…      (n'importe quel Postgres VIDE ; jamais la production)
    python3 outils/essai-base.py --structure fichier.sql   (écrit aussi la structure finale de la base)
    python3 outils/essai-base.py cnpj_tests                 (seulement ce test, après avoir rejoué la base)

Étapes :
  1. crée une base neuve « essai_kombrio » (l'ancienne est effacée) ;
  2. pose le socle Supabase minimal (outils/essai-base-socle.sql) ;
  3. rejoue supabase/schema.sql puis les scripts numérotés (002 → …), dans l'ordre ; arrêt au premier qui échoue ;
  4. crée le compte administrateur de test, puis lance chaque fichier de supabase/tests/.
     Chaque test se termine par « RÉSULTATS : X réussi(s), Y échec(s) » et annule tout ce qu'il a fait.
Sortie 0 = tout est bon ; 1 = un script ou un test a échoué (le détail est affiché).
Les lignes « \\… » (commandes psql) sont ignorées, et « create extension pg_cron / pg_net » est remplacé par le socle.
"""
import glob
import os
import re
import sys
import time

import psycopg2

ROOT = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..')
SB = os.path.join(ROOT, 'supabase')
DB = 'essai_kombrio'
EXT = re.compile(r'create\s+extension\s+(if\s+not\s+exists\s+)?"?(pg_cron|pg_net)"?[^;]*', re.I)
RESULT = re.compile(r'RÉSULTATS\s*:\s*(\d+)\s*réussi\(s\),\s*(\d+)\s*échec\(s\)\.?\s*(.*)', re.S)
ADMIN = '00000000-0000-4000-8000-00000000ad01'
# Gestes faits à la main dans Supabase en production, refaits ici juste avant le script qui en a besoin.
BEFORE = {
    '145_guide_demo.sql': """insert into auth.users (id, instance_id, aud, role, email, raw_user_meta_data, email_confirmed_at)
        values ('00000000-0000-4000-8000-0000000de145', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated',
                'guia.demo@kombrio.com.br', '{"role":"guide","name":"Ana Souza","city_id":"rio"}', now())""",   # compte créé par JC (Authentication)
}


def server_uri(argv):
    for a in argv:
        if a.startswith('postgres'):
            return a
    if os.environ.get('ESSAI_BASE_URI'):
        return os.environ['ESSAI_BASE_URI']
    import pgserver   # pip install pgserver psycopg2-binary (en local)
    return pgserver.get_server(os.path.expanduser('~/.kombrio-essai-base')).get_uri()


def with_db(uri, name):
    """Même serveur, autre base : postgresql://hôte/postgres?… → postgresql://hôte/<name>?…"""
    return re.sub(r'(postgres(?:ql)?://[^/]+)/[^?]*', rf'\1/{name}', uri)


def clean(sql):
    sql = '\n'.join(l for l in sql.split('\n') if not l.lstrip().startswith('\\'))
    return EXT.sub(lambda m: f'create schema if not exists {m.group(2)[3:]}', sql)   # pg_cron → cron, pg_net → net (socle)


def run(conn, path):
    with open(path, encoding='utf-8') as f:
        sql = clean(f.read())
    cur = conn.cursor()
    cur.execute("select set_config('search_path', %s, false)", (SEARCH,))
    cur.execute(sql)


def xml_shim(conn):
    """Postgres local sans XML (pgserver) : query_to_xml() remplacé par une version texte, pour les bilans des scripts.
    Le vrai Postgres de la tâche GitHub a le XML : rien n'est remplacé là-bas."""
    cur = conn.cursor()
    try:
        cur.execute("select xmlparse(content '<a/>')")
        return
    except Exception:
        pass
    cur.execute("""create function public.query_to_xml(q text, n boolean, t boolean, ns text) returns text language plpgsql as $f$
      declare r text; begin execute format('select coalesce(string_agg(x::text, %L), %L) from (%s) x', ' ', '', q) into r; return r; end $f$""")
    global SEARCH
    SEARCH = 'public, extensions, pg_catalog'


SEARCH = 'public, extensions'


def short(e):
    return str(e).split('CONTEXT:')[0].strip().replace('\n', ' ')[:600]


def main():
    argv = sys.argv[1:]
    struct = argv[argv.index('--structure') + 1] if '--structure' in argv else None
    uri = server_uri(argv)
    t0 = time.time()

    admin = psycopg2.connect(uri)
    admin.autocommit = True
    c = admin.cursor()
    c.execute(f'drop database if exists {DB} with (force)')
    c.execute(f'create database {DB}')
    admin.close()

    conn = psycopg2.connect(with_db(uri, DB))
    conn.autocommit = True
    run(conn, os.path.join(ROOT, 'outils', 'essai-base-socle.sql'))
    conn.cursor().execute('create schema if not exists extensions')
    xml_shim(conn)

    scripts = [os.path.join(SB, 'schema.sql')] + sorted(glob.glob(os.path.join(SB, '[0-9][0-9][0-9]_*.sql')))
    for i, p in enumerate(scripts):
        try:
            if os.path.basename(p) in BEFORE:
                conn.cursor().execute(BEFORE[os.path.basename(p)])
            run(conn, p)
        except Exception as e:
            print(f'ÉCHEC du script {os.path.basename(p)} ({i} scripts rejoués avant lui) :\n  {short(e)}')
            return 1
    print(f'Base rejouée : schema.sql + {len(scripts) - 1} scripts, sans erreur ({time.time() - t0:.0f} s).')

    cur = conn.cursor()
    cur.execute("""insert into auth.users (id, instance_id, aud, role, email, raw_user_meta_data, email_confirmed_at)
                   values (%s, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated',
                           'admin-essai@kombrio.test', '{"role":"admin","name":"Admin essai"}', now())""", (ADMIN,))
    cur.execute("select role from profiles where id = %s", (ADMIN,))
    r = cur.fetchone()
    if not r or r[0] != 'admin':
        print(f"ÉCHEC : le compte administrateur de test n'a pas été créé (profil : {r}).")
        return 1

    if struct:
        cur.execute("""select string_agg(format('%s.%s(%s)', table_schema, table_name, cols), E'\\n' order by table_schema, table_name)
                       from (select table_schema, table_name, string_agg(column_name || ' ' || data_type, ', ' order by ordinal_position) cols
                             from information_schema.columns where table_schema = 'public' group by 1, 2) t""")
        with open(struct, 'w', encoding='utf-8') as f:
            f.write(cur.fetchone()[0] + '\n')

    tests = sorted(glob.glob(os.path.join(SB, 'tests', '*.sql')))
    only = [a for a in argv if a.endswith('_tests') or a.endswith('_tests.sql')]   # ex. : cnpj_tests
    if only:
        tests = [t for t in tests if os.path.basename(t).replace('.sql', '') in {o.replace('.sql', '') for o in only}]
    with open(os.path.join(ROOT, 'outils', 'essai-base-donnees.sql'), encoding='utf-8') as f:
        seed = f.read()
    tconn = psycopg2.connect(with_db(uri, DB))   # chaque test dans une transaction, annulée à la fin
    ok, bad, total = 0, [], [0, 0]
    for p in tests:
        name = os.path.basename(p)
        with open(p, encoding='utf-8') as f:
            sql = clean(f.read())
        table = 'create temp table res' in sql   # format « copie jetable » : tableau res + bilan (total, verts, rouges)
        cur = tconn.cursor()
        try:
            cur.execute("select set_config('search_path', %s, false)", (SEARCH,))
            if table:
                cur.execute(seed)
            cur.execute(sql)
            row = cur.fetchone() if table and cur.description else None
            if not row:
                bad.append(f'{name} : aucun résultat affiché (le test doit finir par « RÉSULTATS : … »)')
                continue
            n_all, n_ok, red = int(row[0]), int(row[1]), row[2]
            total[0] += n_ok
            total[1] += n_all - n_ok
            if n_all == 0 or n_ok < n_all:
                bad.append(f'{name} : {n_all - n_ok} échec(s) sur {n_all} : {red}')
            else:
                ok += 1
        except Exception as e:
            msg = str(e)
            m = RESULT.search(msg)
            m2 = re.search(r'RÉSULTAT\s*:\s*(.*)', msg)   # format court : « RÉSULTAT : OK … · ÉCHEC … »
            if m:
                p_, f_, detail = int(m.group(1)), int(m.group(2)), m.group(3)
            elif m2 and re.search(r'\b(OK|ÉCHEC)\b', m2.group(1)):
                detail = m2.group(1).split('CONTEXT:')[0].strip()
                p_, f_ = len(re.findall(r'\bOK\b', detail)), len(re.findall(r'\bÉCHEC\b', detail))
            else:
                bad.append(f'{name} : erreur : {short(e)}')
                continue
            total[0] += p_
            total[1] += f_
            if f_:
                bad.append(f'{name} : {f_} échec(s) sur {p_ + f_} : {detail.split("CONTEXT:")[0].strip()[:1500]}')
            else:
                ok += 1
        finally:
            tconn.rollback()
    print(f'Tests : {ok}/{len(tests)} fichiers sans échec ; {total[0]} contrôles réussis, {total[1]} en échec ({time.time() - t0:.0f} s).')
    if bad:
        print('\nÀ CORRIGER :')
        for b in bad:
            print(' - ' + b)
        return 1
    print('Tout est bon.')
    return 0


if __name__ == '__main__':
    sys.exit(main())
