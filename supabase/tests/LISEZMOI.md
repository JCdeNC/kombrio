# Tests de la base Kombrio

Depuis le 20/12/2026 (v252), ces tests tournent tout seuls sur GitHub à chaque envoi (tâche « Contrôles », partie « Base de données ») :

1. une base Postgres **vide** est créée ;
2. `outils/essai-base-socle.sql` y pose le strict minimum de Supabase (rôles, `auth.users`, `auth.uid()`, et des bouchons pour les tâches planifiées, les appels web et le stockage) ;
3. `supabase/schema.sql` puis **tous les scripts numérotés** (002 → …) sont rejoués dans l'ordre : le premier qui échoue arrête tout ;
4. chaque fichier de ce dossier est lancé dans une transaction **annulée à la fin**.

En local (Postgres installé à part avec `pip install pgserver psycopg2-binary`) :

```bash
python3 outils/essai-base.py
```

Pour un seul test : `python3 outils/essai-base.py cnpj_tests`.

## Écrire un test

- Il crée **ses propres données** : un guide (par `insert into auth.users`, comme une vraie inscription), un établissement, des séjours. Il ne compte jamais sur des données de la production.
- Il fixe **lui-même les réglages** dont il a besoin, dans sa transaction (ex. `update admin_settings set trial_open = false …`). Les réglages de la production changent (lancement du 11/12, frais à 10 %, photo du guide obligatoire…) : un test qui ne les fixe pas finit par casser.
- Il ne dépend pas de la **date du jour** : si une règle démarre à une date (photo du guide depuis le 09/12, premier relevé de décembre 2026…), le test pose la date qu'il lui faut, ou saute l'étape tant qu'elle ne peut pas avoir lieu.
- Il finit par `raise exception 'RÉSULTATS : % réussi(s), % échec(s).…'` (ce qui annule tout).
  Les tests « copie jetable » (tableau `res` et bilan `total / verts / rouges`) sont aussi lus ; `outils/essai-base-donnees.sql` leur fournit un guide, un établissement et un séjour.

## Quand on change une règle

Un script qui change une règle (taux, blocage, date…) doit mettre à jour les tests qui la vérifiaient, dans le même envoi. Le 20/12/2026, 34 tests sur 62 avaient pris du retard sur les règles : ils ont été remis à jour (commentaire « depuis NNN » à chaque endroit), et un vrai défaut a été trouvé et corrigé (script 158 : les repas offerts au guide).
