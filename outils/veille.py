#!/usr/bin/env python3
"""Veille Kombrio, côté Mac (v215 bis, 09/12/2026).

Utilisé par la tâche programmée « Veille Kombrio » (chaque jour ouvré, 6 h 30) : Claude lit les nouveautés
de la veille, écrit une fiche par point (résumé en français, concerne Kombrio ou non, ce qui change), et
l'e-mail de 6 h 40 les montre. Rien ne change dans l'app sans la validation de JC (Admin › Société › Veille).

  python3 outils/veille.py list               → JSON des points pas encore analysés (avec le texte officiel)
  python3 outils/veille.py propose fiche.json → écrit une fiche ou une liste de fiches
      {"id": 123, "summary": "...", "impact": "yes|no|check", "why": "...", "proof": "...", "change": "..."}

Jeton : ~/.config/kombrio/veille-token (même valeur que le secret VEILLE_TOKEN de Supabase).
"""
import json
import os
import sys
import urllib.error
import urllib.request

URL = 'https://pdgmmucyzixfxzmrtwhh.supabase.co/functions/v1/veille-notes'
PUBLIC_KEY = 'sb_publishable_xAkmmV2JSogQ7F45fp9OAQ_gqGhd6cb'


def call(payload):
    token = open(os.path.expanduser('~/.config/kombrio/veille-token')).read().strip()
    req = urllib.request.Request(URL, data=json.dumps(payload).encode(), method='POST', headers={
        'Content-Type': 'application/json', 'apikey': PUBLIC_KEY, 'x-veille-token': token})
    try:
        with urllib.request.urlopen(req, timeout=60) as r:
            return json.loads(r.read().decode())
    except urllib.error.HTTPError as e:
        return {'ok': False, 'reason': f'HTTP {e.code} {e.read().decode()[:200]}'}


def main():
    if len(sys.argv) >= 2 and sys.argv[1] == 'list':
        print(json.dumps(call({'action': 'list'}), ensure_ascii=False, indent=1))
    elif len(sys.argv) == 3 and sys.argv[1] == 'propose':
        data = json.load(open(sys.argv[2], encoding='utf-8'))
        for f in (data if isinstance(data, list) else [data]):
            print(f.get('id'), json.dumps(call({'action': 'propose', **f}), ensure_ascii=False))
    else:
        print(__doc__)
        sys.exit(1)


if __name__ == '__main__':
    main()
