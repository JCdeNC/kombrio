#!/usr/bin/env python3
"""Kombrio · petit dictionnaire de la page du touriste (v251).

    python3 outils/construire-langues-touriste.py          (refait js/lang/touriste/*.js)
    python3 outils/construire-langues-touriste.py --check  (sortie 1 si les fichiers ne sont plus à jour)

La page du touriste (/client/) ne charge plus le dictionnaire complet de sa langue (fr 336 Ko, pt 320 Ko),
seulement les textes que ses écrans peuvent afficher. On part de js/app.js et js/views/client.js, on suit les
« import … from » (pas les import() dynamiques : ce sont les écrans des autres apps), et on garde :
  - toute chaîne entre guillemets qui est une clé du dictionnaire ;
  - pour une clé construite (`ptype.${k}`, 'res.s.' + x), toutes les clés qui commencent par ce début.
Roue de secours (js/i18n.js) : si un texte manque quand même, le dictionnaire complet est chargé et l'écran
redessiné. Une erreur ici coûte donc un téléchargement de plus, jamais un texte cassé.
À relancer après chaque changement de texte ou d'écran du touriste (verifier-traductions.py le rappelle).
"""
import os
import re
import sys

JS = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'js')
OUT = os.path.join(JS, 'lang', 'touriste')
LANGS = ['pt', 'fr', 'en', 'es', 'de']
ENTRIES = ['app.js', 'views/client.js']
KEY_LINE = re.compile(r"""^\s*(['"])((?:(?!\1)[^\\])+)\1\s*:""", re.M)
IMPORT = re.compile(r"""^\s*import\s[^;'"]*?from\s+['"](\.[^'"]+)['"]""", re.M)
PREFIX = re.compile(r"""(?:`|['"])([a-z][a-z0-9]*(?:\.[a-z0-9_]+)*\.)(?:\$\{|['"]\s*\+)""")
# Toute suite « mot.mot » collée à un guillemet (même au milieu d'un autre texte entre guillemets).
TOKEN = re.compile(r"""(?<=['"`])([a-z][A-Za-z0-9_]*(?:\.[A-Za-z0-9_]+)+)(?=['"`])""")


def read(path):
    with open(path, encoding='utf-8') as f:
        return f.read()


def modules():
    seen, todo = set(), [os.path.normpath(os.path.join(JS, e)) for e in ENTRIES]
    while todo:
        p = todo.pop()
        if p in seen or not os.path.exists(p):
            continue
        seen.add(p)
        for rel in IMPORT.findall(read(p)):
            todo.append(os.path.normpath(os.path.join(os.path.dirname(p), rel)))
    return sorted(seen)


def entries(lang):
    """Lignes « 'clé': valeur, » du dictionnaire complet, dans l'ordre, valeur intacte (multi-lignes comprises)."""
    text = read(os.path.join(JS, 'lang', f'{lang}.js'))
    starts = list(KEY_LINE.finditer(text))
    end = text.rstrip().rfind('}')
    out = {}
    for i, m in enumerate(starts):
        stop = starts[i + 1].start() if i + 1 < len(starts) else end
        out[m.group(2)] = text[m.start():stop].rstrip().rstrip(',').strip()
    return out


def wanted(all_keys):
    keys, prefixes = set(), set()
    for p in modules():
        code = read(p)
        keys |= {k for k in TOKEN.findall(code) if k in all_keys}
        prefixes |= set(PREFIX.findall(code))
    for pre in prefixes:
        keys |= {k for k in all_keys if k.startswith(pre)}
    return keys


def build():
    full = {lang: entries(lang) for lang in LANGS}
    keys = wanted(set(full['pt']) | set(full['fr']))
    files = {}
    for lang in LANGS:
        body = ',\n  '.join(v for k, v in full[lang].items() if k in keys)
        files[lang] = ('// Fichier fabriqué par outils/construire-langues-touriste.py : ne pas modifier à la main.\n'
                       f'// Textes de la page du touriste seulement ({lang}.js complet en secours, chargé par js/i18n.js).\n'
                       f'export default {{\n  {body},\n}};\n')
    return files, len(keys)


def main():
    files, n = build()
    check = '--check' in sys.argv
    stale = []
    os.makedirs(OUT, exist_ok=True)
    for lang, text in files.items():
        path = os.path.join(OUT, f'{lang}.js')
        old = read(path) if os.path.exists(path) else None
        if old != text:
            stale.append(lang)
            if not check:
                with open(path, 'w', encoding='utf-8') as f:
                    f.write(text)
    sizes = ', '.join(f"{l} {len(files[l].encode()) // 1024} Ko" for l in LANGS)
    if check:
        if stale:
            print(f"Dictionnaire du touriste PAS à jour ({', '.join(stale)}) : lancer python3 outils/construire-langues-touriste.py")
            return 1
        print(f'Dictionnaire du touriste à jour ({n} textes ; {sizes}).')
        return 0
    print(f'{n} textes pour le touriste ; {sizes}.')
    return 0


if __name__ == '__main__':
    sys.exit(main())
