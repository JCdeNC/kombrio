#!/usr/bin/env python3
"""Kombrio · contrôle des traductions, à lancer AVANT chaque publication (v156, audit du 01/12/2026).

    python3 outils/verifier-traductions.py

Vérifie :
  1. chaque texte utilisé dans le code (t('…') / tRaw('…')) existe en portugais ET en français ;
  2. pt.js et fr.js ont exactement les mêmes clés ;
  3. tout ce que voient le guide (app Guide) et le touriste (page client), ainsi que la page du crachá vérifié,
     existe en anglais, espagnol et allemand (règle du 16/11 : « tout texte guide/touriste dans les 5 langues ») ;
  4. aucune clé n'est écrite deux fois dans un même fichier de langue (la seconde écraserait la première).
Sortie 0 = tout est bon ; 1 = au moins un problème (la liste est affichée).
Les clés peuvent être écrites entre apostrophes ou entre guillemets doubles : les deux sont lues.
"""
import os
import re
import sys

ROOT = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'js')
KEY_LINE = re.compile(r"""^\s*(['"])((?:(?!\1)[^\\])+)\1\s*:""", re.M)
KEY_SHAPE = r"[a-z][a-z0-9]*(?:\.[a-z0-9_]+)+"


def read(rel):
    with open(os.path.join(ROOT, rel), encoding='utf-8') as f:
        return f.read()


def lang_keys(lang):
    found = [m.group(2) for m in KEY_LINE.finditer(read(f'lang/{lang}.js'))]
    dups = sorted({k for k in found if found.count(k) > 1})
    return set(found), dups


def used_in(text, loose=True):
    ks = set(re.findall(r"\bt(?:Raw)?\(\s*'([^'$]+)'", text))
    if loose:   # clés passées dans des variables ou des tableaux
        ks |= set(re.findall(rf"'({KEY_SHAPE})'", text)) | set(re.findall(rf'"({KEY_SHAPE})"', text))
    return ks


def functions(rel):
    t = read(rel)
    starts = [(m.start(), m.group(1) or m.group(2)) for m in
              re.finditer(r'^(?:export )?(?:async )?function (\w+)|^(?:export )?const (\w+) = ', t, re.M)]
    return {n: t[p:(starts[i + 1][0] if i + 1 < len(starts) else len(t))] for i, (p, n) in enumerate(starts)}


def collect(rel, names):
    F = functions(rel)
    seen, ks, todo = set(), set(), list(names)
    while todo:
        n = todo.pop()
        if n in seen or n not in F:
            continue
        seen.add(n)
        ks |= used_in(F[n])
        todo += [m for m in re.findall(r'\b(\w+)\(', F[n]) if m in F and m not in seen]
    return ks


# Écrans vus par le guide et le touriste (fichiers entiers, ou seulement les fonctions utilisées par l'app Guide).
GUIDE_FILES = ['views/guide.js', 'views/client.js', 'views/help.js', 'views/shared.js', 'views/install.js',
               'views/verify.js', 'app.js', 'util.js', 'faq.js']
GUIDE_FUNCS = {
    'views/start.js': ['guideSteps', 'startCard', 'mountStartCard'],
    'views/campaigns.js': ['guideCampaignsView', 'guideCampaignsCard'],
    'views/blackouts.js': ['blackoutLines', 'stayBlackoutCard'],
    'views/boosts.js': ['boostWhen'],
    'views/broadcast.js': ['broadcastGate', 'broadcastBanners', 'mountBroadcastBanners'],
    'views/partner.js': ['scanQr'],
    'views/tuto.js': ['tutoLinks'],
}


def main():
    problems = []
    K, D = {}, {}
    for lang in ['pt', 'fr', 'en', 'es', 'de']:
        K[lang], D[lang] = lang_keys(lang)
        if D[lang]:
            problems.append(f"{lang}.js : clé(s) écrite(s) deux fois : {', '.join(D[lang][:15])}")

    code_files = [os.path.relpath(os.path.join(d, f), ROOT) for d, _, fs in os.walk(ROOT) for f in fs
                  if f.endswith('.js') and '/lang' not in d and not f.startswith('mock')]
    used = set()
    for rel in code_files:
        used |= used_in(read(rel), loose=False)
    for lang in ['pt', 'fr']:
        miss = sorted(k for k in used if k not in K[lang])
        if miss:
            problems.append(f"{lang}.js : {len(miss)} texte(s) utilisé(s) dans le code mais absent(s) : {', '.join(miss[:20])}")
    for a, b in [('pt', 'fr'), ('fr', 'pt')]:
        diff = sorted(K[a] - K[b])
        if diff:
            problems.append(f"{len(diff)} clé(s) dans {a}.js mais pas dans {b}.js : {', '.join(diff[:20])}")

    scope = set()
    for rel in GUIDE_FILES:
        scope |= used_in(read(rel))
    for rel, names in GUIDE_FUNCS.items():
        scope |= collect(rel, names)
    scope = {k for k in scope if k in K['pt']}
    for lang in ['en', 'es', 'de']:
        miss = sorted(k for k in scope if k not in K[lang])
        if miss:
            problems.append(f"{lang}.js : {len(miss)} texte(s) du guide/touriste manquant(s) : {', '.join(miss[:20])}")

    print(f"Textes : pt {len(K['pt'])}, fr {len(K['fr'])}, en {len(K['en'])}, es {len(K['es'])}, de {len(K['de'])} ; "
          f"utilisés dans le code {len(used)} ; écrans guide/touriste {len(scope)}.")
    # v251 : le petit dictionnaire de la page du touriste doit suivre les textes complets.
    import subprocess
    lite = subprocess.run([sys.executable, os.path.join(os.path.dirname(os.path.abspath(__file__)), 'construire-langues-touriste.py'), '--check'],
                          capture_output=True, text=True)
    if lite.returncode:
        problems.append(lite.stdout.strip())
    if problems:
        print('\nPROBLÈMES :')
        for p in problems:
            print(' - ' + p)
        print('\nÀ corriger avant de publier.')
        return 1
    print('Tout est bon : rien ne manque.')
    return 0


if __name__ == '__main__':
    sys.exit(main())
